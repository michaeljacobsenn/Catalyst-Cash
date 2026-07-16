import { Preferences } from "@capacitor/preferences";

import { log } from "./logger.js";

const PREFS_READ_TIMEOUT_MS = 5000;
const NATIVE_READ_CIRCUIT_MS = 750;
let nativePreferencesQueue = Promise.resolve();
let nativeReadBlockedUntil = 0;
let lastNativeReadError = null;

function withReadTimeout(promise, operation) {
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

class StorageUnavailableError extends Error {
  constructor(operation, key, cause) {
    super(`Native storage ${operation} failed${key ? ` for ${key}` : ""}`);
    this.name = "StorageUnavailableError";
    this.code = "NATIVE_STORAGE_UNAVAILABLE";
    this.operation = operation;
    this.key = key || null;
    this.cause = cause;
  }
}

function enqueueNativePreferenceOperation(task) {
  const queued = nativePreferencesQueue.then(task, task);
  nativePreferencesQueue = queued.then(() => undefined, () => undefined);
  return queued;
}

async function runNativeRead(operation, key, task) {
  return enqueueNativePreferenceOperation(async () => {
    if (Date.now() < nativeReadBlockedUntil) {
      throw new StorageUnavailableError(operation, key, lastNativeReadError);
    }
    try {
      const result = await withReadTimeout(Promise.resolve().then(task), operation);
      nativeReadBlockedUntil = 0;
      lastNativeReadError = null;
      return result;
    } catch (error) {
      const storageError = error instanceof StorageUnavailableError
        ? error
        : new StorageUnavailableError(operation, key, error);
      lastNativeReadError = storageError;
      nativeReadBlockedUntil = Date.now() + NATIVE_READ_CIRCUIT_MS;
      throw storageError;
    }
  });
}

function parseStoredValue(value, key) {
  if (value === null || value === undefined || value === "") return null;
  try {
    return JSON.parse(value);
  } catch (error) {
    throw new StorageUnavailableError("parse", key, error);
  }
}

export const nativePreferencesDb = {
  async get(key) {
    const { value } = await runNativeRead("read", key, () => Preferences.get({ key }));
    return parseStoredValue(value, key);
  },

  async set(key, value) {
    try {
      await enqueueNativePreferenceOperation(() => Preferences.set({ key, value: JSON.stringify(value) }));
      return true;
    } catch (error) {
      void log.warn("storage", "Native storage write failed", {
        key,
        error: error instanceof Error ? error.message : String(error),
      });
      return false;
    }
  },

  async del(key) {
    try {
      await enqueueNativePreferenceOperation(() => Preferences.remove({ key }));
    } catch (error) {
      void log.warn("storage", "Native storage delete failed", {
        key,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  },

  async keys() {
    const { keys } = await runNativeRead("list keys", null, () => Preferences.keys());
    return keys;
  },

  async clear() {
    try {
      await enqueueNativePreferenceOperation(() => Preferences.clear());
    } catch (error) {
      void log.warn("storage", "Native storage clear failed", {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  },
};
