import { fromCents } from "../moneyMath.js";

export function compactCurrency(cents: number) {
  const dollars = fromCents(cents);
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: cents % 100 === 0 ? 0 : 2,
    maximumFractionDigits: cents % 100 === 0 ? 0 : 2,
  }).format(dollars);
}

export function formatEffectiveYield(value: number) {
  const normalized = Math.max(0, Number(value) || 0);
  const rounded = Math.round(normalized * 100) / 100;
  return `${rounded.toLocaleString("en-US", {
    minimumFractionDigits: rounded % 1 === 0 ? 0 : 2,
    maximumFractionDigits: rounded % 1 === 0 ? 0 : 2,
  })}% effective rewards`;
}
