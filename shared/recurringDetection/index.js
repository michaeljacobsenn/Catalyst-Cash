import { normalizeMerchantName } from "../merchantIdentity.js";

const DAY_MS = 24 * 60 * 60 * 1000;

const NOISE_PATTERN = /(?:\b(?:atm|cash app|venmo|zelle|paypal transfer|ach transfer|deposit|payroll|refund|reversal|adjustment|credit card payment|autopay payment|payment thank you|online payment|mobile payment)\b)/i;
const ONE_TIME_PATTERN = /(?:\b(?:one[-\s]?time|single\s+(?:purchase|charge|use)|credit\s+pack|token\s+pack|top[-\s]?up|reload|gift\s+card|event\s+ticket|order\s+#?\d{3,}|receipt\s+#?\d{3,}|usage[-\s]?based|pay[-\s]?as[-\s]?you[-\s]?go|overage|ticketmaster|stubhub|eventbrite|airbnb|vrbo|hotel|resort|airlines?|flight|lyft|uber trip|tax payment|irs|tuition|school fee|medical procedure|urgent care|moving|u-haul|home depot|lowe'?s|best buy|apple store)\b)/i;
const STREAMING_PATTERN = /(?:netflix|hulu|disney\+?|spotify|youtube|paramount|peacock|max\b|hbo|apple\.com\/bill|apple services|amazon prime|audible|siriusxm|pandora|tidal|patreon|substack|notion|dropbox|icloud|google one|microsoft 365|adobe|canva|github|openai|claude|anthropic|chatgpt|gemini)/i;
const ANNUAL_PATTERN = /(?:annual|yearly|renewal|membership|domain|registration|insurance premium|property tax|hoa|prime membership|costco membership|sam'?s club)/i;
const BNPL_PATTERN = /(?:\b(?:affirm|klarna|afterpay|sezzle)\b|paypal\s*(?:pay[-\s]?in[-\s]?4|pay[-\s]?in[-\s]?four|payin4))/i;

const CADENCE_RANGES = [
  { cadence: "weekly", interval: "week", min: 5, max: 9, maxSpread: 3, monthlyMultiplier: 52 / 12, annualMultiplier: 52 },
  { cadence: "biweekly", interval: "week", min: 11, max: 17, maxSpread: 5, monthlyMultiplier: 26 / 12, annualMultiplier: 26 },
  { cadence: "monthly", interval: "month", min: 24, max: 38, maxSpread: 8, monthlyMultiplier: 1, annualMultiplier: 12 },
  { cadence: "quarterly", interval: "quarter", min: 75, max: 105, maxSpread: 18, monthlyMultiplier: 1 / 3, annualMultiplier: 4 },
  { cadence: "annual", interval: "year", min: 330, max: 400, maxSpread: 35, monthlyMultiplier: 1 / 12, annualMultiplier: 1 },
];

const VARIABLE_CATEGORIES = new Set(["housing", "insurance", "transportation", "utilities", "medical", "telecom"]);

function clampNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function parseDate(value) {
  if (!value) return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function dateKey(date) {
  return date.toISOString().slice(0, 10);
}

function daysBetween(a, b) {
  return Math.round((b.getTime() - a.getTime()) / DAY_MS);
}

function addCadenceDate(date, cadence, daysFallback) {
  const next = new Date(date.getTime());
  if (cadence === "monthly" || cadence === "variable_monthly") {
    next.setUTCMonth(next.getUTCMonth() + 1);
  } else if (cadence === "quarterly") {
    next.setUTCMonth(next.getUTCMonth() + 3);
  } else if (cadence === "annual") {
    next.setUTCFullYear(next.getUTCFullYear() + 1);
  } else {
    next.setUTCDate(next.getUTCDate() + Math.round(daysFallback || 30));
  }
  return dateKey(next);
}

function addDaysDate(date, days) {
  const next = new Date(date.getTime());
  next.setUTCDate(next.getUTCDate() + Math.round(days || 0));
  return dateKey(next);
}

function median(numbers) {
  const values = numbers.filter((value) => Number.isFinite(value)).slice().sort((a, b) => a - b);
  if (!values.length) return 0;
  const mid = Math.floor(values.length / 2);
  if (values.length % 2) return values[mid];
  return Math.round((values[mid - 1] + values[mid]) / 2);
}

function mean(numbers) {
  if (!numbers.length) return 0;
  return numbers.reduce((sum, value) => sum + value, 0) / numbers.length;
}

function hashString(value) {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let index = 0; index < value.length; index += 1) {
    const ch = value.charCodeAt(index);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

function normalizeLabel(transaction) {
  return String(
    transaction?.merchantName ||
      transaction?.merchant_name ||
      transaction?.counterparty ||
      transaction?.name ||
      transaction?.description ||
      transaction?.originalDescription ||
      transaction?.original_description ||
      transaction?.label ||
      "Recurring charge",
  ).trim();
}

function normalizeAmountCents(transaction) {
  const explicitCents = clampNumber(transaction?.amountCents ?? transaction?.amount_cents);
  if (explicitCents !== null) return Math.round(Math.abs(explicitCents));
  const dollars = clampNumber(transaction?.amount ?? transaction?.authorized_amount ?? transaction?.value);
  if (dollars === null) return null;
  return Math.round(Math.abs(dollars) * 100);
}

function isCreditLike(transaction) {
  if (transaction?.isCredit === true || transaction?.credit === true) return true;
  const raw = clampNumber(transaction?.amount ?? transaction?.authorized_amount ?? transaction?.value);
  return raw !== null && raw < 0;
}

function categoryFor(label, transaction = {}) {
  const text = `${label} ${transaction.category || ""} ${transaction.subcategory || ""} ${transaction.personal_finance_category?.primary || ""} ${transaction.personal_finance_category?.detailed || ""}`.toLowerCase();
  if (/insurance|policy premium|insurance premium/.test(text)) return "insurance";
  if (/rent|mortgage|hoa|property tax|utilities|electric|gas bill|water|sewer|trash/.test(text)) return "housing";
  if (/internet|mobile|wireless|phone|cellular|telecom|verizon|at&t|tmobile|xfinity|comcast|spectrum/.test(text)) return "telecom";
  if (/transit|parking|toll|ezpass|metro|commute/.test(text)) return "transportation";
  if (/medical|dental|vision|pharmacy|health/.test(text)) return "medical";
  if (/gym|fitness|membership/.test(text)) return "fitness";
  if (STREAMING_PATTERN.test(text)) return "subscriptions";
  return "services";
}

function broadCategory(category) {
  if (["housing", "telecom", "utilities"].includes(category)) return "bills";
  if (category === "insurance") return "insurance";
  if (category === "transportation") return "transportation";
  if (category === "medical") return "health";
  if (category === "fitness") return "memberships";
  return "subscriptions";
}

function toAmountBucketLabel(monthlyAmountCents) {
  const cents = Math.max(0, Math.round(Number(monthlyAmountCents) || 0));
  if (cents < 1000) return "under $10/mo";
  if (cents < 2500) return "$10-$25/mo";
  if (cents < 5000) return "$25-$50/mo";
  if (cents < 10000) return "$50-$100/mo";
  if (cents < 20000) return "$100-$200/mo";
  return "$200+/mo";
}

function normalizeTransaction(transaction, options) {
  if (!transaction || transaction.pending === true || isCreditLike(transaction)) return null;
  const date = parseDate(transaction.date || transaction.authorized_date || transaction.datetime || transaction.postedAt);
  if (!date) return null;
  const amountCents = normalizeAmountCents(transaction);
  if (!amountCents || amountCents < options.minAmountCents || amountCents > options.maxAmountCents) return null;
  const label = normalizeLabel(transaction);
  if (!label || NOISE_PATTERN.test(label) || ONE_TIME_PATTERN.test(label)) return null;
  const category = categoryFor(label, transaction);
  const merchantKey = normalizeMerchantName(label, {
    category: transaction.category,
    subcategory: transaction.subcategory,
  });
  return {
    id: String(transaction.id || transaction.transaction_id || `${label}-${dateKey(date)}-${amountCents}`),
    label,
    merchantKey: merchantKey || label.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim(),
    merchantEntityId: transaction.merchantEntityId || transaction.merchant_entity_id || transaction.merchantId || null,
    date,
    dateKey: dateKey(date),
    amountCents,
    category,
    broadCategory: broadCategory(category),
    accountName: transaction.accountName || transaction.account_name || transaction.cardName || transaction.institutionName || null,
    accountId: transaction.linkedCardId || transaction.linkedBankAccountId || transaction.paymentSourceId || transaction.accountId || transaction.account_id || transaction.cardId || transaction.linkedAccountId || null,
    paymentInstrumentType: transaction.paymentInstrumentType || transaction.accountType || null,
    raw: transaction,
  };
}

function cadenceFor(entries) {
  if (entries.length < 2) return null;
  const sorted = entries.slice().sort((a, b) => a.date - b.date);
  const gaps = [];
  for (let index = 1; index < sorted.length; index += 1) {
    const gap = daysBetween(sorted[index - 1].date, sorted[index].date);
    if (gap > 0) gaps.push(gap);
  }
  if (!gaps.length) return null;
  const avg = mean(gaps);
  const spread = Math.max(...gaps) - Math.min(...gaps);
  const range = CADENCE_RANGES.find((candidate) => avg >= candidate.min && avg <= candidate.max && spread <= candidate.maxSpread);
  if (!range) return null;
  return { ...range, averageGapDays: avg, spreadDays: spread };
}

function splitDuplicateOccurrenceLanes(entries) {
  const byDate = new Map();
  for (const entry of entries) {
    const list = byDate.get(entry.dateKey) || [];
    list.push(entry);
    byDate.set(entry.dateKey, list);
  }
  const lanes = new Map();
  for (const [key, list] of Array.from(byDate.entries()).sort(([a], [b]) => a.localeCompare(b))) {
    list
      .slice()
      .sort((a, b) => a.amountCents - b.amountCents || a.id.localeCompare(b.id))
      .forEach((entry, index) => {
        const laneKey = `${key.slice(0, 7)}#${index + 1}`;
        const listForLane = lanes.get(index) || [];
        listForLane.push(entry);
        lanes.set(index, listForLane);
      });
  }
  return Array.from(lanes.entries()).map(([index, laneEntries]) => ({ key: `dup-${index + 1}`, entries: laneEntries }));
}

function splitRenewalDayLanes(entries) {
  const lanes = [];
  const sorted = entries.slice().sort((a, b) => a.date - b.date || a.amountCents - b.amountCents);
  for (const entry of sorted) {
    const day = entry.date.getUTCDate();
    let lane = lanes.find((candidate) => Math.abs(candidate.day - day) <= 2);
    if (!lane) {
      lane = { day, entries: [] };
      lanes.push(lane);
    }
    lane.entries.push(entry);
    lane.day = Math.round(mean(lane.entries.map((item) => item.date.getUTCDate())));
  }
  return lanes.flatMap((lane, laneIndex) =>
    splitDuplicateOccurrenceLanes(lane.entries).map((duplicateLane) => ({
      key: `day-${laneIndex + 1}-${duplicateLane.key}`,
      entries: duplicateLane.entries,
    })),
  );
}

function amountStability(entries) {
  const amounts = entries.map((entry) => entry.amountCents);
  const center = median(amounts);
  const maxDelta = Math.max(...amounts.map((amount) => Math.abs(amount - center)));
  return {
    center,
    maxDelta,
    stable: maxDelta <= Math.max(200, center * 0.15),
    variableAllowed: maxDelta <= Math.max(500, center * 0.5),
  };
}

function amountFields(cycleAmountCents, cadence) {
  const range = CADENCE_RANGES.find((item) => item.cadence === cadence) || CADENCE_RANGES[2];
  return {
    cycleAmountCents: Math.round(cycleAmountCents),
    monthlyAmountCents: Math.round(cycleAmountCents * range.monthlyMultiplier),
    annualAmountCents: Math.round(cycleAmountCents * range.annualMultiplier),
  };
}

function shouldPreferRenewalDayLanes(entries) {
  if (entries.length < 4 || entries.length % 2 !== 0) return false;
  const monthCounts = new Map();
  for (const entry of entries) {
    const key = entry.dateKey.slice(0, 7);
    monthCounts.set(key, (monthCounts.get(key) || 0) + 1);
  }
  return monthCounts.size >= 2 && Array.from(monthCounts.values()).every((count) => count === 2);
}

function buildCandidate({ entries, cadence, merchantKey, laneKey, evidenceLevel = "confirmed_recurring", amountStabilityLabel = "stable" }) {
  const sorted = entries.slice().sort((a, b) => a.date - b.date || a.id.localeCompare(b.id));
  const latest = sorted[sorted.length - 1];
  const stability = amountStability(sorted);
  const amounts = amountFields(stability.center, cadence.cadence);
  const canonicalCadence = amountStabilityLabel === "variable" && cadence.cadence === "monthly" ? "variable_monthly" : cadence.cadence;
  const nextDue = addCadenceDate(latest.date, canonicalCadence, cadence.averageGapDays);
  const confidence = evidenceLevel === "possible_annual" ? "low" : sorted.length >= 3 && stability.stable ? "high" : "medium";
  const idSeed = `${merchantKey}:${laneKey}:${canonicalCadence}:${Math.round(stability.center)}`;
  return {
    id: `rec_${hashString(idSeed)}`,
    seriesId: `rec_${hashString(idSeed)}`,
    laneId: laneKey,
    merchantKey,
    merchantEntityId: latest.merchantEntityId,
    displayName: latest.label,
    providerName: latest.label,
    cadence: canonicalCadence,
    interval: canonicalCadence === "annual" ? "year" : cadence.interval,
    intervalUnit: canonicalCadence === "annual" ? "years" : cadence.interval === "quarter" ? "quarters" : `${cadence.interval}s`,
    ...amounts,
    currency: "USD",
    nextDue,
    lastSeenAt: latest.dateKey,
    occurrenceCount: sorted.length,
    evidenceLevel,
    confidence,
    amountStability: amountStabilityLabel,
    category: latest.category,
    broadCategory: latest.broadCategory,
    amountBucketLabel: toAmountBucketLabel(amounts.monthlyAmountCents),
    paymentAccountId: latest.accountId,
    paymentAccountName: latest.accountName,
    paymentInstrumentType: latest.paymentInstrumentType,
    transactionIds: sorted.map((entry) => entry.id),
    source: "deterministic_recurring_detector",
  };
}

function bnplInstallmentCandidate(entries, merchantKey, laneKey) {
  const sorted = entries.slice().sort((a, b) => a.date - b.date || a.id.localeCompare(b.id));
  if (sorted.length < 2 || sorted.length >= 4) return null;
  if (!sorted.some((entry) => BNPL_PATTERN.test(entry.label))) return null;
  const cadence = cadenceFor(sorted);
  if (!cadence || cadence.cadence !== "biweekly") return null;
  const stability = amountStability(sorted);
  if (!stability.stable) return null;
  const latest = sorted[sorted.length - 1];
  const totalInstallmentCount = 4;
  const completedInstallmentCount = sorted.length;
  const remainingInstallmentCount = Math.max(0, totalInstallmentCount - completedInstallmentCount);
  if (remainingInstallmentCount <= 0) return null;
  const expectedEndDate = addDaysDate(sorted[0].date, cadence.averageGapDays * (totalInstallmentCount - 1));
  const remainingAmountCents = Math.round(stability.center * remainingInstallmentCount);
  const idSeed = `${merchantKey}:${laneKey}:probable_bnpl:${Math.round(stability.center)}:${sorted[0].dateKey}`;
  return {
    id: `rec_${hashString(idSeed)}`,
    seriesId: `rec_${hashString(idSeed)}`,
    laneId: laneKey,
    merchantKey,
    merchantEntityId: latest.merchantEntityId,
    displayName: latest.label,
    providerName: latest.label,
    cadence: "biweekly",
    interval: "week",
    intervalUnit: "weeks",
    cycleAmountCents: Math.round(stability.center),
    monthlyAmountCents: Math.round(stability.center * (26 / 12)),
    annualAmountCents: Math.round(stability.center * 26),
    currency: "USD",
    nextDue: addCadenceDate(latest.date, "biweekly", cadence.averageGapDays),
    expectedEndDate,
    lastSeenAt: latest.dateKey,
    occurrenceCount: sorted.length,
    evidenceLevel: "probable_bnpl",
    confidence: "medium",
    amountStability: "stable",
    category: "bnpl",
    broadCategory: "installments",
    amountBucketLabel: toAmountBucketLabel(remainingAmountCents),
    paymentAccountId: latest.accountId,
    paymentAccountName: latest.accountName,
    paymentInstrumentType: latest.paymentInstrumentType,
    transactionIds: sorted.map((entry) => entry.id),
    source: "deterministic_recurring_detector",
    totalInstallmentCount,
    completedInstallmentCount,
    remainingInstallmentCount,
    remainingAmountCents,
  };
}

function possibleAnnualCandidate(entries, merchantKey) {
  const sorted = entries.slice().sort((a, b) => a.date - b.date || a.id.localeCompare(b.id));
  const latest = sorted[sorted.length - 1];
  if (!latest || latest.amountCents < 2000 || !ANNUAL_PATTERN.test(latest.label)) return null;
  const amounts = amountFields(latest.amountCents, "annual");
  const idSeed = `${merchantKey}:possible_annual:${latest.amountCents}:${latest.dateKey}`;
  return {
    id: `rec_${hashString(idSeed)}`,
    seriesId: `rec_${hashString(idSeed)}`,
    laneId: "possible-annual",
    merchantKey,
    merchantEntityId: latest.merchantEntityId,
    displayName: latest.label,
    providerName: latest.label,
    cadence: "annual",
    interval: "year",
    intervalUnit: "years",
    ...amounts,
    currency: "USD",
    nextDue: addCadenceDate(latest.date, "annual", 365),
    lastSeenAt: latest.dateKey,
    occurrenceCount: sorted.length,
    evidenceLevel: "possible_annual",
    confidence: "low",
    amountStability: "unknown",
    category: latest.category,
    broadCategory: latest.broadCategory,
    amountBucketLabel: toAmountBucketLabel(amounts.monthlyAmountCents),
    paymentAccountId: latest.accountId,
    paymentAccountName: latest.accountName,
    paymentInstrumentType: latest.paymentInstrumentType,
    transactionIds: [latest.id],
    source: "deterministic_recurring_detector",
  };
}

function splitPaymentSourceSeries(entries) {
  const bySource = new Map();
  for (const entry of entries) {
    const source = String(entry.accountId || entry.accountName || "unknown-source");
    const list = bySource.get(source) || [];
    list.push(entry);
    bySource.set(source, list);
  }
  const viable = [...bySource.entries()].filter(([, sourceEntries]) => sourceEntries.length >= 2 && cadenceFor(sourceEntries));
  const concurrent = viable.length >= 2 && viable.some(([, leftEntries], leftIndex) =>
    viable.slice(leftIndex + 1).some(([, rightEntries]) => {
      const leftMonths = new Set(leftEntries.map((entry) => entry.dateKey.slice(0, 7)));
      return rightEntries.filter((entry) => leftMonths.has(entry.dateKey.slice(0, 7))).length >= 2;
    })
  );
  if (!concurrent) return [{ key: "source-mixed", entries }];
  return viable.map(([source, sourceEntries]) => ({ key: `source-${hashString(source)}`, entries: sourceEntries }));
}

function appendSeriesCandidates(candidates, entries, merchantKey, sourceLaneKey) {
  if (entries.length < 2) return;
  const directCadence = cadenceFor(entries);
  const bnplBranded = entries.some((entry) => BNPL_PATTERN.test(entry.label));
  if (directCadence && (directCadence.cadence === "weekly" || directCadence.cadence === "biweekly") && (bnplBranded || !shouldPreferRenewalDayLanes(entries))) {
    if (bnplBranded) {
      const bnplCandidate = bnplInstallmentCandidate(entries, merchantKey, `${sourceLaneKey}-installments`);
      if (bnplCandidate) candidates.push(bnplCandidate);
      return;
    }
    const stability = amountStability(entries);
    if (stability.stable) {
      candidates.push(buildCandidate({ entries, cadence: directCadence, merchantKey, laneKey: `${sourceLaneKey}-cadence` }));
      return;
    }
  }
  for (const lane of splitRenewalDayLanes(entries)) {
    if (lane.entries.length < 2) continue;
    if (lane.entries.some((entry) => BNPL_PATTERN.test(entry.label))) {
      const bnplCandidate = bnplInstallmentCandidate(lane.entries, merchantKey, `${sourceLaneKey}-${lane.key}`);
      if (bnplCandidate) candidates.push(bnplCandidate);
      continue;
    }
    const cadence = cadenceFor(lane.entries);
    if (!cadence) continue;
    const stability = amountStability(lane.entries);
    if (stability.stable) {
      candidates.push(buildCandidate({ entries: lane.entries, cadence, merchantKey, laneKey: `${sourceLaneKey}-${lane.key}` }));
    } else if (VARIABLE_CATEGORIES.has(lane.entries[lane.entries.length - 1].category) && stability.variableAllowed && cadence.cadence === "monthly") {
      candidates.push(buildCandidate({
        entries: lane.entries,
        cadence,
        merchantKey,
        laneKey: `${sourceLaneKey}-${lane.key}`,
        evidenceLevel: "probable_variable",
        amountStabilityLabel: "variable",
      }));
    }
  }
}

export function detectRecurringCharges(transactions = [], options = {}) {
  const normalizedOptions = {
    minAmountCents: Math.max(0, Math.round(options.minAmountCents ?? 100)),
    maxAmountCents: Math.max(0, Math.round(options.maxAmountCents ?? 250000)),
    includePossibleAnnual: options.includePossibleAnnual === true,
  };
  const groups = new Map();
  for (const transaction of transactions || []) {
    const entry = normalizeTransaction(transaction, normalizedOptions);
    if (!entry) continue;
    const list = groups.get(entry.merchantKey) || [];
    list.push(entry);
    groups.set(entry.merchantKey, list);
  }

  const candidates = [];
  for (const [merchantKey, entries] of groups.entries()) {
    for (const series of splitPaymentSourceSeries(entries)) {
      appendSeriesCandidates(candidates, series.entries, merchantKey, series.key);
    }
    if (normalizedOptions.includePossibleAnnual) {
      const alreadyDetected = candidates.some((candidate) => candidate.merchantKey === merchantKey);
      if (!alreadyDetected) {
        const possible = possibleAnnualCandidate(entries, merchantKey);
        if (possible) candidates.push(possible);
      }
    }
  }

  return candidates.sort((a, b) => {
    const score = { high: 3, medium: 2, low: 1 };
    return (score[b.confidence] || 0) - (score[a.confidence] || 0) || b.lastSeenAt.localeCompare(a.lastSeenAt) || a.displayName.localeCompare(b.displayName);
  });
}

export function normalizeRecurringCandidateAmounts(candidate = {}) {
  const cadence = String(candidate.cadence || candidate.interval || candidate.intervalUnit || "monthly").toLowerCase();
  const cadenceKey = cadence.includes("year") || cadence.includes("annual") ? "annual" : cadence.includes("quarter") ? "quarterly" : cadence.includes("week") && !cadence.includes("bi") ? "weekly" : cadence.includes("bi") ? "biweekly" : "monthly";
  const range = CADENCE_RANGES.find((item) => item.cadence === cadenceKey) || CADENCE_RANGES[2];
  const explicitCycle = clampNumber(candidate.cycleAmountCents ?? candidate.cycle_amount_cents);
  const explicitMonthly = clampNumber(candidate.monthlyAmountCents ?? candidate.monthly_amount_cents);
  const explicitAnnual = clampNumber(candidate.annualAmountCents ?? candidate.annual_amount_cents);
  const legacyAmountCents = clampNumber(candidate.amountCents ?? candidate.amount_cents);
  const legacyDollars = clampNumber(candidate.amount);
  const cycleAmountCents = Math.round(
    Math.abs(
      explicitCycle ??
        (explicitMonthly !== null ? explicitMonthly / range.monthlyMultiplier : null) ??
        (explicitAnnual !== null ? explicitAnnual / range.annualMultiplier : null) ??
        legacyAmountCents ??
        (legacyDollars !== null ? legacyDollars * 100 : 0),
    ),
  );
  const monthlyAmountCents = Math.round(Math.abs(explicitMonthly ?? cycleAmountCents * range.monthlyMultiplier));
  const annualAmountCents = Math.round(Math.abs(explicitAnnual ?? cycleAmountCents * range.annualMultiplier));
  return { cycleAmountCents, monthlyAmountCents, annualAmountCents, cadence: cadenceKey };
}

export function toRecurringTransportCandidate(candidate = {}) {
  const amounts = normalizeRecurringCandidateAmounts(candidate);
  return {
    id: candidate.id,
    name: candidate.displayName || candidate.providerName || candidate.name || "Recurring charge",
    merchantKey: candidate.merchantKey,
    cadence: candidate.cadence || amounts.cadence,
    evidenceLevel: candidate.evidenceLevel,
    confidence: candidate.confidence,
    category: candidate.category,
    broadCategory: candidate.broadCategory,
    amountBucketLabel: candidate.amountBucketLabel || toAmountBucketLabel(amounts.monthlyAmountCents),
    expectedEndDate: candidate.expectedEndDate,
    totalInstallmentCount: candidate.totalInstallmentCount,
    completedInstallmentCount: candidate.completedInstallmentCount,
    remainingInstallmentCount: candidate.remainingInstallmentCount,
    remainingAmountCents: candidate.remainingAmountCents,
    ...amounts,
  };
}

export { toAmountBucketLabel as bucketMonthlyAmountCents };
