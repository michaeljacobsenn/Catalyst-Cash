import { App as CapApp } from "@capacitor/app";
import { Capacitor } from "@capacitor/core";
import { useCallback, useEffect, useRef, useState } from "react";
import type { AuditRecord, Card as CardType, Renewal } from "../../types/index.js";
import type { NavViewState } from "../contexts/NavigationContext.js";
import { AUTO_BACKUP_IMPORTANT_CHANGE_EVENT } from "../autoBackupSignals.js";
import { normalizeAppError } from "../appErrors.js";
import { isBiometricInteractionActive } from "../biometricSession.js";
import { haptic } from "../haptics.js";
import { getReferralCodeFromUrl } from "../deepLinks/referralLink.js";
import { log } from "../logger.js";
import { registerNotificationDeepLinks, triggerStoreArrivalNotification } from "../notifications.js";
import { isPlaidOAuthRedirectUri } from "../plaid/oauthRedirect.js";
import { getGatingMode, isPro, SUBSCRIPTION_STATE_CHANGED_EVENT, syncRemoteGatingMode } from "../subscription.js";
import type { ToastApi } from "../Toast.js";
type AppTab = "dashboard" | "cashflow" | "audit" | "portfolio" | "chat" | "settings" | "history" | "results" | "input";
const RENEWAL_LEDGER_LINKS_UPDATED_EVENT = "catalyst-renewal-ledger-links-updated";

interface NotificationRouteDetail {
  route?: unknown;
  ruleId?: unknown;
  destination?: unknown;
}

interface NotificationNavigation {
  tab: AppTab;
  viewState?: NavViewState;
}

const NOTIFICATION_RULE_DESTINATIONS: Record<string, NotificationNavigation> = {
  renewalPriceRise: { tab: "cashflow", viewState: { cashflowView: "renewals", setupHighlight: "cashflow-renewal-savings" } },
  promoEnding: { tab: "cashflow", viewState: { cashflowView: "renewals", setupHighlight: "cashflow-renewal-savings" } },
  rewardCapNearing: { tab: "portfolio", viewState: { portfolioView: "rewards" } },
  signupBonusDeadline: { tab: "portfolio", viewState: { portfolioView: "rewards" } },
  cardIncentiveDeadline: { tab: "portfolio", viewState: { portfolioView: "rewards" } },
  benefitCreditExpiry: { tab: "portfolio", viewState: { portfolioView: "rewards" } },
  trackedOfferExpiry: { tab: "portfolio", viewState: { portfolioView: "rewards" } },
  loyaltyExpiry: { tab: "portfolio", viewState: { portfolioView: "rewards" } },
  missedRewardsWeekly: { tab: "portfolio", viewState: { portfolioView: "ledger", ledgerFilter: "reward-misses" } },
  trialValueSummary: { tab: "dashboard", viewState: { dashboardHighlight: "value-proof" } },
};

const NOTIFICATION_DESTINATIONS: Record<string, NotificationNavigation> = {
  audit: { tab: "audit" },
  "best-card": { tab: "portfolio", viewState: { portfolioView: "bestCard" } },
  bills: { tab: "cashflow", viewState: { cashflowView: "renewals", setupHighlight: "cashflow-renewals" } },
  budget: { tab: "cashflow", viewState: { cashflowView: "budget", setupHighlight: "cashflow-budget" } },
  dashboard: { tab: "dashboard" },
  "plaid-settings": { tab: "settings", viewState: { settingsMenu: "plaid", settingsHighlight: "bank-connections" } },
  "portfolio-vault": { tab: "portfolio", viewState: { portfolioView: "vault", setupHighlight: "portfolio-vault" } },
  "value-proof": { tab: "dashboard", viewState: { dashboardHighlight: "value-proof" } },
};

const NOTIFICATION_ROUTE_TABS: Record<string, AppTab> = {
  audit: "audit",
  dashboard: "dashboard",
  budget: "cashflow",
  cashflow: "cashflow",
  portfolio: "portfolio",
  chat: "chat",
  settings: "settings",
  history: "history",
};

export function resolveNotificationNavigation(detail: NotificationRouteDetail): NotificationNavigation {
  const ruleId = typeof detail?.ruleId === "string" ? detail.ruleId : "";
  if (ruleId && NOTIFICATION_RULE_DESTINATIONS[ruleId]) return NOTIFICATION_RULE_DESTINATIONS[ruleId];

  const destination = typeof detail?.destination === "string" ? detail.destination : "";
  if (destination && NOTIFICATION_DESTINATIONS[destination]) return NOTIFICATION_DESTINATIONS[destination];

  const route = typeof detail?.route === "string" ? detail.route : "";
  return { tab: NOTIFICATION_ROUTE_TABS[route] ?? "dashboard" };
}

