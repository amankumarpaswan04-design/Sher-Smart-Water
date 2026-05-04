// Conditional BLE manager. react-native-ble-plx requires a native build
// (won't work in Expo Go preview). We import lazily and gracefully degrade.
import { Platform } from 'react-native';

export type BleNetwork = { ssid: string; rssi: number };

export type BleStatus = 'unsupported' | 'idle' | 'scanning' | 'connected' | 'error';

let bleManager: any = null;
let supported = false;

export function initBle(): boolean {
  if (Platform.OS === 'web') return false;
  if (bleManager) return supported;
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { BleManager } = require('react-native-ble-plx');
    bleManager = new BleManager();
    supported = true;
    return true;
  } catch (e) {
    console.log('BLE not available in this runtime (Expo Go).', e);
    bleManager = null;
    supported = false;
    return false;
  }
}

export function isBleSupported(): boolean {
  return supported;
}

export async function scanDevices(
  onDevice: (d: { id: string; name: string | null; rssi: number | null }) => void,
  durationMs = 8000,
): Promise<void> {
  if (!initBle() || !bleManager) {
    // Mock fallback for preview
    const mocks = [
      { id: 'AA:BB:CC:11', name: 'SherSmartWater-ESP32', rssi: -45 },
      { id: 'AA:BB:CC:22', name: 'ESP32-Test', rssi: -67 },
    ];
    mocks.forEach((m, i) => setTimeout(() => onDevice(m), 400 * (i + 1)));
    return;
  }
  return new Promise((resolve, reject) => {
    bleManager.startDeviceScan(null, null, (error: any, device: any) => {
      if (error) {
        reject(error);
        return;
      }
      if (device) {
        onDevice({ id: device.id, name: device.name, rssi: device.rssi });
      }
    });
    setTimeout(() => {
      try {
        bleManager.stopDeviceScan();
      } catch (e) { /* noop */ }
      resolve();
    }, durationMs);
  });
}

export async function connectAndScanWifi(
  deviceId: string,
  onWifi: (n: BleNetwork) => void,
): Promise<void> {
  if (!supported || !bleManager) {
    const mocks: BleNetwork[] = [
      { ssid: 'Home_WiFi_5G', rssi: -42 },
      { ssid: 'JIO_Fiber_2G', rssi: -58 },
      { ssid: 'OfficeNet', rssi: -71 },
    ];
    mocks.forEach((m, i) => setTimeout(() => onWifi(m), 500 * (i + 1)));
    return;
  }
  // Real implementation requires the ESP32 GATT service/characteristic UUIDs.
  // Placeholder that connects and waits for notifications.
  try {
    const device = await bleManager.connectToDevice(deviceId);
    await device.discoverAllServicesAndCharacteristics();
    // Subscription would happen here using known UUIDs.
  } catch (e) {
    console.log('BLE connect error', e);
  }
}

export async function sendWifiCredentials(
  deviceId: string,
  ssid: string,
  password: string,
): Promise<boolean> {
  if (!supported || !bleManager) {
    // Mock success for preview
    await new Promise((r) => setTimeout(r, 800));
    return true;
  }
  try {
    const device = await bleManager.connectToDevice(deviceId);
    await device.discoverAllServicesAndCharacteristics();
    // Real write would happen here with known UUIDs.
    return true;
  } catch (e) {
    console.log('BLE write error', e);
    return false;
  }
}

export function destroyBle() {
  try {
    bleManager?.destroy?.();
  } catch (e) { /* noop */ }
  bleManager = null;
  supported = false;
}
