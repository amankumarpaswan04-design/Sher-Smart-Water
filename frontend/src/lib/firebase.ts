import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getDatabase,
  ref,
  onValue,
  set,
  update,
  off,
} from 'firebase/database';

export const firebaseConfig = {
  apiKey: 'AIzaSyB9yt2ooJhOteBNTo3sJve1pbZ8V_J15-w',
  authDomain: 'shersmartwater.firebaseapp.com',
  databaseURL: 'https://shersmartwater-default-rtdb.firebaseio.com',
  projectId: 'shersmartwater',
  storageBucket: 'shersmartwater.firebasestorage.app',
  messagingSenderId: '56514119723',
  appId: '1:56514119723:web:f15008fe9c6e79f187426e',
};

export const firebaseApp =
  getApps().length === 0 ? initializeApp(firebaseConfig) : getApp();

export const rtdb = getDatabase(firebaseApp);

export const dbRef = (path: string) => ref(rtdb, path);

export const writeValue = (path: string, value: any) =>
  set(ref(rtdb, path), value);

export const updateValues = (path: string, values: Record<string, any>) =>
  update(ref(rtdb, path), values);

export const subscribe = (
  path: string,
  cb: (val: any) => void,
  errorCb?: (e: Error) => void,
) => {
  const r = ref(rtdb, path);
  const unsub = onValue(
    r,
    (snap) => cb(snap.val()),
    (err) => errorCb && errorCb(err as Error),
  );
  return () => off(r, 'value', unsub as any);
};

export type Schedule = {
  enabled: boolean;
  time: string; // "HH:MM"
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
