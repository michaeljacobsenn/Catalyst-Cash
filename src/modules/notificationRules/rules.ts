import type { Card as PortfolioCard, Renewal } from "../../types/index.js";
import type { SignupBonusProgress } from "../signupBonuses.js";

export const NOTIFICATION_RULE_IDS = ["renewalPriceRise", "rewardCapNearing", "signupBonusDeadline"] as const;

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

function toDateOnly(value: Date) {
  return value.toISOString().slice(0, 10);
}

function parseIsoDate(value: unknown) {
  const text = String(value || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return null;
  const date = new Date(`${text}T12:00:00Z`);
  return Number.isFinite(date.getTime()) ? date : null;
}

function daysBetween(left: Date, right: Date) {
  const start = new Date(Date.UTC(left.getUTCFullYear(), left.getUTCMonth(), left.getUTCDate()));
  const end = new Date(Date.UTC(right.getUTCFullYear(), right.getUTCMonth(), right.getUTCDate()));
  return Math.round((end.getTime() - start.getTime()) / 86400000);
}

function toCents(value: unknown) {
  const number = typeof value === "string" ? Number(value.replace(/[^0-9.-]/g, "")) : Number(value);
  return Number.isFinite(number) ? Math.round(number * 100) : 0;
}

function toNumber(value: unknown) {
  const number = typeof value === "string" ? Number(value.replace(/[^0-9.-]/g, "")) : Number(value);
  return Number.isFinite(number) ? number : 0;
}

function buildCandidate(ruleId: NotificationRuleId, config: NotificationRuleConfig, dedupeKey: string, priority: number): NotificationRuleCandidate {
  return {
    ruleId,
    notificationId: config.id,
    title: config.title,
    body: config.body,
    route: config.route,
    iconColor: config.iconColor,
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
  const renewalKey = String(selected.renewal.id || selected.renewal.name || selected.renewal.nextDue || "renewal").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 48);
  return buildCandidate("renewalPriceRise", config, `renewal:${renewalKey}:${selected.renewal.nextDue}`, 10 + selected.daysUntilDue);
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
  return buildCandidate("rewardCapNearing", config, `reward-cap:${matches[0]?.cardId || "card"}`, 20);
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
    .filter((item) => item && item.status !== "completed" && item.status !== "expired")
    .filter((item) => Number(item.remainingSpend) > 0)
    .filter((item) => item.daysLeft != null && item.daysLeft >= 0 && item.daysLeft <= daysBefore)
    .sort((left, right) => (left.daysLeft ?? 999) - (right.daysLeft ?? 999));

  if (!matches.length) return null;
  const selected = matches[0] as SignupBonusProgress;
  const bonusId = String(selected.bonus?.id || selected.bonus?.cardId || "signup-bonus").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 48);
  return buildCandidate("signupBonusDeadline", config, `signup-bonus:${bonusId}`, 30 + (selected.daysLeft ?? 0));
}

export function evaluateNotificationRules({
  renewals,
  cards,
  usedCaps,
  signupBonusProgress,
  configs,
  now = new Date(),
}: {
  renewals?: Renewal[] | null | undefined;
  cards?: PortfolioCard[] | null | undefined;
  usedCaps?: UsedCaps | null | undefined;
  signupBonusProgress?: SignupBonusProgress[] | null | undefined;
  configs: Record<NotificationRuleId, NotificationRuleConfig | null>;
  now?: Date;
}) {
  const candidates: Array<NotificationRuleCandidate | null> = [];
  if (configs.renewalPriceRise) candidates.push(evaluateRenewalPriceRiseRule({ renewals, config: configs.renewalPriceRise, now }));
  if (configs.rewardCapNearing) candidates.push(evaluateRewardCapNearingRule({ cards, usedCaps, config: configs.rewardCapNearing }));
  if (configs.signupBonusDeadline) candidates.push(evaluateSignupBonusDeadlineRule({ progress: signupBonusProgress, config: configs.signupBonusDeadline }));
  return candidates
    .filter(Boolean)
    .sort((left, right) => (left as NotificationRuleCandidate).priority - (right as NotificationRuleCandidate).priority) as NotificationRuleCandidate[];
}
