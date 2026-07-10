import { trackPlaidTelemetry } from "../../funnelAnalytics.js";
import { db } from "../../utils.js";

export const LEDGER_PREVIEW_TELEMETRY_KEY = "plaid-ledger-preview-telemetry";

export function bucketLedgerTransactionCount(count: number | null | undefined) {
  const safeCount = Math.max(0, Number(count) || 0);
  if (safeCount === 0) return "0";
  if (safeCount <= 5) return "1-5";
  if (safeCount <= 25) return "6-25";
  if (safeCount <= 100) return "26-100";
  return "101+";
}

export function bucketLedgerCachedAge(value: string | null | undefined, now = Date.now()) {
  const raw = String(value || "").trim();
  if (!raw) return undefined;
  const parsed = new Date(raw).getTime();
  if (!Number.isFinite(parsed)) return undefined;
  const ageMs = Math.max(0, now - parsed);
  const hourMs = 60 * 60 * 1000;
  const dayMs = 24 * hourMs;
  if (ageMs < hourMs) return "<1h";
  if (ageMs < dayMs) return "1h-24h";
  if (ageMs < 7 * dayMs) return "1-7d";
  return "7d+";
}

export async function trackLedgerPreviewOpened(context: {
  hasPlaid?: boolean;
  transactionCount?: number;
  fetchedAt?: string | null;
  surface?: string;
} = {}) {
  try {
    await trackPlaidTelemetry("ledger_preview_opened", {
      tier: "free",
      surface: context.surface || "ledger",
      recordType: "preview",
      hasPlaid: Boolean(context.hasPlaid),
      transactionCountBucket: bucketLedgerTransactionCount(context.transactionCount),
      cachedAgeBucket: bucketLedgerCachedAge(context.fetchedAt || undefined),
    });
    await db.set(LEDGER_PREVIEW_TELEMETRY_KEY, {
      seenAt: Date.now(),
      hasPlaid: Boolean(context.hasPlaid),
    });
    return true;
  } catch {
    return false;
  }
}
