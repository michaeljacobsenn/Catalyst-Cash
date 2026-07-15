import { T } from "../constants.js";

export type FreedomScoreBand = "attention" | "steady" | "strong";
export type FreedomScoreTone = "red" | "amber" | "green";

export const FREEDOM_SCORE_THRESHOLDS = Object.freeze({
  steady: 65,
  strong: 80,
});

export interface FreedomScorePresentation {
  band: FreedomScoreBand;
  color: string;
  guidance: string;
  label: string;
  score: number;
  shortDescription: string;
  tone: FreedomScoreTone;
}

export function normalizeScore(value: unknown): number {
  const numeric = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(numeric)) return 0;
  return Math.max(0, Math.min(100, Math.round(numeric)));
}

export function getFreedomScorePresentation(value: unknown): FreedomScorePresentation {
  const score = normalizeScore(value);
  if (score >= FREEDOM_SCORE_THRESHOLDS.strong) {
    return {
      band: "strong",
      color: T.status.green,
      guidance: "Strong position. Keep protecting the habits behind it.",
      label: "Strong",
      score,
      shortDescription: "strong position",
      tone: "green",
    };
  }
  if (score >= FREEDOM_SCORE_THRESHOLDS.steady) {
    return {
      band: "steady",
      color: T.status.amber,
      guidance: "Building steadily. The next focused move matters most.",
      label: "Building",
      score,
      shortDescription: "building steadily",
      tone: "amber",
    };
  }
  return {
    band: "attention",
    color: T.status.red,
    guidance: "Needs attention. Start with the highest-impact recommendation.",
    label: "Needs attention",
    score,
    shortDescription: "needs focused repair",
    tone: "red",
  };
}

export function getBalanceColor(value: unknown, neutralColor = T.text.primary): string {
  const numeric = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(numeric) || numeric === 0) return neutralColor;
  return numeric > 0 ? T.status.green : T.status.red;
}
