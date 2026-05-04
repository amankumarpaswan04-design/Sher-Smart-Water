# Sher Smart Water — ESP32 Firmware (FINAL v1.0)

ESP32 ke liye complete, production-ready firmware jo "Sher Smart Water" mobile app ke saath 100% sync me kaam karta hai.

---

## 🛠️ Hardware Wiring

| ESP32 Pin | Component | Notes |
|-----------|-----------|-------|
| **GPIO 26** | Relay Module IN  | Active-HIGH; motor ON when HIGH |
| **GPIO 5**  | HC-SR04 TRIG     | 5V-tolerant via voltage divider preferred |
| **GPIO 18** | HC-SR04 ECHO     | Add 1k+2k resistor divider for 5V→3.3V |
| **GPIO 34** | Dry-run probe    | Analog (input-only pin) |
| **GPIO 2**  | Onboard LED      | Status indicator |
| **5V / GND** | Sensor & relay power | Use external 5V if relay draws much |

> **Tank calibration** — `.ino` file ke top me `TANK_HEIGHT_CM` (sensor se tank base tak distance, empty) aur `TANK_FULL_OFFSET` (sensor se full water level tak distance) ko apne tank ke hisab se update kar lo.

### Status LED meaning
- **Slow blink (~1.5 s)** → No WiFi yet, waiting for BLE provisioning
- **Solid ON** → WiFi + Firebase both connected, idle
- **Fast blink (~0.2 s)** → Motor running

---

## 📚 Required Arduino Libraries

Arduino IDE → **Tools → Manage Libraries** se install karo:

1. **Firebase Arduino Client Library for ESP8266 and ESP32** by Mobizt — v4.4.0+
2. **ArduinoJson** — v6.21.0+ (auto-installed often)
3. **NimBLE-Arduino** by h2zero — v1.4.0+

**Board** — Tools → Board → "**ESP32 Dev Module**" (Arduino-ESP32 core 2.0.x).

---

## ⚡ Flashing Steps

1. Open `firmware/sher_smart_water_esp32/sher_smart_water_esp32.ino`
2. Tools → Board → **ESP32 Dev Module**
3. Tools → Port → select your ESP32 COM/USB port
4. Click **Upload** (→ button)
5. Open Serial Monitor at **115200 baud** to view logs

First boot pe ESP32 BLE pe `SherSmartWater-ESP32` naam se advertise karega — abhi WiFi nahi hai.

---

## 📲 First-Time Provisioning (App ke through)

1. ESP32 ko power do
2. Mobile app khol ke **Network** tab pe jao
3. **Refresh** dabao → `SherSmartWater-ESP32` device dikhega
4. Us pe tap karo (BLE connect ho jayega)
5. Available WiFi list me apna network select karo (ya manually SSID likho)
6. Password type karo
7. **Send to Device** dabao
8. Serial Monitor me logs dikhega: `BLE write recv: {"ssid":"...","password":"..."}` aur `WiFi OK IP=192.168.x.x`
9. Status LED solid ON ho jayega — Firebase connected ✅

> **Yaad rakho**: Credentials ESP32 ke NVS me save ho jate hain — agle boot pe automatically reconnect hoga.

---

## 🔥 Firebase RTDB Setup

### Option A — Simplest (matches current app behaviour)
Firebase Console → Realtime Database → Rules:

```json
{
  "rules": {
    ".read":  true,
    ".write": true
  }
}
```

`.ino` file me set: `#define USE_ANONYMOUS_AUTH false`

### Option B — Anonymous auth (recommended for production)

1. Firebase Console → **Authentication → Sign-in method → Anonymous → Enable**
2. Realtime Database → Rules:

```json
{
  "rules": {
    ".read":  "auth != null",
    ".write": "auth != null"
  }
}
```

3. `.ino` file me set: `#define USE_ANONYMOUS_AUTH true`

---

## 🌐 RTDB Schema (app and firmware both use this)

