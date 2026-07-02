import { db } from "../utils.js";

// Dismissing a potential opportunity is a DISPLAY PREFERENCE only. It hides
// the row on the opportunities surface and nothing else: it never counts as
// acting on the opportunity, never emits value events, and never touches
// realized totals or found-money qualification. Restore clears the preference.
const DISMISSALS_KEY = "potential-opportunity-dismissals";

function normalize(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return Array.from(new Set(raw.map(String).filter(Boolean)));
}

export async function loadDismissedPotentialOpportunityIds(): Promise<string[]> {
  try {
    return normalize(await db.get(DISMISSALS_KEY));
  } catch {
    return [];
  }
}

export async function dismissPotentialOpportunity(id: string): Promise<string[]> {
  const clean = String(id || "").trim();
  const existing = await loadDismissedPotentialOpportunityIds();
  if (!clean || existing.includes(clean)) return existing;
  const next = [...existing, clean];
  await db.set(DISMISSALS_KEY, next);
  return next;
}

export async function restoreDismissedPotentialOpportunities(): Promise<string[]> {
  await db.del(DISMISSALS_KEY);
  return [];
}
