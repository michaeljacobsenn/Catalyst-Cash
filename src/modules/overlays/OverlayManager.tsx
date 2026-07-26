  import { Suspense,lazy,useCallback,useEffect,useState } from "react";
  import type { AuditFormData, MoveOutcome, ParsedMoveItem } from "../../types/index.js";
  import { recordMoveOutcomeAndHistory } from "../auditMoveOutcomes.js";
  import type { MoveOutcomeOptions } from "../auditMoveOutcomes.js";
  import { normalizeAuditHistoryNextAction, normalizeAuditRecordNextAction } from "../auditPersistence.js";
  import { StreamingView } from "../components.js";
  import { T } from "../constants.js";
  import type { AppTab,NavViewState } from "../contexts/NavigationContext.js";
  import { useOverlay } from "../contexts/OverlayContext.js";
  import type { SetFinancialConfig } from "../contexts/SettingsContext.js";
  import { useSettings } from "../contexts/SettingsContext.js";
import { useSwipeBack } from "../hooks/useSwipeGesture.js";
import { preloadInputForm } from "../navigation/deferredNavigation.js";
  import { getModel } from "../providers.js";
import InteractiveStackPane from "../navigation/InteractiveStackPane.js";
import { resolveResultsBackTarget } from "../navigation/resultsBackTarget.js";

  import type { ToastApi } from "../Toast.js";
  import { ErrorBoundary } from "../ui.js";
  import { db } from "../utils.js";

const loadResultsView = () => import("../tabs/ResultsView.js");
const loadHistoryTab = () => import("../tabs/HistoryTab.js");
const loadTransactionFeed = () => import("../tabs/TransactionFeed.js");
const loadGuideModal = () => import("../tabs/GuideModal.js");
const loadSettingsTab = () => import("../tabs/SettingsTab.js");

const InputForm = lazy(preloadInputForm);
const ResultsView = lazy(loadResultsView);
const HistoryTab = lazy(loadHistoryTab);
const TransactionFeed = lazy(loadTransactionFeed);
const GuideModal = lazy(loadGuideModal);
const SettingsTab = lazy(loadSettingsTab);

const TabFallback = () => (
  <div className="skeleton-loader" style={{ padding: "20px 16px" }}>
    <div className="skeleton-block" style={{ height: 48, borderRadius: 14 }} />
    <div className="skeleton-block" style={{ height: 120, borderRadius: 16 }} />
    <div style={{ display: "flex", gap: 10 }}>
      <div className="skeleton-block" style={{ height: 80, flex: 1, borderRadius: 14 }} />
      <div className="skeleton-block" style={{ height: 80, flex: 1, borderRadius: 14 }} />
    </div>
    <div className="skeleton-block" style={{ height: 64, borderRadius: 14 }} />
  </div>
);

/**
 * Input and History stay mounted to preserve local UI state, but inactive panes
 * must leave the paint/compositor tree entirely. visibility:hidden can retain a
 * transformed WebKit layer and flash it during an adjacent edge-swipe.
 */
const HIDDEN_KEEP_ALIVE_PANE_STYLE = {
  display: "none",
  pointerEvents: "none",
} as const;

interface OverlayManagerProps {
  handleConnectAccount: () => Promise<void>;
  handleCancelAudit: () => void;
  dismissRecoverableAuditDraft: () => Promise<void>;
  navTo: (newTab: AppTab, viewState?: NavViewState | null) => void;
  toggleMove: (index: string | number, item?: ParsedMoveItem, uncheckedOutcome?: MoveOutcome["status"]) => Promise<void>;
  toast: ToastApi;
  clearAll: () => Promise<void>;
  factoryReset: () => Promise<void>;
  onRestoreComplete: () => Promise<void>;
  onHouseholdSyncConfigured: () => Promise<void>;
  handleRefreshDashboard: () => Promise<void>;
  handleSubmit: (msg: string, formData: AuditFormData, testMode?: boolean) => Promise<void>;
  setFinancialConfig: SetFinancialConfig;
  inputFormDb: {
    get: (key: string) => Promise<unknown>;
    set: (key: string, value: unknown) => Promise<void>;
    del: (key: string) => Promise<void>;
    keys: () => Promise<string[]>;
    clear: () => Promise<void>;
  };
  themeTick?: number;
}

