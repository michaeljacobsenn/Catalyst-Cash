export type RewardRateCorrectionStatus = "queued" | "reviewed" | "dismissed";

export interface RewardRateCorrectionReport {
  id: string;
  createdAt: string;
  cardName: string;
  category: string;
  merchantName?: string | null;
  expectedRate?: number | null;
  observedRate?: number | null;
  expectedCurrency?: string | null;
  notes?: string | null;
  sourceUrl?: string | null;
  catalogVersion?: string | null;
  status: RewardRateCorrectionStatus;
}

export const REWARD_RATE_CORRECTIONS_KEY = "reward-rate-correction-reports";

function cleanText(value: unknown) {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  return text || null;
}

function cleanNumber(value: unknown) {
  const number = typeof value === "string" ? Number(value.replace(/[^0-9.-]/g, "")) : Number(value);
  return Number.isFinite(number) && number >= 0 ? Math.round(number * 100) / 100 : null;
}

function cleanIso(value: unknown, fallback = new Date()) {
  const date = value ? new Date(String(value)) : fallback;
  return Number.isFinite(date.getTime()) ? date.toISOString() : fallback.toISOString();
}

function cleanStatus(value: unknown): RewardRateCorrectionStatus {
  return value === "reviewed" || value === "dismissed" ? value : "queued";
}

function fallbackId(index: number, createdAt: string, cardName: string, category: string) {
  const seed = `${createdAt}-${cardName}-${category}-${index}`.toLowerCase();
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return `rate-report-${hash.toString(36)}`;
}

export function buildRewardRateCorrectionReport({
  cardName,
  category,
  merchantName,
  expectedRate,
  observedRate,
  expectedCurrency,
  notes,
  sourceUrl,
  catalogVersion,
  now = new Date(),
}: Omit<Partial<RewardRateCorrectionReport>, "id" | "createdAt" | "status"> & { now?: Date }): RewardRateCorrectionReport | null {
  const cleanedCardName = cleanText(cardName);
  const cleanedCategory = cleanText(category);
  if (!cleanedCardName || !cleanedCategory) return null;

  const createdAt = cleanIso(null, now);
  return {
    id: fallbackId(0, createdAt, cleanedCardName, cleanedCategory),
    createdAt,
    cardName: cleanedCardName,
    category: cleanedCategory,
    merchantName: cleanText(merchantName),
    expectedRate: cleanNumber(expectedRate),
    observedRate: cleanNumber(observedRate),
    expectedCurrency: cleanText(expectedCurrency),
    notes: cleanText(notes),
    sourceUrl: cleanText(sourceUrl),
    catalogVersion: cleanText(catalogVersion),
    status: "queued",
  };
}

export function normalizeRewardRateCorrectionReports(value: unknown): RewardRateCorrectionReport[] {
  if (!Array.isArray(value)) return [];

  return value.flatMap((item, index) => {
    if (!item || typeof item !== "object") return [];
    const raw = item as Record<string, unknown>;
    const cardName = cleanText(raw.cardName);
    const category = cleanText(raw.category);
    if (!cardName || !category) return [];

    const createdAt = cleanIso(raw.createdAt);
    return [{
      id: cleanText(raw.id) || fallbackId(index, createdAt, cardName, category),
      createdAt,
      cardName,
      category,
      merchantName: cleanText(raw.merchantName),
      expectedRate: cleanNumber(raw.expectedRate),
      observedRate: cleanNumber(raw.observedRate),
      expectedCurrency: cleanText(raw.expectedCurrency),
      notes: cleanText(raw.notes),
      sourceUrl: cleanText(raw.sourceUrl),
      catalogVersion: cleanText(raw.catalogVersion),
      status: cleanStatus(raw.status),
    }];
  });
}

export function summarizeRewardRateCorrections(reports: RewardRateCorrectionReport[] = []) {
  const normalized = normalizeRewardRateCorrectionReports(reports);
  const queued = normalized.filter((report) => report.status === "queued");
  const byCategory = queued.reduce<Record<string, number>>((summary, report) => {
    summary[report.category] = (summary[report.category] || 0) + 1;
    return summary;
  }, {});

  return {
    total: normalized.length,
    queued: queued.length,
    reviewed: normalized.filter((report) => report.status === "reviewed").length,
    dismissed: normalized.filter((report) => report.status === "dismissed").length,
    byCategory,
    needsReview: queued.length > 0,
  };
}
