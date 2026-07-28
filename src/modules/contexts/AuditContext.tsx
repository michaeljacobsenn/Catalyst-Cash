import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from "react";
import type {
  AuditFormData,
  AuditRecord,
  CurrentDebtSnapshot,
  MoveCheckState,
  ParsedAudit,
  TrendContextEntry,
} from "../../types/index.js";
import { AUDIT_MOVE_AUTODETECT_STORAGE_KEY } from "../auditMoveDetectionStorageKey.js";
import { applyAuditHistoryRetention, normalizeAuditHistoryNextAction, normalizeAuditRecordNextAction } from "../auditPersistence.js";
import { evaluateBadges } from "../badges.js";
import { getActualSpendForLine } from "../budgetEngine.js";
import { computeStreak, getISOWeekNum } from "../dateHelpers.js";
import { generateStrategy, mergeSnapshotDebts } from "../engine.js";
import { haptic } from "../haptics.js";
import { log } from "../logger.js";
import { addMilestones, extractAuditMilestones, getMemoryBlock, loadMemory } from "../memory.js";
import {
  appendNetWorthSnapshot,
  buildNetWorthSnapshot,
  NET_WORTH_SNAPSHOT_LIMIT,
  NET_WORTH_SNAPSHOTS_KEY,
  shouldCaptureNetWorthSnapshot,
} from "../networth/networthSnapshots.js";
import { isLikelyAbortError, isLikelyProviderAvailabilityError, toUserFacingRequestError } from "../networkErrors.js";
import { readOnlineStatus } from "../onlineStatus.js";
import { getBackendProvider, getModelDisplayName, getOperationalFallbackModels, getProvider } from "../providers.js";
import { normalizeInvestmentBucket } from "../investmentHoldings.js";
import { buildScrubber } from "../scrubber.js";
import { getHistoryLimit, getOrCreateDeviceId, hasPaidProAccess, recordAuditUsage } from "../subscription.js";
import { buildDegradedParsedAudit, cyrb53, db, detectAuditDrift, parseAudit, parseCurrency, validateParsedAuditConsistency } from "../utils.js";
import { scheduleOverrunNotification } from "../notifications.js";
import { useToast, type ToastApi } from "../Toast.js";
import { useNavigation } from "./NavigationContext.js";
import { usePortfolio } from "./PortfolioContext.js";
import { usePlaidReconnectConnectionIds } from "../portfolio/usePlaidReconnectConnectionIds.js";
import { useBudget } from "./BudgetContext.js";
import { useSettings } from "./SettingsContext.js";
import { keepIdentityIfEqual } from "./stateIdentity.js";
import { hydrateStorageWithRetry } from "./storageHydration.js";
import { usePendingAuditConsent } from "./usePendingAuditConsent.js";
import {
  buildContributionAutoUpdates,
  hasCompletedAuditForSession,
  migrateHistory,
  matchesAuditRecord,
  removeAuditRecord,
  scrubPromptContext,
  type AuditDraftRecord,
} from "./auditHelpers.js";

interface AuditProviderProps {
  children: ReactNode;
}

function trackMissedRewardsAuditSection(
  parsed: ParsedAudit,
  proEnabled: boolean,
  testMode: boolean,
  getAuditMissedRewardsSection: (parsed: unknown) => { totalMissedValue: number; details: unknown[] } | null
) {
  if (testMode) return;
  const section = getAuditMissedRewardsSection(parsed as unknown as Record<string, unknown>);
  if (!section || section.totalMissedValue <= 0) return;
  void import("../funnelAnalytics.js").then(({ trackInteraction }) => trackInteraction("missed_rewards_audit_section_generated", {
    surface: "weekly_audit",
    tier: proEnabled ? "pro" : "free",
    hasAmount: true,
    detailCount: section.details.length,
  })).catch(() => false);
}

interface PromptChatContext {
  summary?: string;
  recent: Array<{ role: string; content: string; ts?: number }>;
}

interface WidgetBridgeApi {
  updateWidgetData: (payload: {
    healthScore?: number | null;
    healthLabel?: string | null;
    netWorth?: number | null;
    weeklyMoves?: number;
    weeklyMovesTotal?: number;
    streak?: number;
    lastAuditDate?: string | null;
  }) => Promise<boolean>;
}

interface NavigationViewingEvent extends Event {
  detail: AuditRecord | null;
}

interface NavigationHistoryState {
  viewingTs?: string | null;
}

const AUDIT_STORAGE_KEYS_TO_CLEAR = [
  "audit-history",
  "current-audit",
  "move-states",
  AUDIT_MOVE_AUTODETECT_STORAGE_KEY,
  "trend-context",
  "audit-draft",
  "instruction-hash",
  NET_WORTH_SNAPSHOTS_KEY,
] as const;

interface AuditContextValue {
  current: AuditRecord | null;
  setCurrent: Dispatch<SetStateAction<AuditRecord | null>>;
  history: AuditRecord[];
  setHistory: Dispatch<SetStateAction<AuditRecord[]>>;
  moveChecks: MoveCheckState;
  setMoveChecks: Dispatch<SetStateAction<MoveCheckState>>;
  loading: boolean;
  setLoading: Dispatch<SetStateAction<boolean>>;
  error: string | null;
  setError: Dispatch<SetStateAction<string | null>>;
  useStreaming: boolean;
  setUseStreaming: Dispatch<SetStateAction<boolean>>;
  streamText: string;
  setStreamText: Dispatch<SetStateAction<string>>;
  elapsed: number;
  setElapsed: Dispatch<SetStateAction<number>>;
  auditLoadingPhase: "bundling" | "connecting" | "analysis" | "moves" | "finalize" | "complete";
  viewing: AuditRecord | null;
  setViewing: Dispatch<SetStateAction<AuditRecord | null>>;
  trendContext: TrendContextEntry[];
  setTrendContext: Dispatch<SetStateAction<TrendContextEntry[]>>;
  instructionHash: string | null;
  setInstructionHash: Dispatch<SetStateAction<string | null>>;
  handleSubmit: (msg: string, formData: AuditFormData, testMode?: boolean) => Promise<void>;
  resumePendingAuditAfterConsent: () => Promise<boolean>;
  cancelPendingAuditAfterConsent: () => void;
  handleCancelAudit: () => void;
  abortActiveAudit: (reason?: string) => void;
  clearAll: () => Promise<void>;
  factoryReset: () => Promise<void>;
  deleteHistoryItem: (auditToDelete: AuditRecord) => void;
  isAuditReady: boolean;
  isTest: boolean;
  historyLimit: number;
  recoverableAuditDraft: AuditDraftRecord | null;
  activeAuditDraftView: AuditDraftRecord | null;
  checkRecoverableAuditDraft: () => Promise<AuditDraftRecord | null>;
  markRecoverableAuditDraftPrompted: (sessionTs?: string | null) => Promise<void>;
  openRecoverableAuditDraft: () => void;
  dismissRecoverableAuditDraft: () => Promise<void>;
  rehydrateAudit: () => Promise<void>;
  quota?: unknown;
}

const AuditContext = createContext<AuditContextValue | null>(null);
const REFERRAL_SHARE_NUDGE_KEY = "referral-share-nudge-ts";
let auditApiModulePromise: Promise<typeof import("../api.js")> | null = null;

function loadAuditApiModule() {
  auditApiModulePromise ||= import("../api.js");
  return auditApiModulePromise;
}

function buildRetainedAuditHistory(audit: AuditRecord, existingHistory: AuditRecord[]): AuditRecord[] {
  return applyAuditHistoryRetention([audit, ...existingHistory]) as AuditRecord[];
}

