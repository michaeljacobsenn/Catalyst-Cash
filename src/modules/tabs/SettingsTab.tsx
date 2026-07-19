  import type { ChangeEvent } from "react";
  import { lazy,Suspense,useCallback,useEffect,useRef,useState } from "react";
  import { normalizeAppError } from "../appErrors.js";
  import { clearCloudBackupMetadata,clearPortableBackupMetadata,readBackupMetadata } from "../backupMetadata.js";
  import { exportBackup,importBackup,inspectBackupReadinessPayload,isSupportedBackupFile,performCloudBackup } from "../backup.js";
  import { inspectICloudBackup,uploadToICloud } from "../cloudSync.js";
  import { beginBiometricInteraction,endBiometricInteraction,withBiometricPromptTimeout } from "../biometricSession.js";
  import { APP_BUILD,APP_VERSION,T } from "../constants.js";
  import { CURRENCIES } from "../currency.js";
  import { normalizeGoalUpdateSource, type GoalsUpdatedSource } from "../goalsUpdatedSource.js";
  import {
    ArrowLeft,
  } from "../icons";
  import { useSwipeBack } from "../hooks/useSwipeGesture.js";
  import { log } from "../logger.js";
  import InteractiveStackPane from "../navigation/InteractiveStackPane.js";
  import { AI_PROVIDERS,getProvider } from "../providers.js";
  import { db,FaceId } from "../utils.js";

  import { Capacitor } from "@capacitor/core";
  import { haptic } from "../haptics.js";
  import {
    clearHouseholdCredentials,
    migrateHouseholdCredentials,
    setHouseholdCredentials,
  } from "../householdSecrets.js";
  import { DeveloperToolsSection, RootSettingsSection } from "../settings/SettingsHomeSections.js";
  import { scheduleHouseholdSyncRefresh, scheduleRestoreRefresh } from "../settings/settingsRefresh.js";
  import { HouseholdSyncModal, PassphraseModal } from "../settings/SettingsTabModals.js";

  import {
    applyFullProfileQaSeed,
    FULL_PROFILE_QA_BANKS,
    FULL_PROFILE_QA_CARDS,
    FULL_PROFILE_QA_CONFIG,
    FULL_PROFILE_QA_LABEL,
    FULL_PROFILE_QA_RENEWALS,
  } from "../qaSeed.js";
  import { deleteSecureItem,setSecureItem } from "../secureStore.js";
  import { getRawTier,shouldShowGating } from "../subscription.js";
const LazyPlaidSection = lazy(() => import("../settings/PlaidSection.js"));
const LazyAISection = lazy(() => import("../settings/AISection.js"));
const LazyBackupSection = lazy(() => import("../settings/BackupSection.js"));
const LazyAppearanceSection = lazy(() =>
  import("../settings/AppearanceSection.js").then((mod) => ({ default: mod.AppearanceSection }))
);
const LazyFinanceProfileSection = lazy(() =>
  import("../settings/FinanceProfileSection.js").then((mod) => ({ default: mod.FinanceProfileSection }))
);
const LazySecuritySection = lazy(() => import("../settings/SecuritySection.js"));
const LazyTrustCenterSection = lazy(() =>
  import("../settings/TrustCenterSection.js").then((mod) => ({ default: mod.TrustCenterSection }))
);

const LazyProPaywall = lazy(() => import("./ProPaywall.js"));
const loadSpreadsheetModule = () => import("../spreadsheet.js");
const loadAppleSignIn = () => import("@capacitor-community/apple-sign-in");
const loadRecoveryVaultModule = () => import("../recoveryVault.js");
const loadRevenueCat = () => import("../revenuecat.js");
const loadSharePlugin = () => import("@capacitor/share");


  import { useNavigation } from "../contexts/NavigationContext.js";
  import { usePortfolio } from "../contexts/PortfolioContext.js";
  import { useSecurity } from "../contexts/SecurityContext.js";
  import { trackFunnel, trackSupportEvent } from "../funnelAnalytics.js";
  import { refreshIdentitySessionWithAppleIdentityToken } from "../identitySession.js";
  import { useSettings } from "../contexts/SettingsContext.js";
  import { recordFirstExportValue } from "../valueMoments.js";

type ProviderModel = (typeof AI_PROVIDERS)[number]["models"][number];
type ProviderConfig = (typeof AI_PROVIDERS)[number];
type SettingsActiveSegment = "app";
type SettingsMenu = "finance" | "profile" | "ai" | "backup" | "dev" | "security" | "plaid" | "trust" | null;
type SettingsSetupTarget = {
  settingsMenu?: SettingsMenu;
  settingsHighlight?: string | null;
  settingsGoalSource?: GoalsUpdatedSource | null;
};


interface PassphraseModalState {
  open: boolean;
  mode: "export" | "import";
  label: string;
  resolve: ((value: string) => void) | null;
  value: string;
}

interface SettingsTabProps {
  onClear?: () => void | Promise<void>;
  onFactoryReset?: () => void | Promise<void>;
  onClearDemoData?: () => void | Promise<void>;
  onBack?: () => void;
  onCanDismissChange?: (canDismiss: boolean) => void;
  onRestoreComplete?: () => void | Promise<void>;
  onHouseholdSyncConfigured?: () => void | Promise<void>;
  onShowGuide?: () => void;
  proEnabled?: boolean;
}

export { scheduleHouseholdSyncRefresh, scheduleRestoreRefresh } from "../settings/settingsRefresh.js";

async function persistAppPasscodeOrThrow(passcode: string) {
  if (!/^[0-9]{4,8}$/.test(passcode)) {
    throw new Error("Set a 4-8 digit App Passcode first");
  }

  const saved = await setSecureItem("app-passcode", passcode);
  if (!saved) {
    throw new Error("Secure storage could not save your App Passcode.");
  }
}

