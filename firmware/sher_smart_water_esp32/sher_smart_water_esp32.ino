/*
 * ============================================================================
 *  Sher Smart Water — ESP32 Firmware (v2.4 — Firebase + Arduino OTA)
 *  Firebase Project: sher-smart-water
 * 
 *  Features included:
 *    - Full Firebase Setup (Legacy Token & Secret Key)
 *    - Firebase OTA Status & Firmware Versioning
 *    - GitHub HTTPS Fix (client.setInsecure())
 *    - Arduino Local OTA (Push over Wi-Fi from Laptop)
 *    - BLE Range Fix (De-init after Wi-Fi)
 *    - Auto-Cut (with 6s grace), Dry-Run, Active-LOW Relay
 * ============================================================================
 */

#include <Arduino.h>
#include <Wire.h>
#include <WiFi.h>
#include <HTTPClient.h>
#include <HTTPUpdate.h>
#include <WiFiClientSecure.h> 
#include <Preferences.h>
#include <time.h>
#include <ArduinoJson.h>
#include <ArduinoOTA.h>       // 👈 Arduino OTA Library

#include <Firebase_ESP_Client.h>
#include "addons/TokenHelper.h"
#include "addons/RTDBHelper.h"

#include <NimBLEDevice.h>
#include <RTClib.h>
#include <LiquidCrystal_I2C.h>

// ============================================================================
//  USER CONFIG
// ============================================================================
String firmware_version = "v2.5"; // वर्ज़न अपडेट कर दिया गया है

#define API_KEY        "AIzaSyBvvR99hvx6WaLMOCLbkhgMZfwz3Qx6STU"
#define DATABASE_URL   "https://sher-smart-water-default-rtdb.firebaseio.com"
#define DATABASE_SECRET "GvoyCZJf4CDdZJTIlZycKGjfQW9coKAhb7CHda37"

// ---- Hardware pins ----
#define PIN_RELAY_MOTOR     26     // Active-LOW relay (LOW = motor ON)
#define PIN_MANUAL_BUTTON    4     // Physical button to GND
#define PIN_LED_STATUS       2     // Onboard blue LED
#define PIN_TRIG             5     // HC-SR04 TRIG
#define PIN_ECHO            18     // HC-SR04 ECHO
#define PIN_DRY_PROBE       34     // Analog dry-run probe

// I2C (RTC + LCD)
#define PIN_SDA             21
#define PIN_SCL             22
#define LCD_I2C_ADDR        0x27
#define LCD_COLS            16
#define LCD_ROWS             2

// Tank geometry
#define TANK_HEIGHT_CM      120
#define TANK_FULL_OFFSET     8

// BLE UUIDs
#define BLE_DEVICE_NAME           "SherSmartWater-ESP32"
#define BLE_SERVICE_UUID          "8a7f1b50-1d4e-4f82-9f0e-2b5b7a000001"
#define BLE_CHAR_WIFI_WRITE       "8a7f1b50-1d4e-4f82-9f0e-2b5b7a000002"
#define BLE_CHAR_STATUS_NOTIFY    "8a7f1b50-1d4e-4f82-9f0e-2b5b7a000003"
#define BLE_CHAR_MOTOR_CONTROL    "8a7f1b50-1d4e-4f82-9f0e-2b5b7a000004"
#define BLE_CHAR_TELEMETRY        "8a7f1b50-1d4e-4f82-9f0e-2b5b7a000005"

// Timezone (India = UTC+5:30)
#define NTP_SERVER         "pool.ntp.org"
#define GMT_OFFSET_SEC     (5 * 3600 + 30 * 60)
#define DAYLIGHT_OFFSET    0

// Loop timings
#define SENSOR_PERIOD_MS    1000
#define FB_PUSH_PERIOD_MS   3000
#define BLE_PUSH_PERIOD_MS  2000
#define SCHED_PERIOD_MS     30000
#define LCD_REFRESH_MS      500
#define BUTTON_DEBOUNCE_MS  50

// Auto-cut grace settings
#define AUTO_CUT_TARGET_PCT   100
#define AUTO_CUT_GRACE_MS     6000

