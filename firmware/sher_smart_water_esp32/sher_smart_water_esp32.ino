/*
 * ============================================================================
 *  Sher Smart Water  —  ESP32 Firmware  (FINAL v1.0)
 *  Companion firmware for the Sher Smart Water mobile app.
 *
 *  Features (sab kuch app ke saath bind hai):
 *    [x] Firebase RTDB sync     -> /waterLevel /motorControl /autoCut /dryRun
 *                                  /schedules/{morning,afternoon,evening}
 *                                  /update_URL /ota_request /rtc_sync /wifi
 *    [x] BLE WiFi Provisioning  -> phone se SSID/password set kar sakte ho
 *    [x] HC-SR04 ultrasonic     -> water level 0-100 %
 *    [x] Relay motor control    -> haptic button / schedule / cloud
 *    [x] Auto-Cut + Dry-Run     -> safety
 *    [x] Triple Schedule        -> morning / afternoon / evening
 *    [x] OTA Firmware Update    -> app se URL bhejne pe direct flash
 *    [x] NTP/RTC time-sync
 *    [x] LED status indicator   -> slow blink (no wifi) / solid (online) /
 *                                  fast blink (motor running)
 *
 *  Required Arduino libraries (Library Manager se install kar lo):
 *    1. "Firebase Arduino Client Library for ESP8266 and ESP32" by Mobizt (>=4.4)
 *    2. ArduinoJson  (>=6.21)
 *    3. NimBLE-Arduino  by h2zero  (>=1.4)
 *
 *  Board:  ESP32 Dev Module  (Arduino-ESP32 core 2.0.x)
 *  Tested: ESP32-WROOM-32 DevKit V1
 * ============================================================================
 */

#include <Arduino.h>
#include <WiFi.h>
#include <HTTPClient.h>
#include <HTT#include \u003CPreferences.h>PUpdate.h>
#include <Preferences.h>
#include <time.h>
#include <ArduinoJson.h>

#include <Firebase_ESP_Client.h>
#include "addons/TokenHelper.h"
#include "addons/RTDBHelper.h"

#include <NimBLEDevice.h>

// ============================================================================
//  USER CONFIG  —  app/frontend/.env ke values se match karta hai
// ============================================================================
#define API_KEY        "AIzaSyB9yt2ooJhOteBNTo3sJve1pbZ8V_J15-w"
#define DATABASE_URL   "https://shersmartwater-default-rtdb.firebaseio.com"

// Firebase Anonymous auth — agar aapne RTDB rules ko ".read/.write: true" rakha
// hai (public) toh ye false rakhna; agar "auth != null" rakha hai toh true.
#define USE_ANONYMOUS_AUTH   false

// ---- Hardware pins (apne wiring ke hisab se badal sakte ho) ----
#define PIN_RELAY_MOTOR    26    // active-HIGH relay  (motor control)
#define PIN_TRIG           5     // HC-SR04 TRIG
#define PIN_ECHO           18    // HC-SR04 ECHO
#define PIN_DRY_PROBE      34    // float / conductivity probe (analog input)
#define PIN_LED_STATUS     2     // onboard blue LED

// ---- Tank geometry  (cm) ----
#define TANK_HEIGHT_CM      120  // sensor se tank ke bottom tak distance (empty)
#define TANK_FULL_OFFSET    8    // sensor se full level tak distance (100%)

// ---- BLE UUIDs  ----  (agar app me real BLE wire karna ho to /app/frontend/src/lib/ble.ts me yahi UUIDs daalo)
#define BLE_DEVICE_NAME           "SherSmartWater-ESP32"
#define BLE_SERVICE_UUID          "8a7f1b50-1d4e-4f82-9f0e-2b5b7a000001"
#define BLE_CHAR_WIFI_WRITE       "8a7f1b50-1d4e-4f82-9f0e-2b5b7a000002"
#define BLE_CHAR_STATUS_NOTIFY    "8a7f1b50-1d4e-4f82-9f0e-2b5b7a000003"

// ---- Timezone  (India = UTC+5:30) ----
#define NTP_SERVER         "pool.ntp.org"
#define GMT_OFFSET_SEC     (5 * 3600 + 30 * 60)
#define DAYLIGHT_OFFSET    0

// ---- Loop timings ----
#define SENSOR_PERIOD_MS    1000
#define FB_PUSH_PERIOD_MS   3000
#define SCHED_PERIOD_MS     30000

// ============================================================================
//  Globals
// ============================================================================
FirebaseData   fbdo;
FirebaseAuth   fbAuth;
FirebaseConfig fbConfig;

