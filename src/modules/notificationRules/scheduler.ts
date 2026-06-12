import type { Card as PortfolioCard, CatalystCashConfig, Renewal } from "../../types/index.js";
import { getFlag, getNotificationRuleConfig } from "../appConfig.js";
import { isDemoFinancialConfig } from "../demoReset.js";
import { log } from "../logger.js";
import { scheduleNotificationRuleNotification } from "../notifications.js";
import { db } from "../utils.js";
import {
  NOTIFICATION_RULE_IDS,
  evaluateNotificationRules,
  type NotificationRuleCandidate,
  type NotificationRuleConfig,
  type NotificationRuleId,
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

interface SchedulerDependencies {
  getFlagValue?: typeof getFlag;
  getRuleConfig?: typeof getNotificationRuleConfig;
  loadUsedCaps?: () => Promise<UsedCaps | null>;
  loadSignupBonusProgress?: () => Promise<unknown[] | null>;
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

async function defaultLoadSignupBonusProgress(cards: PortfolioCard[], financialConfig: CatalystCashConfig | null | undefined) {
  const { loadRewardDecisionContext } = await import("../rewardsDecisionContext.js");
  const context = await loadRewardDecisionContext({
    cards,
    customValuations: (financialConfig as { valuations?: Record<string, number> } | null | undefined)?.valuations || {},
  });
  return Array.isArray(context.signupBonusProgress) ? context.signupBonusProgress : [];
}

function getConfigs(deps: SchedulerDependencies = {}) {
  const getRuleConfig = deps.getRuleConfig || getNotificationRuleConfig;
  return Object.fromEntries(
    NOTIFICATION_RULE_IDS.map((ruleId) => [ruleId, getRuleConfig(ruleId) as NotificationRuleConfig | null])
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
  const [usedCaps, signupBonusProgress] = await Promise.all([
    (deps.loadUsedCaps || defaultLoadUsedCaps)(),
    deps.loadSignupBonusProgress ? deps.loadSignupBonusProgress() : defaultLoadSignupBonusProgress(normalizedCards, financialConfig),
  ]);
  const candidates = evaluateNotificationRules({
    renewals,
    cards: normalizedCards,
    usedCaps,
    signupBonusProgress: signupBonusProgress as never[],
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
    return { scheduled: true, ruleId: candidate.ruleId, dedupeKey: candidate.dedupeKey };
  }

  void log.info("notification-rules", "No notification rule candidate passed rate limits");
  return { scheduled: false, reason: "rate_limited" as const };
}