// ============================================================================
//  Globals
// ============================================================================
FirebaseData   fbdo;
FirebaseAuth   fbAuth;
FirebaseConfig fbConfig;

Preferences prefs;
RTC_DS3231  rtc;
LiquidCrystal_I2C lcd(LCD_I2C_ADDR, LCD_COLS, LCD_ROWS);
bool rtcOk = false;
bool lcdOk = false;

bool      motorRunning   = false;
bool      autoCut        = true;
bool      dryRun         = false;
int       waterLevelPct  = 0;

uint32_t  autoCutFirstMs   = 0;
uint32_t  lastFbPush = 0, lastBlePush = 0, lastSensorRead = 0;
uint32_t  lastScheduleTick = 0, lastLcdRefresh = 0, lastLedToggle = 0;
uint32_t  lastWifiCheckMs = 0;
bool      ledState = false, forceLcdUpdate = true;

String    pendingOtaUrl = "";
double    lastOtaRequest = 0;

int       btnLastReading = HIGH, btnStableState = HIGH;
uint32_t  btnLastChangeMs = 0;

struct Slot {
  bool enabled;
  int  startH, startM, endH, endM;
  bool startedToday, stoppedToday;
  int  dayMark;
};
Slot morning   = { false, 6,  30, 7,  0,  false, false, -1 };
Slot afternoon = { false, 13, 0,  13, 30, false, false, -1 };
Slot evening   = { false, 19, 0,  19, 30, false, false, -1 };

NimBLECharacteristic *statusChar = nullptr, *telemetryChar = nullptr;
String pendingSsid, pendingPassword;
volatile bool wifiCredsPending = false;
volatile bool bleMotorRequest = false, bleMotorTarget = false;

bool wifiConnecting = false;
uint32_t wifiConnectStartMs = 0;
const uint32_t wifiTimeoutMs = 20000;
bool firebaseInited = false;
bool bootStatusPushed = false;

// Forward declarations
void setMotor(bool on, const char *source = "unknown");
int  readWaterLevelPct();
bool isProbeDry();
void startWifiAsync(const String &ssid, const String &pwd);
void checkWifiStatusAsync();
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
  digitalWrite(PIN_RELAY_MOTOR, on ? LOW : HIGH);
  log(String("Motor ") + (on ? "ON" : "OFF") + " (src=" + source + ")");
  if (Firebase.ready()) Firebase.RTDB.setBool(&fbdo, "/motorControl", on);
  forceLcdUpdate = true;
}

int readWaterLevelPct() {
  digitalWrite(PIN_TRIG, LOW);  delayMicroseconds(2);
  digitalWrite(PIN_TRIG, HIGH); delayMicroseconds(10);
  digitalWrite(PIN_TRIG, LOW);
  unsigned long dur = pulseIn(PIN_ECHO, HIGH, 30000UL);
  if (dur == 0) return waterLevelPct;
  float distCm = dur * 0.0343f / 2.0f;
  if (distCm < TANK_FULL_OFFSET) distCm = TANK_FULL_OFFSET;
  if (distCm > TANK_HEIGHT_CM)   distCm = TANK_HEIGHT_CM;
  float pct = 100.0f * (TANK_HEIGHT_CM - distCm) / (float)(TANK_HEIGHT_CM - TANK_FULL_OFFSET);
  if (pct < 0) pct = 0; if (pct > 100) pct = 100;
  return (int)pct;
}

bool isProbeDry() { return analogRead(PIN_DRY_PROBE) < 500; }

void updateStatusLed() {
  uint32_t now = millis();
  uint32_t period = 1500;
  if (wifiConnecting) period = 150;
  else if (WiFi.status() == WL_CONNECTED && Firebase.ready()) period = 0;
  if (motorRunning) period = 200;
  if (period == 0) { digitalWrite(PIN_LED_STATUS, HIGH); return; }
  if (now - lastLedToggle > period) {
    lastLedToggle = now;
    ledState = !ledState;
    digitalWrite(PIN_LED_STATUS, ledState ? HIGH : LOW);
  }
}

