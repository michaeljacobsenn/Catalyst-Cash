/**
 * Public card incentives are issuer-documented programs that do not fit the
 * spend-threshold welcome-bonus model. They are definitions only: local user
 * progress and payout confirmations live under cw-card-incentives.
 */

import { getDecisionRowWindowDays } from "../../shared/recordCurrentnessRuntime.js";
import {
  publicCatalogCardMatcherMatches,
  validatePublicCatalogCardMatchers,
} from "./publicCatalogCardMatcher.js";

export const PUBLIC_CARD_INCENTIVES_PAYLOAD_SCHEMA_VERSION = 1;
export const PUBLIC_CARD_INCENTIVES_PAYLOAD_VERSION = "2026-07-13.4";
export const PUBLIC_CARD_INCENTIVES_PAYLOAD_GENERATED_AT = "2026-07-13T22:09:28.000Z";
export const PUBLIC_CARD_INCENTIVE_ROW_MAX_AGE_DAYS = 7;

const SAFE_VERSION_PATTERN = /^[A-Za-z0-9._:-]{1,80}$/;
const MAX_PUBLIC_CARD_INCENTIVES = 100;
const MAX_AGE_MS = 180 * 24 * 60 * 60 * 1000;
const MAX_FUTURE_SKEW_MS = 5 * 60 * 1000;
const ALLOWED_KINDS = new Set(["earnings_match", "task_chain", "category_rate_boost"]);
const ALLOWED_REWARD_TYPES = new Set(["match", "fixed", "rate_boost"]);
const ALLOWED_WINDOW_RULES = new Set(["whichever_longer", "fixed_days"]);
const ALLOWED_TASK_ANCHORS = new Set(["account_opened"]);
const ALLOWED_TASK_COMPLETION_MODES = new Set(["manual"]);

const DISCOVER_CASHBACK_QUALIFICATION = {
  kind: "earnings_match",
  window: { minimumDays: 365, billingCycles: 12, rule: "whichever_longer" },
  postingWindow: { billingCycles: 2 },
  requiresManualEligibilityConfirmation: true,
};

const DISCOVER_MILES_QUALIFICATION = {
  kind: "earnings_match",
  window: { minimumDays: 365, billingCycles: null, rule: "fixed_days" },
  postingWindow: { billingCycles: 2 },
  requiresManualEligibilityConfirmation: true,
};

const DISCOVER_MATCH_NOTES =
  "Estimate only; Discover determines eligible rewards when transactions process. Excludes out-of-window rewards, statement credits, deposit-account transfers, closed accounts, and promotional rewards outside the standard program. Mark received only after the award posts.";

