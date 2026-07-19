  import { App as CapApp } from "@capacitor/app";
  import { Capacitor } from "@capacitor/core";
  import { Suspense,lazy,useCallback,useEffect,useMemo,useRef,useState } from "react";
  import AppShellHeader, { SkipToContentLink } from "./modules/appShell/AppShellHeader.js";
  import {
    AppFrame,
    FactoryResetMask,
    LoadingScreen,
    OfflineBanner,
    SimulatedNotificationBanner,
    TabFallback,
  } from "./modules/appShell/AppShellOverlays.js";
  import {
    useAutoICloudBackup,
    useBootServices,
    useHeaderChrome,
    useHouseholdSync,
    useLoadReadyHaptic,
    useNotificationDeepLinks,
    usePrivacyModeMirror,
    useRecoverableAuditLifecycle,
    useRecoveryVaultSync,
    useSimulatedGeofenceNotification,
    useAppForegroundRefresh,
    useDeepLinkRouting,
  } from "./modules/appShell/useAppShellRuntime.js";
  import FirstRunRestoreGate from "./modules/appShell/FirstRunRestoreGate.js";
  import { refreshAppState as refreshAppStateModel,resetAppState } from "./modules/appRefreshModel.js";
  import { normalizeAuditHistoryNextAction, normalizeAuditRecordNextAction } from "./modules/auditPersistence.js";
  import {
    buildPreDemoFinancialConfigRestoreAction,
    isDemoFinancialConfig,
    setDemoPersistenceGuardActive,
    withDemoPersistenceBypass,
  } from "./modules/demoReset.js";
  import { DEMO_SCENARIO_ORDER, getDefaultDemoScenarioId, getDemoFeatureOutline, getDemoScenarioMeta, getNextDemoScenarioId } from "./modules/demoScenarioMeta.js";
  import { applyManualMoveCompletion, restoreManualMoveCompletion } from "./modules/manualMoveCompletion.js";
  import { getMoveAssignmentOptions } from "./modules/moveSemantics.js";
  import { allowsNumericInsertion, isNumericInput, sanitizeNumericValue } from "./modules/numericInputGuard.js";
  import { useAudit } from "./modules/contexts/AuditContext.js";
  import type { AppTab } from "./modules/contexts/NavigationContext.js";
  import { useNavigation } from "./modules/contexts/NavigationContext.js";
  import { showBankConnectedConfirmation } from "./modules/plaid/bankConnectedConfirmation.js";
  import { OverlayProvider } from "./modules/contexts/OverlayContext.js";
  import { usePortfolio } from "./modules/contexts/PortfolioContext.js";
  import { useSecurity } from "./modules/contexts/SecurityContext.js";
  import { useSettings } from "./modules/contexts/SettingsContext.js";
  import { ThemeProvider } from "./modules/contexts/ThemeContext.js";
  import { installGlobalHandlers } from "./modules/errorReporter.js";
  import { setTelemetryBuildContext, trackAppOpened, trackDemoExited, trackDemoLoaded } from "./modules/funnelAnalytics.js";
  import { normalizeAppError } from "./modules/appErrors.js";
  import { haptic } from "./modules/haptics.js";
  import LockScreen from "./modules/LockScreen.js";
  import { log } from "./modules/logger.js";
  import BottomNavBar from "./modules/navigation/BottomNavBar.js";
  import ScrollSnapContainer from "./modules/navigation/ScrollSnapContainer.js";
  import TabRenderer from "./modules/navigation/TabRenderer.js";
  import { useOnlineStatus } from "./modules/onlineStatus.js";
  import { SETUP_SAMPLE_PREVIEW_KEY } from "./modules/onboarding/samplePreview.js";
  import "./modules/tabs/DashboardTab.css"; // Global animations, skeleton loaders, utility classes
  import { useToast } from "./modules/Toast.js";
  import { GlobalStyles } from "./modules/ui.js";
  import { db } from "./modules/utils.js";
  import type { AuditRecord,BankAccount,Card as CardType,CatalystCashConfig,NonCardDebt,ParsedAudit,ParsedMoveItem,PlaidInvestmentAccount,Renewal } from "./types/index.js";
// Payday reminder scheduling is handled in SettingsContext
installGlobalHandlers();
const SetupWizard = lazy(() => import("./modules/tabs/SetupWizard.js"));
const AiConsentModal = lazy(() => import("./modules/appShell/AiConsentModal.js"));
const ProPaywallRequestHost = lazy(() => import("./modules/appShell/ProPaywallRequestHost.js"));
const BankConnectedPopup = lazy(() => import("./modules/dashboard/BankConnectedPopup.js"));
const AchievementUnlockedPopup = lazy(() => import("./modules/dashboard/AchievementUnlockedPopup.js"));
const loadNotificationPrePrompt = () => import("./modules/tabs/NotificationPrePrompt.js");
const NotificationPrePrompt = lazy(loadNotificationPrePrompt);
const loadOverlayManager = () => import("./modules/overlays/OverlayManager.js");
const OverlayManager = lazy(loadOverlayManager);
const AppStoreRatingPrompt = lazy(() => import("./modules/AppStoreRatingPrompt.js"));
const TrialExpiryPrompt = lazy(() => import("./modules/subscription/TrialExpiryPrompt.js"));
const loadNotificationRuleScheduler = () => import("./modules/notificationRules/scheduler.js");
const MIN_LAUNCH_SCREEN_MS = 1100;

type AppToastApi = Window["toast"];

interface AppFinancialConfigExtras {
  valuations?: Record<string, unknown>;
  isDemoConfig?: boolean;
  _demoStage?: string;
  _preDemoSnapshot?: Record<string, unknown>;
  _preDemoPortfolioSnapshot?: {
    cards?: CardType[];
    bankAccounts?: BankAccount[];
    renewals?: Renewal[];
    nonCardDebts?: NonCardDebt[];
  };
}

