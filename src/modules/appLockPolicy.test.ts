import { describe, expect, it } from "vitest";
import {
  APP_LOCK_TIMEOUT_OPTIONS,
  APP_LOCK_TIMEOUTS,
  createAppLockPolicy,
  normalizeAppLockTimeout,
  parseAppLockPolicy,
  resolveAppLockPolicy,
} from "./appLockPolicy";

describe("appLockPolicy", () => {
  it("defines a display option for every supported timeout and no unsupported values", () => {
    expect(APP_LOCK_TIMEOUT_OPTIONS.map(({ value }) => value)).toEqual(APP_LOCK_TIMEOUTS);
    expect(APP_LOCK_TIMEOUT_OPTIONS).toEqual([
      { value: 0, label: "Immediately" },
      { value: 60, label: "1 minute" },
      { value: 300, label: "5 minutes" },
      { value: 900, label: "15 minutes" },
      { value: 1800, label: "30 minutes" },
      { value: 3600, label: "1 hour" },
    ]);
  });

  it("normalizes disabled policies so stale biometric and timeout settings cannot survive", () => {
    expect(createAppLockPolicy({ requireAuth: false, useFaceId: true, lockTimeout: 3600 })).toEqual({
      version: 1,
      requireAuth: false,
      useFaceId: false,
      lockTimeout: 0,
    });
  });

  it("rejects corrupt or unsupported secure policies", () => {
    expect(parseAppLockPolicy({ version: 2, requireAuth: true, useFaceId: true, lockTimeout: 0 })).toBeNull();
    expect(parseAppLockPolicy({ version: 1, requireAuth: true, useFaceId: true, lockTimeout: -1 })).toBeNull();
    expect(normalizeAppLockTimeout(-1)).toBe(0);
  });

  it("uses the secure policy as the authority when ordinary preferences disagree", () => {
    expect(
      resolveAppLockPolicy({
        storedPolicy: { version: 1, requireAuth: true, useFaceId: true, lockTimeout: 300 },
        legacyRequireAuth: false,
        legacyUseFaceId: false,
        legacyLockTimeout: 0,
        hasPasscode: true,
      }),
    ).toEqual({
      status: "ready",
      policy: { version: 1, requireAuth: true, useFaceId: true, lockTimeout: 300 },
      source: "secure",
      shouldPersistSecurePolicy: false,
    });
  });

  it("restores a legacy lock when preferences disappeared but its Keychain passcode survived", () => {
    expect(
      resolveAppLockPolicy({
        storedPolicy: null,
        legacyRequireAuth: null,
        legacyUseFaceId: null,
        legacyLockTimeout: null,
        hasPasscode: true,
      }),
    ).toEqual({
      status: "ready",
      policy: { version: 1, requireAuth: true, useFaceId: true, lockTimeout: 0 },
      source: "legacy",
      shouldPersistSecurePolicy: true,
    });
  });

  it("preserves an explicit legacy off preference even when a backup passcode exists", () => {
    expect(
      resolveAppLockPolicy({
        storedPolicy: null,
        legacyRequireAuth: false,
        legacyUseFaceId: false,
        legacyLockTimeout: 300,
        hasPasscode: true,
      }),
    ).toMatchObject({
      status: "ready",
      policy: { requireAuth: false, useFaceId: false, lockTimeout: 0 },
      shouldPersistSecurePolicy: true,
    });
  });

  it("blocks instead of disabling auth when policy requires a missing passcode", () => {
    expect(
      resolveAppLockPolicy({
        storedPolicy: { version: 1, requireAuth: true, useFaceId: true, lockTimeout: 0 },
        legacyRequireAuth: null,
        legacyUseFaceId: null,
        legacyLockTimeout: null,
        hasPasscode: false,
      }),
    ).toEqual({ status: "blocked", reason: "missing-passcode" });

    expect(
      resolveAppLockPolicy({
        storedPolicy: null,
        legacyRequireAuth: true,
        legacyUseFaceId: true,
        legacyLockTimeout: 300,
        hasPasscode: false,
      }),
    ).toEqual({ status: "blocked", reason: "missing-passcode" });
  });
});
