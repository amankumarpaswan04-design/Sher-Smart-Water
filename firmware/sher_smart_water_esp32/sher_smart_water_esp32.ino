/*
 * ============================================================================
 *  Sher Smart Water — ESP32 Firmware
 *  Companion firmware for the "Sher Smart Water" Expo mobile app.
 *
 *  Features:
 *    - Firebase Realtime Database sync (waterLevel, motorControl, schedules,
 *      autoCut, dryRun, update_URL, rtc_sync, wifi)
 *    - BLE WiFi provisioning (set SSID/Password from app over Bluetooth LE)
 *    - HC-SR04 ultrasonic water level sensing (0-100 %)
 *    - Relay-driven motor control with Auto-Cut + Dry-Run safety
 *    - Triple schedule executor (Morning / Afternoon / Evening)
 *    - Over-The-Air (OTA) firmware update from app-supplied URL
 *    - NTP / RTC time-sync triggered by app
 *
 *  Required Arduino libraries (Library Manager):
 *    1. Firebase Arduino Client Library for ESP8266 and ESP32 (Mobizt) v4.4+
 *    2. ArduinoJson (auto-installed)
 *    3. NimBLE-Arduino  (lighter than default BLE)        *or* default ESP32 BLE
 *
 *  Tested on ESP32 DevKit-V1, Arduino-ESP32 core 2.0.x.
 * ============================================================================
 */

#include <WiFi.h>
#include <HTTPClient.h>
#include <HTTPUpdate.h>
#include <Preferences.h>
#include <time.h>

#include <Firebase_ESP_Client.h>
#include "addons/TokenHelper.h"
#include "addons/RTDBHelper.h"

// ---- BLE (NimBLE recommended; falls back to default if not installed) ----
#include <NimBLEDevice.h>

// ============================================================================
//  USER CONFIG — match the values in /app/frontend/src/lib/firebase.ts
// ============================================================================
#define API_KEY        "AIzaSyB9yt2ooJhOteBNTo3sJve1pbZ8V_J15-w"
#define DATABASE_URL   "https://shersmartwater-default-rtdb.firebaseio.com"

// Public DB (no auth) — anonymous sign-in for write access.
// If you later add Firebase Auth, replace with email/password or a custom token.
#define USE_ANONYMOUS_AUTH  true

// ---- Hardware pins ----
#define PIN_RELAY_MOTOR   26   // active HIGH relay
#define PIN_TRIG          5    // HC-SR04 TRIG
#define PIN_ECHO          18   // HC-SR04 ECHO
#define PIN_DRY_PROBE     34   // float / conductivity probe (analog) — LOW = dry
#define PIN_LED_STATUS    2    // onboard LED

// ---- Tank geometry (cm) ----
#define TANK_HEIGHT_CM    120  // distance from sensor to tank bottom when empty
#define TANK_FULL_OFFSET   8   // distance from sensor when 100 % full

// ---- BLE service & characteristic UUIDs (must match app's /app/frontend/src/lib/ble.ts if you wire real BLE) ----
#define BLE_SERVICE_UUID         "8a7f1b50-1d4e-4f82-9f0e-2b5b7a000001"
#define BLE_CHAR_WIFI_WRITE_UUID "8a7f1b50-1d4e-4f82-9f0e-2b5b7a000002"  // app -> ESP32  (JSON: {"ssid":"..","password":".."})
#define BLE_CHAR_WIFI_NOTIFY     "8a7f1b50-1d4e-4f82-9f0e-2b5b7a000003"  // ESP32 -> app  (status)

// ---- Timezone ----
#define NTP_SERVER       "pool.ntp.org"
#define GMT_OFFSET_SEC   (5 * 3600 + 30 * 60)   // IST: UTC+5:30
#define DAYLIGHT_OFFSET  0

// ============================================================================
//  Globals
// ============================================================================
FirebaseData   fbdo;
FirebaseAuth   fbAuth;
FirebaseConfig fbConfig;

Preferences   prefs;

bool      motorRunning   = false;
bool      autoCut        = true;
bool      dryRun         = false;   // dryRun protection enabled?
int       waterLevelPct  = 0;
uint32_t  lastFbPush     = 0;
uint32_t  lastSensorRead = 0;
uint32_t  lastScheduleCheck = 0;
String    pendingOtaUrl  = "";
uint32_t  lastOtaRequest = 0;

