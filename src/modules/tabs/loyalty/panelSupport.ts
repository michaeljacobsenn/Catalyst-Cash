import type { LoyaltyExpirationMode, LoyaltyProgramType } from "../../loyaltyPrograms.js";
import { PRIVATE_CURRENCY_MASK, PRIVATE_NUMBER_MASK } from "../../privacyDisplay.js";

export const EMPTY_LOYALTY_PROGRAM_FORM = {
  catalogId: "",
  name: "",
  type: "other" as LoyaltyProgramType,
  balance: "",
  eliteTier: "",
  expirationMode: "none" as LoyaltyExpirationMode,
  expiresAt: "",
  inactivityMonths: "",
  lastActivityDate: "",
  notes: "",
  trackingEnabled: false,
  trackingCardId: "",
};

export function createLoyaltyProgramId() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `loyalty-${crypto.randomUUID()}`;
  }
  return `loyalty-${Date.now().toString(36)}`;
}

function formatPoints(value: number) {
  return new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }).format(value);
}

function formatEstimate(value: number) {
  return value.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 });
}

export function formatPrivatePoints(value: number, privacyMode: boolean) {
  return privacyMode ? PRIVATE_NUMBER_MASK : formatPoints(value);
}

export function formatPrivateEstimate(value: number, privacyMode: boolean) {
  return privacyMode ? PRIVATE_CURRENCY_MASK : formatEstimate(value);
}