interface SimulatedNotification {
  title: string;
  body: string;
  store: string;
}

const STARTUP_IDLE_DELAY_MS = 1400;
const QUICK_FOREGROUND_REFRESH_SKIP_MS = 5 * 60 * 1000;
const FOREGROUND_REFRESH_DELAY_MS = 2500;
const AUTO_BACKUP_STARTUP_DELAY_MS = 60000;
const IMPORTANT_AUTO_BACKUP_DEBOUNCE_MS = 10000;
const IMPORTANT_AUTO_BACKUP_MIN_INTERVAL_MS = 2 * 60 * 1000;

type IdleDeadline = { didTimeout: boolean; timeRemaining: () => number };
type StartupIdleTarget = typeof globalThis & {
  requestIdleCallback?: (callback: (deadline: IdleDeadline) => void, options?: { timeout?: number }) => number;
  cancelIdleCallback?: (handle: number) => void;
  requestAnimationFrame?: (callback: FrameRequestCallback) => number;
  cancelAnimationFrame?: (handle: number) => void;
};

export function scheduleAfterStartupIdle(task: () => void, delayMs = STARTUP_IDLE_DELAY_MS) {
  const target = globalThis as StartupIdleTarget;
  let timeoutHandle: ReturnType<typeof setTimeout> | null = null;
  let idleHandle: number | null = null;
  let frameHandle: number | null = null;
  let cancelled = false;

  const run = () => {
    if (cancelled) return;
    timeoutHandle = setTimeout(() => {
      if (!cancelled) task();
    }, Math.max(0, delayMs));
  };

  if (typeof target.requestIdleCallback === "function") {
    idleHandle = target.requestIdleCallback(run, { timeout: Math.max(500, delayMs) });
  } else if (typeof target.requestAnimationFrame === "function") {
    frameHandle = target.requestAnimationFrame(run);
  } else {
    run();
  }

  return () => {
    cancelled = true;
    if (timeoutHandle) clearTimeout(timeoutHandle);
    if (idleHandle != null && typeof target.cancelIdleCallback === "function") target.cancelIdleCallback(idleHandle);
    if (frameHandle != null && typeof target.cancelAnimationFrame === "function") target.cancelAnimationFrame(frameHandle);
  };
}

function getHouseholdSyncDelayMs() {
  const override =
    (typeof globalThis !== "undefined" && globalThis.__E2E_HOUSEHOLD_SYNC_DELAY__) ||
    (typeof window !== "undefined" && window.__E2E_HOUSEHOLD_SYNC_DELAY__);
  if (typeof override === "number" && Number.isFinite(override) && override >= 0) {
    return override;
  }
  return 16000;
}

export function useBootServices(setProEnabled: (value: boolean) => void) {
  useEffect(() => {
    // One coordinator rather than a single startup fetch: it also refreshes on
    // resume and reconnect, on a long-session interval, and shortly before the
    // soonest grant expires, with one request at a time and a floor on how
    // often one may start.
    let coordinator: { start: () => void; stop: () => void } | null = null;
    const cancelIdle = scheduleAfterStartupIdle(() => {
      void Promise.all([import("../ota.js"), import("../ota/refreshCoordinator.js")])
        .then(async ([{ syncOTAData }, { createOtaRefreshCoordinator }]) => {
          const { getSoonestDecisionRuntimeExpiry } = await import("../../../shared/recordCurrentnessRuntime.js");
          coordinator = createOtaRefreshCoordinator({
            sync: async () => {
              await syncOTAData();
              return true;
            },
            soonestExpiryAt: getSoonestDecisionRuntimeExpiry,
          });
          coordinator.start();
        })
        .catch(() => {});
    }, 1200);
    return () => {
      cancelIdle?.();
      coordinator?.stop();
    };
  }, []);

  useEffect(() => {
    let cancelled = false;

    const syncLocalProState = () => {
      const mode = getGatingMode();
      if (mode === "off" || mode === "soft") {
        setProEnabled(true);
        return;
      }

      void isPro()
        .then(value => {
          if (!cancelled) setProEnabled(value);
        })
        .catch(() => {
          if (!cancelled) setProEnabled(false);
        });
    };

    const boot = async () => {
      syncLocalProState();
      await syncRemoteGatingMode().catch(() => {});
      if (!cancelled) syncLocalProState();

      const { initRevenueCat } = await import("../revenuecat.js");
      await initRevenueCat();
      if (!cancelled) syncLocalProState();

      scheduleAfterStartupIdle(() => {
        if (cancelled) return;
        void import("../identitySession.js")
          .then(({ getIdentitySession }) => getIdentitySession())
          .then(async () => {
            const referral = await import("../referral.js");
            await referral.getReferralCode();
            await referral.syncReferralStats();
          })
          .catch(() => {});
      }, 500);
    };

    const cancelBoot = scheduleAfterStartupIdle(() => void boot());
    return () => {
      cancelled = true;
      cancelBoot();
    };
  }, [setProEnabled]);

  useEffect(() => {
    const syncProFromEvent = (event?: Event) => {
      const mode = getGatingMode();
      if (mode === "off" || mode === "soft") {
        setProEnabled(true);
        return;
      }

      const detail = (event as CustomEvent<{ proEnabled?: boolean }> | undefined)?.detail;
      if (typeof detail?.proEnabled === "boolean") {
        setProEnabled(detail.proEnabled);
        return;
      }

      void isPro()
        .then(value => setProEnabled(value))
        .catch(() => setProEnabled(false));
    };

    window.addEventListener(SUBSCRIPTION_STATE_CHANGED_EVENT, syncProFromEvent as EventListener);
    return () => window.removeEventListener(SUBSCRIPTION_STATE_CHANGED_EVENT, syncProFromEvent as EventListener);
  }, [setProEnabled]);
}

