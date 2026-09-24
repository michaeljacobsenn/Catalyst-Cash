import { REWARD_CATEGORY_LABELS } from "./constants.js";
import { formatRestrictedRewardRate, isRestrictedRewardCurrency } from "../../restrictedRewardCurrencies.js";

export function formatRewardNumber(value: number) {
  const normalized = Number.isFinite(value) ? Number.parseFloat(value.toFixed(2)) : 0;
  return Number.isInteger(normalized) ? String(normalized) : normalized.toString();
}

export function formatRewardRate(multiplier: number, currency: string) {
  if (isRestrictedRewardCurrency(currency)) return formatRestrictedRewardRate(multiplier, currency) as string;
  return currency === "CASH"
    ? `${formatRewardNumber(multiplier)}% cash back`
    : `${formatRewardNumber(multiplier)}x points`;
}

export function formatRewardRateShort(multiplier: number, currency: string) {
  if (isRestrictedRewardCurrency(currency)) return formatRestrictedRewardRate(multiplier, currency, { short: true }) as string;
  return currency === "CASH" ? `${formatRewardNumber(multiplier)}%` : `${formatRewardNumber(multiplier)}x`;
}

export function formatCompactCurrency(value: number | null | undefined) {
  const numeric = Number(value) || 0;
  if (Math.abs(numeric) >= 1000) {
    const short = Math.abs(numeric) >= 10000 ? (numeric / 1000).toFixed(0) : (numeric / 1000).toFixed(1);
    return `$${short}k`;
  }
  return numeric.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  });
}

export function formatRewardCategoryLabel(value: string | null | undefined) {
  const key = String(value || "").trim();
  if (!key) return "Everyday spending";
  return REWARD_CATEGORY_LABELS[key] || key.replace(/_/g, " ").replace(/\b\w/g, (char) => char.toUpperCase());
}

export function formatTightCardLabel(value: string | null | undefined) {
  const cleaned = String(value || "")
    .replace(/\([^)]*\)/g, "")
    .replace(/\b(?:card|rewards|signature|cash rewards)\b/gi, "")
    // Never collapse product names ("Freedom Unlimited" -> "Freedom",
    // "SavorOne" -> "Savor"): those are distinct products with different rates.
    .replace(/\s+/g, " ")
    .trim();
  const words = cleaned.split(" ").filter(Boolean);
  return words.length > 3 ? words.slice(0, 3).join(" ") : cleaned;
}

function toTitleCaseLabel(value: string) {
  const lowerCaseWords = new Set(["and", "of", "for", "the", "to", "at", "on", "in"]);
  return value
    .toLowerCase()
    .split(" ")
    .filter(Boolean)
    .map((token) => {
      if (lowerCaseWords.has(token)) return token;
      if (token.length <= 3 && /^[a-z]+$/.test(token) && token !== "pay") return token.toUpperCase();
      return token.charAt(0).toUpperCase() + token.slice(1);
    })
    .join(" ");
}

export function formatMerchantSurfaceLabel(value: string | null | undefined, categoryId?: string | null) {
  const raw = String(value || "")
    .replace(/[*_]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!raw) return categoryId ? `${formatRewardCategoryLabel(categoryId)} purchase` : "Purchase";

  const cleaned = raw
    .replace(/\b(?:debit|purchase|checkcard|pending|withdrawal|recurring|payment|online|visa|mastercard|pos)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();

  const display = toTitleCaseLabel(cleaned || raw);
  const tokens = display.split(" ").filter(Boolean);
  const looksLikeInternalCode =
    /\b(?:IRS|DMV|DTF|PIT|ACH|NYS)\b/i.test(raw) ||
    (tokens.length >= 3 && tokens.every((token) => token.length <= 4));

  if (looksLikeInternalCode && categoryId) {
    return `${formatRewardCategoryLabel(categoryId)} purchase`;
  }
  return display;
}

export function formatMatchSourceLabel(value: string) {
  if (value === "ai") return "AI match";
  if (value === "keyword") return "Suggested category";
  if (value === "category") return "Manual category";
  if (value === "nearby") return "Nearby pick";
  return "Saved merchant";
}

const VALUATION_SHORT_LABELS: Record<string, string> = {
  CHASE_UR: "Chase",
  AMEX_MR: "Amex",
  CAPITAL_ONE: "Cap One",
  CITI_TYP: "Citi",
  BILT: "Bilt",
  CASH: "Cash",
  DELTA_SKYMILES: "Delta",
  UNITED_MILES: "United",
  AA_AADVANTAGE: "AA",
  SOUTHWEST_RR: "Southwest",
  HILTON_HONORS: "Hilton",
  MARRIOTT_BONVOY: "Marriott",
  HYATT_POINTS: "Hyatt",
  IHG_POINTS: "IHG",
  JETBLUE_POINTS: "JetBlue",
  ALASKA_MILES: "Alaska",
  AEROPLAN: "Aeroplan",
  AVIOS: "Avios",
};

export function formatValuationLabel(currency: string) {
  return VALUATION_SHORT_LABELS[currency] || currency.replace(/_/g, " ").replace(/\b\w/g, (char) => char.toUpperCase());
}

function parseCatalogDateLike(value: string | null) {
  const match = String(value || "").match(/\d{4}-\d{2}-\d{2}/);
  if (!match) return null;
  const date = new Date(`${match[0]}T00:00:00`);
  return Number.isFinite(date.getTime()) ? date : null;
}

export function formatCatalogDateLabel(value: string | null) {
  const date = parseCatalogDateLike(value);
  if (!date) return null;
  return date.toLocaleDateString("en-US", { month: "2-digit", day: "2-digit", year: "numeric" });
}

export function formatLatestCatalogDateLabel(values: Array<string | null>) {
  const latest = values
    .map((value) => parseCatalogDateLike(value))
    .filter((date): date is Date => Boolean(date))
    .sort((a, b) => b.getTime() - a.getTime())[0];
  if (!latest) return null;
  return latest.toLocaleDateString("en-US", { month: "2-digit", day: "2-digit", year: "numeric" });
}

export function readCatalogServerDate(value: string | null) {
  return String(value || "").match(/\.server-(\d{4}-\d{2}-\d{2})$/)?.[1] || null;
}
