import type { CustomValuations } from "../types/index.js";
import { getActiveLoyaltyProgramCatalog } from "./loyaltyProgramCatalog.js";
import { VALUATIONS } from "./rewardsCatalog.js";

export type LoyaltyProgramType = "hotel" | "airline" | "rental" | "other";
export type LoyaltyExpirationMode = "none" | "fixed" | "inactivity";
export type LoyaltyProgramStatus = "active" | "archived";

export interface LoyaltyProgram {
  id: string;
  catalogId: string | null;
  name: string;
  type: LoyaltyProgramType;
  balance: number;
  rewardCurrency: string | null;
  logoUrl?: string | null;
  eliteTier: string | null;
  expirationMode: LoyaltyExpirationMode;
  expiresAt: string | null;
  inactivityMonths: number | null;
  lastActivityDate: string | null;
  notes: string | null;
  status: LoyaltyProgramStatus;
  updatedAt: string | null;
}

export interface LoyaltyProgramCatalogEntry {
  id: string;
  name: string;
  type: LoyaltyProgramType;
  currency: string | null;
  defaultCentsPerPoint: number | null;
  logoUrl?: string | null;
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
  if (value === "hotel" || value === "airline" || value === "rental") return value;
  return "other";
}

function cleanExpirationMode(value: unknown): LoyaltyExpirationMode {
  if (value === "fixed" || value === "inactivity") return value;
  return "none";
}

function cleanStatus(value: unknown): LoyaltyProgramStatus {
  return value === "archived" ? "archived" : "active";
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
  try {
    const url = new URL(text);
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : null;
  } catch {
    return null;
  }
}

function fallbackId(index: number, name: string) {
  const seed = `${name}-${index}`.toLowerCase();
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  return `loyalty-${hash.toString(36)}`;
}

export function normalizeLoyaltyPrograms(value: unknown): LoyaltyProgram[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item, index) => {
    if (!item || typeof item !== "object") return [];
    const raw = item as Record<string, unknown>;
    const name = cleanText(raw.name, 120);
    if (!name) return [];
    const expirationMode = cleanExpirationMode(raw.expirationMode);
    return [{
      id: cleanText(raw.id, 120) || fallbackId(index, name),
      catalogId: cleanText(raw.catalogId, 80),
      name,
      type: cleanType(raw.type),
      balance: cleanPoints(raw.balance),
      rewardCurrency: cleanText(raw.rewardCurrency, 80),
      logoUrl: cleanLogoUrl(raw.logoUrl),
      eliteTier: cleanText(raw.eliteTier, 120),
      expirationMode,
      expiresAt: expirationMode === "fixed" ? cleanDate(raw.expiresAt) : null,
      inactivityMonths: expirationMode === "inactivity" ? cleanInactivityMonths(raw.inactivityMonths) : null,
      lastActivityDate: expirationMode === "inactivity" ? cleanDate(raw.lastActivityDate) : null,
      notes: cleanText(raw.notes),
      status: cleanStatus(raw.status),
      updatedAt: cleanTimestamp(raw.updatedAt),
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

function findCatalogEntry(program: LoyaltyProgram, catalog: LoyaltyProgramCatalogEntry[]) {
  return catalog.find((entry) => entry.id === program.catalogId) || null;
}

export function getLoyaltyProgramEstimatedValue(
  program: LoyaltyProgram,
  customValuations: CustomValuations = {},
  catalog = getActiveLoyaltyProgramCatalog() as LoyaltyProgramCatalogEntry[]
) {
  const entry = findCatalogEntry(program, catalog);
  const currency = program.rewardCurrency || entry?.currency || null;
  const overridden = currency ? customValuations[currency] : undefined;
  const sharedValuation = currency ? VALUATIONS[currency] : undefined;
  const centsPerPoint = overridden !== undefined
    ? Number(overridden)
    : sharedValuation !== undefined
      ? Number(sharedValuation)
      : Number(entry?.defaultCentsPerPoint);
  const hasEstimate = Number.isFinite(centsPerPoint) && centsPerPoint > 0;
  return {
    currency,
    centsPerPoint: hasEstimate ? centsPerPoint : null,
    value: hasEstimate ? Math.round(program.balance * centsPerPoint) / 100 : 0,
    hasEstimate,
    usesCustomValuation: overridden !== undefined,
  };
}

export function summarizeLoyaltyPrograms(
  value: unknown,
  customValuations: CustomValuations = {},
  referenceDate = new Date()
) {
  const programs = normalizeLoyaltyPrograms(value).filter((program) => program.status === "active");
  const risks = programs
    .map((program) => ({ program, daysUntilRisk: getLoyaltyProgramDaysUntilRisk(program, referenceDate) }))
    .filter((item): item is { program: LoyaltyProgram; daysUntilRisk: number } => item.daysUntilRisk != null)
    .sort((left, right) => left.daysUntilRisk - right.daysUntilRisk);
  const estimatedValue = programs.reduce(
    (sum, program) => sum + getLoyaltyProgramEstimatedValue(program, customValuations).value,
    0
  );
  return {
    total: programs.length,
    totalPoints: Math.round(programs.reduce((sum, program) => sum + program.balance, 0) * 100) / 100,
    estimatedValue: Math.round(estimatedValue * 100) / 100,
    nearestRisk: risks[0] || null,
  };
}

export async function loadLoyaltyProgramsEstimatedValue(
  store: { get: (key: string) => Promise<unknown> },
  customValuations: CustomValuations = {}
) {
  return summarizeLoyaltyPrograms(
    await store.get(LOYALTY_PROGRAMS_KEY),
    customValuations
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