export function useSimulatedGeofenceNotification(
  cards: CardType[],
  valuations: Record<string, unknown> | undefined
) {
  const [simulatedNotification, setSimulatedNotification] = useState<SimulatedNotification | null>(null);
  const dismissTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const handleSimulate = (event: Event) => {
      const detail = (event as CustomEvent<{ store?: string }>).detail;
      const store = detail?.store || "Store";
      void (async () => {
        const { buildCardIncentiveGeofenceRecommendation } =
          await import("../cardIncentiveGeofenceRecommendation.js");
        const recommendation = await buildCardIncentiveGeofenceRecommendation({
          store,
          cards,
          valuations,
        });

        // QA simulation bypasses cooldown with forceReset so previews always fire
        const shownNatively = await triggerStoreArrivalNotification(store, recommendation, { forceReset: true });
        if (shownNatively) {
          if (dismissTimerRef.current) clearTimeout(dismissTimerRef.current);
          setSimulatedNotification(null);
          return;
        }

        setSimulatedNotification({
          title: "Nearby Card Match",
          body: recommendation,
          store,
        });
        if (dismissTimerRef.current) clearTimeout(dismissTimerRef.current);
        dismissTimerRef.current = setTimeout(() => setSimulatedNotification(null), 6000);
      })();
    };

    window.addEventListener("simulate-geo-fence", handleSimulate);
    return () => {
      window.removeEventListener("simulate-geo-fence", handleSimulate);
      if (dismissTimerRef.current) clearTimeout(dismissTimerRef.current);
    };
  }, [cards, valuations]);

  return {
    simulatedNotification,
    dismissSimulatedNotification: () => setSimulatedNotification(null),
  };
}

interface AutoBackupParams {
  ready: boolean;
  autoBackupInterval: "off" | "daily" | "weekly" | "monthly";
  demoActive?: boolean;
  history: AuditRecord[];
  renewals: Renewal[];
  cards: CardType[];
  bankAccounts?: Array<Record<string, unknown>>;
  financialConfig: Record<string, unknown> | null | undefined;
  personalRules: string;
  appPasscode: string | null | undefined;
}

function buildAutoBackupFingerprint({
  history,
  renewals,
  cards,
  bankAccounts,
  financialConfig,
  relationshipRevision,
}: Pick<AutoBackupParams, "history" | "renewals" | "cards" | "bankAccounts" | "financialConfig"> & {
  relationshipRevision: string;
}) {
  const latestAudit = Array.isArray(history) && history.length > 0 ? history[0] : null;
  const compactRenewals = (Array.isArray(renewals) ? renewals : []).map(item => [
    item?.id,
    item?.name,
    item?.amount,
    item?.nextDue,
    item?.chargedToId,
    item?.isCancelled,
  ]);
  const compactCards = (Array.isArray(cards) ? cards : []).map(card => {
    const row = card as unknown as Record<string, unknown>;
    return [row.id, row.name, row.institution, row.balance, row.limit, row._plaidConnectionId];
  });
  const compactBanks = (Array.isArray(bankAccounts) ? bankAccounts : []).map(account => [
    account?.id,
    account?.name,
    account?.bank,
    account?.balance,
    account?._plaidConnectionId,
  ]);

  return JSON.stringify({
    latestAudit: latestAudit ? (() => {
      const row = latestAudit as unknown as Record<string, unknown>;
      return [row.ts, row.date, row.score];
    })() : null,
    renewals: compactRenewals,
    cards: compactCards,
    bankAccounts: compactBanks,
    financialConfig,
    relationshipRevision,
  });
}