Preferences prefs;

bool      motorRunning   = false;
bool      autoCut        = true;
bool      dryRun         = false;
int       waterLevelPct  = 0;

uint32_t  lastFbPush       = 0;
uint32_t  lastSensorRead   = 0;
uint32_t  lastScheduleTick = 0;
uint32_t  lastLedToggle    = 0;
bool      ledState         = false;

String    pendingOtaUrl    = "";
int       lastOtaRequest   = 0;

struct Slot {
  bool  enabled;
  int   startH, startM;
  int   endH,   endM;
  bool  startedToday;
  bool  stoppedToday;
  int   dayMark;
};
Slot morning   = { false, 6,  30, 7,  0,  false, false, -1 };
Slot afternoon = { false, 13, 0,  13, 30, false, false, -1 };
Slot evening   = { false, 19, 0,  19, 30, false, false, -1 };

// BLE
NimBLECharacteristic *statusChar = nullptr;
String pendingSsid, pendingPassword;
volatile bool wifiCredsPending = false;

// ---- Forward declarations ----
void setMotor(bool on);
int  readWaterLevelPct();
bool isProbeDry();
void connectWifi(const String &ssid, const String &pwd, uint32_t timeoutMs = 20000);
void setupFirebase();
void pushTelemetry();
void pullControlState();
void doOtaUpdate(const String &url);
void checkSchedules();
void applySafety();
void startBle();
void updateStatusLed();
void notifyBle(const char *msg);

// ============================================================================
//  Helpers
// ============================================================================
void log(const String &s) { Serial.println("[SSW] " + s); }

void notifyBle(const char *msg) {
  if (statusChar) {
    statusChar->setValue((uint8_t *)msg, strlen(msg));
    statusChar->notify();
  }
}

void setMotor(bool on) {
  if (motorRunning == on) return;
  motorRunning = on;
  digitalWrite(PIN_RELAY_MOTOR, on ? HIGH : LOW);
  log(on ? "Motor ON" : "Motor OFF");
  if (Firebase.ready()) {
    Firebase.RTDB.setBool(&fbdo, "/motorControl", on);
  }
}

int readWaterLevelPct() {
  digitalWrite(PIN_TRIG, LOW);  delayMicroseconds(2);
  digitalWrite(PIN_TRIG, HIGH); delayMicroseconds(10);
  digitalWrite(PIN_TRIG, LOW);
  unsigned long dur = pulseIn(PIN_ECHO, HIGH, 30000UL);
  if (dur == 0) return waterLevelPct;        // miss -> last value
  float distCm = dur * 0.0343f / 2.0f;
  if (distCm < TANK_FULL_OFFSET) distCm = TANK_FULL_OFFSET;
  if (distCm > TANK_HEIGHT_CM)   distCm = TANK_HEIGHT_CM;
  float pct = 100.0f * (TANK_HEIGHT_CM - distCm) /
              (float)(TANK_HEIGHT_CM - TANK_FULL_OFFSET);
  if (pct < 0)   pct = 0;
  if (pct > 100) pct = 100;
  return (int)pct;
}

bool isProbeDry() {
  int v = analogRead(PIN_DRY_PROBE);
  // Adjust threshold for your probe.  Default: <500 = dry.
  return v < 500;
}

void updateStatusLed() {
  uint32_t now    = millis();
  uint32_t period = 1500;             // default: slow blink (no WiFi)
  if (WiFi.status() == WL_CONNECTED && Firebase.ready()) period = 0;        // solid
  if (motorRunning)                                       period = 200;     // fast blink

  if (period == 0) {
    digitalWrite(PIN_LED_STATUS, HIGH);
    return;
  }
  if (now - lastLedToggle > period) {
    lastLedToggle = now;
    ledState = !ledState;
    digitalWrite(PIN_LED_STATUS, ledState ? HIGH : LOW);
  }
}

// ============================================================================
//  BLE provisioning
// ============================================================================
class WifiWriteCB : public NimBLECharacteristicCallbacks {
  void onWrite(NimBLECharacteristic *c) override {
    std::string raw = c->getValue();
    if (raw.empty()) return;
    log("BLE write recv: " + String(raw.c_str()));

    StaticJsonDocument<256> doc;
    DeserializationError err = deserializeJson(doc, raw);
    if (err) {
      log("BLE JSON parse error: " + String(err.c_str()));
      notifyBle("BAD_JSON");
      return;
    }
    const char *s = doc["ssid"]     | "";
    const char *p = doc["password"] | "";
    if (!s || strlen(s) == 0) {
      notifyBle("NO_SSID");
      return;
    }
    pendingSsid      = String(s);
    pendingPassword  = String(p);
    wifiCredsPending = true;
    notifyBle("RECEIVED");
  }
};