```
shersmartwater/
 ├── waterLevel         (int 0-100)        ESP32 → cloud
 ├── motorControl       (bool)             bidirectional
 ├── autoCut            (bool)             cloud → ESP32
 ├── dryRun             (bool)             cloud → ESP32
 ├── update_URL         (string)           cloud → ESP32
 ├── ota_request        (int timestamp)    cloud → ESP32 (trigger)
 ├── rtc_sync           (int timestamp)    cloud → ESP32 (trigger)
 ├── last_seen          (int)              ESP32 → cloud
 ├── schedules/
 │    ├── morning   { enabled, time }      cloud → ESP32
 │    ├── afternoon { enabled, time }      cloud → ESP32
 │    └── evening   { enabled, time }      cloud → ESP32
 └── wifi/             { ssid, password }  cloud cache (optional)
```

`time` format: `"HH:MM"` (24-hour, e.g. `"06:30"`).

---

## 📦 OTA Firmware Update Workflow

1. Naya firmware compile karo Arduino IDE me — **Sketch → Export Compiled Binary**
2. `.bin` file ko kahin host karo (S3, GitHub Releases, ya simple HTTP server)
3. App → **Settings** tab → **OTA Firmware Update** field me URL paste karo (HTTPS recommended)
4. **Push Update** dabao
5. Firmware automatically download → flash → reboot ho jayega
6. Logs Serial Monitor me dikhenge: `OTA OK — rebooting`

---

## 🔐 BLE Service Specification

| UUID | Type | Purpose |
|------|------|---------|
| `8a7f1b50-1d4e-4f82-9f0e-2b5b7a000001` | Service | Sher Smart Water provisioning |
| `8a7f1b50-1d4e-4f82-9f0e-2b5b7a000002` | Characteristic (Write) | App sends `{"ssid":"...","password":"..."}` JSON |
| `8a7f1b50-1d4e-4f82-9f0e-2b5b7a000003` | Characteristic (Notify) | ESP32 emits status: `READY`, `RECEIVED`, `CONNECTED`, `FAILED`, `OTA_START`, `OTA_FAIL`, `BAD_JSON`, `NO_SSID` |

Agar app me real BLE direct WiFi push enable karna hai (cloud bypass), in UUIDs ko `/app/frontend/src/lib/ble.ts` ke `connectAndScanWifi` aur `sendWifiCredentials` me daal do.

---

## 🩺 Troubleshooting

| Symptom | Reason / Fix |
|---------|--------------|
| Status LED slow-blinks forever | WiFi credentials galat hain — BLE se firse provision karo |
| `Anonymous auth fail` log | Firebase Console me Anonymous sign-in enable nahi hai (Option B). Ya `USE_ANONYMOUS_AUTH false` kar do (Option A). |
| Water level always 0 % | HC-SR04 wiring check karo, ECHO line pe voltage divider lagao (5V → 3.3V) |
| Motor relay nahi chal raha | Relay module active-LOW ho sakta hai — `setMotor` me HIGH/LOW swap kar do |
| BLE phone me show nahi ho raha | Phone me Bluetooth + Location permission allow karo; ESP32 ko reset karo |
| OTA fail karta hai | URL HTTPS ho aur `.bin` directly accessible ho (redirects ko handle nahi karta) |
| Dry-run continuously trigger | `analogRead(PIN_DRY_PROBE) < 500` threshold apne probe ke hisab se tune karo |

---

## 📋 Default Pinout Summary

```
ESP32 DevKit V1
 ┌──────────────┐
 │  3V3      GND│
 │  EN       D23│
 │  D36      D22│
 │  D39      TX │
 │  D34 ←── DRY │  PROBE (analog)
 │  D35      RX │
 │  D32      D21│
 │  D33      D19│
 │  D25      D18│ ──→ HC-SR04 ECHO
 │  D26 ──→  D5 │ ──→ HC-SR04 TRIG
 │   ↓       D17│
 │ RELAY     D16│
 │  D27       D4│
 │  D14       D2│ ──→ STATUS LED (onboard)
 │  D12      D15│
 │  D13      GND│
 │  GND      VIN│
 └──────────────┘
```

---

## 📝 License

Provided as-is for the Sher Smart Water project. Adapt freely.
