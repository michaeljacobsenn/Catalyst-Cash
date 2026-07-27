import {
  normalizeSignupBonusEvidenceDate,
  normalizeSignupBonusSourceUrl,
} from "./signupBonusEvidence.js";
import { isSignupBonusRewardValueEvidenceVerified } from "./signupBonusRewardValue.js";
import type {
  SignupBonusPayoutEvidence,
  SignupBonusPayoutValuationSnapshot,
  SignupBonusPayoutValuationSource,
} from "./signupBonusTypes.js";

export const SIGNUP_BONUS_PAYOUT_VALUATION_MAX_AGE_DAYS = 7;

const SUBJECT_FINGERPRINT_PATTERN = /^sbs1-[0-9a-f]{16}$/;
const PAYOUT_FINGERPRINT_PATTERN = /^sbp1-[0-9a-f]{16}$/;
const VALUATION_FINGERPRINT_PATTERN = /^sbv1-[0-9a-f]{16}$/;
const SAFE_REWARD_CURRENCY_PATTERN = /^[A-Z0-9_:-]{1,40}$/;
const MAX_REWARD_AMOUNT = 100_000_000;
const MAX_VALUE_USD = 1_000_000;
const MAX_CENTS_PER_POINT = 1_000;

export interface SignupBonusPayoutSubject {
  bonusId: unknown;
  cardId: unknown;
  rewardCurrency: unknown;
  startDate?: unknown;
}

export interface SignupBonusPayoutValuationInput {
  valueUsd: unknown;
  centsPerPoint: unknown;
  source: unknown;
  sourceUrl?: unknown;
  reviewedAt?: unknown;
  valuedAt: unknown;
  fingerprint?: unknown;
}

export interface BuildSignupBonusPayoutEvidenceInput extends SignupBonusPayoutSubject {
  postedRewardAmount: unknown;
  postedAt: unknown;
  confirmedAt: unknown;
  confirmationSource?: unknown;
  valuation?: SignupBonusPayoutValuationInput | null;
  referenceTime?: Date | string | number;
}

function finiteNumber(value: unknown) {
  const parsed = typeof value === "string" ? Number(value.trim()) : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function round(value: number, places: number) {
  const scale = 10 ** places;
  return Math.round((value + Number.EPSILON) * scale) / scale;
}

function positiveNumber(value: unknown, maximum: number, places: number) {
  const parsed = finiteNumber(value);
  if (parsed === null || parsed <= 0 || parsed > maximum) return null;
  return round(parsed, places);
}

function safeIdentifier(value: unknown, maximum = 160) {
  const text = String(value || "").trim();
  if (!text || text.length > maximum) return null;
  const hasUnsafeFormatting = [...text].some((character) => {
    const codePoint = character.codePointAt(0) || 0;
    return codePoint <= 0x1F ||
      (codePoint >= 0x7F && codePoint <= 0x9F) ||
      (codePoint >= 0x202A && codePoint <= 0x202E) ||
      (codePoint >= 0x2066 && codePoint <= 0x2069);
  });
  return hasUnsafeFormatting ? null : text;
}

function rewardCurrency(value: unknown) {
  const currency = String(value || "").trim().toUpperCase();
  return SAFE_REWARD_CURRENCY_PATTERN.test(currency) ? currency : null;
}

function timestamp(value: unknown) {
  const text = String(value || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(text)) return null;
  const parsed = new Date(text);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString() === text ? text : null;
}

function referenceTimestamp(value: BuildSignupBonusPayoutEvidenceInput["referenceTime"]) {
  if (value === undefined) return new Date().toISOString();
  const parsed = new Date(value instanceof Date ? value.getTime() : value);
  return Number.isFinite(parsed.getTime()) ? parsed.toISOString() : null;
}

function timestampDateKey(value: string) {
  return value.slice(0, 10);
}

function latestPossibleLocalDate(value: string) {
  return new Date(Date.parse(`${timestampDateKey(value)}T12:00:00.000Z`) + 86_400_000)
    .toISOString()
    .slice(0, 10);
}

function ageInDays(earlier: string, later: string) {
  return Math.round(
    (Date.parse(`${later}T00:00:00.000Z`) - Date.parse(`${earlier}T00:00:00.000Z`)) /
      (24 * 60 * 60 * 1000)
  );
}

function stableFingerprint(prefix: "sbs1" | "sbp1" | "sbv1", parts: unknown[]) {
  const text = parts.map((part) => String(part ?? "").trim()).join("\u001f");
  let hash = 0xcbf29ce484222325n;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= BigInt(text.charCodeAt(index));
    hash = BigInt.asUintN(64, hash * 0x100000001b3n);
  }
  return `${prefix}-${hash.toString(16).padStart(16, "0")}`;
}

