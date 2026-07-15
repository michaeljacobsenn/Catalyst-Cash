import { useCallback, useEffect, useState } from "react";

import { detectRecurringCharges } from "../../shared/recurringDetection/index.js";
import { normalizeMerchantName } from "../../shared/merchantIdentity.js";
import { getShortCardLabel } from "./cards.js";
import { buildDemoRecurringDetectionTransactions, DEMO_SCENARIO_ORDER } from "./demoScenario.js";
import { log } from "./logger.js";
import { getBankAccountLabel, RENEWAL_PAYMENT_TYPES } from "./renewalPaymentSources.js";
import { filterDeletedRenewals, getDeletedRenewalKeys, isRenewalDeleted } from "./renewalTombstones.js";
import { getHydratedStoredTransactions } from "./storedTransactions.js";
import { db } from "./utils.js";

function amountKey(amount) {
  return Math.round(Math.abs(Number.parseFloat(amount) || 0) * 100);
}

function getDayOfMonth(dateValue) {
  const parsed = new Date(`${String(dateValue || "").split("T")[0]}T12:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.getUTCDate();
}

function trackingBucketKey(item) {
  const name = normalizeMerchantName(String(item.name || "").replace(/\s+#\d+$/, ""));
  const renewalDay = getDayOfMonth(item.nextDue);
  return `${name}|${amountKey(item.amount)}|day:${renewalDay ?? "unknown"}`;
}

function cyrb53(str, seed = 0) {
  let h1 = 0xdeadbeef ^ seed;
  let h2 = 0x41c6ce57 ^ seed;
  for (let index = 0, ch; index < str.length; index += 1) {
    ch = str.charCodeAt(index);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 4294967296 * (2097151 & h2) + (h1 >>> 0);
}

function suggestionDismissalKey(candidate, entries = []) {
  const transactionFingerprint = entries
    .map((entry) => [
      entry.id || entry.transactionId || "",
      entry.accountId || "",
      entry.linkedCardId || "",
      entry.linkedBankAccountId || "",
      entry.date || "",
      amountKey(entry.amount),
    ].join(":"))
    .sort()
    .join("|");
  return `subscription-suggestion:${cyrb53(`${candidate.merchantKey || ""}|${candidate.id || ""}|${transactionFingerprint}`)}`;
}

function buildExistingRenewalBuckets(existingRenewals = []) {
  const buckets = new Map();
  for (const renewal of existingRenewals || []) {
    if (!renewal || renewal.isCancelled || renewal.archivedAt || renewal.isExpired) continue;
    const key = trackingBucketKey(renewal);
    buckets.set(key, (buckets.get(key) || 0) + 1);
  }
  return buckets;
}

function titleCaseName(value) {
  return String(value || "Recurring charge")
    .split(/[\d*#-]/)[0]
    .trim()
    .toLowerCase()
    .replace(/\b\w/g, (character) => character.toUpperCase())
    .replace(/\s+/g, " ")
    .trim() || "Recurring Charge";
}

function intervalForCadence(cadence) {
  switch (cadence) {
    case "weekly":
      return { interval: 1, intervalUnit: "weeks", frequency: "weekly" };
    case "biweekly":
      return { interval: 2, intervalUnit: "weeks", frequency: "bi-weekly" };
    case "quarterly":
      return { interval: 3, intervalUnit: "months", frequency: "quarterly" };
    case "annual":
      return { interval: 1, intervalUnit: "years", frequency: "annual" };
    default:
      return { interval: 1, intervalUnit: "months", frequency: cadence === "variable_monthly" ? "variable_monthly" : "monthly" };
  }
}

function appCategoryFor(candidate) {
  switch (candidate.category) {
    case "insurance":
      return "insurance";
    case "housing":
    case "telecom":
      return "housing";
    case "transportation":
      return "transport";
    case "medical":
    case "fitness":
      return "medical";
    default:
      return "subs";
  }
}

function confidenceScore(candidate) {
  if (candidate.confidence === "high") return 1;
  if (candidate.confidence === "medium") return 0.8;
  return 0.6;
}

function transactionIdFor(transaction) {
  return String(transaction?.id || transaction?.transactionId || transaction?.transaction_id || "");
}

function sortByRecentDate(left, right) {
  return String(right?.date || "").localeCompare(String(left?.date || ""));
}

function latestTransactionFor(candidate, transactionById) {
  const entries = (candidate.transactionIds || [])
    .map((id) => transactionById.get(String(id)))
    .filter(Boolean)
    .sort(sortByRecentDate);
  return entries[0] || null;
}

function paymentSourceFor(transaction, cards = [], bankAccounts = []) {
  const matchingCard = cards.find((card) =>
    (transaction?.linkedCardId && card?.id === transaction.linkedCardId) ||
    (transaction?.cardId && card?.id === transaction.cardId) ||
    card?._plaidAccountId === transaction?.accountId,
  );
  const matchingBankAccount = !matchingCard
    ? bankAccounts.find((account) =>
      (transaction?.linkedBankAccountId && account?.id === transaction.linkedBankAccountId) ||
      (transaction?.bankAccountId && account?.id === transaction.bankAccountId) ||
      account?._plaidAccountId === transaction?.accountId,
    )
    : null;

  if (matchingCard) {
    return {
      chargedTo: getShortCardLabel(cards, matchingCard),
      chargedToId: matchingCard.id,
      chargedToType: RENEWAL_PAYMENT_TYPES.card,
    };
  }
  if (matchingBankAccount) {
    return {
      chargedTo: getBankAccountLabel(bankAccounts, matchingBankAccount),
      chargedToId: matchingBankAccount.id,
      chargedToType: RENEWAL_PAYMENT_TYPES.bank,
    };
  }
  return {
    chargedTo: transaction?.accountName || transaction?.institution || transaction?.institutionName || "",
    chargedToId: "",
    chargedToType: "",
  };
}

function legacyCandidateFor(sharedCandidate, context) {
  const latestTransaction = latestTransactionFor(sharedCandidate, context.transactionById);
  const entries = (sharedCandidate.transactionIds || [])
    .map((id) => context.transactionById.get(String(id)))
    .filter(Boolean);
  const interval = intervalForCadence(sharedCandidate.cadence);
  const paymentSource = paymentSourceFor(latestTransaction, context.cards, context.bankAccounts);
  return {
    id: `sub_${cyrb53(`${sharedCandidate.id}|${sharedCandidate.merchantKey}`)}`,
    dismissalKey: suggestionDismissalKey(sharedCandidate, entries),
    baseName: titleCaseName(sharedCandidate.displayName || sharedCandidate.providerName),
    name: titleCaseName(sharedCandidate.displayName || sharedCandidate.providerName),
    amount: Math.round(sharedCandidate.cycleAmountCents) / 100,
    cycleAmountCents: sharedCandidate.cycleAmountCents,
    monthlyAmountCents: sharedCandidate.monthlyAmountCents,
    annualAmountCents: sharedCandidate.annualAmountCents,
    interval: interval.interval,
    intervalUnit: interval.intervalUnit,
    cadence: `${interval.interval} ${interval.intervalUnit}`,
    category: appCategoryFor(sharedCandidate),
    broadCategory: sharedCandidate.broadCategory,
    amountBucketLabel: sharedCandidate.amountBucketLabel,
    evidenceLevel: sharedCandidate.evidenceLevel,
    amountStability: sharedCandidate.amountStability,
    expectedEndDate: sharedCandidate.expectedEndDate,
    totalInstallmentCount: sharedCandidate.totalInstallmentCount,
    completedInstallmentCount: sharedCandidate.completedInstallmentCount,
    remainingInstallmentCount: sharedCandidate.remainingInstallmentCount,
    remainingAmountCents: sharedCandidate.remainingAmountCents,
    source: `Detected from ${sharedCandidate.occurrenceCount || entries.length} transaction${(sharedCandidate.occurrenceCount || entries.length) === 1 ? "" : "s"}`,
    ...paymentSource,
    nextDue: sharedCandidate.nextDue || "",
    txDate: sharedCandidate.lastSeenAt || latestTransaction?.date || "",
    confidence: confidenceScore(sharedCandidate),
    frequency: interval.frequency,
    _trackingKey: "",
  };
}

export function buildDetectedSubscriptionCandidates({
  txns = [],
  existingRenewals = [],
  cards = [],
  bankAccounts = [],
  dismissedIds = new Set(),
  deletedRenewalKeys = new Set(),
} = {}) {
  const transactionById = new Map();
  for (const transaction of txns || []) {
    const id = transactionIdFor(transaction);
    if (id) transactionById.set(id, transaction);
  }

  const sharedCandidates = detectRecurringCharges(txns, { includePossibleAnnual: false });
  const legacyCandidates = sharedCandidates.map((candidate) => legacyCandidateFor(candidate, {
    transactionById,
    cards,
    bankAccounts,
  }));

  const byMerchant = new Map();
  for (const candidate of legacyCandidates) {
    const key = normalizeMerchantName(candidate.baseName || candidate.name);
    const list = byMerchant.get(key) || [];
    list.push(candidate);
    byMerchant.set(key, list);
  }

  for (const group of byMerchant.values()) {
    group
      .sort((a, b) => {
        const dueCompare = (a.nextDue || "").localeCompare(b.nextDue || "");
        if (dueCompare !== 0) return dueCompare;
        return (a.txDate || "").localeCompare(b.txDate || "");
      })
      .forEach((candidate, index) => {
        candidate.name = group.length > 1 ? `${candidate.baseName} #${index + 1}` : candidate.baseName;
        candidate.source = `${candidate.source}${group.length > 1 ? " in a separate billing lane" : ""}`;
        candidate._trackingKey = trackingBucketKey(candidate);
        delete candidate.baseName;
      });
  }

  const existingBuckets = buildExistingRenewalBuckets(filterDeletedRenewals(existingRenewals, deletedRenewalKeys));
  const untrackedCandidates = [];
  for (const candidate of legacyCandidates) {
    if (isRenewalDeleted(candidate, deletedRenewalKeys)) continue;
    const remainingTracked = existingBuckets.get(candidate._trackingKey) || 0;
    if (remainingTracked > 0) {
      existingBuckets.set(candidate._trackingKey, remainingTracked - 1);
      continue;
    }
    if (!dismissedIds.has(candidate.dismissalKey)) untrackedCandidates.push(candidate);
  }

  return untrackedCandidates
    .map(({ _trackingKey, ...candidate }) => candidate)
    .sort((a, b) => {
      if (b.confidence !== a.confidence) return b.confidence - a.confidence;
      return (b.txDate || "").localeCompare(a.txDate || "");
    });
}

