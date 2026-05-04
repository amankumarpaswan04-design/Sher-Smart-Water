# Sher Smart Water — Product Requirements

## Overview
Premium Expo React Native (SDK 54) IoT controller app for ESP32-based smart water tank/motor systems. Hybrid connectivity: Bluetooth LE (local) and Firebase Realtime Database (remote).

## Theme
- Premium Dark Gold & Black: Rich Gold `#D4AF37` on Deep Black `#0A0A0A`
- Headings: Playfair Display, Body: Manrope (Google Fonts)

## Stack
- Expo Router (file-based, tab nav)
- Firebase JS SDK (Realtime Database)
- react-native-ble-plx (BLE — works in compiled APK; mocked in web preview)
- react-native-reanimated + react-native-svg (3D water tank)
- expo-haptics (motor button feedback)
- @react-native-community/datetimepicker (schedules)
- lucide-react-native (icons)

## Firebase
Project: `shersmartwater` — config hardcoded in `/app/frontend/src/lib/firebase.ts`.
RTDB schema:
- `/waterLevel` (0–100)
- `/motorControl` (bool)
- `/autoCut` (bool), `/dryRun` (bool)
- `/schedules/{morning|afternoon|evening}/{enabled,time}`
- `/update_URL`, `/rtc_sync`, `/wifi/{ssid,password}`

## Screens
1. **Dashboard** (`app/(tabs)/index.tsx`) — 3D vertical water tank (animated SVG fill + wave + shimmer), connection badge (BLE/Cloud/Offline), level + motor stat cards, large haptic motor toggle, protection summary.
2. **Schedule** (`app/(tabs)/schedule.tsx`) — Morning/Afternoon/Evening cards with native time pickers and Firebase-synced enable toggles.
3. **Network** (`app/(tabs)/network.tsx`) — BLE device scanner, WiFi network list, SSID/password form. Submits via BLE GATT (in compiled APK) and saves to `/wifi`.
4. **Settings** (`app/(tabs)/settings.tsx`) — Auto-Cut + Dry-Run protection toggles, OTA firmware URL push, RTC time sync.

## Android Permissions (configured in `app.json`)
INTERNET, ACCESS_NETWORK_STATE, BLUETOOTH, BLUETOOTH_ADMIN, BLUETOOTH_CONNECT, BLUETOOTH_SCAN, BLUETOOTH_ADVERTISE, ACCESS_FINE_LOCATION, ACCESS_COARSE_LOCATION. iOS permissions also configured.

## APK Build
Compile via the **Emergent Publish button** (top-right). The APK includes the BLE plugin and all permissions; Firebase config is bundled directly.

## Testing
All 9 user-facing flows verified by testing agent (Iteration 1) against live Firebase RTDB.
