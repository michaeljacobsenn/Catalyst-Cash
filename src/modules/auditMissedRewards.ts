export interface AuditMissedRewardsDetail {
  id?: string | null;
  date?: string | null;
  merchantName: string;
  amount: number;
  usedCard?: string | null;
  actualRewardValue?: number | null;
  optimalCard?: string | null;
  optimalRewardValue?: number | null;
  delta: number;
  reasoning?: string | null;
}

export interface AuditReviewMerchant {
  merchantName: string;
  totalDelta: number;
  txnCount: number;
}

export interface AuditMissedRewardsSection {
  lookbackDays: number;
  totalMissedValue: number;
  totalTransactionsEvaluated: number;
  missedTransactionCount: number;
  reviewMerchantCount: number;
  topReviewMerchants: AuditReviewMerchant[];
  monthlyTotals: Array<{ month: string; missedValue: number }>;
  details: AuditMissedRewardsDetail[];
  proDetailsIncluded: boolean;
  proDetailsAvailable: boolean;
}

function toMoney(value: unknown) {
  const number = typeof value === "string" ? Number(value.replace(/[^0-9.-]/g, "")) : Number(value);
  return Number.isFinite(number) ? Math.round(Math.max(0, number) * 100) / 100 : 0;
}

function toCount(value: unknown) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(0, Math.trunc(number)) : 0;
}

function cleanText(value: unknown, fallback = "") {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  return text || fallback;
}

function normalizeDetail(value: unknown): AuditMissedRewardsDetail | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const delta = toMoney(raw.delta);
  if (delta <= 0) return null;
  return {
    id: cleanText(raw.id) || null,
    date: cleanText(raw.date) || null,
    merchantName: cleanText(raw.merchantName, "Recent purchase"),
    amount: toMoney(raw.amount),
    usedCard: cleanText(raw.usedCard) || null,
    actualRewardValue: toMoney(raw.actualRewardValue),
    optimalCard: cleanText(raw.optimalCard) || null,
    optimalRewardValue: toMoney(raw.optimalRewardValue),
    delta,
    reasoning: cleanText(raw.reasoning) || null,
  };
}

function normalizeMerchant(value: unknown): AuditReviewMerchant | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const totalDelta = toMoney(raw.totalDelta);
  if (totalDelta <= 0) return null;
  return {
    merchantName: cleanText(raw.merchantName, "Review merchant"),
    totalDelta,
    txnCount: toCount(raw.txnCount),
  };
}

export function normalizeAuditMissedRewardsSection(
  missedRewards: unknown,
  { proEnabled = false, detailLimit = 5 }: { proEnabled?: boolean; detailLimit?: number } = {}
): AuditMissedRewardsSection | null {
  if (!missedRewards || typeof missedRewards !== "object" || Array.isArray(missedRewards)) return null;
  const raw = missedRewards as Record<string, unknown>;
  const totalMissedValue = toMoney(raw.totalMissedValue);
  const missedTransactionCount = toCount(raw.missedTransactionCount);
  if (totalMissedValue <= 0 || missedTransactionCount <= 0) return null;

  const rawDetails = Array.isArray(raw.details) ? raw.details.map(normalizeDetail).filter(Boolean) as AuditMissedRewardsDetail[] : [];
  const rawMerchants = Array.isArray(raw.topReviewMerchants) ? raw.topReviewMerchants.map(normalizeMerchant).filter(Boolean) as AuditReviewMerchant[] : [];
  const monthlyTotals = Array.isArray(raw.monthlyTotals)
    ? raw.monthlyTotals.flatMap((item) => {
        if (!item || typeof item !== "object" || Array.isArray(item)) return [];
        const month = cleanText((item as Record<string, unknown>).month);
        const missedValue = toMoney((item as Record<string, unknown>).missedValue);
        return /^\d{4}-\d{2}$/.test(month) && missedValue > 0 ? [{ month, missedValue }] : [];
      })
    : [];
  const normalizedDetailLimit = Math.max(1, Math.min(12, Math.trunc(Number(detailLimit) || 5)));

  return {
    lookbackDays: toCount(raw.lookbackDays) || 90,
    totalMissedValue,
    totalTransactionsEvaluated: toCount(raw.totalTransactionsEvaluated),
    missedTransactionCount,
    reviewMerchantCount: toCount(raw.reviewMerchantCount) || rawMerchants.length,
    topReviewMerchants: proEnabled ? rawMerchants.slice(0, normalizedDetailLimit) : [],
    monthlyTotals,
    details: proEnabled ? rawDetails.slice(0, normalizedDetailLimit) : [],
    proDetailsIncluded: Boolean(proEnabled),
    proDetailsAvailable: rawDetails.length > 0 || rawMerchants.length > 0,
  };
}

