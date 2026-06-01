import React,{
    memo,
    Suspense,
    useCallback,
    useEffect,
    useMemo,
    useRef,
    useState,
    type FormEvent,
    type KeyboardEvent,
    type ReactNode
} from "react";
import { callAudit, streamAudit } from "../api.js";
import {
  analyzeChatAssistantOutputRisk,
  analyzeChatInputRisk,
  analyzeChatTopicRisk,
  buildDeterministicChatFallback,
  buildHighRiskTopicRefusal,
  buildPromptInjectionRefusal,
  normalizeChatAssistantOutput,
} from "../chatSafety.js";
import { useNavigation } from "../contexts/NavigationContext.js";
import { T } from "../constants.js";
import { evaluateChatDecisionRules } from "../decisionRules.js";
import { generateStrategy, mergeSnapshotDebts } from "../engine.js";
import { haptic } from "../haptics.js";
import {
  AlertTriangle,
  ArrowDown,
  ArrowRight,
  ArrowUpRight,
  BadgeCheck,
  BarChart3,
  CalendarClock,
  CheckCircle2,
  ClipboardList,
  Compass,
  LineChart,
  ListOrdered,
  MessageCircle,
  PiggyBank,
  Plane,
  ReceiptText,
  Repeat,
  ShoppingBag,
  Sparkles,
  Target,
  TrendingUp,
  Utensils,
  Wallet,
  Zap,
} from "../icons";
import { log } from "../logger.js";
import { extractMemoryTags, extractUserMemoryFacts } from "../memory.js";
import { isLikelyNetworkError, isLikelyProviderAvailabilityError, toUserFacingRequestError } from "../networkErrors.js";
import { useOnlineStatus } from "../onlineStatus.js";
import { buildRewardDecisionPromptContext, loadRewardDecisionContext } from "../rewardsDecisionContext.js";
import { buildScrubber } from "../scrubber.js";
import { getHydratedStoredTransactions } from "../storedTransactions.js";
import {
  checkChatQuota,
  hasPaidProAccess,
  isGatingEnforced,
  recordChatUsage,
  SUBSCRIPTION_STATE_CHANGED_EVENT,
} from "../subscription.js";
import { Skeleton as UISkeleton } from "../ui.js";
import { db } from "../utils.js";
import { CHAT_STORAGE_KEY, ChatMarkdown, createChatMessage, getRandomSuggestions, stripThoughtProcess } from "./aiChat/helpers";
import {
  buildChatFeedbackProfile,
  buildNegotiationPrompt,
  CHAT_FEEDBACK_KEY,
  CHAT_FEEDBACK_REASON_OPTIONS,
  getChatFallbackModel,
  getChatFallbackModels,
  getChatModelDisplayName,
  getChatViewportDensity,
  getEffectiveChatModel,
  readChatFeedbackStore,
  recordChatFeedback,
  type AssistantPhase,
  type ChatFeedbackReason,
  type ChatFeedbackStore,
  type ChatFeedbackVerdict,
  type ViewportSize,
} from "./aiChat/model";
import { buildCompactFinancialBrief, prepareScrubbedChatTransport } from "./aiChat/transport";
import { useAIChatPersistence } from "./aiChat/useAIChatPersistence";
const LazyProPaywall = React.lazy(() => import("./ProPaywall.js"));
const PENDING_CHAT_PROMPT_KEY = "catalyst:pending-ai-prompt";

  import type {
    AskAiNegotiationPayload,
    AuditRecord,
    ChatHistoryMessage,
    ChatQuotaState,
    GeminiHistoryMessage,
  } from "../../types/index.js";
  import { useAudit } from "../contexts/AuditContext.js";
  import { usePortfolio } from "../contexts/PortfolioContext.js";
  import { useSettings } from "../contexts/SettingsContext.js";
  import { usePrivacyMode } from "../privacyDisplay.js";

// ═══════════════════════════════════════════════════════════════
// AI CHAT TAB — Conversational Financial AI
// ═══════════════════════════════════════════════════════════════
// Premium, iOS-native chat experience connected to the user's
// full financial profile. Streams responses in real-time.
// ═══════════════════════════════════════════════════════════════

interface AIChatTabProps {
  proEnabled?: boolean;
  privacyMode?: boolean;
  themeTick?: number;
  initialPrompt?: string | null;
  clearInitialPrompt?: (() => void) | null;
  onBack?: (() => void) | null;
  embedded?: boolean;
}

type SuggestionIconComponent = React.ComponentType<{ size?: number; color?: string; strokeWidth?: number; style?: React.CSSProperties }>;

function getCatalystSuggestionIcon(label: string): SuggestionIconComponent {
  switch (label) {
    case "Cash room":
      return Wallet;
    case "Debt order":
      return ListOrdered;
    case "Next move":
      return ArrowRight;
    case "Trend check":
      return TrendingUp;
    case "Savings":
      return PiggyBank;
    case "Risk":
      return AlertTriangle;
    case "Bills":
      return ReceiptText;
    case "Debt plan":
      return ClipboardList;
    case "Quick wins":
      return Sparkles;
    case "Payday":
      return CalendarClock;
    case "Dining":
      return Utensils;
    case "Renewals":
      return Repeat;
    case "Net worth":
      return BarChart3;
    case "Cash trail":
      return LineChart;
    case "Purchase":
      return BadgeCheck;
    case "Goal":
      return Target;
    case "Trip fund":
      return Plane;
    case "Shopping":
      return ShoppingBag;
    case "Strategy":
      return Compass;
    default:
      return MessageCircle;
  }
}

interface NavigationState {
  negotiateBill?: AskAiNegotiationPayload | null;
  initialPrompt?: string | null;
}

interface NavigationApi {
  navState?: NavigationState | null;
  clearNavState?: (() => void) | undefined;
  registerChatStreamAbort?: ((handler: (() => void) | null) => void) | undefined;
}

interface ProPaywallProps {
  onClose: () => void;
  source?: string;
}

interface SkeletonProps {
  height: number;
  width: string;
}

interface DecisionRecommendation {
  flag: string;
  active: boolean;
  severity: string;
  rationale: string;
  recommendation?: string;
}

interface ChatInputRisk {
  blocked: boolean;
  suspectedPromptInjection: boolean;
  severity: string;
  matches: Array<{ flag: string; severity?: string; rationale?: string }>;
  rationale?: string;
}

interface ChatTopicRisk {
  blocked: boolean;
  severity: string;
  kind: string | null;
  matches: Array<{ flag: string; kind?: string; severity?: string; rationale?: string }>;
  rationale?: string;
}

const LazyProPaywallTyped = LazyProPaywall as unknown as (props: ProPaywallProps) => ReactNode;
const Skeleton = UISkeleton as unknown as (props: SkeletonProps) => ReactNode;
const analyzeChatInputRiskTyped = analyzeChatInputRisk as unknown as (text: string) => ChatInputRisk;
const analyzeChatTopicRiskTyped = analyzeChatTopicRisk as unknown as (text: string) => ChatTopicRisk;
const analyzeChatAssistantOutputRiskTyped = analyzeChatAssistantOutputRisk as unknown as (text: string) => ChatTopicRisk;
const buildPromptInjectionRefusalTyped = buildPromptInjectionRefusal as unknown as () => string;
const buildDeterministicChatFallbackTyped = buildDeterministicChatFallback as unknown as (options: {
  current?: AuditRecord | null;
  computedStrategy?: Record<string, unknown> | null;
  decisionRecommendations?: DecisionRecommendation[];
  error?: string;
}) => string;
const buildHighRiskTopicRefusalTyped = buildHighRiskTopicRefusal as unknown as (options: {
  risk?: ChatTopicRisk | null;
  current?: AuditRecord | null;
  computedStrategy?: Record<string, unknown> | null;
  decisionRecommendations?: DecisionRecommendation[];
}) => string;
const normalizeChatAssistantOutputTyped = normalizeChatAssistantOutput as unknown as (text: string) => {
  text: string;
  valid: boolean;
};
const streamAuditTyped = streamAudit as (
  apiKey: string,
  snapshot: string,
  providerId: string,
  model: string,
  context: Record<string, unknown>,
  history?: ChatHistoryMessage[] | GeminiHistoryMessage[],
  deviceId?: string,
  signal?: AbortSignal,
  isChat?: boolean
) => AsyncGenerator<string, void, unknown>;
const callAuditTyped = callAudit as (
  apiKey: string,
  snapshot: string,
  providerId: string,
  model: string,
  context: Record<string, unknown>,
  history?: ChatHistoryMessage[] | GeminiHistoryMessage[],
  deviceId?: string,
  isChat?: boolean,
  signal?: AbortSignal
) => Promise<string>;

