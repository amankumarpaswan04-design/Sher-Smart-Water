// BLE manager for Sher Smart Water ESP32 (v2 — robust connect/notify).
import { Platform } from 'react-native';
import { Buffer } from 'buffer';

export const BLE_SERVICE_UUID         = '8a7f1b50-1d4e-4f82-9f0e-2b5b7a000001';
export const BLE_CHAR_WIFI_WRITE      = '8a7f1b50-1d4e-4f82-9f0e-2b5b7a000002';
export const BLE_CHAR_STATUS_NOTIFY   = '8a7f1b50-1d4e-4f82-9f0e-2b5b7a000003';
export const BLE_CHAR_MOTOR_CONTROL   = '8a7f1b50-1d4e-4f82-9f0e-2b5b7a000004';
export const BLE_CHAR_TELEMETRY       = '8a7f1b50-1d4e-4f82-9f0e-2b5b7a000005';

export type BleNetwork = { ssid: string; rssi: number };
export type BleTelemetry = {
  motor: boolean;
  level: number;
  autoCut: boolean;
  dryRun: boolean;
};

let bleManager: any = null;
let supported = false;
let connectedDevice: any = null;
let telemetrySubscription: any = null;
let lastError: string | null = null;
let lastTelemetryAt = 0;

type Listener = (t: BleTelemetry) => void;
const telemetryListeners = new Set<Listener>();
type ConnListener = (id: string | null) => void;
const connListeners = new Set<ConnListener>();
type ErrListener = (msg: string | null) => void;
const errListeners = new Set<ErrListener>();

function emitConn(id: string | null) {
  connListeners.forEach((l) => { try { l(id); } catch (e) { /* noop */ } });
}
function setError(msg: string | null) {
  lastError = msg;
  errListeners.forEach((l) => { try { l(msg); } catch (e) { /* noop */ } });
  if (msg) console.log('[BLE]', msg);
}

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
    console.log('BLE not available.', e);
    bleManager = null;
    supported = false;
    return false;
  }
}

export function isBleSupported(): boolean { return supported; }
export function getConnectedDeviceId(): string | null { return connectedDevice?.id ?? null; }
export function getLastError(): string | null { return lastError; }
export function getLastTelemetryAt(): number { return lastTelemetryAt; }

export function onConnectionChange(cb: ConnListener): () => void {
  connListeners.add(cb);
  cb(getConnectedDeviceId());
  return () => connListeners.delete(cb);
}
export function onTelemetry(cb: Listener): () => void {
  telemetryListeners.add(cb);
  return () => telemetryListeners.delete(cb);
}
export function onError(cb: ErrListener): () => void {
  errListeners.add(cb);
  cb(lastError);
  return () => errListeners.delete(cb);
}

// --- Scan ---
export async function scanDevices(
  onDevice: (d: { id: string; name: string | null; rssi: number | null }) => void,
  durationMs = 8000,
): Promise<void> {
  if (!initBle() || !bleManager) {
    const mocks = [
      { id: 'AA:BB:CC:11', name: 'SherSmartWater-ESP32', rssi: -45 },
      { id: 'AA:BB:CC:22', name: 'ESP32-Test', rssi: -67 },
    ];
    mocks.forEach((m, i) => setTimeout(() => onDevice(m), 400 * (i + 1)));
    return;
  }
  return new Promise((resolve, reject) => {
    bleManager.startDeviceScan(null, null, (error: any, device: any) => {
      if (error) return reject(error);
      if (device) onDevice({ id: device.id, name: device.name, rssi: device.rssi });
    });
    setTimeout(() => {
      try { bleManager.stopDeviceScan(); } catch (e) { /* noop */ }
      resolve();
    }, durationMs);
  });
}

// --- Subscribe telemetry (separate so we can retry) ---
async function subscribeTelemetry(device: any): Promise<void> {
  try { telemetrySubscription?.remove?.(); } catch (e) { /* noop */ }
  telemetrySubscription = device.monitorCharacteristicForService(
    BLE_SERVICE_UUID,
    BLE_CHAR_TELEMETRY,
    (error: any, char: any) => {
      if (error) {
        setError('Telemetry subscribe error: ' + (error?.message || String(error)));
        return;
      }
      if (!char?.value) return;
      try {
        const raw = Buffer.from(char.value, 'base64').toString('utf8');
        const obj = JSON.parse(raw);
        lastTelemetryAt = Date.now();
        telemetryListeners.forEach((l) => l(obj as BleTelemetry));
      } catch (e) {
        setError('Telemetry parse error: ' + String(e));
      }
    },
  );
}

