import { BadgePercent, Banknote, Gift, TrendingDown } from "../icons.js";
import { maskCurrencyText } from "../privacyDisplay.js";
import type { PotentialOpportunitySourceType } from "./model.js";

export function formatPotentialOpportunityAmount(cents?: number | null, privacyMode = false) {
  if (!cents || cents <= 0) return null;
  const formatted = (cents / 100).toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  });
  return privacyMode ? maskCurrencyText(formatted) : formatted;
}

export function iconForPotentialOpportunitySource(sourceType: PotentialOpportunitySourceType) {
  if (sourceType === "missed_rewards") return BadgePercent;
  if (sourceType === "welcome_bonus") return Gift;
  if (sourceType === "renewal_savings") return TrendingDown;
  return Banknote;
}

export function safePotentialOpportunitySourceUrl(value: unknown) {
  try {
    const parsed = new URL(String(value || ""));
    return parsed.protocol === "https:" ? parsed.href : null;
  } catch {
    return null;
  }
}