export function isSignupBonusPayoutSubjectFingerprint(value: unknown): value is string {
  return SUBJECT_FINGERPRINT_PATTERN.test(String(value || "").trim());
}

export function isSignupBonusPayoutFingerprint(value: unknown): value is string {
  return PAYOUT_FINGERPRINT_PATTERN.test(String(value || "").trim());
}

export function isSignupBonusPayoutValuationFingerprint(value: unknown): value is string {
  return VALUATION_FINGERPRINT_PATTERN.test(String(value || "").trim());
}

export function isSignupBonusPayoutValuationEvidenceVerified(
  evidence: SignupBonusPayoutEvidence | null | undefined
) {
  const valuation = evidence?.valuation;
  if (!valuation || valuation.source === "custom") return false;
  return isSignupBonusRewardValueEvidenceVerified({
    rewardAmount: evidence.postedRewardAmount,
    rewardCurrency: evidence.rewardCurrency,
    rewardValue: valuation.valueUsd,
    rewardValueEvidenceVerified: true,
    rewardValueSource: valuation.source,
    rewardValueSourceUrl: valuation.sourceUrl,
    rewardValueReviewedAt: valuation.reviewedAt,
  }, new Date(valuation.valuedAt));
}

export function buildSignupBonusPayoutSubjectFingerprint(subject: SignupBonusPayoutSubject) {
  const bonusId = safeIdentifier(subject.bonusId);
  const cardId = safeIdentifier(subject.cardId);
  const currency = rewardCurrency(subject.rewardCurrency);
  if (!bonusId || !cardId || !currency) return null;
  return stableFingerprint("sbs1", ["signup-bonus-payout-subject", bonusId, cardId, currency]);
}

export function buildSignupBonusPayoutValuationSnapshot({
  valuation,
  postedRewardAmount,
  rewardCurrency: rawRewardCurrency,
  postedAt,
  confirmedAt,
}: {
  valuation: SignupBonusPayoutValuationInput;
  postedRewardAmount: number;
  rewardCurrency: string;
  postedAt: string;
  confirmedAt: string;
}): SignupBonusPayoutValuationSnapshot | null {
  if (!valuation || typeof valuation !== "object" || Array.isArray(valuation)) return null;
  const valueUsd = positiveNumber(valuation.valueUsd, MAX_VALUE_USD, 2);
  const centsPerPoint = positiveNumber(valuation.centsPerPoint, MAX_CENTS_PER_POINT, 6);
  const source = String(valuation.source || "").trim() as SignupBonusPayoutValuationSource;
  const valuedAt = timestamp(valuation.valuedAt);
  const currency = rewardCurrency(rawRewardCurrency);
  if (
    valueUsd === null ||
    centsPerPoint === null ||
    !currency ||
    !valuedAt ||
    !["cash", "custom", "catalog"].includes(source) ||
    valuedAt > confirmedAt ||
    timestampDateKey(valuedAt) < postedAt ||
    valueUsd !== round((postedRewardAmount * centsPerPoint) / 100, 2)
  ) {
    return null;
  }

  const isCash = currency === "CASH" || currency === "USD";
  if ((source === "cash") !== isCash) return null;

  const normalizedSourceUrl = normalizeSignupBonusSourceUrl(valuation.sourceUrl);
  const normalizedReviewedAt = normalizeSignupBonusEvidenceDate(valuation.reviewedAt);
  if (source === "catalog") {
    const valuedAtKey = timestampDateKey(valuedAt);
    if (
      !normalizedSourceUrl ||
      !normalizedReviewedAt ||
      normalizedReviewedAt > valuedAtKey ||
      ageInDays(normalizedReviewedAt, valuedAtKey) > SIGNUP_BONUS_PAYOUT_VALUATION_MAX_AGE_DAYS
    ) {
      return null;
    }
  } else if (normalizedSourceUrl || normalizedReviewedAt) {
    return null;
  }

  if (source === "cash" && centsPerPoint !== 100) return null;
  const sourceUrl = source === "catalog" ? normalizedSourceUrl : null;
  const reviewedAt = source === "catalog" ? normalizedReviewedAt : null;
  return {
    version: 1,
    valueUsd,
    centsPerPoint,
    source,
    sourceUrl,
    reviewedAt,
    valuedAt,
    fingerprint: stableFingerprint("sbv1", [
      "signup-bonus-payout-valuation",
      postedRewardAmount.toFixed(6),
      currency,
      valueUsd.toFixed(2),
      centsPerPoint.toFixed(6),
      source,
      sourceUrl || "none",
      reviewedAt || "none",
      valuedAt,
    ]),
  };
}

