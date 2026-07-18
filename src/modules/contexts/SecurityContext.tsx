import { Capacitor } from "@capacitor/core";
import { App as CapApp } from "@capacitor/app";
import type { Dispatch,ReactNode,SetStateAction } from "react";
import { createContext,useCallback,useContext,useEffect,useMemo,useRef,useState } from "react";
import { APP_LOCK_POLICY_KEY, createAppLockPolicy, resolveAppLockPolicy, type AppLockPolicy } from "../appLockPolicy.js";
import { isBiometricInteractionActive, shouldRunBiometricPreflight } from "../biometricSession.js";
import { attemptBiometricUnlock } from "../biometricUnlock.js";
import { isExternalFlowActive, subscribeExternalFlowEnd } from "../externalFlowGuard.js";
import { log } from "../logger.js";
import SecurityBootstrapGate from "../security/SecurityBootstrapGate.js";
import { deleteSecureItem,getSecretStorageStatus,readNativeSecureItemsStrict,resetSecretStorageProbeCache,setSecureItem } from "../secureStore.js";
import { db } from "../utils.js";

interface SecurityProviderProps {
  children?: ReactNode;
}

interface SecurityContextValue {
  requireAuth: boolean;
  setRequireAuth: Dispatch<SetStateAction<boolean>>;
  appPasscode: string;
  setAppPasscode: Dispatch<SetStateAction<string>>;
  useFaceId: boolean;
  setUseFaceId: Dispatch<SetStateAction<boolean>>;
  isLocked: boolean;
  setIsLocked: Dispatch<SetStateAction<boolean>>;
  privacyMode: boolean;
  setPrivacyMode: Dispatch<SetStateAction<boolean>>;
  lockTimeout: number;
  setLockTimeout: Dispatch<SetStateAction<number>>;
  updateAppLockPolicy: (policy: Omit<AppLockPolicy, "version">) => Promise<void>;
  appleLinkedId: string | null;
  setAppleLinkedId: Dispatch<SetStateAction<string | null>>;
  isSecurityReady: boolean;
  rehydrateSecurity: () => Promise<void>;
  /** True while the launch Face ID preflight is running — keep the loading screen up. */
  biometricPreflightPending: boolean;
  /** True when a launch preflight attempted Face ID and fell through to the passcode pad. */
  biometricPreflightResolved: boolean;
  /** Clears the resolved flag so later relocks auto-trigger Face ID normally. */
  acknowledgeBiometricPreflight: () => void;
  secretStorageStatus: {
    platform: "native" | "web";
    available: boolean;
    mode: "native-secure" | "native-checking" | "native-unavailable" | "web-limited";
    canPersistSecrets: boolean;
    isHardwareBacked: boolean;
    message: string;
  };
}

type SecretStorageStatus = SecurityContextValue["secretStorageStatus"];

interface NormalizedSecurityBootstrapState {
  requireAuth: boolean;
  useFaceId: boolean;
  isLocked: boolean;
  lockTimeout: number;
  appPasscode: string;
  shouldResetPersistedAuth: boolean;
}

const SecurityContext = createContext<SecurityContextValue | null>(null);
const SECURITY_BOOT_TIMEOUT_MS = 1500;
const SECURITY_STORAGE_BOOT_TIMEOUT_MS = 4200;
const FOREGROUND_RELOCK_GRACE_MS = 1500;
const APP_PASSCODE_KEY = "app-passcode";
const APPLE_LINKED_ID_KEY = "apple-linked-id";

type SecurityBootstrapGateStatus = "loading" | "ready" | "blocked";

function getFallbackStorageStatus(): SecretStorageStatus {
  if (Capacitor.isNativePlatform()) {
    return {
      platform: "native",
      available: false,
      mode: "native-unavailable",
      canPersistSecrets: false,
      isHardwareBacked: false,
      message:
        "Secure iOS storage is unavailable. App passcodes, linked identity, API keys, and device secrets will not be persisted until native secure storage is restored.",
    };
  }

  return {
    platform: "web",
    available: false,
    mode: "web-limited",
    canPersistSecrets: false,
    isHardwareBacked: false,
    message:
      "Browser storage is not treated as secure storage. App Lock, linked identity, cloud sync credentials, and other secrets are available only in the native iPhone app.",
  };
}

