# Sher Smart Water — ESP32 Firmware

Companion firmware for the **Sher Smart Water** mobile app. Runs on an ESP32 DevKit and exposes:

- Live water level (HC-SR04 ultrasonic) → Firebase `/waterLevel`
- Motor relay control ← Firebase `/motorControl` (or BLE)
- Auto-Cut + Dry-Run protection ← `/autoCut`, `/dryRun`
- Three daily schedules ← `/schedules/{morning,afternoon,evening}/{enabled,time}`
- BLE WiFi provisioning (set SSID/Password from app)
- OTA firmware updates ← `/update_URL` + `/ota_request`
- NTP / RTC re-sync ← `/rtc_sync`

## Hardware

| ESP32 pin | Component |
|-----------|-----------|
| GPIO 26   | Relay IN (motor, active HIGH) |
| GPIO 5    | HC-SR04 TRIG |
| GPIO 18   | HC-SR04 ECHO |
| GPIO 34   | Float / conductivity probe (analog) — for dry-run |
| GPIO 2    | Status LED (onboard) |
| 5 V / GND | Sensor + relay power |

> Adjust `TANK_HEIGHT_CM` and `TANK_FULL_OFFSET` in the `.ino` file to match your tank.

## Required Arduino libraries

Install via Arduino Library Manager:

1. **Firebase Arduino Client Library for ESP8266 and ESP32** by Mobizt (v4.4 or newer)
2. **ArduinoJson** (auto-installed)
3. **NimBLE-Arduino** by h2zero

Make sure you are using **Arduino-ESP32 core v2.0.x** (Boards Manager → "esp32 by Espressif Systems").

## Flashing

1. Open `sher_smart_water_esp32/sher_smart_water_esp32.ino` in Arduino IDE.
2. Select board **ESP32 Dev Module** and the correct serial port.
3. Upload. Open Serial Monitor at **115 200 baud** to see logs.

On first boot the ESP32 will start advertising as **`SherSmartWater-ESP32`** over BLE. Open the mobile app → **Network** tab → tap refresh → pick the device → enter SSID/Password → **Send to Device**. The ESP32 stores creds in NVS and auto-reconnects on every boot.

## Firebase

Config is hardcoded for the `shersmartwater` project — same keys as the mobile app. The firmware uses Firebase **anonymous auth** (`signUp(..., "", "")`). Make sure your Realtime Database rules allow read/write for authenticated users:

```json
{
  "rules": {
    ".read": "auth != null",
    ".write": "auth != null"
  }
}
```

If you want fully-public access (matches the current app behaviour), set:

```json
{ "rules": { ".read": true, ".write": true } }
```

## BLE UUIDs

The firmware advertises a single service:

- **Service**:   `8a7f1b50-1d4e-4f82-9f0e-2b5b7a000001`
- **Write WiFi (app → ESP32)**:   `8a7f1b50-1d4e-4f82-9f0e-2b5b7a000002`
  - Payload: `{"ssid":"...","password":"..."}`
- **Status notify (ESP32 → app)**: `8a7f1b50-1d4e-4f82-9f0e-2b5b7a000003`
  - Values: `READY`, `RECEIVED`, `CONNECTED`, `FAILED`

If you want the mobile app to write WiFi credentials directly over BLE (instead of via Firebase), drop these UUIDs into `/app/frontend/src/lib/ble.ts` inside `connectAndScanWifi` / `sendWifiCredentials`.

## OTA workflow

1. Host the new compiled `.bin` somewhere reachable (S3, GitHub Releases, your server).
2. In the app → **Settings → OTA Firmware Update** → paste URL → tap **Push Update**.
3. The app writes `/update_URL` + a fresh `/ota_request` timestamp.
4. ESP32 detects the new request, pulls the binary via HTTPS and reboots into the new firmware.

## Schedule format

`time` is stored as `"HH:MM"` in 24-hour format (the mobile app handles AM/PM display only). The firmware checks once per 30 s and triggers the motor when the local clock matches the slot.

## Troubleshooting

- **"Anonymous auth fail"** — ensure Anonymous sign-in is enabled in Firebase Console → Authentication → Sign-in methods.
- **Water level always 0 %** — check HC-SR04 wiring and that the sensor faces straight down at the water surface.
- **Motor never starts** — verify the relay polarity (active HIGH vs LOW) and that `PIN_RELAY_MOTOR` matches your board.
- **BLE not visible** — make sure the phone has Bluetooth + Location permission; ESP32 advertises continuously after boot.

## License

Provided as-is for the Sher Smart Water project. Adapt freely.
