import type { Card as PortfolioCard, Renewal } from "../../types/index.js";
import type { CardBenefitCredit } from "../cardBenefits.js";
import type { TrackedCardIncentive } from "../cardIncentives.js";
import { getLoyaltyProgramDaysUntilRisk, getLoyaltyProgramRiskDate, type LoyaltyProgram } from "../loyaltyPrograms.js";
import {
  getEffectiveRewardOfferUsedValue,
  getRewardOfferUtilizationTarget,
  isRewardOfferTermsDecisionReady,
  type RewardOffer,
} from "../rewardOffers.js";
import type { SignupBonusProgress } from "../signupBonuses.js";
import { localIsoDate } from "../dateHelpers.js";
import { getRenewalIntroEndDate } from "../renewalSchedule.js";
import { toCents } from "../moneyMath.js";

export const NOTIFICATION_RULE_IDS = [
  "renewalPriceRise",
  "rewardCapNearing",
  "signupBonusDeadline",
  "cardIncentiveDeadline",
  "benefitCreditExpiry",
  "trackedOfferExpiry",
  "loyaltyExpiry",
  "missedRewardsWeekly",
  "trialValueSummary",
  "promoEnding",
] as const;

export type NotificationRuleId = typeof NOTIFICATION_RULE_IDS[number];

export interface NotificationRuleConfig {
  enabled: boolean;
  id: number;
  title: string;
  body: string;
  route: string;
  iconColor: string;
  minDelayMinutes: number;
  minQuietHours: number;
  maxPerDay: number;
  maxPerWeek: number;
  daysBefore?: number;
  minAmountCents?: number;
  thresholdPct?: number;
}

export interface NotificationRuleCandidate {
  ruleId: NotificationRuleId;
  notificationId: number;
  title: string;
  body: string;
  route: string;
  iconColor: string;
  minDelayMinutes: number;
  dedupeKey: string;
  priority: number;
}

export type UsedCaps = Record<string, number | string | null | undefined>;

export interface MissedRewardsNotificationInput {
  totalMissedValue?: number | string | null;
  missedTransactionCount?: number | string | null;
  details?: Array<{
    merchantName?: string | null;
    optimalCard?: string | null;
    usedCard?: string | null;
    delta?: number | string | null;
  }> | null;
}

export interface TrialValueNotificationInput {
  startedAt: string;
  expiresAt: string;
  valueCents: number;
  alreadySent?: boolean;
}

function toDateOnly(value: Date) {
  return localIsoDate(value);
}