function getMoveCheckedState(checks: Record<string | number, boolean | undefined> = {}, index: string | number, move?: ParsedMoveItem | null) {
  if (Object.prototype.hasOwnProperty.call(checks, index)) return Boolean(checks[index]);
  const key = String(index);
  if (Object.prototype.hasOwnProperty.call(checks, key)) return Boolean(checks[key]);
  return Boolean(move?.done);
}

function CatalystCashShell() {
  const toast = useToast();
  const appToast = toast as AppToastApi | undefined;
  useEffect(() => {
    let cancelled = false;
    setTelemetryBuildContext();
    if (Capacitor.isNativePlatform()) {
      CapApp.getInfo()
        .then((info) => {
          if (!cancelled) setTelemetryBuildContext({ app_version: info.version, build: info.build });
        })
        .catch(() => {});
    }
    return () => {
      cancelled = true;
    };
  }, []);
  useEffect(() => {
    if (appToast) window.toast = appToast;
  }, [appToast]);
  useEffect(() => {
    const beforeInput = (event: InputEvent) => {
      if (!isNumericInput(event.target) || !event.data) return;
      const allowDecimal = String(event.target.inputMode || "").toLowerCase() !== "numeric";
      if (!allowsNumericInsertion(event.data, event.target.value, allowDecimal)) {
        event.preventDefault();
      }
    };
    const input = (event: Event) => {
      if (!isNumericInput(event.target)) return;
      const allowDecimal = String(event.target.inputMode || "").toLowerCase() !== "numeric";
      const nextValue = sanitizeNumericValue(event.target.value, allowDecimal);
      if (event.target.value !== nextValue) event.target.value = nextValue;
    };
    document.addEventListener("beforeinput", beforeInput);
    document.addEventListener("input", input);
    return () => {
      document.removeEventListener("beforeinput", beforeInput);
      document.removeEventListener("input", input);
    };
  }, []);
  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    const warmup = () => {
      void Promise.allSettled([loadOverlayManager(), loadNotificationPrePrompt()]);
    };
    const idleId =
      typeof window.requestIdleCallback === "function"
        ? window.requestIdleCallback(warmup, { timeout: 1800 })
        : window.setTimeout(warmup, 320);
    return () => {
      if (typeof idleId !== "number" && typeof window.cancelIdleCallback === "function") {
        window.cancelIdleCallback(idleId);
        return;
      }
      window.clearTimeout(idleId as number);
    };
  }, []);
  const online = useOnlineStatus();
  const [launchAnimationComplete, setLaunchAnimationComplete] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setLaunchAnimationComplete(true), MIN_LAUNCH_SCREEN_MS);
    return () => window.clearTimeout(timer);
  }, []);

  const {
    appPasscode,
    isLocked,
    privacyMode,
    setPrivacyMode,
    isSecurityReady,
    rehydrateSecurity,
    biometricPreflightPending,
  } = useSecurity();
  const {
    aiProvider,
    aiModel,
    persona,
    personalRules,
    setPersonalRules,
    autoBackupInterval,
    setAiConsent,
    showAiConsent,
    setShowAiConsent,
    showNotifPrePrompt,
    dismissNotifPrePrompt,
    financialConfig,
    setFinancialConfig,
    themeMode,
    themeTick,
    isSettingsReady,
    rehydrateSettings,
  } = useSettings();
  const extendedFinancialConfig = financialConfig as typeof financialConfig & AppFinancialConfigExtras;
  const {
    cards,
    setCards,
    bankAccounts,
    setBankAccounts,
    renewals,
    setRenewals,
    cardCatalog,
    cardAnnualFees,
    isPortfolioReady,
    rehydratePortfolio,
  } = usePortfolio();
  const {
    current,
    setCurrent,
    history,
    setHistory,
    moveChecks,
    setMoveChecks,
    loading,
    streamText,
    elapsed,
    auditLoadingPhase,
    viewing,
    setViewing,
    trendContext,
    instructionHash,
    setInstructionHash,
    handleSubmit,
    resumePendingAuditAfterConsent,
    cancelPendingAuditAfterConsent,
    handleCancelAudit,
    abortActiveAudit,
    clearAll,
    isAuditReady,
    isTest,
    recoverableAuditDraft,
    activeAuditDraftView,
    checkRecoverableAuditDraft,
    markRecoverableAuditDraftPrompted,
    openRecoverableAuditDraft,
    dismissRecoverableAuditDraft,
    rehydrateAudit,
  } = useAudit();
  const {
    tab,
    navTo,
    syncTab,
    resultsBackTarget,
    setResultsBackTarget,
    setupReturnTab,
    setSetupReturnTab,
    onboardingComplete,
    showGuide,
    setShowGuide,
    lastCenterTab,
    overlaySourceTab,
    overlayBaseTab,
    abortActiveChatStream,
    rehydrateNavigation,
    resetNavigationState,
    SWIPE_TAB_ORDER,
  } = useNavigation();

  const topBarRef = useRef<HTMLDivElement | null>(null);
  const [headerHidden, setHeaderHidden] = useState(false);
  const lastScrollY = useRef(0);
  const [transactionFeedTab, setTransactionFeedTab] = useState<AppTab | null>(null);
  const [chatInitialPrompt, setChatInitialPrompt] = useState<string | null>(null);
  const didEvaluatePersistedDemoRef = useRef(false);
  const renderedBaseTab: AppTab = SWIPE_TAB_ORDER.includes(tab)
    ? tab
    : overlayBaseTab && SWIPE_TAB_ORDER.includes(overlayBaseTab)
      ? overlayBaseTab
      : SWIPE_TAB_ORDER.includes(lastCenterTab.current)
        ? lastCenterTab.current
        : "dashboard";
  const showShellHeader = SWIPE_TAB_ORDER.includes(renderedBaseTab);

  const clearShellRefreshState = useCallback(() => {
    setTransactionFeedTab(null);
    setChatInitialPrompt(null);
    setHeaderHidden(false);
    lastScrollY.current = 0;
  }, []);

  const refreshAppState = useCallback(
    async (nextTab: AppTab = "dashboard", options: { resetNavigation?: boolean } = {}) => {
      await refreshAppStateModel({
        rehydrateSettings,
        rehydrateSecurity,
        rehydratePortfolio,
        rehydrateAudit,
        rehydrateNavigation,
        resetNavigationState,
        clearUiState: clearShellRefreshState,
        nextTab,
        resetNavigation: !!options.resetNavigation,
      });
    },
    [
      clearShellRefreshState,
      rehydrateAudit,
      rehydrateNavigation,
      rehydratePortfolio,
      rehydrateSecurity,
      rehydrateSettings,
      resetNavigationState,
    ]
  );
  const handleFirstRunRestoreComplete = useCallback(() => refreshAppState("dashboard", { resetNavigation: true }), [refreshAppState]);

  function mergeUniqueById<T extends { id?: string | null }>(existing: T[] = [], incoming: T[] = []): T[] {
    const ids = new Set(existing.map((item) => item.id).filter(Boolean));
    return [...existing, ...incoming.filter((item) => item.id && !ids.has(item.id))];
  }

  const handleConnectAccount = async () => {
    try {
      const plaid = await import("./modules/plaid/portfolioFlow.js");

      await plaid.connectBank(
        async connection => {
          try {
            const plaidInvestments = financialConfig?.plaidInvestments || [];
            const nonCardDebts = financialConfig?.nonCardDebts || [];
            const {
              newCards,
              newBankAccounts,
              newPlaidInvestments,
              newNonCardDebts = [],
              duplicateCandidates = [],
            } = plaid.autoMatchAccounts(
              connection,
              cards,
              bankAccounts,
              cardCatalog as never,
              plaidInvestments,
              { nonCardDebts }
            );
            const duplicateReview = plaid.reviewPlaidDuplicateCandidates({
              connection,
              newCards,
              newBankAccounts,
              newNonCardDebts,
              duplicateCandidates,
              cards,
              bankAccounts,
              nonCardDebts,
            });
            await plaid.saveConnectionLinks(connection);

            const allCards = mergeUniqueById<CardType>(cards, duplicateReview.newCards);
            const allBanks = mergeUniqueById<BankAccount>(bankAccounts, duplicateReview.newBankAccounts);
            const allInvests = mergeUniqueById<PlaidInvestmentAccount>(
              plaidInvestments,
              newPlaidInvestments as PlaidInvestmentAccount[]
            );
            const allDebts = mergeUniqueById<NonCardDebt>(
              nonCardDebts,
              (duplicateReview.newNonCardDebts || newNonCardDebts) as NonCardDebt[]
            );
            setCards(allCards);
            setBankAccounts(allBanks);
            if (newPlaidInvestments.length > 0) {
              setFinancialConfig({ type: "SET_FIELD", field: "plaidInvestments", value: allInvests });
            }
            if (newNonCardDebts.length > 0) {
              setFinancialConfig({ type: "SET_FIELD", field: "nonCardDebts", value: allDebts });
            }

            // Optional: try to fetch balances
            try {
              const refreshed = await plaid.fetchBalancesAndLiabilities(connection.id);
              if (refreshed) {
                const syncData = plaid.applyBalanceSync(refreshed, allCards, allBanks, allInvests, allDebts) as {
                  updatedCards: typeof allCards;
                  updatedBankAccounts: typeof allBanks;
                  updatedPlaidInvestments?: typeof allInvests;
                  updatedNonCardDebts?: typeof allDebts;
                };
                setCards(syncData.updatedCards);
                setBankAccounts(syncData.updatedBankAccounts);
                if (syncData.updatedPlaidInvestments) {
                  setFinancialConfig({
                    type: "SET_FIELD",
                    field: "plaidInvestments",
                    value: syncData.updatedPlaidInvestments,
                  });
                }
                if (syncData.updatedNonCardDebts) {
                  setFinancialConfig({
                    type: "SET_FIELD",
                    field: "nonCardDebts",
                    value: syncData.updatedNonCardDebts,
                  });
                }
                await plaid.saveConnectionLinks(refreshed);
              }
            } catch (syncErr: unknown) {
              void log.warn("plaid", "Post-link balance sync skipped", { error: syncErr instanceof Error ? syncErr.message : String(syncErr) });
            }

            showBankConnectedConfirmation({
              institution: connection.institutionName,
              importedCount:
                duplicateReview.newCards.length +
                duplicateReview.newBankAccounts.length +
                newPlaidInvestments.length,
              ambiguousDuplicateCount: duplicateReview.ambiguousCount,
              onReview: () => navTo("portfolio"),
            });
          } catch (err) {
            const failure = normalizeAppError(err, { context: "plaid" });
            log.error("plaid", "Post-link processing failed", { error: failure.rawMessage, kind: failure.kind });
            window.toast?.info?.("Bank linked. If balances have not updated yet, try Sync again in a moment.");
          }
        },
        err => {
          if (window.toast) {
            void import("./modules/plaid/linkRepair.js")
              .then(({ describePlaidLinkFailure }) => {
                const repair = describePlaidLinkFailure(err);
                if (!repair) return; // user cancelled — stay silent
                window.toast?.error?.(repair);
              })
              .catch(() => {
                const failure = normalizeAppError(err, { context: "plaid" });
                const msg = failure.userMessage || "Failed to link bank";
                if (msg === "cancelled") return;
                window.toast?.error?.(msg);
              });
          }
        }
      );
    } catch {
      window.toast?.error?.("Plaid unavailable.");
    }
  };

  // ── Shared swipe gesture handler (used by main scroll, input pane, chat pane) ──
  const ready = isSecurityReady && isSettingsReady && isPortfolioReady && isAuditReady;

  // Recover a Plaid link attempt interrupted by app death mid-OAuth. Runs
  // only once readiness gates (incl. security unlock) pass; resume itself is
  // user-confirmed inside the module.
  useEffect(() => {
    if (!ready) return;
    void import("./modules/plaid/linkResume.js")
      .then(mod => mod.initPlaidLinkResume())
      .catch(() => {});
  }, [ready]);

  useEffect(() => {
    if (ready) return;
    const timer = window.setTimeout(() => {
      log.warn("boot", "Startup still waiting on readiness gates", {
        isSecurityReady,
        isSettingsReady,
        isPortfolioReady,
        isAuditReady,
        onboardingComplete,
      });
    }, 4000);
    return () => window.clearTimeout(timer);
  }, [ready, isSecurityReady, isSettingsReady, isPortfolioReady, isAuditReady, onboardingComplete]);

  const [proEnabled, setProEnabled] = useState(false);
  useBootServices(setProEnabled);
  const demoActive = Boolean(current?.isTest || isDemoFinancialConfig(financialConfig));
  const refreshCurrentAppState = useCallback(
    async () => {
      await refreshAppState(renderedBaseTab);
      const { evaluateAndScheduleNotificationRules } = await loadNotificationRuleScheduler();
      await evaluateAndScheduleNotificationRules({
        renewals,
        cards,
        financialConfig: financialConfig as CatalystCashConfig,
        demoActive,
      }).catch((error) => log.warn("notification-rules", "Foreground notification rule evaluation failed", { error }));
    },
    [cards, demoActive, financialConfig, refreshAppState, renderedBaseTab, renewals]
  );
  useAppForegroundRefresh(ready, refreshCurrentAppState);

  useEffect(() => {
    if (!ready) return;
    void trackAppOpened();
    // A user who opens the app is not lapsed: cancel any pending win-back
    // notifications permanently (also enforces the remote kill-switch).
    void import("./modules/winbackNotifications.js").then(({ handleWinbackAppOpen }) => handleWinbackAppOpen());
  }, [ready]);
  useDeepLinkRouting(navTo);
  useNotificationDeepLinks(navTo);

  const { simulatedNotification, dismissSimulatedNotification } = useSimulatedGeofenceNotification(
    cards,
    extendedFinancialConfig.valuations
  );

  useEffect(() => {
    if (!ready || !onboardingComplete || demoActive) return;
    void import("./modules/ratePrompt.js")
      .then(({ recordAppRatingSession }) => recordAppRatingSession({ demoActive }))
      .catch((error) => log.warn("ratePrompt", "Session rating signal failed", { error }));
  }, [demoActive, onboardingComplete, ready]);

  useEffect(() => {
    if (!ready || !onboardingComplete || demoActive) return;
    void import("./modules/ratePrompt.js")
      .then(({ recordAppRatingSurfaceVisit }) => recordAppRatingSurfaceVisit(renderedBaseTab, { demoActive }))
      .catch((error) => log.warn("ratePrompt", "Surface rating signal failed", { error }));
  }, [demoActive, onboardingComplete, ready, renderedBaseTab]);

  useEffect(() => {
    setDemoPersistenceGuardActive(demoActive);
    return () => {
      if (demoActive) setDemoPersistenceGuardActive(false);
    };
  }, [demoActive]);

  useAutoICloudBackup({
    ready,
    autoBackupInterval,
    demoActive,
    history,
    renewals,
    cards,
    bankAccounts: bankAccounts as unknown as Array<Record<string, unknown>>,
    financialConfig: financialConfig as unknown as Record<string, unknown>,
    personalRules,
    appPasscode,
  });
  const { handleRestoreComplete, handleHouseholdSyncConfigured } = useHouseholdSync({
    ready,
    online,
    demoActive,
    history,
    renewals,
    cards,
    financialConfig: financialConfig as unknown as Record<string, unknown>,
    personalRules,
    refreshAppState,
    toast,
  });
  useRecoveryVaultSync({
    ready,
    online,
    demoActive,
    history,
    renewals,
    cards,
    financialConfig: financialConfig as unknown as Record<string, unknown>,
    personalRules,
  });
  usePrivacyModeMirror(privacyMode);
  useHeaderChrome({
    tab,
    showShellHeader,
    topBarRef,
    setHeaderHidden,
    lastScrollY,
  });
  const toggleMove = async (i: string | number, displayedMove?: ParsedMoveItem) => {
    haptic.light();
    const moveIndex = Number(i);
    const moveKey = String(i);
    if (viewing) {
      const nextChecked = !getMoveCheckedState(viewing.moveChecks || {}, moveKey, displayedMove);
      const updatedChecks = { ...(viewing.moveChecks || {}), [moveKey]: nextChecked };
      const updatedViewing = normalizeAuditRecordNextAction({ ...viewing, moveChecks: updatedChecks }) as AuditRecord;
      setViewing(updatedViewing);
      const nh = normalizeAuditHistoryNextAction(history.map(a => (a.ts === viewing.ts ? updatedViewing : a))) as AuditRecord[];
      setHistory(nh);
      await db.set("audit-history", nh);
    } else {
      const currentMove = Number.isInteger(moveIndex) ? current?.parsed?.moveItems?.[moveIndex] : null;
      const move = displayedMove || currentMove || null;
      const isCurrentlyChecked = getMoveCheckedState(moveChecks, moveKey, move);
      const appliedEffectRecord = current?.appliedMoveEffects?.[moveKey];
      const alreadyApplied = Boolean(appliedEffectRecord);
      const currentAssignment = current?.moveAssignments?.[moveKey] || null;
      if (isCurrentlyChecked && alreadyApplied) {
        const restored = restoreManualMoveCompletion({
          effect: appliedEffectRecord,
          cards,
          bankAccounts,
          financialConfig,
        });
        if (!restored.restored) {
          window.toast?.info?.("This move already updated your manual balances. Edit Portfolio or Settings if you need to change it.");
          return;
        }

        if (restored.updatedCards !== cards) setCards(restored.updatedCards);
        if (restored.updatedBankAccounts !== bankAccounts) setBankAccounts(restored.updatedBankAccounts);
        if (restored.updatedFinancialConfig !== financialConfig) setFinancialConfig(restored.updatedFinancialConfig);
        const nextAppliedMoveEffects = { ...(current?.appliedMoveEffects || {}) };
        delete nextAppliedMoveEffects[moveKey];
        const n = { ...moveChecks, [moveKey]: false };
        setMoveChecks(n);
        await db.set("move-states", n);
        if (current) {
          const updatedCurrent = normalizeAuditRecordNextAction({
            ...current,
            moveChecks: n,
            appliedMoveEffects: nextAppliedMoveEffects,
          }) as AuditRecord;
          setCurrent(updatedCurrent);
          await db.set("current-audit", updatedCurrent);
          const nh = normalizeAuditHistoryNextAction(history.map(a => (a.ts === current.ts ? updatedCurrent : a))) as AuditRecord[];
          setHistory(nh);
          await db.set("audit-history", nh);
        }
        window.toast?.success?.("Balances restored");
        return;
      }

      let nextAppliedMoveEffects = current?.appliedMoveEffects || {};
      const nextChecked = !isCurrentlyChecked;
      if (current && nextChecked && !current.isTest) {
        const moveText = move?.text || "";
        const assignmentOptions = getMoveAssignmentOptions({
          move,
          cards,
          bankAccounts,
          financialConfig,
          manualOnly: true,
          assignment: currentAssignment,
        });
        if (assignmentOptions.targetOptions.length > 1 && !currentAssignment?.targetAccountId) {
          const choices = assignmentOptions.targetOptions.map((option) => option.label).join(", ");
          window.toast?.info?.(`Choose where this move should land before checking it off: ${choices}.`);
          return;
        }
        if (assignmentOptions.sourceOptions.length > 1 && !currentAssignment?.sourceAccountId) {
          const choices = assignmentOptions.sourceOptions.map((option) => option.label).join(", ");
          window.toast?.info?.(`Choose the funding source before checking this move off: ${choices}.`);
          return;
        }
        const effect = applyManualMoveCompletion({
          moveText,
          move,
          assignment: currentAssignment,
          cards,
          bankAccounts,
          financialConfig,
        });
        if (effect.applied) {
          if (effect.updatedCards !== cards) setCards(effect.updatedCards);
          if (effect.updatedBankAccounts !== bankAccounts) setBankAccounts(effect.updatedBankAccounts);
          if (effect.updatedFinancialConfig !== financialConfig) setFinancialConfig(effect.updatedFinancialConfig);
          nextAppliedMoveEffects = { ...nextAppliedMoveEffects, [moveKey]: effect.effect || true };
          window.toast?.success?.(effect.summary || "Updated manual balances.", effect.effect ? {
            duration: 7000,
            action: {
              label: "Undo",
              fn: () => {
                const restored = restoreManualMoveCompletion({
                  effect: effect.effect,
                  cards: effect.updatedCards,
                  bankAccounts: effect.updatedBankAccounts,
                  financialConfig: effect.updatedFinancialConfig,
                });
                if (!restored.restored || !current) {
                  window.toast?.info?.("This move already updated your manual balances. Edit Portfolio or Settings if you need to change it.");
                  return;
                }
                if (restored.updatedCards !== effect.updatedCards) setCards(restored.updatedCards);
                if (restored.updatedBankAccounts !== effect.updatedBankAccounts) setBankAccounts(restored.updatedBankAccounts);
                if (restored.updatedFinancialConfig !== effect.updatedFinancialConfig) setFinancialConfig(restored.updatedFinancialConfig);
                const restoredAppliedMoveEffects = { ...nextAppliedMoveEffects };
                delete restoredAppliedMoveEffects[moveKey];
                const restoredMoveChecks = { ...moveChecks, [moveKey]: false };
                setMoveChecks(restoredMoveChecks);
                void db.set("move-states", restoredMoveChecks);
                const restoredCurrent = normalizeAuditRecordNextAction({
                  ...current,
                  moveChecks: restoredMoveChecks,
                  appliedMoveEffects: restoredAppliedMoveEffects,
                }) as AuditRecord;
                setCurrent(restoredCurrent);
                void db.set("current-audit", restoredCurrent);
                const restoredHistory = normalizeAuditHistoryNextAction(history.map(a => (a.ts === current.ts ? restoredCurrent : a))) as AuditRecord[];
                setHistory(restoredHistory);
                void db.set("audit-history", restoredHistory);
                window.toast?.success?.("Balances restored");
              },
            },
          } : undefined);
        }
      }

      const n = { ...moveChecks, [moveKey]: nextChecked };
      setMoveChecks(n);
      db.set("move-states", n);
      if (current) {
        const updatedCurrent = normalizeAuditRecordNextAction({
          ...current,
          moveChecks: n,
          appliedMoveEffects: nextAppliedMoveEffects,
        }) as AuditRecord;
        setCurrent(updatedCurrent);
        db.set("current-audit", updatedCurrent);
        const nh = normalizeAuditHistoryNextAction(history.map(a => (a.ts === current.ts ? updatedCurrent : a))) as AuditRecord[];
        setHistory(nh);
        db.set("audit-history", nh);
      }
    }
  };

  const updateMoveAssignment = async (index, patch) => {
    if (!current || current.isTest) return;
    const moveKey = String(index);
    const nextAssignments = { ...(current.moveAssignments || {}) };
    const nextValue = {
      ...(nextAssignments[moveKey] || {}),
      ...patch,
    };
    if (!nextValue.sourceAccountId) delete nextValue.sourceAccountId;
    if (!nextValue.targetAccountId) delete nextValue.targetAccountId;
    if (Object.keys(nextValue).length === 0) delete nextAssignments[moveKey];
    else nextAssignments[moveKey] = nextValue;

    const updatedCurrent = normalizeAuditRecordNextAction({ ...current, moveAssignments: nextAssignments }) as AuditRecord;
    setCurrent(updatedCurrent);
    await db.set("current-audit", updatedCurrent);
    const nextHistory = normalizeAuditHistoryNextAction(history.map(a => (a.ts === current.ts ? updatedCurrent : a))) as AuditRecord[];
    setHistory(nextHistory);
    await db.set("audit-history", nextHistory);
  };

  // GUIDED FIRST AUDIT — pre-loaded sample data so users see the full value prop
  // Upgraded: lights up ALL 15+ dashboard sections with rich synthetic data
  const handleDemoAudit = async (targetScenarioId?: string) => {
    const { getDemoAuditPayload } = await import("./modules/demoAudit.js");
    const scenarioId = targetScenarioId || (current?.isTest
      ? getNextDemoScenarioId(current.demoScenarioId)
      : getDefaultDemoScenarioId());
    const payload = getDemoAuditPayload(financialConfig, history, scenarioId);
    if (!payload.audit.parsed) {
      toast.error("Demo parsing failed");
      return;
    }

    const { audit, nh, demoConfig, demoCards, demoBankAccounts, demoRenewals } = payload;
    const safeAuditDate = audit.date ?? new Date().toISOString().split("T")[0] ?? "";
    const safeAudit = normalizeAuditRecordNextAction({
      ...audit,
      parsed: audit.parsed as ParsedAudit,
      date: safeAuditDate,
      form: {
        ...audit.form,
        date: audit.form?.date ?? safeAuditDate,
      },
    }) as AuditRecord;
    const safeHistory = normalizeAuditHistoryNextAction(nh) as AuditRecord[];
    const safeRenewals: Renewal[] = demoRenewals.map((renewal) => {
      const { nextDue, ...rest } = renewal;
      return nextDue ? { ...rest, nextDue } : rest;
    });
    const demoConfigWithSnapshots = {
      ...demoConfig,
      _preDemoPortfolioSnapshot: extendedFinancialConfig._preDemoPortfolioSnapshot || {
        cards: [...cards],
        bankAccounts: [...bankAccounts],
        renewals: [...renewals],
      },
    };
    const typedDemoConfig = demoConfigWithSnapshots as unknown as Partial<CatalystCashConfig> & AppFinancialConfigExtras;

    // ── 6. SET ALL REACT STATE SYNCHRONOUSLY (before awaits) ───
    // This ensures the dashboard renders immediately with full data
    setDemoPersistenceGuardActive(true);
    setCurrent(safeAudit);
    setViewing(null);
    setHistory(safeHistory);
    setFinancialConfig(typedDemoConfig);
    setCards(demoCards as CardType[]);
    setBankAccounts(demoBankAccounts);
    setRenewals(safeRenewals);

    toast.success(`Demo loaded: ${payload.demoScenarioMeta?.name || "Scenario"}`);
    haptic.majorSave();
    void trackDemoLoaded(scenarioId);
  };

  const restorePreDemoState = useCallback(
    async ({ preserveRealAudit = true, suppressToast = false, suppressTelemetry = false }: { preserveRealAudit?: boolean; suppressToast?: boolean; suppressTelemetry?: boolean } = {}) => {
      const demoScenarioId = current?.demoScenarioId || extendedFinancialConfig._demoStage || null;
      const shouldResumeSetup = Boolean(await db.get(SETUP_SAMPLE_PREVIEW_KEY));
      await withDemoPersistenceBypass(async () => {
        const cleanedHistory = normalizeAuditHistoryNextAction(history.filter(a => !a.isTest && !a.isDemoHistory)) as AuditRecord[];
        setHistory(cleanedHistory);
        await db.set("audit-history", cleanedHistory);

        const realAudit = preserveRealAudit && cleanedHistory.length > 0
          ? normalizeAuditRecordNextAction(cleanedHistory[0]) as AuditRecord
          : null;
        if (realAudit) {
          setCurrent(realAudit);
          setMoveChecks(realAudit.moveChecks || {});
          await db.set("current-audit", realAudit);
          await db.set("move-states", realAudit.moveChecks || {});
          if (!suppressToast) toast.success("Dashboard restored to your latest real audit");
        } else {
          setCurrent(null);
          setMoveChecks({});
          await db.del("current-audit");
          await db.del("move-states");
          if (!suppressToast) toast.success("Demo cleared. Run your first real audit!");
        }

        const restoredFinancialConfigAction = buildPreDemoFinancialConfigRestoreAction(extendedFinancialConfig);
        if (restoredFinancialConfigAction) {
          setFinancialConfig(restoredFinancialConfigAction);
          await db.set("financial-config", restoredFinancialConfigAction.payload);
        }

        const preDemoPortfolio = extendedFinancialConfig._preDemoPortfolioSnapshot;
        if (preDemoPortfolio) {
          let restoredCards = Array.isArray(preDemoPortfolio.cards) ? preDemoPortfolio.cards : [];
          let restoredBankAccounts = Array.isArray(preDemoPortfolio.bankAccounts) ? preDemoPortfolio.bankAccounts : [];
          const restoredRenewals = Array.isArray(preDemoPortfolio.renewals) ? preDemoPortfolio.renewals : [];
          let restoredNonCardDebts = Array.isArray(preDemoPortfolio.nonCardDebts)
            ? preDemoPortfolio.nonCardDebts
            : (Array.isArray(extendedFinancialConfig?.nonCardDebts) ? extendedFinancialConfig.nonCardDebts : []);
          let debtsCleaned = false;
          const plaid = await import("./modules/plaid/portfolioFlow.js");
          const disconnectedPlaidItemIds = Array.from(await plaid.getDisconnectedPlaidItemIds().catch(() => new Set<string>()));
          if (disconnectedPlaidItemIds.length > 0) {
            const cleanup = plaid.removeDisconnectedPlaidPortfolioRecords(
              restoredCards,
              restoredBankAccounts,
              [],
              disconnectedPlaidItemIds,
              { removeDetachedManualFallbacks: true, nonCardDebts: restoredNonCardDebts }
            );
            restoredCards = cleanup.updatedCards;
            restoredBankAccounts = cleanup.updatedBankAccounts;
            if (cleanup.nonCardDebtsChanged) {
              restoredNonCardDebts = cleanup.updatedNonCardDebts || [];
              debtsCleaned = true;
            }
          }
          setCards(restoredCards);
          setBankAccounts(restoredBankAccounts);
          setRenewals(restoredRenewals);
          await db.set("card-portfolio", restoredCards);
          await db.set("bank-accounts", restoredBankAccounts);
          await db.set("renewals", restoredRenewals);
          if (debtsCleaned) {
            const latestFinancialConfig = ((await db.get("financial-config")) || extendedFinancialConfig || {});
            await db.set("financial-config", { ...latestFinancialConfig, nonCardDebts: restoredNonCardDebts });
          }
        } else {
          const currentCards = cards || [];
          const currentBankAccounts = bankAccounts || [];
          const currentRenewals = renewals || [];
          const realCards = currentCards.filter(c => !c.id?.startsWith("demo-"));
          const realBankAccounts = currentBankAccounts.filter(account => !account.id?.startsWith("demo-"));
          const realRenewals = currentRenewals.filter(r => !r.id?.startsWith("demo-"));
          setCards(realCards);
          setBankAccounts(realBankAccounts);
          setRenewals(realRenewals);
          await db.set("card-portfolio", realCards);
          await db.set("bank-accounts", realBankAccounts);
          await db.set("renewals", realRenewals);
        }
      });
      if (shouldResumeSetup) {
        await Promise.all([db.del(SETUP_SAMPLE_PREVIEW_KEY), db.del("onboarding-complete")]);
        await rehydrateNavigation();
      }
      if (!suppressTelemetry) void trackDemoExited(demoScenarioId);
    },
    [
      bankAccounts,
      cards,
      current?.demoScenarioId,
      extendedFinancialConfig,
      history,
      rehydrateNavigation,
      renewals,
      setBankAccounts,
      setCards,
      setCurrent,
      setFinancialConfig,
      setHistory,
      setMoveChecks,
      setRenewals,
      toast,
    ]
  );

  useEffect(() => {
    if (!ready || didEvaluatePersistedDemoRef.current) return;
    didEvaluatePersistedDemoRef.current = true;
    if (!extendedFinancialConfig.isDemoConfig && !current?.isTest && !history.some((auditEntry) => auditEntry.isDemoHistory)) {
      return;
    }
    void restorePreDemoState({ suppressToast: true, suppressTelemetry: true });
  }, [current?.isTest, extendedFinancialConfig.isDemoConfig, history, ready, restorePreDemoState]);

  const handleRefreshDashboard = async () => {
    await restorePreDemoState();
    haptic.medium();
  };

  const demoStageOptions = useMemo(
    () => DEMO_SCENARIO_ORDER.map((scenarioId, index) => {
      const meta = getDemoScenarioMeta(scenarioId);
      return {
        id: meta.id,
        name: meta.name,
        stageLabel: meta.stageLabel || `Phase ${index + 1}`,
        shortLabel: meta.shortLabel || `P${index + 1}`,
        focus: meta.focus || meta.name,
        outcome: meta.outcome || meta.description,
        highlights: meta.highlights || [],
      };
    }),
    []
  );
  const demoFeatureOutline = useMemo(() => getDemoFeatureOutline(), []);

  const [isResetting, setIsResetting] = useState(false);
  const factoryReset = async () => {
    haptic.destructiveConfirmation();
    setIsResetting(true); // Unmounts SettingsTab immediately

    // Wait for trailing debounces to flush from React to the DB before wiping.
    await new Promise<void>((resolve) => window.setTimeout(resolve, 800));
    try {
      const [{ clearHouseholdCredentials }, { deleteRegisteredSecureItems }] = await Promise.all([
        import("./modules/householdSecrets.js"),
        import("./modules/secureDataDeletion.js"),
      ]);
      await resetAppState({
        clearDb: async () => {
          await db.clear();
          await db.del("onboarding-complete");
        },
        deleteSecrets: [deleteRegisteredSecureItems, clearHouseholdCredentials],
        refresh: async () => {
          await refreshAppState("dashboard", { resetNavigation: true });
          setIsResetting(false);
        },
      });
      toast.success("All on-device data was erased and connected bank access was revoked.");
    } catch (resetError) {
      const failure = normalizeAppError(resetError, { context: "security" });
      log.error("security", "Factory reset failed", { error: failure.rawMessage, kind: failure.kind });
      setIsResetting(false);
      toast.error("Catalyst couldn't complete every deletion step. Your remaining data was not reported as erased; please try again.");
    }
  };


  const inputFormDb = useMemo(
    () => ({
      get: db.get,
      set: async (key, value) => {
        await db.set(key, value);
      },
      del: db.del,
      keys: db.keys,
      clear: db.clear,
    }),
    []
  );


  const display = viewing || current;
  const displayMoveChecks = viewing ? viewing.moveChecks || {} : moveChecks;

  const handleSnapPageScroll = useCallback(() => {
    // Keep the shared shell header stable on finance surfaces.
    // Velocity-based hide/show created inconsistent behavior on fast swipes.
  }, []);

  useRecoverableAuditLifecycle({
    recoverableAuditDraft,
    navTo,
    openRecoverableAuditDraft,
    setResultsBackTarget,
    toast,
    abortActiveAudit,
    abortActiveChatStream,
    checkRecoverableAuditDraft,
    markRecoverableAuditDraftPrompted,
  });
  useLoadReadyHaptic(ready);

  if (!ready || !launchAnimationComplete || biometricPreflightPending) return <LoadingScreen themeMode={themeMode} />;

  if (!onboardingComplete)
    return (
      <>
        <GlobalStyles />
        <FirstRunRestoreGate
          onRestoreComplete={handleFirstRunRestoreComplete}
        >
          <Suspense fallback={<TabFallback />}>
            <SetupWizard onPreviewSample={handleDemoAudit} />
          </Suspense>
        </FirstRunRestoreGate>
      </>
    );

  return (
    <AppFrame>
      {showAiConsent ? (
        <Suspense fallback={null}>
          <AiConsentModal
            open
            onCancel={() => {
              cancelPendingAuditAfterConsent();
              setShowAiConsent(false);
            }}
            onConfirm={async () => {
              setAiConsent(true);
              setShowAiConsent(false);
              await db.set("ai-consent-accepted", true);
              toast.success("Consent saved");
              await resumePendingAuditAfterConsent();
            }}
          />
        </Suspense>
      ) : null}
      <Suspense fallback={null}>
        <AppStoreRatingPrompt />
        <TrialExpiryPrompt />
      </Suspense>
      <Suspense fallback={null}>
        <ProPaywallRequestHost />
      </Suspense>
      {showNotifPrePrompt && (
        <Suspense fallback={null}>
          <NotificationPrePrompt
            onAllow={() => void dismissNotifPrePrompt(true)}
            onSkip={() => void dismissNotifPrePrompt(false)}
          />
        </Suspense>
      )}
      <SkipToContentLink />
      {showShellHeader && (
        <AppShellHeader
          key={`shell-header-${themeTick}`}
          tab={renderedBaseTab}
          topBarRef={topBarRef}
          headerHidden={headerHidden}
          showGuide={showGuide}
          setShowGuide={setShowGuide}
          privacyMode={privacyMode}
          setPrivacyMode={setPrivacyMode}
          navTo={navTo}
          demoActive={Boolean(current?.isTest)}
          onResetDemo={handleRefreshDashboard}
          demoStageId={current?.demoScenarioId || null}
          demoStages={demoStageOptions}
          demoFeatureOutline={demoFeatureOutline}
          onSelectDemoStage={(scenarioId) => handleDemoAudit(scenarioId)}
        />
      )}
      {!online && <OfflineBanner />}

      <ScrollSnapContainer
        key={`snap-${themeTick}`}
        ready={ready}
        onboardingComplete={onboardingComplete}
        tab={renderedBaseTab}
        syncTab={syncTab}
        SWIPE_TAB_ORDER={SWIPE_TAB_ORDER}
        hidden={tab === "settings" || tab === "results" || tab === "history" || tab === "guide" || tab === "input"}
      >
      <TabRenderer
          key={`tabs-${themeTick}`}
          SWIPE_TAB_ORDER={SWIPE_TAB_ORDER}
          activeTab={renderedBaseTab}
          themeTick={themeTick}
          proEnabled={proEnabled}
          privacyMode={privacyMode}
          toast={toast}
          navTo={navTo}
          handleRefreshDashboard={handleRefreshDashboard}
          handleDemoAudit={handleDemoAudit}
          handleConnectAccount={handleConnectAccount}
          setTransactionFeedTab={setTransactionFeedTab}
          chatInitialPrompt={chatInitialPrompt}
          setChatInitialPrompt={setChatInitialPrompt}
          onPageScroll={handleSnapPageScroll}
        />
      </ScrollSnapContainer>

      <OverlayProvider
        tab={tab}
        showGuide={showGuide}
        setShowGuide={setShowGuide}
        transactionFeedTab={transactionFeedTab}
        setTransactionFeedTab={setTransactionFeedTab}
        proEnabled={proEnabled}
        loading={loading}
        streamText={streamText}
        elapsed={elapsed}
        auditLoadingPhase={auditLoadingPhase}
        isTest={isTest}
        aiProvider={aiProvider}
        aiModel={aiModel}
        activeAuditDraftView={activeAuditDraftView}
        resultsBackTarget={resultsBackTarget}
        setResultsBackTarget={setResultsBackTarget}
        display={display}
        displayMoveChecks={displayMoveChecks}
        trendContextLength={trendContext?.length || 0}
        setupReturnTab={setupReturnTab}
        setSetupReturnTab={setSetupReturnTab}
        lastCenterTab={lastCenterTab}
        overlaySourceTab={overlaySourceTab}
        overlayBaseTab={overlayBaseTab}
        cards={cards}
        bankAccounts={bankAccounts}
        renewals={renewals}
        cardAnnualFees={cardAnnualFees}
        current={current}
        financialConfig={financialConfig}
        personalRules={personalRules}
        setPersonalRules={setPersonalRules}
        persona={persona}
        instructionHash={instructionHash}
        setInstructionHash={setInstructionHash}
      >
        <Suspense fallback={null}>
          <OverlayManager
            handleConnectAccount={handleConnectAccount}
            handleCancelAudit={handleCancelAudit}
            dismissRecoverableAuditDraft={dismissRecoverableAuditDraft}
            navTo={navTo}
            toggleMove={toggleMove}
            updateMoveAssignment={updateMoveAssignment}
            toast={toast}
            clearAll={clearAll}
            factoryReset={factoryReset}
            onRestoreComplete={handleRestoreComplete}
            onHouseholdSyncConfigured={handleHouseholdSyncConfigured}
            handleRefreshDashboard={handleRefreshDashboard}
            handleSubmit={handleSubmit}
            setFinancialConfig={setFinancialConfig}
            inputFormDb={inputFormDb}
            themeTick={themeTick}
          />
          <BankConnectedPopup />
          <AchievementUnlockedPopup />
        </Suspense>
      </OverlayProvider>

      <BottomNavBar
        key={`bottom-nav-${themeTick}`}
        tab={renderedBaseTab}
        navTo={navTo}
        loading={loading}
        showGuide={showGuide}
        covered={!SWIPE_TAB_ORDER.includes(tab)}
        hidden={!!transactionFeedTab}
        transactionFeedTab={transactionFeedTab}
        setTransactionFeedTab={setTransactionFeedTab}
      />

      <FactoryResetMask active={isResetting} />
      <SimulatedNotificationBanner
        notification={simulatedNotification}
        onDismiss={dismissSimulatedNotification}
      />
      {isLocked && <LockScreen />}
    </AppFrame>
  );
}

export default function CatalystCash() {
  return (
    <ThemeProvider>
      <CatalystCashShell />
    </ThemeProvider>
  );
}
