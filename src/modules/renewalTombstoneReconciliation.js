import { localIsoDate } from "./dateHelpers.js";
import { normalizeIsoDate, normalizeRenewalIntervalAmount, normalizeRenewalIntervalUnit } from "./renewalSchedule.js";
import { getRenewalTombstoneKeys } from "./renewalTombstones.js";

const VALID_DELETED_RENEWAL_INTENTS = new Set(["deleted", "cancelled"]);

function normalizeIntent(value) {
  const intent = String(value || "").trim().toLowerCase();
  return VALID_DELETED_RENEWAL_INTENTS.has(intent) ? intent : "";
}

function normalizeIntentMap(deletedIntents) {
  if (deletedIntents instanceof Map) return deletedIntents;
  if (!deletedIntents || typeof deletedIntents !== "object" || Array.isArray(deletedIntents)) return new Map();
  return new Map(Object.entries(deletedIntents).map(([key, value]) => [String(key), normalizeIntent(value)]));
}

function isCancelledRenewalRecord(renewal) {
  return Boolean(renewal?.isCancelled || renewal?.status === "cancelled" || renewal?.cancelledAt);
}

function filterPortfolioRenewals(renewals, deletedKeys, deletedIntents) {
  const intents = normalizeIntentMap(deletedIntents);
  return renewals.filter((renewal) => {
    const matchingKeys = getRenewalTombstoneKeys(renewal).filter((key) => deletedKeys.has(key));
    if (matchingKeys.length === 0) return true;
    const matchingIntents = matchingKeys.map((key) => intents.get(key)).filter(Boolean);
    return isCancelledRenewalRecord(renewal) && !matchingIntents.includes("deleted");
  });
}

function parseCancelledTombstoneKey(rawKey) {
  const key = String(rawKey || "");
  const merchant = key.match(/(?:^|\|)merchant:([^|]+)/)?.[1]?.trim() || "";
  const amountCents = Number(key.match(/(?:^|\|)amount:(\d+)/)?.[1] || 0);
  if (!merchant || !Number.isSafeInteger(amountCents) || amountCents <= 0) return null;
  return { key, merchant, amountCents };
}

const TOMBSTONE_LABEL_OVERRIDES = {
  chatgpt: "ChatGPT",
  icloud: "iCloud",
  ezpass: "EZPass",
};

function displayTombstoneText(value) {
  const clean = String(value || "").replace(/[^a-z0-9+&' -]+/gi, " ").replace(/\s+/g, " ").trim();
  if (!clean) return "";
  const override = TOMBSTONE_LABEL_OVERRIDES[clean.toLowerCase()];
  if (override) return override;
  return clean.replace(/\b\w/g, (character) => character.toUpperCase());
}

function inferNextDueFromDay(day, referenceDate) {
  const safeDay = Math.max(1, Math.min(31, Math.round(Number(day) || 0)));
  if (!safeDay) return undefined;
  const referenceKey = normalizeIsoDate(referenceDate) || localIsoDate();
  const [year, month] = referenceKey.split("-").map(Number);
  if (!year || !month) return undefined;
  const candidateForOffset = (monthOffset) => {
    const firstOfMonth = new Date(Date.UTC(year, month - 1 + monthOffset, 1, 12));
    const lastDay = new Date(Date.UTC(firstOfMonth.getUTCFullYear(), firstOfMonth.getUTCMonth() + 1, 0, 12)).getUTCDate();
    firstOfMonth.setUTCDate(Math.min(safeDay, lastDay));
    return firstOfMonth.toISOString().slice(0, 10);
  };
  const thisMonth = candidateForOffset(0);
  return thisMonth >= referenceKey ? thisMonth : candidateForOffset(1);
}

function buildRecoveredCancelledRenewals(deletedKeys, deletedIntents, referenceDate) {
  const intents = normalizeIntentMap(deletedIntents);
  const groups = new Map();
  for (const [key, intent] of intents.entries()) {
    if (intent !== "cancelled" || !deletedKeys.has(key)) continue;
    const parsed = parseCancelledTombstoneKey(key);
    if (!parsed) continue;
    const groupKey = `${parsed.merchant}|${parsed.amountCents}`;
    const group = groups.get(groupKey) || {
      merchant: parsed.merchant,
      amountCents: parsed.amountCents,
      keys: new Set(),
      interval: 1,
      intervalUnit: "months",
      dueDay: 0,
      chargedTo: "",
    };
    group.keys.add(parsed.key);
    const cadenceMatch = parsed.key.match(/(?:^|\|)cadence:(\d+):([^|]+)/);
    if (cadenceMatch) {
      group.interval = normalizeRenewalIntervalAmount(Number(cadenceMatch[1]) || 1, cadenceMatch[2]);
      group.intervalUnit = normalizeRenewalIntervalUnit(cadenceMatch[2]);
    }
    const dueDay = Number(parsed.key.match(/(?:^|\|)day:(\d{1,2})/)?.[1] || 0);
    if (dueDay >= 1 && dueDay <= 31) group.dueDay = dueDay;
    const payment = parsed.key.match(/(?:^|\|)pay:([^|]+)/)?.[1];
    if (payment) group.chargedTo = displayTombstoneText(payment);
    groups.set(groupKey, group);
  }

  return [...groups.values()].map((group) => ({
    id: `cancelled-tombstone-${group.merchant.replace(/[^a-z0-9]+/gi, "-")}-${group.amountCents}`.slice(0, 120),
    name: displayTombstoneText(group.merchant),
    amount: group.amountCents / 100,
    interval: group.interval,
    intervalUnit: group.intervalUnit,
    category: "subs",
    status: "cancelled",
    isCancelled: true,
    source: "Recovered cancellation history",
    ...(group.dueDay ? { nextDue: inferNextDueFromDay(group.dueDay, referenceDate) } : {}),
    ...(group.chargedTo ? { chargedTo: group.chargedTo } : {}),
    _tombstoneKeys: group.keys,
  }));
}

export function reconcilePortfolioRenewalsWithTombstones(
  renewals = [],
  deletedKeys = new Set(),
  deletedIntents = new Map(),
  referenceDate = localIsoDate()
) {
  const source = Array.isArray(renewals) ? renewals : [];
  if (!deletedKeys?.size) return source;
  const visibleHistory = filterPortfolioRenewals(source, deletedKeys, deletedIntents);
  const recovered = buildRecoveredCancelledRenewals(deletedKeys, deletedIntents, referenceDate)
    .filter((candidate) => !visibleHistory.some((renewal) =>
      getRenewalTombstoneKeys(renewal).some((key) => candidate._tombstoneKeys.has(key))
    ))
    .map(({ _tombstoneKeys, ...renewal }) => renewal);
  return recovered.length > 0 ? [...visibleHistory, ...recovered] : visibleHistory;
}