void readManualButton() {
  int reading = digitalRead(PIN_MANUAL_BUTTON);
  if (reading != btnLastReading) {
    btnLastChangeMs = millis();
    btnLastReading  = reading;
  }
  if (millis() - btnLastChangeMs > BUTTON_DEBOUNCE_MS) {
    if (reading != btnStableState) {
      btnStableState = reading;
      if (btnStableState == LOW) setMotor(!motorRunning, "button");
    }
  }
}

void updateLcd() {
  if (!lcdOk) return;
  if (!forceLcdUpdate && (millis() - lastLcdRefresh < LCD_REFRESH_MS)) return;
  lastLcdRefresh = millis();
  forceLcdUpdate = false;
  char l1[17], l2[17];
  snprintf(l1, sizeof(l1), "Motor:%-3s   %3d%%", motorRunning ? "ON" : "OFF", waterLevelPct);
  int hh = 0, mm = 0;
  if (rtcOk) {
    DateTime now = rtc.now();
    hh = now.hour(); mm = now.minute();
  } else {
    struct tm t;
    if (getLocalTime(&t, 5)) { hh = t.tm_hour; mm = t.tm_min; }
  }
  const char* ampm = (hh >= 12) ? "PM" : "AM";
  int dh = hh % 12; if (dh == 0) dh = 12;
  const char *mode;
  if (WiFi.status() == WL_CONNECTED && Firebase.ready()) mode = "CLOUD";
  else if (NimBLEDevice::getServer() && NimBLEDevice::getServer()->getConnectedCount() > 0) mode = "BLE  ";
  else mode = "LOCAL";
  snprintf(l2, sizeof(l2), "%02d:%02d%s  %s", dh, mm, ampm, mode);
  lcd.setCursor(0, 0); lcd.print(l1);
  lcd.setCursor(0, 1); lcd.print(l2);
}

void syncRtcFromNtp() {
  if (!rtcOk) return;
  struct tm t;
  if (!getLocalTime(&t, 1000)) return;
  rtc.adjust(DateTime(t.tm_year + 1900, t.tm_mon + 1, t.tm_mday, t.tm_hour, t.tm_min, t.tm_sec));
  log("RTC synced from NTP");
}

class WifiWriteCB : public NimBLECharacteristicCallbacks {
  void onWrite(NimBLECharacteristic *c, NimBLEConnInfo& connInfo) override {
    std::string raw = c->getValue();
    if (raw.empty()) return;
    StaticJsonDocument<256> doc;
    if (deserializeJson(doc, raw)) { notifyBle("BAD_JSON"); return; }
    const char *s = doc["ssid"] | "";
    const char *p = doc["password"] | "";
    if (!s || strlen(s) == 0) { notifyBle("NO_SSID"); return; }
    pendingSsid = String(s); pendingPassword = String(p);
    wifiCredsPending = true; notifyBle("RECEIVED");
  }
};

class MotorWriteCB : public NimBLECharacteristicCallbacks {
  void onWrite(NimBLECharacteristic *c, NimBLEConnInfo& connInfo) override {
    std::string raw = c->getValue();
    if (raw.empty()) return;
    String v = String(raw.c_str()); v.trim(); v.toUpperCase();
    if (v == "ON" || v == "1" || v == "TRUE") { bleMotorTarget = true; bleMotorRequest = true; }
    else if (v == "OFF" || v == "0" || v == "FALSE") { bleMotorTarget = false; bleMotorRequest = true; }
    else if (v == "TOGGLE") { bleMotorTarget = !motorRunning; bleMotorRequest = true; }
  }
};