export function buildSignupBonusPayoutEvidence(
  input: BuildSignupBonusPayoutEvidenceInput
): SignupBonusPayoutEvidence | null {
  const bonusId = safeIdentifier(input.bonusId);
  const cardId = safeIdentifier(input.cardId);
  const currency = rewardCurrency(input.rewardCurrency);
  const startDate = input.startDate == null || input.startDate === ""
    ? null
    : normalizeSignupBonusEvidenceDate(input.startDate);
  const postedRewardAmount = positiveNumber(input.postedRewardAmount, MAX_REWARD_AMOUNT, 6);
  const postedAt = normalizeSignupBonusEvidenceDate(input.postedAt);
  const confirmedAt = timestamp(input.confirmedAt);
  const referenceTime = referenceTimestamp(input.referenceTime);
  const confirmationSource = input.confirmationSource ?? "user_issuer_activity";
  const subjectFingerprint = buildSignupBonusPayoutSubjectFingerprint(input);
  if (
    !bonusId ||
    !cardId ||
    !currency ||
    (input.startDate != null && input.startDate !== "" && !startDate) ||
    postedRewardAmount === null ||
    !postedAt ||
    !confirmedAt ||
    !referenceTime ||
    confirmationSource !== "user_issuer_activity" ||
    !subjectFingerprint ||
    postedAt > latestPossibleLocalDate(confirmedAt) ||
    confirmedAt > referenceTime ||
    (startDate !== null && postedAt < startDate)
  ) {
    return null;
  }

  const valuation = input.valuation == null
    ? null
    : buildSignupBonusPayoutValuationSnapshot({
        valuation: input.valuation,
        postedRewardAmount,
        rewardCurrency: currency,
        postedAt,
        confirmedAt,
      });
  if (input.valuation != null && !valuation) return null;

  return {
    version: 1,
    postedRewardAmount,
    rewardCurrency: currency,
    postedAt,
    confirmedAt,
    confirmationSource: "user_issuer_activity",
    subjectFingerprint,
    fingerprint: stableFingerprint("sbp1", [
      "signup-bonus-payout",
      subjectFingerprint,
      postedRewardAmount.toFixed(6),
      currency,
      postedAt,
      confirmedAt,
      "user_issuer_activity",
      valuation?.fingerprint || "no-valuation",
    ]),
    valuation,
  };
}

export function normalizeSignupBonusPayoutEvidence(
  value: unknown,
  context: SignupBonusPayoutSubject & { referenceTime?: Date | string | number }
): SignupBonusPayoutEvidence | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  if (raw.version !== 1 || !("valuation" in raw)) return null;
  const rawValuation = raw.valuation;
  const valuation = rawValuation && typeof rawValuation === "object" && !Array.isArray(rawValuation)
    ? rawValuation as unknown as SignupBonusPayoutValuationInput
    : rawValuation == null
      ? null
      : undefined;
  if (valuation === undefined) return null;
  const normalized = buildSignupBonusPayoutEvidence({
    ...context,
    postedRewardAmount: raw.postedRewardAmount,
    postedAt: raw.postedAt,
    confirmedAt: raw.confirmedAt,
    confirmationSource: raw.confirmationSource,
    valuation,
    ...(context.referenceTime !== undefined ? { referenceTime: context.referenceTime } : {}),
  });
  if (
    !normalized ||
    raw.rewardCurrency !== normalized.rewardCurrency ||
    raw.subjectFingerprint !== normalized.subjectFingerprint ||
    raw.fingerprint !== normalized.fingerprint
  ) {
    return null;
  }
  if (valuation && (
    (rawValuation as Record<string, unknown>).version !== 1 ||
    valuation.fingerprint !== normalized.valuation?.fingerprint
  )) return null;
  return normalized;
}