export function useAutoICloudBackup({
  ready,
  autoBackupInterval,
  demoActive = false,
  history,
  renewals,
  cards,
  bankAccounts = [],
  financialConfig,
  personalRules,
  appPasscode,
}: AutoBackupParams) {
  const iCloudSyncTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const importantBackupTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastImportantBackupAt = useRef(0);
  const lastFingerprintRef = useRef<string | null>(null);
  const [relationshipRevision, setRelationshipRevision] = useState("");
  const latestBackupInputRef = useRef({
    autoBackupInterval,
    demoActive,
    personalRules,
    appPasscode,
  });

  useEffect(() => {
    latestBackupInputRef.current = {
      autoBackupInterval,
      demoActive,
      personalRules,
      appPasscode,
    };
  }, [autoBackupInterval, demoActive, history, renewals, cards, bankAccounts, financialConfig, personalRules, appPasscode]);

  useEffect(() => {
    const refreshRevision = (event: Event) => {
      const updatedAt = (event as CustomEvent<{ updatedAt?: unknown }>).detail?.updatedAt;
      setRelationshipRevision(String(updatedAt || Date.now()));
    };
    if (typeof window === "undefined") return undefined;
    window.addEventListener(RENEWAL_LEDGER_LINKS_UPDATED_EVENT, refreshRevision);
    return () => {
      window.removeEventListener(RENEWAL_LEDGER_LINKS_UPDATED_EVENT, refreshRevision);
    };
  }, []);

  const runImportantBackup = useCallback(async (reason: string) => {
    const latest = latestBackupInputRef.current;
    if (!ready || latest.demoActive || latest.autoBackupInterval === "off" || !latest.appPasscode) return;
    const now = Date.now();
    if (now - lastImportantBackupAt.current < IMPORTANT_AUTO_BACKUP_MIN_INTERVAL_MS) return;
    lastImportantBackupAt.current = now;
    try {
      const { performAutoICloudBackup } = await import("../autoICloudBackup.js");
      await performAutoICloudBackup({
        passphrase: latest.appPasscode || null,
        personalRules: latest.personalRules,
        interval: latest.autoBackupInterval,
        force: true,
      });
      log.info("icloud", "Important auto-backup completed", { reason });
    } catch (error) {
      const failure = normalizeAppError(error, { context: "restore" });
      log.warn("icloud", "Important auto-backup failed", { error: failure.rawMessage, kind: failure.kind, reason });
    }
  }, [ready]);

  const queueImportantBackup = useCallback((reason: string) => {
    if (importantBackupTimer.current) clearTimeout(importantBackupTimer.current);
    importantBackupTimer.current = setTimeout(() => {
      void runImportantBackup(reason);
    }, IMPORTANT_AUTO_BACKUP_DEBOUNCE_MS);
  }, [runImportantBackup]);

  useEffect(() => {
    if (!ready) return;
    const fingerprint = buildAutoBackupFingerprint({ history, renewals, cards, bankAccounts, financialConfig, relationshipRevision });
    if (lastFingerprintRef.current == null) {
      lastFingerprintRef.current = fingerprint;
      return;
    }
    if (lastFingerprintRef.current === fingerprint) return;
    lastFingerprintRef.current = fingerprint;
    if (demoActive) return;
    queueImportantBackup("local-data-changed");
  }, [ready, demoActive, history, renewals, cards, bankAccounts, financialConfig, relationshipRevision, queueImportantBackup]);

  useEffect(() => {
    if (!ready || demoActive || typeof window === "undefined") return;
    const handler = (event: Event) => {
      const reason = event instanceof CustomEvent ? String(event.detail?.reason || "important-change") : "important-change";
      queueImportantBackup(reason);
    };
    window.addEventListener(AUTO_BACKUP_IMPORTANT_CHANGE_EVENT, handler);
    return () => {
      window.removeEventListener(AUTO_BACKUP_IMPORTANT_CHANGE_EVENT, handler);
      if (importantBackupTimer.current) clearTimeout(importantBackupTimer.current);
    };
  }, [ready, demoActive, queueImportantBackup]);

  useEffect(() => {
    if (!ready) return;
    if (demoActive) return;
    if (autoBackupInterval === "off") return;

    if (iCloudSyncTimer.current) clearTimeout(iCloudSyncTimer.current);

    iCloudSyncTimer.current = setTimeout(async () => {
      try {
        const latest = latestBackupInputRef.current;
        if (latest.demoActive || latest.autoBackupInterval === "off") return;
        const { performAutoICloudBackup } = await import("../autoICloudBackup.js");
        await performAutoICloudBackup({
          passphrase: latest.appPasscode || null,
          personalRules: latest.personalRules,
          interval: latest.autoBackupInterval,
        });
      } catch (error) {
        const failure = normalizeAppError(error, { context: "restore" });
        log.warn("icloud", "Auto-backup failed", { error: failure.rawMessage, kind: failure.kind });
      }
    }, AUTO_BACKUP_STARTUP_DELAY_MS);

    return () => {
      if (iCloudSyncTimer.current) clearTimeout(iCloudSyncTimer.current);
    };
  }, [ready, demoActive, autoBackupInterval]);
}