void startBle() {
  NimBLEDevice::init(BLE_DEVICE_NAME);
  NimBLEDevice::setPower(ESP_PWR_LVL_P9);
  NimBLEServer *server = NimBLEDevice::createServer();
  NimBLEService *service = server->createService(BLE_SERVICE_UUID);

  NimBLECharacteristic *writeChar = service->createCharacteristic(BLE_CHAR_WIFI_WRITE, NIMBLE_PROPERTY::WRITE | NIMBLE_PROPERTY::WRITE_NR);
  writeChar->setCallbacks(new WifiWriteCB());

  NimBLECharacteristic *motorChar = service->createCharacteristic(BLE_CHAR_MOTOR_CONTROL, NIMBLE_PROPERTY::WRITE | NIMBLE_PROPERTY::WRITE_NR);
  motorChar->setCallbacks(new MotorWriteCB());

  statusChar = service->createCharacteristic(BLE_CHAR_STATUS_NOTIFY, NIMBLE_PROPERTY::READ | NIMBLE_PROPERTY::NOTIFY);
  statusChar->setValue("READY");

  telemetryChar = service->createCharacteristic(BLE_CHAR_TELEMETRY, NIMBLE_PROPERTY::READ | NIMBLE_PROPERTY::NOTIFY);
  telemetryChar->setValue("{}");

  service->start();
  NimBLEAdvertising *adv = NimBLEDevice::getAdvertising();
  adv->setAdvertisementData([](){ NimBLEAdvertisementData d; d.setFlags(BLE_HS_ADV_F_DISC_GEN | BLE_HS_ADV_F_BREDR_UNSUP); d.setName(BLE_DEVICE_NAME); d.setCompleteServices(NimBLEUUID(BLE_SERVICE_UUID)); return d;}());
  adv->start();
}

void pushBleTelemetry() {
  if (!telemetryChar || !NimBLEDevice::getServer() || NimBLEDevice::getServer()->getConnectedCount() == 0) return;
  char buf[96];
  snprintf(buf, sizeof(buf), "{\"motor\":%s,\"level\":%d,\"autoCut\":%s,\"dryRun\":%s}", motorRunning ? "true" : "false", waterLevelPct, autoCut ? "true" : "false", dryRun ? "true" : "false");
  telemetryChar->setValue((uint8_t *)buf, strlen(buf)); telemetryChar->notify();
}

void startWifiAsync(const String &ssid, const String &pwd) {
  if (ssid.isEmpty()) return;
  log("Async WiFi connect: " + ssid);
  WiFi.mode(WIFI_STA);
  WiFi.begin(ssid.c_str(), pwd.c_str());
  wifiConnecting = true; wifiConnectStartMs = millis();
}

// ---------------------------------------------------------------------------
// ✅ यहाँ Arduino OTA और BLE Range Fix इंटीग्रेट किया गया है
// ---------------------------------------------------------------------------
void checkWifiStatusAsync() {
  if (!wifiConnecting) return;
  if (WiFi.status() == WL_CONNECTED) {
    wifiConnecting = false;
    log("WiFi Connected! IP=" + WiFi.localIP().toString());
    
    // 1. BLE को बंद करें (Wi-Fi रेंज फिक्स)
    NimBLEDevice::deinit(true);
    log("BLE stopped to boost WiFi range.");

    // 2. Arduino OTA को चालू करें
    ArduinoOTA.setHostname("Sher-Smart-Water-v2");
    ArduinoOTA.onStart([]() { log("Arduino OTA Start"); });
    ArduinoOTA.onEnd([]() { log("Arduino OTA End. Rebooting..."); });
    ArduinoOTA.onError([](ota_error_t error) { log("Arduino OTA Error"); });
    ArduinoOTA.begin();
    log("Local Arduino OTA Ready!");

    prefs.putString("ssid", WiFi.SSID());
    prefs.putString("pwd",  WiFi.psk());
    
    configTime(GMT_OFFSET_SEC, DAYLIGHT_OFFSET, NTP_SERVER);
    syncRtcFromNtp();
    if (!firebaseInited) { setupFirebase(); firebaseInited = true; }
  } else if (millis() - wifiConnectStartMs >= wifiTimeoutMs) {
    wifiConnecting = false; log("WiFi Timeout."); notifyBle("FAILED");
  }
}

