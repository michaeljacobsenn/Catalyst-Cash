import type { Card as PortfolioCard, CatalystCashConfig, Renewal } from "../../types/index.js";
import { getFlag, getNotificationRuleConfig } from "../appConfig.js";
import { CARD_BENEFITS_KEY, normalizeCardBenefitCredits } from "../cardBenefits.js";
import { isDemoFinancialConfig } from "../demoReset.js";
import { LOYALTY_PROGRAMS_KEY, normalizeLoyaltyPrograms } from "../loyaltyPrograms.js";
import { log } from "../logger.js";
import { scheduleNotificationRuleNotification } from "../notifications.js";
import { normalizeRewardOffers } from "../rewardOffers.js";
import { ACTIVE_OFFERS_KEY } from "../rewardsDecisionContext.js";
import { hasPaidProAccess } from "../subscription.js";
import { db } from "../utils.js";
import {
  NOTIFICATION_RULE_IDS,
  evaluateNotificationRules,
  type NotificationRuleCandidate,
  type NotificationRuleConfig,
  type NotificationRuleId,
  type TrialValueNotificationInput,
  type UsedCaps,
} from "./rules.js";

export const NOTIFICATION_RULE_LEDGER_KEY = "notification-rules-ledger-v1";
export const USED_CAPS_KEY = "cw-used-caps";

interface NotificationRuleLedger {
  dayKey: string | null;
  dayCount: number;
  weekKey: string | null;
  weekCountByRule: Partial<Record<NotificationRuleId, number>>;
  lastDeliveredAtByRule: Partial<Record<NotificationRuleId, string>>;
  deliveredAtByDedupeKey: Record<string, string>;
}

interface RuleSchedulePayload {
  id: number;
  title: string;
  body: string;
  route: string;
  iconColor?: string;
  fireAt?: Date;
  ruleId?: string;
}

const TRIAL_VALUE_SUMMARY_CONFIG = {
  enabled: true,
  id: 6109,
  title: "Your Trial Results",
  body: "Open Catalyst Cash for your 7-day results.",
  route: "portfolio",
  iconColor: "#7B69D8",
  minDelayMinutes: 5,
  minQuietHours: 24,
  maxPerDay: 1,
  maxPerWeek: 1,
} satisfies NotificationRuleConfig;

interface SchedulerDependencies {
  getFlagValue?: typeof getFlag;
  getRuleConfig?: typeof getNotificationRuleConfig;
  loadUsedCaps?: () => Promise<UsedCaps | null>;
  loadSignupBonusProgress?: () => Promise<unknown[] | null>;
  loadCardBenefits?: () => Promise<unknown[] | null>;
  loadTrackedOffers?: () => Promise<unknown[] | null>;
  loadLoyaltyPrograms?: () => Promise<unknown[] | null>;
  loadRewardDecisionContext?: () => Promise<{ signupBonusProgress?: unknown[]; cardIncentives?: unknown[]; missedRewards?: unknown } | null>;
  loadMissedRewards?: () => Promise<unknown | null>;
  loadTrialValue?: () => Promise<TrialValueNotificationInput | null>;
  markTrialValueNotification?: () => Promise<boolean>;
  isPro?: () => Promise<boolean>;
  scheduleNotification?: (payload: RuleSchedulePayload) => Promise<boolean>;
  readLedger?: () => Promise<NotificationRuleLedger | null>;
  writeLedger?: (ledger: NotificationRuleLedger) => Promise<unknown>;
  now?: () => Date;
}

function dayKey(date: Date) {
  return date.toISOString().slice(0, 10);
}

function weekKey(date: Date) {
  const copy = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const day = copy.getUTCDay() || 7;
  copy.setUTCDate(copy.getUTCDate() - day + 1);
  return copy.toISOString().slice(0, 10);
}

function normalizeLedger(value: unknown): NotificationRuleLedger {
  const source = value && typeof value === "object" && !Array.isArray(value) ? value as Partial<NotificationRuleLedger> : {};
  return {
    dayKey: typeof source.dayKey === "string" ? source.dayKey : null,
    dayCount: Number.isFinite(Number(source.dayCount)) ? Math.max(0, Number(source.dayCount)) : 0,
    weekKey: typeof source.weekKey === "string" ? source.weekKey : null,
    weekCountByRule: source.weekCountByRule && typeof source.weekCountByRule === "object" ? { ...source.weekCountByRule } : {},
    lastDeliveredAtByRule: source.lastDeliveredAtByRule && typeof source.lastDeliveredAtByRule === "object" ? { ...source.lastDeliveredAtByRule } : {},
    deliveredAtByDedupeKey: source.deliveredAtByDedupeKey && typeof source.deliveredAtByDedupeKey === "object" ? { ...source.deliveredAtByDedupeKey } as Record<string, string> : {},
  };
}