interface RecoveryVaultSyncParams {
  ready: boolean;
  online: boolean;
  demoActive?: boolean;
  history: AuditRecord[];
  renewals: Renewal[];
  cards: CardType[];
  financialConfig: Record<string, unknown> | null | undefined;
  personalRules: string;
}

export function useRecoveryVaultSync({
  ready,
  online,
  demoActive = false,
  history,
  renewals,
  cards,
  financialConfig,
  personalRules,
}: RecoveryVaultSyncParams) {
  const recoveryVaultSyncTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!ready || !online) return;
    if (demoActive) return;

    if (recoveryVaultSyncTimer.current) clearTimeout(recoveryVaultSyncTimer.current);
    recoveryVaultSyncTimer.current = setTimeout(async () => {
      try {
        const { getRecoveryVaultState, syncConfiguredRecoveryVault } = await import("../recoveryVault.js");
        const state = await getRecoveryVaultState();
        if (!state.recoveryId) return;
        await syncConfiguredRecoveryVault(personalRules);
      } catch (error) {
        const failure = normalizeAppError(error, { context: "sync" });
        log.warn("recovery-vault", "Recovery Vault auto-sync failed", {
          error: failure.rawMessage,
          kind: failure.kind,
        });
      }
    }, 18000);

    return () => {
      if (recoveryVaultSyncTimer.current) clearTimeout(recoveryVaultSyncTimer.current);
    };
  }, [ready, online, demoActive, history, renewals, cards, financialConfig, personalRules]);
}

interface HouseholdSyncParams {
  ready: boolean;
  online: boolean;
  demoActive?: boolean;
  history: AuditRecord[];
  renewals: Renewal[];
  cards: CardType[];
  financialConfig: Record<string, unknown> | null | undefined;
  personalRules: string;
  refreshAppState: (nextTab?: AppTab, options?: { resetNavigation?: boolean }) => Promise<void>;
  toast: ToastApi;
}

export function useHouseholdSync({
  ready,
  online,
  demoActive = false,
  history,
  renewals,
  cards,
  financialConfig,
  personalRules,
  refreshAppState,
  toast,
}: HouseholdSyncParams) {
  const householdSyncTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const syncHouseholdState = useCallback(async (): Promise<boolean> => {
    if (demoActive) return false;
    const { getHouseholdCredentials, migrateHouseholdCredentials } = await import("../householdSecrets.js");
    await migrateHouseholdCredentials();
    const { householdId, passcode } = await getHouseholdCredentials();
    if (!householdId || !passcode) return false;

    const { pullHouseholdSync, mergeHouseholdState } = await import("../householdSync.js");
    const result = await pullHouseholdSync(householdId, passcode);
    if (!result.ok || !result.hasData || !result.payload) return false;

    const mergeResult = await mergeHouseholdState(result.payload, result.version);
    if (!mergeResult.merged) return false;

    await refreshAppState("dashboard");
    if (mergeResult.conflict && toast?.info) {
      toast.info(
        `Household sync pulled newer changes from another device and refreshed ${mergeResult.overwrittenKeys.length} section${mergeResult.overwrittenKeys.length === 1 ? "" : "s"}.`
      );
    }
    return true;
  }, [demoActive, refreshAppState, toast]);

  useEffect(() => {
    if (!ready || !online) return;
    if (demoActive) return;

    if (householdSyncTimer.current) clearTimeout(householdSyncTimer.current);
    householdSyncTimer.current = setTimeout(async () => {
      try {
        const { getHouseholdCredentials, migrateHouseholdCredentials } = await import("../householdSecrets.js");
        await migrateHouseholdCredentials();
        const { householdId, passcode } = await getHouseholdCredentials();
        if (!householdId || !passcode) return;

        const { pushHouseholdSync } = await import("../householdSync.js");
        await pushHouseholdSync(householdId, passcode);
      } catch (error) {
        const failure = normalizeAppError(error, { context: "sync" });
        log.warn("household-sync", "Household auto-sync failed", { error: failure.rawMessage, kind: failure.kind });
      }
    }, getHouseholdSyncDelayMs());

    return () => {
      if (householdSyncTimer.current) clearTimeout(householdSyncTimer.current);
    };
  }, [ready, online, demoActive, history, renewals, cards, financialConfig, personalRules]);

  useEffect(() => {
    const doPull = async () => {
      if (!ready || !online) return;
      try {
        const merged = await syncHouseholdState();
        if (merged) toast.success("Household data synced.");
      } catch {
        // ignore startup pull failures
      }
    };
    void doPull();
  }, [online, ready, syncHouseholdState, toast]);

  const handleRestoreComplete = useCallback(async () => {
    await refreshAppState("dashboard", { resetNavigation: true });
  }, [refreshAppState]);

  const handleHouseholdSyncConfigured = useCallback(async () => {
    const merged = await syncHouseholdState().catch(() => false);
    if (merged) {
      toast.success("Household data synced.");
    }
  }, [syncHouseholdState, toast]);

  return {
    handleRestoreComplete,
    handleHouseholdSyncConfigured,
  };
}

