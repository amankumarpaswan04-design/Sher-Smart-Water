## Sher Smart Water — Product Requirements

## Overview
Premium Expo React Native (SDK 54) IoT controller app for ESP32-based smart water tank/motor systems. Hybrid connectivity: Bluetooth LE (local) and Firebase Realtime Database (remote).

## Theme
- Premium Dark Gold & Black: Rich Gold `#D4AF37` on Deep Black `#0A0A0A`
- Headings: Playfair Display, Body: Manrope (Google Fonts)

## Stack
- Expo Router (file-based, tab nav)
- Firebase JS SDK (Realtime Database) — env-driven config with in-memory mock fallback for preview
- react-native-ble-plx (BLE — works in compiled APK; mocked in web preview)
- react-native-reanimated + react-native-svg (3D water tank)
- expo-haptics (motor button feedback)
- @react-native-community/datetimepicker (schedules)
- lucide-react-native (icons)

## Firebase
Project: `sher-smart-water` — config in `frontend/.env` as `EXPO_PUBLIC_FIREBASE_*`.
RTDB schema:
- `/waterLevel` (0–100)
- `/motorControl` (bool)
- `/autoCut` (bool), `/dryRun` (bool)
- `/schedules/{morning|afternoon|evening}/{enabled,startTime,endTime}`
- `/update_URL`, `/rtc_sync`, `/wifi/{ssid,password}`
- `/last_seen` (int; epoch when NTP set, else millis/1000) — device heartbeat
- `/deviceOnline` (bool) — set true by ESP32 each cycle

## Device-online detection (Bug fix, Iteration 2)
Dashboard subscribes to `/last_seen`. Considers ESP32 online iff:
   - value is a valid epoch (>1_700_000_000) AND age < 15s, OR
   - value has changed since previous read within the last 15s (legacy firmware).
Connection badge states: `Cloud Connected` (both phone→cloud AND device→cloud) /
`Device Offline` (phone→cloud OK, device stale) / `Offline` (phone can't reach cloud).

## Firmware fixes (Iteration 2)
`/app/firmware/sher_smart_water_esp32/sher_smart_water_esp32.ino`:
1. **Auto-Cut hysteresis** — motor only cuts after `waterLevelPct >= 100` continuously for
   6 s (previously cut at 99 with no grace, causing false trips on sensor noise and
   forcing manual-ON to instantly turn off near-full tanks).
2. **WiFi + Firebase auto-recovery** — new `ensureNetworkReady()` runs each `loop()` iteration:
   reconnects WiFi every 10 s when down, and lazily initializes Firebase + NTP the first
   time WiFi comes up in a session. Fixes "schedule doesn't restart after light-cut" bug.
3. **Heartbeat push** — `pushTelemetry()` writes `/last_seen` (epoch when available) and
   `/deviceOnline=true` every 3 s.
4. **Real project keys** — API_KEY + DATABASE_URL updated to user's `sher-smart-water`
   Firebase project. Anonymous auth enabled.
User must reflash ESP32 for firmware changes to take effect.

## Screens
1. **Dashboard** (`app/(tabs)/index.tsx`) — 3D vertical water tank (animated SVG fill + wave + shimmer), connection badge (BLE/Cloud/Device-offline/Offline), level + motor stat cards, large haptic motor toggle, protection summary, control-mode card showing Device (Cloud) online/offline + last-seen age.
2. **Schedule** (`app/(tabs)/schedule.tsx`) — Morning/Afternoon/Evening cards with native time pickers and Firebase-synced enable toggles.
3. **Network** (`app/(tabs)/network.tsx`) — BLE device scanner, WiFi network list, SSID/password form.
4. **Settings** (`app/(tabs)/settings.tsx`) — Auto-Cut + Dry-Run protection toggles, OTA firmware URL push, RTC time sync.

## Android Permissions (configured in `app.json`)
INTERNET, ACCESS_NETWORK_STATE, BLUETOOTH, BLUETOOTH_ADMIN, BLUETOOTH_CONNECT, BLUETOOTH_SCAN, BLUETOOTH_ADVERTISE, ACCESS_FINE_LOCATION, ACCESS_COARSE_LOCATION. iOS permissions also configured.

## APK Build
Compile via the **Emergent Publish button** (top-right). The APK includes the BLE plugin and all permissions; Firebase config comes from `.env`.

## Testing
Iteration 2 (device-online detection + Firebase wiring + motor toggle regression) verified
by testing agent — all frontend tasks pass. Firmware changes cannot be verified from the
container; user must reflash ESP32.