export function formatAuditMissedRewardsSection(section: AuditMissedRewardsSection | null) {
  if (!section) return "";
  const total = section.totalMissedValue.toLocaleString("en-US", { style: "currency", currency: "USD" });
  const purchaseLabel = `${section.missedTransactionCount} purchase${section.missedTransactionCount === 1 ? "" : "s"}`;
  const lines = [
    `${total} in missed rewards across ${purchaseLabel} in the last ${section.lookbackDays} days.`,
  ];

  if (!section.proDetailsIncluded) {
    if (section.proDetailsAvailable) lines.push("Top transaction details are available with Pro.");
    return lines.join("\n");
  }

  section.details.slice(0, 5).forEach((detail) => {
    const delta = detail.delta.toLocaleString("en-US", { style: "currency", currency: "USD" });
    const amount = detail.amount > 0 ? ` on ${detail.amount.toLocaleString("en-US", { style: "currency", currency: "USD" })}` : "";
    const cardHint = detail.optimalCard ? ` Use ${detail.optimalCard}${detail.usedCard ? ` instead of ${detail.usedCard}` : ""}.` : "";
    lines.push(`${detail.merchantName}${amount}: ${delta} missed.${cardHint}`.trim());
  });

  if (section.details.length === 0 && section.topReviewMerchants.length > 0) {
    section.topReviewMerchants.slice(0, 5).forEach((merchant) => {
      const delta = merchant.totalDelta.toLocaleString("en-US", { style: "currency", currency: "USD" });
      lines.push(`${merchant.merchantName}: ${delta} across ${merchant.txnCount} purchase${merchant.txnCount === 1 ? "" : "s"}.`);
    });
  }

  return lines.join("\n");
}

export function getAuditMissedRewardsSection(parsed: unknown): AuditMissedRewardsSection | null {
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const raw = parsed as Record<string, unknown>;
  return normalizeAuditMissedRewardsSection(raw.missedRewards || (raw.structured as Record<string, unknown> | undefined)?.missedRewards, {
    proEnabled: Boolean((raw.missedRewards as Record<string, unknown> | undefined)?.proDetailsIncluded || ((raw.structured as Record<string, unknown> | undefined)?.missedRewards as Record<string, unknown> | undefined)?.proDetailsIncluded),
  });
}

export function getAuditMissedRewardsExportItems(parsed: unknown) {
  const section = getAuditMissedRewardsSection(parsed);
  const text = formatAuditMissedRewardsSection(section);
  return text ? text.split("\n").filter(Boolean) : [];
}

export function attachMissedRewardsToParsedAudit<T extends Record<string, unknown> | null | undefined>(
  parsed: T,
  missedRewards: unknown,
  options: { proEnabled?: boolean; detailLimit?: number } = {}
): T {
  if (!parsed || typeof parsed !== "object") return parsed;
  const section = normalizeAuditMissedRewardsSection(missedRewards, options);
  if (!section) return parsed;
  const text = formatAuditMissedRewardsSection(section);
  const structured = parsed.structured && typeof parsed.structured === "object" && !Array.isArray(parsed.structured)
    ? parsed.structured as Record<string, unknown>
    : {};
  const sections = parsed.sections && typeof parsed.sections === "object" && !Array.isArray(parsed.sections)
    ? parsed.sections as Record<string, unknown>
    : {};

  return {
    ...parsed,
    missedRewards: section,
    structured: {
      ...structured,
      missedRewards: section,
    },
    sections: {
      ...sections,
      missedRewards: text,
    },
  } as T;
}