function resetRollingWindows(ledger: NotificationRuleLedger, now: Date) {
  const today = dayKey(now);
  const currentWeek = weekKey(now);
  if (ledger.dayKey !== today) {
    ledger.dayKey = today;
    ledger.dayCount = 0;
  }
  if (ledger.weekKey !== currentWeek) {
    ledger.weekKey = currentWeek;
    ledger.weekCountByRule = {};
  }
  return ledger;
}

function parseTime(value: unknown) {
  const time = new Date(String(value || "")).getTime();
  return Number.isFinite(time) ? time : null;
}

export function canScheduleNotificationRuleCandidate({
  candidate,
  config,
  ledger,
  now = new Date(),
}: {
  candidate: NotificationRuleCandidate;
  config: NotificationRuleConfig;
  ledger: NotificationRuleLedger;
  now?: Date;
}) {
  const nextLedger = resetRollingWindows(normalizeLedger(ledger), now);
  if (nextLedger.deliveredAtByDedupeKey[candidate.dedupeKey]) return false;
  if (nextLedger.dayCount >= Math.max(0, Number(config.maxPerDay) || 0)) return false;
  const weekCount = Number(nextLedger.weekCountByRule[candidate.ruleId] || 0);
  if (weekCount >= Math.max(0, Number(config.maxPerWeek) || 0)) return false;
  const lastDeliveredAt = parseTime(nextLedger.lastDeliveredAtByRule[candidate.ruleId]);
  const quietMs = Math.max(0, Number(config.minQuietHours) || 0) * 60 * 60 * 1000;
  if (lastDeliveredAt != null && now.getTime() - lastDeliveredAt < quietMs) return false;
  return true;
}

export function recordNotificationRuleDelivery({
  candidate,
  ledger,
  now = new Date(),
}: {
  candidate: NotificationRuleCandidate;
  ledger: NotificationRuleLedger;
  now?: Date;
}) {
  const nextLedger = resetRollingWindows(normalizeLedger(ledger), now);
  const timestamp = now.toISOString();
  nextLedger.dayCount += 1;
  nextLedger.weekCountByRule[candidate.ruleId] = Number(nextLedger.weekCountByRule[candidate.ruleId] || 0) + 1;
  nextLedger.lastDeliveredAtByRule[candidate.ruleId] = timestamp;
  nextLedger.deliveredAtByDedupeKey[candidate.dedupeKey] = timestamp;
  return nextLedger;
}

async function defaultLoadUsedCaps() {
  const value = await db.get(USED_CAPS_KEY).catch(() => null);
  return value && typeof value === "object" && !Array.isArray(value) ? value as UsedCaps : {};
}

async function defaultLoadRewardDecisionContext(cards: PortfolioCard[], financialConfig: CatalystCashConfig | null | undefined) {
  const { loadRewardDecisionContext } = await import("../rewardsDecisionContext.js");
  return await loadRewardDecisionContext({
    cards,
    customValuations:
      financialConfig?.customValuations ||
      (financialConfig as { valuations?: Record<string, number> } | null | undefined)?.valuations ||
      {},
  });
}

async function defaultLoadCardBenefits() {
  const value = await db.get(CARD_BENEFITS_KEY).catch(() => null);
  return normalizeCardBenefitCredits(value);
}

async function defaultLoadTrackedOffers() {
  const value = await db.get(ACTIVE_OFFERS_KEY).catch(() => null);
  return normalizeRewardOffers(value);
}

async function defaultLoadLoyaltyPrograms() {
  const value = await db.get(LOYALTY_PROGRAMS_KEY).catch(() => null);
  return normalizeLoyaltyPrograms(value);
}

async function defaultLoadTrialValue(): Promise<TrialValueNotificationInput | null> {
  const [trial, snapshot] = await Promise.all([
    import("../subscription/trial.js"),
    import("../valueProof/notificationSnapshot.js"),
  ]);
  const [lifecycle, current] = await Promise.all([
    trial.readTrialLifecycle(),
    snapshot.readValueProofNotificationSnapshot(),
  ]);
  if (!lifecycle || !current) return null;
  const baseline = lifecycle.startProof.totalFoundCents + lifecycle.startProof.missedRewardsCents;
  return {
    startedAt: lifecycle.startedAt,
    expiresAt: lifecycle.expiresAt,
    valueCents: Math.max(0, current.totalFoundCents + current.totalMissedCents - baseline),
    alreadySent: Boolean(lifecycle.valueNotificationAt),
  };
}

function getConfigs(deps: SchedulerDependencies = {}) {
  const getRuleConfig = deps.getRuleConfig || getNotificationRuleConfig;
  return Object.fromEntries(
    NOTIFICATION_RULE_IDS.map((ruleId) => {
      const configured = getRuleConfig(ruleId) as NotificationRuleConfig | null;
      if (configured || ruleId !== "trialValueSummary") return [ruleId, configured];
      return [ruleId, TRIAL_VALUE_SUMMARY_CONFIG];
    })
  ) as Record<NotificationRuleId, NotificationRuleConfig | null>;
}