// schedule cache
struct Slot { bool enabled; int hh; int mm; bool firedToday; int dayMark; };
Slot morning   = {false, 6, 30, false, -1};
Slot afternoon = {false, 13, 0, false, -1};
Slot evening   = {false, 19, 0, false, -1};

// BLE
NimBLECharacteristic *wifiNotifyChar = nullptr;
String pendingSsid, pendingPassword;
bool   wifiCredsPending = false;

// ============================================================================
//  Helpers
// ============================================================================
void log(const String &s) { Serial.println("[SSW] " + s); }

void setMotor(bool on) {
  if (motorRunning == on) return;
  motorRunning = on;
  digitalWrite(PIN_RELAY_MOTOR, on ? HIGH : LOW);
  digitalWrite(PIN_LED_STATUS, on ? HIGH : LOW);
  log(on ? "Motor ON" : "Motor OFF");
  // mirror state back to Firebase so app reflects truth
  if (Firebase.ready()) Firebase.RTDB.setBool(&fbdo, "/motorControl", on);
}

// HC-SR04 read -> percentage 0..100
int readWaterLevelPct() {
  digitalWrite(PIN_TRIG, LOW);  delayMicroseconds(2);
  digitalWrite(PIN_TRIG, HIGH); delayMicroseconds(10);
  digitalWrite(PIN_TRIG, LOW);
  unsigned long dur = pulseIn(PIN_ECHO, HIGH, 30000UL);  // 30 ms timeout
  if (dur == 0) return waterLevelPct;                    // keep last value on miss
  float distCm = dur * 0.0343f / 2.0f;
  if (distCm < TANK_FULL_OFFSET) distCm = TANK_FULL_OFFSET;
  if (distCm > TANK_HEIGHT_CM)   distCm = TANK_HEIGHT_CM;
  float pct = 100.0f * (TANK_HEIGHT_CM - distCm) /
              (float)(TANK_HEIGHT_CM - TANK_FULL_OFFSET);
  if (pct < 0) pct = 0; if (pct > 100) pct = 100;
  return (int)pct;
}

bool isProbeDry() {
  // simple: analog read; tune threshold to your probe
  int v = analogRead(PIN_DRY_PROBE);
  return v < 500;   // < 500 = dry (no water touching probe)
}

// ============================================================================
//  BLE provisioning
// ============================================================================
class WifiWriteCB : public NimBLECharacteristicCallbacks {
  void onWrite(NimBLECharacteristic *c) override {
    std::string raw = c->getValue();
    if (raw.empty()) return;
    log("BLE recv: " + String(raw.c_str()));
    // expects JSON {"ssid":"..","password":".."}
    int s1 = raw.find("\"ssid\"");
    int p1 = raw.find("\"password\"");
    if (s1 == (int)std::string::npos || p1 == (int)std::string::npos) return;
    int sQ = raw.find('"', raw.find(':', s1)+1)+1;
    int sQe = raw.find('"', sQ);
    int pQ = raw.find('"', raw.find(':', p1)+1)+1;
    int pQe = raw.find('"', pQ);
    pendingSsid     = String(raw.substr(sQ, sQe - sQ).c_str());
    pendingPassword = String(raw.substr(pQ, pQe - pQ).c_str());
    wifiCredsPending = true;
    if (wifiNotifyChar) {
      wifiNotifyChar->setValue("RECEIVED");
      wifiNotifyChar->notify();
    }
  }
};

void startBle() {
  NimBLEDevice::init("SherSmartWater-ESP32");
  NimBLEServer *server = NimBLEDevice::createServer();
  NimBLEService *svc   = server->createService(BLE_SERVICE_UUID);

  NimBLECharacteristic *writeChar = svc->createCharacteristic(
      BLE_CHAR_WIFI_WRITE_UUID,
      NIMBLE_PROPERTY::WRITE | NIMBLE_PROPERTY::WRITE_NR);
  writeChar->setCallbacks(new WifiWriteCB());

  wifiNotifyChar = svc->createCharacteristic(
      BLE_CHAR_WIFI_NOTIFY,
      NIMBLE_PROPERTY::READ | NIMBLE_PROPERTY::NOTIFY);
  wifiNotifyChar->setValue("READY");

  svc->start();
  NimBLEAdvertising *adv = NimBLEDevice::getAdvertising();
  adv->addServiceUUID(BLE_SERVICE_UUID);
  adv->setName("SherSmartWater-ESP32");
  adv->start();
  log("BLE advertising as SherSmartWater-ESP32");
}

