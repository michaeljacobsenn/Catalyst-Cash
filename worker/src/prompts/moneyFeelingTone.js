import { MONEY_FEELING_LABELS } from "../../../shared/onboardingIntentLabels.js";

export const MONEY_FEELING_TONE_GUARD =
  "Tone is voice and framing only. It never changes calculations, gate status, safety ordering, cash-floor protection, minimum-payment priority, recommended amounts, or the next-action target.";

export const MONEY_FEELING_TONE_PROFILES = Object.freeze({
  stressed: {
    label: MONEY_FEELING_LABELS.stressed,
    guidance: "Use gentler, reassuring language. Keep next steps smaller and manageable. Name the emotional load once without dwelling on it.",
  },
  treading_water: {
    label: MONEY_FEELING_LABELS.treading_water,
    guidance: "Use a steady, one-thing-at-a-time voice. Emphasize stability, sequence, and preventing backsliding.",
  },
  stable: {
    label: MONEY_FEELING_LABELS.stable,
    guidance: "Use a balanced default voice. Keep tradeoffs clear without extra hand-holding or urgency.",
  },
  optimizing: {
    label: MONEY_FEELING_LABELS.optimizing,
    guidance: "Use direct, efficiency-forward language. Rank the next lever and reduce hand-holding after safety checks pass.",
  },
});

export function getMoneyFeelingToneProfile(moneyFeeling) {
  const key = String(moneyFeeling || "").trim();
  return MONEY_FEELING_TONE_PROFILES[key] || null;
}

export function buildMoneyFeelingToneLines(moneyFeeling) {
  const profile = getMoneyFeelingToneProfile(moneyFeeling);
  if (!profile) return [];
  return [
    `Money Feeling Tone: ${profile.label}`,
    `Voice modulation: ${profile.guidance}`,
    `Guardrail: ${MONEY_FEELING_TONE_GUARD}`,
  ];
}

export function buildMoneyFeelingToneSection(moneyFeeling, heading = "Money Feeling Tone") {
  const lines = buildMoneyFeelingToneLines(moneyFeeling);
  if (lines.length === 0) return "";
  return [`## ${heading}`, ...lines].join("\n");
}
