import type { CustomValuations } from "../types/index.js";
import { getDecisionRowWindowDays, isDecisionSectionRuntimeAuthorized } from "../../shared/recordCurrentnessRuntime.js";
import { getActiveLoyaltyProgramCatalog } from "./loyaltyProgramCatalog.js";
import { getHomeRewardRuleEvidence, VALUATIONS } from "./rewardsCatalog.js";

export type LoyaltyProgramType = "bank" | "hotel" | "airline" | "rental" | "other";
export type LoyaltyExpirationMode = "none" | "fixed" | "inactivity";
export type LoyaltyProgramStatus = "active" | "archived";
export type LoyaltyEstimateAnchorReason = "initial" | "official_update" | "restore";
export type LoyaltyValuationMode = "verified" | "manual-preview";
export type LoyaltyRewardCurrencySource = "user_confirmed" | "record_bound" | "catalog_reference" | "legacy_unknown";
export type LoyaltyValuationStatus = "verified" | "manual_estimate" | "unavailable";
export type LoyaltyValuationSource = "cash_identity" | "custom" | "catalog_default" | "program_default" | "unavailable";

export interface LoyaltyEstimateCardLink {
  cardId: string;
  activeAfterDate: string;
  inactiveOnDate: string | null;
}

export interface LoyaltyEstimateEntry {
  transactionKey: string;
  sourceFingerprint: string;
  cardId: string;
  date: string;
  points: number;
  multiplier: number;
  currency: string;
  catalogVersion: string | null;
  category: string | null;
  evidenceCardKey?: string | null;
  evidenceObservedAt?: string | null;
  evidenceAlgorithmVersion?: string | null;
  evidenceRowFactHash?: string | null;
  evidenceClaimSetHash?: string | null;
  evidenceSourcePolicyHash?: string | null;
}

export interface LoyaltyCardEstimate {
  enabled: boolean;
  anchorId: string;
  anchoredAt: string;
  startsAfterDate: string;
  anchorReason: LoyaltyEstimateAnchorReason;
  cardLinks: LoyaltyEstimateCardLink[];
  entries: LoyaltyEstimateEntry[];
  estimatedPoints: number;
  countedTransactionCount: number;
  excludedTransactionCount: number;
  lastCalculatedAt: string | null;
}

export interface LoyaltyProgram {
  id: string;
  catalogId: string | null;
  name: string;
  type: LoyaltyProgramType;
  balance: number;
  rewardCurrency: string | null;
  rewardCurrencySource: LoyaltyRewardCurrencySource;
  logoUrl?: string | null;
  eliteTier: string | null;
  expirationMode: LoyaltyExpirationMode;
  expiresAt: string | null;
  inactivityMonths: number | null;
  lastActivityDate: string | null;
  notes: string | null;
  status: LoyaltyProgramStatus;
  updatedAt: string | null;
  cardEstimate: LoyaltyCardEstimate | null;
}

export interface LoyaltyProgramCatalogEntry {
  id: string;
  name: string;
  type: LoyaltyProgramType;
  currency: string | null;
  defaultCentsPerPoint: number | null;
  aliases?: string[];
  logoUrl?: string | null;
  source?: string;
  secondarySource?: string;
  lastReviewed?: string;
  status: "active" | "archived";
  evidenceScope?: string;
  evidenceStatus: "VERIFIED" | "EVIDENCE_DEBT";
  evidenceDebtReason?: string;
  recordBound?: boolean;
}

export const LOYALTY_PROGRAMS_KEY = "loyalty-programs";
export const FREE_LOYALTY_PROGRAM_LIMIT = 3;

function cleanText(value: unknown, maxLength = 500) {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  return text ? text.slice(0, maxLength) : null;
}

function cleanPoints(value: unknown) {
  const number = typeof value === "string" ? Number(value.replace(/[^0-9.-]/g, "")) : Number(value);
  return Number.isFinite(number) && number >= 0 ? Math.round(number * 100) / 100 : 0;
}

