/*
 * ============================================================================
 *  Sher Smart Water  —  ESP32 Firmware  (FINAL v2.0)
 *  Hardware:
 *    - ESP32 DevKit
 *    - DS3231 RTC (I2C: SDA=GPIO21, SCL=GPIO22)
 *    - 16x2 LCD with I2C backpack (PCF8574, addr 0x27, same I2C bus)
 *    - 1-channel relay module (motor control)
 *    - Optional: HC-SR04 ultrasonic (water level)
 *    - Optional: dry-run probe (analog)
 *    - Physical push button (manual motor ON/OFF)
 *
 *  Hybrid connectivity:
 *    [x] Online  -> Firebase RTDB (control from anywhere)
 *    [x] Offline -> BLE (control from nearby phone, ~10 m)
 *    [x] Always  -> Physical button (instant local toggle)
 *
 *  Required Arduino libraries (Library Manager):
 *    1. Firebase Arduino Client Library (Mobizt)  v4.4+
 *    2. ArduinoJson                                v6.21+
 *    3. NimBLE-Arduino  (h2zero)                   v1.4+
 *    4. RTClib  (Adafruit)                         v2.1+
 *    5. LiquidCrystal_I2C  (Frank de Brabander)    v1.1.2+
 *
 *  Board: ESP32 Dev Module (Arduino-ESP32 core 2.0.x)
 * ============================================================================
 */

#include <Arduino.h>
#include <Wire.h>
#include <WiFi.h>
#include <HTTPClient.h>
#include <HTTPUpdate.h>
#include <Preferences.h>
#include <time.h>
#include <ArduinoJson.h>

#include <Firebase_ESP_Client.h>
#include "addons/TokenHelper.h"
#include "addons/RTDBHelper.h"

#include <NimBLEDevice.h>
#include <RTClib.h>
#include <LiquidCrystal_I2C.h>

// NimBLE v2.x changed callback signatures (added NimBLEConnInfo&) and removed
// NimBLEAdvertising::setMinPreferred(). We detect the version via a header
// that only exists in v2 and use the correct API for each.
#if __has_include(<NimBLEConnInfo.h>)
  #define NIMBLE_V2 1
#else
  #define NIMBLE_V2 0
#endif

// ============================================================================
//  USER CONFIG
// ============================================================================
// Sher Smart Water — real project keys (owner: user's Firebase)
#define API_KEY        "AIzaSyBvvR99hvx6WaLMOCLbkhgMZfwz3Qx6STU"
#define DATABASE_URL   "https://sher-smart-water-default-rtdb.firebaseio.com"
#define USE_ANONYMOUS_AUTH   true   // enable anonymous auth so RTDB writes work

// ---- Hardware pins ----
#define PIN_RELAY_MOTOR     26    // active-HIGH relay
#define PIN_MANUAL_BUTTON   4     // physical button (to GND, internal pullup)
#define PIN_LED_STATUS      2     // onboard blue LED

// Optional sensors — agar nahi laga to bhi firmware chalega
#define PIN_TRIG            5     // HC-SR04 TRIG  (set to -1 if not used)
#define PIN_ECHO            18    // HC-SR04 ECHO
#define PIN_DRY_PROBE       34    // analog dry-run probe (set to -1 if not used)

// I2C (RTC + LCD share these)
#define PIN_SDA             21
#define PIN_SCL             22
#define LCD_I2C_ADDR        0x27   // common; try 0x3F if blank
#define LCD_COLS            16
#define LCD_ROWS            2

// ---- Tank geometry (cm) ----
#define TANK_HEIGHT_CM      120
#define TANK_FULL_OFFSET    8