export default function SettingsTab({
  onClear,
  onFactoryReset,
  onClearDemoData,
  onBack,
  onCanDismissChange,
  onRestoreComplete,
  onHouseholdSyncConfigured,
  onShowGuide,
  proEnabled = false,
}: SettingsTabProps) {

  const {
    apiKey,
    setApiKey,
    aiProvider,
    setAiProvider,
    aiModel,
    setAiModel,
    aiConsent,
    setAiConsent,
    financialConfig,
    setFinancialConfig,
    personalRules,
    setPersonalRules,
    autoBackupInterval,
    setAutoBackupInterval,
    themeMode,
    setThemeMode,
  } = useSettings();
  const {
    requireAuth,
    appPasscode,
    setAppPasscode,
    useFaceId,
    lockTimeout,
    updateAppLockPolicy,
    appleLinkedId,
    setAppleLinkedId,
    secretStorageStatus,
  } = useSecurity();
  const {
    cards,
    setCards,
    bankAccounts,
    setBankAccounts,
    cardCatalog,
    renewals,
    setRenewals,
    refreshLiabilities,
  } = usePortfolio();
  const { navTo, overlaySourceTab, lastCenterTab, navState, clearNavState } = useNavigation();

  // Auth Plugins state management
  const [lastBackupTS, setLastBackupTS] = useState<number | null>(null);
  const [lastPortableBackupTS, setLastPortableBackupTS] = useState<number | null>(null);
  const [lastPortableBackupKind, setLastPortableBackupKind] = useState<string | null>(null);
  const [recoveryVaultId, setRecoveryVaultId] = useState<string | null>(null);
  const [recoveryVaultLastSyncTs, setRecoveryVaultLastSyncTs] = useState<number | null>(null);
  const [recoveryVaultLastError, setRecoveryVaultLastError] = useState<string | null>(null);
  const [recoveryVaultRevealKey, setRecoveryVaultRevealKey] = useState<string | null>(null);
  const [linkedRecoveryVaultId, setLinkedRecoveryVaultId] = useState<string | null>(null);
  const [continuityRecoveryVaultId, setContinuityRecoveryVaultId] = useState<string | null>(null);
  const [recoveryVaultContinuityEnabled, setRecoveryVaultContinuityEnabled] = useState(false);
  const [recoveryVaultContinuityHasStoredPassphrase, setRecoveryVaultContinuityHasStoredPassphrase] = useState(false);
  const [trustedContinuityRecoveryVaultId, setTrustedContinuityRecoveryVaultId] = useState<string | null>(null);
  const [recoveryVaultTrustedContinuityEnabled, setRecoveryVaultTrustedContinuityEnabled] = useState(false);
  const [isRecoveryVaultSyncing, setIsRecoveryVaultSyncing] = useState(false);

  const [householdId, setHouseholdId] = useState("");
  const [householdPasscode, setHouseholdPasscode] = useState("");
  const [showHouseholdModal, setShowHouseholdModal] = useState(false);
  const [hsInputId, setHsInputId] = useState("");
  const [hsInputPasscode, setHsInputPasscode] = useState("");
  const [isUpdatingBiometricPreference, setIsUpdatingBiometricPreference] = useState(false);

  const refreshRecoveryVaultLinkState = useCallback(async (preferredRecoveryId: string | null = null) => {
    const mod = await loadRecoveryVaultModule();
    let nextLinkedId: string | null = null;

    if (preferredRecoveryId) {
      nextLinkedId = await mod.linkRecoveryVaultToIdentity(preferredRecoveryId).catch(() => null);
    }
    if (!nextLinkedId) {
      nextLinkedId = await mod.getLinkedRecoveryVaultId().catch(() => null);
    }

    const continuityState = await mod.getRecoveryVaultContinuityState().catch(() => ({
      recoveryId: null,
      hasEscrow: false,
      hasStoredPassphrase: false,
      trustedRecoveryId: null,
      hasTrustedEscrow: false,
    }));

    setLinkedRecoveryVaultId(nextLinkedId || null);
    setContinuityRecoveryVaultId(continuityState.recoveryId || null);
    setRecoveryVaultContinuityEnabled(Boolean(continuityState.hasEscrow));
    setRecoveryVaultContinuityHasStoredPassphrase(Boolean(continuityState.hasStoredPassphrase));
    setTrustedContinuityRecoveryVaultId(continuityState.trustedRecoveryId || null);
    setRecoveryVaultTrustedContinuityEnabled(Boolean(continuityState.hasTrustedEscrow));
    return nextLinkedId || null;
  }, []);

  useEffect(() => {
    // Initialization now handled at root level in App.jsx
    readBackupMetadata()
      .then(({ lastCloudBackupTs, lastPortableBackupTs, lastPortableBackupKind }) => {
        setLastBackupTS(lastCloudBackupTs);
        setLastPortableBackupTS(lastPortableBackupTs);
        setLastPortableBackupKind(lastPortableBackupKind);
      })
      .catch(() => {});
    loadRecoveryVaultModule()
      .then((mod) => mod.getRecoveryVaultState())
      .then(({ recoveryId, lastSyncedAt, lastError }) => {
        setRecoveryVaultId(recoveryId || null);
        setRecoveryVaultLastSyncTs(lastSyncedAt);
        setRecoveryVaultLastError(lastError || null);
      })
      .catch(() => {});
    void refreshRecoveryVaultLinkState().catch(() => {});
    migrateHouseholdCredentials()
      .then(({ householdId: nextId, passcode }) => {
        setHouseholdId(nextId || "");
        setHsInputId(nextId || "");
        setHouseholdPasscode(passcode || "");
        setHsInputPasscode(passcode || "");
      })
      .catch(() => {});
    getRawTier().then(tier => setRawTierId(tier.id === "pro" ? "pro" : "free")).catch(() => setRawTierId("free"));
  }, [refreshRecoveryVaultLinkState]);

  // ── Auto-backup scheduling ──────────────────────────────────
  // When an iCloud auto-backup interval is configured, check on
  // mount and periodically whether enough time has elapsed since
  // the last backup. This uses the device's iCloud account; Apple
  // Sign-In is only for account-backed recovery features.
  useEffect(() => {
    if (autoBackupInterval === "off") return;

    const checkAndBackup = async () => {
      try {
        const result = await performCloudBackup({
          upload: uploadToICloud,
          passphrase: appPasscode,
          personalRules,
          interval: autoBackupInterval,
        });
        if (result.success && result.timestamp) {
          setLastBackupTS(result.timestamp);
          setLastPortableBackupTS(result.timestamp);
          setLastPortableBackupKind("icloud");
          log.info("Auto-backup to iCloud completed successfully.");
        } else if (!result.success && !result.skipped) {
          log.warn("icloud", "Auto-backup returned false");
        } else if (result.reason && result.reason !== "not-due" && appPasscode) {
          log.warn("icloud", "Auto-backup skipped", { reason: result.reason });
        }
      } catch (e) {
        const failure = normalizeAppError(e, { context: "restore" });
        log.warn("icloud", "Auto-backup failed", { error: failure.rawMessage, kind: failure.kind });
      }
    };

    // Run immediately on mount / when settings change
    checkAndBackup();

    // Also re-check every 60 seconds so that if the user leaves the
    // settings tab open for a long session, the backup still fires
    // once the interval elapses.
    const timer = setInterval(checkAndBackup, 60 * 1000);
    return () => clearInterval(timer);
  }, [autoBackupInterval, appPasscode, personalRules]);

  const handleAppleSignIn = async () => {
    if (Capacitor.getPlatform() === "web") {
      window.toast?.error?.("Apple account restore is available in the native iPhone app only. iCloud backup uses the device's iCloud account.");
      return;
    }
    try {
      const { SignInWithApple } = await loadAppleSignIn();
      if (!SignInWithApple?.authorize) {
        window.toast?.error?.("Apple Sign-In is not available in this build.");
        return;
      }
      const result = await SignInWithApple.authorize({
        clientId: "com.jacobsen.portfoliopro",
        redirectURI: "https://api.catalystcash.app/auth/apple/callback",
        scopes: "email name",
      });
      const userIdentifier = result.response.user;
      const identityToken = String(result.response.identityToken || "").trim();
      setAppleLinkedId(userIdentifier);
      let verifiedRestoreReady = false;
      if (identityToken) {
        await refreshIdentitySessionWithAppleIdentityToken(identityToken)
          .then(() => {
            verifiedRestoreReady = true;
          })
          .catch((error) => {
          log.warn("security", "Verified Apple actor binding failed", {
            error: error instanceof Error ? error.message : String(error),
          });
          void trackSupportEvent("sync_failed", {
            action: "bind_verified_apple_alias",
            message: error instanceof Error ? error.message : String(error),
          });
        });
      }
      void trackFunnel("apple_id_linked");
      window.toast?.success?.(
        verifiedRestoreReady
          ? "Apple account restore linked and verified."
          : "Apple account restore linked."
      );
    } catch (error) {
      const failure = normalizeAppError(error, { context: "security" });
      log.warn("security", "Apple Sign-In failed", { error: failure.rawMessage, kind: failure.kind });
      const raw = String(failure.rawMessage || "").toLowerCase();
      window.toast?.error?.(
        raw.includes("not implemented") || raw.includes("unimplemented")
          ? "Apple Sign-In is not enabled in this build."
          : "Apple Sign-In couldn't be completed."
      );
    }
  };

  const unlinkApple = () => {
    void clearCloudBackupMetadata();
    if (lastPortableBackupKind === "icloud") {
      void clearPortableBackupMetadata();
    }
    if (setAutoBackupInterval) {
      setAutoBackupInterval("off");
      db.set("auto-backup-interval", "off");
    }
    setAppleLinkedId(null);
    setLastBackupTS(null);
    if (lastPortableBackupKind === "icloud") {
      setLastPortableBackupTS(null);
      setLastPortableBackupKind(null);
    }
    window.toast?.success?.("Apple account restore unlinked.");
  };

  const [confirmClear, setConfirmClear] = useState(false);
  const [confirmFactoryReset, setConfirmFactoryReset] = useState(false);
  const [confirmDataDeletion, setConfirmDataDeletion] = useState(false);
  const [deletionInProgress, setDeletionInProgress] = useState(false);
  const [backupStatus, setBackupStatus] = useState<string | null>(null);
  const [restoreStatus, setRestoreStatus] = useState<string | null>(null);
  const [restoreReadiness, setRestoreReadiness] = useState<Record<string, unknown> | null>(null);
  const [isCheckingRestoreReadiness, setIsCheckingRestoreReadiness] = useState(false);
  const [activeSegment] = useState<SettingsActiveSegment>("app");
  const [activeMenu, setActiveMenu] = useState<SettingsMenu>(null);
  const [highlightedSettingsTarget, setHighlightedSettingsTarget] = useState<string | null>(null);
  const [goalUpdateSource, setGoalUpdateSource] = useState<GoalsUpdatedSource>("settings_direct");
  const [rawTierId, setRawTierId] = useState<"free" | "pro">("free");
  const [ppModal, setPpModal] = useState<PassphraseModalState>({ open: false, mode: "export", label: "", resolve: null, value: "" });
  const [setupDismissed, setSetupDismissed] = useState(() => !!localStorage.getItem("setup-progress-dismissed"));
  const [showApiSetup, setShowApiSetup] = useState(Boolean((apiKey || "").trim()));
  const [showPaywall, setShowPaywall] = useState(false);

  const activeBodyRef = useRef<HTMLDivElement | null>(null);
  const navDir = useRef("forward"); // tracks animation direction: 'forward' | 'back'
  const skipRootTransitionRef = useRef(false);

  const [isForceSyncing, setIsForceSyncing] = useState(false);

  const forceICloudSync = async () => {
    setIsForceSyncing(true);
    try {
      if (Capacitor.getPlatform() === "web") {
        window.toast?.error?.("Automatic iCloud backup is available in the native iPhone app only.");
        return;
      }
      if (!appPasscode) {
        window.toast?.error?.("Please set an App Passcode in Security to enable encrypted iCloud backups.");
        setIsForceSyncing(false);
        return;
      }
      const result = await performCloudBackup({
        upload: uploadToICloud,
        passphrase: appPasscode,
        personalRules,
        force: true,
      });
      if (result.success && result.timestamp) {
        setLastBackupTS(result.timestamp);
        setLastPortableBackupTS(result.timestamp);
        setLastPortableBackupKind("icloud");
        window.toast?.success?.("Backup saved to iCloud Drive");
      } else if (result.reason && result.reason !== "upload-failed") {
        window.toast?.error?.(result.reason);
      } else {
        window.toast?.error?.("Backup could not be verified in iCloud Drive");
      }
    } catch (e) {
      const failure = normalizeAppError(e, { context: "restore" });
      void trackSupportEvent("sync_failed", { context: "icloud_force", reason: failure.kind });
      log.error("icloud", "Manual iCloud backup failed", { error: failure.rawMessage, kind: failure.kind });
      window.toast?.error?.("Catalyst couldn't complete the iCloud backup. Your data is still on this device.");
    } finally {
      setIsForceSyncing(false);
    }
  };

  const runICloudRestoreCheck = async () => {
    setIsCheckingRestoreReadiness(true);
    try {
      if (Capacitor.getPlatform() === "web") {
        const next = {
          ready: false,
          reason: "unsupported-platform",
          message: "iCloud restore checks are available in the native iPhone app only.",
          checkedAt: Date.now(),
        };
        setRestoreReadiness(next);
        window.toast?.error?.(String(next.message));
        return;
      }
      if (!appPasscode) {
        const next = {
          ready: false,
          reason: "missing-passcode",
          message: "Set an App Passcode first so Catalyst can decrypt the iCloud backup.",
          checkedAt: Date.now(),
        };
        setRestoreReadiness(next);
        window.toast?.error?.(String(next.message));
        return;
      }

      const result = await inspectICloudBackup(appPasscode);
      if (!result.backup) {
        const reason = result.reason || "missing";
        const message =
          reason === "decrypt-failed"
            ? "The iCloud backup was found, but this App Passcode did not decrypt it."
            : reason === "downloading"
              ? "iCloud found a backup, but it is still downloading to this iPhone."
              : reason === "passphrase-required"
                ? "The iCloud backup is encrypted and needs your App Passcode."
                : "No readable iCloud backup was found for this iCloud account.";
        const next = {
          ready: false,
          reason,
          encrypted: result.encrypted,
          message,
          checkedAt: Date.now(),
        };
        setRestoreReadiness(next);
        window.toast?.error?.(message);
        return;
      }

      const readiness = inspectBackupReadinessPayload(result.backup);
      const next = {
        ...readiness,
        encrypted: result.encrypted,
        checkedAt: Date.now(),
      };
      setRestoreReadiness(next);
      if (readiness.ready) {
        window.toast?.success?.("Restore check passed.");
      } else {
        window.toast?.error?.(readiness.message || "Restore check failed.");
      }
    } catch (error) {
      const failure = normalizeAppError(error, { context: "restore" });
      const next = {
        ready: false,
        reason: failure.kind,
        message: "Catalyst could not complete the restore check.",
        checkedAt: Date.now(),
      };
      setRestoreReadiness(next);
      log.warn("icloud", "Restore readiness check failed", { error: failure.rawMessage, kind: failure.kind });
      window.toast?.error?.(String(next.message));
    } finally {
      setIsCheckingRestoreReadiness(false);
    }
  };

  const handleCreateRecoveryVault = async () => {
    setIsRecoveryVaultSyncing(true);
    try {
      const mod = await loadRecoveryVaultModule();
      const credentials = await mod.createRecoveryVaultCredentials();
      await mod.pushRecoveryVault({
        recoveryId: credentials.recoveryId,
        recoveryKey: credentials.recoveryKey,
        personalRules,
      });
      setRecoveryVaultId(credentials.recoveryId);
      setRecoveryVaultLastSyncTs(Date.now());
      setRecoveryVaultRevealKey(credentials.recoveryKey);
      setRecoveryVaultLastError(null);
      await refreshRecoveryVaultLinkState(credentials.recoveryId).catch(() => null);
      void trackFunnel("backup_configured");
      window.toast?.success?.("Recovery Vault created and synced.");
    } catch (error) {
      const mod = await loadRecoveryVaultModule();
      const failure = await mod.recordRecoveryVaultFailure(error);
      setRecoveryVaultLastError(failure.userMessage);
      window.toast?.error?.(failure.userMessage);
    } finally {
      setIsRecoveryVaultSyncing(false);
    }
  };

  const handleSyncRecoveryVault = async () => {
    setIsRecoveryVaultSyncing(true);
    try {
      const mod = await loadRecoveryVaultModule();
      const result = await mod.syncConfiguredRecoveryVault(personalRules);
      setRecoveryVaultLastSyncTs(result.syncedAt);
      setRecoveryVaultLastError(null);
      await refreshRecoveryVaultLinkState(recoveryVaultId).catch(() => null);
      window.toast?.success?.("Recovery Vault synced.");
    } catch (error) {
      const mod = await loadRecoveryVaultModule();
      const failure = await mod.recordRecoveryVaultFailure(error);
      setRecoveryVaultLastError(failure.userMessage);
      window.toast?.error?.(failure.userMessage);
    } finally {
      setIsRecoveryVaultSyncing(false);
    }
  };

  const handleRotateRecoveryVault = async () => {
    setIsRecoveryVaultSyncing(true);
    try {
      const mod = await loadRecoveryVaultModule();
      const credentials = await mod.rotateRecoveryVaultCredentials(personalRules);
      setRecoveryVaultId(credentials.recoveryId);
      setRecoveryVaultLastSyncTs(Date.now());
      setRecoveryVaultRevealKey(credentials.recoveryKey);
      setRecoveryVaultLastError(null);
      await refreshRecoveryVaultLinkState(credentials.recoveryId).catch(() => null);
      window.toast?.success?.("Recovery Vault credentials rotated.");
    } catch (error) {
      const mod = await loadRecoveryVaultModule();
      const failure = await mod.recordRecoveryVaultFailure(error);
      setRecoveryVaultLastError(failure.userMessage);
      window.toast?.error?.(failure.userMessage);
    } finally {
      setIsRecoveryVaultSyncing(false);
    }
  };

  const handleRevealRecoveryVaultKey = async () => {
    try {
      const mod = await loadRecoveryVaultModule();
      const credentials = await mod.getRecoveryVaultCredentials();
      if (!credentials.recoveryId || !credentials.recoveryKey) {
        throw new Error("Recovery Vault credentials are unavailable on this device.");
      }
      setRecoveryVaultRevealKey(credentials.recoveryKey);
      setRecoveryVaultId(credentials.recoveryId);
      window.toast?.success?.("Recovery key revealed on this device.");
    } catch (error) {
      const mod = await loadRecoveryVaultModule();
      const failure = await mod.recordRecoveryVaultFailure(error, {
        context: { action: "reveal_key" },
      });
      setRecoveryVaultLastError(failure.userMessage);
      window.toast?.error?.(failure.userMessage);
    }
  };

  const handleCopyRecoveryVaultKit = async () => {
    try {
      const mod = await loadRecoveryVaultModule();
      const credentials = await mod.getRecoveryVaultCredentials();
      const recoveryKit = mod.formatRecoveryVaultKit(credentials);
      if (!recoveryKit) {
        throw new Error("Recovery Vault credentials are unavailable on this device.");
      }
      if (navigator?.clipboard?.writeText) {
        await navigator.clipboard.writeText(recoveryKit);
        window.toast?.success?.("Recovery Kit copied.");
      } else if (navigator?.share) {
        await navigator.share({
          title: "Catalyst Cash Recovery Kit",
          text: recoveryKit,
        });
        window.toast?.success?.("Recovery Kit ready to share.");
      } else if (Capacitor.isNativePlatform()) {
        const { Share } = await loadSharePlugin();
        await Share.share({
          title: "Catalyst Cash Recovery Kit",
          text: recoveryKit,
          dialogTitle: "Share Recovery Kit",
        });
        window.toast?.success?.("Recovery Kit ready to share.");
      } else {
        throw new Error("Clipboard access is unavailable on this device.");
      }
      setRecoveryVaultRevealKey(credentials.recoveryKey);
    } catch (error) {
      const mod = await loadRecoveryVaultModule();
      const failure = await mod.recordRecoveryVaultFailure(error, {
        context: { action: "copy_kit" },
      });
      setRecoveryVaultLastError(failure.userMessage);
      window.toast?.error?.(failure.userMessage);
    }
  };

  const handleDeleteRecoveryVault = async () => {
    setIsRecoveryVaultSyncing(true);
    try {
      const mod = await loadRecoveryVaultModule();
      const secret = await mod.getStoredRecoveryVaultSecret();
      if (!recoveryVaultId || !secret) {
        throw new Error("Recovery Vault credentials are unavailable on this device.");
      }
      await mod.deleteRecoveryVault(recoveryVaultId, secret);
      await mod.clearRecoveryVaultCredentials();
      setRecoveryVaultId(null);
      setLinkedRecoveryVaultId(null);
      setContinuityRecoveryVaultId(null);
      setRecoveryVaultContinuityEnabled(false);
      setRecoveryVaultContinuityHasStoredPassphrase(false);
      setTrustedContinuityRecoveryVaultId(null);
      setRecoveryVaultTrustedContinuityEnabled(false);
      setRecoveryVaultLastSyncTs(null);
      setRecoveryVaultRevealKey(null);
      setRecoveryVaultLastError(null);
      window.toast?.success?.("Recovery Vault removed.");
    } catch (error) {
      const mod = await loadRecoveryVaultModule();
      const failure = await mod.recordRecoveryVaultFailure(error);
      setRecoveryVaultLastError(failure.userMessage);
      window.toast?.error?.(failure.userMessage);
    } finally {
      setIsRecoveryVaultSyncing(false);
    }
  };

  const handleEnableRecoveryVaultContinuity = async (passphrase: string) => {
    setIsRecoveryVaultSyncing(true);
    try {
      const mod = await loadRecoveryVaultModule();
      const credentials = await mod.getRecoveryVaultCredentials();
      if (!credentials.recoveryId || !credentials.recoveryKey) {
        throw new Error("Recovery Vault credentials are unavailable on this device.");
      }
      await mod.enableRecoveryVaultContinuity(passphrase, credentials.recoveryId, credentials.recoveryKey);
      await refreshRecoveryVaultLinkState(credentials.recoveryId).catch(() => null);
      setRecoveryVaultLastError(null);
      window.toast?.success?.("Account-backed Recovery Vault sync enabled.");
    } catch (error) {
      const mod = await loadRecoveryVaultModule();
      const failure = await mod.recordRecoveryVaultFailure(error, {
        eventName: "vault_sync_failed",
        context: { action: "enable_continuity" },
      });
      setRecoveryVaultLastError(failure.userMessage);
      window.toast?.error?.(failure.userMessage);
    } finally {
      setIsRecoveryVaultSyncing(false);
    }
  };

  const handleEnableTrustedRecoveryVaultContinuity = async () => {
    setIsRecoveryVaultSyncing(true);
    try {
      const mod = await loadRecoveryVaultModule();
      const credentials = await mod.getRecoveryVaultCredentials();
      if (!credentials.recoveryId || !credentials.recoveryKey) {
        throw new Error("Recovery Vault credentials are unavailable on this device.");
      }
      await mod.enableTrustedRecoveryVaultContinuity(credentials.recoveryId, credentials.recoveryKey);
      await refreshRecoveryVaultLinkState(credentials.recoveryId).catch(() => null);
      setRecoveryVaultLastError(null);
      window.toast?.success?.("Seamless Recovery Vault restore enabled.");
    } catch (error) {
      const mod = await loadRecoveryVaultModule();
      const failure = await mod.recordRecoveryVaultFailure(error, {
        eventName: "vault_sync_failed",
        context: { action: "enable_trusted_continuity" },
      });
      setRecoveryVaultLastError(failure.userMessage);
      window.toast?.error?.(failure.userMessage);
    } finally {
      setIsRecoveryVaultSyncing(false);
    }
  };

  const handleDisableRecoveryVaultContinuity = async () => {
    setIsRecoveryVaultSyncing(true);
    try {
      const mod = await loadRecoveryVaultModule();
      await mod.clearRecoveryVaultContinuityPassphrase();
      await refreshRecoveryVaultLinkState().catch(() => null);
      setRecoveryVaultLastError(null);
      window.toast?.success?.("Account-backed Recovery Vault sync disabled.");
    } catch (error) {
      const mod = await loadRecoveryVaultModule();
      const failure = await mod.recordRecoveryVaultFailure(error, {
        eventName: "vault_sync_failed",
        context: { action: "disable_continuity" },
      });
      setRecoveryVaultLastError(failure.userMessage);
      window.toast?.error?.(failure.userMessage);
    } finally {
      setIsRecoveryVaultSyncing(false);
    }
  };

  const handleDisableTrustedRecoveryVaultContinuity = async () => {
    setIsRecoveryVaultSyncing(true);
    try {
      const mod = await loadRecoveryVaultModule();
      await mod.clearTrustedRecoveryVaultContinuity();
      await refreshRecoveryVaultLinkState().catch(() => null);
      setRecoveryVaultLastError(null);
      window.toast?.success?.("Seamless Recovery Vault restore disabled.");
    } catch (error) {
      const mod = await loadRecoveryVaultModule();
      const failure = await mod.recordRecoveryVaultFailure(error, {
        eventName: "vault_sync_failed",
        context: { action: "disable_trusted_continuity" },
      });
      setRecoveryVaultLastError(failure.userMessage);
      window.toast?.error?.(failure.userMessage);
    } finally {
      setIsRecoveryVaultSyncing(false);
    }
  };

  const handleLoadFullProfileQaSeed = useCallback(async () => {
    try {
      await applyFullProfileQaSeed(db);
      setFinancialConfig((prev) => ({ ...prev, ...FULL_PROFILE_QA_CONFIG }));
      setCards(FULL_PROFILE_QA_CARDS.map((card) => ({ ...card })));
      setBankAccounts(FULL_PROFILE_QA_BANKS.map((account) => ({ ...account })));
      setRenewals(FULL_PROFILE_QA_RENEWALS.map((renewal) => ({ ...renewal })));
      setAiProvider("backend");
      setAiModel("gpt-5.4-nano");
      setPersonalRules("Prioritize cash safety first, then highest-interest debt payoff.");
      await refreshLiabilities?.();
      window.toast?.success?.(`${FULL_PROFILE_QA_LABEL} loaded. Open Weekly Audit when you want to run the seeded flow.`);
    } catch (error) {
      const failure = normalizeAppError(error, { context: "restore" });
      log.error("settings", "Failed to load QA seed", { error: failure.rawMessage, kind: failure.kind });
      window.toast?.error?.("Failed to load the QA test profile.");
    }
  }, [
    refreshLiabilities,
    setAiModel,
    setAiProvider,
    setBankAccounts,
    setCards,
    setFinancialConfig,
    setPersonalRules,
    setRenewals,
  ]);

  const handleOpenQaAudit = useCallback(() => {
    const baseTab = overlaySourceTab ?? lastCenterTab.current ?? "dashboard";
    navDir.current = "back";
    skipRootTransitionRef.current = true;
    setActiveMenu(null);
    haptic.light();
    navTo(baseTab);
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        navTo("input");
      });
    });
  }, [lastCenterTab, navTo, overlaySourceTab]);

  useEffect(() => {
    if (activeBodyRef.current) {
      activeBodyRef.current.scrollTop = 0;
    }
  }, [activeMenu, activeSegment]);

  useEffect(() => {
    const requested = navState as SettingsSetupTarget | null;
    if (!requested?.settingsMenu) return;
    skipRootTransitionRef.current = true;
    navDir.current = "forward";
    setActiveMenu(requested.settingsMenu);
    setHighlightedSettingsTarget(requested.settingsHighlight || null);
    setGoalUpdateSource(normalizeGoalUpdateSource(requested.settingsGoalSource));
    clearNavState();
  }, [clearNavState, navState]);

  useEffect(() => {
    const handleHighlightTarget = (event: Event) => {
      const target = String((event as CustomEvent<string>).detail || "").trim();
      if (target) setHighlightedSettingsTarget(target);
    };
    window.addEventListener("catalyst:settings-highlight-target", handleHighlightTarget);
    return () => window.removeEventListener("catalyst:settings-highlight-target", handleHighlightTarget);
  }, []);

  useEffect(() => {
    if (!highlightedSettingsTarget) return undefined;
    const timer = window.setTimeout(() => setHighlightedSettingsTarget(null), 2400);
    return () => window.clearTimeout(timer);
  }, [highlightedSettingsTarget]);

  useEffect(() => {
    if (activeMenu) return undefined;
    const frame = window.requestAnimationFrame(() => {
      skipRootTransitionRef.current = false;
    });
    return () => window.cancelAnimationFrame(frame);
  }, [activeMenu]);

  useEffect(() => {
    onCanDismissChange?.(!activeMenu);
    return () => {
      onCanDismissChange?.(true);
    };
  }, [activeMenu, onCanDismissChange]);

  const closeActiveMenu = useCallback(
    (interactive = false) => {
      if (!activeMenu) return;
      navDir.current = "back";
      skipRootTransitionRef.current = interactive;
      setActiveMenu(null);
      haptic.light();
    },
    [activeMenu],
  );

  const detailSwipe = useSwipeBack(
    useCallback(() => {
      closeActiveMenu(true);
    }, [closeActiveMenu]),
    Boolean(activeMenu),
    { applyBaseParallax: false },
  );

  const showPassphraseModal = (mode: "export" | "import"): Promise<string> =>
    new Promise((resolve) => {
      const label =
        mode === "export"
          ? "Create a passphrase to encrypt this backup. You will need it to restore."
          : "Enter the passphrase for this encrypted backup.";
      setPpModal({ open: true, mode, label, resolve, value: "" });
    });
  const ppConfirm = () => {
    const r = ppModal.resolve;
    setPpModal(m => ({ ...m, open: false, resolve: null }));
    if (r) r(ppModal.value || "");
  };
  const ppCancel = () => {
    const r = ppModal.resolve;
    setPpModal(m => ({ ...m, open: false, resolve: null }));
    if (r) r("");
  };

  const handlePasscodeChange = (e: ChangeEvent<HTMLInputElement>) => {
    if (secretStorageStatus?.mode === "native-unavailable") {
      window.toast?.error?.("Secure storage is unavailable on this device. App Passcode is disabled until it is restored.");
      return;
    }
    if (requireAuth) {
      window.toast?.error?.("Turn off App Lock before changing its passcode.");
      return;
    }
    const val = e.target.value.replace(/[^0-9]/g, "").slice(0, 8);
    setAppPasscode(val);
  };

  const applyAppLockPolicy = (nextRequireAuth: boolean, nextUseFaceId: boolean, nextLockTimeout: number) =>
    updateAppLockPolicy({
      requireAuth: nextRequireAuth,
      useFaceId: nextUseFaceId,
      lockTimeout: nextLockTimeout,
    });
  const showAppLockError = (error: unknown, fallback: string) =>
    window.toast?.error?.(error instanceof Error ? error.message : fallback);

  const handleRequireAuthToggle = async (enable: boolean) => {
    if (secretStorageStatus?.mode === "native-unavailable") {
      window.toast?.error?.("App Lock requires native secure storage, which is currently unavailable.");
      return;
    }
    try {
      if (enable) {
        await persistAppPasscodeOrThrow(appPasscode);
        await applyAppLockPolicy(true, false, 300);
        window.toast?.success?.("App Lock enabled with Passcode");
      } else {
        await applyAppLockPolicy(false, false, 0);
      }
    } catch (error) {
      showAppLockError(error, "App Lock could not be updated.");
    }
  };

  const handleUseFaceIdToggle = async (enable: boolean) => {
    if (isUpdatingBiometricPreference) return;
    if (secretStorageStatus?.mode === "native-unavailable") {
      window.toast?.error?.("Biometric unlock requires native secure storage, which is currently unavailable.");
      return;
    }
    if (!enable) {
      try {
        await applyAppLockPolicy(true, false, lockTimeout);
      } catch (error) {
        showAppLockError(error, "Biometric unlock could not be updated.");
      }
      return;
    }

    if (Capacitor.getPlatform() === "web") {
      window.toast?.error?.("Face ID / Touch ID is not available on web");
      return;
    }

    setIsUpdatingBiometricPreference(true);
    beginBiometricInteraction();
    try {
      await persistAppPasscodeOrThrow(appPasscode);
      const availability = await FaceId.isAvailable();
      if (!availability?.isAvailable) {
        window.toast?.error?.("No biometrics set up on this device.");
        return;
      }

      await withBiometricPromptTimeout(
        () => FaceId.authenticate({ reason: "Verify to enable Face ID / Touch ID for app lock" }),
        {
          timeoutMs: 30000,
          timeoutMessage: "Biometric verification did not finish",
        }
      );

      haptic.success();
      await applyAppLockPolicy(true, true, lockTimeout);
      window.toast?.success?.("Biometric Unlock Enabled");
    } catch (e) {
      const failure = normalizeAppError(e, { context: "security" });
      log.warn("security", "Failed to enable biometrics", { error: failure.rawMessage, kind: failure.kind });
      haptic.error();
      window.toast?.error?.("Catalyst couldn't verify biometrics on this device.");
    } finally {
      endBiometricInteraction();
      setIsUpdatingBiometricPreference(false);
    }
  };

  const handleLockTimeoutChange = async (nextLockTimeout: number) => {
    try {
      await applyAppLockPolicy(true, useFaceId, nextLockTimeout);
    } catch (error) {
      showAppLockError(error, "Relock time could not be updated.");
    }
  };
  const [statusMsg, setStatusMsg] = useState("");

  const currentProviderCandidate = getProvider(aiProvider || "gemini") ?? AI_PROVIDERS[0];
  if (!currentProviderCandidate) {
    throw new Error("No AI providers configured");
  }
  const currentProvider: ProviderConfig = currentProviderCandidate;
  const currentModels = currentProvider.models;
  const selectedModelCandidate = currentModels.find(m => m.id === aiModel) || currentModels[0];
  if (!selectedModelCandidate) {
    throw new Error(`No models configured for provider ${currentProvider.id}`);
  }
  const selectedModel: ProviderModel = selectedModelCandidate;
  const isNonGemini = (aiProvider || "gemini") !== "gemini";
  const hasApiKey = Boolean((apiKey || "").trim());
  const gatingVisible = shouldShowGating();
  const hasPremiumModelAccess = proEnabled || !gatingVisible;
  const currencyLabel = CURRENCIES.find(currency => currency.code === (financialConfig?.currencyCode || "USD"))?.label || "USD ($)";
  const payFrequencyLabel =
    financialConfig?.payFrequency === "weekly"
      ? "Weekly"
      : financialConfig?.payFrequency === "semi-monthly"
        ? "Semi-monthly"
        : financialConfig?.payFrequency === "monthly"
          ? "Monthly"
          : "Bi-weekly";
  const incomeSummary =
    financialConfig?.incomeType === "hourly"
      ? financialConfig?.hourlyRateNet
        ? `$${financialConfig.hourlyRateNet}/hr`
        : "Hourly profile"
      : financialConfig?.incomeType === "variable"
        ? financialConfig?.averagePaycheck
          ? `Avg $${financialConfig.averagePaycheck}`
          : "Variable income"
        : financialConfig?.incomeType === "commission"
          ? (financialConfig?.commissionBasePaycheck || financialConfig?.averagePaycheck)
            ? `Floor $${Number(financialConfig.commissionBasePaycheck || 0) + Number(financialConfig.averagePaycheck || 0)}`
            : "Commission income"
        : financialConfig?.paycheckStandard
          ? `$${financialConfig.paycheckStandard}/check`
          : "Salary profile";
  const housingSummary =
    financialConfig?.housingType === "own"
      ? financialConfig?.mortgagePayment
        ? `Own · $${financialConfig.mortgagePayment}/mo`
        : "Own"
      : financialConfig?.housingType === "rent"
        ? financialConfig?.monthlyRent
          ? `Rent · $${financialConfig.monthlyRent}/mo`
          : "Rent"
        : "Not set";
  const financeSummaryItems = [
    { label: "Income", value: incomeSummary },
    { label: "Pay cadence", value: `${payFrequencyLabel}${financialConfig?.payday ? ` · ${financialConfig.payday}` : ""}` },
    { label: "Housing", value: housingSummary },
    { label: "Region", value: financialConfig?.stateCode || "Not in US" },
    { label: "Currency", value: currencyLabel },
    {
      label: "Profile",
      value: financialConfig?.preferredName
        ? `${financialConfig.preferredName}${financialConfig?.birthYear ? ` · Born ${financialConfig.birthYear}` : ""}`
        : financialConfig?.birthYear
          ? `Born ${financialConfig.birthYear}`
          : "Demographics light",
    },
  ];

  useEffect(() => {
    if ((apiKey || "").trim()) setShowApiSetup(true);
  }, [apiKey]);

  const handleExport = async () => {
    setRestoreStatus(null);
    setStatusMsg("");
    try {
      const passphrase = await showPassphraseModal("export");
      if (!passphrase) {
        setBackupStatus(null);
        return;
      }
      setBackupStatus("exporting");
      const { count, exportedAt, plaidConnectionCount } = await exportBackup(passphrase);
      setLastPortableBackupTS(Date.parse(exportedAt) || Date.now());
      setLastPortableBackupKind("encrypted-export");
      setBackupStatus("done");
      void trackFunnel("backup_configured");
      void recordFirstExportValue();
      void trackSupportEvent("export_used", { kind: "json" });
      setStatusMsg(
        `Encrypted backup saved with ${count} data keys${plaidConnectionCount > 0 ? ` and ${plaidConnectionCount} reconnect-ready bank ${plaidConnectionCount === 1 ? "profile" : "profiles"}` : ""}.`
      );
    } catch (e) {
      setBackupStatus("error");
      setStatusMsg(e instanceof Error ? e.message : "Export failed");
    }
  };

  const handleExportSheet = async () => {
    setRestoreStatus(null);
    setStatusMsg("");
    try {
      const passphrase = await showPassphraseModal("export");
      if (!passphrase) {
        setBackupStatus(null);
        return;
      }
      setBackupStatus("exporting");
      const { generateBackupSpreadsheet } = await loadSpreadsheetModule();
      await (generateBackupSpreadsheet as unknown as (passphrase: string) => Promise<void>)(passphrase);
      setLastPortableBackupTS(Date.now());
      setLastPortableBackupKind("spreadsheet-export");
      setBackupStatus("done");
      void trackFunnel("backup_configured");
      void recordFirstExportValue();
      void trackSupportEvent("export_used", { kind: "spreadsheet" });
      setStatusMsg("Exported encrypted spreadsheet backup.");
    } catch (e) {
      setBackupStatus("error");
      setStatusMsg(e instanceof Error ? e.message : "Export failed");
    }
  };

  const handleImport = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = "";
    setBackupStatus(null);
    setStatusMsg("");
    try {
      if (!isSupportedBackupFile(file)) {
        throw new Error("Unsupported backup file. Please choose a Catalyst Cash .enc or .json backup.");
      }
      const { count, exportedAt, plaidReconnectCount } = await importBackup(file, () => showPassphraseModal("import"));
      setLastBackupTS(null);
      setLastPortableBackupTS(null);
      setLastPortableBackupKind(null);
      setRestoreStatus("done");
      const dateStr = exportedAt ? new Date(exportedAt).toLocaleDateString() : "unknown date";
      setStatusMsg(
        `Restored ${count} items from backup dated ${dateStr}.${plaidReconnectCount > 0 ? ` ${plaidReconnectCount} bank ${plaidReconnectCount === 1 ? "connection now shows" : "connections now show"} Reconnect required.` : ""}`
      );
      scheduleRestoreRefresh(onRestoreComplete);
    } catch (e) {
      const message = e instanceof Error ? e.message : "Import failed";
      const cancelled = message.includes("cancelled");
      if (cancelled) {
        setRestoreStatus(null);
        return;
      }
      setRestoreStatus("error");
      void trackSupportEvent("restore_failed", { reason: message });
      setStatusMsg(message);
    }
  };

  const handleKeyChange = (val: string) => {
    const normalized = (val || "").trim();
    setApiKey(normalized);
    // Save to provider-specific slot immediately
    if (currentProvider.keyStorageKey) {
      if (normalized) {
        void setSecureItem(currentProvider.keyStorageKey, normalized).then(saved => {
          if (!saved) {
            setApiKey("");
            window.toast?.error?.("Secure storage is unavailable. API keys cannot be saved on this device right now.");
          }
        });
      }
      else void deleteSecureItem(currentProvider.keyStorageKey);
    }
  };

  const rootSettingsContent = (
    <RootSettingsSection
      enablePlaid
      proEnabled={proEnabled}
      shouldShowGating={gatingVisible}
      activeMenu={null}
      onSelectMenu={(menu) => {
        skipRootTransitionRef.current = false;
        setActiveMenu(menu);
        setGoalUpdateSource("settings_direct");
        navDir.current = "forward";
        haptic.light();
      }}
      onGuide={() => {
        if (typeof onShowGuide === "function") onShowGuide();
      }}
      onManageSubscription={async () => {
        haptic.medium();
        const { presentCustomerCenter } = await loadRevenueCat();
        await presentCustomerCenter();
      }}
      onUpgrade={() => setShowPaywall(true)}
      financialConfig={financialConfig}
      cards={cards}
      renewals={renewals}
      navTo={(tabTarget) => {
        navTo(tabTarget);
        haptic.light();
      }}
      setupDismissed={setupDismissed}
      setSetupDismissed={setSetupDismissed}
      rawTierId={rawTierId}
    />
  );

  const currentHeaderTitle =
    activeMenu === "ai"
      ? "AI & Engine"
      : activeMenu === "backup"
        ? "Backup & Data"
        : activeMenu === "trust"
          ? "Trust Center"
        : activeMenu === "finance"
          ? "Financial Profile"
          : activeMenu === "plaid"
            ? "Bank Connections"
            : activeMenu === "security"
              ? "Security"
              : activeMenu === "profile"
                ? "Appearance"
                : activeMenu === "dev"
                  ? "QA Tools"
                  : "Settings";

  const renderHeader = (menu: SettingsMenu | null) => (
    <div
      style={{
        position: "sticky",
        top: 0,
        zIndex: 10,
        paddingTop: "calc(env(safe-area-inset-top, 0px) + 6px)",
        paddingLeft: 16,
        paddingRight: 16,
        paddingBottom: 10,
        // Both the root Settings pane and nested detail pane can edge-swipe.
        // Avoid WebKit backdrop-filter compositing under their transformed,
        // paint-contained ancestors; navGlass remains visually opaque at rest.
        background: T.bg.navGlass,
        borderBottom: `1px solid ${T.border.subtle}`,
        flexShrink: 0,
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
      }}
    >
      <div style={{ width: 44, minWidth: 44, display: "flex", justifyContent: "flex-start" }}>
        {(onBack || menu) && (
          <button type="button"
            onClick={() => {
              if (menu) {
                closeActiveMenu(false);
              } else if (onBack) {
                onBack();
              }
            }}
            aria-label={menu ? "Back to Settings" : "Close Settings"}
            className="hover-btn"
            style={{
              width: 44,
              height: 44,
              borderRadius: 999,
              border: "none",
              background: "transparent",
              color: T.accent.primary,
              cursor: "pointer",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              transition: "color 0.18s ease, opacity 0.18s ease, background-color 0.18s ease, transform 0.18s ease",
            }}
          >
            <ArrowLeft size={16} />
          </button>
        )}
      </div>
      <div
        style={{
          textAlign: "center",
          flex: 1,
          minWidth: 0,
          overflow: "hidden",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          padding: "0 12px",
        }}
      >
        <h1
          style={{
            fontSize: 20,
            fontWeight: 800,
            color: T.text.primary,
            margin: 0,
            whiteSpace: "nowrap",
            overflow: "hidden",
            textOverflow: "ellipsis",
          }}
        >
          {menu
            ? currentHeaderTitle
            : "Settings"}
        </h1>
        {!menu && (
          <p style={{ fontSize: 10, color: T.text.dim, marginTop: 3, fontFamily: T.font.mono, margin: 0, lineHeight: 1.1 }}>
            VERSION {APP_VERSION} ({APP_BUILD})
          </p>
        )}
      </div>
      <div style={{ width: 44, minWidth: 44 }}></div>
    </div>
  );

  const sectionFallback = (
    <section style={{ padding: "18px 2px", borderTop: `1px solid ${T.border.subtle}`, borderBottom: `1px solid ${T.border.subtle}`, background: "transparent" }}>
      <div style={{ padding: 20, textAlign: "center", color: T.text.muted }}>Loading…</div>
    </section>
  );

  const logoAttribution = (
    <div style={{ padding: "10px 12px 4px", textAlign: "center", fontSize: 10.5, color: T.text.muted, lineHeight: 1.4 }}>
      Brand logos provided by{" "}
      <a href="https://logo.dev" target="_blank" rel="noopener" style={{ color: T.text.secondary, fontWeight: 800 }}>
        Logo.dev
      </a>
    </div>
  );

  const detailSettingsContent = (
    <div style={{ display: activeSegment === "app" ? "block" : "none" }}>
      {activeMenu === "finance" && (
        <Suspense fallback={sectionFallback}>
          <LazyFinanceProfileSection
            activeMenu={activeMenu}
            financialConfig={financialConfig}
            financeSummaryItems={financeSummaryItems}
            proEnabled={proEnabled}
            setFinancialConfig={setFinancialConfig}
            setShowPaywall={setShowPaywall}
            highlightedTarget={highlightedSettingsTarget}
            goalUpdateSource={goalUpdateSource}
          />
        </Suspense>
      )}

      {activeMenu === "profile" && (
        <Suspense fallback={sectionFallback}>
          <LazyAppearanceSection activeMenu={activeMenu} themeMode={themeMode} setThemeMode={setThemeMode} />
        </Suspense>
      )}

      {activeMenu === "ai" && (
        <Suspense fallback={sectionFallback}>
          <LazyAISection
             activeMenu={activeMenu}
             aiConsent={aiConsent}
             setAiConsent={setAiConsent}
             aiModel={aiModel}
             setAiModel={setAiModel}
             setAiProvider={setAiProvider}
             currentProvider={currentProvider}
             selectedModel={selectedModel}
             showUpgradeCta={gatingVisible && !hasPremiumModelAccess}
             showModelSelector={hasPremiumModelAccess}
             setShowPaywall={setShowPaywall}
             apiKey={apiKey}
             setApiKey={setApiKey}
             handleKeyChange={handleKeyChange}
             isNonGemini={isNonGemini}
             hasApiKey={hasApiKey}
             showApiSetup={showApiSetup}
             setShowApiSetup={setShowApiSetup}
             personalRules={personalRules}
             setPersonalRules={setPersonalRules}
          />
        </Suspense>
      )}

      {activeMenu === "backup" && (
        <Suspense fallback={sectionFallback}>
          <LazyBackupSection
            activeMenu={activeMenu}
            backupStatus={backupStatus}
            setBackupStatus={setBackupStatus}
            restoreStatus={restoreStatus}
            setRestoreStatus={setRestoreStatus}
            statusMsg={statusMsg}
            setStatusMsg={setStatusMsg}
            handleExport={handleExport}
            handleExportSheet={handleExportSheet}
            handleImport={handleImport}
            householdId={householdId}
            secretStorageStatus={secretStorageStatus}
            setHouseholdId={setHouseholdId}
            householdPasscode={householdPasscode}
            setHouseholdPasscode={setHouseholdPasscode}
            showHouseholdModal={showHouseholdModal}
            setShowHouseholdModal={setShowHouseholdModal}
            hsInputId={hsInputId}
            setHsInputId={setHsInputId}
            hsInputPasscode={hsInputPasscode}
            setHsInputPasscode={setHsInputPasscode}
            appleLinkedId={appleLinkedId}
            appPasscode={appPasscode}
            handleAppleSignIn={handleAppleSignIn}
            unlinkApple={unlinkApple}
            autoBackupInterval={autoBackupInterval}
            setAutoBackupInterval={setAutoBackupInterval}
            lastBackupTS={lastBackupTS}
            lastPortableBackupTS={lastPortableBackupTS}
            lastPortableBackupKind={lastPortableBackupKind}
            restoreReadiness={restoreReadiness}
            isCheckingRestoreReadiness={isCheckingRestoreReadiness}
            runICloudRestoreCheck={runICloudRestoreCheck}
            recoveryVaultId={recoveryVaultId}
            linkedRecoveryVaultId={linkedRecoveryVaultId}
            continuityRecoveryVaultId={continuityRecoveryVaultId}
            recoveryVaultContinuityEnabled={recoveryVaultContinuityEnabled}
            recoveryVaultContinuityHasStoredPassphrase={recoveryVaultContinuityHasStoredPassphrase}
            trustedContinuityRecoveryVaultId={trustedContinuityRecoveryVaultId}
            recoveryVaultTrustedContinuityEnabled={recoveryVaultTrustedContinuityEnabled}
            recoveryVaultLastSyncTs={recoveryVaultLastSyncTs}
            recoveryVaultLastError={recoveryVaultLastError}
            recoveryVaultRevealKey={recoveryVaultRevealKey}
            setRecoveryVaultRevealKey={setRecoveryVaultRevealKey}
            isRecoveryVaultSyncing={isRecoveryVaultSyncing}
            handleCreateRecoveryVault={handleCreateRecoveryVault}
            handleSyncRecoveryVault={handleSyncRecoveryVault}
            handleRotateRecoveryVault={handleRotateRecoveryVault}
            handleDeleteRecoveryVault={handleDeleteRecoveryVault}
            handleRevealRecoveryVaultKey={handleRevealRecoveryVaultKey}
            handleCopyRecoveryVaultKit={handleCopyRecoveryVaultKit}
            handleEnableRecoveryVaultContinuity={handleEnableRecoveryVaultContinuity}
            handleDisableRecoveryVaultContinuity={handleDisableRecoveryVaultContinuity}
            handleEnableTrustedRecoveryVaultContinuity={handleEnableTrustedRecoveryVaultContinuity}
            handleDisableTrustedRecoveryVaultContinuity={handleDisableTrustedRecoveryVaultContinuity}
            isForceSyncing={isForceSyncing}
            forceICloudSync={forceICloudSync}
            onClear={onClear}
            onClearDemoData={onClearDemoData}
            onFactoryReset={onFactoryReset}
            confirmClear={confirmClear}
            setConfirmClear={setConfirmClear}
            confirmFactoryReset={confirmFactoryReset}
            setConfirmFactoryReset={setConfirmFactoryReset}
          />
        </Suspense>
      )}

      {activeMenu === "trust" && (
        <Suspense fallback={sectionFallback}>
          <LazyTrustCenterSection
            activeMenu={activeMenu}
            secretStorageStatus={secretStorageStatus}
            appleLinkedId={appleLinkedId}
            householdId={householdId}
            recoveryVaultId={recoveryVaultId}
            linkedRecoveryVaultId={linkedRecoveryVaultId}
            continuityRecoveryVaultId={continuityRecoveryVaultId}
            recoveryVaultContinuityEnabled={recoveryVaultContinuityEnabled}
            recoveryVaultContinuityHasStoredPassphrase={recoveryVaultContinuityHasStoredPassphrase}
            trustedContinuityRecoveryVaultId={trustedContinuityRecoveryVaultId}
            recoveryVaultTrustedContinuityEnabled={recoveryVaultTrustedContinuityEnabled}
            recoveryVaultLastSyncTs={recoveryVaultLastSyncTs}
            lastPortableBackupTS={lastPortableBackupTS}
            lastPortableBackupKind={lastPortableBackupKind}
          />
        </Suspense>
      )}

      <DeveloperToolsSection
        visible={activeMenu === "dev"}
        onLoadFullProfileQaSeed={handleLoadFullProfileQaSeed}
        onOpenQaAudit={handleOpenQaAudit}
      />

      {activeMenu === "security" && (
        <Suspense fallback={sectionFallback}>
          <LazySecuritySection
             activeMenu={activeMenu}
             appPasscode={appPasscode}
             handlePasscodeChange={handlePasscodeChange}
             requireAuth={requireAuth}
            handleRequireAuthToggle={handleRequireAuthToggle}
            useFaceId={useFaceId}
            handleUseFaceIdToggle={handleUseFaceIdToggle}
            biometricToggleBusy={isUpdatingBiometricPreference}
            secretStorageStatus={secretStorageStatus}
            lockTimeout={lockTimeout}
            handleLockTimeoutChange={handleLockTimeoutChange}
             confirmDataDeletion={confirmDataDeletion}
             setConfirmDataDeletion={setConfirmDataDeletion}
             deletionInProgress={deletionInProgress}
             setDeletionInProgress={setDeletionInProgress}
             onConfirmDataDeletion={onFactoryReset}
          />
        </Suspense>
      )}

      {activeMenu === "plaid" && (
        <Suspense
          fallback={
            <section style={{ padding: "18px 2px", borderTop: `1px solid ${T.border.subtle}`, borderBottom: `1px solid ${T.border.subtle}`, background: "transparent" }}>
              <div style={{ padding: 20, textAlign: "center", color: T.text.muted }}>Loading…</div>
            </section>
          }
        >
          <LazyPlaidSection
            cards={cards}
            setCards={setCards}
            bankAccounts={bankAccounts}
            setBankAccounts={setBankAccounts}
            financialConfig={financialConfig}
            setFinancialConfig={setFinancialConfig}
            cardCatalog={cardCatalog}
          />
        </Suspense>
      )}
    </div>
  );

  const renderRootBody = ({ attachRef, animated }: { attachRef: boolean; animated: boolean }) => (
    <div
      className="safe-scroll-body safe-bottom page-body"
      ref={attachRef ? activeBodyRef : undefined}
      style={{
        flex: 1,
        WebkitOverflowScrolling: "touch",
        paddingTop: 8,
        overflowY: "auto",
        overscrollBehavior: "contain",
        display: "flex",
        flexDirection: "column",
      }}
    >
      <div
        style={{
          width: "100%",
          maxWidth: 760,
          margin: "0 auto",
          display: "flex",
          flexDirection: "column",
          flex: 1,
          padding: "0 0 12px",
        }}
        >
          <div
            key="root"
            style={{
            animation: !animated || skipRootTransitionRef.current
              ? undefined
              : navDir.current === "back"
                ? "settingsSlideOut .32s cubic-bezier(.16,1,.3,1) both"
                : "settingsSlideIn .32s cubic-bezier(.16,1,.3,1) both",
            display: "flex",
            flexDirection: "column",
            flex: 1,
          }}
        >
          {rootSettingsContent}
        </div>
        {logoAttribution}
      </div>
    </div>
  );

  const detailBody = (
    <div
      className="safe-scroll-body safe-bottom page-body"
      ref={(node) => {
        activeBodyRef.current = node;
      }}
      style={{
        flex: 1,
        WebkitOverflowScrolling: "touch",
        paddingTop: 8,
        overflowY: "auto",
        overscrollBehavior: "contain",
        display: "flex",
        flexDirection: "column",
      }}
    >
      <div
        style={{
          width: "100%",
          maxWidth: 760,
          margin: "0 auto",
          display: "flex",
          flexDirection: "column",
          flex: 1,
          padding: "0 0 12px",
        }}
      >
        <div style={{ display: "flex", flexDirection: "column", flex: 1 }}>
          {detailSettingsContent}
        </div>
        {logoAttribution}
      </div>
    </div>
  );

  const rootScreen = (
    <>
      {renderHeader(null)}
      {renderRootBody({ attachRef: true, animated: true })}
    </>
  );

  const detailScreen = (
    <div style={{ position: "relative", flex: 1, minHeight: 0, overflow: "hidden" }}>
      <InteractiveStackPane
        swipe={detailSwipe}
        underlay={(
          <div
            style={{
              position: "absolute",
              inset: 0,
              display: "flex",
              flexDirection: "column",
              background: T.bg.base,
            }}
          >
            {renderHeader(null)}
            {renderRootBody({ attachRef: false, animated: false })}
          </div>
        )}
        containerStyle={{ position: "absolute", inset: 0 }}
      >
        {renderHeader(activeMenu)}
        {detailBody}
      </InteractiveStackPane>
    </div>
  );

  return (
    <div
      className="swipe-back-pane"
      style={{
        position: "relative",
        background: T.bg.base,
        zIndex: 20,
        display: "flex",
        flexDirection: "column",
        flex: 1,
        minHeight: 0,
        width: "100%",
        boxSizing: "border-box",
      }}
    >
      <HouseholdSyncModal
        open={showHouseholdModal}
        hsInputId={hsInputId}
        hsInputPasscode={hsInputPasscode}
        setHsInputId={setHsInputId}
        setHsInputPasscode={setHsInputPasscode}
        onClose={() => setShowHouseholdModal(false)}
        onSave={async () => {
          if (!secretStorageStatus.canPersistSecrets) {
            setShowHouseholdModal(false);
            window.toast?.error?.("Household Sync requires secure device storage in the native iPhone app.");
            return;
          }
          const nid = hsInputId.trim();
          const np = hsInputPasscode.trim();
          if (nid && np) await setHouseholdCredentials(nid, np);
          else await clearHouseholdCredentials();
          setHouseholdId(nid);
          setHouseholdPasscode(np);
          setShowHouseholdModal(false);
          window.toast?.success?.(nid ? "Household linked. Initializing sync..." : "Household disconnected.");
          scheduleHouseholdSyncRefresh(nid, onHouseholdSyncConfigured);
        }}
      />
      <PassphraseModal
        open={ppModal.open}
        mode={ppModal.mode}
        label={ppModal.label}
        value={ppModal.value}
        setValue={(value) => setPpModal((current) => ({ ...current, value }))}
        onCancel={ppCancel}
        onConfirm={ppConfirm}
      />
      {activeMenu ? detailScreen : rootScreen}
      {showPaywall && (
        <Suspense fallback={null}>
          <LazyProPaywall onClose={() => setShowPaywall(false)} source="settings" />
        </Suspense>
      )}
    </div>
  );
}