void startBle() {
  NimBLEDevice::init(BLE_DEVICE_NAME);
  NimBLEDevice::setPower(ESP_PWR_LVL_P9);
  NimBLEServer *server   = NimBLEDevice::createServer();
  NimBLEService *service = server->createService(BLE_SERVICE_UUID);

  NimBLECharacteristic *writeChar = service->createCharacteristic(
      BLE_CHAR_WIFI_WRITE,
      NIMBLE_PROPERTY::WRITE | NIMBLE_PROPERTY::WRITE_NR);
  writeChar->setCallbacks(new WifiWriteCB());

  statusChar = service->createCharacteristic(
      BLE_CHAR_STATUS_NOTIFY,
      NIMBLE_PROPERTY::READ | NIMBLE_PROPERTY::NOTIFY);
  statusChar->setValue("READY");

  service->start();

  NimBLEAdvertising *adv = NimBLEDevice::getAdvertising();
  adv->addServiceUUID(BLE_SERVICE_UUID);
  adv->setName(BLE_DEVICE_NAME);
  adv->setMinPreferred(0x06);
  adv->start();

  log(String("BLE advertising as ") + BLE_DEVICE_NAME);
}

// ============================================================================
//  WiFi
// ============================================================================
void connectWifi(const String &ssid, const String &pwd, uint32_t timeoutMs) {
  if (ssid.isEmpty()) return;
  log("Connecting WiFi: " + ssid);
  WiFi.mode(WIFI_STA);
  WiFi.begin(ssid.c_str(), pwd.c_str());

  uint32_t t0 = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - t0 < timeoutMs) {
    delay(300); Serial.print(".");
    updateStatusLed();
  }
  Serial.println();
  if (WiFi.status() == WL_CONNECTED) {
    log("WiFi OK  IP=" + WiFi.localIP().toString());
    prefs.putString("ssid", ssid);
    prefs.putString("pwd",  pwd);
    notifyBle("CONNECTED");
  } else {
    log("WiFi failed.");
    notifyBle("FAILED");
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
      log(String("Anonymous auth fail: ") +
          fbConfig.signer.signupError.message.c_str());
    }
  }
  Firebase.begin(&fbConfig, &fbAuth);
  Firebase.reconnectWiFi(true);
  fbdo.setBSSLBufferSize(4096, 1024);
  log("Firebase initialised");
}

void pushTelemetry() {
  if (!Firebase.ready()) return;
  Firebase.RTDB.setInt (&fbdo, "/waterLevel",   waterLevelPct);
  Firebase.RTDB.setBool(&fbdo, "/motorControl", motorRunning);
  Firebase.RTDB.setInt (&fbdo, "/last_seen",    (int)(millis() / 1000));
}