// ---- BLE UUIDs ----
#define BLE_DEVICE_NAME           "SherSmartWater-ESP32"
#define BLE_SERVICE_UUID          "8a7f1b50-1d4e-4f82-9f0e-2b5b7a000001"
#define BLE_CHAR_WIFI_WRITE       "8a7f1b50-1d4e-4f82-9f0e-2b5b7a000002"
#define BLE_CHAR_STATUS_NOTIFY    "8a7f1b50-1d4e-4f82-9f0e-2b5b7a000003"
#define BLE_CHAR_MOTOR_CONTROL    "8a7f1b50-1d4e-4f82-9f0e-2b5b7a000004"  // app -> ESP32 ("ON"/"OFF")
#define BLE_CHAR_TELEMETRY        "8a7f1b50-1d4e-4f82-9f0e-2b5b7a000005"  // ESP32 -> app (JSON)

// ---- Timezone (India = UTC+5:30) ----
#define NTP_SERVER         "pool.ntp.org"
#define GMT_OFFSET_SEC     (5 * 3600 + 30 * 60)
#define DAYLIGHT_OFFSET    0

// ---- Loop timings ----
#define SENSOR_PERIOD_MS    1000
#define FB_PUSH_PERIOD_MS   3000
#define BLE_PUSH_PERIOD_MS  2000
#define SCHED_PERIOD_MS     30000
#define LCD_REFRESH_MS      500
#define BUTTON_DEBOUNCE_MS  50

// ============================================================================
//  Globals
// ============================================================================
FirebaseData   fbdo;
FirebaseAuth   fbAuth;
FirebaseConfig fbConfig;

Preferences   prefs;
RTC_DS3231    rtc;
LiquidCrystal_I2C lcd(LCD_I2C_ADDR, LCD_COLS, LCD_ROWS);
bool rtcOk = false;
bool lcdOk = false;

bool      motorRunning   = false;
bool      autoCut        = true;
bool      dryRun         = false;
int       waterLevelPct  = 0;

// Auto-cut grace: only cut motor after tank has been at/above 100% for
// AUTO_CUT_GRACE_MS continuously. Prevents premature cut when the
// ultrasonic reading briefly touches 99/100 due to noise.
#define AUTO_CUT_TARGET_PCT   100
#define AUTO_CUT_GRACE_MS     6000    // 6s continuous at target
uint32_t  autoCutFirstMs   = 0;       // 0 = not currently at target

uint32_t  lastFbPush       = 0;
uint32_t  lastBlePush      = 0;
uint32_t  lastSensorRead   = 0;
uint32_t  lastScheduleTick = 0;
uint32_t  lastLcdRefresh   = 0;
uint32_t  lastLedToggle    = 0;
bool      ledState         = false;

String    pendingOtaUrl    = "";
int       lastOtaRequest   = 0;

// Button debounce
int       btnLastReading   = HIGH;
int       btnStableState   = HIGH;
uint32_t  btnLastChangeMs  = 0;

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
NimBLECharacteristic *statusChar    = nullptr;
NimBLECharacteristic *telemetryChar = nullptr;
String pendingSsid, pendingPassword;
volatile bool wifiCredsPending = false;
volatile bool bleMotorRequest  = false;
volatile bool bleMotorTarget   = false;

// ---- Forward declarations ----
void setMotor(bool on, const char *source = "unknown");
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
void pushBleTelemetry();
void updateStatusLed();
void notifyBle(const char *msg);
void readManualButton();
void updateLcd();
void syncRtcFromNtp();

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

void setMotor(bool on, const char *source) {
  if (motorRunning == on) return;
  motorRunning = on;
  digitalWrite(PIN_RELAY_MOTOR, on ? HIGH : LOW);
  log(String("Motor ") + (on ? "ON" : "OFF") + " (src=" + source + ")");
  if (Firebase.ready()) Firebase.RTDB.setBool(&fbdo, "/motorControl", on);
  if (lcdOk) { lastLcdRefresh = 0; }  // force LCD refresh
}

