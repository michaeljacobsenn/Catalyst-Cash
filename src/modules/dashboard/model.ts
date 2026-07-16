import { stripPaycheckParens } from "../utils.js";
import { titleCaseHeading } from "../textCase.js";
import type { StructuredNextAction } from "../../types/index.js";

export interface DashboardNextAction {
  clean: string;
  headline: string;
  detail: string;
  amountMatch: string | null;
  amount: string | null;
  label: string;
}

export function splitDashboardSentences(text: string | null | undefined): string[] {
  return String(text || "")
    .replace(/\s+/g, " ")
    .trim()
    .split(/(?<=[.?!])\s+/)
    .map((sentence) => sentence.trim())
    .filter(Boolean);
}

export function buildDashboardNextAction(action: StructuredNextAction | null | undefined): DashboardNextAction | null {
  if (!action || typeof action !== "object") return null;

  const headline = titleCaseHeading(stripPaycheckParens(action.title || "").replace(/\s+/g, " ").trim()).replace(/\.$/, "");
  const detail = stripPaycheckParens(action.detail || "").replace(/\s+/g, " ").trim();
  const amount = action.amount || null;
  const clean = [headline, detail, amount].filter(Boolean).join(" · ").trim();
  if (!clean || (!headline && !detail)) return null;

  const label = /^route\b/i.test(headline)
    ? "Route Now"
    : /^protect\b/i.test(headline)
      ? "Protect Cash"
      : /^pause\b/i.test(headline)
        ? "Pause Move"
        : "Best Next Move";

  return { clean, headline: headline || detail, detail: headline ? detail : "", amountMatch: amount, amount, label };
}

export function hasUsefulDashboardNextAction(action: DashboardNextAction | null | undefined): boolean {
  if (!action?.headline.trim()) return false;

  const normalizedHeadline = action.headline.replace(/\s+/g, " ").trim().toLowerCase();
  const normalizedDetail = action.detail.replace(/\s+/g, " ").trim().toLowerCase();
  const detailAddsContext =
    normalizedDetail.length >= 20 &&
    normalizedDetail !== normalizedHeadline &&
    !/^review (the|your) (latest )?audit\b/.test(normalizedDetail);
  const amountValue = Number(String(action.amount || "").replace(/[^0-9.-]/g, ""));
  const hasPositiveAmount = Number.isFinite(amountValue) && amountValue > 0;

  return detailAddsContext || hasPositiveAmount;
}

export function normalizeDashboardStatus(status: string | null | undefined): "GREEN" | "YELLOW" | "RED" | "UNKNOWN" {
  const rawStatus = String(status || "UNKNOWN").toUpperCase();
  if (rawStatus.includes("GREEN")) return "GREEN";
  if (rawStatus.includes("RED")) return "RED";
  if (rawStatus.includes("YELLOW")) return "YELLOW";
  return "UNKNOWN";
}

export function computeScorePercentile(score: number): number {
  if (score === 0) return 0;
  const z = (score - 62) / 16;
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const d = 0.3989422804 * Math.exp((-z * z) / 2);
  const phi = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return Math.round(z > 0 ? (1 - phi) * 100 : phi * 100);
}
