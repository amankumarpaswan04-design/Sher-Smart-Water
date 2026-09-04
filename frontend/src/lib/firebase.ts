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
  apiKey: process.env.EXPO_PUBLIC_FIREBASE_API_KEY!,
  authDomain: process.env.EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN!,
  databaseURL: process.env.EXPO_PUBLIC_FIREBASE_DATABASE_URL!,
  projectId: process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID!,
  storageBucket: process.env.EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET!,
  messagingSenderId: process.env.EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID!,
  appId: process.env.EXPO_PUBLIC_FIREBASE_APP_ID!,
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