int readWaterLevelPct() {
  if (PIN_TRIG < 0 || PIN_ECHO < 0) return waterLevelPct;
  digitalWrite(PIN_TRIG, LOW);  delayMicroseconds(2);
  digitalWrite(PIN_TRIG, HIGH); delayMicroseconds(10);
  digitalWrite(PIN_TRIG, LOW);
  unsigned long dur = pulseIn(PIN_ECHO, HIGH, 30000UL);
  if (dur == 0) return waterLevelPct;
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
  if (PIN_DRY_PROBE < 0) return false;
  return analogRead(PIN_DRY_PROBE) < 500;
}

void updateStatusLed() {
  uint32_t now = millis();
  uint32_t period = 1500;
  if (WiFi.status() == WL_CONNECTED && Firebase.ready()) period = 0;
  if (motorRunning) period = 200;
  if (period == 0) { digitalWrite(PIN_LED_STATUS, HIGH); return; }
  if (now - lastLedToggle > period) {
    lastLedToggle = now;
    ledState = !ledState;
    digitalWrite(PIN_LED_STATUS, ledState ? HIGH : LOW);
  }
}

// ============================================================================
//  Physical button (debounced toggle)
// ============================================================================
void readManualButton() {
  int reading = digitalRead(PIN_MANUAL_BUTTON);   // LOW = pressed
  if (reading != btnLastReading) {
    btnLastChangeMs = millis();
    btnLastReading  = reading;
  }
  if (millis() - btnLastChangeMs > BUTTON_DEBOUNCE_MS) {
    if (reading != btnStableState) {
      btnStableState = reading;
      if (btnStableState == LOW) {   // fresh press
        setMotor(!motorRunning, "button");
      }
    }
  }
}

// ============================================================================
//  LCD
// ============================================================================
void updateLcd() {
  if (!lcdOk) return;
  if (millis() - lastLcdRefresh < LCD_REFRESH_MS) return;
  lastLcdRefresh = millis();

  // Line 1: "Motor: ON   85%"   (motor state + tank %)
  // Line 2: "12:45  CLOUD" / "BLE" / "OFFLINE"
  char l1[17], l2[17];
  snprintf(l1, sizeof(l1), "Motor:%-3s   %3d%%",
           motorRunning ? "ON" : "OFF", waterLevelPct);

  // time from RTC if available, else NTP/system
  int hh = 0, mm = 0;
  if (rtcOk) {
    DateTime now = rtc.now();
    hh = now.hour(); mm = now.minute();
  } else {
    struct tm t;
    if (getLocalTime(&t, 10)) { hh = t.tm_hour; mm = t.tm_min; }
  }

  const char *mode;
  if (WiFi.status() == WL_CONNECTED && Firebase.ready()) mode = "CLOUD";
  else if (NimBLEDevice::getServer() &&
           NimBLEDevice::getServer()->getConnectedCount() > 0) mode = "BLE  ";
  else mode = "LOCAL";
  snprintf(l2, sizeof(l2), "%02d:%02d      %s", hh, mm, mode);

  lcd.setCursor(0, 0); lcd.print(l1);
  lcd.setCursor(0, 1); lcd.print(l2);
}

// ============================================================================
//  RTC <-> NTP sync
// ============================================================================
void syncRtcFromNtp() {
  if (!rtcOk) return;
  struct tm t;
  if (!getLocalTime(&t, 1000)) return;
  rtc.adjust(DateTime(t.tm_year + 1900, t.tm_mon + 1, t.tm_mday,
                      t.tm_hour, t.tm_min, t.tm_sec));
  log("RTC synced from NTP");
}