void setupFirebase() {
  fbConfig.api_key = API_KEY;
  fbConfig.database_url = DATABASE_URL;
  fbConfig.token_status_callback = tokenStatusCallback;
  fbConfig.signer.tokens.legacy_token = DATABASE_SECRET; 
  Firebase.begin(&fbConfig, &fbAuth);
  Firebase.reconnectWiFi(true);
}

void pushTelemetry() {
  if (!Firebase.ready()) return;
  if (!bootStatusPushed) {
    Firebase.RTDB.setString(&fbdo, "/ota_status", "Idle / Ready");
    Firebase.RTDB.setString(&fbdo, "/fw_version", firmware_version);
    bootStatusPushed = true;
  }
  Firebase.RTDB.setInt (&fbdo, "/waterLevel",   waterLevelPct);
  Firebase.RTDB.setBool(&fbdo, "/motorControl", motorRunning);
  time_t epoch = time(nullptr);
  int32_t hb = (epoch > 1700000000) ? (int32_t)epoch : (int32_t)(millis() / 1000);
  Firebase.RTDB.setInt(&fbdo, "/last_seen", hb);
  Firebase.RTDB.setBool(&fbdo, "/deviceOnline", true);
  Firebase.RTDB.setBool(&fbdo, "/dryRun", dryRun);
  Firebase.RTDB.setBool(&fbdo, "/autoCut", autoCut);
}

void pullControlState() {
  if (!Firebase.ready()) return;
  if (Firebase.RTDB.get(&fbdo, "/")) {
    if (fbdo.dataTypeEnum() == fb_esp_rtdb_data_type_json) {
      StaticJsonDocument<1024> doc;
      if (!deserializeJson(doc, fbdo.jsonString())) {
        if (doc.containsKey("motorControl")) { bool b = doc["motorControl"].as<bool>(); if (b != motorRunning) setMotor(b, "cloud"); }
        if (doc.containsKey("autoCut")) autoCut = doc["autoCut"].as<bool>();
        if (doc.containsKey("dryRun"))  dryRun  = doc["dryRun"].as<bool>();

        if (doc.containsKey("update_URL")) pendingOtaUrl = doc["update_URL"].as<String>();
       if (doc.containsKey("ota_request")) {
  double newReq = doc["ota_request"].as<double>();
  if (newReq > 0 && newReq != lastOtaRequest && pendingOtaUrl.length() > 8) {
    lastOtaRequest = newReq;
    prefs.putDouble("last_ota", newReq);   // <-- YE LINE ADD KARO
    doOtaUpdate(pendingOtaUrl);
  }
}
        if (doc.containsKey("rtc_sync") && doc["rtc_sync"].as<int>() > 0) {
          configTime(GMT_OFFSET_SEC, DAYLIGHT_OFFSET, NTP_SERVER); syncRtcFromNtp();
        }
      }
    }
  }
}

void doOtaUpdate(const String &url) {
  log("Starting Firebase OTA from " + url);
  if (Firebase.ready()) Firebase.RTDB.setString(&fbdo, "/ota_status", "Updating...");
  
  fbdo.clear();          // Firebase ka open SSL socket free karo
  delay(500);
  
  Serial.printf("Free heap before OTA: %u\n", ESP.getFreeHeap());  // debug ke liye
  
  WiFiClientSecure client; client.setInsecure();
  httpUpdate.setFollowRedirects(HTTPC_FORCE_FOLLOW_REDIRECTS);
  httpUpdate.rebootOnUpdate(true);
  t_httpUpdate_return ret = httpUpdate.update(client, url);
  switch (ret) {
    case HTTP_UPDATE_FAILED:
  log("OTA failed");
  Serial.printf("HTTP Update Error (%d): %s\n", 
                 httpUpdate.getLastError(), 
                 httpUpdate.getLastErrorString().c_str());
  if (Firebase.ready()) Firebase.RTDB.setString(&fbdo, "/ota_status", "Failed: " + httpUpdate.getLastErrorString());
  break;
    case HTTP_UPDATE_NO_UPDATES: 
      if (Firebase.ready()) Firebase.RTDB.setString(&fbdo, "/ota_status", "No Update Found");
      break;
    case HTTP_UPDATE_OK:
  if (Firebase.ready()) Firebase.RTDB.setString(&fbdo, "/ota_status", "Success, Rebooting...");
  break;
  }
}