export function usePrivacyModeMirror(privacyMode: boolean) {
  useEffect(() => {
    (window as Window & { __privacyMode?: boolean }).__privacyMode = privacyMode;
  }, [privacyMode]);
}

interface HeaderChromeParams {
  tab: string;
  showShellHeader: boolean;
  topBarRef: React.RefObject<HTMLDivElement | null>;
  setHeaderHidden: (value: boolean) => void;
  lastScrollY: React.MutableRefObject<number>;
}

export function useHeaderChrome({
  tab,
  showShellHeader,
  topBarRef,
  setHeaderHidden,
  lastScrollY,
}: HeaderChromeParams) {
  useEffect(() => {
    setHeaderHidden(false);
    lastScrollY.current = 0;
  }, [tab, setHeaderHidden, lastScrollY]);

  useEffect(() => {
    if (!showShellHeader) {
      document.documentElement.style.setProperty("--top-bar-h", "0px");
      return;
    }
    if (!topBarRef.current) return;

    const update = () => {
      if (!topBarRef.current) return;
      const height = topBarRef.current.getBoundingClientRect().height || 0;
      document.documentElement.style.setProperty("--top-bar-h", `${Math.ceil(height)}px`);
    };

    update();
    const resizeObserver = new ResizeObserver(update);
    resizeObserver.observe(topBarRef.current);
    return () => resizeObserver.disconnect();
  }, [showShellHeader, topBarRef]);
}

interface RecoverableAuditLifecycleParams {
  recoverableAuditDraft: { sessionTs?: string | null; raw?: string | null; promptSurfacedAt?: string | null } | null | undefined;
  navTo: (tab: AppTab) => void;
  openRecoverableAuditDraft: () => void;
  setResultsBackTarget: (tab: AppTab) => void;
  toast: ToastApi;
  abortActiveAudit: (reason?: string) => void;
  abortActiveChatStream: () => void;
  checkRecoverableAuditDraft: () => Promise<{ sessionTs?: string | null; raw?: string | null; promptSurfacedAt?: string | null } | null | undefined>;
  markRecoverableAuditDraftPrompted: (sessionTs?: string | null) => Promise<void>;
}