function TypingDots() {
  return (
    <div style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
      {[0, 1, 2].map((dot) => (
        <span
          key={dot}
          style={{
            width: 6,
            height: 6,
            borderRadius: "50%",
            background: T.accent.primary,
            opacity: 0.45,
            animation: `chatTypingPulse 1.1s ease-in-out ${dot * 0.14}s infinite`,
          }}
        />
      ))}
    </div>
  );
}

function findPreviousUserQuestion(messages: ChatHistoryMessage[], assistantIndex: number): string {
  for (let index = assistantIndex - 1; index >= 0; index -= 1) {
    const candidate = messages[index];
    if (candidate?.role === "user" && candidate.content?.trim()) {
      return candidate.content.trim();
    }
  }
  return "";
}

function getFeedbackReasonLabels(reasons: ChatFeedbackReason[]): string[] {
  return CHAT_FEEDBACK_REASON_OPTIONS
    .filter((option) => reasons.includes(option.value))
    .map((option) => option.label);
}

interface SendMessageUiOptions {
  displayText?: string;
}

export default memo(function AIChatTab({
  proEnabled = false,
  privacyMode: _privacyModeTick = false,
  themeTick: _themeTick = 0,
  initialPrompt = null,
  clearInitialPrompt = null,
  onBack = null,
  embedded = false,
}: AIChatTabProps) {
  void _privacyModeTick;
  void _themeTick;
  void onBack;
  const { current, history, trendContext } = useAudit();
  const online = useOnlineStatus();
  const { apiKey, aiProvider, aiModel, financialConfig, persona, personalRules, aiConsent, setShowAiConsent, setAiModel } = useSettings();
  const { cards, renewals, bankAccounts } = usePortfolio();
  const privacyMode = usePrivacyMode();
  const { navState, clearNavState, registerChatStreamAbort } = useNavigation() as NavigationApi;

  const [input, setInput] = useState<string>("");
  const [isStreaming, setIsStreaming] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [showScrollDown, setShowScrollDown] = useState<boolean>(false);
  const [chatQuota, setChatQuota] = useState<ChatQuotaState>({ allowed: true, remaining: Infinity, limit: Infinity, used: 0 });
  const [inputFocused, setInputFocused] = useState<boolean>(false);
  const [showPaywall, setShowPaywall] = useState<boolean>(false);
  const [messageFeedback, setMessageFeedback] = useState<ChatFeedbackStore>({});
  const [assistantPhase, setAssistantPhase] = useState<AssistantPhase | null>(null);
  const [liveAssistantPreview, setLiveAssistantPreview] = useState<string>("");
  const [pendingBridgePrompt, setPendingBridgePrompt] = useState<string | null>(() => {
    if (typeof window === "undefined") return null;
    return window.sessionStorage?.getItem(PENDING_CHAT_PROMPT_KEY) || null;
  });
  const [viewport, setViewport] = useState<ViewportSize>(() => ({
    width: typeof window === "undefined" ? 390 : window.innerWidth,
    height: typeof window === "undefined" ? 844 : window.innerHeight,
  }));

  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    const syncViewport = () => setViewport({ width: window.innerWidth, height: window.innerHeight });
    syncViewport();
    window.addEventListener("resize", syncViewport);
    window.addEventListener("orientationchange", syncViewport);
    return () => {
      window.removeEventListener("resize", syncViewport);
      window.removeEventListener("orientationchange", syncViewport);
    };
  }, []);
  const effectiveChatModel = getEffectiveChatModel(aiModel);
  const showChatQuotaStatus = chatQuota.limit !== Infinity;
  const chatQuotaTone =
    chatQuota.remaining <= 3
      ? T.status.red
      : chatQuota.remaining <= 8
        ? T.status.amber
        : T.accent.primary;
  const chatQuotaModelLabel =
    chatQuota.modelId === "gpt-5-mini"
      ? "CFO"
      : chatQuota.modelId === "gpt-5-nano"
        ? "Nano"
        : chatQuota.modelId === "gpt-5.1"
          ? "Boardroom"
          : "AskAI";
  const alternateChatModels = useMemo(() => {
    const options = new Map<string, { modelId: string; remaining: number; limit: number }>();

    (chatQuota.alternateModels || []).forEach((option) => {
      if (option.modelId && option.remaining > 0) {
        options.set(option.modelId, option);
      }
    });

    if (chatQuota.alternateModel && (chatQuota.alternateRemaining ?? 0) > 0) {
      options.set(chatQuota.alternateModel, {
        modelId: chatQuota.alternateModel,
        remaining: chatQuota.alternateRemaining ?? 0,
        limit: chatQuota.alternateRemaining ?? 0,
      });
    }

    return Array.from(options.values());
  }, [chatQuota.alternateModel, chatQuota.alternateModels, chatQuota.alternateRemaining]);
  const hasQuotaModelSwitch =
    proEnabled &&
    chatQuota.remaining === 0 &&
    !chatQuota.dailyCapReached &&
    alternateChatModels.length > 0;
  const chatQuotaStatusCopy =
    hasQuotaModelSwitch
      ? `${chatQuotaModelLabel} limit reached. Switch models to keep going.`
      : chatQuota.remaining === 0
      ? `${chatQuotaModelLabel} limit reached today`
      : `${chatQuota.remaining} of ${chatQuota.limit} chats left today`;
  const handleQuotaModelSwitch = useCallback((modelId: string) => {
    if (!modelId) return;
    (setAiModel as (m: string) => void)(modelId);
    setError(null);
    haptic.light();
    void checkChatQuota(modelId)
      .then(setChatQuota)
      .catch(() => {});
  }, [setAiModel]);

  useEffect(() => {
    let active = true;
    db.get(CHAT_FEEDBACK_KEY)
      .then((stored) => {
        if (active) {
          setMessageFeedback(readChatFeedbackStore(stored));
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    const syncPendingPrompt = (event?: Event) => {
      const eventPrompt =
        event instanceof CustomEvent && typeof event.detail === "string"
          ? event.detail
          : null;
      setPendingBridgePrompt(eventPrompt || window.sessionStorage?.getItem(PENDING_CHAT_PROMPT_KEY) || null);
    };
    window.addEventListener("catalyst:ask-ai-prompt", syncPendingPrompt);
    syncPendingPrompt();
    return () => window.removeEventListener("catalyst:ask-ai-prompt", syncPendingPrompt);
  }, []);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const isStreamingRef = useRef<boolean>(false);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const initialPromptSent = useRef<boolean>(false);
  const lastUserMsgRef = useRef<string | null>(null);
  const {
    messages,
    setMessages,
    persistMessages,
    buildAPIMessages,
    rememberFacts,
    getMemoryBlock,
  } = useAIChatPersistence({
    privacyMode,
    aiProvider,
    aiModel,
  });
  const chatFeedbackProfile = useMemo(
    () => buildChatFeedbackProfile(messageFeedback),
    [messageFeedback]
  );

  const chatStrategy = useMemo<Record<string, unknown> | null>(() => {
    if (!current?.form || !financialConfig) return null;

    try {
      const strategyCards = mergeSnapshotDebts(
        cards || [],
        Array.isArray(current.form.debts) ? current.form.debts : [],
        financialConfig?.defaultAPR || 0
      );

      return generateStrategy(financialConfig, {
        checkingBalance: parseFloat(String(current.form.checking || 0)),
        savingsTotal: parseFloat(String(current.form.savings || current.form.ally || 0)),
        cards: strategyCards,
        renewals,
        snapshotDate: current.form.date || new Date().toISOString().split("T")[0],
      }) as Record<string, unknown>;
    } catch (strategyError) {
      log.warn("chat", "Failed to compute chat strategy context", {
        error: strategyError instanceof Error ? strategyError.message : "unknown",
      });
      return null;
    }
  }, [current, financialConfig, cards, renewals]);

  useEffect(() => {
    const refreshQuota = async () => {
      const q = await checkChatQuota(effectiveChatModel);
      setChatQuota(q);
    };
    void refreshQuota();
  }, [messages.length, effectiveChatModel, proEnabled]);

  useEffect(() => {
    const refreshQuota = () => {
      void checkChatQuota(effectiveChatModel)
        .then(setChatQuota)
        .catch(() => {});
    };

    window.addEventListener(SUBSCRIPTION_STATE_CHANGED_EVENT, refreshQuota);
    return () => window.removeEventListener(SUBSCRIPTION_STATE_CHANGED_EVENT, refreshQuota);
  }, [effectiveChatModel]);

  // ── Auto-scroll to bottom ──
  const scrollToBottom = useCallback((smooth = true): void => {
    requestAnimationFrame(() => {
      messagesEndRef.current?.scrollIntoView({ behavior: smooth ? "smooth" : "auto" });
    });
  }, []);

  useEffect(() => {
    if (messages.length > 0) scrollToBottom();
  }, [messages.length, scrollToBottom]);

  useEffect(() => {
    window.dispatchEvent(new CustomEvent("catalyst:ai-chat-state", {
      detail: { hasMessages: messages.length > 0 },
    }));
  }, [messages.length]);

  // ── Scroll detection for "scroll down" button ──
  const handleScroll = useCallback((): void => {
    const currentScroll = scrollRef.current;
    if (!currentScroll) return;
    const { scrollTop, scrollHeight, clientHeight } = currentScroll;
    setShowScrollDown(scrollHeight - scrollTop - clientHeight > 120);
  }, []);

  // ── Send message ──
  const sendMessage = useCallback(
    async (
      text: string,
      extraPromptContext: Record<string, unknown> | null = null,
      uiOptions: SendMessageUiOptions = {}
    ): Promise<void> => {
      const trimmedText = text?.trim();
      const visibleText = (uiOptions.displayText || trimmedText || "").trim();
      if (!trimmedText || !visibleText || isStreamingRef.current) return;
      if (!online) {
        setError("You're offline. Ask AI resumes when you reconnect. Existing chat history is still available.");
        haptic.medium();
        return;
      }
      if (!aiConsent) {
        setShowAiConsent(true);
        setError("Review and approve AI Data Consent before Ask AI sends financial context to OpenAI.");
        haptic.medium();
        return;
      }

      // ── Quota gate — check BEFORE adding message to state ──
      if (isGatingEnforced() && !chatQuota.allowed) {
        setError("Daily message limit reached. Upgrade to Catalyst Cash Pro for 30 messages/day.");
        haptic.medium();
        return;
      }

      const userMsg = createChatMessage("user", visibleText);
      // Guard: if the last message is already this user message (e.g. after a retry),
      // don't duplicate it — just resume from the existing state.
      const lastMsg = messages[messages.length - 1];
      const alreadyPresent = lastMsg?.role === "user" && lastMsg?.content === userMsg.content;
      const newMsgs = alreadyPresent ? [...messages] : [...messages, userMsg];
      lastUserMsgRef.current = visibleText; // Track for safe retry

      const decisionRecommendations = evaluateChatDecisionRules({
        current,
        financialConfig,
        cards,
        bankAccounts,
        renewals,
        computedStrategy: chatStrategy,
      }) as DecisionRecommendation[];
      const feedbackRevision =
        extraPromptContext && typeof extraPromptContext === "object"
          ? (extraPromptContext.feedbackRevisionRequest as Record<string, unknown> | undefined)
          : null;
      const safetyReviewText = [
        trimmedText,
        typeof feedbackRevision?.originalQuestion === "string" ? feedbackRevision.originalQuestion : "",
        typeof feedbackRevision?.instruction === "string" ? feedbackRevision.instruction : "",
      ].filter(Boolean).join("\n");
      const inputRisk = analyzeChatInputRiskTyped(safetyReviewText);
      const topicRisk = analyzeChatTopicRiskTyped(safetyReviewText);
      const userMemoryFacts = extractUserMemoryFacts(trimmedText);

      setMessages(newMsgs);
      setInput("");
      setError(null);

      if (inputRisk.blocked) {
        const blockedReply = createChatMessage(
          "assistant",
          `${buildPromptInjectionRefusalTyped()}\n\n${buildDeterministicChatFallbackTyped({
            current,
            computedStrategy: chatStrategy,
            decisionRecommendations,
          })}`
        );
        const blockedMsgs = [...newMsgs, blockedReply];
        setMessages(blockedMsgs);
        void persistMessages(blockedMsgs);
        setError("Catalyst blocked a prompt override attempt. Ask a finance question instead.");
        haptic.medium();
        return;
      }

      if (topicRisk.blocked) {
        const blockedReply = createChatMessage(
          "assistant",
          buildHighRiskTopicRefusalTyped({
            risk: topicRisk,
            current,
            computedStrategy: chatStrategy,
            decisionRecommendations,
          })
        );
        const blockedMsgs = [...newMsgs, blockedReply];
        setMessages(blockedMsgs);
        void persistMessages(blockedMsgs);
        haptic.medium();
        return;
      }

      if (userMemoryFacts.length > 0) {
        void rememberFacts(userMemoryFacts);
      }

      setIsStreaming(true);
      isStreamingRef.current = true;
      setAssistantPhase("thinking");
      setLiveAssistantPreview("");
      haptic.light();

      const memBlock = getMemoryBlock();
      const scrubber = buildScrubber(cards, renewals, financialConfig, current?.form || {});
      const [rewardDecisionContext, storedTransactions] = await Promise.all([
        loadRewardDecisionContext({
          cards,
          customValuations: financialConfig?.customValuations || {},
        })
          .then(buildRewardDecisionPromptContext)
          .catch((loadError) => {
            log.warn("chat", "Failed to load rewards decision context", {
              error: loadError instanceof Error ? loadError.message : String(loadError),
            });
            return null;
          }),
        getHydratedStoredTransactions().catch((loadError) => {
          log.warn("chat", "Failed to load ledger context", {
            error: loadError instanceof Error ? loadError.message : String(loadError),
          });
          return null;
        }),
      ]);
      const financialBrief = buildCompactFinancialBrief({
        current,
        financialConfig,
        cards,
        bankAccounts,
        renewals,
        history,
        trendContext,
        transactions: Array.isArray(storedTransactions?.data) ? storedTransactions.data : [],
        transactionsFetchedAt: storedTransactions?.fetchedAt || null,
      });
      const promptContext = {
        variant: extraPromptContext?.variant || "default",
        financialBrief,
        rewardDecisionContext,
        persona,
        personalRules: personalRules || "",
        providerId: aiProvider,
        memoryBlock: memBlock,
        decisionRecommendations,
        chatInputRisk: inputRisk,
        chatFeedbackProfile:
          chatFeedbackProfile.totalHelpful || chatFeedbackProfile.totalNeedsWork
            ? chatFeedbackProfile
            : null,
        chatFeedbackGuidance: chatFeedbackProfile.promptGuidance || "",
        aiConsent: true,
        ...extraPromptContext,
      };

      // Build conversation history for the API
      const apiHistory = buildAPIMessages(newMsgs.slice(0, -1)); // Exclude the latest user message (sent as snapshot)
      const transport = prepareScrubbedChatTransport({
        latestUserMessage: trimmedText,
        promptContext,
        apiHistory,
        scrub: scrubber.scrub,
      });
      const canUseAlternateModels = proEnabled
        ? await hasPaidProAccess().catch(() => false)
        : false;

      const abort = new AbortController();
      abortRef.current = abort;

      let accumulated = "";
      const assistantMsg: ChatHistoryMessage = { role: "assistant", content: "", ts: Date.now() };
      const preferNonStreamingChat = /gemini/i.test(String(effectiveChatModel || ""));

      const finalizeAssistantResponse = async (
        rawText: string,
        errorCode: string,
        options: { modelUsed?: string; prefix?: string } = {}
      ): Promise<boolean> => {
        const restored = `${options.prefix || ""}${scrubber.unscrub(rawText || "")}`.trim();
        const { cleanText, newFacts } = extractMemoryTags(restored);
        const displayText = stripThoughtProcess(cleanText || restored);
        const normalizedResponse = normalizeChatAssistantOutputTyped(displayText);
        if (!normalizedResponse.valid) return false;
        const outputRisk = analyzeChatAssistantOutputRiskTyped(normalizedResponse.text);
        const safeResponse = outputRisk.blocked
          ? buildHighRiskTopicRefusalTyped({
            risk: outputRisk,
            current,
            computedStrategy: chatStrategy,
            decisionRecommendations,
          })
          : normalizedResponse.text;
        const safeFacts = outputRisk.blocked ? [] : newFacts;
        const modelUsed = options.modelUsed || effectiveChatModel;

        const finalMsgs = [...newMsgs, { ...assistantMsg, content: safeResponse, ts: Date.now() }];
        setMessages(finalMsgs);
        void persistMessages(finalMsgs);
        if (safeFacts.length > 0) {
          void rememberFacts(safeFacts);
        }
        recordChatUsage(modelUsed).catch(() => { });
        const q = await checkChatQuota(modelUsed);
        setChatQuota(q);
        setError(null);
        setAssistantPhase(null);
        setLiveAssistantPreview("");
        log.info("chat", "Chat response finalized", {
          model: modelUsed,
          source: errorCode,
        });
        return true;
      };

      const tryNonStreamingRecovery = async (reason: string): Promise<boolean> => {
        try {
          log.warn("chat", "Retrying AskAI with non-streaming recovery", {
            model: effectiveChatModel,
            reason,
          });
          const retryRaw = await callAuditTyped(
            apiKey,
            transport.snapshot,
            aiProvider,
            effectiveChatModel,
            transport.promptContext,
            transport.apiHistory,
            undefined,
            true,
            abort.signal
          );
          return await finalizeAssistantResponse(retryRaw, `non-stream-recovery:${reason}`);
        } catch (retryError) {
          log.warn("chat", "Non-streaming recovery failed", {
            model: effectiveChatModel,
            reason,
            error: retryError instanceof Error ? retryError.message : String(retryError),
          });
          return false;
        }
      };

      const tryAutomaticModelRecovery = async (reason: string, sourceError: unknown): Promise<boolean> => {
        const fallbackModels = getChatFallbackModels(effectiveChatModel, { proEnabled: canUseAlternateModels });
        if (fallbackModels.length === 0) return false;
        if (!isLikelyProviderAvailabilityError(sourceError)) return false;

        for (const fallbackModel of fallbackModels) {
          try {
            log.warn("chat", "Retrying AskAI with alternate model failover", {
              model: effectiveChatModel,
              fallbackModel,
              reason,
              error: sourceError instanceof Error ? sourceError.message : String(sourceError),
            });
            const fallbackRaw = await callAuditTyped(
              apiKey,
              transport.snapshot,
              aiProvider,
              fallbackModel,
              transport.promptContext,
              transport.apiHistory,
              undefined,
              true,
              abort.signal
            );
            const finalized = await finalizeAssistantResponse(
              fallbackRaw,
              `alternate-model:${reason}`,
              {
                modelUsed: fallbackModel,
                prefix: `*${getChatModelDisplayName(effectiveChatModel)} is temporarily unavailable, so ${getChatModelDisplayName(fallbackModel)} handled this reply.*\n\n`,
              }
            );
            if (!finalized) continue;
            (setAiModel as (m: string) => void)(fallbackModel);
            return true;
          } catch (fallbackError) {
            log.warn("chat", "Alternate model recovery failed", {
              model: effectiveChatModel,
              fallbackModel,
              reason,
              error: fallbackError instanceof Error ? fallbackError.message : String(fallbackError),
            });
          }
        }
        return false;
      };

      try {
        log.info("chat", "Chat message sent", { provider: aiProvider, model: aiModel });

        if (preferNonStreamingChat) {
          const raw = await callAuditTyped(
            apiKey,
            transport.snapshot,
            aiProvider,
            effectiveChatModel,
            transport.promptContext,
            transport.apiHistory,
            undefined,
            true,
            abort.signal
          );
          accumulated = raw || "";
        } else {
          const stream = streamAuditTyped(
            apiKey,
            transport.snapshot,
            aiProvider,
            effectiveChatModel,
            transport.promptContext,
            transport.apiHistory,
            undefined,
            abort.signal,
            true
          );

          for await (const chunk of stream) {
            if (abort.signal.aborted) break;
            accumulated += chunk;
            assistantMsg.content = stripThoughtProcess(scrubber.unscrub(accumulated));
            assistantMsg.ts = Date.now();
            setAssistantPhase("replying");
            setLiveAssistantPreview(assistantMsg.content);
            setMessages([...newMsgs, { ...assistantMsg }]);
          }
        }

        if (accumulated.trim()) {
          const finalized = await finalizeAssistantResponse(
            accumulated,
            preferNonStreamingChat ? "non-stream-primary" : "stream-primary"
          );
          if (!finalized) {
            const recovered = preferNonStreamingChat
              ? false
              : await tryNonStreamingRecovery("empty-or-malformed-chat-output");
            if (!recovered) {
              const fallbackText = buildDeterministicChatFallbackTyped({
                current,
                computedStrategy: chatStrategy,
                decisionRecommendations,
                error: "empty-or-malformed-chat-output",
              });
              const finalMsgs = [...newMsgs, createChatMessage("assistant", fallbackText)];
              setMessages(finalMsgs);
              void persistMessages(finalMsgs);
              setError("AI response was incomplete. Showing native fallback guidance instead.");
            }
          }
        } else {
          const recovered = await tryNonStreamingRecovery("empty-chat-output");
          if (!recovered) {
          const fallbackText = buildDeterministicChatFallbackTyped({
            current,
            computedStrategy: chatStrategy,
            decisionRecommendations,
            error: "empty-chat-output",
          });
          const finalMsgs = [...newMsgs, createChatMessage("assistant", fallbackText)];
          setMessages(finalMsgs);
          void persistMessages(finalMsgs);
          setError("AI response was empty. Showing native fallback guidance instead.");
          }
        }
      } catch (err: unknown) {
        if (err instanceof Error && err.name === "AbortError") {
          // User cancelled — keep partial response
          if (accumulated.trim()) {
            const restored = scrubber.unscrub(accumulated);
            const finalMsgs = [...newMsgs, { ...assistantMsg, content: restored + "\n\n*[Response cancelled]*" }];
            setMessages(finalMsgs);
            void persistMessages(finalMsgs);
          } else {
            const finalMsgs = [...newMsgs, createChatMessage("assistant", "Response stopped.")];
            setMessages(finalMsgs);
            void persistMessages(finalMsgs);
          }
          setError(null);
        } else {
          // ── Per-model cap auto-switch (Pro only) ──
          const modelCap = (err as Record<string, unknown>)?.modelCapReached;
          if (modelCap && typeof modelCap === "string") {
            const nextModel = getChatFallbackModel(modelCap, { proEnabled: canUseAlternateModels });
            if (nextModel) {
              (setAiModel as (m: string) => void)(nextModel);
              setError(`Daily ${getChatModelDisplayName(modelCap)} limit reached. Switched to ${getChatModelDisplayName(nextModel)}. Send your message again.`);
              // Remove the failed assistant message so user can retry cleanly
      setMessages(newMsgs);
              return;
            }
          }

          const failoverRecovered = await tryAutomaticModelRecovery("provider-availability", err);
          if (failoverRecovered) return;

          if (!preferNonStreamingChat && !String(accumulated || "").trim()) {
            const recovered = await tryNonStreamingRecovery("stream-transport-error");
            if (recovered) return;
          }

          const failure = toUserFacingRequestError(err, { context: "chat" });
          log.error("chat", "Chat error", { error: failure.rawMessage });
          const fallbackText = buildDeterministicChatFallbackTyped({
            current,
            computedStrategy: chatStrategy,
            decisionRecommendations,
            error: failure.userMessage,
          });
          const finalMsgs = [...newMsgs, createChatMessage("assistant", fallbackText)];
          setError(`${failure.userMessage} Showing native fallback guidance.`);
          setMessages(finalMsgs);
          void persistMessages(finalMsgs);
        }
      } finally {
        setIsStreaming(false);
        isStreamingRef.current = false;
        abortRef.current = null;
        setAssistantPhase(null);
        setLiveAssistantPreview("");
      }
    },
    [
      messages,
      current,
      financialConfig,
      cards,
      renewals,
      history,
      persona,
      personalRules,
      trendContext,
      chatStrategy,
      apiKey,
      aiProvider,
      aiModel,
      buildAPIMessages,
      getMemoryBlock,
      persistMessages,
      chatQuota,
      chatFeedbackProfile,
      rememberFacts,
      aiConsent,
      setShowAiConsent,
      setAiModel,
      online,
    ]
  );

  // ── Cancel streaming ──
  const cancelStream = useCallback(() => {
    if (abortRef.current) {
      abortRef.current.abort();
      haptic.medium();
    }
  }, []);

  const abortStreamSilently = useCallback(() => {
    abortRef.current?.abort();
  }, []);

  useEffect(() => {
    registerChatStreamAbort?.(abortStreamSilently);
    return () => {
      registerChatStreamAbort?.(null);
      abortRef.current?.abort();
    };
  }, [abortStreamSilently, registerChatStreamAbort]);

  // ── Clear chat ──
  const clearChat = useCallback(() => {
    abortRef.current?.abort();
    setMessages([]);
    setError(null);
    db.del(CHAT_STORAGE_KEY);
    haptic.medium();
  }, []);

  useEffect(() => {
    window.addEventListener("catalyst:clear-ai-chat", clearChat);
    return () => window.removeEventListener("catalyst:clear-ai-chat", clearChat);
  }, [clearChat]);

  const recordMessageFeedback = useCallback(
    (messageId: string, verdict: ChatFeedbackVerdict, reasons: ChatFeedbackReason[] = []): void => {
      setMessageFeedback((prev) => {
        const next = recordChatFeedback(prev, messageId, verdict, reasons);
        void db.set(CHAT_FEEDBACK_KEY, next);
        log.info("chat", "Chat response feedback recorded", { verdict, reasons, messageId });
        return next;
      });
      haptic.selection();
    },
    []
  );

  const requestFeedbackRevision = useCallback(
    (assistantIndex: number, reasons: ChatFeedbackReason[] = []): void => {
      const assistantMessage = messages[assistantIndex];
      if (!assistantMessage || assistantMessage.role !== "assistant") return;

      const originalQuestion = findPreviousUserQuestion(messages, assistantIndex);
      const reasonLabels = getFeedbackReasonLabels(reasons);

      void sendMessage(
        "Revise the previous answer using my feedback.",
        {
          variant: "feedback-revision",
          feedbackRevisionRequest: {
            originalQuestion,
            issues: reasonLabels,
            instruction:
              reasonLabels.length > 0
                ? `Revise the previous answer for the same question. Fix these issues: ${reasonLabels.join(", ")}.`
                : "Revise the previous answer for the same question. Make it more specific, concise, and grounded in the user's live financial context.",
          },
        },
        { displayText: "Improve that answer." }
      );
    },
    [messages, sendMessage]
  );

  // ── Handle submit ──
  const handleSubmit = (event?: FormEvent<HTMLFormElement> | KeyboardEvent<HTMLTextAreaElement>): void => {
    event?.preventDefault();
    sendMessage(input);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      handleSubmit();
    }
  };

  // ── Auto-send initial prompt from "Discuss with CFO" bridge ──
  const bridgedInitialPrompt =
    initialPrompt ||
    (typeof navState?.initialPrompt === "string" ? navState.initialPrompt : null) ||
    pendingBridgePrompt;
  useEffect(() => {
    if (bridgedInitialPrompt && !initialPromptSent.current && !isStreamingRef.current) {
      initialPromptSent.current = true;
      let fired = false;
      // Small delay to ensure component is mounted and ready
      const timer = setTimeout(() => {
        fired = true;
        void sendMessage(bridgedInitialPrompt);
        clearInitialPrompt?.();
        clearNavState?.();
        window.sessionStorage?.removeItem(PENDING_CHAT_PROMPT_KEY);
        setPendingBridgePrompt(null);
        initialPromptSent.current = false;
      }, 300);
      return () => {
        clearTimeout(timer);
        if (!fired) initialPromptSent.current = false;
      };
    }
  }, [bridgedInitialPrompt, sendMessage, clearInitialPrompt, clearNavState]);

  // ── Auto-send Bill Negotiation prompt ──
  useEffect(() => {
    if (navState?.negotiateBill && !initialPromptSent.current && !isStreamingRef.current) {
      initialPromptSent.current = true;
      const { merchant, amount, tactic } = navState.negotiateBill;

      const timer = setTimeout(() => {
        void sendMessage(buildNegotiationPrompt({ merchant, amount }), {
          variant: "negotiation-script",
          merchant,
          amount,
          tactic,
        });
        clearNavState?.();
        initialPromptSent.current = false;
      }, 400);
      return () => clearTimeout(timer);
    }
  }, [navState, sendMessage, clearNavState]);

  const [suggestions] = useState(() => getRandomSuggestions());
  const hasData = !!current?.parsed;
  const {
    compactEmbedded,
    denseEmbedded,
    ultraDenseEmbedded,
    suggestionCardMinHeight,
    suggestionGridGap,
    suggestionColumns,
    emptyTopPadding,
    orbSize,
    orbIconSize,
    titleSize,
    emptyCopySize,
    chipMarginBottom,
    promptClamp,
  } = getChatViewportDensity({ embedded, viewport });
  const visibleSuggestions = suggestions;
  const suggestionHeaderHeight = ultraDenseEmbedded ? 26 : denseEmbedded ? 28 : 32;

  return (
    <div
      className="stagger-container"
      style={{
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        height: "100%", // This ensures the container takes the full height of the snap page
        width: "100%",
        flex: 1,
        minHeight: 0,
        boxSizing: "border-box",
        position: "relative",
      }}
    >
      <div style={{ width: "100%", maxWidth: 768, display: "flex", flexDirection: "column", height: "100%", position: "relative" }}>
      <style>{`
            @keyframes chatBubbleIn { from { opacity: 0; transform: translateY(8px) scale(0.97); } to { opacity: 1; transform: translateY(0) scale(1); } }
            @keyframes chatTypingPulse { 0%, 80%, 100% { transform: translateY(0); opacity: .3; } 40% { transform: translateY(-3px); opacity: 1; } }
            .chat-bubble-in { animation: chatBubbleIn .3s cubic-bezier(.16,1,.3,1) both; }
        `}</style>

      {/* ── MESSAGES AREA ── */}
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className="scroll-area"
        style={{
          flex: 1,
          overflowY: "auto",
          padding:
            messages.length === 0
              ? compactEmbedded
                ? "2px 12px 10px"
                : "8px 14px 18px"
              : "18px 14px 16px",
          display: "flex",
          flexDirection: "column",
          gap: 6,
          // Let flexbox naturally push elements around instead of hardcoding justify-content inside a scrolling container
          touchAction: "pan-y pinch-zoom",
          overscrollBehavior: "contain none",
        }}
      >
        {messages.length === 0 ? (
          /* ── EMPTY STATE ── */
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "flex-start",
              minHeight: messages.length === 0 ? "auto" : "100%",
              width: "100%",
              maxWidth: compactEmbedded ? "100%" : 560,
              margin: "0 auto",
              padding: `${emptyTopPadding}px ${compactEmbedded ? 8 : 14}px 0`,
              textAlign: "center",
              animation: "fadeIn .5s ease",
            }}
          >
            <div
              style={{
                position: "relative",
                width: orbSize,
                height: orbSize,
                borderRadius: "50%",
                background: T.bg.card,
                border: `1px solid ${T.border.subtle}`,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                marginBottom: ultraDenseEmbedded ? 4 : denseEmbedded ? 6 : compactEmbedded ? 8 : 10,
                flexShrink: 0,
              }}
            >
              <MessageCircle
                size={orbIconSize}
                color={T.text.primary}
                strokeWidth={1.5}
                style={{ position: "relative" }}
              />
            </div>
            <h3
              style={{
                fontSize: titleSize,
                fontWeight: 850,
                color: T.text.primary,
                marginBottom: denseEmbedded ? 3 : 4,
                letterSpacing: 0,
              }}
            >
              Ask Anything
            </h3>
            <p
              style={{
                fontSize: emptyCopySize,
                color: T.text.secondary,
                lineHeight: compactEmbedded ? 1.35 : 1.5,
                fontWeight: 500,
                maxWidth: ultraDenseEmbedded ? 236 : 300,
                marginBottom: chipMarginBottom,
              }}
            >
              {hasData
                ? "Your latest financial briefing is loaded. Ask follow-up questions about your money."
                : "Run your first weekly briefing to unlock personalized insights."}
            </p>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 6,
                marginBottom: chipMarginBottom + 2,
                padding: ultraDenseEmbedded ? "4px 10px" : denseEmbedded ? "5px 11px" : "6px 14px",
                borderRadius: 99,
                background: `${T.status.green}10`,
                border: `1px solid ${T.status.green}20`,
              }}
            >
              <span
                style={{
                  fontSize: 9,
                  color: T.status.green,
                  fontWeight: 800,
                  fontFamily: T.font.mono,
                  letterSpacing: "0.06em",
                  textTransform: "uppercase",
                }}
              >
                PRIVACY-FIRST
              </span>
            </div>

            {/* Suggestion quick picks */}
            <div
              style={{
                position: "relative",
                width: "100%",
                margin: compactEmbedded ? "0 -6px" : "0 -10px",
                paddingTop: 0,
                paddingRight: compactEmbedded ? 6 : 10,
                paddingBottom: ultraDenseEmbedded ? 0 : denseEmbedded ? 2 : 6,
                paddingLeft: compactEmbedded ? 6 : 10,
              }}
            >
              <div
                className="scroll-area hide-scrollbar"
                style={{
                  display: "grid",
                  gridTemplateColumns: suggestionColumns === 1
                      ? "1fr"
                      : "1fr 1fr",
                  gap: suggestionGridGap,
                  width: "100%",
                  paddingBottom: 0,
                }}
              >
                {visibleSuggestions.map((s, i) => {
                  const SuggestionIcon = getCatalystSuggestionIcon(s.label);

                  return (
                <button type="button"
                  key={i}
                  className="card-press"
                  onClick={() => sendMessage(s.text)}
                  disabled={isStreaming || (isGatingEnforced() && !chatQuota.allowed)}
                  style={{
                    display: "grid",
                    gridTemplateRows: `${suggestionHeaderHeight}px auto`,
                    alignContent: "start",
                    alignItems: "start",
                    gap: ultraDenseEmbedded ? 5 : denseEmbedded ? 6 : 8,
                    padding: ultraDenseEmbedded ? "8px" : denseEmbedded ? "9px" : compactEmbedded ? "10px" : "13px",
                    borderRadius: T.radius.md,
                    border: `1px solid ${s.color}22`,
                    borderTop: `2px solid ${s.color}72`,
                    background: `${s.color}08`,
                    color: T.text.primary,
                    fontSize: ultraDenseEmbedded ? 11.5 : denseEmbedded ? 12 : compactEmbedded ? 12.5 : 13.5,
                    fontWeight: 780,
                    cursor: "pointer",
                    textAlign: "left",
                    lineHeight: 1.3,
                    width: "100%",
                    minHeight: suggestionCardMinHeight,
                    transition: "transform .3s cubic-bezier(.16,1,.3,1), opacity .3s cubic-bezier(.16,1,.3,1), background-color .3s cubic-bezier(.16,1,.3,1), border-color .3s cubic-bezier(.16,1,.3,1), color .3s cubic-bezier(.16,1,.3,1), box-shadow .3s cubic-bezier(.16,1,.3,1)",
                    animation: `chatBubbleIn .5s cubic-bezier(.16,1,.3,1) ${i * 0.08}s both`,
                  }}
                >
                  <span
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 8,
                      alignSelf: "start",
                      height: suggestionHeaderHeight,
                      minWidth: 0,
                      width: "100%",
                    }}
                  >
                    <span
                      style={{
                        width: suggestionHeaderHeight,
                        height: suggestionHeaderHeight,
                        borderRadius: T.radius.sm,
                        border: `1px solid ${s.color}24`,
                        background: `${s.color}12`,
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        flexShrink: 0,
                      }}
                    >
                      <SuggestionIcon
                        size={ultraDenseEmbedded ? 18 : denseEmbedded ? 19 : 22}
                        color={s.color}
                        strokeWidth={2.2}
                      />
                    </span>
                    <span
                      style={{
                        color: s.color,
                        fontFamily: T.font.mono,
                        fontSize: ultraDenseEmbedded ? 8 : denseEmbedded ? 8.5 : 9.5,
                        fontWeight: 900,
                        letterSpacing: 0,
                        lineHeight: 1,
                        minWidth: 0,
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        textTransform: "uppercase",
                        whiteSpace: "nowrap",
                      }}
                    >
                      {s.label}
                    </span>
                  </span>
                  <span
                    style={{
                      display: "block",
                      alignSelf: "start",
                      overflow: promptClamp > 0 ? "hidden" : "visible",
                      lineHeight: 1.28,
                      minHeight: promptClamp > 0 ? `${promptClamp * 1.28}em` : undefined,
                      paddingTop: ultraDenseEmbedded ? 0 : 1,
                      whiteSpace: "normal",
                      wordBreak: "break-word",
                      textWrap: "pretty",
                      textAlign: "left",
                      width: "100%",
                      ...(promptClamp > 0
                        ? {
                            display: "-webkit-box",
                            WebkitBoxOrient: "vertical" as const,
                            WebkitLineClamp: promptClamp,
                          }
                        : null),
                    }}
                  >
                    {s.text}
                  </span>
                </button>
                  );
                })}
              </div>
              

            </div>
            {/* Removed the small informational text for a cleaner empty state (less clutter is better) */}
          </div>
        ) : (
          /* ── MESSAGE BUBBLES ── */
          <>
            {messages.map((msg, i) => {
              const isUser = msg.role === "user";
              const isLatestAssistant = !isUser && i === messages.length - 1 && isStreaming;
              const feedbackMessageId = !isUser && typeof msg.ts === "number" ? String(msg.ts) : null;
              const feedback = feedbackMessageId ? messageFeedback[feedbackMessageId] : null;
              const hasLaterAssistant = !isUser && messages.slice(i + 1).some((candidate) => candidate.role === "assistant");
              const shouldShowFeedback = Boolean(feedbackMessageId && !isLatestAssistant && !hasLaterAssistant);
              // Detect if previous or next message is from the same sender to adjust corner radiuses beautifully
              const prevIsSame = messages[i - 1]?.role === msg.role;
              const nextIsSame = messages[i + 1]?.role === msg.role;

              // Apple-style bubble radius logic:
              // For user (right): if next is same, right-bottom corner stays sharp. if prev is same, right-top stays sharp.
              // For assistant (left): inverse logic on the left side.
              const RADIUS = 22; // Elite large radius
              const SHARP = 4;   // Small notch

              const borderRadius = isUser
                ? `${RADIUS}px ${prevIsSame ? SHARP : RADIUS}px ${nextIsSame ? SHARP : RADIUS}px ${RADIUS}px`
                : `${prevIsSame ? SHARP : RADIUS}px ${RADIUS}px ${RADIUS}px ${nextIsSame ? SHARP : RADIUS}px`;

              return (
                <div
                  key={i}
                  className="chat-bubble-in"
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    alignItems: isUser ? "flex-end" : "flex-start",
                    animationDelay: `${Math.min(i * 0.03, 0.3)}s`,
                    marginBottom: nextIsSame ? 2 : 12,
                  }}
                >
                  <div
                    style={{
                      maxWidth: isUser ? "72%" : "79%",
                      minWidth: isUser ? "unset" : 0,
                      padding: isUser ? "10px 15px" : "12px 16px",
                      borderRadius: borderRadius,
                      background: isUser ? T.accent.gradient : T.bg.elevated,
                      border: isUser ? "none" : `1px solid ${T.border.subtle}`,
                      color: isUser ? "#fff" : T.text.primary,
                      fontSize: 13.5,
                      lineHeight: 1.5,
                      boxShadow: isUser ? `0 8px 24px rgba(123,94,167,0.3)` : T.shadow.card,
                      position: "relative",
                      wordBreak: "break-word",
                      letterSpacing: "-0.01em",
                    }}
                  >
                    {isUser ? (
                      <p style={{ margin: 0, fontWeight: 500 }}>{msg.content}</p>
                    ) : (
                      <div className="ask-ai-markdown">
                        <ChatMarkdown text={msg.content} isStreaming={isLatestAssistant} />
                      </div>
                    )}
                    {isLatestAssistant && (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: msg.content ? 12 : 4 }}>
                        <Skeleton height={14} width="90%" />
                        <Skeleton height={14} width="60%" />
                        <Skeleton height={14} width="75%" />
                      </div>
                    )}
                  </div>
                  {shouldShowFeedback && feedbackMessageId && (
                    <div
                      style={{
                        marginTop: 7,
                        marginLeft: 6,
                        display: "flex",
                        alignItems: "center",
                        gap: 6,
                        flexWrap: "wrap",
                        maxWidth: "88%",
                      }}
                    >
                      <span
                        style={{
                          color: T.text.dim,
                          fontSize: 10.5,
                          fontWeight: 700,
                          letterSpacing: "-0.01em",
                        }}
                      >
                        Was this useful?
                      </span>
                        <button
                          type="button"
                          onClick={() => recordMessageFeedback(feedbackMessageId, "helpful")}
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            gap: 6,
                            padding: "6px 10px",
                            borderRadius: 999,
                            border:
                              feedback?.verdict === "helpful"
                                ? `1px solid ${T.status.green}40`
                                : `1px solid ${T.border.subtle}`,
                            background:
                              feedback?.verdict === "helpful" ? `${T.status.green}14` : T.bg.surface,
                            color: feedback?.verdict === "helpful" ? T.status.green : T.text.secondary,
                            fontSize: 11,
                            fontWeight: 700,
                            cursor: "pointer",
                            transition: "border-color .2s ease, background-color .2s ease, color .2s ease",
                          }}
                        >
                          <CheckCircle2 size={12} />
                          Yes
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const revisionReasons: ChatFeedbackReason[] =
                              feedback?.verdict === "needs-work" && feedback.reasons.length > 0
                                ? feedback.reasons
                                : ["missed_context"];
                            recordMessageFeedback(feedbackMessageId, "needs-work", revisionReasons);
                            requestFeedbackRevision(i, revisionReasons);
                          }}
                          disabled={isStreaming}
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            gap: 6,
                            padding: "6px 10px",
                            borderRadius: 999,
                            border:
                              feedback?.verdict === "needs-work"
                                ? `1px solid ${T.accent.primary}45`
                                : `1px solid ${T.border.subtle}`,
                            background:
                              feedback?.verdict === "needs-work" ? `${T.accent.primary}14` : T.bg.surface,
                            color: feedback?.verdict === "needs-work" ? T.accent.primary : T.text.secondary,
                            fontSize: 11,
                            fontWeight: 700,
                            cursor: isStreaming ? "not-allowed" : "pointer",
                            opacity: isStreaming ? 0.55 : 1,
                            transition: "border-color .2s ease, background-color .2s ease, color .2s ease",
                          }}
                        >
                          <ArrowUpRight size={12} />
                          Improve
                        </button>
                      {feedback?.verdict === "helpful" && (
                        <span style={{ color: T.text.dim, fontSize: 10.5, fontWeight: 700 }}>
                          Saved
                        </span>
                      )}
                    </div>
                  )}
                </div>
              );
            })}

            {isStreaming && !liveAssistantPreview && (
              <div
                className="chat-bubble-in"
                style={{
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "flex-start",
                  marginBottom: 12,
                }}
              >
                <div
                  style={{
                    maxWidth: "79%",
                    minWidth: 168,
                    padding: "12px 15px",
                    borderRadius: "22px 22px 22px 6px",
                    background: T.bg.elevated,
                    border: `1px solid ${T.border.subtle}`,
                    color: T.text.primary,
                    boxShadow: T.shadow.card,
                    display: "flex",
                    flexDirection: "column",
                    gap: 10,
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <div
                      style={{
                        width: 24,
                        height: 24,
                        borderRadius: 12,
                        background: T.accent.gradient,
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        boxShadow: `0 6px 16px ${T.accent.primary}30`,
                        flexShrink: 0,
                      }}
                    >
                      <Zap size={13} color="#fff" strokeWidth={2.3} />
                    </div>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontSize: 13, fontWeight: 800, color: T.text.primary }}>
                        {assistantPhase === "replying" ? "Catalyst is replying" : "Catalyst is thinking"}
                      </div>
                      <div style={{ fontSize: 10.5, color: T.text.secondary, marginTop: 2, lineHeight: 1.35 }}>
                        {assistantPhase === "replying"
                          ? "Finishing the answer from your live financial context."
                          : "Reviewing your latest financial context before replying."}
                      </div>
                    </div>
                  </div>
                  <TypingDots />
                </div>
              </div>
            )}
          </>
        )}
        <div ref={messagesEndRef} style={{ height: 1, flexShrink: 0 }} />
      </div>

      {/* ── Scroll-down FAB ── */}
      {showScrollDown && (
        <button type="button"
          onClick={() => scrollToBottom()}
          style={{
            position: "absolute",
            bottom: 72,
            right: 16,
            zIndex: 10,
            width: 36,
            height: 36,
            borderRadius: 18,
            background: T.bg.glass,
            backdropFilter: "blur(12px)",
            WebkitBackdropFilter: "blur(12px)",
            border: `1px solid ${T.border.default}`,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            cursor: "pointer",
            boxShadow: T.shadow.elevated,
            animation: "chatBubbleIn .2s ease both",
            color: T.text.primary,
          }}
        >
          <ArrowDown size={16} strokeWidth={2.5} />
        </button>
      )}

      {/* ── INPUT BAR ── */}
      <div
        style={{
          padding: compactEmbedded ? "4px 12px 7px" : "6px 12px 10px",
          borderTop: `1px solid ${T.accent.primary}22`,
          background: `linear-gradient(180deg, ${T.bg.canvas}ee 0%, ${T.bg.canvas}fb 100%)`,
          flexShrink: 0,
        }}
      >
        {error && !isStreaming && (
          <div
            style={{
              marginBottom: 10,
              display: "flex",
              alignItems: "flex-start",
              gap: 8,
              padding: "10px 12px",
              borderRadius: T.radius.lg,
              background: isLikelyNetworkError(error) ? `${T.status.amber}12` : T.status.redDim,
              border: `1px solid ${isLikelyNetworkError(error) ? `${T.status.amber}35` : `${T.status.red}25`}`,
            }}
          >
            <AlertTriangle
              size={14}
              color={isLikelyNetworkError(error) ? T.status.amber : T.status.red}
              style={{ flexShrink: 0, marginTop: 1 }}
            />
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 12, fontWeight: 800, color: T.text.primary, marginBottom: 3 }}>
                {isLikelyNetworkError(error) ? "Ask AI unavailable" : "Ask AI error"}
              </div>
              <div style={{ fontSize: 12, color: T.text.secondary, lineHeight: 1.5 }}>{error}</div>
            </div>
          </div>
        )}
        {!online && !error && (
          <div
            style={{
              marginBottom: 10,
              display: "flex",
              alignItems: "flex-start",
              gap: 8,
              padding: "10px 12px",
              borderRadius: T.radius.lg,
              background: `${T.status.amber}12`,
              border: `1px solid ${T.status.amber}30`,
            }}
          >
            <AlertTriangle
              size={14}
              color={T.status.amber}
              style={{ flexShrink: 0, marginTop: 1 }}
            />
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 12, fontWeight: 800, color: T.text.primary, marginBottom: 3 }}>
                Ask AI offline
              </div>
              <div style={{ fontSize: 12, color: T.text.secondary, lineHeight: 1.5 }}>
                Existing chats still open locally, but new questions need an internet connection.
              </div>
            </div>
          </div>
        )}
        {showChatQuotaStatus && (proEnabled || chatQuota.remaining <= 1 || chatQuota.remaining === 0 || hasQuotaModelSwitch) && (
          <div
            style={{
              marginBottom: compactEmbedded ? 5 : 6,
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: compactEmbedded ? 6 : 8,
              padding: compactEmbedded ? "5px 8px" : "6px 9px",
              borderRadius: compactEmbedded ? 12 : 14,
              background: `${chatQuotaTone}10`,
              border: `1px solid ${chatQuotaTone}22`,
              flexWrap: "nowrap",
            }}
          >
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: compactEmbedded ? 8.8 : 9.5, fontWeight: 850, color: chatQuotaTone, letterSpacing: "0.06em", textTransform: "uppercase" }}>
                Daily quota
              </div>
              <div style={{ fontSize: compactEmbedded ? 10.5 : 11, fontWeight: 760, color: T.text.primary, marginTop: 1, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                {chatQuotaStatusCopy}
              </div>
            </div>
            <div style={{ width: proEnabled ? (compactEmbedded ? 92 : 108) : 98, textAlign: "right", marginLeft: "auto", flexShrink: 0 }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "flex-end", gap: compactEmbedded ? 6 : 8 }}>
                <div style={{ fontSize: compactEmbedded ? 9.8 : 10.5, fontWeight: 750, color: T.text.secondary }}>
                  {chatQuotaModelLabel}
                </div>
                {!proEnabled && (
                  <button
                    type="button"
                    onClick={() => setShowPaywall(true)}
                    className="hover-btn"
                    style={{
                      minHeight: 28,
                      minWidth: 0,
                      padding: "5px 9px",
                      borderRadius: 999,
                      border: `1px solid ${T.accent.primary}36`,
                      background: `${T.accent.primary}14`,
                      color: T.accent.primary,
                      fontSize: 10,
                      fontWeight: 850,
                      letterSpacing: "0.04em",
                      textTransform: "uppercase",
                      gap: 5,
                      whiteSpace: "nowrap",
                    }}
                  >
                    <Zap size={11} />
                    Pro
                  </button>
                )}
              </div>
              <div style={{ marginTop: compactEmbedded ? 4 : 5, width: "100%", height: 4, background: T.border.subtle, borderRadius: 999, overflow: "hidden" }}>
                <div
                  style={{
                    height: "100%",
                    width: `${Math.max(0, Math.min(100, (chatQuota.remaining / Math.max(chatQuota.limit, 1)) * 100))}%`,
                    background: chatQuotaTone,
                    borderRadius: 999,
                    transition: "width 0.5s var(--spring-elastic), background 0.3s ease",
                  }}
                />
              </div>
              {hasQuotaModelSwitch && (
                <div style={{
                  marginTop: compactEmbedded ? 6 : 8,
                  display: "flex",
                  justifyContent: "flex-end",
                  flexWrap: "wrap",
                  gap: 6,
                }}>
                  {alternateChatModels.map((option) => (
                    <button
                      key={option.modelId}
                      type="button"
                      onClick={() => handleQuotaModelSwitch(option.modelId)}
                      className="hover-btn"
                      style={{
                        minHeight: 28,
                        padding: "6px 9px",
                        borderRadius: 999,
                        border: `1px solid ${T.accent.primary}34`,
                        background: `${T.accent.primary}14`,
                        color: T.accent.primary,
                        fontSize: 10,
                        fontWeight: 850,
                        letterSpacing: "0.02em",
                        whiteSpace: "nowrap",
                      }}
                    >
                      Switch to {getChatModelDisplayName(option.modelId)} · {option.remaining} left
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
        <form
          onSubmit={handleSubmit}
          style={{
            display: "flex",
            alignItems: "flex-end",
            gap: 0,
          }}
        >
          <div
            style={{
              flex: 1,
              position: "relative",
              minHeight: compactEmbedded ? 42 : 46,
              background: inputFocused
                ? `linear-gradient(90deg, ${T.accent.primary}08, transparent 45%, ${T.accent.emerald}08)`
                : "transparent",
              borderTop: `1px solid ${inputFocused ? `${T.accent.primary}72` : T.border.subtle}`,
              borderBottom: `1px solid ${inputFocused ? `${T.accent.emerald}68` : `${T.accent.emerald}24`}`,
              borderRadius: 0,
              transition: "background .18s ease, border-color .18s ease",
              boxShadow: "none",
              display: "flex",
              alignItems: "center",
              padding: compactEmbedded ? "5px 0 5px 0" : "6px 0 6px 0",
            }}
          >
            <textarea
              data-unstyled="true"
              ref={inputRef}
              value={input}
              onChange={e => {
                setInput(e.target.value);
                // Auto-resize
                e.target.style.height = "auto";
                e.target.style.height = Math.min(e.target.scrollHeight, 120) + "px";
              }}
              onKeyDown={handleKeyDown}
              onFocus={() => setInputFocused(true)}
              onBlur={() => setInputFocused(false)}
              placeholder={
                isStreaming
                  ? assistantPhase === "replying"
                    ? "Catalyst is replying..."
                    : "Catalyst is thinking..."
                  : online
                    ? "Ask about your finances..."
                    : "Reconnect to ask AI..."
              }
              disabled={isStreaming}
              rows={1}
              style={{
                flex: 1,
                padding: compactEmbedded ? "6px 10px 6px 12px" : "7px 12px 7px 12px",
                background: "transparent",
                border: "none",
                outline: "none",
                color: T.text.primary,
                fontSize: 13.5,
                lineHeight: 1.32,
                fontFamily: T.font.sans,
                resize: "none",
                maxHeight: compactEmbedded ? 82 : 92,
                minHeight: compactEmbedded ? 18 : 19,
                WebkitUserSelect: "text",
                userSelect: "text",
                boxShadow: "none",
              }}
            />

            {isStreaming ? (
              <button
                type="button"
                onClick={cancelStream}
                aria-label="Stop generating response"
                title="Stop generating response"
                onMouseOver={e => e.currentTarget.style.transform = "scale(0.95)"}
                onMouseOut={e => e.currentTarget.style.transform = "scale(1)"}
                style={{
                width: compactEmbedded ? 32 : 34,
                height: compactEmbedded ? 32 : 34,
                  borderRadius: 8,
                  flexShrink: 0,
                  border: `1px solid ${T.status.red}44`,
                  background: `${T.status.red}12`,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  cursor: "pointer",
                  transition: "transform .3s var(--spring-elastic), opacity .3s var(--spring-elastic), background-color .3s var(--spring-elastic), border-color .3s var(--spring-elastic), color .3s var(--spring-elastic), box-shadow .3s var(--spring-elastic)",
                }}
              >
                <div
                  style={{
                    width: 12,
                    height: 12,
                    borderRadius: 3,
                    background: T.status.red,
                  }}
                />
              </button>
            ) : (
              <button
                type="submit"
                disabled={!input.trim() || !online}
                aria-label="Send message"
                title="Send message"
                style={{
                  width: compactEmbedded ? 32 : 34,
                  height: compactEmbedded ? 32 : 34,
                  borderRadius: 8,
                  flexShrink: 0,
                  border: `1px solid ${input.trim() && online ? `${T.accent.primary}44` : "transparent"}`,
                  borderLeft: `1px solid ${input.trim() && online ? `${T.accent.primary}44` : T.border.subtle}`,
                  background: input.trim() && online ? `${T.accent.primary}12` : "transparent",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  cursor: input.trim() && online ? "pointer" : "default",
                  transition: "transform .4s var(--spring-elastic), opacity .4s var(--spring-elastic), background-color .4s var(--spring-elastic), border-color .4s var(--spring-elastic), color .4s var(--spring-elastic), box-shadow .4s var(--spring-elastic)",
                  transform: input.trim() && online ? "scale(1)" : "scale(0.9)",
                  opacity: input.trim() && online ? 1 : 0.5,
                }}
              >
                <ArrowUpRight
                  size={18}
                  strokeWidth={2.5}
                  color={input.trim() && online ? T.accent.primary : T.text.muted}
                />
              </button>
            )}
          </div>
        </form>

        {/* Privacy & Provider info */}
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            marginTop: compactEmbedded ? 3 : 5,
            fontSize: compactEmbedded ? 8.8 : 9.5,
            color: T.text.dim,
            fontFamily: T.font.sans,
            lineHeight: compactEmbedded ? 1.2 : 1.45,
            textAlign: "center",
            gap: 2,
          }}
        >
          {chatQuota.limit !== Infinity ? (
            <span style={{ opacity: 0.8 }}>
              {chatQuota.modelId === "gpt-5-mini"
                ? "Catalyst AI CFO"
                : chatQuota.modelId === "gpt-5-nano"
                  ? "Catalyst AI"
                  : chatQuota.modelId === "gpt-5.1"
                    ? "Catalyst AI Boardroom"
                  : "Catalyst AI"}{" "}
              · daily quota active
            </span>
          ) : (
            <span style={{ opacity: 0.8 }}>Encrypted local chat history auto-expires after 24 hours</span>
          )}
        </div>

        {showPaywall && (
          <Suspense fallback={null}>
            <LazyProPaywallTyped onClose={() => setShowPaywall(false)} source="askai" />
          </Suspense>
        )}
      </div>
      </div>
    </div>
  );
});