function cleanDate(value: unknown) {
  const text = String(value || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return null;
  const date = new Date(`${text}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) ? text : null;
}

function cleanType(value: unknown): LoyaltyProgramType {
  if (value === "bank" || value === "hotel" || value === "airline" || value === "rental") return value;
  return "other";
}

function cleanExpirationMode(value: unknown): LoyaltyExpirationMode {
  if (value === "fixed" || value === "inactivity") return value;
  return "none";
}

function cleanStatus(value: unknown): LoyaltyProgramStatus {
  return value === "archived" ? "archived" : "active";
}

function cleanRewardCurrencySource(value: unknown): LoyaltyRewardCurrencySource {
  if (value === "user_confirmed" || value === "catalog_reference") return value;
  return "legacy_unknown";
}

function cleanInactivityMonths(value: unknown) {
  const months = Math.floor(Number(value));
  return Number.isFinite(months) && months >= 1 && months <= 120 ? months : null;
}

function cleanTimestamp(value: unknown) {
  const text = String(value || "").trim();
  if (!text) return null;
  const date = new Date(text);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

function cleanLogoUrl(value: unknown) {
  const text = cleanText(value, 1000);
  if (!text) return null;
  if (/^\/img\/loyalty-logos\/[a-z0-9-]+(?:\.[a-f0-9]{12})?\.webp$/.test(text)) return text;
  try {
    const url = new URL(text);
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : null;
  } catch {
    return null;
  }
}

function cleanAnchorReason(value: unknown): LoyaltyEstimateAnchorReason {
  if (value === "official_update" || value === "restore") return value;
  return "initial";
}

function normalizeCardEstimate(value: unknown): LoyaltyCardEstimate | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const anchorId = cleanText(raw.anchorId, 120);
  const anchoredAt = cleanTimestamp(raw.anchoredAt);
  const startsAfterDate = cleanDate(raw.startsAfterDate);
  if (!anchorId || !anchoredAt || !startsAfterDate) return null;

  const cardLinks = (Array.isArray(raw.cardLinks) ? raw.cardLinks : []).slice(0, 20).flatMap((item) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return [];
    const link = item as Record<string, unknown>;
    const cardId = cleanText(link.cardId, 120);
    const activeAfterDate = cleanDate(link.activeAfterDate);
    const inactiveOnDate = cleanDate(link.inactiveOnDate);
    if (!cardId || !activeAfterDate) return [];
    return [{ cardId, activeAfterDate, inactiveOnDate }];
  });

  const entries = (Array.isArray(raw.entries) ? raw.entries : []).slice(0, 5000).flatMap((item) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return [];
    const entry = item as Record<string, unknown>;
    const transactionKey = cleanText(entry.transactionKey, 80);
    const sourceFingerprint = cleanText(entry.sourceFingerprint, 80);
    const cardId = cleanText(entry.cardId, 120);
    const date = cleanDate(entry.date);
    const currency = cleanText(entry.currency, 80);
    const points = cleanPoints(entry.points);
    const multiplier = Number(entry.multiplier);
    if (!transactionKey || !sourceFingerprint || !cardId || !date || !currency || !Number.isFinite(multiplier) || multiplier < 0 || multiplier > 20) {
      return [];
    }
    return [{
      transactionKey,
      sourceFingerprint,
      cardId,
      date,
      points,
      multiplier: Math.round(multiplier * 100) / 100,
      currency,
      catalogVersion: cleanText(entry.catalogVersion, 80),
      category: cleanText(entry.category, 80),
      evidenceCardKey: cleanText(entry.evidenceCardKey, 200),
      evidenceObservedAt: cleanTimestamp(entry.evidenceObservedAt),
      evidenceAlgorithmVersion: cleanText(entry.evidenceAlgorithmVersion, 120),
      evidenceRowFactHash: cleanText(entry.evidenceRowFactHash, 128),
      evidenceClaimSetHash: cleanText(entry.evidenceClaimSetHash, 128),
      evidenceSourcePolicyHash: cleanText(entry.evidenceSourcePolicyHash, 128),
    }];
  });

  const derivedPoints = Math.round(entries.reduce((sum, entry) => sum + entry.points, 0) * 100) / 100;
  return {
    enabled: raw.enabled === true,
    anchorId,
    anchoredAt,
    startsAfterDate,
    anchorReason: cleanAnchorReason(raw.anchorReason),
    cardLinks,
    entries,
    estimatedPoints: derivedPoints,
    countedTransactionCount: entries.length,
    excludedTransactionCount: Math.max(0, Math.floor(Number(raw.excludedTransactionCount) || 0)),
    lastCalculatedAt: cleanTimestamp(raw.lastCalculatedAt),
  };
}

function fallbackId(index: number, name: string) {
  const seed = `${name}-${index}`.toLowerCase();
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  return `loyalty-${hash.toString(36)}`;
}

const ATMOS_REWARDS_CATALOG_ID = "atmos-rewards";
const LEGACY_ALASKA_CATALOG_IDS = new Set(["alaska-mileage-plan", "alaska-airlines-mileage-plan", "alaska_miles"]);
const LEGACY_ALASKA_PROGRAM_NAMES = new Set(["alaska mileage plan", "alaska airlines mileage plan"]);

function migrateAtmosIdentity(catalogId: string | null, name: string, rewardCurrency: string | null) {
  const legacyCatalogId = catalogId ? LEGACY_ALASKA_CATALOG_IDS.has(catalogId.toLowerCase()) : false;
  const legacyName = LEGACY_ALASKA_PROGRAM_NAMES.has(name.toLowerCase());
  const usesAlaskaCurrency = rewardCurrency === "ALASKA_MILES";
  if (!legacyCatalogId && !legacyName && !usesAlaskaCurrency) return { catalogId, name };
  return {
    catalogId: ATMOS_REWARDS_CATALOG_ID,
    name: legacyName ? "Atmos Rewards" : name,
  };
}

export function normalizeLoyaltyPrograms(value: unknown): LoyaltyProgram[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item, index) => {
    if (!item || typeof item !== "object") return [];
    const raw = item as Record<string, unknown>;
    const name = cleanText(raw.name, 120);
    if (!name) return [];
    const rewardCurrency = cleanText(raw.rewardCurrency, 80);
    const identity = migrateAtmosIdentity(cleanText(raw.catalogId, 80), name, rewardCurrency);
    const expirationMode = cleanExpirationMode(raw.expirationMode);
    return [{
      id: cleanText(raw.id, 120) || fallbackId(index, name),
      catalogId: identity.catalogId,
      name: identity.name,
      type: cleanType(raw.type),
      balance: cleanPoints(raw.balance),
      rewardCurrency,
      rewardCurrencySource: cleanRewardCurrencySource(raw.rewardCurrencySource),
      logoUrl: cleanLogoUrl(raw.logoUrl),
      eliteTier: cleanText(raw.eliteTier, 120),
      expirationMode,
      expiresAt: expirationMode === "fixed" ? cleanDate(raw.expiresAt) : null,
      inactivityMonths: expirationMode === "inactivity" ? cleanInactivityMonths(raw.inactivityMonths) : null,
      lastActivityDate: expirationMode === "inactivity" ? cleanDate(raw.lastActivityDate) : null,
      notes: cleanText(raw.notes),
      status: cleanStatus(raw.status),
      updatedAt: cleanTimestamp(raw.updatedAt),
      cardEstimate: normalizeCardEstimate(raw.cardEstimate),
    }];
  });
}

function addUtcMonths(dateText: string, months: number) {
  const source = new Date(`${dateText}T12:00:00.000Z`);
  if (!Number.isFinite(source.getTime())) return null;
  const year = source.getUTCFullYear();
  const month = source.getUTCMonth();
  const day = source.getUTCDate();
  const targetFirst = new Date(Date.UTC(year, month + months, 1, 12));
  const lastDay = new Date(Date.UTC(targetFirst.getUTCFullYear(), targetFirst.getUTCMonth() + 1, 0, 12)).getUTCDate();
  targetFirst.setUTCDate(Math.min(day, lastDay));
  return targetFirst.toISOString().slice(0, 10);
}

export function getLoyaltyProgramRiskDate(program: LoyaltyProgram) {
  if (program.expirationMode === "fixed") return cleanDate(program.expiresAt);
  if (program.expirationMode !== "inactivity" || !program.lastActivityDate || !program.inactivityMonths) return null;
  return addUtcMonths(program.lastActivityDate, program.inactivityMonths);
}

export function getLoyaltyProgramDaysUntilRisk(program: LoyaltyProgram, referenceDate = new Date()) {
  const riskDate = getLoyaltyProgramRiskDate(program);
  if (!riskDate) return null;
  const today = Date.UTC(referenceDate.getUTCFullYear(), referenceDate.getUTCMonth(), referenceDate.getUTCDate());
  const risk = new Date(`${riskDate}T12:00:00.000Z`);
  return Math.round((risk.getTime() - today) / 86400000);
}

function loyaltyEstimateEntryHasCurrentEvidence(entry: LoyaltyEstimateEntry, referenceDate = new Date()) {
  if (!entry.evidenceCardKey || !entry.evidenceObservedAt) return false;
  const evidence = getHomeRewardRuleEvidence(entry.evidenceCardKey, referenceDate);
  if (!evidence.eligible) return false;
  const entryObservedAt = Date.parse(entry.evidenceObservedAt);
  const currentObservedAt = Date.parse(String(evidence.evidenceObservedAt || ""));
  return Number.isFinite(entryObservedAt)
    && Number.isFinite(currentObservedAt)
    && entryObservedAt <= currentObservedAt
    && entry.evidenceAlgorithmVersion === evidence.evidenceAlgorithmVersion
    && entry.evidenceRowFactHash === evidence.rowFactHash
    && entry.evidenceClaimSetHash === evidence.claimSetHash
    && entry.evidenceSourcePolicyHash === evidence.sourcePolicyHash;
}

/**
 * How the points screens show values: as estimates, and labelled that way. They are never treated as
 * checked, and the signed catalog can switch them off.
 */
export function getLoyaltyDisplayMode(): LoyaltyValuationMode {
  return getDecisionRowWindowDays("LOYALTY_PROGRAMS") === 0 ? "verified" : "manual-preview";
}

export function getLoyaltyProgramEstimatedPoints(
  program: LoyaltyProgram,
  referenceDate = new Date(),
  options: { evidenceMode?: "verified" | "manual-preview" } = {}
) {
  const entries = program.cardEstimate?.entries || [];
  if (options.evidenceMode !== "manual-preview"
    && !isLoyaltyProgramRecordBound(program)) {
    return 0;
  }
  const eligibleEntries = options.evidenceMode === "manual-preview"
    ? entries
    : entries.filter((entry) => loyaltyEstimateEntryHasCurrentEvidence(entry, referenceDate));
  return Math.round(eligibleEntries.reduce((sum, entry) => sum + cleanPoints(entry.points), 0) * 100) / 100;
}

export function getLoyaltyProgramDisplayBalance(
  program: LoyaltyProgram,
  referenceDate = new Date(),
  options: { evidenceMode?: "verified" | "manual-preview" } = {}
) {
  return Math.round((cleanPoints(program.balance) + getLoyaltyProgramEstimatedPoints(program, referenceDate, options)) * 100) / 100;
}

function findCatalogEntry(program: LoyaltyProgram, catalog: LoyaltyProgramCatalogEntry[]) {
  return catalog.find((entry) => entry.id === program.catalogId) || null;
}

export function isLoyaltyProgramRecordBound(
  program: LoyaltyProgram,
  catalog = getActiveLoyaltyProgramCatalog() as LoyaltyProgramCatalogEntry[]
) {
  if (!isDecisionSectionRuntimeAuthorized("LOYALTY_PROGRAMS")) return false;
  const entry = findCatalogEntry(program, catalog);
  return entry?.recordBound === true
    && Boolean(program.catalogId)
    && Boolean(program.rewardCurrency)
    && entry.currency === program.rewardCurrency;
}

export function getLoyaltyProgramEstimatedValue(
  program: LoyaltyProgram,
  customValuations: CustomValuations = {},
  catalog = getActiveLoyaltyProgramCatalog() as LoyaltyProgramCatalogEntry[],
  options: { referenceDate?: Date; evidenceMode?: LoyaltyValuationMode } = {}
) {
  const entry = findCatalogEntry(program, catalog);
  const referenceDate = options.referenceDate || new Date();
  const evidenceMode: LoyaltyValuationMode = options.evidenceMode === "manual-preview"
    ? "manual-preview"
    : "verified";
  const explicitCurrency = program.rewardCurrency || null;
  const currencySource = program.rewardCurrencySource || "legacy_unknown";
  const currency = explicitCurrency || (evidenceMode === "manual-preview" ? entry?.currency || null : null);
  const displayBalance = getLoyaltyProgramDisplayBalance(program, referenceDate, { evidenceMode });
  const recordBoundIdentity = isLoyaltyProgramRecordBound(program, catalog);

  if (explicitCurrency
    && (currencySource === "user_confirmed" || recordBoundIdentity)
    && (currency === "CASH" || currency === "USD")) {
    return {
      currency,
      centsPerPoint: 100,
      value: displayBalance,
      hasEstimate: true,
      usesCustomValuation: false,
      verified: true,
      valuationStatus: "verified" as LoyaltyValuationStatus,
      valuationSource: "cash_identity" as LoyaltyValuationSource,
      label: "Verified cash value",
    };
  }

  // A review date or source URL does not prove a cents-per-point fact. Until
  // the VALUATIONS surface ships a generated, content-bound receipt, automatic
  // dollar values must remain unavailable.
  if (evidenceMode !== "manual-preview") {
    return {
      currency,
      centsPerPoint: null,
      value: 0,
      hasEstimate: false,
      usesCustomValuation: false,
      verified: false,
      valuationStatus: "unavailable" as LoyaltyValuationStatus,
      valuationSource: "unavailable" as LoyaltyValuationSource,
      label: "Estimate unavailable - valuation receipt required",
    };
  }

  const overridden = currency ? customValuations[currency] : undefined;
  const sharedValuation = currency ? VALUATIONS[currency] : undefined;
  const candidate = overridden !== undefined
    ? Number(overridden)
    : sharedValuation !== undefined
      ? Number(sharedValuation)
      : Number(entry?.defaultCentsPerPoint);
  const hasEstimate = Number.isFinite(candidate) && candidate > 0;
  const valuationSource: LoyaltyValuationSource = !hasEstimate
    ? "unavailable"
    : overridden !== undefined
      ? "custom"
      : sharedValuation !== undefined
        ? "catalog_default"
        : "program_default";

  return {
    currency,
    centsPerPoint: hasEstimate ? candidate : null,
    value: hasEstimate ? Math.round(displayBalance * candidate) / 100 : 0,
    hasEstimate,
    usesCustomValuation: hasEstimate && overridden !== undefined,
    verified: false,
    valuationStatus: (hasEstimate ? "manual_estimate" : "unavailable") as LoyaltyValuationStatus,
    valuationSource,
    label: hasEstimate ? "Manual estimate" : "Estimate unavailable",
  };
}

export function summarizeLoyaltyPrograms(
  value: unknown,
  customValuations: CustomValuations = {},
  referenceDate = new Date(),
  options: { evidenceMode?: LoyaltyValuationMode } = {}
) {
  const evidenceMode: LoyaltyValuationMode = options.evidenceMode === "manual-preview"
    ? "manual-preview"
    : "verified";
  const programs = normalizeLoyaltyPrograms(value).filter((program) => program.status === "active");
  const risks = programs
    .map((program) => ({ program, daysUntilRisk: getLoyaltyProgramDaysUntilRisk(program, referenceDate) }))
    .filter((item): item is { program: LoyaltyProgram; daysUntilRisk: number } => item.daysUntilRisk != null)
    .sort((left, right) => left.daysUntilRisk - right.daysUntilRisk);
  const valuations = programs.map((program) =>
    getLoyaltyProgramEstimatedValue(program, customValuations, undefined, { referenceDate, evidenceMode })
  );
  const estimatedValue = valuations.reduce((sum, valuation) => sum + valuation.value, 0);
  const estimatedValueStatus: LoyaltyValuationStatus = valuations.length > 0
    && valuations.every((valuation) => valuation.verified)
    ? "verified"
    : evidenceMode === "manual-preview" && valuations.some((valuation) => valuation.hasEstimate)
      ? "manual_estimate"
      : "unavailable";
  return {
    total: programs.length,
    totalPoints: Math.round(programs.reduce(
      (sum, program) => sum + getLoyaltyProgramDisplayBalance(program, referenceDate, { evidenceMode }),
      0
    ) * 100) / 100,
    estimatedValue: Math.round(estimatedValue * 100) / 100,
    estimatedValueStatus,
    nearestRisk: risks[0] || null,
  };
}

export async function loadLoyaltyProgramsEstimatedValue(
  store: { get: (key: string) => Promise<unknown> },
  customValuations: CustomValuations = {}
) {
  return summarizeLoyaltyPrograms(
    await store.get(LOYALTY_PROGRAMS_KEY),
    customValuations,
    new Date(),
    { evidenceMode: getLoyaltyDisplayMode() }
  ).estimatedValue;
}

export function getLoyaltyProgramGateDecision({
  currentCount,
  proEnabled,
  wantsInactivityMode = false,
}: {
  currentCount: number;
  proEnabled: boolean;
  wantsInactivityMode?: boolean;
}) {
  if (wantsInactivityMode && !proEnabled) return { allowed: false, reason: "inactivity_pro" as const };
  if (!proEnabled && currentCount >= FREE_LOYALTY_PROGRAM_LIMIT) return { allowed: false, reason: "program_limit" as const };
  return { allowed: true, reason: null };
}