export function useRecoverableAuditLifecycle({
  recoverableAuditDraft,
  navTo,
  openRecoverableAuditDraft,
  setResultsBackTarget,
  toast,
  abortActiveAudit,
  abortActiveChatStream,
  checkRecoverableAuditDraft,
  markRecoverableAuditDraftPrompted,
}: RecoverableAuditLifecycleParams) {
  const lastPromptedAuditDraftRef = useRef<string | null>(null);
  const abortActiveAuditRef = useRef(abortActiveAudit);
  const abortActiveChatStreamRef = useRef(abortActiveChatStream);
  const checkRecoverableAuditDraftRef = useRef(checkRecoverableAuditDraft);
  const markRecoverableAuditDraftPromptedRef = useRef(markRecoverableAuditDraftPrompted);
  const surfaceRecoverableAuditPromptRef =
    useRef<(draft?: typeof recoverableAuditDraft) => void>(() => {});

  const surfaceRecoverableAuditPrompt = useCallback(
    (draft = recoverableAuditDraft) => {
      if (!draft?.sessionTs || !draft?.raw?.trim() || draft.promptSurfacedAt) return;
      lastPromptedAuditDraftRef.current = draft.sessionTs;
      void markRecoverableAuditDraftPromptedRef.current(draft.sessionTs);
      toast.warning("Previous audit was interrupted. Recover the partial draft or rerun the audit.", {
        duration: 9000,
        action: {
          label: "Recover",
          fn: () => {
            openRecoverableAuditDraft();
            setResultsBackTarget("audit");
            navTo("results");
          },
        },
      });
    },
    [navTo, openRecoverableAuditDraft, recoverableAuditDraft, setResultsBackTarget, toast]
  );

  useEffect(() => {
    if (!recoverableAuditDraft?.sessionTs) return;
    if (recoverableAuditDraft.promptSurfacedAt) return;
    if (lastPromptedAuditDraftRef.current === recoverableAuditDraft.sessionTs) return;
    surfaceRecoverableAuditPrompt(recoverableAuditDraft);
  }, [recoverableAuditDraft, surfaceRecoverableAuditPrompt]);

  useEffect(() => {
    abortActiveAuditRef.current = abortActiveAudit;
  }, [abortActiveAudit]);

  useEffect(() => {
    abortActiveChatStreamRef.current = abortActiveChatStream;
  }, [abortActiveChatStream]);

  useEffect(() => {
    checkRecoverableAuditDraftRef.current = checkRecoverableAuditDraft;
  }, [checkRecoverableAuditDraft]);

  useEffect(() => {
    markRecoverableAuditDraftPromptedRef.current = markRecoverableAuditDraftPrompted;
  }, [markRecoverableAuditDraftPrompted]);

  useEffect(() => {
    surfaceRecoverableAuditPromptRef.current = surfaceRecoverableAuditPrompt;
  }, [surfaceRecoverableAuditPrompt]);

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;

    let pauseHandle: { remove: () => Promise<void> } | null = null;
    let resumeHandle: { remove: () => Promise<void> } | null = null;

    const register = async () => {
      pauseHandle = await CapApp.addListener("pause", async () => {
        abortActiveAuditRef.current("background-pause");
        abortActiveChatStreamRef.current();
      });

      resumeHandle = await CapApp.addListener("resume", async () => {
        const draft = await checkRecoverableAuditDraftRef.current();
        if (draft?.sessionTs && !draft.promptSurfacedAt) {
          surfaceRecoverableAuditPromptRef.current(draft);
        }
      });
    };

    register().catch(() => {});

    return () => {
      pauseHandle?.remove().catch(() => {});
      resumeHandle?.remove().catch(() => {});
    };
  }, []);
}

export function useLoadReadyHaptic(ready: boolean) {
  const loadReadyRef = useRef(false);
  useEffect(() => {
    if (ready && !loadReadyRef.current) {
      loadReadyRef.current = true;
      haptic.light();
    }
  }, [ready]);
}

/**
 * Refresh app state when returning from background.
 * Waits 1.5s after resume to avoid firing during momentary interruptions
 * (e.g. biometric prompt, system dialogs).
 */
export function shouldRefreshOnResume({
  biometricInteractionActive,
  backgroundDurationMs = Infinity,
}: {
  biometricInteractionActive: boolean;
  backgroundDurationMs?: number;
}): boolean {
  if (biometricInteractionActive) return false;
  return backgroundDurationMs >= QUICK_FOREGROUND_REFRESH_SKIP_MS;
}

export function useAppForegroundRefresh(
  ready: boolean,
  refreshAppState: () => Promise<void>
) {
  const refreshRef = useRef(refreshAppState);
  useEffect(() => { refreshRef.current = refreshAppState; }, [refreshAppState]);

  useEffect(() => {
    if (!Capacitor.isNativePlatform() || !ready) return;

    let resumeHandle: { remove: () => Promise<void> } | null = null;
    let pauseHandle: { remove: () => Promise<void> } | null = null;
    let debounceTimer: ReturnType<typeof setTimeout> | null = null;
    let pausedAt = 0;

    const register = async () => {
      pauseHandle = await CapApp.addListener("pause", () => {
        pausedAt = Date.now();
      });
      resumeHandle = await CapApp.addListener("resume", () => {
        const backgroundDurationMs = pausedAt > 0 ? Date.now() - pausedAt : Infinity;
        if (
          !shouldRefreshOnResume({
            biometricInteractionActive: isBiometricInteractionActive(),
            backgroundDurationMs,
          })
        ) {
          return;
        }
        if (debounceTimer) clearTimeout(debounceTimer);
        debounceTimer = setTimeout(() => {
          const latestBackgroundDurationMs = pausedAt > 0 ? Date.now() - pausedAt : Infinity;
          if (
            !shouldRefreshOnResume({
              biometricInteractionActive: isBiometricInteractionActive(),
              backgroundDurationMs: latestBackgroundDurationMs,
            })
          ) {
            return;
          }
          refreshRef.current().catch(() => {});
        }, FOREGROUND_REFRESH_DELAY_MS);
      });
    };

    register().catch(() => {});

    return () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      pauseHandle?.remove().catch(() => {});
      resumeHandle?.remove().catch(() => {});
    };
  }, [ready]);
}