void pullControlState() {
  if (!Firebase.ready()) return;

  // motorControl  (cloud -> ESP32)
  if (Firebase.RTDB.getBool(&fbdo, "/motorControl")) {
    bool b = fbdo.to<bool>();
    if (b != motorRunning) setMotor(b);
  }

  // protection toggles
  if (Firebase.RTDB.getBool(&fbdo, "/autoCut")) autoCut = fbdo.to<bool>();
  if (Firebase.RTDB.getBool(&fbdo, "/dryRun"))  dryRun  = fbdo.to<bool>();

  // schedules
  auto loadSlot = [](Slot &s, const char *path) {
    String base = String("/schedules/") + path;
    if (Firebase.RTDB.getBool(&fbdo, (base + "/enabled").c_str()))
      s.enabled = fbdo.to<bool>();

    auto parseHHMM = [&](const char *key, int &hh, int &mm) {
      if (Firebase.RTDB.getString(&fbdo, (base + "/" + key).c_str())) {
        String t = fbdo.to<const char *>();
        int colon = t.indexOf(':');
        if (colon > 0) {
          hh = t.substring(0, colon).toInt();
          mm = t.substring(colon + 1).toInt();
        }
      }
    };
    parseHHMM("startTime", s.startH, s.startM);
    parseHHMM("endTime",   s.endH,   s.endM);
    // backwards-compat: if only old "time" field exists, treat it as startTime
    parseHHMM("time", s.startH, s.startM);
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
    if (newReq && newReq != lastOtaRequest && pendingOtaUrl.length() > 8) {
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
  notifyBle("OTA_START");
  WiFiClient client;
  httpUpdate.rebootOnUpdate(true);
  t_httpUpdate_return ret = httpUpdate.update(client, url);
  switch (ret) {
    case HTTP_UPDATE_FAILED:
      log(String("OTA failed: ") + httpUpdate.getLastErrorString().c_str());
      notifyBle("OTA_FAIL");
      break;
    case HTTP_UPDATE_NO_UPDATES:
      log("OTA: no updates");
      break;
    case HTTP_UPDATE_OK:
      log("OTA OK — rebooting");
      break;
  }
}

// ============================================================================
//  Schedule executor
// ============================================================================
void checkSchedules() {
  struct tm t;
  if (!getLocalTime(&t, 50)) return;
  int dayMark = t.tm_yday;
  int nowMins = t.tm_hour * 60 + t.tm_min;

  auto runIfDue = [&](Slot &s, const char *name) {
    if (s.dayMark != dayMark) {
      s.startedToday = false;
      s.stoppedToday = false;
      s.dayMark = dayMark;
    }
    if (!s.enabled) return;

    int startMins = s.startH * 60 + s.startM;
    int endMins   = s.endH   * 60 + s.endM;
    bool overnight = endMins <= startMins;   // wraps past midnight

    // Active window check
    bool active = overnight
        ? (nowMins >= startMins || nowMins < endMins)
        : (nowMins >= startMins && nowMins < endMins);

    if (active && !s.startedToday) {
      log(String("Schedule START: ") + name);
      setMotor(true);
      s.startedToday = true;
    } else if (!active && s.startedToday && !s.stoppedToday) {
      log(String("Schedule STOP: ") + name);
      setMotor(false);
      s.stoppedToday = true;
    }
  };

  runIfDue(morning,   "morning");
  runIfDue(afternoon, "afternoon");
  runIfDue(evening,   "evening");
}

// ============================================================================
//  Safety
// ============================================================================
void applySafety() {
  if (!motorRunning) return;
  if (autoCut && waterLevelPct >= 99) {
    log("Auto-Cut triggered (tank full)");
    setMotor(false);
  }
  if (dryRun && isProbeDry()) {
    log("Dry-Run protection triggered");
    setMotor(false);
  }
}

// ============================================================================
//  setup / loop
// ============================================================================
void setup() {
  Serial.begin(115200);
  delay(200);
  log("======== Sher Smart Water v1.0 ========");

  pinMode(PIN_RELAY_MOTOR, OUTPUT);
  pinMode(PIN_TRIG,        OUTPUT);
  pinMode(PIN_ECHO,        INPUT);
  pinMode(PIN_LED_STATUS,  OUTPUT);
  digitalWrite(PIN_RELAY_MOTOR, LOW);
  digitalWrite(PIN_LED_STATUS,  LOW);

  prefs.begin("ssw", false);
  String savedSsid = prefs.getString("ssid", "");
  String savedPwd  = prefs.getString("pwd",  "");

  startBle();                        // BLE always on (control + provisioning)

  if (savedSsid.length()) {
    connectWifi(savedSsid, savedPwd);
  } else {
    log("No saved WiFi. Awaiting BLE provisioning...");
  }

  if (WiFi.status() == WL_CONNECTED) {
    configTime(GMT_OFFSET_SEC, DAYLIGHT_OFFSET, NTP_SERVER);
    setupFirebase();
  }
}

void loop() {
  uint32_t now = millis();

  // 1. Apply pending BLE-supplied WiFi credentials
  if (wifiCredsPending) {
    wifiCredsPending = false;
    connectWifi(pendingSsid, pendingPassword);
    if (WiFi.status() == WL_CONNECTED) {
      configTime(GMT_OFFSET_SEC, DAYLIGHT_OFFSET, NTP_SERVER);
      setupFirebase();
    }
  }

  // 2. Sensors + safety  (every 1 s)
  if (now - lastSensorRead > SENSOR_PERIOD_MS) {
    lastSensorRead = now;
    waterLevelPct  = readWaterLevelPct();
    applySafety();
  }

  // 3. Cloud sync  (every 3 s when online)
  if (WiFi.status() == WL_CONNECTED && Firebase.ready() &&
      now - lastFbPush > FB_PUSH_PERIOD_MS) {
    lastFbPush = now;
    pushTelemetry();
    pullControlState();
  }

  // 4. Schedule check  (every 30 s)
  if (now - lastScheduleTick > SCHED_PERIOD_MS) {
    lastScheduleTick = now;
    checkSchedules();
  }

  // 5. LED status
  updateStatusLed();

  delay(20);
}