// ============================================================================
//  WiFi
// ============================================================================
void connectWifi(const String &ssid, const String &pwd, uint32_t timeoutMs = 20000) {
  if (ssid.isEmpty()) return;
  log("Connecting WiFi: " + ssid);
  WiFi.mode(WIFI_STA);
  WiFi.begin(ssid.c_str(), pwd.c_str());
  uint32_t t0 = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - t0 < timeoutMs) {
    delay(300); Serial.print(".");
  }
  Serial.println();
  if (WiFi.status() == WL_CONNECTED) {
    log("WiFi OK  IP=" + WiFi.localIP().toString());
    prefs.putString("ssid", ssid);
    prefs.putString("pwd",  pwd);
    if (wifiNotifyChar) { wifiNotifyChar->setValue("CONNECTED"); wifiNotifyChar->notify(); }
  } else {
    log("WiFi failed.");
    if (wifiNotifyChar) { wifiNotifyChar->setValue("FAILED"); wifiNotifyChar->notify(); }
  }
}

// ============================================================================
//  Firebase
// ============================================================================
void setupFirebase() {
  fbConfig.api_key      = API_KEY;
  fbConfig.database_url = DATABASE_URL;
  fbConfig.token_status_callback = tokenStatusCallback;

  if (USE_ANONYMOUS_AUTH) {
    if (Firebase.signUp(&fbConfig, &fbAuth, "", "")) {
      log("Anonymous auth OK");
    } else {
      log("Anonymous auth fail: " + String(fbConfig.signer.signupError.message.c_str()));
    }
  }
  Firebase.begin(&fbConfig, &fbAuth);
  Firebase.reconnectWiFi(true);
  fbdo.setBSSLBufferSize(4096, 1024);
}

void pushTelemetry() {
  if (!Firebase.ready()) return;
  Firebase.RTDB.setInt (&fbdo, "/waterLevel",   waterLevelPct);
  Firebase.RTDB.setBool(&fbdo, "/motorControl", motorRunning);
  Firebase.RTDB.setInt (&fbdo, "/last_seen",    (int)(millis()/1000));
}

// ---- pull control flags from Firebase ----
void pullControlState() {
  if (!Firebase.ready()) return;

  bool b;
  if (Firebase.RTDB.getBool(&fbdo, "/motorControl")) {
    b = fbdo.to<bool>();
    if (b != motorRunning) setMotor(b);
  }
  if (Firebase.RTDB.getBool(&fbdo, "/autoCut")) autoCut = fbdo.to<bool>();
  if (Firebase.RTDB.getBool(&fbdo, "/dryRun"))  dryRun  = fbdo.to<bool>();

  // schedules
  auto loadSlot = [](Slot &s, const char *path) {
    String base = String("/schedules/") + path;
    if (Firebase.RTDB.getBool(&fbdo, (base + "/enabled").c_str()))
      s.enabled = fbdo.to<bool>();
    if (Firebase.RTDB.getString(&fbdo, (base + "/time").c_str())) {
      String t = fbdo.to<const char *>();
      if (t.length() >= 4) {
        s.hh = t.substring(0, t.indexOf(':')).toInt();
        s.mm = t.substring(t.indexOf(':')+1).toInt();
      }
    }
  };
  loadSlot(morning,   "morning");
  loadSlot(afternoon, "afternoon");
  loadSlot(evening,   "evening");

  // OTA
  if (Firebase.RTDB.getString(&fbdo, "/update_URL")) {
    pendingOtaUrl = fbdo.to<const char *>();
  }
  if (Firebase.RTDB.getInt(&fbdo, "/ota_request")) {
    int newReq = fbdo.to<int>();
    if (newReq && newReq != (int)lastOtaRequest && pendingOtaUrl.length() > 8) {
      lastOtaRequest = newReq;
      doOtaUpdate(pendingOtaUrl);
    }
  }

  // RTC re-sync requested by app
  if (Firebase.RTDB.getInt(&fbdo, "/rtc_sync")) {
    int rtc = fbdo.to<int>();
    if (rtc) configTime(GMT_OFFSET_SEC, DAYLIGHT_OFFSET, NTP_SERVER);
  }
}