/**
 * Routes explicit app links to the correct tab.
 * Universal Links remain website-first except for the narrow Plaid OAuth return
 * path, which must be HTTPS for production financial-institution OAuth.
 */
export function useDeepLinkRouting(navTo: (tab: AppTab) => void) {
  const navToRef = useRef(navTo);
  useEffect(() => { navToRef.current = navTo; }, [navTo]);

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;

    let handle: { remove: () => Promise<void> } | null = null;
    const handledUrls = new Set<string>();

    const routeAppUrl = (rawUrl: string) => {
      if (!rawUrl || handledUrls.has(rawUrl)) return;
      handledUrls.add(rawUrl);

      const referralCode = getReferralCodeFromUrl(rawUrl);
      if (referralCode) {
        void import("../referral.js")
          .then((mod) => mod.storePendingReferral(referralCode))
          .catch(() => {});
        navToRef.current("settings");
        void log.info("deeplink", "Referral deep link captured", { code: referralCode });
        return;
      }

      try {
        const url = new URL(rawUrl);
        const protocol = url.protocol.replace(/:$/, "").toLowerCase();
        const host = url.hostname.toLowerCase();
        const pathFromUrl = url.pathname.replace(/^\//, "").toLowerCase();
        const isCatalystWebsiteUrl =
          (protocol === "http" || protocol === "https") &&
          (host === "catalystcash.app" || host === "www.catalystcash.app");

        const isWebProtocol = protocol === "http" || protocol === "https";
        let path = pathFromUrl;
        if (!isWebProtocol && host && pathFromUrl) {
          path = `${host}/${pathFromUrl}`;
        } else if (!isWebProtocol && !pathFromUrl) {
          path = host;
        }

        const isPlaidOAuthReturn = isPlaidOAuthRedirectUri(rawUrl);
        if (isPlaidOAuthReturn) {
          void import("../plaid/linkOAuth.js")
            .then((mod) => mod.capturePlaidOAuthRedirect?.(rawUrl))
            .catch(() => {});
          void log.info("deeplink", "Plaid OAuth deep link captured");
          return;
        }

        if (isCatalystWebsiteUrl) {
          void log.info("deeplink", "Ignored unsupported website URL", {
            path: pathFromUrl || "/",
          });
          return;
        }

        const TAB_MAP: Record<string, AppTab> = {
          audit: "input",
          history: "history",
          settings: "settings",
          cards: "portfolio",
          portfolio: "portfolio",
          chat: "chat",
        };
        navToRef.current(TAB_MAP[path] ?? "dashboard");
        void log.info("deeplink", "Routed deep link", { url: rawUrl, path });
      } catch {
        navToRef.current("dashboard");
      }
    };

    const register = async () => {
      handle = await CapApp.addListener("appUrlOpen", (event: { url: string }) => {
        routeAppUrl(event.url);
      });
      const launch = await CapApp.getLaunchUrl().catch(() => null);
      if (launch?.url) routeAppUrl(launch.url);
    };

    register().catch(() => {});
    return () => { handle?.remove().catch(() => {}); };
  }, []);
}

/**
 * Listens for notification taps with deep-link routing data.
 * When a user taps a notification, navigates to the tab specified
 * in extra.route (e.g., "audit", "dashboard", "budget", "cashflow").
 */
export function useNotificationDeepLinks(navTo: (tab: AppTab, viewState?: NavViewState | null) => void) {
  const navToRef = useRef(navTo);
  useEffect(() => { navToRef.current = navTo; }, [navTo]);

  useEffect(() => {
    // Register the Capacitor listener once on boot
    registerNotificationDeepLinks();

    // Listen for the custom event dispatched by the listener
    const handler = (event: Event) => {
      const destination = resolveNotificationNavigation(
        (event as CustomEvent<NotificationRouteDetail>).detail || {}
      );
      navToRef.current(destination.tab, destination.viewState ?? null);
    };

    window.addEventListener("app-notification-route", handler);
    return () => window.removeEventListener("app-notification-route", handler);
  }, []);
}

export { getHouseholdSyncDelayMs, type SimulatedNotification };