const BUNDLED_PUBLIC_CARD_INCENTIVES = [
  {
    id: "incentive:chase-freedom-rise-autopay-25",
    kind: "task_chain",
    issuer: "Chase",
    cardName: "Chase Freedom Rise",
    title: "$25 automatic payments statement credit",
    cardMatchers: [{ issuer: "Chase", names: ["Chase Freedom Rise", "Freedom Rise"] }],
    source: "https://creditcards.chase.com/cash-back-credit-cards/freedom/rise",
    verifiedAt: "2026-07-13",
    reward: { type: "fixed", currency: "CASH", amount: 25 },
    qualification: {
      kind: "task_chain",
      startAnchor: "account_opened",
      completionWindow: { months: 3 },
      tasks: [
        {
          id: "enroll-autopay",
          title: "Enroll in automatic payments",
          completionMode: "manual",
          dueOffsetMonths: 3,
        },
        {
          id: "remain-enrolled",
          title: "Remain enrolled for 90 consecutive days",
          completionMode: "manual",
          dependsOn: "enroll-autopay",
          waitAfterDependencyDays: 90,
        },
      ],
      postingWindowDays: { minimum: 42, maximum: 56 },
      requiresManualEligibilityConfirmation: true,
    },
    notes: "Set up automatic payments in the first three months from account opening and remain enrolled for at least 90 consecutive days. After qualifying, allow 6 to 8 weeks for the credit to post. The account must be open and not in default at fulfillment. Mark received only after the statement credit posts.",
  },
  {
    id: "incentive:discover-it-cash-back-cashback-match",
    kind: "earnings_match",
    issuer: "Discover",
    cardName: "Discover it Cash Back",
    title: "Unlimited Cashback Match",
    cardMatchers: [{ issuer: "Discover", names: ["Discover it Cash Back"] }],
    source: "https://www.discover.com/credit-cards/cash-back/it-card/",
    verifiedAt: "2026-07-13",
    reward: { type: "match", currency: "CASH", rate: 1, capAmount: null },
    qualification: DISCOVER_CASHBACK_QUALIFICATION,
    notes: DISCOVER_MATCH_NOTES,
  },
  {
    id: "incentive:discover-it-chrome-cashback-match",
    kind: "earnings_match",
    issuer: "Discover",
    cardName: "Discover it Chrome",
    title: "Unlimited Cashback Match",
    cardMatchers: [{ issuer: "Discover", names: ["Discover it Chrome", "Discover it Chrome Gas & Restaurant"] }],
    source: "https://www.discover.com/credit-cards/card-smarts/how-to-use-discover-it-chrome-card/",
    verifiedAt: "2026-07-13",
    reward: { type: "match", currency: "CASH", rate: 1, capAmount: null },
    qualification: DISCOVER_CASHBACK_QUALIFICATION,
    notes: DISCOVER_MATCH_NOTES,
  },
  {
    id: "incentive:discover-it-student-cash-back-cashback-match",
    kind: "earnings_match",
    issuer: "Discover",
    cardName: "Discover it Student Cash Back",
    title: "Unlimited Cashback Match",
    cardMatchers: [{ issuer: "Discover", names: ["Discover it Student Cash Back"] }],
    source: "https://www.discover.com/credit-cards/student-credit-card/",
    verifiedAt: "2026-07-13",
    reward: { type: "match", currency: "CASH", rate: 1, capAmount: null },
    qualification: DISCOVER_CASHBACK_QUALIFICATION,
    notes: DISCOVER_MATCH_NOTES,
  },
  {
    id: "incentive:discover-it-student-chrome-cashback-match",
    kind: "earnings_match",
    issuer: "Discover",
    cardName: "Discover it Student Chrome",
    title: "Unlimited Cashback Match",
    cardMatchers: [{ issuer: "Discover", names: ["Discover it Student Chrome", "Discover it Chrome for Students"] }],
    source: "https://www.discover.com/credit-cards/student-credit-card/",
    verifiedAt: "2026-07-13",
    reward: { type: "match", currency: "CASH", rate: 1, capAmount: null },
    qualification: DISCOVER_CASHBACK_QUALIFICATION,
    notes: DISCOVER_MATCH_NOTES,
  },
  {
    id: "incentive:discover-nhl-cashback-match",
    kind: "earnings_match",
    issuer: "Discover",
    cardName: "Discover NHL Credit Card",
    title: "Unlimited Cashback Match",
    cardMatchers: [{ issuer: "Discover", names: ["Discover NHL Credit Card", "NHL Discover it"] }],
    source: "https://www.discover.com/credit-cards/cash-back/nhl-card/",
    verifiedAt: "2026-07-13",
    reward: { type: "match", currency: "CASH", rate: 1, capAmount: null },
    qualification: DISCOVER_CASHBACK_QUALIFICATION,
    notes: DISCOVER_MATCH_NOTES,
  },
  {
    id: "incentive:discover-it-miles-match",
    kind: "earnings_match",
    issuer: "Discover",
    cardName: "Discover it Miles",
    title: "Unlimited first-year Miles Match",
    cardMatchers: [{ issuer: "Discover", names: ["Discover it Miles"] }],
    source: "https://www.discover.com/credit-cards/travel/",
    verifiedAt: "2026-07-13",
    reward: { type: "match", currency: "CASH", rate: 1, capAmount: null },
    qualification: DISCOVER_MILES_QUALIFICATION,
    notes: "Estimate only; Discover matches miles earned from approval through day 365 and adds them within two billing periods. It excludes late-processed rewards, statement credits, deposit-account transfers, and closed accounts. Mark received only after the award posts.",
  },
];

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isSafeText(value, maxLength) {
  return typeof value === "string" && value.trim().length > 0 && value.length <= maxLength;
}

function isIsoDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  return Number.isFinite(new Date(`${value}T00:00:00.000Z`).getTime());
}

function isHttpsUrl(value) {
  if (!isSafeText(value, 300)) return false;
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

function isPositiveNumber(value, maximum = Number.MAX_SAFE_INTEGER) {
  return typeof value === "number" && Number.isFinite(value) && value > 0 && value <= maximum;
}

function isNonNegativeNumberOrNull(value, maximum = Number.MAX_SAFE_INTEGER) {
  return value == null || (typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= maximum);
}

function isValidCardMatchers(matchers) {
  return validatePublicCatalogCardMatchers(matchers, {
    required: true,
    maxMatchers: 16,
    maxIssuerLength: 100,
    maxNameLength: 140,
  });
}

function isValidReward(reward, kind) {
  if (!isPlainObject(reward) || !ALLOWED_REWARD_TYPES.has(reward.type)) return false;
  if (!isSafeText(reward.currency, 60)) return false;
  if (kind === "earnings_match") {
    return (
      reward.type === "match" &&
      isPositiveNumber(reward.rate, 10) &&
      isNonNegativeNumberOrNull(reward.capAmount, 1_000_000)
    );
  }
  if (kind === "task_chain") {
    return reward.type === "fixed" && isPositiveNumber(reward.amount, 1_000_000);
  }
  if (kind === "category_rate_boost") {
    return (
      reward.type === "rate_boost" &&
      Array.isArray(reward.categories) &&
      reward.categories.length > 0 &&
      reward.categories.length <= 20 &&
      reward.categories.every((category) => isSafeText(category, 60) && /^[a-z0-9_-]+$/.test(category)) &&
      isPositiveNumber(reward.baseMultiplier, 25) &&
      isPositiveNumber(reward.boostedMultiplier, 25) &&
      reward.boostedMultiplier >= reward.baseMultiplier &&
      isNonNegativeNumberOrNull(reward.capSpendAmount, 1_000_000)
    );
  }
  return false;
}

function isValidEarningsMatchQualification(qualification) {
  if (!isPlainObject(qualification) || qualification.kind !== "earnings_match") return false;
  if (!isPlainObject(qualification.window)) return false;
  if (!isPositiveNumber(qualification.window.minimumDays, 730)) return false;
  if (!ALLOWED_WINDOW_RULES.has(qualification.window.rule)) return false;
  if (
    qualification.window.rule === "whichever_longer" &&
    !isPositiveNumber(qualification.window.billingCycles, 36)
  ) return false;
  if (
    qualification.window.rule === "fixed_days" &&
    qualification.window.billingCycles != null
  ) return false;
  if (!isPlainObject(qualification.postingWindow)) return false;
  if (!isPositiveNumber(qualification.postingWindow.billingCycles, 12)) return false;
  return qualification.requiresManualEligibilityConfirmation === true;
}

function isValidTaskChainQualification(qualification) {
  if (!isPlainObject(qualification) || qualification.kind !== "task_chain") return false;
  if (!ALLOWED_TASK_ANCHORS.has(qualification.startAnchor)) return false;
  if (!isPlainObject(qualification.completionWindow)) return false;
  const windowDays = qualification.completionWindow.days;
  const windowMonths = qualification.completionWindow.months;
  const hasDays = isPositiveNumber(windowDays, 730);
  const hasMonths = isPositiveNumber(windowMonths, 24);
  if (hasDays === hasMonths) return false;
  if (!Array.isArray(qualification.tasks) || qualification.tasks.length === 0 || qualification.tasks.length > 20) return false;
  const taskIds = new Set();
  let hasDeadlineTask = false;
  for (const task of qualification.tasks) {
    if (!isPlainObject(task) || !isSafeText(task.id, 80) || !isSafeText(task.title, 180)) return false;
    if (taskIds.has(task.id)) return false;
    if (!ALLOWED_TASK_COMPLETION_MODES.has(task.completionMode)) return false;
    const hasDueDays = task.dueOffsetDays != null;
    const hasDueMonths = task.dueOffsetMonths != null;
    if (hasDueDays && !isNonNegativeNumberOrNull(task.dueOffsetDays, 730)) return false;
    if (hasDueMonths && !isNonNegativeNumberOrNull(task.dueOffsetMonths, 24)) return false;
    if (hasDueDays && hasDueMonths) return false;
    if (hasDueDays || hasDueMonths) hasDeadlineTask = true;
    if (task.dependsOn != null) {
      if (!isSafeText(task.dependsOn, 80) || !taskIds.has(task.dependsOn)) return false;
      if (!isPositiveNumber(task.waitAfterDependencyDays, 730)) return false;
    } else if (task.waitAfterDependencyDays != null) {
      return false;
    }
    taskIds.add(task.id);
  }
  if (!hasDeadlineTask || qualification.requiresManualEligibilityConfirmation !== true) return false;
  if (!isPlainObject(qualification.postingWindowDays)) return false;
  const minimum = qualification.postingWindowDays.minimum;
  const maximum = qualification.postingWindowDays.maximum;
  return isNonNegativeNumberOrNull(minimum, 365) && isPositiveNumber(maximum, 365) && Number(minimum || 0) <= maximum;
}

function isValidCategoryRateBoostQualification(qualification) {
  return (
    isPlainObject(qualification) &&
    qualification.kind === "category_rate_boost" &&
    ALLOWED_TASK_ANCHORS.has(qualification.startAnchor) &&
    isPositiveNumber(qualification.durationDays, 730) &&
    typeof qualification.activationRequired === "boolean" &&
    qualification.requiresManualEligibilityConfirmation === true
  );
}

export function validatePublicCardIncentiveDefinition(incentive) {
  if (!isPlainObject(incentive)) return false;
  if (!isSafeText(incentive.id, 160) || !incentive.id.startsWith("incentive:")) return false;
  if (!ALLOWED_KINDS.has(incentive.kind)) return false;
  for (const key of ["issuer", "cardName", "title"]) {
    if (!isSafeText(incentive[key], 180)) return false;
  }
  if (!isHttpsUrl(incentive.source) || !isIsoDate(incentive.verifiedAt)) return false;
  if (incentive.startsAt != null && !isIsoDate(incentive.startsAt)) return false;
  if (incentive.endsAt != null && !isIsoDate(incentive.endsAt)) return false;
  if (incentive.notes != null && !isSafeText(incentive.notes, 600)) return false;
  if (!isValidCardMatchers(incentive.cardMatchers)) return false;
  if (!isValidReward(incentive.reward, incentive.kind)) return false;
  if (incentive.kind === "earnings_match") {
    return isValidEarningsMatchQualification(incentive.qualification);
  }
  if (incentive.kind === "task_chain") {
    return isValidTaskChainQualification(incentive.qualification);
  }
  if (incentive.kind === "category_rate_boost") {
    return isValidCategoryRateBoostQualification(incentive.qualification);
  }
  return false;
}

export function validatePublicCardIncentivesPayload(incentives) {
  if (!Array.isArray(incentives) || incentives.length > MAX_PUBLIC_CARD_INCENTIVES) return false;
  const seenIds = new Set();
  return incentives.every((incentive) => {
    if (!validatePublicCardIncentiveDefinition(incentive)) return false;
    const key = incentive.id.toLowerCase();
    if (seenIds.has(key)) return false;
    seenIds.add(key);
    return true;
  });
}

function copyIncentives(incentives = BUNDLED_PUBLIC_CARD_INCENTIVES) {
  return incentives.map((incentive) => structuredClone(incentive));
}

let RUNTIME_PUBLIC_CARD_INCENTIVES = copyIncentives();
const DECISION_READY_PUBLIC_CARD_INCENTIVES = new WeakSet();

export function getActivePublicCardIncentives() {
  return copyIncentives(RUNTIME_PUBLIC_CARD_INCENTIVES);
}

function toTrackingReference(incentive) {
  const { verifiedAt: catalogReviewedAt, ...trackingReference } = incentive;
  return {
    ...trackingReference,
    catalogReviewedAt,
    termsEvidenceStatus: "unverified",
    evidenceDebtReason: "content_bound_surface_receipt_missing",
    trackingOnly: true,
    decisionEligible: false,
  };
}

/**
 * PUBLIC_CARD_INCENTIVES does not yet ship a content-bound terms receipt.
 * URL reachability and a review date must never unlock financial decisions.
 */
export function hasContentBoundPublicCardIncentiveEvidence(_incentive) {
  return false;
}

export function getDecisionEligiblePublicCardIncentives() {
  return getActivePublicCardIncentives()
    .filter(hasContentBoundPublicCardIncentiveEvidence)
    .map((incentive) => {
      const decisionReady = {
        ...incentive,
        termsEvidenceStatus: "verified",
        decisionEligible: true,
      };
      DECISION_READY_PUBLIC_CARD_INCENTIVES.add(decisionReady);
      return decisionReady;
    });
}

export function isDecisionReadyPublicCardIncentive(incentive) {
  return isPlainObject(incentive) &&
    DECISION_READY_PUBLIC_CARD_INCENTIVES.has(incentive);
}

export function getPublicCardIncentiveTrackingReferenceById(incentiveId) {
  const incentive = getActivePublicCardIncentives().find(
    (candidate) => candidate.id === incentiveId
  );
  return incentive ? toTrackingReference(incentive) : null;
}

export function isPublicCardIncentiveReviewCurrent(incentive, referenceDate = new Date()) {
  const reviewedAt = String(incentive?.verifiedAt || incentive?.catalogReviewedAt || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(reviewedAt) || !Number.isFinite(referenceDate.getTime())) return false;
  const [year, month, day] = reviewedAt.split("-").map(Number);
  const reviewedDay = Date.UTC(year, month - 1, day);
  const parsed = new Date(reviewedDay);
  if (
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() !== month - 1 ||
    parsed.getUTCDate() !== day
  ) return false;
  const referenceDay = Date.UTC(
    referenceDate.getUTCFullYear(),
    referenceDate.getUTCMonth(),
    referenceDate.getUTCDate()
  );
  const ageDays = Math.floor((referenceDay - reviewedDay) / (24 * 60 * 60 * 1000));
  // The signed catalog may shorten the window or switch the section off (0), never lengthen it.
  const windowDays = Math.min(PUBLIC_CARD_INCENTIVE_ROW_MAX_AGE_DAYS, getDecisionRowWindowDays("PUBLIC_CARD_INCENTIVES") ?? PUBLIC_CARD_INCENTIVE_ROW_MAX_AGE_DAYS);
  return windowDays > 0 && ageDays >= 0 && ageDays <= windowDays;
}

export function getPublicCardIncentiveVaultMatches(incentive, cards = []) {
  const matchers = Array.isArray(incentive?.cardMatchers) ? incentive.cardMatchers : [];
  if (!matchers.length || !Array.isArray(cards) || !cards.length) return [];
  return cards.filter((card) =>
    matchers.some((matcher) => publicCatalogCardMatcherMatches(card, matcher))
  );
}

export function getBrowseablePublicCardIncentivesForCards(cards = [], referenceDate = new Date()) {
  return getActivePublicCardIncentives()
    .filter((incentive) =>
      isPublicCardIncentiveActive(incentive, referenceDate) &&
      isPublicCardIncentiveReviewCurrent(incentive, referenceDate)
    )
    .flatMap((incentive) => {
      const matches = getPublicCardIncentiveVaultMatches(incentive, cards);
      if (!matches.length) return [];
      const primary = matches[0];
      return [{
        ...toTrackingReference(incentive),
        matchedCardId: primary?.id == null ? null : String(primary.id),
        matchedCardName: primary?.nickname || primary?.name || incentive.cardName || null,
        matchedCardCount: matches.length,
      }];
    })
    .sort((left, right) => {
      const issuerCompare = String(left.issuer || "").localeCompare(String(right.issuer || ""));
      if (issuerCompare) return issuerCompare;
      return String(left.cardName || "").localeCompare(String(right.cardName || ""));
    });
}

export function isPublicCardIncentiveActive(incentive, referenceDate = new Date()) {
  const startsAt = incentive?.startsAt ? new Date(`${incentive.startsAt}T00:00:00.000Z`) : null;
  const endsAt = incentive?.endsAt ? new Date(`${incentive.endsAt}T23:59:59.999Z`) : null;
  if (startsAt && startsAt.getTime() > referenceDate.getTime()) return false;
  if (endsAt && endsAt.getTime() < referenceDate.getTime()) return false;
  return true;
}

export function getPublicCardIncentivesFromOtaEnvelope(envelope) {
  if (!isPlainObject(envelope)) return null;
  if (Array.isArray(envelope.PUBLIC_CARD_INCENTIVES)) return envelope.PUBLIC_CARD_INCENTIVES;
  if (Array.isArray(envelope.payload?.PUBLIC_CARD_INCENTIVES)) return envelope.payload.PUBLIC_CARD_INCENTIVES;
  return null;
}

export function getBundledPublicCardIncentivesPayloadEnvelope() {
  return {
    schemaVersion: PUBLIC_CARD_INCENTIVES_PAYLOAD_SCHEMA_VERSION,
    publicCardIncentivesVersion: PUBLIC_CARD_INCENTIVES_PAYLOAD_VERSION,
    generatedAt: PUBLIC_CARD_INCENTIVES_PAYLOAD_GENERATED_AT,
    payload: {
      PUBLIC_CARD_INCENTIVES: copyIncentives(),
    },
  };
}

function envelopeFailure(reason) {
  return { valid: false, reason };
}

export function validatePublicCardIncentivesOtaEnvelope(envelope, options = {}) {
  if (!isPlainObject(envelope)) return envelopeFailure("envelope_not_object");
  const expectedSchemaVersion = Number.isInteger(options.expectedSchemaVersion)
    ? options.expectedSchemaVersion
    : PUBLIC_CARD_INCENTIVES_PAYLOAD_SCHEMA_VERSION;
  if (envelope.schemaVersion !== expectedSchemaVersion) return envelopeFailure("unsupported_schema_version");

  const version = envelope.publicCardIncentivesVersion || envelope.catalogVersion || envelope.version;
  if (typeof version !== "string" || !SAFE_VERSION_PATTERN.test(version.trim())) {
    return envelopeFailure("invalid_catalog_version");
  }

  const generatedAt = new Date(String(envelope.generatedAt || ""));
  if (!Number.isFinite(generatedAt.getTime())) return envelopeFailure("invalid_generated_at");
  const now = options.now instanceof Date ? options.now : new Date(options.now || Date.now());
  const maxAgeMs = Number.isFinite(options.maxAgeMs) ? options.maxAgeMs : MAX_AGE_MS;
  const futureSkewMs = Number.isFinite(options.futureSkewMs) ? options.futureSkewMs : MAX_FUTURE_SKEW_MS;
  if (generatedAt.getTime() > now.getTime() + futureSkewMs) return envelopeFailure("generated_at_in_future");
  if (maxAgeMs >= 0 && now.getTime() - generatedAt.getTime() > maxAgeMs) return envelopeFailure("generated_at_stale");

  const incentives = getPublicCardIncentivesFromOtaEnvelope(envelope);
  if (!validatePublicCardIncentivesPayload(incentives)) return envelopeFailure("invalid_public_card_incentives");
  return {
    valid: true,
    schemaVersion: envelope.schemaVersion,
    publicCardIncentivesVersion: String(version),
    generatedAt: generatedAt.toISOString(),
    count: incentives.length,
    signed: Boolean(envelope.signature),
  };
}

export function injectOTAPublicCardIncentives(payload) {
  const incentives = Array.isArray(payload) ? payload : getPublicCardIncentivesFromOtaEnvelope(payload);
  if (!validatePublicCardIncentivesPayload(incentives)) return false;
  RUNTIME_PUBLIC_CARD_INCENTIVES = copyIncentives(incentives);
  return true;
}

export function resetPublicCardIncentivesToBundled() {
  RUNTIME_PUBLIC_CARD_INCENTIVES = copyIncentives();
}