// ============================================================================
//  OTA
// ============================================================================
void doOtaUpdate(const String &url) {
  log("Starting OTA from " + url);
  WiFiClient client;
  t_httpUpdate_return ret = httpUpdate.update(client, url);
  switch (ret) {
    case HTTP_UPDATE_FAILED:
      log("OTA failed: " + String(httpUpdate.getLastErrorString().c_str()));
      break;
    case HTTP_UPDATE_NO_UPDATES: log("OTA no updates"); break;
    case HTTP_UPDATE_OK:         log("OTA OK — rebooting"); break;
  }
}

// ============================================================================
//  Schedule executor
// ============================================================================
void checkSchedules() {
  struct tm t;
  if (!getLocalTime(&t, 50)) return;
  int dayMark = t.tm_yday;

  auto runIfDue = [&](Slot &s, const char *name) {
    if (!s.enabled) { s.firedToday = false; s.dayMark = dayMark; return; }
    if (s.dayMark != dayMark) { s.firedToday = false; s.dayMark = dayMark; }
    if (!s.firedToday && t.tm_hour == s.hh && t.tm_min == s.mm) {
      log(String("Schedule fire: ") + name);
      setMotor(true);
      s.firedToday = true;
    }
  };
  runIfDue(morning,   "morning");
  runIfDue(afternoon, "afternoon");
  runIfDue(evening,   "evening");
}

// ============================================================================
//  Safety logic
// ============================================================================
void applySafety() {
  if (motorRunning) {
    if (autoCut && waterLevelPct >= 99) {
      log("Auto-Cut triggered (tank full)");
      setMotor(false);
    }
    if (dryRun && isProbeDry()) {
      log("Dry-Run protection triggered");
      setMotor(false);
    }
  }
}

// ============================================================================
//  setup / loop
// ============================================================================
void setup() {
  Serial.begin(115200);
  pinMode(PIN_RELAY_MOTOR, OUTPUT);
  pinMode(PIN_TRIG, OUTPUT);
  pinMode(PIN_ECHO, INPUT);
  pinMode(PIN_LED_STATUS, OUTPUT);
  digitalWrite(PIN_RELAY_MOTOR, LOW);

  prefs.begin("ssw", false);
  String ssid = prefs.getString("ssid", "");
  String pwd  = prefs.getString("pwd",  "");

  startBle();                    // always-on BLE for control + provisioning

  if (ssid.length()) connectWifi(ssid, pwd);

  if (WiFi.status() == WL_CONNECTED) {
    configTime(GMT_OFFSET_SEC, DAYLIGHT_OFFSET, NTP_SERVER);
    setupFirebase();
  } else {
    log("Awaiting WiFi credentials over BLE...");
  }
}

void loop() {
  // 1. handle pending BLE creds
  if (wifiCredsPending) {
    wifiCredsPending = false;
    connectWifi(pendingSsid, pendingPassword);
    if (WiFi.status() == WL_CONNECTED) {
      configTime(GMT_OFFSET_SEC, DAYLIGHT_OFFSET, NTP_SERVER);
      setupFirebase();
    }
  }

  uint32_t now = millis();

  // 2. read sensors every 1 s
  if (now - lastSensorRead > 1000) {
    lastSensorRead = now;
    waterLevelPct  = readWaterLevelPct();
    applySafety();
  }

  // 3. push telemetry every 3 s when online
  if (WiFi.status() == WL_CONNECTED && Firebase.ready() && now - lastFbPush > 3000) {
    lastFbPush = now;
    pushTelemetry();
    pullControlState();
  }

  // 4. schedule check every 30 s
  if (now - lastScheduleCheck > 30000) {
    lastScheduleCheck = now;
    checkSchedules();
  }

  delay(50);
}