export function hasStoredAppPasscode(value: string | null | undefined): value is string {
  return typeof value === "string" && /^[0-9]{4,8}$/.test(value);
}

export function normalizeSecurityBootstrapState({
  storageStatus,
  requireAuth,
  useFaceId,
  lockTimeout,
  appPasscode,
}: {
  storageStatus: SecretStorageStatus;
  requireAuth: boolean;
  useFaceId: boolean;
  lockTimeout: number;
  appPasscode: string | null | undefined;
}): NormalizedSecurityBootstrapState {
  const hasSecureStorage = storageStatus.mode === "native-secure";
  const hasPasscode = hasStoredAppPasscode(appPasscode);
  const normalizedRequireAuth = hasSecureStorage && requireAuth && hasPasscode;
  const normalizedUseFaceId = normalizedRequireAuth && useFaceId;
  const normalizedLockTimeout = normalizedRequireAuth
    ? (Number.isFinite(Number(lockTimeout)) ? Number(lockTimeout) : 0)
    : 0;
  const shouldResetPersistedAuth =
    hasSecureStorage && (
      normalizedRequireAuth !== requireAuth ||
      normalizedUseFaceId !== useFaceId ||
      normalizedLockTimeout !== (Number.isFinite(Number(lockTimeout)) ? Number(lockTimeout) : 0)
    );

  return {
    requireAuth: normalizedRequireAuth,
    useFaceId: normalizedUseFaceId,
    isLocked: normalizedRequireAuth,
    lockTimeout: normalizedLockTimeout,
    appPasscode: hasPasscode ? appPasscode : "",
    shouldResetPersistedAuth,
  };
}

export function shouldRelockOnForeground({
  requireAuth,
  lockTimeout,
  lastBackgroundedAt,
  biometricInteractionActive,
  externalFlowActive = false,
  now = Date.now(),
  relockGraceMs = FOREGROUND_RELOCK_GRACE_MS,
}: {
  requireAuth: boolean;
  lockTimeout: number;
  lastBackgroundedAt: number | null;
  biometricInteractionActive: boolean;
  externalFlowActive?: boolean;
  now?: number;
  relockGraceMs?: number;
}): boolean {
  if (biometricInteractionActive || externalFlowActive || !requireAuth || !lastBackgroundedAt) return false;
  const timeout = Number.isFinite(Number(lockTimeout)) ? Number(lockTimeout) : 0;
  const elapsedMs = now - lastBackgroundedAt;
  if (elapsedMs < Math.max(0, relockGraceMs)) return false;
  const elapsed = elapsedMs / 1000;
  return timeout >= 0 && elapsed >= timeout;
}

