export const APP_LOCK_POLICY_KEY = "app-lock-policy-v1";

export const APP_LOCK_TIMEOUTS = [0, 60, 300, 900, 1800, 3600] as const;

export type AppLockTimeout = (typeof APP_LOCK_TIMEOUTS)[number];

const APP_LOCK_TIMEOUT_LABELS: Record<AppLockTimeout, string> = {
  0: "Immediately",
  60: "1 minute",
  300: "5 minutes",
  900: "15 minutes",
  1800: "30 minutes",
  3600: "1 hour",
};

export const APP_LOCK_TIMEOUT_OPTIONS = APP_LOCK_TIMEOUTS.map((value) => ({
  value,
  label: APP_LOCK_TIMEOUT_LABELS[value],
}));

export interface AppLockPolicy {
  version: 1;
  requireAuth: boolean;
  useFaceId: boolean;
  lockTimeout: number;
}

export type AppLockPolicyResolution =
  | {
      status: "ready";
      policy: AppLockPolicy;
      source: "secure" | "legacy";
      shouldPersistSecurePolicy: boolean;
    }
  | {
      status: "blocked";
      reason: "invalid-secure-policy" | "missing-passcode";
    };

export function normalizeAppLockTimeout(value: unknown, fallback = 0): number {
  const numeric = Number(value);
  return APP_LOCK_TIMEOUTS.includes(numeric as AppLockTimeout) ? numeric : fallback;
}

export function createAppLockPolicy({
  requireAuth,
  useFaceId,
  lockTimeout,
}: {
  requireAuth: boolean;
  useFaceId: boolean;
  lockTimeout: number;
}): AppLockPolicy {
  const enabled = Boolean(requireAuth);
  return {
    version: 1,
    requireAuth: enabled,
    useFaceId: enabled && Boolean(useFaceId),
    lockTimeout: enabled ? normalizeAppLockTimeout(lockTimeout) : 0,
  };
}

export function parseAppLockPolicy(value: unknown): AppLockPolicy | null {
  if (!value || typeof value !== "object") return null;
  const candidate = value as Partial<AppLockPolicy>;
  if (
    candidate.version !== 1 ||
    typeof candidate.requireAuth !== "boolean" ||
    typeof candidate.useFaceId !== "boolean" ||
    !APP_LOCK_TIMEOUTS.includes(Number(candidate.lockTimeout) as AppLockTimeout)
  ) {
    return null;
  }

  return createAppLockPolicy({
    requireAuth: candidate.requireAuth,
    useFaceId: candidate.useFaceId,
    lockTimeout: Number(candidate.lockTimeout),
  });
}

export function resolveAppLockPolicy({
  storedPolicy,
  legacyRequireAuth,
  legacyUseFaceId,
  legacyLockTimeout,
  hasPasscode,
}: {
  storedPolicy: unknown;
  legacyRequireAuth: unknown;
  legacyUseFaceId: unknown;
  legacyLockTimeout: unknown;
  hasPasscode: boolean;
}): AppLockPolicyResolution {
  if (storedPolicy !== null && storedPolicy !== undefined) {
    const policy = parseAppLockPolicy(storedPolicy);
    if (!policy) return { status: "blocked", reason: "invalid-secure-policy" };
    if (policy.requireAuth && !hasPasscode) return { status: "blocked", reason: "missing-passcode" };
    return {
      status: "ready",
      policy,
      source: "secure",
      shouldPersistSecurePolicy: false,
    };
  }

  const preferencesMissing = legacyRequireAuth === null || legacyRequireAuth === undefined;
  const requireAuth = legacyRequireAuth === true || (preferencesMissing && hasPasscode);
  if (requireAuth && !hasPasscode) return { status: "blocked", reason: "missing-passcode" };

  const useFaceId =
    requireAuth &&
    (legacyUseFaceId === true ||
      (preferencesMissing && (legacyUseFaceId === null || legacyUseFaceId === undefined) && hasPasscode));
  const policy = createAppLockPolicy({
    requireAuth,
    useFaceId,
    lockTimeout: requireAuth ? normalizeAppLockTimeout(legacyLockTimeout) : 0,
  });

  return {
    status: "ready",
    policy,
    source: "legacy",
    shouldPersistSecurePolicy: true,
  };
}
