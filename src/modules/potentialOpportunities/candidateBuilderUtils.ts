const CANONICAL_DISPLAY_LABELS = new Map([
  ["1-800-flowers", "1-800-Flowers"],
  ["aadvantage", "AAdvantage"],
  ["at&t", "AT&T"],
  ["bmw", "BMW"],
  ["doordash", "DoorDash"],
  ["ebay", "eBay"],
  ["hbo", "HBO"],
  ["ibm", "IBM"],
  ["icloud", "iCloud"],
  ["icloud+", "iCloud+"],
  ["iphone", "iPhone"],
  ["mcdonald's", "McDonald's"],
  ["paypal", "PayPal"],
  ["nfcu", "NFCU"],
  ["pnc", "PNC"],
  ["t-mobile", "T-Mobile"],
  ["ups", "UPS"],
  ["usaa", "USAA"],
  ["walmart+", "Walmart+"],
  ["youtube tv", "YouTube TV"],
]);

export function cleanLabel(value: unknown, fallback: string) {
  const text = String(value || "").replace(/\s+/g, " ").trim().slice(0, 120);
  return text || fallback;
}

export function cleanDisplayLabel(value: unknown, fallback: string) {
  const text = cleanLabel(value, fallback);
  const canonical = CANONICAL_DISPLAY_LABELS.get(text.toLocaleLowerCase("en-US"));
  if (canonical) return canonical;

  const titled = text.replace(/\p{L}[\p{L}'’]*/gu, (word) => {
    const wordCanonical = CANONICAL_DISPLAY_LABELS.get(word.toLocaleLowerCase("en-US"));
    if (wordCanonical) return wordCanonical;
    // Only preserve acronyms with a reviewed canonical entry. Treating every
    // short all-caps token as an acronym would leave imported brands such as
    // UBER incorrectly shouted in an otherwise title-cased headline.
    if (/^[A-Z][a-z]+(?:['’][A-Z][a-z]+)*$/.test(word)) return word;
    if (/^(?:[a-z][a-z]+|[A-Z][a-z]+)[A-Z][a-z]+$/.test(word)) return word;
    return word
      .toLocaleLowerCase("en-US")
      .replace(/(^|['’])\p{L}/gu, (part) => part.toLocaleUpperCase("en-US"));
  });
  // Ampersands split the Unicode word matcher, so restore reviewed brands
  // whose canonical casing spans punctuation after title-casing each token.
  return titled
    .replace(/\bat&t\b/giu, "AT&T")
    .replace(/\byoutube tv\b/giu, "YouTube TV");
}

export function stableTargetKey(value: unknown) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function dateKey(value: unknown): string | null {
  const key = String(value || "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) return null;
  const year = Number(key.slice(0, 4));
  const month = Number(key.slice(5, 7));
  const day = Number(key.slice(8, 10));
  const parsed = new Date(Date.UTC(year, month - 1, day, 12));
  if (
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() !== month - 1 ||
    parsed.getUTCDate() !== day
  ) {
    return null;
  }
  return key;
}

export function localCalendarDateKey(value: unknown): string | null {
  const raw = String(value || "").trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return dateKey(raw);
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return null;
  const pad = (part: number) => String(part).padStart(2, "0");
  return dateKey(`${parsed.getFullYear()}-${pad(parsed.getMonth() + 1)}-${pad(parsed.getDate())}`);
}

function dateAtNoon(value: unknown): Date | null {
  const key = dateKey(value);
  if (!key) return null;
  return new Date(`${key}T12:00:00Z`);
}

export function addDays(value: unknown, days: number): string | null {
  const parsed = dateAtNoon(value);
  if (!parsed) return null;
  parsed.setUTCDate(parsed.getUTCDate() + days);
  return parsed.toISOString().slice(0, 10);
}

export function ageInDays(observedAt: unknown, referenceDate: unknown): number | null {
  const observed = dateAtNoon(observedAt);
  const reference = dateAtNoon(referenceDate);
  if (!observed || !reference) return null;
  return Math.floor((reference.getTime() - observed.getTime()) / 86_400_000);
}

export function bucketCount(count: number): "0" | "1" | "2-3" | "4+" {
  if (count <= 0) return "0";
  if (count === 1) return "1";
  if (count <= 3) return "2-3";
  return "4+";
}

export function stableFingerprint(parts: unknown[]) {
  const input = parts.map((part) => String(part ?? "")).join("|");
  let hash = 2166136261;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

function clamp01(value: unknown) {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? Math.max(0, Math.min(1, numeric)) : 0;
}

export function decisionRankScore({
  valueCents,
  confidence,
  controllability = 0.5,
  urgency,
  freshness,
  effort,
  reversibility,
}: {
  // Comparable expected value over the next 12 months. One-time benefits use
  // their full value; recurring signals use an annual amount.
  valueCents: number;
  confidence: number;
  controllability?: number;
  urgency: number;
  freshness: number;
  effort: number;
  reversibility: number;
}) {
  const normalizedValue = Math.min(
    1,
    Math.log1p(Math.max(0, Number(valueCents) || 0) / 2500) / Math.log1p(40)
  );
  return Math.round(
    15 +
    normalizedValue * 28 +
    clamp01(confidence) * 16 +
    clamp01(controllability) * 10 +
    clamp01(urgency) * 10 +
    clamp01(freshness) * 9 +
    clamp01(reversibility) * 6 -
    clamp01(effort) * 6
  );
}

export type DecisionValueBasis =
  | "modeled_annual"
  | "one_time_gross"
  | "probability_adjusted_net"
  | "gross_pre_tax_annual"
  | "annual_cost_avoidance";

export interface DecisionRankFactors {
  expectedValueCents: number;
  horizonDays: number;
  basis: DecisionValueBasis;
  confidence: number;
  controllability: number;
  urgency: number;
  freshness: number;
  effort: number;
  reversibility: number;
}

export function buildDecisionRank(input: {
  valueCents: number;
  horizonDays: number;
  basis: DecisionValueBasis;
  confidence: number;
  controllability: number;
  urgency: number;
  freshness: number;
  effort: number;
  reversibility: number;
}) {
  const factors: DecisionRankFactors = {
    expectedValueCents: Math.max(0, Math.round(Number(input.valueCents) || 0)),
    horizonDays: Math.max(1, Math.min(366, Math.round(Number(input.horizonDays) || 365))),
    basis: input.basis,
    confidence: clamp01(input.confidence),
    controllability: clamp01(input.controllability),
    urgency: clamp01(input.urgency),
    freshness: clamp01(input.freshness),
    effort: clamp01(input.effort),
    reversibility: clamp01(input.reversibility),
  };
  return {
    rankScore: decisionRankScore({ ...factors, valueCents: factors.expectedValueCents }),
    rankFactors: factors,
  };
}

export function buildWelcomeBonusDecisionValue({
  rewardValueCents,
  remainingSpendCents,
  dataStatus,
  status,
  remainingPlannedSpendCents,
  spendGuidanceAllowed,
}: {
  rewardValueCents: number;
  remainingSpendCents: number;
  dataStatus: string;
  status: string;
  remainingPlannedSpendCents: number;
  spendGuidanceAllowed: boolean;
}) {
  const grossRewardCents = Math.max(0, Math.round(Number(rewardValueCents) || 0));
  const remainingRequirementCents = Math.max(0, Math.round(Number(remainingSpendCents) || 0));
  const baselineRewardCostCents = Math.min(grossRewardCents, Math.round(remainingRequirementCents * 0.02));
  const incrementalRewardCents = Math.max(0, grossRewardCents - baselineRewardCostCents);
  const dataReliability = dataStatus === "live"
    ? 0.9
    : dataStatus === "cached"
      ? 0.72
      : dataStatus === "partial"
        ? 0.58
        : 0.45;
  const paceReliability = status === "behind" ? 0.58 : status === "on-track" ? 0.9 : 0.68;
  const plannedCoverage = remainingRequirementCents > 0
    ? Math.max(0, Math.min(1, remainingPlannedSpendCents / remainingRequirementCents))
    : 0;
  const completionProbability = spendGuidanceAllowed
    ? Math.max(0.25, Math.min(0.95, dataReliability * paceReliability * (0.85 + plannedCoverage * 0.15)))
    : 0;
  return {
    grossRewardCents,
    baselineRewardCostCents,
    incrementalRewardCents,
    completionProbability,
    expectedValueCents: Math.round(incrementalRewardCents * completionProbability),
  };
}

export function annualAmountBucketLabel(cents: number) {
  if (cents < 2500) return "under $25/yr";
  if (cents < 5000) return "$25-$50/yr";
  if (cents < 10000) return "$50-$100/yr";
  if (cents < 25000) return "$100-$250/yr";
  if (cents < 50000) return "$250-$500/yr";
  return "$500+/yr";
}

export function roundedDollar(cents: number) {
  return Math.max(0, Math.round(cents / 100)).toLocaleString("en-US");
}
