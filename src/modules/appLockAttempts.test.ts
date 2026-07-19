import { describe, expect, it } from "vitest";
import {
  EMPTY_APP_LOCK_ATTEMPT_STATE,
  parseAppLockAttemptState,
  recordFailedAppLockAttempt,
} from "./appLockAttempts";

describe("appLockAttempts", () => {
  it("allows four mistakes before applying a persistent lockout", () => {
    let state = EMPTY_APP_LOCK_ATTEMPT_STATE;
    for (let attempt = 0; attempt < 4; attempt += 1) {
      state = recordFailedAppLockAttempt(state, 1_000);
      expect(state.lockoutUntil).toBe(0);
    }
    state = recordFailedAppLockAttempt(state, 1_000);
    expect(state).toEqual({ version: 1, failedAttempts: 5, lockoutUntil: 31_000 });
  });

  it("escalates repeated failures and caps each lockout at one hour", () => {
    let state = { version: 1 as const, failedAttempts: 5, lockoutUntil: 0 };
    state = recordFailedAppLockAttempt(state, 1_000);
    expect(state.lockoutUntil).toBe(61_000);
    for (let attempt = 0; attempt < 20; attempt += 1) state = recordFailedAppLockAttempt(state, 1_000);
    expect(state.lockoutUntil).toBe(3_601_000);
  });

  it("rejects corrupt persisted counters", () => {
    expect(parseAppLockAttemptState({ version: 1, failedAttempts: -1, lockoutUntil: 0 })).toEqual(
      EMPTY_APP_LOCK_ATTEMPT_STATE,
    );
    expect(parseAppLockAttemptState({ version: 1, failedAttempts: 4, lockoutUntil: 1234 })).toEqual({
      version: 1,
      failedAttempts: 4,
      lockoutUntil: 1234,
    });
  });
});