// ============================================================================
//  BLE
// ============================================================================
class WifiWriteCB : public NimBLECharacteristicCallbacks {
#if NIMBLE_V2
  void onWrite(NimBLECharacteristic *c, NimBLEConnInfo &connInfo) override {
#else
  void onWrite(NimBLECharacteristic *c) override {
#endif
    std::string raw = c->getValue();
    if (raw.empty()) return;
    log("BLE WiFi write: " + String(raw.c_str()));
    StaticJsonDocument<256> doc;
    if (deserializeJson(doc, raw)) { notifyBle("BAD_JSON"); return; }
    const char *s = doc["ssid"]     | "";
    const char *p = doc["password"] | "";
    if (!s || strlen(s) == 0) { notifyBle("NO_SSID"); return; }
    pendingSsid      = String(s);
    pendingPassword  = String(p);
    wifiCredsPending = true;
    notifyBle("RECEIVED");
  }
};

class MotorWriteCB : public NimBLECharacteristicCallbacks {
#if NIMBLE_V2
  void onWrite(NimBLECharacteristic *c, NimBLEConnInfo &connInfo) override {
#else
  void onWrite(NimBLECharacteristic *c) override {
#endif
    std::string raw = c->getValue();
    if (raw.empty()) return;
    String v = String(raw.c_str()); v.trim(); v.toUpperCase();
    log("BLE motor write: " + v);
    if (v == "ON" || v == "1" || v == "TRUE") {
      bleMotorTarget = true;  bleMotorRequest = true;
    } else if (v == "OFF" || v == "0" || v == "FALSE") {
      bleMotorTarget = false; bleMotorRequest = true;
    } else if (v == "TOGGLE") {
      bleMotorTarget = !motorRunning; bleMotorRequest = true;
    }
  }
};

void startBle() {
  NimBLEDevice::init(BLE_DEVICE_NAME);
#if NIMBLE_V2
  NimBLEDevice::setPower(3);   // v2 takes int8 dBm (approx +9dBm)
#else
  NimBLEDevice::setPower(ESP_PWR_LVL_P9);
#endif
  NimBLEServer  *server  = NimBLEDevice::createServer();
  NimBLEService *service = server->createService(BLE_SERVICE_UUID);

  NimBLECharacteristic *writeChar = service->createCharacteristic(
      BLE_CHAR_WIFI_WRITE,
      NIMBLE_PROPERTY::WRITE | NIMBLE_PROPERTY::WRITE_NR);
  writeChar->setCallbacks(new WifiWriteCB());

  NimBLECharacteristic *motorChar = service->createCharacteristic(
      BLE_CHAR_MOTOR_CONTROL,
      NIMBLE_PROPERTY::WRITE | NIMBLE_PROPERTY::WRITE_NR);
  motorChar->setCallbacks(new MotorWriteCB());

  statusChar = service->createCharacteristic(
      BLE_CHAR_STATUS_NOTIFY,
      NIMBLE_PROPERTY::READ | NIMBLE_PROPERTY::NOTIFY);
  statusChar->setValue("READY");

  telemetryChar = service->createCharacteristic(
      BLE_CHAR_TELEMETRY,
      NIMBLE_PROPERTY::READ | NIMBLE_PROPERTY::NOTIFY);
  telemetryChar->setValue("{}");

  service->start();
  NimBLEAdvertising *adv = NimBLEDevice::getAdvertising();
  adv->addServiceUUID(BLE_SERVICE_UUID);
  adv->setName(BLE_DEVICE_NAME);
#if !NIMBLE_V2
  // v1 only — removed in v2 (advertising params now default to sensible values)
  adv->setMinPreferred(0x06);
#endif
  adv->start();
  log(String("BLE advertising as ") + BLE_DEVICE_NAME);
}

void pushBleTelemetry() {
  if (!telemetryChar) return;
  if (!NimBLEDevice::getServer() ||
      NimBLEDevice::getServer()->getConnectedCount() == 0) return;
  char buf[96];
  snprintf(buf, sizeof(buf),
           "{\"motor\":%s,\"level\":%d,\"autoCut\":%s,\"dryRun\":%s}",
           motorRunning ? "true" : "false",
           waterLevelPct,
           autoCut ? "true" : "false",
           dryRun ? "true" : "false");
  telemetryChar->setValue((uint8_t *)buf, strlen(buf));
  telemetryChar->notify();
}

// ============================================================================
//  WiFi / Firebase auto-recovery
// ============================================================================
// Called periodically from loop(). If WiFi drops after a power cut and reconnects
// on its own, we still need to make sure Firebase is re-initialized (setupFirebase
// is only called from setup() by default). We also re-sync NTP + RTC.

bool firebaseInited = false;
uint32_t lastReconnectAttempt = 0;
#define RECONNECT_PERIOD_MS   10000   // try every 10s while offline

void ensureNetworkReady() {
  uint32_t now = millis();
  bool wifiUp = (WiFi.status() == WL_CONNECTED);

  if (!wifiUp) {
    // Try to reconnect using stored creds every RECONNECT_PERIOD_MS.
    if (now - lastReconnectAttempt > RECONNECT_PERIOD_MS) {
      lastReconnectAttempt = now;
      String s = prefs.getString("ssid", "");
      String p = prefs.getString("pwd",  "");
      if (s.length()) {
        log("WiFi down — attempting reconnect...");
        WiFi.disconnect(true, false);
        WiFi.mode(WIFI_STA);
        WiFi.begin(s.c_str(), p.c_str());
      }
    }
    return;
  }

  // WiFi is up. If we haven't set up Firebase yet in this session, do it now.
  if (!firebaseInited) {
    log("WiFi up post-boot — syncing NTP + starting Firebase.");
    configTime(GMT_OFFSET_SEC, DAYLIGHT_OFFSET, NTP_SERVER);
    syncRtcFromNtp();
    setupFirebase();
    firebaseInited = true;
  }
}

void connectWifi(const String &ssid, const String &pwd, uint32_t timeoutMs) {
  if (ssid.isEmpty()) return;
  log("Connecting WiFi: " + ssid);
  WiFi.mode(WIFI_STA);
  WiFi.begin(ssid.c_str(), pwd.c_str());
  uint32_t t0 = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - t0 < timeoutMs) {
    delay(300); Serial.print("."); updateStatusLed();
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
    if (Firebase.signUp(&fbConfig, &fbAuth, "", "")) log("Anonymous auth OK");
    else log(String("Auth fail: ") + fbConfig.signer.signupError.message.c_str());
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
  // /last_seen is the app's heartbeat marker. We push it every FB cycle
  // (~3s). App treats device as OFFLINE if this value stops changing
  // for >15s. Use epoch time if RTC/NTP is set; otherwise fall back to
  // millis()/1000 (still monotonically increasing, still a valid change
  // indicator).
  time_t epoch = time(nullptr);
  int32_t hb = (epoch > 1700000000) ? (int32_t)epoch : (int32_t)(millis() / 1000);
  Firebase.RTDB.setInt(&fbdo, "/last_seen", hb);
  Firebase.RTDB.setBool(&fbdo, "/deviceOnline", true);
  Firebase.RTDB.setBool(&fbdo, "/dryRun", dryRun);
  Firebase.RTDB.setBool(&fbdo, "/autoCut", autoCut);
}

void pullControlState() {
  if (!Firebase.ready()) return;
  if (Firebase.RTDB.getBool(&fbdo, "/motorControl")) {
    bool b = fbdo.to<bool>();
    if (b != motorRunning) setMotor(b, "cloud");
  }
  if (Firebase.RTDB.getBool(&fbdo, "/autoCut")) autoCut = fbdo.to<bool>();
  if (Firebase.RTDB.getBool(&fbdo, "/dryRun"))  dryRun  = fbdo.to<bool>();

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
    parseHHMM("time",      s.startH, s.startM);   // backwards compat
  };
  loadSlot(morning,   "morning");
  loadSlot(afternoon, "afternoon");
  loadSlot(evening,   "evening");