function parseIsoDate(value: unknown) {
  const text = String(value || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return null;
  const date = new Date(`${text}T12:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === text ? date : null;
}

function daysBetween(left: Date, right: Date) {
  const start = new Date(Date.UTC(left.getUTCFullYear(), left.getUTCMonth(), left.getUTCDate()));
  const end = new Date(Date.UTC(right.getUTCFullYear(), right.getUTCMonth(), right.getUTCDate()));
  return Math.round((end.getTime() - start.getTime()) / 86400000);
}

function weekKey(date: Date) {
  const copy = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const day = copy.getUTCDay() || 7;
  copy.setUTCDate(copy.getUTCDate() - day + 1);
  return copy.toISOString().slice(0, 10);
}

function toNumber(value: unknown) {
  const number = typeof value === "string" ? Number(value.replace(/[^0-9.-]/g, "")) : Number(value);
  return Number.isFinite(number) ? number : 0;
}

function toCount(value: unknown) {
  return Math.max(0, Math.floor(toNumber(value)));
}

function safeKey(value: unknown, fallback: string) {
  return String(value || fallback).replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 48) || fallback;
}

function pickSoonestDate(...values: unknown[]) {
  return values
    .map(parseIsoDate)
    .filter(Boolean)
    .sort((left, right) => (left as Date).getTime() - (right as Date).getTime())[0] || null;
}

function buildCandidate(
  ruleId: NotificationRuleId,
  config: NotificationRuleConfig,
  dedupeKey: string,
  priority: number,
  overrides: Partial<Pick<NotificationRuleCandidate, "title" | "body" | "route" | "iconColor">> = {}
): NotificationRuleCandidate {
  return {
    ruleId,
    notificationId: config.id,
    title: overrides.title || config.title,
    body: overrides.body || config.body,
    route: overrides.route || config.route,
    iconColor: overrides.iconColor || config.iconColor,
    minDelayMinutes: config.minDelayMinutes,
    dedupeKey,
    priority,
  };
}

export function evaluateRenewalPriceRiseRule({
  renewals = [],
  config,
  now = new Date(),
}: {
  renewals?: Renewal[] | null | undefined;
  config: NotificationRuleConfig;
  now?: Date;
}): NotificationRuleCandidate | null {
  if (!config.enabled) return null;
  const today = toDateOnly(now);
  const daysBefore = Math.max(0, Number(config.daysBefore ?? 7));
  const minAmountCents = Math.max(0, Number(config.minAmountCents ?? 25000));
  const matches = (Array.isArray(renewals) ? renewals : [])
    .filter((renewal) => renewal && !renewal.isCancelled && !renewal.archivedAt && renewal.status !== "cancelled")
    .map((renewal) => {
      const due = parseIsoDate(renewal.nextDue);
      if (!due) return null;
      const daysUntilDue = daysBetween(new Date(`${today}T12:00:00Z`), due);
      const amountCents = toCents(renewal.amount);
      if (daysUntilDue < 0 || daysUntilDue > daysBefore || amountCents < minAmountCents) return null;
      return { renewal, daysUntilDue, amountCents };
    })
    .filter(Boolean) as Array<{ renewal: Renewal; daysUntilDue: number; amountCents: number }>;

  if (!matches.length) return null;
  matches.sort((left, right) => left.daysUntilDue - right.daysUntilDue || right.amountCents - left.amountCents);
  const selected = matches[0] as { renewal: Renewal; daysUntilDue: number; amountCents: number };
  const renewalKey = safeKey(selected.renewal.id || selected.renewal.name || selected.renewal.nextDue, "renewal");
  return buildCandidate(
    "renewalPriceRise",
    config,
    `renewal:${renewalKey}:${selected.renewal.nextDue}`,
    10 + selected.daysUntilDue,
    {
      title: "A bill needs a quick check",
      body: "A larger tracked bill is due soon. Review its timing in Bills so your cash plan stays comfortable.",
    }
  );
}

export function evaluatePromoEndingRule({
  renewals = [],
  config,
  now = new Date(),
}: {
  renewals?: Renewal[] | null | undefined;
  config: NotificationRuleConfig;
  now?: Date;
}): NotificationRuleCandidate | null {
  if (!config.enabled) return null;
  const today = toDateOnly(now);
  const daysBefore = Math.max(0, Number(config.daysBefore ?? 7));
  const matches = (Array.isArray(renewals) ? renewals : [])
    .filter((renewal) => renewal && !renewal.isCancelled && !renewal.archivedAt && renewal.status !== "cancelled")
    .map((renewal) => {
      const introEndDate = getRenewalIntroEndDate(renewal);
      const endDate = parseIsoDate(introEndDate);
      if (!endDate) return null;
      const daysUntilEnd = daysBetween(new Date(`${today}T12:00:00Z`), endDate);
      if (daysUntilEnd < 0 || daysUntilEnd > daysBefore) return null;
      return { renewal, introEndDate: introEndDate as string, daysUntilEnd };
    })
    .filter(Boolean) as Array<{ renewal: Renewal; introEndDate: string; daysUntilEnd: number }>;

  if (!matches.length) return null;
  matches.sort((left, right) => left.daysUntilEnd - right.daysUntilEnd);
  const selected = matches[0] as { renewal: Renewal; introEndDate: string; daysUntilEnd: number };
  const renewalKey = safeKey(selected.renewal.id || selected.renewal.name || selected.introEndDate, "renewal");
  return buildCandidate(
    "promoEnding",
    config,
    `promo-ending:${renewalKey}:${selected.introEndDate}`,
    15 + selected.daysUntilEnd,
    {
      title: "A promo is ending soon",
      body: "Review the upcoming renewal in Bills now so the next charge does not surprise you.",
    }
  );
}

export function evaluateRewardCapNearingRule({
  cards = [],
  usedCaps = {},
  config,
}: {
  cards?: PortfolioCard[] | null | undefined;
  usedCaps?: UsedCaps | null | undefined;
  config: NotificationRuleConfig;
}): NotificationRuleCandidate | null {
  if (!config.enabled) return null;
  const threshold = Math.max(0, Math.min(100, Number(config.thresholdPct ?? 85))) / 100;
  const matches = (Array.isArray(cards) ? cards : [])
    .filter((card) => card && !card.isCancelled)
    .map((card) => {
      const cardId = String(card.id || "");
      const cap = toNumber((card as { cap?: unknown }).cap);
      const used = toNumber(usedCaps?.[cardId]);
      if (!cardId || cap <= 0 || used <= 0) return null;
      const utilization = used / cap;
      if (utilization < threshold || utilization >= 1) return null;
      return { cardId, utilization };
    })
    .filter(Boolean) as Array<{ cardId: string; utilization: number }>;

  if (!matches.length) return null;
  matches.sort((left, right) => right.utilization - left.utilization);
  return buildCandidate("rewardCapNearing", config, `reward-cap:${matches[0]?.cardId || "card"}`, 20, {
    title: "A rewards cap is almost full",
    body: "Review Rewards before your next purchase so the rest of your spending stays on the best card.",
  });
}

export function evaluateSignupBonusDeadlineRule({
  progress = [],
  config,
}: {
  progress?: SignupBonusProgress[] | null | undefined;
  config: NotificationRuleConfig;
}): NotificationRuleCandidate | null {
  if (!config.enabled) return null;
  const daysBefore = Math.max(0, Number(config.daysBefore ?? 21));
  const matches = (Array.isArray(progress) ? progress : [])
    .filter((item) => item && item.status !== "target_reached" && item.status !== "expired")
    .filter((item) => Number(item.remainingSpend) > 0)
    .filter((item) => item.daysLeft != null && item.daysLeft >= 0 && item.daysLeft <= daysBefore)
    .sort((left, right) => (left.daysLeft ?? 999) - (right.daysLeft ?? 999));

  if (!matches.length) return null;
  const selected = matches[0] as SignupBonusProgress;
  const bonusId = safeKey(selected.bonus?.id || selected.bonus?.cardId, "signup-bonus");
  return buildCandidate("signupBonusDeadline", config, `signup-bonus:${bonusId}`, 30 + (selected.daysLeft ?? 0), {
    title: "A welcome bonus window is closing",
    body: "Review your bonus plan now and decide whether the remaining spend still fits your budget.",
  });
}

export function evaluateCardIncentiveDeadlineRule({
  incentives = [],
  config,
  now = new Date(),
}: {
  incentives?: TrackedCardIncentive[] | null | undefined;
  config: NotificationRuleConfig;
  now?: Date;
}): NotificationRuleCandidate | null {
  if (!config.enabled) return null;
  const today = toDateOnly(now);
  const daysBefore = Math.max(0, Number(config.daysBefore ?? 21));
  const matches = (Array.isArray(incentives) ? incentives : [])
    .filter((incentive) =>
      incentive &&
      incentive.kind === "earnings_match" &&
      !incentive.archivedAt &&
      Boolean(incentive.eligibilityConfirmedAt) &&
      incentive.status !== "received" &&
      incentive.status !== "cancelled" &&
      incentive.status !== "missed"
    )
    .map((incentive) => {
      const deadline = parseIsoDate(incentive.matchEndsAt);
      if (!deadline) return null;
      const daysUntilDeadline = daysBetween(new Date(`${today}T12:00:00Z`), deadline);
      if (daysUntilDeadline < 0 || daysUntilDeadline > daysBefore) return null;
      return { incentive, daysUntilDeadline };
    })
    .filter(Boolean) as Array<{ incentive: TrackedCardIncentive; daysUntilDeadline: number }>;

  if (!matches.length) return null;
  matches.sort((left, right) => left.daysUntilDeadline - right.daysUntilDeadline);
  const selected = matches[0] as { incentive: TrackedCardIncentive; daysUntilDeadline: number };
  return buildCandidate(
    "cardIncentiveDeadline",
    config,
    `card-incentive:${safeKey(selected.incentive.id, "incentive")}:${selected.incentive.matchEndsAt}`,
    32 + selected.daysUntilDeadline,
    {
      title: "A first-year match window is closing",
      body: "Review the projection in Rewards. Earned now stays separate, and the issuer-reported match stays potential until you mark it Confirmed received.",
    }
  );
}

export function evaluateBenefitCreditExpiryRule({
  benefits = [],
  config,
  now = new Date(),
}: {
  benefits?: CardBenefitCredit[] | null | undefined;
  config: NotificationRuleConfig;
  now?: Date;
}): NotificationRuleCandidate | null {
  if (!config.enabled) return null;
  const today = toDateOnly(now);
  const daysBefore = Math.max(0, Number(config.daysBefore ?? 21));
  const matches = (Array.isArray(benefits) ? benefits : [])
    .filter((benefit) => benefit && benefit.status === "active")
    .map((benefit) => {
      const deadline = pickSoonestDate(benefit.nextReset, benefit.expiresAt);
      if (!deadline) return null;
      const daysUntilDeadline = daysBetween(new Date(`${today}T12:00:00Z`), deadline);
      const remainingCents = toCents((Number(benefit.amount) || 0) - (Number(benefit.usedAmount) || 0));
      if (daysUntilDeadline < 0 || daysUntilDeadline > daysBefore || remainingCents <= 0) return null;
      return { benefit, daysUntilDeadline, remainingCents, deadlineKey: toDateOnly(deadline) };
    })
    .filter(Boolean) as Array<{ benefit: CardBenefitCredit; daysUntilDeadline: number; remainingCents: number; deadlineKey: string }>;

  if (!matches.length) return null;
  matches.sort((left, right) => left.daysUntilDeadline - right.daysUntilDeadline || right.remainingCents - left.remainingCents);
  const selected = matches[0] as { benefit: CardBenefitCredit; daysUntilDeadline: number; remainingCents: number; deadlineKey: string };
  return buildCandidate(
    "benefitCreditExpiry",
    config,
    `benefit-credit:${safeKey(selected.benefit.id || selected.benefit.cardId || selected.benefit.name, "credit")}:${selected.deadlineKey}`,
    35 + selected.daysUntilDeadline,
    {
      title: "A card credit is ready to use",
      body: "Review Rewards before the reset so an already-paid-for benefit does not go unused.",
    }
  );
}

export function evaluateTrackedOfferExpiryRule({
  offers = [],
  config,
  now = new Date(),
}: {
  offers?: RewardOffer[] | null | undefined;
  config: NotificationRuleConfig;
  now?: Date;
}): NotificationRuleCandidate | null {
  if (!config.enabled) return null;
  const today = toDateOnly(now);
  const daysBefore = Math.max(0, Number(config.daysBefore ?? 21));
  const matches = (Array.isArray(offers) ? offers : [])
    .map((offer) => {
      if (!isRewardOfferTermsDecisionReady(offer as RewardOffer, now)) return null;
      const deadline = pickSoonestDate(offer?.usageWindowEndsAt, offer?.expiresAt);
      if (!deadline) return null;
      const daysUntilDeadline = daysBetween(new Date(`${today}T12:00:00Z`), deadline);
      const targetValue = getRewardOfferUtilizationTarget(offer as RewardOffer);
      const usedValue = getEffectiveRewardOfferUsedValue(offer as RewardOffer, now);
      const remainingCents = toCents(Math.max(0, targetValue - usedValue));
      if (daysUntilDeadline < 0 || daysUntilDeadline > daysBefore || remainingCents <= 0) return null;
      return { offer: offer as RewardOffer, daysUntilDeadline, remainingCents, deadlineKey: toDateOnly(deadline) };
    })
    .filter(Boolean) as Array<{ offer: RewardOffer; daysUntilDeadline: number; remainingCents: number; deadlineKey: string }>;

  if (!matches.length) return null;
  matches.sort((left, right) => left.daysUntilDeadline - right.daysUntilDeadline || right.remainingCents - left.remainingCents);
  const selected = matches[0] as { offer: RewardOffer; daysUntilDeadline: number; remainingCents: number; deadlineKey: string };
  return buildCandidate(
    "trackedOfferExpiry",
    config,
    `tracked-offer:${safeKey(selected.offer.id || selected.offer.cardId || selected.offer.merchantName, "offer")}:${selected.deadlineKey}`,
    40 + selected.daysUntilDeadline,
    {
      title: "A tracked offer is expiring",
      body: "Review Rewards before the deadline so the remaining offer value does not get left behind.",
    }
  );
}

export function evaluateLoyaltyExpiryRule({
  programs = [],
  config,
  now = new Date(),
  proEnabled = false,
}: {
  programs?: LoyaltyProgram[] | null | undefined;
  config: NotificationRuleConfig;
  now?: Date;
  proEnabled?: boolean;
}): NotificationRuleCandidate | null {
  if (!config.enabled) return null;
  const daysBefore = Math.max(0, Number(config.daysBefore ?? 30));
  const matches = (Array.isArray(programs) ? programs : [])
    .filter((program) => program && program.status === "active")
    .filter((program) => program.expirationMode !== "inactivity" || proEnabled)
    .map((program) => ({ program, daysUntilRisk: getLoyaltyProgramDaysUntilRisk(program, now) }))
    .filter((item): item is { program: LoyaltyProgram; daysUntilRisk: number } =>
      item.daysUntilRisk != null && item.daysUntilRisk >= 0 && item.daysUntilRisk <= daysBefore
    )
    .sort((left, right) => left.daysUntilRisk - right.daysUntilRisk || right.program.balance - left.program.balance);

  if (!matches.length) return null;
  const selected = matches[0];
  const riskDate = selected ? getLoyaltyProgramRiskDate(selected.program) : null;
  if (!selected || !riskDate) return null;
  return buildCandidate(
    "loyaltyExpiry",
    config,
    `loyalty-expiry:${safeKey(selected.program.id, "program")}:${riskDate}`,
    45 + selected.daysUntilRisk,
    {
      title: "Keep an active rewards balance from expiring",
      body: "Review the activity estimate in Rewards now and choose the simplest way to keep the balance active.",
    }
  );
}

export function evaluateMissedRewardsWeeklyRule({
  missedRewards,
  config,
  now = new Date(),
}: {
  missedRewards?: MissedRewardsNotificationInput | null | undefined;
  config: NotificationRuleConfig;
  now?: Date;
  proEnabled?: boolean;
}): NotificationRuleCandidate | null {
  if (!config.enabled) return null;
  const totalCents = toCents(missedRewards?.totalMissedValue);
  const minAmountCents = Math.max(0, Number(config.minAmountCents ?? 200));
  const missedCount = toCount(missedRewards?.missedTransactionCount);
  if (totalCents < minAmountCents || missedCount <= 0) return null;

  const body = missedCount === 1
    ? "Catalyst found one recent card choice worth reviewing. Open the Ledger decision to improve the next purchase."
    : `Catalyst found ${missedCount} recent card choices worth reviewing. Open the Ledger decisions to improve the next purchase.`;

  return buildCandidate(
    "missedRewardsWeekly",
    config,
    `missed-rewards:${weekKey(now)}`,
    55,
    {
      title: "Your next card choice could earn more",
      body,
    }
  );
}

export function evaluateTrialValueSummaryRule({
  trial,
  config,
  now = new Date(),
}: {
  trial?: TrialValueNotificationInput | null;
  config: NotificationRuleConfig;
  now?: Date;
}): NotificationRuleCandidate | null {
  if (!config.enabled || !trial || trial.alreadySent) return null;
  const startedAt = new Date(trial.startedAt).getTime();
  const expiresAt = new Date(trial.expiresAt).getTime();
  if (!Number.isFinite(startedAt) || !Number.isFinite(expiresAt)) return null;
  const elapsedDays = Math.floor((now.getTime() - startedAt) / 86400000);
  if (elapsedDays < 5 || now.getTime() >= expiresAt) return null;
  const valueCents = Math.max(0, Math.round(Number(trial.valueCents) || 0));
  return buildCandidate(
    "trialValueSummary",
    config,
    `trial-value:${safeKey(trial.startedAt, "started")}`,
    50,
    {
      title: valueCents > 0 ? "Your trial has tracked activity to review" : "Your 7-day trial summary is ready",
      body: valueCents > 0
        ? "Tracked value changed during your trial. Open the summary to separate confirmed savings, estimates, and potential opportunities."
        : "Open your 7-day summary to review what Catalyst checked and what to do next.",
    }
  );
}

export function evaluateNotificationRules({
  renewals,
  cards,
  usedCaps,
  signupBonusProgress,
  cardIncentives,
  cardBenefits,
  trackedOffers,
  loyaltyPrograms,
  missedRewards,
  trialValue,
  proEnabled = false,
  configs,
  now = new Date(),
}: {
  renewals?: Renewal[] | null | undefined;
  cards?: PortfolioCard[] | null | undefined;
  usedCaps?: UsedCaps | null | undefined;
  signupBonusProgress?: SignupBonusProgress[] | null | undefined;
  cardIncentives?: TrackedCardIncentive[] | null | undefined;
  cardBenefits?: CardBenefitCredit[] | null | undefined;
  trackedOffers?: RewardOffer[] | null | undefined;
  loyaltyPrograms?: LoyaltyProgram[] | null | undefined;
  missedRewards?: MissedRewardsNotificationInput | null | undefined;
  trialValue?: TrialValueNotificationInput | null | undefined;
  proEnabled?: boolean;
  configs: Partial<Record<NotificationRuleId, NotificationRuleConfig | null>>;
  now?: Date;
}) {
  const candidates: Array<NotificationRuleCandidate | null> = [];
  if (configs.renewalPriceRise) candidates.push(evaluateRenewalPriceRiseRule({ renewals, config: configs.renewalPriceRise, now }));
  if (configs.promoEnding) candidates.push(evaluatePromoEndingRule({ renewals, config: configs.promoEnding, now }));
  if (configs.rewardCapNearing) candidates.push(evaluateRewardCapNearingRule({ cards, usedCaps, config: configs.rewardCapNearing }));
  if (configs.signupBonusDeadline) candidates.push(evaluateSignupBonusDeadlineRule({ progress: signupBonusProgress, config: configs.signupBonusDeadline }));
  if (configs.cardIncentiveDeadline) candidates.push(evaluateCardIncentiveDeadlineRule({ incentives: cardIncentives, config: configs.cardIncentiveDeadline, now }));
  if (configs.benefitCreditExpiry) candidates.push(evaluateBenefitCreditExpiryRule({ benefits: cardBenefits, config: configs.benefitCreditExpiry, now }));
  if (configs.trackedOfferExpiry) candidates.push(evaluateTrackedOfferExpiryRule({ offers: trackedOffers, config: configs.trackedOfferExpiry, now }));
  if (configs.loyaltyExpiry) candidates.push(evaluateLoyaltyExpiryRule({ programs: loyaltyPrograms, config: configs.loyaltyExpiry, now, proEnabled }));
  if (configs.missedRewardsWeekly) candidates.push(evaluateMissedRewardsWeeklyRule({ missedRewards, config: configs.missedRewardsWeekly, now, proEnabled }));
  if (configs.trialValueSummary) candidates.push(evaluateTrialValueSummaryRule({ trial: trialValue || null, config: configs.trialValueSummary, now }));
  return candidates
    .filter(Boolean)
    .sort((left, right) => (left as NotificationRuleCandidate).priority - (right as NotificationRuleCandidate).priority) as NotificationRuleCandidate[];
}