export function useSubscriptions(existingRenewals = [], cards = [], bankAccounts = [], isPro = false) {
  const [detected, setDetected] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshVersion, setRefreshVersion] = useState(0);
  const demoScenarioId = DEMO_SCENARIO_ORDER.find((scenarioId) =>
    (existingRenewals || []).some((renewal) => String(renewal?.id || "").startsWith(`demo-${scenarioId.replaceAll("_", "-")}-`))
  );
  const isDemo = Boolean(demoScenarioId);

  useEffect(() => {
    if (!isPro && !isDemo) {
      setDetected([]);
      setLoading(false);
      return;
    }

    async function scan() {
      try {
        setLoading(true);
        const [stored, dismissedIds, deletedRenewalKeys] = isDemo
          ? [
              { data: buildDemoRecurringDetectionTransactions(new Date(), demoScenarioId) },
              new Set(),
              new Set(),
            ]
          : await Promise.all([
              getHydratedStoredTransactions(),
              db.get("dismissed-suggestions").then((res) => new Set(res || [])),
              getDeletedRenewalKeys(),
            ]);

        if (!stored || !stored.data) {
          setDetected([]);
          setLoading(false);
          return;
        }

        const results = buildDetectedSubscriptionCandidates({
          txns: stored.data,
          existingRenewals,
          cards,
          bankAccounts,
          dismissedIds,
          deletedRenewalKeys,
        });

        setDetected(results);
      } catch (e) {
        void log.error("subscriptions", "Subscription scan failed", { error: e });
      } finally {
        setLoading(false);
      }
    }

    scan();
  }, [existingRenewals, cards, bankAccounts, demoScenarioId, isDemo, isPro, refreshVersion]);

  const refreshSuggestions = useCallback(() => {
    setRefreshVersion((version) => version + 1);
  }, []);

  const dismissSuggestion = async (suggestionId) => {
    const suggestion = detected.find((item) => item?.id === suggestionId);
    const dismissedKey = suggestion?.dismissalKey || suggestionId;
    setDetected((prev) => prev.filter((suggestionItem) => suggestionItem.id !== suggestionId));
    if (isDemo) return;
    try {
      const existing = await db.get("dismissed-suggestions") || [];
      if (!existing.includes(dismissedKey)) {
        await db.set("dismissed-suggestions", [...existing, dismissedKey]);
      }
    } catch {
      // Dismissal persistence is best-effort only.
    }
  };

  return { detected, loading, dismissSuggestion, refreshSuggestions };
}
