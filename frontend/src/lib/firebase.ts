import { initializeApp, getApps, getApp, FirebaseApp } from 'firebase/app';
import {
  getDatabase,
  ref,
  onValue,
  set,
  update,
  off,
  Database,
} from 'firebase/database';

// Firebase configuration for the "shersmartwater" project.
// Env vars take precedence so the same code works in preview, dev, and
// production APK builds. If neither is present, a mock in-memory shim is
// used so the app doesn't crash during local preview.
export const firebaseConfig = {
  apiKey: process.env.EXPO_PUBLIC_FIREBASE_API_KEY || '',
  authDomain: process.env.EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN || '',
  databaseURL: process.env.EXPO_PUBLIC_FIREBASE_DATABASE_URL || '',
  projectId: process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID || '',
  storageBucket: process.env.EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET || '',
  messagingSenderId: process.env.EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID || '',
  appId: process.env.EXPO_PUBLIC_FIREBASE_APP_ID || '',
};

export const isFirebaseConfigured = Boolean(
  firebaseConfig.databaseURL && firebaseConfig.projectId,
);

let firebaseApp: FirebaseApp | null = null;
let rtdb: Database | null = null;

if (isFirebaseConfigured) {
  try {
    firebaseApp =
      getApps().length === 0 ? initializeApp(firebaseConfig) : getApp();
    rtdb = getDatabase(firebaseApp);
  } catch (e) {
    console.log('Firebase init failed, falling back to mock', e);
    firebaseApp = null;
    rtdb = null;
  }
}

export { firebaseApp, rtdb };

// ---- In-memory mock (used only when Firebase is not configured) ----
type Listener = (val: any) => void;
const mockStore: Record<string, any> = {
  waterLevel: 62,
  motorControl: false,
  autoCut: true,
  dryRun: false,
  schedules: {
    morning: { enabled: false, startTime: '06:00', endTime: '06:30' },
    afternoon: { enabled: false, startTime: '13:00', endTime: '13:30' },
    evening: { enabled: false, startTime: '19:00', endTime: '19:30' },
  },
  wifi: { ssid: '', password: '' },
  update_URL: '',
};
const mockListeners: Record<string, Set<Listener>> = {};

const getAtPath = (path: string) => {
  const clean = path.replace(/^\/+|\/+$/g, '');
  if (!clean) return { ...mockStore };
  return clean.split('/').reduce<any>(
    (acc, k) => (acc && typeof acc === 'object' ? acc[k] : undefined),
    mockStore,
  );
};
const setAtPath = (path: string, value: any) => {
  const clean = path.replace(/^\/+|\/+$/g, '');
  if (!clean) {
    Object.assign(mockStore, value);
  } else {
    const parts = clean.split('/');
    let cur: any = mockStore;
    for (let i = 0; i < parts.length - 1; i++) {
      const k = parts[i];
      if (!cur[k] || typeof cur[k] !== 'object') cur[k] = {};
      cur = cur[k];
    }
    cur[parts[parts.length - 1]] = value;
  }
  // Notify all listeners whose path is an ancestor or self
  Object.keys(mockListeners).forEach((p) => {
    mockListeners[p].forEach((cb) => cb(getAtPath(p)));
  });
};

export const writeValue = (path: string, value: any) => {
  if (rtdb) return set(ref(rtdb, path), value);
  setAtPath(path, value);
  return Promise.resolve();
};

export const updateValues = (path: string, values: Record<string, any>) => {
  if (rtdb) return update(ref(rtdb, path), values);
  Object.entries(values).forEach(([k, v]) => {
    const p = path === '/' ? `/${k}` : `${path}/${k}`;
    setAtPath(p, v);
  });
  return Promise.resolve();
};

export const subscribe = (
  path: string,
  cb: (val: any) => void,
  errorCb?: (e: Error) => void,
) => {
  if (rtdb) {
    const r = ref(rtdb, path);
    const unsub = onValue(
      r,
      (snap) => cb(snap.val()),
      (err) => errorCb && errorCb(err as Error),
    );
    return () => off(r, 'value', unsub as any);
  }
  // Mock subscription: immediately fire with current value, then on any writes
  const p = path || '/';
  if (!mockListeners[p]) mockListeners[p] = new Set();
  mockListeners[p].add(cb);
  setTimeout(() => cb(getAtPath(p)), 0);
  return () => {
    mockListeners[p]?.delete(cb);
  };
};

export const dbRef = (path: string) => (rtdb ? ref(rtdb, path) : null);

export type Schedule = {
  enabled: boolean;
  startTime: string; // "HH:MM" — motor ON at this time
  endTime: string;   // "HH:MM" — motor OFF at this time
};

export type DeviceState = {
  waterLevel: number;
  motorControl: boolean;
  autoCut: boolean;
  dryRun: boolean;
  update_URL?: string;
  rtc_sync?: number;
  schedules?: {
    morning?: Schedule;
    afternoon?: Schedule;
    evening?: Schedule;
  };
  wifi?: { ssid?: string; password?: string };
};
