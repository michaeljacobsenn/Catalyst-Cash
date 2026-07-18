export const APP_LOCK_ATTEMPT_STATE_KEY = "app-lock-attempt-state-v1";
export const APP_LOCK_MAX_FREE_ATTEMPTS = 5;
const BASE_LOCKOUT_MS = 30_000;
const MAX_LOCKOUT_MS = 60 * 60 * 1000;

export interface AppLockAttemptState {
  version: 1;
  failedAttempts: number;
  lockoutUntil: number;
}

export const EMPTY_APP_LOCK_ATTEMPT_STATE: AppLockAttemptState = {
  version: 1,
  failedAttempts: 0,
  lockoutUntil: 0,
};

export function parseAppLockAttemptState(value: unknown): AppLockAttemptState {
  if (!value || typeof value !== "object") return EMPTY_APP_LOCK_ATTEMPT_STATE;
  const candidate = value as Partial<AppLockAttemptState>;
  const failedAttempts = Number(candidate.failedAttempts);
  const lockoutUntil = Number(candidate.lockoutUntil);
  if (
    candidate.version !== 1 ||
    !Number.isSafeInteger(failedAttempts) ||
    failedAttempts < 0 ||
    !Number.isFinite(lockoutUntil) ||
    lockoutUntil < 0
  ) {
    return EMPTY_APP_LOCK_ATTEMPT_STATE;
  }
  return { version: 1, failedAttempts, lockoutUntil };
}

export function recordFailedAppLockAttempt(
  previous: AppLockAttemptState,
  now = Date.now(),
): AppLockAttemptState {
  const failedAttempts = Math.max(0, previous.failedAttempts) + 1;
  if (failedAttempts < APP_LOCK_MAX_FREE_ATTEMPTS) {
    return { version: 1, failedAttempts, lockoutUntil: 0 };
  }
  const exponent = Math.min(20, failedAttempts - APP_LOCK_MAX_FREE_ATTEMPTS);
  const lockoutMs = Math.min(MAX_LOCKOUT_MS, BASE_LOCKOUT_MS * (2 ** exponent));
  return { version: 1, failedAttempts, lockoutUntil: now + lockoutMs };
}
