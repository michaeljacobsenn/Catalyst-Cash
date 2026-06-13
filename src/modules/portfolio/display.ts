import { maskCurrencyText } from "../privacyDisplay.js";
import { fmt } from "../utils.js";

export function formatPortfolioMoney(value: unknown, privacyMode = false) {
  const formatted = typeof value === "string" ? value : fmt(Number(value) || 0);
  return privacyMode ? maskCurrencyText(formatted) : formatted;
}

export function maskPortfolioMoneyText(value: string, privacyMode = false) {
  return privacyMode ? maskCurrencyText(value) : value;
}