// --- Connect & keep ---
export async function connectAndKeep(deviceId: string): Promise<boolean> {
  if (!supported || !bleManager) {
    // Preview mock
    connectedDevice = { id: deviceId };
    emitConn(deviceId);
    const interval = setInterval(() => {
      telemetryListeners.forEach((l) =>
        l({ motor: Math.random() > 0.5, level: Math.round(40 + Math.random() * 50), autoCut: true, dryRun: false }),
      );
    }, 2000);
    telemetrySubscription = { remove: () => clearInterval(interval) };
    return true;
  }
  try {
    setError(null);
    if (connectedDevice?.id === deviceId) {
      // Already connected — re-subscribe in case CCC was lost
      try { await subscribeTelemetry(connectedDevice); } catch (e) { /* noop */ }
      return true;
    }
    // Cancel any stale connection
    try { await bleManager.cancelDeviceConnection(deviceId).catch(() => {}); } catch (e) { /* noop */ }

    // Connect WITHOUT autoConnect (some Android stacks fail with it)
    let device = await bleManager.connectToDevice(deviceId, { timeout: 10000 });

    // Negotiate higher MTU for reliable writes / notifications
    try { device = await device.requestMTU(185); } catch (e) { /* not critical */ }

    await device.discoverAllServicesAndCharacteristics();
    connectedDevice = device;
    emitConn(device.id);

    // Subscribe telemetry — this also enables the CCC descriptor on the ESP32
    await subscribeTelemetry(device);

    // Lost-connection handler with auto-clear
    device.onDisconnected(() => {
      setError('BLE disconnected');
      connectedDevice = null;
      try { telemetrySubscription?.remove?.(); } catch (e) { /* noop */ }
      telemetrySubscription = null;
      emitConn(null);
    });

    return true;
  } catch (e: any) {
    setError('Connect failed: ' + (e?.message || String(e)));
    connectedDevice = null;
    emitConn(null);
    return false;
  }
}

export async function disconnect(): Promise<void> {
  try { telemetrySubscription?.remove?.(); } catch (e) { /* noop */ }
  telemetrySubscription = null;
  try {
    if (connectedDevice?.cancelConnection) await connectedDevice.cancelConnection();
  } catch (e) { /* noop */ }
  connectedDevice = null;
  emitConn(null);
}

// --- Motor control over BLE ---
export async function writeMotorBle(on: boolean): Promise<boolean> {
  if (!connectedDevice) {
    setError('Motor write: not connected');
    return false;
  }
  if (!supported || !bleManager) {
    await new Promise((r) => setTimeout(r, 200));
    return true;
  }
  try {
    setError(null);
    const text = on ? 'ON' : 'OFF';
    const payload = Buffer.from(text, 'utf8').toString('base64');
    // Use WITH-RESPONSE first — more reliable than no-response on Android
    try {
      await connectedDevice.writeCharacteristicWithResponseForService(
        BLE_SERVICE_UUID,
        BLE_CHAR_MOTOR_CONTROL,
        payload,
      );
    } catch (e1: any) {
      // Fallback to no-response if characteristic doesn't support response
      await connectedDevice.writeCharacteristicWithoutResponseForService(
        BLE_SERVICE_UUID,
        BLE_CHAR_MOTOR_CONTROL,
        payload,
      );
    }
    return true;
  } catch (e: any) {
    setError('Motor write failed: ' + (e?.message || String(e)));
    return false;
  }
}

// --- WiFi creds over BLE ---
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
  await connectAndKeep(deviceId);
}

export async function sendWifiCredentials(
  deviceId: string,
  ssid: string,
  password: string,
): Promise<boolean> {
  if (!supported || !bleManager) {
    await new Promise((r) => setTimeout(r, 800));
    return true;
  }
  try {
    const ok = await connectAndKeep(deviceId);
    if (!ok || !connectedDevice) return false;
    const json = JSON.stringify({ ssid, password });
    const payload = Buffer.from(json, 'utf8').toString('base64');
    try {
      await connectedDevice.writeCharacteristicWithResponseForService(
        BLE_SERVICE_UUID,
        BLE_CHAR_WIFI_WRITE,
        payload,
      );
    } catch (e1: any) {
      await connectedDevice.writeCharacteristicWithoutResponseForService(
        BLE_SERVICE_UUID,
        BLE_CHAR_WIFI_WRITE,
        payload,
      );
    }
    return true;
  } catch (e: any) {
    setError('WiFi write failed: ' + (e?.message || String(e)));
    return false;
  }
}

export function destroyBle() {
  try { bleManager?.destroy?.(); } catch (e) { /* noop */ }
  bleManager = null;
  supported = false;
  connectedDevice = null;
  telemetrySubscription = null;
}
