import { Capacitor, registerPlugin } from "@capacitor/core";
import { Preferences } from "@capacitor/preferences";

import { shouldBlockDemoDbSet } from "../demoReset.js";
import { log } from "../logger.js";

const NativeFaceId = registerPlugin("FaceId");
const PREFS_READ_TIMEOUT_MS = 5000;
let nativePreferencesDbPromise = null;

function withPrefsTimeout(promise, operation) {
  let timer = null;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(
        () => reject(new Error(`Preferences ${operation} timed out`)),
        PREFS_READ_TIMEOUT_MS
      );
    }),
  ]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

function getNativePreferencesDb() {
  nativePreferencesDbPromise ||= import("../nativePreferencesStorage.js")
    .then(module => module.nativePreferencesDb);
  return nativePreferencesDbPromise;
}

function parseStoredValue(value) {
  if (value === null || value === undefined || value === "") return null;
  return JSON.parse(value);
}

function getLocalValue(key) {
  const value = localStorage.getItem(key);
  return value ? parseStoredValue(value) : null;
}

export const FaceId = {
  isAvailable: async () => {
    try {
      if (!Capacitor.isNativePlatform()) return { isAvailable: false };
      return await NativeFaceId.isAvailable();
    } catch (error) {
      void log.warn("biometry", "Biometry check failed", { error });
      return { isAvailable: false };
    }
  },
  authenticate: async (options) => {
    if (!Capacitor.isNativePlatform()) throw new Error("Not supported on web");
    return NativeFaceId.authenticate(options);
  },
};

export const PdfViewer = registerPlugin("PdfViewer");

export const db = {
  async get(key) {
    if (Capacitor.isNativePlatform()) {
      return (await getNativePreferencesDb()).get(key);
    }
    try {
      const { value } = await withPrefsTimeout(Preferences.get({ key }), "read");
      return parseStoredValue(value);
    } catch (preferencesError) {
      try {
        return getLocalValue(key);
      } catch {
        throw preferencesError;
      }
    }
  },
  async set(key, value) {
    if (shouldBlockDemoDbSet(key, value)) {
      void log.warn("storage", "Blocked demo data from persistent storage", { key });
      return false;
    }
    if (Capacitor.isNativePlatform()) {
      return (await getNativePreferencesDb()).set(key, value);
    }
    try {
      await withPrefsTimeout(Preferences.set({ key, value: JSON.stringify(value) }), "write");
      return true;
    } catch {
      try {
        localStorage.setItem(key, JSON.stringify(value));
        return true;
      } catch {
        return false;
      }
    }
  },
  async del(key) {
    if (Capacitor.isNativePlatform()) {
      return (await getNativePreferencesDb()).del(key);
    }
    try {
      await withPrefsTimeout(Preferences.remove({ key }), "delete");
    } catch {
      try {
        localStorage.removeItem(key);
      } catch {
        // Local cleanup is best-effort only.
      }
    }
  },
  async keys() {
    if (Capacitor.isNativePlatform()) {
      return (await getNativePreferencesDb()).keys();
    }
    try {
      const { keys } = await withPrefsTimeout(Preferences.keys(), "list keys");
      return keys;
    } catch {
      try {
        return Object.keys(localStorage);
      } catch {
        return [];
      }
    }
  },
  async clear() {
    if (Capacitor.isNativePlatform()) {
      return (await getNativePreferencesDb()).clear();
    }
    try {
      await withPrefsTimeout(Preferences.clear(), "clear");
    } catch {
      try {
        localStorage.clear();
      } catch {
        // Local cleanup is best-effort only.
      }
    }
  },
};