export async function evaluateAndScheduleNotificationRules({
  renewals = [],
  cards = [],
  financialConfig,
  demoActive = false,
  deps = {},
}: {
  renewals?: Renewal[] | null;
  cards?: PortfolioCard[] | null;
  financialConfig?: CatalystCashConfig | null;
  demoActive?: boolean;
  deps?: SchedulerDependencies;
} = {}) {
  const now = deps.now?.() || new Date();
  if (demoActive || isDemoFinancialConfig(financialConfig)) return { scheduled: false, reason: "demo" as const };
  const flagEnabled = (deps.getFlagValue || getFlag)("notificationRules", false);
  if (!flagEnabled) return { scheduled: false, reason: "flag_disabled" as const };

  const configs = getConfigs(deps);
  const anyRuleEnabled = NOTIFICATION_RULE_IDS.some((ruleId) => configs[ruleId]?.enabled === true);
  if (!anyRuleEnabled) return { scheduled: false, reason: "rules_disabled" as const };

  const normalizedCards = Array.isArray(cards) ? cards : [];
  const [usedCaps, cardBenefits, trackedOffers, loyaltyPrograms, rewardDecisionContext, proEnabled] = await Promise.all([
    (deps.loadUsedCaps || defaultLoadUsedCaps)(),
    (deps.loadCardBenefits || defaultLoadCardBenefits)(),
    (deps.loadTrackedOffers || defaultLoadTrackedOffers)(),
    (deps.loadLoyaltyPrograms || defaultLoadLoyaltyPrograms)(),
    deps.loadRewardDecisionContext ? deps.loadRewardDecisionContext() : defaultLoadRewardDecisionContext(normalizedCards, financialConfig).catch((error) => {
      log.warn("notification-rules", "Failed to load reward decision context", { error });
      return null;
    }),
    deps.isPro ? deps.isPro() : hasPaidProAccess().catch(() => false),
  ]);
  const [signupBonusProgress, missedRewards, trialValue] = await Promise.all([
    deps.loadSignupBonusProgress
      ? deps.loadSignupBonusProgress()
      : Promise.resolve(Array.isArray(rewardDecisionContext?.signupBonusProgress) ? rewardDecisionContext.signupBonusProgress : []),
    deps.loadMissedRewards
      ? deps.loadMissedRewards()
      : Promise.resolve(rewardDecisionContext?.missedRewards || null),
    (deps.loadTrialValue || defaultLoadTrialValue)().catch(() => null),
  ]);
  const candidates = evaluateNotificationRules({
    renewals,
    cards: normalizedCards,
    usedCaps,
    signupBonusProgress: signupBonusProgress as never[],
    cardIncentives: Array.isArray(rewardDecisionContext?.cardIncentives) ? rewardDecisionContext.cardIncentives as never[] : [],
    cardBenefits: cardBenefits as never[],
    trackedOffers: trackedOffers as never[],
    loyaltyPrograms: loyaltyPrograms as never[],
    missedRewards: missedRewards as never,
    trialValue,
    proEnabled,
    configs,
    now,
  });
  if (!candidates.length) return { scheduled: false, reason: "no_candidate" as const };

  const readLedger = deps.readLedger || (() => db.get(NOTIFICATION_RULE_LEDGER_KEY).catch(() => null));
  const writeLedger = deps.writeLedger || ((ledger) => db.set(NOTIFICATION_RULE_LEDGER_KEY, ledger));
  const scheduleNotification = deps.scheduleNotification || scheduleNotificationRuleNotification;
  const ledger = normalizeLedger(await readLedger());

  for (const candidate of candidates) {
    const config = configs[candidate.ruleId];
    if (!config || !canScheduleNotificationRuleCandidate({ candidate, config, ledger, now })) continue;
    const fireAt = new Date(now.getTime() + Math.max(1, candidate.minDelayMinutes) * 60 * 1000);
    const scheduled = await scheduleNotification({
      id: candidate.notificationId,
      title: candidate.title,
      body: candidate.body,
      route: candidate.route,
      iconColor: candidate.iconColor,
      fireAt,
      ruleId: candidate.ruleId,
    });
    if (!scheduled) return { scheduled: false, reason: "permission_or_platform" as const };
    await writeLedger(recordNotificationRuleDelivery({ candidate, ledger, now }));
    if (candidate.ruleId === "trialValueSummary") {
      const markDelivered = deps.markTrialValueNotification || (async () => {
        const trial = await import("../subscription/trial.js");
        return trial.markTrialValueNotificationSent();
      });
      await markDelivered().catch(() => false);
    }
    return { scheduled: true, ruleId: candidate.ruleId, dedupeKey: candidate.dedupeKey };
  }

  void log.info("notification-rules", "No notification rule candidate passed rate limits");
  return { scheduled: false, reason: "rate_limited" as const };
}
