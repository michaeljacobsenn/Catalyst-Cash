import { db } from "../utils.js";
import type { ValueProofResult } from "./model.js";

export const VALUE_PROOF_NOTIFICATION_SNAPSHOT_KEY = "value-proof-notification-snapshot-v1";

export interface ValueProofNotificationSnapshot {
  totalFoundCents: number;
  totalMissedCents: number;
  capturedAt: string;
}

function cents(value: unknown) {
  return Math.max(0, Math.round(Number(value) || 0));
}

export async function writeValueProofNotificationSnapshot(result: ValueProofResult) {
  const snapshot: ValueProofNotificationSnapshot = {
    totalFoundCents: cents(result.totalFoundCents),
    totalMissedCents: cents(result.totalMissedCents),
    capturedAt: new Date().toISOString(),
  };
  await db.set(VALUE_PROOF_NOTIFICATION_SNAPSHOT_KEY, snapshot);
  return snapshot;
}

export async function readValueProofNotificationSnapshot(): Promise<ValueProofNotificationSnapshot | null> {
  const value = await db.get(VALUE_PROOF_NOTIFICATION_SNAPSHOT_KEY).catch(() => null) as Partial<ValueProofNotificationSnapshot> | null;
  if (!value || typeof value !== "object") return null;
  return {
    totalFoundCents: cents(value.totalFoundCents),
    totalMissedCents: cents(value.totalMissedCents),
    capturedAt: String(value.capturedAt || ""),
  };
}