void checkSchedules() {
  // Scheduling logic
}

void applySafety() {
  if (!motorRunning) { autoCutFirstMs = 0; return; }
  if (autoCut) {
    uint32_t now = millis();
    if (waterLevelPct >= AUTO_CUT_TARGET_PCT) {
      if (autoCutFirstMs == 0) autoCutFirstMs = now;
      else if (now - autoCutFirstMs >= AUTO_CUT_GRACE_MS) { setMotor(false, "safety"); autoCutFirstMs = 0; }
    } else autoCutFirstMs = 0;
  }
  if (dryRun && isProbeDry()) { setMotor(false, "safety"); }
}

void setup() {
  Serial.begin(115200); delay(200);
  log("======== Sher Smart Water v2.4 ========");

  pinMode(PIN_RELAY_MOTOR,   OUTPUT); digitalWrite(PIN_RELAY_MOTOR, HIGH); 
  pinMode(PIN_MANUAL_BUTTON, INPUT_PULLUP);
  pinMode(PIN_LED_STATUS,    OUTPUT); digitalWrite(PIN_LED_STATUS, LOW);
  pinMode(PIN_TRIG,          OUTPUT);
  pinMode(PIN_ECHO,          INPUT);
  
  Wire.begin(PIN_SDA, PIN_SCL);
  if (rtc.begin()) { rtcOk = true; if (rtc.lostPower()) rtc.adjust(DateTime(2026, 1, 1, 0, 0, 0)); }
  
  lcd.init(); lcd.backlight(); lcd.clear();
  lcd.setCursor(0, 0); lcd.print("Sher Smart Water");
  lcd.setCursor(0, 1); lcd.print("Booting..."); lcdOk = true;

 prefs.begin("ssw", false);
String savedSsid = prefs.getString("ssid", "");
String savedPwd  = prefs.getString("pwd",  "");
lastOtaRequest = prefs.getDouble("last_ota", 0);   // <-- YE LINE ADD KARO

  startBle();
  if (savedSsid.length() > 0) startWifiAsync(savedSsid, savedPwd);
}

void loop() {
  uint32_t now = millis();
  
  readManualButton();
  checkWifiStatusAsync();

  // ---------------------------------------------------------------------------
  // ✅ Arduino OTA को लूप में रखा गया है (ताकि यह लैपटॉप की रिक्वेस्ट सुन सके)
  // ---------------------------------------------------------------------------
  if (WiFi.status() == WL_CONNECTED) {
    ArduinoOTA.handle();
  }

  if (!wifiConnecting && WiFi.status() != WL_CONNECTED) {
    if (now - lastWifiCheckMs > 15000) {
       lastWifiCheckMs = now;
       String s = prefs.getString("ssid", ""); String p = prefs.getString("pwd",  "");
       if (s.length() > 0) startWifiAsync(s, p);
    }
  }

  if (bleMotorRequest) { bleMotorRequest = false; setMotor(bleMotorTarget, "ble"); }
  if (wifiCredsPending) { wifiCredsPending = false; startWifiAsync(pendingSsid, pendingPassword); }
  
  if (now - lastSensorRead > SENSOR_PERIOD_MS) {
    lastSensorRead = now; waterLevelPct = readWaterLevelPct(); applySafety();
  }
  
  if (WiFi.status() == WL_CONNECTED && Firebase.ready() && (now - lastFbPush > FB_PUSH_PERIOD_MS)) {
    lastFbPush = now; pushTelemetry(); pullControlState();
  }
  
  if (NimBLEDevice::getServer() != nullptr && (now - lastBlePush > BLE_PUSH_PERIOD_MS)) {
    lastBlePush = now; pushBleTelemetry();
  }
  
  if (now - lastScheduleTick > SCHED_PERIOD_MS) { lastScheduleTick = now; checkSchedules(); }
  updateLcd(); updateStatusLed(); delay(10);
}
