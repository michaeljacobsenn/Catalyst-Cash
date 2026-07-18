import { db } from "../utils.js";

export const AUDIT_ACCURACY_PREFERENCE_KEY = "dashboard-audit-accuracy-preference";
export const AUDIT_ACCURACY_REMIND_LATER_MS = 7 * 24 * 60 * 60 * 1000;

export type AuditAccuracyVisibility = "visible" | "snoozed" | "hidden";

interface RemindLaterPreference {
  mode: "remind_later";
  visibleAfter: number;
}

interface NeverShowPreference {
  mode: "never";
}

type StoredAuditAccuracyPreference = RemindLaterPreference | NeverShowPreference;

function parsePreference(value: unknown): StoredAuditAccuracyPreference | null {
  if (!value || typeof value !== "object") return null;
  const candidate = value as Partial<StoredAuditAccuracyPreference> & { visibleAfter?: unknown };
  if (candidate.mode === "never") return { mode: "never" };
  if (candidate.mode === "remind_later") {
    const visibleAfter = Number(candidate.visibleAfter);
    if (Number.isFinite(visibleAfter) && visibleAfter > 0) {
      return { mode: "remind_later", visibleAfter };
    }
  }
  return null;
}

export async function getAuditAccuracyVisibility(now = Date.now()): Promise<AuditAccuracyVisibility> {
  const preference = parsePreference(await db.get(AUDIT_ACCURACY_PREFERENCE_KEY));
  if (preference?.mode === "never") return "hidden";
  if (preference?.mode === "remind_later" && preference.visibleAfter > now) return "snoozed";
  return "visible";
}

export async function remindAboutAuditAccuracyLater(now = Date.now()): Promise<number> {
  const visibleAfter = now + AUDIT_ACCURACY_REMIND_LATER_MS;
  await db.set(AUDIT_ACCURACY_PREFERENCE_KEY, { mode: "remind_later", visibleAfter });
  return visibleAfter;
}

export async function neverShowAuditAccuracyAgain(): Promise<void> {
  await db.set(AUDIT_ACCURACY_PREFERENCE_KEY, { mode: "never" });
}
