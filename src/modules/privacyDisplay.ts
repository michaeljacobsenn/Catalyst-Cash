import type { ReactNode } from "react";
import { useOptionalSecurity } from "./contexts/SecurityContext.js";

export const PRIVATE_CURRENCY_MASK = "$••••••";
export const PRIVATE_NUMBER_MASK = "••••••";
const PRIVATE_CURRENCY_DIGITS = "••••••";
const CURRENCY_TEXT_RE =
  /([+-]?)(C\$|A\$|NZ\$|MX\$|R\$|S\$|HK\$|NT\$|COL\$|\$|€|£|¥|CHF|kr|zł|฿|₺|₪|₱|₦)\s?[\d,]+(?:\.\d{1,2})?((?:\/[a-z]+)?)/gi;

export function getGlobalPrivacyMode() {
  return Boolean(typeof window !== "undefined" && (window as Window & { __privacyMode?: boolean }).__privacyMode);
}

export function usePrivacyMode() {
  const security = useOptionalSecurity();
  return security?.privacyMode ?? getGlobalPrivacyMode();
}

export function maskCurrencyText(value: string) {
  return String(value || "").replace(CURRENCY_TEXT_RE, (_match, sign, symbol, suffix) => `${sign}${symbol}${PRIVATE_CURRENCY_DIGITS}${suffix || ""}`);
}

export function maskCurrencyNode(node: ReactNode, privacyMode: boolean, options: { maskNumbers?: boolean } = {}): ReactNode {
  if (!privacyMode) return node;
  if (typeof node === "string") return maskCurrencyText(node);
  if (typeof node === "number") return options.maskNumbers ? PRIVATE_CURRENCY_MASK : node;
  return node;
}