async function withSecurityBootFallback<T>(step: string, task: () => Promise<T>, fallback: T, timeoutMs = SECURITY_BOOT_TIMEOUT_MS): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    return await Promise.race([
      Promise.resolve().then(task),
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${step} timed out`)), timeoutMs);
      }),
    ]);
  } catch (error) {
    void log.warn("security", "Security boot step failed", {
      step,
      error: error instanceof Error ? error.message : String(error),
    });
    return fallback;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function getSecurityTestOverride(): {
  storageStatus?: SecretStorageStatus; appPasscode?: string; requireAuth?: boolean; useFaceId?: boolean; lockTimeout?: number;
} | null {
  const override =
    (typeof globalThis !== "undefined" && globalThis.__E2E_SECURITY_STATE__) ||
    (typeof window !== "undefined" && window.__E2E_SECURITY_STATE__);
  return override || null;
}

function syncPrivacyMode(next: boolean) {
  (window as Window & { __privacyMode?: boolean }).__privacyMode = next;
}

function getBlockedSecurityMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error || "");
  if (message.includes("missing-passcode")) {
    return "App Lock is enabled, but its protected passcode could not be read. Catalyst will not open your financial data until secure storage is restored.";
  }
  if (message.includes("invalid-secure-policy")) {
    return "The protected App Lock policy could not be validated. Catalyst kept your financial data locked instead of resetting security.";
  }
  return "Secure iOS storage could not be verified. Catalyst kept your financial data locked. Retry the secure check or close and reopen the app.";
}

export function SecurityProvider({ children }: SecurityProviderProps) {
  const [requireAuth, setRequireAuth] = useState(false);
  const [appPasscode, setAppPasscode] = useState("");
  const [useFaceId, setUseFaceId] = useState(false);
  const [isLocked, setIsLocked] = useState(true);
  const [privacyMode, setPrivacyModeState] = useState(false);
  const [lockTimeout, setLockTimeout] = useState(0);
  const [appleLinkedId, setAppleLinkedId] = useState<string | null>(null);
  const [isSecurityReady, setIsSecurityReady] = useState(false);
  const [biometricPreflightPending, setBiometricPreflightPending] = useState(false);
  const [biometricPreflightResolved, setBiometricPreflightResolved] = useState(false);
  const [securityGateStatus, setSecurityGateStatus] = useState<SecurityBootstrapGateStatus>("loading");
  const [securityGateMessage, setSecurityGateMessage] = useState("");
  const lastBootstrapRef = useRef<NormalizedSecurityBootstrapState | null>(null);
  const didRunLaunchPreflightRef = useRef(false);
  const [secretStorageStatus, setSecretStorageStatus] = useState<SecretStorageStatus>({
    platform: "web",
    available: false,
    mode: "web-limited",
    canPersistSecrets: false,
    isHardwareBacked: false,
    message: "",
  });

  const lastBackgrounded = useRef<number | null>(null);

  const setPrivacyMode = useCallback((value: boolean | ((prev: boolean) => boolean)) => {
    setPrivacyModeState((prev) => {
      const next = typeof value === "function" ? (value as (prev: boolean) => boolean)(prev) : value;
      syncPrivacyMode(next);
      return next;
    });
  }, []);

  const updateAppLockPolicy = useCallback(async (nextPolicy: Omit<AppLockPolicy, "version">) => {
    const policy = createAppLockPolicy(nextPolicy);
    const nativeSecurityRuntime =
      Capacitor.isNativePlatform() || getSecurityTestOverride()?.storageStatus?.platform === "native";
    if (!nativeSecurityRuntime) {
      throw new Error("App Lock is available only in the native iPhone app.");
    }

    const saved = await setSecureItem(APP_LOCK_POLICY_KEY, policy);
    if (!saved) {
      setIsLocked(true);
      setSecurityGateMessage(getBlockedSecurityMessage(new Error("secure-policy-write-failed")));
      setSecurityGateStatus("blocked");
      throw new Error("Secure storage could not save the App Lock policy.");
    }

    setRequireAuth(policy.requireAuth);
    setUseFaceId(policy.useFaceId);
    setLockTimeout(policy.lockTimeout);
    await Promise.all([
      db.set("require-auth", policy.requireAuth),
      db.set("use-face-id", policy.useFaceId),
      db.set("lock-timeout", policy.lockTimeout),
    ]).catch((error) => {
      void log.warn("security", "App Lock preference mirror failed", {
        error: error instanceof Error ? error.message : String(error),
      });
    });
  }, []);

  const loadSecurityState = useCallback(async (): Promise<NormalizedSecurityBootstrapState | null> => {
    setSecurityGateStatus("loading");
    setSecurityGateMessage("");
    setIsSecurityReady(false);
    try {
      if (Capacitor.isNativePlatform()) {
        setIsLocked(true);
      }
      setRequireAuth(false);
      setAppPasscode("");
      setUseFaceId(false);
      setPrivacyModeState(false);
      syncPrivacyMode(false);
      setLockTimeout(0);
      setAppleLinkedId(null);

      const testOverride = getSecurityTestOverride();
      const storageStatus = ((testOverride?.storageStatus as SecretStorageStatus | undefined) ??
        (await withSecurityBootFallback("secret-storage-status", () => getSecretStorageStatus(), getFallbackStorageStatus(), SECURITY_STORAGE_BOOT_TIMEOUT_MS)));
      setSecretStorageStatus(storageStatus);
      const [ra, uf, lt, legacyPin, legacyAppleLinkedId, pm] = await withSecurityBootFallback(
        "security-db-load",
        () =>
          Promise.all([
            db.get("require-auth"),
            db.get("use-face-id"),
            db.get("lock-timeout"),
            db.get("app-passcode"),
            db.get("apple-linked-id"),
            db.get("privacy-mode"),
          ]),
        [null, null, null, null, null, null]
      );
      const nativeSecurityRuntime = storageStatus.platform === "native";
      if (!nativeSecurityRuntime) {
        const webBootstrap = normalizeSecurityBootstrapState({
          storageStatus,
          requireAuth: false,
          useFaceId: false,
          lockTimeout: 0,
          appPasscode: null,
        });
        lastBootstrapRef.current = webBootstrap;
        setIsLocked(false);
        if (pm) {
          setPrivacyModeState(true);
          syncPrivacyMode(true);
        }
        return webBootstrap;
      }

      if (storageStatus.mode !== "native-secure") {
        throw new Error("native-secure-storage-unverified");
      }

      const secureItems = await readNativeSecureItemsStrict([
        APP_PASSCODE_KEY,
        APP_LOCK_POLICY_KEY,
        APPLE_LINKED_ID_KEY,
      ]);
      let pin = secureItems[APP_PASSCODE_KEY];
      let appLinked = secureItems[APPLE_LINKED_ID_KEY];

      if (!pin && hasStoredAppPasscode(legacyPin as string | null | undefined)) {
        if (!(await setSecureItem(APP_PASSCODE_KEY, legacyPin))) {
          throw new Error("legacy-passcode-migration-failed");
        }
        pin = legacyPin;
        await db.del(APP_PASSCODE_KEY);
      }
      if (!appLinked && typeof legacyAppleLinkedId === "string" && legacyAppleLinkedId) {
        if (!(await setSecureItem(APPLE_LINKED_ID_KEY, legacyAppleLinkedId))) {
          throw new Error("legacy-linked-id-migration-failed");
        }
        appLinked = legacyAppleLinkedId;
        await db.del(APPLE_LINKED_ID_KEY);
      }

      const resolvedPasscode = typeof testOverride?.appPasscode === "string" ? testOverride.appPasscode : pin;
      const policyResolution = resolveAppLockPolicy({
        storedPolicy: secureItems[APP_LOCK_POLICY_KEY],
        legacyRequireAuth: typeof testOverride?.requireAuth === "boolean" ? testOverride.requireAuth : ra,
        legacyUseFaceId: typeof testOverride?.useFaceId === "boolean" ? testOverride.useFaceId : uf,
        legacyLockTimeout: typeof testOverride?.lockTimeout === "number" ? testOverride.lockTimeout : lt,
        hasPasscode: hasStoredAppPasscode(resolvedPasscode as string | null | undefined),
      });
      if (policyResolution.status === "blocked") {
        throw new Error(policyResolution.reason);
      }

      const normalizedBootstrap = normalizeSecurityBootstrapState({
        storageStatus,
        requireAuth: policyResolution.policy.requireAuth,
        useFaceId: policyResolution.policy.useFaceId,
        lockTimeout: policyResolution.policy.lockTimeout,
        appPasscode: resolvedPasscode as string | null | undefined,
      });
      lastBootstrapRef.current = normalizedBootstrap;

      if (policyResolution.shouldPersistSecurePolicy) {
        const savedPolicy = await setSecureItem(APP_LOCK_POLICY_KEY, policyResolution.policy);
        if (!savedPolicy) throw new Error("secure-policy-migration-failed");
      }
      await Promise.all([
        db.set("require-auth", normalizedBootstrap.requireAuth),
        db.set("use-face-id", normalizedBootstrap.useFaceId),
        db.set("lock-timeout", normalizedBootstrap.lockTimeout),
      ]);

      setRequireAuth(normalizedBootstrap.requireAuth);
      setUseFaceId(normalizedBootstrap.useFaceId);
      setIsLocked(normalizedBootstrap.isLocked);
      setAppPasscode(normalizedBootstrap.appPasscode);
      setLockTimeout(normalizedBootstrap.lockTimeout);
      if (typeof appLinked === "string" && appLinked) setAppleLinkedId(appLinked);
      if (pm) {
        setPrivacyModeState(true);
        syncPrivacyMode(true);
      }
      return normalizedBootstrap;
    } catch (e) {
      void log.error("security", "Security context initialization failed", e);
      setIsLocked(true);
      setSecurityGateMessage(getBlockedSecurityMessage(e));
      setSecurityGateStatus("blocked");
      return null;
    }
  }, []);

  const rehydrateSecurity = useCallback(async () => {
    resetSecretStorageProbeCache();
    const bootstrap = await loadSecurityState();
    setIsSecurityReady(true);
    if (bootstrap) setSecurityGateStatus("ready");
  }, [loadSecurityState]);

  useEffect(() => {
    const runLaunchBiometricPreflight = async () => {
      if (didRunLaunchPreflightRef.current) return;
      didRunLaunchPreflightRef.current = true;
      const bootstrap = lastBootstrapRef.current;
      if (
        !bootstrap ||
        !shouldRunBiometricPreflight({
          isNative: Capacitor.isNativePlatform(),
          requireAuth: bootstrap.requireAuth,
          useFaceId: bootstrap.useFaceId,
          isLocked: bootstrap.isLocked,
        })
      ) {
        return;
      }

      // Attempt Face ID behind launch loading; passcode pad skips a second prompt on fallback.
      setBiometricPreflightPending(true);
      try {
        const unlocked = await attemptBiometricUnlock("Unlock Catalyst Cash");
        if (unlocked) {
          setIsLocked(false);
        } else {
          setBiometricPreflightResolved(true);
        }
      } catch (error) {
        void log.warn("security", "Launch biometric preflight errored", {
          error: error instanceof Error ? error.message : String(error),
        });
        setBiometricPreflightResolved(true);
      } finally {
        setBiometricPreflightPending(false);
      }
    };

    const initSecurity = async () => {
      resetSecretStorageProbeCache();
      const bootstrap = await loadSecurityState();
      setIsSecurityReady(true);
      if (!bootstrap) return;
      await runLaunchBiometricPreflight();
      setSecurityGateStatus("ready");
    };

    void initSecurity();
  }, []);

  useEffect(() => {
    const handleVisibilityChange = () => {
      const biometricActive = isBiometricInteractionActive();
      const externalFlowActive = isExternalFlowActive();
      if (biometricActive) {
        lastBackgrounded.current = null;
        return;
      }

      if (document.hidden) {
        lastBackgrounded.current = Date.now();
      } else {
        if (externalFlowActive) return;
        if (
          shouldRelockOnForeground({
            requireAuth,
            lockTimeout,
            lastBackgroundedAt: lastBackgrounded.current,
            biometricInteractionActive: biometricActive,
            externalFlowActive,
          })
        ) {
          setIsLocked(true);
        }
        lastBackgrounded.current = null;
      }
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [requireAuth, lockTimeout]);

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;

    let pauseHandle: { remove: () => Promise<void> } | null = null;
    let resumeHandle: { remove: () => Promise<void> } | null = null;
    let cancelled = false;

    const register = async () => {
      pauseHandle = await CapApp.addListener("pause", () => {
        if (isBiometricInteractionActive()) {
          lastBackgrounded.current = null;
          return;
        }
        lastBackgrounded.current = Date.now();
      });

      resumeHandle = await CapApp.addListener("resume", () => {
        const biometricActive = isBiometricInteractionActive();
        const externalFlowActive = isExternalFlowActive();
        if (
          shouldRelockOnForeground({
            requireAuth,
            lockTimeout,
            lastBackgroundedAt: lastBackgrounded.current,
            biometricInteractionActive: biometricActive,
            externalFlowActive,
            relockGraceMs: 0,
          })
        ) {
          setIsLocked(true);
        }
        if (!biometricActive && !externalFlowActive) lastBackgrounded.current = null;
      });

      if (cancelled) {
        await pauseHandle?.remove().catch(() => {});
        await resumeHandle?.remove().catch(() => {});
      }
    };

    register().catch(() => {});

    return () => {
      cancelled = true;
      pauseHandle?.remove().catch(() => {});
      resumeHandle?.remove().catch(() => {});
    };
  }, [requireAuth, lockTimeout]);

  useEffect(() => {
    let relockTimer: ReturnType<typeof setTimeout> | null = null;
    const unsubscribe = subscribeExternalFlowEnd((graceUntil) => {
      if (relockTimer) clearTimeout(relockTimer);
      relockTimer = setTimeout(() => {
        const externalFlowActive = isExternalFlowActive();
        if (
          shouldRelockOnForeground({
            requireAuth,
            lockTimeout,
            lastBackgroundedAt: lastBackgrounded.current,
            biometricInteractionActive: isBiometricInteractionActive(),
            externalFlowActive,
            relockGraceMs: 0,
          })
        ) {
          setIsLocked(true);
        }
        if (!externalFlowActive) lastBackgrounded.current = null;
      }, Math.max(0, graceUntil - Date.now()));
    });

    return () => {
      unsubscribe();
      if (relockTimer) clearTimeout(relockTimer);
    };
  }, [requireAuth, lockTimeout]);

  // Sync state to DB on change (after initial load)
  useEffect(() => {
    if (isSecurityReady && secretStorageStatus.mode === "native-secure") db.set("require-auth", requireAuth);
  }, [requireAuth, isSecurityReady, secretStorageStatus.mode]);
  useEffect(() => {
    if (isSecurityReady && secretStorageStatus.mode === "native-secure") db.set("use-face-id", useFaceId);
  }, [useFaceId, isSecurityReady, secretStorageStatus.mode]);
  useEffect(() => {
    if (isSecurityReady && secretStorageStatus.mode === "native-secure") db.set("lock-timeout", lockTimeout);
  }, [lockTimeout, isSecurityReady, secretStorageStatus.mode]);
  useEffect(() => {
    if (!isSecurityReady || securityGateStatus !== "ready" || secretStorageStatus.mode !== "native-secure") return;
    const policy = createAppLockPolicy({ requireAuth, useFaceId, lockTimeout });
    void setSecureItem(APP_LOCK_POLICY_KEY, policy).then((saved) => {
      if (saved) return;
      setIsLocked(true);
      setSecurityGateMessage(getBlockedSecurityMessage(new Error("secure-policy-write-failed")));
      setSecurityGateStatus("blocked");
    });
  }, [requireAuth, useFaceId, lockTimeout, isSecurityReady, securityGateStatus, secretStorageStatus.mode]);
  useEffect(() => {
    if (isSecurityReady) db.set("privacy-mode", privacyMode);
  }, [privacyMode, isSecurityReady]);
  useEffect(() => {
    if (!isSecurityReady) return;
    if (secretStorageStatus.mode !== "native-secure") return;
    if (hasStoredAppPasscode(appPasscode)) void setSecureItem(APP_PASSCODE_KEY, appPasscode);
    else if (!requireAuth) void deleteSecureItem(APP_PASSCODE_KEY);
  }, [appPasscode, requireAuth, isSecurityReady, secretStorageStatus.mode]);
  useEffect(() => {
    if (!isSecurityReady) return;
    if (secretStorageStatus.mode !== "native-secure") return;
    if (appleLinkedId) void setSecureItem("apple-linked-id", appleLinkedId);
    else void deleteSecureItem("apple-linked-id");
  }, [appleLinkedId, isSecurityReady, secretStorageStatus.mode]);

  const acknowledgeBiometricPreflight = useCallback(() => setBiometricPreflightResolved(false), []);

  const value = useMemo<SecurityContextValue>(() => ({
    requireAuth,
    setRequireAuth,
    appPasscode,
    setAppPasscode,
    useFaceId,
    setUseFaceId,
    isLocked,
    setIsLocked,
    privacyMode,
    setPrivacyMode,
    lockTimeout,
    setLockTimeout,
    updateAppLockPolicy,
    appleLinkedId,
    setAppleLinkedId,
    isSecurityReady,
    rehydrateSecurity,
    biometricPreflightPending,
    biometricPreflightResolved,
    acknowledgeBiometricPreflight,
    secretStorageStatus,
  }), [
    requireAuth, appPasscode, useFaceId, isLocked, privacyMode, setPrivacyMode, lockTimeout,
    updateAppLockPolicy, appleLinkedId, isSecurityReady, rehydrateSecurity, biometricPreflightPending,
    biometricPreflightResolved, acknowledgeBiometricPreflight, secretStorageStatus,
  ]);

  if (securityGateStatus !== "ready") {
    return (
      <SecurityBootstrapGate
        status={securityGateStatus}
        message={securityGateMessage}
        onRetry={() => { void rehydrateSecurity(); }}
      />
    );
  }

  return <SecurityContext.Provider value={value}>{children}</SecurityContext.Provider>;
}

export const useSecurity = (): SecurityContextValue => {
  const context = useContext(SecurityContext);
  if (!context) throw new Error("useSecurity must be used within a SecurityProvider");
  return context;
};

export const useOptionalSecurity = (): SecurityContextValue | null => useContext(SecurityContext);