export default function OverlayManager({
  handleConnectAccount,
  handleCancelAudit,
  dismissRecoverableAuditDraft,
  navTo,
  toggleMove,
  toast,
  clearAll,
  factoryReset,
  onRestoreComplete,
  onHouseholdSyncConfigured,
  handleRefreshDashboard,
  handleSubmit,
  setFinancialConfig,
  inputFormDb,
  themeTick = 0,
}: OverlayManagerProps) {
  const {
    tab,
    showGuide,
    setShowGuide,
    transactionFeedTab,
    setTransactionFeedTab,
    proEnabled,
    loading,
    streamText,
    elapsed,
    auditLoadingPhase,
    isTest,
    aiProvider,
    aiModel,
    activeAuditDraftView,
    resultsBackTarget,
    setResultsBackTarget,
    display,
    displayMoveChecks,
    trendContextLength,
    setupReturnTab,
    setSetupReturnTab,
    lastCenterTab,
    overlaySourceTab,
    cards,
    bankAccounts,
    renewals,
    cardAnnualFees,
    current,
    viewing,
    setViewing,
    setCurrent,
    history,
    setHistory,
    financialConfig,
    personalRules,
    setPersonalRules,
    persona,
    instructionHash,
    setInstructionHash,
  } = useOverlay();
  const { setAiModel } = useSettings() as { setAiModel: (m: string) => void };

  const updateMoveOutcome = async (
    index: number,
    status: MoveOutcome["status"],
    patch: Pick<MoveOutcomeOptions, "reason" | "observedResult"> = {}
  ) => {
    const sourceRecord = viewing || current;
    if (!sourceRecord || sourceRecord.isTest) return;
    const { updatedRecord, nextHistory } = recordMoveOutcomeAndHistory(
      sourceRecord,
      history,
      index,
      status,
      patch
    );
    if (viewing) setViewing(updatedRecord);
    if (current?.ts === sourceRecord.ts) {
      setCurrent(updatedRecord);
      await db.set("current-audit", updatedRecord);
    }
    setHistory(nextHistory);
    await db.set("audit-history", nextHistory);
  };

  const updateMoveAssignment = async (
    index: number,
    patch: { sourceAccountId?: string | null; targetAccountId?: string | null }
  ) => {
    if (!current || current.isTest) return;
    const moveKey = String(index);
    const nextAssignments = { ...(current.moveAssignments || {}) };
    const nextValue = { ...(nextAssignments[moveKey] || {}), ...patch };
    const normalizedAssignment = {
      ...(nextValue.sourceAccountId ? { sourceAccountId: nextValue.sourceAccountId } : {}),
      ...(nextValue.targetAccountId ? { targetAccountId: nextValue.targetAccountId } : {}),
    };
    if (Object.keys(normalizedAssignment).length === 0) delete nextAssignments[moveKey];
    else nextAssignments[moveKey] = normalizedAssignment;

    const updatedCurrent = normalizeAuditRecordNextAction({ ...current, moveAssignments: nextAssignments });
    setCurrent(updatedCurrent);
    await db.set("current-audit", updatedCurrent);
    const nextHistory = normalizeAuditHistoryNextAction(
      history.map((audit) => audit.ts === current.ts ? updatedCurrent : audit)
    );
    setHistory(nextHistory);
    await db.set("audit-history", nextHistory);
  };
  const onShowGuide = useCallback(() => setShowGuide(true), [setShowGuide]);
  const [settingsCanDismiss, setSettingsCanDismiss] = useState(true);
  const [guideMounted, setGuideMounted] = useState(showGuide);
  const [mountedOverlayTabs, setMountedOverlayTabs] = useState<Set<AppTab>>(() => {
    const next = new Set<AppTab>();
    if (tab === "input" || tab === "history") next.add(tab);
    return next;
  });
  useEffect(() => {
    if (showGuide) setGuideMounted(true);
  }, [showGuide]);
  useEffect(() => {
    if (typeof window === "undefined") return undefined;

    const warmup = () => {
      void Promise.allSettled([
        preloadInputForm(),
        loadResultsView(),
        loadTransactionFeed(),
        loadGuideModal(),
      ]).then(() => {
        setMountedOverlayTabs((prev) => {
          if (prev.has("input")) return prev;
          const next = new Set(prev);
          next.add("input");
          return next;
        });
      });
    };

    const idleId =
      typeof window.requestIdleCallback === "function"
        ? window.requestIdleCallback(warmup, { timeout: 900 })
        : window.setTimeout(warmup, 500);

    return () => {
      if (typeof idleId !== "number" && typeof window.cancelIdleCallback === "function") {
        window.cancelIdleCallback(idleId);
        return;
      }
      window.clearTimeout(idleId as number);
    };
  }, []);
  useEffect(() => {
    if (tab !== "input" && tab !== "history") return;
    setMountedOverlayTabs((prev) => {
      if (prev.has(tab)) return prev;
      const next = new Set(prev);
      next.add(tab);
      return next;
    });
  }, [tab]);
  useEffect(() => {
    if (tab !== "settings") {
      setSettingsCanDismiss(true);
    }
  }, [tab]);
  const settingsRefreshActions = {
    onRestoreComplete,
    onHouseholdSyncConfigured,
  };
  const shouldMountInput = tab === "input" || mountedOverlayTabs.has("input");
  const shouldMountHistory = tab === "history" || mountedOverlayTabs.has("history");
  const overlaySwipeResults = useSwipeBack(
    useCallback(() => {
      const target = resolveResultsBackTarget(resultsBackTarget);
      setResultsBackTarget(null);
      navTo(target);
    }, [navTo, resultsBackTarget, setResultsBackTarget]),
    tab === "results",
    { applyBaseParallax: false }
  );

  const overlaySwipeHistory = useSwipeBack(
    useCallback(() => {
      navTo(overlaySourceTab ?? lastCenterTab.current);
    }, [lastCenterTab, navTo, overlaySourceTab]),
    tab === "history",
    { applyBaseParallax: false }
  );

  const overlaySwipeInput = useSwipeBack(
    useCallback(() => {
      navTo(overlaySourceTab ?? "dashboard");
    }, [navTo, overlaySourceTab]),
    tab === "input",
    { applyBaseParallax: false }
  );

  const overlaySwipeSettings = useSwipeBack(
    useCallback(() => {
      if (setupReturnTab) {
        navTo(setupReturnTab);
        setSetupReturnTab(null);
        return;
      }
      navTo(overlaySourceTab ?? lastCenterTab.current);
    }, [lastCenterTab, navTo, overlaySourceTab, setSetupReturnTab, setupReturnTab]),
    tab === "settings" && settingsCanDismiss,
    { applyBaseParallax: false }
  );

  const historyUnderlay = (
    <div
      style={{
        position: "absolute",
        inset: 0,
        background: T.bg.base,
        overflow: "hidden",
      }}
    >
      <ErrorBoundary name="HistoryUnderlay">
        <Suspense fallback={<TabFallback />}>
          <HistoryTab toast={toast} proEnabled={proEnabled} />
        </Suspense>
      </ErrorBoundary>
    </div>
  );

  return (
    <>
      {guideMounted && (
        <Suspense fallback={null}>
          <GuideModal
            onDismissStart={() => setShowGuide(false)}
            onClose={() => {
              setGuideMounted(false);
              setShowGuide(false);
            }}
            proEnabled={proEnabled}
            onNavigate={navTo}
          />
        </Suspense>
      )}

      {transactionFeedTab === tab && (
        <Suspense fallback={<TabFallback />}>
          <TransactionFeed onClose={() => setTransactionFeedTab(null)} proEnabled={proEnabled} onConnectPlaid={handleConnectAccount} />
        </Suspense>
      )}

      {shouldMountInput && (
        <InteractiveStackPane
          swipe={overlaySwipeInput}
          scrollable
          gestureEnabled={tab === "input"}
          {...(tab !== "input" ? { containerStyle: HIDDEN_KEEP_ALIVE_PANE_STYLE } : {})}
        >
          <ErrorBoundary name="InputForm">
            <Suspense fallback={<TabFallback />}>
              <InputForm
                onSubmit={handleSubmit}
                isLoading={loading}
                lastAudit={current}
                renewals={renewals}
                cardAnnualFees={cardAnnualFees}
                cards={cards}
                bankAccounts={bankAccounts}
                toast={toast}
                financialConfig={financialConfig}
                setFinancialConfig={setFinancialConfig}
                aiProvider={aiProvider}
                aiModel={aiModel}
                setAiModel={setAiModel}
                personalRules={personalRules}
                setPersonalRules={setPersonalRules}
                persona={persona}
                instructionHash={instructionHash}
                setInstructionHash={(value: string | number | null) => setInstructionHash(value == null ? null : String(value))}
                db={inputFormDb}
                proEnabled={proEnabled}
                onConnectPlaid={handleConnectAccount}
                onBack={() => navTo(overlaySourceTab ?? "dashboard")}
              />
            </Suspense>
          </ErrorBoundary>
        </InteractiveStackPane>
      )}

      {tab === "results" && (
        <InteractiveStackPane
          swipe={overlaySwipeResults}
          scrollable
          underlay={overlaySourceTab === "history" ? historyUnderlay : undefined}
        >
          {loading ? (
            <StreamingView
              streamText={streamText}
              elapsed={elapsed}
              phase={auditLoadingPhase}
              isTest={isTest}
              modelName={getModel(aiProvider, aiModel)?.name ?? aiModel}
              onCancel={handleCancelAudit}
            />
          ) : activeAuditDraftView ? (
            <StreamingView
              streamText=""
              elapsed={0}
              isTest={false}
              modelName={getModel(aiProvider, aiModel)?.name ?? aiModel}
              title="Audit Interrupted"
              statusLabel="Recovered an interrupted audit session."
              helperText="The previous audit did not finish cleanly. Rerun the audit to generate a complete result."
              onCancel={() => {
                dismissRecoverableAuditDraft().catch(() => {});
                const target = resolveResultsBackTarget(resultsBackTarget);
                setResultsBackTarget(null);
                navTo(target);
              }}
            />
          ) : (
            <ErrorBoundary name="Results">
              <Suspense fallback={<TabFallback />}>
                <ResultsView
                  themeTick={themeTick}
                  audit={display}
                  moveChecks={displayMoveChecks}
                  onToggleMove={(index: number, item?: ParsedMoveItem, uncheckedOutcome?: MoveOutcome["status"]) => {
                    void toggleMove(index, item, uncheckedOutcome);
                  }}
                  onUpdateMoveAssignment={(index, patch) => {
                    void updateMoveAssignment(index, patch);
                  }}
                  onUpdateMoveOutcome={(index, status, patch) => {
                    void updateMoveOutcome(index, status, patch);
                  }}
                  streak={trendContextLength}
                  onBack={() => {
                    const target = resolveResultsBackTarget(resultsBackTarget);
                    setResultsBackTarget(null);
                    navTo(target);
                  }}
                />
              </Suspense>
            </ErrorBoundary>
          )}
        </InteractiveStackPane>
      )}

      {shouldMountHistory && (
        <InteractiveStackPane
          swipe={overlaySwipeHistory}
          scrollable
          gestureEnabled={tab === "history"}
          {...(tab !== "history" ? { containerStyle: HIDDEN_KEEP_ALIVE_PANE_STYLE } : {})}
        >
          <ErrorBoundary name="History">
            <Suspense fallback={<TabFallback />}>
              <HistoryTab
                toast={toast}
                proEnabled={proEnabled}
                themeTick={themeTick}
                onBack={() => navTo(overlaySourceTab ?? lastCenterTab.current)}
              />
            </Suspense>
          </ErrorBoundary>
        </InteractiveStackPane>
      )}

      {tab === "settings" && (
        <InteractiveStackPane
          swipe={overlaySwipeSettings}
          underlay={overlaySourceTab === "history" ? historyUnderlay : undefined}
          gestureEnabled={settingsCanDismiss}
        >
          <ErrorBoundary name="Settings">
            <Suspense fallback={<TabFallback />}>
              <SettingsTab
                onClear={clearAll}
                onFactoryReset={factoryReset}
                onClearDemoData={handleRefreshDashboard}
                proEnabled={proEnabled}
                onShowGuide={onShowGuide}
                onBack={() => {
                  if (setupReturnTab) {
                    navTo(setupReturnTab);
                    setSetupReturnTab(null);
                  } else {
                    navTo(overlaySourceTab ?? lastCenterTab.current);
                  }
                }}
                onCanDismissChange={setSettingsCanDismiss}
                {...settingsRefreshActions}
              />
            </Suspense>
          </ErrorBoundary>
        </InteractiveStackPane>
      )}
    </>
  );
}