export function AuditProvider({ children }: AuditProviderProps) {
  const {
    apiKey,
    aiProvider,
    aiModel,
    persona,
    financialConfig,
    setFinancialConfig,
    personalRules,
    aiConsent,
    setShowAiConsent,
    setAiModel,
  } = useSettings();

  const { cards, renewals, cardAnnualFees, bankAccounts, setBadges } = usePortfolio();
  // Same reconnect-aware balance basis the Credit Utilization widget and the chat
  // brief use, so the audit's utilization-if-closed math matches every other surface.
  const reconnectConnectionIds = usePlaidReconnectConnectionIds(cards);
  const { lines: budgetLines, cycleIncome } = useBudget();
  const { navTo, onboardingComplete } = useNavigation();

  const [current, setCurrent] = useState<AuditRecord | null>(null);
  const [history, setHistory] = useState<AuditRecord[]>([]);
  const [moveChecks, setMoveChecks] = useState<MoveCheckState>({});
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [useStreaming, setUseStreaming] = useState<boolean>(true);
  const [streamText, setStreamText] = useState<string>("");
  const [elapsed, setElapsed] = useState<number>(0);
  const [auditLoadingPhase, setAuditLoadingPhase] = useState<"bundling" | "connecting" | "analysis" | "moves" | "finalize" | "complete">("bundling");
  const [historyLimit, setHistoryLimit] = useState<number>(Infinity);
  const [viewing, setViewing] = useState<AuditRecord | null>(null);
  const [trendContext, setTrendContext] = useState<TrendContextEntry[]>([]);
  const [instructionHash, setInstructionHash] = useState<string | null>(null);
  const [isTest, setIsTest] = useState<boolean>(false);
  const [recoverableAuditDraft, setRecoverableAuditDraft] = useState<AuditDraftRecord | null>(null);
  const [activeAuditDraftView, setActiveAuditDraftView] = useState<AuditDraftRecord | null>(null);
  const toast = useToast() as ToastApi;
  const [isAuditReady, setIsAuditReady] = useState<boolean>(false);
  const pendingConsent = usePendingAuditConsent<AuditFormData>();

  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const activeAuditSessionTsRef = useRef<string | null>(null);
  const auditRawRef = useRef<string>("");
  const auditAbortReasonRef = useRef<string | null>(null);
  const currentRef = useRef<AuditRecord | null>(current);
  const historyRef = useRef<AuditRecord[]>(history);

  useEffect(() => {
    currentRef.current = current;
  }, [current]);

  useEffect(() => {
    historyRef.current = history;
  }, [history]);

  useEffect(() => {
    getHistoryLimit()
      .then((limit: number) => setHistoryLimit(limit))
      .catch(() => setHistoryLimit(Infinity));
  }, []);

  const rehydrateAudit = useCallback(async (): Promise<void> => {
    try {
      // Do not clear current/history/moveChecks/trendContext here: foreground
      // rehydrates re-run this while the dashboard is visible, and a
      // clear-then-reload cycle blanks audit-derived content until the async
      // reload lands. Loaded values are published unconditionally below with
      // identity preserved when the content is unchanged.
      setError(null);
      setStreamText("");
      setElapsed(0);
      setViewing(null);
      setRecoverableAuditDraft(null);
      setActiveAuditDraftView(null);

      const [hist, moves, cur, streamingMode, instHash, savedTrend] = (await Promise.all([
        db.get("audit-history"),
        db.get("move-states"),
        db.get("current-audit"),
        db.get("use-streaming"),
        db.get("instruction-hash"),
        db.get("trend-context"),
      ])) as [
        AuditRecord[] | null,
        MoveCheckState | null,
        AuditRecord | null,
        boolean | null,
        string | null,
        TrendContextEntry[] | null,
      ];
      const normalizedStoredHistory = normalizeAuditHistoryNextAction(hist) as AuditRecord[] | null;
      const normalizedStoredCurrent = normalizeAuditRecordNextAction(cur) as AuditRecord | null;
      const retainedStoredHistory = applyAuditHistoryRetention(normalizedStoredHistory) as AuditRecord[];
      const migratedHistory =
        migrateHistory(retainedStoredHistory, async (nextHistory) => {
          await db.set("audit-history", applyAuditHistoryRetention(nextHistory));
        }) || [];

      if (normalizedStoredHistory && retainedStoredHistory.length !== normalizedStoredHistory.length) {
        await db.set("audit-history", migratedHistory);
      }
      setHistory((previous) => keepIdentityIfEqual(previous, normalizedStoredHistory ? migratedHistory : []));
      setMoveChecks((previous) => keepIdentityIfEqual(previous, moves || {}));
      setCurrent((previous) => keepIdentityIfEqual(previous, normalizedStoredCurrent ?? null));
      setUseStreaming(streamingMode !== null ? streamingMode : true);
      setInstructionHash(instHash || null);
      setTrendContext((previous) => keepIdentityIfEqual(previous, savedTrend || []));
      const storedDraft = (await db.get("audit-draft")) as AuditDraftRecord | null;
      const completedForSession = hasCompletedAuditForSession(storedDraft, normalizedStoredCurrent, migratedHistory);
      if (storedDraft?.sessionTs && storedDraft.raw?.trim() && !completedForSession) {
        setRecoverableAuditDraft(storedDraft);
      } else if (storedDraft) {
        await db.del("audit-draft");
      }
    } catch (initError: unknown) {
      log.error("audit", "Audit context init error", { error: initError });
      throw initError;
    }
  }, []);

  useEffect(() => {
    const initAudit = async (): Promise<void> => {
      try {
        await hydrateStorageWithRetry(rehydrateAudit);
        setIsAuditReady(true);
      } catch (error) {
        log.error("audit", "Audit state remained unavailable after hydration retries", { error });
      }
    };
    void initAudit();
  }, [rehydrateAudit]);

  useEffect(() => {
    if (isAuditReady && onboardingComplete) db.set("use-streaming", useStreaming);
  }, [useStreaming, isAuditReady, onboardingComplete]);

  useEffect(() => {
    const handleNavEvent = (event: Event): void => {
      setViewing((event as NavigationViewingEvent).detail);
    };
    window.addEventListener("app-nav-viewing", handleNavEvent);

    const onPopState = (event: PopStateEvent): void => {
      const state = event.state as NavigationHistoryState | null;
      if (state && state.viewingTs !== undefined) {
        if (state.viewingTs === null) {
          setViewing(null);
        } else {
          setHistory((prev) => {
            const audit = prev.find((item) => item.ts === state.viewingTs);
            if (audit) setViewing(audit);
            return prev;
          });
        }
      }
    };
    window.addEventListener("popstate", onPopState);
    return () => {
      window.removeEventListener("app-nav-viewing", handleNavEvent);
      window.removeEventListener("popstate", onPopState);
    };
  }, []);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const persistAuditDraft = useCallback(async (draft: AuditDraftRecord | null): Promise<void> => {
    if (!draft || !draft.sessionTs || !draft.raw?.trim()) return;
    await db.set("audit-draft", draft);
    setRecoverableAuditDraft(draft);
  }, []);

  const clearAuditDraft = useCallback(async (): Promise<void> => {
    await db.del("audit-draft");
    setRecoverableAuditDraft(null);
    setActiveAuditDraftView(null);
  }, []);

  const checkRecoverableAuditDraft = useCallback(async (): Promise<AuditDraftRecord | null> => {
    const storedDraft = (await db.get("audit-draft")) as AuditDraftRecord | null;
    if (!storedDraft?.sessionTs || !storedDraft?.raw?.trim()) {
      setRecoverableAuditDraft(null);
      return null;
    }

    if (hasCompletedAuditForSession(storedDraft, current, history)) {
      await db.del("audit-draft");
      setRecoverableAuditDraft(null);
      return null;
    }

    setRecoverableAuditDraft(storedDraft);
    return storedDraft;
  }, [current, history]);

  const markRecoverableAuditDraftPrompted = useCallback(async (sessionTs?: string | null): Promise<void> => {
    if (!sessionTs) return;
    const storedDraft = (await db.get("audit-draft")) as AuditDraftRecord | null;
    if (!storedDraft?.sessionTs || storedDraft.sessionTs !== sessionTs || storedDraft.promptSurfacedAt) return;

    const nextDraft: AuditDraftRecord = {
      ...storedDraft,
      promptSurfacedAt: new Date().toISOString(),
    };
    await db.set("audit-draft", nextDraft);
    setRecoverableAuditDraft((currentDraft) =>
      currentDraft?.sessionTs === sessionTs ? nextDraft : currentDraft
    );
    setActiveAuditDraftView((currentDraft) =>
      currentDraft?.sessionTs === sessionTs ? nextDraft : currentDraft
    );
  }, []);

  const openRecoverableAuditDraft = useCallback((): void => {
    if (!recoverableAuditDraft) return;
    setActiveAuditDraftView(recoverableAuditDraft);
    setStreamText("");
    setError("Recovered an interrupted audit session. Rerun the audit to generate a complete result.");
  }, [recoverableAuditDraft]);

  const dismissRecoverableAuditDraft = useCallback(async (): Promise<void> => {
    await clearAuditDraft();
  }, [clearAuditDraft]);

  const maybeShowReferralShareNudge = useCallback(async (realAuditCount: number): Promise<void> => {
    if (realAuditCount !== 3) return;
    const alreadyNudged = await db.get(REFERRAL_SHARE_NUDGE_KEY);
    if (alreadyNudged) return;

    await db.set(REFERRAL_SHARE_NUDGE_KEY, new Date().toISOString());
    toast.info("Three audits in. If Catalyst is helping, share your referral link for a free month of Pro.", {
      duration: 7000,
      action: {
        label: "Share",
        fn: () => {
          void import("../referral.js")
            .then((mod) => mod.shareReferralLink())
            .catch(() => {});
        },
      },
    });
  }, [toast]);

  const executeSubmit = useCallback(
    async (msg: string, formData: AuditFormData, testMode = false, consentGranted = false) => {
      const trimmedApiKey = typeof apiKey === "string" ? apiKey.trim() : "";
      const provider = getProvider(aiProvider) as { isBackend?: boolean; supportsStreaming?: boolean };
      const isBackendMode = !!provider.isBackend;
      if (!isBackendMode && !trimmedApiKey) {
        toast.error("Set your API key in Settings first.");
        navTo("settings");
        return;
      }
      if (!aiConsent && !consentGranted) {
        pendingConsent.queuePendingSubmission({ message: msg, formData, testMode });
        setShowAiConsent(true);
        return;
      }
      if (!readOnlineStatus()) {
        toast.error("You're offline.");
        return;
      }
      setIsTest(testMode);
      setLoading(true);
      setError(null);
      navTo("results");
      setStreamText("");
      setActiveAuditDraftView(null);
      setElapsed(0);
      setAuditLoadingPhase("bundling");
      timerRef.current = setInterval(() => setElapsed((seconds) => seconds + 1), 1000);
      const controller = new AbortController();
      abortRef.current = controller;
      const auditSessionTs = new Date().toISOString();
      activeAuditSessionTsRef.current = auditSessionTs;
      auditRawRef.current = "";
      auditAbortReasonRef.current = null;

      let nextHistory: AuditRecord[];
      let raw = "";
      let computedStrategy: ReturnType<typeof generateStrategy> | null = null;
      let promptRenewals: typeof renewals = [...renewals, ...cardAnnualFees];
      let strategyCards = cards;
      let scrubber: { scrub: (input: string) => string; unscrub: (input: string) => string } | null = null;
      let deviceId: string | null = null;
      let resolvedAuditModel = aiModel;
      let availabilityFallbackModel: string | null = null;
      let rewardDecisionPromptContext: unknown = null;
      let rewardDecisionContext: Awaited<ReturnType<typeof import("../rewardsDecisionContext.js").loadRewardDecisionContext>> | null = null;
      let cardRetentionReview: ReturnType<typeof import("../cardRetentionReview.js").buildCardRetentionReview> | null = null;
      let auditDecisionContext: ReturnType<typeof import("./auditDecisionContext.js").buildAuditDecisionContext> | null = null;
      const auditDecisionPayload = () => ({ decisionSnapshot: auditDecisionContext?.decisionSnapshot ?? null, deterministicScenarios: auditDecisionContext?.deterministicScenarios ?? null });
      let auditMissedRewardsHelpers: Awaited<typeof import("../auditMissedRewards.js")> | null = null;
      const loadAuditMissedRewardsHelpers = async () => {
        auditMissedRewardsHelpers = auditMissedRewardsHelpers || await import("../auditMissedRewards.js");
        return auditMissedRewardsHelpers;
      };
      let auditProEnabled = false;

      try {
        const { callAudit, consumeLastAuditLogId, reportAuditLogOutcome, streamAudit } = await loadAuditApiModule();
        // Structured audits are parsed as strict JSON after the call completes.
        // Streaming improves chat UX, but it increases the risk of partial or
        // malformed audit payloads if a provider emits incomplete SSE chunks.
        // Keep audits on the reliable non-streaming path.
        const useStream = false;
          promptRenewals = [...renewals, ...cardAnnualFees];

          strategyCards = mergeSnapshotDebts(
            cards || [],
            (formData?.debts || []) as never[],
            financialConfig?.defaultAPR || 0,
            { authoritativeSnapshot: Array.isArray(formData?.debts) && formData.debts.length > 0 }
          ) as typeof cards;
          computedStrategy = generateStrategy(financialConfig, {
            checkingBalance: parseFloat(String(formData.checking || 0)),
            savingsTotal: parseFloat(String(formData.savings || 0)),
            cards: strategyCards,
            renewals: promptRenewals,
            snapshotDate: formData.date,
          });

          const [chatSummary, chatHistory] = (await Promise.all([db.get("ai-chat-summary"), db.get("ai-chat-history")])) as [
            { text?: string } | null,
            Array<{ role: string; content: string; ts?: number }> | null,
          ];

          let chatContext: PromptChatContext | null = null;
          if (chatSummary?.text || chatHistory?.length) {
            const historyArray = Array.isArray(chatHistory) ? chatHistory : [];
            const recent = historyArray.filter((message) => Date.now() - (message.ts || 0) < 24 * 60 * 60 * 1000).slice(-10);
            chatContext = chatSummary?.text ? { summary: chatSummary.text, recent } : { recent };
          }

          scrubber = buildScrubber(cards, promptRenewals, financialConfig, formData) as {
            scrub: (input: string) => string;
            unscrub: (input: string) => string;
          };

          const memory = (await loadMemory().catch(() => ({ facts: [], milestones: [] }))) as {
            facts: unknown[];
            milestones: unknown[];
          };
          const memBlock = getMemoryBlock(memory);
          const { buildRewardDecisionPromptContext, loadRewardDecisionContext } = await import("../rewardsDecisionContext.js");
          rewardDecisionContext = await loadRewardDecisionContext({
            cards: strategyCards,
            customValuations: financialConfig?.customValuations || {},
            includeLoyaltyPointsEstimate: Boolean(financialConfig?.includeLoyaltyPointsInNetWorth),
          })
            .catch((error) => {
              log.warn("audit", "Failed to load rewards decision context", { error });
              return null;
            });
          rewardDecisionPromptContext = rewardDecisionContext
            ? buildRewardDecisionPromptContext(rewardDecisionContext)
            : null;

          // Native keep/downgrade/close verdicts, now including ledger-derived
          // recent use so a dormant fee card is distinguishable from a used one.
          // Imported lazily: this only runs on an audit submit, and a static import
          // pulls it into the shell boot chunk.
          const { buildAuditCardRetentionReview } = await import("./auditCardRetention.js");
          cardRetentionReview = await buildAuditCardRetentionReview({
            cards: strategyCards,
            customValuations: financialConfig?.customValuations || {},
            reconnectConnectionIds,
            snapshotDate: formData?.date,
            currencyCode: financialConfig?.currencyCode || null,
          }).catch((error) => {
            log.warn("audit", "Failed to build card retention review", { error });
            return null;
          });

          const { buildAuditDecisionContext } = await import("./auditDecisionContext.js");
          auditDecisionContext = buildAuditDecisionContext({
            formData,
            financialConfig,
            cards: strategyCards,
            bankAccounts,
            renewals: promptRenewals,
            computedStrategy,
            reconnectConnectionIds,
            generatedAt: auditSessionTs,
          });

          const activeScrubber = scrubber;
          const historyKey = `api-history-${aiProvider || "gemini"}`;
          const hashKey = `api-history-hash-${aiProvider || "gemini"}`;
          let apiHistory = ((await db.get(historyKey)) as Array<{ role: string; content: string }> | null) || [];
          const buildRequestStateForModel = (modelId: string) => {
            const promptProviderId = provider.isBackend
              ? getBackendProvider(modelId)
              : (aiProvider || "gemini");
            const liveContext = scrubPromptContext(
              {
                providerId: promptProviderId,
                financialConfig,
                cards: strategyCards,
                bankAccounts,
                renewals: promptRenewals,
                personalRules: personalRules || "",
                trendContext,
                persona,
                computedStrategy: computedStrategy || undefined,
                chatContext,
                memoryBlock: memBlock,
                rewardDecisionContext: rewardDecisionPromptContext,
                cardRetentionReview,
                ...auditDecisionPayload(),
                aiConsent,
                // ── Paycheck CFO Budget ──────────────────────────────
                // Budget lines from the user's paycheck-cycle budget.
                // Each line: { name, amount (per cycle $), bucket, icon }.
                // cycleIncome is take-home per paycheck.
                // Audit category totals in parsed.categories are MONTHLY.
                budgetContext: budgetLines.length > 0 ? (() => {
                  const freq = financialConfig.payFrequency || "bi-weekly";
                  const paychecksPerMonth = freq === "weekly" ? 52 / 12 : freq === "bi-weekly" ? 26 / 12 : freq === "semi-monthly" ? 2 : 1; // exact cycles, matches budgetEngine
                  return {
                    cycleIncome,
                    payFrequency: freq,
                    paychecksPerMonth: Math.round(paychecksPerMonth * 100) / 100,
                    lines: budgetLines.map(l => ({
                      name: l.name,
                      bucket: l.bucket,
                      perCycleTarget: l.amount,
                    })),
                  };
                })() : null,
              },
              activeScrubber.scrub
            );

            const normalizedHistory =
              promptProviderId === "gemini"
                ? apiHistory.map((message) => ({
                    role: message.role === "assistant" ? "model" : "user",
                    parts: [{ text: activeScrubber.scrub(message.content) }],
                  }))
                : apiHistory.map((message) => ({ ...message, content: activeScrubber.scrub(message.content) }));

            return {
              promptProviderId,
              liveContext,
              historyForProvider: normalizedHistory,
              scrubbedMsg: activeScrubber.scrub(msg),
            };
          };
          const initialRequestState = buildRequestStateForModel(aiModel);
          const liveHash = cyrb53(JSON.stringify(initialRequestState.liveContext)).toString();
          const lastHash = (await db.get(hashKey)) as string | null;
          if (lastHash !== liveHash) {
            apiHistory = [];
            await db.set(hashKey, liveHash);
            setInstructionHash(liveHash);
            db.set("instruction-hash", liveHash);
          }

          if (apiHistory.length > 6) apiHistory = apiHistory.slice(-6);

          const executeAuditRequest = async (modelId: string) => {
            const requestState = buildRequestStateForModel(modelId);
            let nextRaw = "";
            setAuditLoadingPhase("connecting");
            if (useStream) {
              setStreamText("");
              for await (const chunk of streamAudit(
                trimmedApiKey,
                requestState.scrubbedMsg,
                aiProvider,
                modelId,
                requestState.liveContext,
                requestState.historyForProvider,
                deviceId,
                controller.signal
              )) {
                nextRaw += chunk;
                auditRawRef.current = nextRaw;
                setStreamText(activeScrubber.unscrub(nextRaw));
              }
            } else {
              nextRaw = (await callAudit(
                trimmedApiKey,
                requestState.scrubbedMsg,
                aiProvider,
                modelId,
                requestState.liveContext,
                requestState.historyForProvider,
                deviceId
              )) as string;
              auditRawRef.current = nextRaw;
            }

            return {
              raw: nextRaw,
              liveContext: requestState.liveContext,
              historyForProvider: requestState.historyForProvider,
            };
          };

          deviceId = await getOrCreateDeviceId();
          auditProEnabled = await hasPaidProAccess().catch(() => false);
          const canUseAlternateModel = auditProEnabled;

          try {
            const primaryResult = await executeAuditRequest(aiModel);
            raw = primaryResult.raw;
            resolvedAuditModel = aiModel;
          } catch (requestError) {
            let recovered = false;
            if (canUseAlternateModel && isLikelyProviderAvailabilityError(requestError)) {
              const fallbackModels = getOperationalFallbackModels(aiModel);
              for (const fallbackModel of fallbackModels) {
                try {
                  const fallbackResult = await executeAuditRequest(fallbackModel);
                  raw = fallbackResult.raw;
                  resolvedAuditModel = fallbackModel;
                  availabilityFallbackModel = fallbackModel;
                  (setAiModel as (m: string) => void)(fallbackModel);
                  recovered = true;
                  break;
                } catch (fallbackError) {
                  log.warn("audit", "Alternate audit model recovery failed", {
                    model: resolvedAuditModel,
                    fallbackModel,
                    error: fallbackError instanceof Error ? fallbackError.message : String(fallbackError),
                  });
                }
              }
            }
            if (!recovered) {
              throw requestError;
            }
          }

          raw = activeScrubber.unscrub(raw);
          auditRawRef.current = raw;
          setAuditLoadingPhase("analysis");
          const newApiHistory = [...apiHistory, { role: "user", content: msg }, { role: "assistant", content: raw }];
          await db.set(historyKey, newApiHistory.slice(-8));

        let parsed = null as ParsedAudit | null;
        const primaryAuditLogId = consumeLastAuditLogId();
        let retryAuditLogId: string | null = null;
        let hitDegradedFallback = false;
        const deterministicComputedStrategy = (computedStrategy || {}) as Record<string, unknown>;
        const includedInvestmentKeys = new Set(
          Array.isArray(formData?.includedInvestmentKeys)
            ? formData.includedInvestmentKeys.map((key) => normalizeInvestmentBucket(key) || String(key || ""))
            : []
        );
        const hasExplicitInvestmentSelection = formData?.investmentSelectionMode === "audit-setup";
        try {
          parsed = parseAudit(raw) as ParsedAudit | null;

          if (!parsed && computedStrategy && scrubber && deviceId) {
            log.warn("audit", "Primary parse failed; retrying with critical-field prompt");
            await reportAuditLogOutcome(primaryAuditLogId, false, false);
            const retryRaw = await callAudit(
              trimmedApiKey,
              scrubber.scrub(msg),
              aiProvider,
              resolvedAuditModel,
              scrubPromptContext(
                {
                  variant: "critical-retry",
                  financialConfig,
                  computedStrategy: deterministicComputedStrategy,
                  formData,
                  rewardDecisionContext: rewardDecisionPromptContext,
                  cardRetentionReview,
                  ...auditDecisionPayload(),
                  aiConsent,
                },
                scrubber.scrub
              ),
              [],
              deviceId
            );
            raw = scrubber.unscrub(String(retryRaw || ""));
            setStreamText(raw);
            retryAuditLogId = consumeLastAuditLogId();
            parsed = parseAudit(raw) as ParsedAudit | null;
          }

          if (!parsed) {
            hitDegradedFallback = true;
            parsed = buildDegradedParsedAudit({
              raw,
              reason: "Model narrative did not return. This briefing uses native cash math.",
              retryAttempted: true,
              computedStrategy: deterministicComputedStrategy,
              financialConfig,
              formData,
              renewals: promptRenewals,
              cards: strategyCards,
              personalRules,
            }) as ParsedAudit;
          }

          if (!parsed) {
            await reportAuditLogOutcome(retryAuditLogId || primaryAuditLogId, false, false, {
              confidence: "low",
            });
            throw new Error("Model output was not valid audit JSON. Please retry.");
          }
        } catch (parsePipelineError) {
          log.warn("audit", "Audit parse pipeline failed; falling back to deterministic briefing", { error: parsePipelineError });
          hitDegradedFallback = true;
          parsed = buildDegradedParsedAudit({
            raw,
            reason: "Model narrative did not return. This briefing uses native cash math.",
            retryAttempted: true,
            computedStrategy: deterministicComputedStrategy,
            financialConfig,
            formData,
            renewals: promptRenewals,
            cards: strategyCards,
            personalRules,
          }) as ParsedAudit;
        }
        const pendingChargesTotal = Array.isArray(formData?.pendingCharges)
          ? formData.pendingCharges.reduce((sum, charge) => sum + (parseCurrency(charge?.amount) || 0), 0)
          : 0;
        const explicitDebtSnapshotTotal =
          Array.isArray(formData?.debts) && formData.debts.length > 0
            ? formData.debts.reduce(
                (sum, debt) => sum + (parseCurrency(debt?.balance || debt?.amount) || 0),
                0
              )
            : null;
        const dashboardAnchors = {
          checking: parseCurrency(formData?.checking) || 0,
          vault: (parseCurrency(formData?.savings) || 0) + (parseCurrency(formData?.ally) || 0),
          pending: pendingChargesTotal,
          debts: explicitDebtSnapshotTotal ?? computedStrategy?.auditSignals?.debt?.total ?? 0,
          available: computedStrategy?.operationalSurplus ?? null,
        };
        const plaidBucketTotal = (bucket: string) =>
          (Array.isArray(financialConfig?.plaidInvestments) ? financialConfig.plaidInvestments : [])
            .filter((account) => normalizeInvestmentBucket(account?.bucket) === bucket)
            .reduce((sum, account) => sum + (Number(account?._plaidBalance) || 0), 0);
        const submittedInvestmentBucketTotal = (bucket: string) =>
          (Array.isArray(formData?.investments) ? formData.investments : [])
            .filter((investment) => normalizeInvestmentBucket(investment?.bucket) === bucket)
            .reduce((sum, investment) => sum + (parseCurrency(investment?.amount) || 0), 0);
        const hasExplicitMoneyValue = (value: unknown) => String(value ?? "").trim() !== "";
        const pickInvestmentAnchor = (fieldKey: string, formValue: unknown, plaidBucket: string, configValue: unknown) => {
          if (hasExplicitInvestmentSelection && !includedInvestmentKeys.has(fieldKey)) return 0;
          if (includedInvestmentKeys.size > 0 && !includedInvestmentKeys.has(fieldKey)) return 0;
          if (hasExplicitMoneyValue(formValue)) return parseCurrency(formValue) || 0;
          const submittedInvestmentTotal = submittedInvestmentBucketTotal(plaidBucket);
          if (submittedInvestmentTotal > 0) return submittedInvestmentTotal;
          const livePlaid = plaidBucketTotal(plaidBucket);
          if (livePlaid > 0) return livePlaid;
          return Number(configValue || 0) || 0;
        };
        const investmentSnapshot = formData?.investmentSnapshot || {};
        const investmentAnchorBalance =
          [
            pickInvestmentAnchor("brokerage", investmentSnapshot?.brokerage ?? formData?.brokerage, "brokerage", financialConfig?.investmentBrokerage),
            pickInvestmentAnchor("roth", investmentSnapshot?.roth ?? formData?.roth, "roth", financialConfig?.investmentRoth),
            pickInvestmentAnchor("k401", investmentSnapshot?.k401Balance ?? formData?.k401Balance, "k401", financialConfig?.k401Balance),
            pickInvestmentAnchor("hsa", investmentSnapshot?.hsaBalance, "hsa", 0),
            pickInvestmentAnchor("crypto", investmentSnapshot?.cryptoValue, "crypto", 0),
          ].reduce((sum, value) => sum + value, 0);

        try {
          parsed = validateParsedAuditConsistency(parsed, {
          operationalSurplus: computedStrategy?.operationalSurplus ?? null,
          nativeScore: computedStrategy?.auditSignals?.nativeScore?.score ?? null,
          nativeRiskFlags: computedStrategy?.auditSignals?.riskFlags ?? [],
          dashboardAnchors,
          cards: strategyCards,
          renewals: promptRenewals,
          formData,
          computedStrategy,
          ...auditDecisionPayload(),
          personalRules,
          investmentAnchors: investmentAnchorBalance > 0
            ? {
                balance: investmentAnchorBalance,
                asOf: formData?.date || financialConfig?.investmentsAsOfDate || null,
                gateStatus: null,
                netWorth: parsed?.netWorth ?? null,
              }
            : null,
          }) as ParsedAudit;
        } catch (validationError) {
          log.warn("audit", "Audit validation failed; rebuilding deterministic fallback", { error: validationError });
          hitDegradedFallback = true;
          parsed = validateParsedAuditConsistency(
            buildDegradedParsedAudit({
              raw,
              reason: "Model narrative did not return. This briefing uses native cash math.",
              retryAttempted: true,
              computedStrategy: deterministicComputedStrategy,
              financialConfig,
              formData,
              renewals: promptRenewals,
              cards: strategyCards,
              personalRules,
            }) as ParsedAudit,
            {
              operationalSurplus: computedStrategy?.operationalSurplus ?? null,
              nativeScore: computedStrategy?.auditSignals?.nativeScore?.score ?? null,
              nativeRiskFlags: computedStrategy?.auditSignals?.riskFlags ?? [],
              dashboardAnchors,
              cards: strategyCards,
              renewals: promptRenewals,
              formData,
              computedStrategy,
              ...auditDecisionPayload(),
              personalRules,
              investmentAnchors: investmentAnchorBalance > 0
                ? {
                    balance: investmentAnchorBalance,
                    asOf: formData?.date || financialConfig?.investmentsAsOfDate || null,
                    gateStatus: null,
                    netWorth: null,
                  }
                : null,
            }
          ) as ParsedAudit;
        }
        const { attachMissedRewardsToParsedAudit, getAuditMissedRewardsSection } = await loadAuditMissedRewardsHelpers();
        parsed = attachMissedRewardsToParsedAudit(parsed as unknown as Record<string, unknown>, rewardDecisionContext?.missedRewards, {
          proEnabled: auditProEnabled,
        }) as unknown as ParsedAudit;
        trackMissedRewardsAuditSection(parsed, auditProEnabled, testMode, getAuditMissedRewardsSection);
        const previousComparableAudit = history.find((audit) => {
          if (!audit?.ts || audit.isTest) return false;
          const ageMs = Date.now() - Date.parse(audit.ts);
          return Number.isFinite(ageMs) && ageMs >= 0 && ageMs <= 7 * 24 * 60 * 60 * 1000;
        }) || null;
        const drift = detectAuditDrift(previousComparableAudit?.parsed || null, parsed);
        const nativeScoreDelta =
          parsed?.consistency?.nativeScoreAnchor != null
            ? Math.abs(Number(parsed?.consistency?.nativeScoreDelta || 0))
            : null;
        const confidence =
          nativeScoreDelta == null ? "medium" : nativeScoreDelta > 5 ? "low" : nativeScoreDelta <= 2 ? "high" : "medium";
        await reportAuditLogOutcome(retryAuditLogId || primaryAuditLogId, !hitDegradedFallback, hitDegradedFallback, {
          driftWarning: drift.driftDetected,
          driftDetails: drift.reasons,
          confidence,
        });
        setAuditLoadingPhase("moves");
        await new Promise((resolve) => setTimeout(resolve, 240));

        const audit = normalizeAuditRecordNextAction({
          date: formData.date,
          ts: auditSessionTs,
          form: formData,
          parsed,
          isTest: testMode,
          moveChecks: {},
        }) as AuditRecord;
        await clearAuditDraft().catch((error) => {
          log.warn("audit", "Failed to clear recoverable draft after successful parse", { error });
        });

        if (testMode) {
          setViewing(audit);
          nextHistory = buildRetainedAuditHistory(audit, history);
          setHistory(nextHistory);
          await db.set("audit-history", nextHistory).catch((error) => {
            log.warn("audit", "Failed to persist test audit history", { error });
          });
        } else {
          if (parsed.mode !== "DEGRADED") {
            const contributionUpdates = buildContributionAutoUpdates(parsed, raw, financialConfig);
            if (contributionUpdates) {
              setFinancialConfig((prev) => ({ ...prev, ...contributionUpdates }));
            }
          }
          setCurrent(audit);
          setMoveChecks({});
          setViewing(null);
          nextHistory = buildRetainedAuditHistory(audit, history);
          setHistory(nextHistory);

          const trendEntry: TrendContextEntry = {
            week: getISOWeekNum(formData.date),
            date: formData.date,
            checking: String(formData.checking || "0"),
            vault: String((parseCurrency(formData.savings) || 0) + (parseCurrency(formData.ally) || 0)),
            totalDebt:
              formData.debts?.reduce((sum, debt) => sum + (parseFloat(String(debt.balance)) || 0), 0).toFixed(0) || "0",
            score: parsed.healthScore?.score || null,
            status: parsed.status || "UNKNOWN",
          };
          setTrendContext((prev) => {
            const next = [...prev, trendEntry].slice(-12);
            db.set("trend-context", next).catch((error) => {
              log.warn("audit", "Failed to persist trend context", { error });
            });
            return next;
          });

          if (shouldCaptureNetWorthSnapshot(testMode)) {
            try {
              const snapshot = buildNetWorthSnapshot({
                ts: auditSessionTs,
                date: formData.date,
                parsedNetWorth: parsed.netWorth,
                checking: dashboardAnchors.checking,
                vault: dashboardAnchors.vault,
                investments: investmentAnchorBalance,
                debts: dashboardAnchors.debts,
                loyaltyEstimate: rewardDecisionContext?.loyaltyEstimate,
              });
              const existingSnapshots = await db.get(NET_WORTH_SNAPSHOTS_KEY);
              await db.set(
                NET_WORTH_SNAPSHOTS_KEY,
                appendNetWorthSnapshot(existingSnapshots, snapshot, { maxPoints: NET_WORTH_SNAPSHOT_LIMIT })
              );
            } catch (error) {
              log.warn("audit", "Failed to persist net-worth snapshot", { error });
            }
          }

          try {
            const newMilestones = extractAuditMilestones(parsed, history) as string[];
            if (newMilestones.length > 0) {
              addMilestones(newMilestones).catch(() => {});
            }
          } catch (error) {
            log.warn("audit", "Milestone extraction failed", { error });
          }

          await Promise.all([db.set("current-audit", audit), db.set("move-states", {}), db.set("audit-history", nextHistory)]).catch(
            (error) => {
              log.warn("audit", "Failed to persist completed audit", { error });
            }
          );

          // Fire App Store rating prompt after 3rd real audit (ratePrompt handles cooldown)
          const realAuditCount = nextHistory.filter((a) => !a.isTest).length;
          if (realAuditCount === 1) {
            void import("../funnelAnalytics.js").then(({ trackFunnel }) => trackFunnel("first_audit_completed")).catch(() => false);
          }
          import("../ratePrompt.js")
            .then(({ maybeRequestReview }) => maybeRequestReview(realAuditCount))
            .catch(() => {});
          maybeShowReferralShareNudge(realAuditCount).catch(() => {});

          // Budget overrun notification — fires ~2s after audit saves
          // Only triggers if user has budget lines and OS permission is granted
          if (budgetLines.length > 0 && parsed.categories) {
            const freq = financialConfig.payFrequency || "bi-weekly";
            const cats = parsed.categories as Record<string, { total?: number }>;
            const overruns = budgetLines
              .map(l => {
                const cycleActual = getActualSpendForLine(cats, l.name, freq) as number;
                return { name: l.name, icon: l.icon, amount: l.amount, actual: cycleActual };
              })
              .filter(r => r.actual > r.amount && r.amount > 0);
            if (overruns.length > 0) {
              scheduleOverrunNotification(overruns).catch(() => {});
            }
          }

          if (formData.debts?.length) {
            const debtSnapshot: CurrentDebtSnapshot = {
              ts: Date.now(),
              debts: formData.debts
                .filter((debt) => parseFloat(String(debt.balance)) > 0)
                .map((debt) => ({
                  name: debt.name || "Debt",
                  balance: parseFloat(String(debt.balance)) || 0,
                  apr: parseFloat(String(debt.apr)) || 0,
                  minPayment: parseFloat(String(debt.minPayment)) || 0,
                  limit: parseFloat(String(debt.limit)) || 0,
                })),
            };
            db.set("current-debts", debtSnapshot).catch((error) => {
              log.warn("audit", "Failed to persist current debts snapshot", { error });
            });
          }
        }
        setAuditLoadingPhase("finalize");
        await new Promise((resolve) => setTimeout(resolve, 260));
        setAuditLoadingPhase("complete");
        await new Promise((resolve) => setTimeout(resolve, 220));
        setError(null);
        haptic.success();
        toast.success(
          testMode
            ? "Test audit complete. Saved to history."
            : parsed.mode === "DEGRADED"
              ? "Audit completed with deterministic fallback"
              : availabilityFallbackModel
                ? `${getModelDisplayName(aiModel)} was unavailable. Audit completed with ${getModelDisplayName(availabilityFallbackModel)}.`
              : "Audit complete"
        );

        if (!testMode) {
          recordAuditUsage().catch(() => {});
        }

        if (!testMode) {
          let computedStreak = 0;
          try {
            computedStreak = computeStreak(nextHistory);

            const { unlocked } = (await evaluateBadges({
              history: nextHistory,
              streak: computedStreak,
              financialConfig,
              persona,
              current: audit,
            })) as { unlocked: Record<string, number>; newlyUnlocked: string[] };
            setBadges(unlocked);
          } catch (badgeError: unknown) {
            log.error("audit", "Badge evaluation failed", { error: badgeError });
          }

          try {
            const { updateWidgetData } = (await import("../widgetBridge.js")) as WidgetBridgeApi;
            await updateWidgetData({
              healthScore: parsed?.healthScore?.score ?? null,
              healthLabel: parsed?.status || "",
              netWorth: null,
              weeklyMoves: Object.values(moveChecks).filter(Boolean).length,
              weeklyMovesTotal: parsed?.moveItems?.length || 0,
              streak: computedStreak,
              lastAuditDate: audit.date,
            });
          } catch {
            // widget bridge not critical
          }
        }
      } catch (submitError: unknown) {
        const failure = toUserFacingRequestError(submitError, { context: "audit" });
        const isBackgroundAbort = auditAbortReasonRef.current === "background-pause";
        const isAbort = isBackgroundAbort || auditAbortReasonRef.current === "user-cancelled" || isLikelyAbortError(submitError);
        const partialRaw = String(auditRawRef.current || "").trim();
        if (partialRaw) {
          await persistAuditDraft({
            sessionTs: activeAuditSessionTsRef.current || auditSessionTs,
            raw: partialRaw,
            updatedAt: new Date().toISOString(),
            snapshotDate: formData.date,
            reason: auditAbortReasonRef.current || (isBackgroundAbort ? "interrupted" : failure.userMessage),
          });
        }
        if (isBackgroundAbort) {
          setError(
            "The audit was interrupted because the app went to the background. Please return to the Input tab and try again."
          );
        } else if (isAbort) {
          setError("Audit was interrupted before completion. Your inputs are still here.");
        } else {
          if (computedStrategy && partialRaw) {
            try {
              const pendingChargesTotal = Array.isArray(formData?.pendingCharges)
                ? formData.pendingCharges.reduce((sum, charge) => sum + (parseCurrency(charge?.amount) || 0), 0)
                : 0;
              const dashboardAnchors = {
                checking: parseCurrency(formData?.checking) || 0,
                vault: (parseCurrency(formData?.savings) || 0) + (parseCurrency(formData?.ally) || 0),
                pending: pendingChargesTotal,
                debts:
                  computedStrategy?.auditSignals?.debt?.total ??
                  ((Array.isArray(formData?.debts) ? formData.debts : []).reduce(
                    (sum, debt) => sum + (parseCurrency(debt?.balance || debt?.amount) || 0),
                    0
                  )),
                available: computedStrategy?.operationalSurplus ?? null,
              };
              const plaidBucketTotal = (bucket: string) =>
                (Array.isArray(financialConfig?.plaidInvestments) ? financialConfig.plaidInvestments : [])
                  .filter((account) => normalizeInvestmentBucket(account?.bucket) === bucket)
                  .reduce((sum, account) => sum + (Number(account?._plaidBalance) || 0), 0);
              const submittedInvestmentBucketTotal = (bucket: string) =>
                (Array.isArray(formData?.investments) ? formData.investments : [])
                  .filter((investment) => normalizeInvestmentBucket(investment?.bucket) === bucket)
                  .reduce((sum, investment) => sum + (parseCurrency(investment?.amount) || 0), 0);
              const includedInvestmentKeys = new Set(
                Array.isArray(formData?.includedInvestmentKeys)
                  ? formData.includedInvestmentKeys.map((key) => normalizeInvestmentBucket(key) || String(key))
                  : []
              );
              const hasExplicitInvestmentSelection = formData?.investmentSelectionMode === "audit-setup";
              const hasExplicitMoneyValue = (value: unknown) => String(value ?? "").trim() !== "";
              const pickInvestmentAnchor = (fieldKey: string, formValue: unknown, plaidBucket: string, configValue: unknown) => {
                if (hasExplicitInvestmentSelection && !includedInvestmentKeys.has(fieldKey)) return 0;
                if (includedInvestmentKeys.size > 0 && !includedInvestmentKeys.has(fieldKey)) return 0;
                if (hasExplicitMoneyValue(formValue)) return parseCurrency(formValue) || 0;
                const submittedInvestmentTotal = submittedInvestmentBucketTotal(plaidBucket);
                if (submittedInvestmentTotal > 0) return submittedInvestmentTotal;
                const livePlaid = plaidBucketTotal(plaidBucket);
                if (livePlaid > 0) return livePlaid;
                return Number(configValue || 0) || 0;
              };
              const investmentSnapshot = formData?.investmentSnapshot || {};
              const investmentAnchorBalance =
                [
                  pickInvestmentAnchor("brokerage", investmentSnapshot?.brokerage ?? formData?.brokerage, "brokerage", financialConfig?.investmentBrokerage),
                  pickInvestmentAnchor("roth", investmentSnapshot?.roth ?? formData?.roth, "roth", financialConfig?.investmentRoth),
                  pickInvestmentAnchor("k401", investmentSnapshot?.k401Balance ?? formData?.k401Balance, "k401", financialConfig?.k401Balance),
                  pickInvestmentAnchor("hsa", investmentSnapshot?.hsaBalance, "hsa", 0),
                  pickInvestmentAnchor("crypto", investmentSnapshot?.cryptoValue, "crypto", 0),
                ].reduce((sum, value) => sum + value, 0);

              let degradedParsed = validateParsedAuditConsistency(
                buildDegradedParsedAudit({
                  raw,
                  reason: failure.userMessage,
                  retryAttempted: false,
                  computedStrategy: (computedStrategy || {}) as Record<string, unknown>,
                  financialConfig,
                  formData,
                  renewals: promptRenewals,
                  cards: strategyCards,
                  personalRules,
                }) as ParsedAudit,
                {
                  operationalSurplus: computedStrategy?.operationalSurplus ?? null,
                  nativeScore: computedStrategy?.auditSignals?.nativeScore?.score ?? null,
                  nativeRiskFlags: computedStrategy?.auditSignals?.riskFlags ?? [],
                  dashboardAnchors,
                  cards: strategyCards,
                  renewals: promptRenewals,
                  formData,
                  computedStrategy,
                  ...auditDecisionPayload(),
                  personalRules,
                  investmentAnchors: investmentAnchorBalance > 0
                    ? {
                        balance: investmentAnchorBalance,
                        asOf: formData?.date || financialConfig?.investmentsAsOfDate || null,
                        gateStatus: null,
                        netWorth: null,
                  }
                    : null,
                }
              ) as ParsedAudit;
              const { attachMissedRewardsToParsedAudit, getAuditMissedRewardsSection } = await loadAuditMissedRewardsHelpers();
              degradedParsed = attachMissedRewardsToParsedAudit(degradedParsed as unknown as Record<string, unknown>, rewardDecisionContext?.missedRewards, {
                proEnabled: auditProEnabled,
              }) as unknown as ParsedAudit;
              trackMissedRewardsAuditSection(degradedParsed, auditProEnabled, testMode, getAuditMissedRewardsSection);

              const degradedAudit = normalizeAuditRecordNextAction({
                date: formData.date,
                ts: auditSessionTs,
                form: formData,
                parsed: degradedParsed,
                isTest: testMode,
                moveChecks: {},
              }) as AuditRecord;

              await clearAuditDraft().catch((error) => {
                log.warn("audit", "Failed to clear recoverable draft after degraded fallback", { error });
              });

              if (testMode) {
                setViewing(degradedAudit);
                nextHistory = buildRetainedAuditHistory(degradedAudit, history);
                setHistory(nextHistory);
                await db.set("audit-history", nextHistory).catch((error) => {
                  log.warn("audit", "Failed to persist degraded test audit history", { error });
                });
              } else {
                setCurrent(degradedAudit);
                setMoveChecks({});
                setViewing(null);
                nextHistory = buildRetainedAuditHistory(degradedAudit, history);
                setHistory(nextHistory);
                await Promise.all([
                  db.set("current-audit", degradedAudit),
                  db.set("move-states", {}),
                  db.set("audit-history", nextHistory),
                ]).catch((error) => {
                  log.warn("audit", "Failed to persist degraded fallback audit", { error });
                });
              }

              setError(null);
              setAuditLoadingPhase("complete");
              haptic.success();
              toast.success("Audit completed with deterministic fallback");
              return;
            } catch (degradedError) {
              log.warn("audit", "Deterministic fallback after request failure also failed", { error: degradedError });
            }
          }

          setError(failure.userMessage);
        }
        navTo("input");
        haptic.error();
      } finally {
        abortRef.current = null;
        activeAuditSessionTsRef.current = null;
        setLoading(false);
        setAuditLoadingPhase("bundling");
        if (timerRef.current) clearInterval(timerRef.current);
      }
    },
    [
      aiConsent,
      aiModel,
      aiProvider,
      apiKey,
      cardAnnualFees,
      cards,
      clearAuditDraft,
      financialConfig,
      history,
      moveChecks,
      navTo,
      pendingConsent.queuePendingSubmission,
      persona,
      personalRules,
      persistAuditDraft,
      // The reconnect set starts empty and fills asynchronously, so without this
      // dependency the first audit of a session closes over an empty set and quotes
      // stale live balances (same bug 1437ef27 fixed for AskAI).
      reconnectConnectionIds,
      renewals,
      setBadges,
      setFinancialConfig,
      setShowAiConsent,
      setAiModel,
      toast,
      trendContext,
      useStreaming,
    ]
  );

  const handleSubmit = useCallback<AuditContextValue["handleSubmit"]>(
    async (msg, formData, testMode = false) => executeSubmit(msg, formData, testMode, false),
    [executeSubmit]
  );

  const resumePendingAuditAfterConsent = useCallback(
    () => pendingConsent.resumePendingSubmission((submission) =>
      executeSubmit(submission.message, submission.formData, submission.testMode, true)
    ),
    [executeSubmit, pendingConsent.resumePendingSubmission]
  );

  const cancelPendingAuditAfterConsent = pendingConsent.clearPendingSubmission;

  const abortActiveAudit = useCallback((reason = "interrupted"): void => {
    auditAbortReasonRef.current = reason;
    abortRef.current?.abort();
  }, []);

  const handleCancelAudit = useCallback((): void => {
    if (abortRef.current) {
      auditAbortReasonRef.current = "user-cancelled";
      abortRef.current.abort();
      abortRef.current = null;
    }
    if (timerRef.current) clearInterval(timerRef.current);
    setLoading(false);
    setStreamText("");
    setAuditLoadingPhase("bundling");
    setError("Audit was cancelled.");
    if (history.length > 0) {
      setViewing(history[0] || null);
    } else {
      navTo("dashboard");
    }
  }, [history, navTo]);

  const clearAll = useCallback(async (): Promise<void> => {
    setHistory([]);
    setCurrent(null);
    setViewing(null);
    setMoveChecks({});
    setTrendContext([]);
    setInstructionHash(null);
    setIsTest(false);
    setRecoverableAuditDraft(null);
    setActiveAuditDraftView(null);
    currentRef.current = null;
    historyRef.current = [];
    void Promise.all(AUDIT_STORAGE_KEYS_TO_CLEAR.map((key) => db.del(key))).catch((storageError) => {
      log.warn("audit", "Failed to clear audit history storage", { error: storageError });
    });
  }, []);

  const factoryReset = useCallback(async (): Promise<void> => {
    setHistory([]);
    setCurrent(null);
    setViewing(null);
    setMoveChecks({});
    setTrendContext([]);
    setInstructionHash(null);
    setIsTest(false);
    setRecoverableAuditDraft(null);
    setActiveAuditDraftView(null);
    currentRef.current = null;
    historyRef.current = [];
    void db.clear().catch((storageError) => {
      log.warn("audit", "Failed to clear app storage during factory reset", { error: storageError });
    });
  }, []);

  const deleteHistoryItem = useCallback((auditToDelete: AuditRecord): void => {
    const previousHistory = historyRef.current;
    const nextHistory = normalizeAuditHistoryNextAction(removeAuditRecord(previousHistory, auditToDelete)) as AuditRecord[];
    const currentMatchesDeletedAudit = Boolean(currentRef.current && matchesAuditRecord(currentRef.current, auditToDelete));
    const nextCurrent = currentMatchesDeletedAudit
      ? (normalizeAuditRecordNextAction(nextHistory[0] || null) as AuditRecord | null)
      : currentRef.current;

    historyRef.current = nextHistory;
    currentRef.current = nextCurrent;
    setHistory(nextHistory);
    if (currentMatchesDeletedAudit) setCurrent(nextCurrent);
    setViewing((previousViewing) => (
      previousViewing && matchesAuditRecord(previousViewing, auditToDelete) ? null : previousViewing
    ));
    navTo(nextHistory.length > 0 ? "history" : "audit");

    const persistJobs: Promise<unknown>[] = [db.set("audit-history", nextHistory)];
    if (currentMatchesDeletedAudit) {
      persistJobs.push(nextCurrent ? db.set("current-audit", nextCurrent) : db.del("current-audit"));
    }
    void Promise.all(persistJobs).catch((storageError) => {
      log.warn("audit", "Failed to persist deleted audit history item", { error: storageError });
    });
  }, [navTo]);

  const value = useMemo<AuditContextValue>(() => ({
    current,
    setCurrent,
    history,
    setHistory,
    moveChecks,
    setMoveChecks,
    loading,
    setLoading,
    error,
    setError,
    useStreaming,
    setUseStreaming,
    streamText,
    setStreamText,
    elapsed,
    setElapsed,
    auditLoadingPhase,
    viewing,
    setViewing,
    trendContext,
    setTrendContext,
    instructionHash,
    setInstructionHash,
    handleSubmit,
    resumePendingAuditAfterConsent,
    cancelPendingAuditAfterConsent,
    handleCancelAudit,
    abortActiveAudit,
    clearAll,
    factoryReset,
    deleteHistoryItem,
    isAuditReady,
    isTest,
    historyLimit,
    recoverableAuditDraft,
    activeAuditDraftView,
    checkRecoverableAuditDraft,
    markRecoverableAuditDraftPrompted,
    openRecoverableAuditDraft,
    dismissRecoverableAuditDraft,
    rehydrateAudit,
  }), [
    current,
    history,
    moveChecks,
    loading,
    error,
    useStreaming,
    streamText,
    elapsed,
    auditLoadingPhase,
    viewing,
    trendContext,
    instructionHash,
    handleSubmit,
    resumePendingAuditAfterConsent,
    cancelPendingAuditAfterConsent,
    handleCancelAudit,
    abortActiveAudit,
    clearAll,
    factoryReset,
    deleteHistoryItem,
    isAuditReady,
    isTest,
    historyLimit,
    recoverableAuditDraft,
    activeAuditDraftView,
    checkRecoverableAuditDraft,
    markRecoverableAuditDraftPrompted,
    openRecoverableAuditDraft,
    dismissRecoverableAuditDraft,
    rehydrateAudit,
  ]);

  return <AuditContext.Provider value={value}>{children}</AuditContext.Provider>;
}

export const useAudit = (): AuditContextValue => {
  const context = useContext(AuditContext);
  if (!context) throw new Error("useAudit must be used within an AuditProvider");
  return context;
};