  if (Firebase.RTDB.getString(&fbdo, "/update_URL"))
    pendingOtaUrl = fbdo.to<const char *>();
  if (Firebase.RTDB.getInt(&fbdo, "/ota_request")) {
    int newReq = fbdo.to<int>();
    if (newReq && newReq != lastOtaRequest && pendingOtaUrl.length() > 8) {
      lastOtaRequest = newReq;
      doOtaUpdate(pendingOtaUrl);
    }
  }
  if (Firebase.RTDB.getInt(&fbdo, "/rtc_sync")) {
    int rtc_req = fbdo.to<int>();
    if (rtc_req) {
      configTime(GMT_OFFSET_SEC, DAYLIGHT_OFFSET, NTP_SERVER);
      syncRtcFromNtp();
    }
  }
}

// ============================================================================
//  OTA
// ============================================================================
void doOtaUpdate(const String &url) {
  log("Starting OTA from " + url); notifyBle("OTA_START");
  WiFiClient client;
  httpUpdate.rebootOnUpdate(true);
  t_httpUpdate_return ret = httpUpdate.update(client, url);
  switch (ret) {
    case HTTP_UPDATE_FAILED:
      log(String("OTA failed: ") + httpUpdate.getLastErrorString().c_str());
      notifyBle("OTA_FAIL"); break;
    case HTTP_UPDATE_NO_UPDATES: log("OTA: no updates"); break;
    case HTTP_UPDATE_OK:         log("OTA OK — rebooting"); break;
  }
}

// ============================================================================
//  Schedule executor (start/stop window, uses RTC if available)
// ============================================================================
void checkSchedules() {
  int dayMark, nowMins;
  if (rtcOk) {
    DateTime n = rtc.now();
    dayMark = n.dayOfTheWeek() * 1000 + n.day();   // unique-per-day
    nowMins = n.hour() * 60 + n.minute();
  } else {
    struct tm t;
    if (!getLocalTime(&t, 50)) return;
    dayMark = t.tm_yday;
    nowMins = t.tm_hour * 60 + t.tm_min;
  }

  auto runIfDue = [&](Slot &s, const char *name) {
    if (s.dayMark != dayMark) {
      s.startedToday = false;
      s.stoppedToday = false;
      s.dayMark = dayMark;
    }
    if (!s.enabled) return;
    int startMins = s.startH * 60 + s.startM;
    int endMins   = s.endH   * 60 + s.endM;
    bool overnight = endMins <= startMins;
    bool active = overnight
        ? (nowMins >= startMins || nowMins < endMins)
        : (nowMins >= startMins && nowMins < endMins);
    if (active && !s.startedToday) {
      log(String("Schedule START: ") + name);
      setMotor(true, "schedule");
      s.startedToday = true;
    } else if (!active && s.startedToday && !s.stoppedToday) {
      log(String("Schedule STOP: ") + name);
      setMotor(false, "schedule");
      s.stoppedToday = true;
    }
  };
  runIfDue(morning,   "morning");
  runIfDue(afternoon, "afternoon");
  runIfDue(evening,   "evening");
}

void applySafety() {
  if (!motorRunning) {
    autoCutFirstMs = 0;   // reset while motor is off
    return;
  }
  // Auto-Cut with hysteresis + grace period.
  // Requires water level to STAY at >= AUTO_CUT_TARGET_PCT (100%) for
  // AUTO_CUT_GRACE_MS (6s) before actually cutting the motor.
  if (autoCut) {
    uint32_t now = millis();
    if (waterLevelPct >= AUTO_CUT_TARGET_PCT) {
      if (autoCutFirstMs == 0) {
        autoCutFirstMs = now;
        log("Auto-Cut: tank at 100%, waiting grace period...");
      } else if (now - autoCutFirstMs >= AUTO_CUT_GRACE_MS) {
        log("Auto-Cut fired (100% for 6s)");
        setMotor(false, "safety");
        autoCutFirstMs = 0;
      }
    } else {
      // Level dropped below 100 — reset grace timer.
      if (autoCutFirstMs != 0) {
        log("Auto-Cut grace reset (level fell below 100%)");
      }
      autoCutFirstMs = 0;
    }
  }
  if (dryRun && isProbeDry()) { log("Dry-Run"); setMotor(false, "safety"); }
}

// ============================================================================
//  setup / loop
// ============================================================================
void setup() {
  Serial.begin(115200); delay(200);
  log("======== Sher Smart Water v2.0 ========");

  pinMode(PIN_RELAY_MOTOR,   OUTPUT);
  pinMode(PIN_MANUAL_BUTTON, INPUT_PULLUP);
  pinMode(PIN_LED_STATUS,    OUTPUT);
  if (PIN_TRIG >= 0) pinMode(PIN_TRIG, OUTPUT);
  if (PIN_ECHO >= 0) pinMode(PIN_ECHO, INPUT);
  digitalWrite(PIN_RELAY_MOTOR, LOW);
  digitalWrite(PIN_LED_STATUS,  LOW);

  // I2C bus shared by LCD + RTC
  Wire.begin(PIN_SDA, PIN_SCL);

  // RTC init
  if (rtc.begin()) {
    rtcOk = true;
    if (rtc.lostPower()) {
      log("RTC lost power. Set default time (will sync on WiFi).");
      rtc.adjust(DateTime(2026, 1, 1, 0, 0, 0));
    }
    log("RTC OK");
  } else {
    log("RTC NOT FOUND (continuing without)");
  }

  // LCD init
  lcd.init();
  lcd.backlight();
  lcd.clear();
  lcd.setCursor(0, 0); lcd.print("Sher Smart Water");
  lcd.setCursor(0, 1); lcd.print("Booting...");
  lcdOk = true;     // assume ok; if blank, change LCD_I2C_ADDR to 0x3F

  prefs.begin("ssw", false);
  String savedSsid = prefs.getString("ssid", "");
  String savedPwd  = prefs.getString("pwd",  "");

  startBle();

  if (savedSsid.length()) connectWifi(savedSsid, savedPwd);
  else log("No saved WiFi. Awaiting BLE provisioning...");

  if (WiFi.status() == WL_CONNECTED) {
    configTime(GMT_OFFSET_SEC, DAYLIGHT_OFFSET, NTP_SERVER);
    syncRtcFromNtp();
    setupFirebase();
    firebaseInited = true;
  }
}

void loop() {
  uint32_t now = millis();

  // 0. Manual button (always)
  readManualButton();

  // 0b. BLE motor request
  if (bleMotorRequest) {
    bleMotorRequest = false;
    setMotor(bleMotorTarget, "ble");
  }

  // 1. Apply pending BLE WiFi credentials
  if (wifiCredsPending) {
    wifiCredsPending = false;
    connectWifi(pendingSsid, pendingPassword);
    if (WiFi.status() == WL_CONNECTED) {
      configTime(GMT_OFFSET_SEC, DAYLIGHT_OFFSET, NTP_SERVER);
      syncRtcFromNtp();
      setupFirebase();
      firebaseInited = true;
    }
  }

  // 1b. Auto-recover WiFi + Firebase after power cut.
  // Runs on every loop iteration (cheap when already up).
  ensureNetworkReady();

  // 2. Sensors + safety
  if (now - lastSensorRead > SENSOR_PERIOD_MS) {
    lastSensorRead = now;
    waterLevelPct  = readWaterLevelPct();
    applySafety();
  }

  // 3. Cloud sync
  if (WiFi.status() == WL_CONNECTED && Firebase.ready() &&
      now - lastFbPush > FB_PUSH_PERIOD_MS) {
    lastFbPush = now;
    pushTelemetry();
    pullControlState();
  }

  // 4. BLE telemetry push (only if phone is connected, no WiFi)
  if (now - lastBlePush > BLE_PUSH_PERIOD_MS) {
    lastBlePush = now;
    pushBleTelemetry();
  }

  // 5. Schedule
  if (now - lastScheduleTick > SCHED_PERIOD_MS) {
    lastScheduleTick = now;
    checkSchedules();
  }

  // 6. LCD
  updateLcd();

  // 7. LED status
  updateStatusLed();

  delay(20);
}
