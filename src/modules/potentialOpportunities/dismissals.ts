import { db } from "../utils.js";

// Dismissing, restoring, and permanent suppression are DISPLAY PREFERENCES
// only. They never count as acting on an opportunity, emit value events, or
// touch realized totals or found-money qualification.
const DISMISSALS_KEY = "potential-opportunity-dismissals";
const SUPPRESSIONS_KEY = "potential-opportunity-suppressions";

export interface PotentialOpportunityDisplayPreferences {
  dismissedIds: string[];
  suppressedIds: string[];
}

function normalize(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return Array.from(new Set(raw.map(String).filter(Boolean)));
}

async function persistIds(key: string, ids: string[]): Promise<void> {
  if (ids.length > 0) {
    await db.set(key, ids);
    return;
  }
  await db.del(key);
}

export async function loadDismissedPotentialOpportunityIds(): Promise<string[]> {
  try {
    return normalize(await db.get(DISMISSALS_KEY));
  } catch {
    return [];
  }
}

export async function loadSuppressedPotentialOpportunityIds(): Promise<string[]> {
  try {
    return normalize(await db.get(SUPPRESSIONS_KEY));
  } catch {
    return [];
  }
}

export async function dismissPotentialOpportunity(id: string): Promise<string[]> {
  const clean = String(id || "").trim();
  const existing = await loadDismissedPotentialOpportunityIds();
  if (!clean || existing.includes(clean)) return existing;
  const next = [...existing, clean];
  await persistIds(DISMISSALS_KEY, next);
  return next;
}

export async function restoreDismissedPotentialOpportunities(): Promise<string[]> {
  await persistIds(DISMISSALS_KEY, []);
  return [];
}

export async function restoreDismissedPotentialOpportunity(id: string): Promise<string[]> {
  const clean = String(id || "").trim();
  const existing = await loadDismissedPotentialOpportunityIds();
  if (!clean) return existing;
  const next = existing.filter((candidate) => candidate !== clean);
  await persistIds(DISMISSALS_KEY, next);
  return next;
}

export async function permanentlySuppressPotentialOpportunity(id: string): Promise<PotentialOpportunityDisplayPreferences> {
  const clean = String(id || "").trim();
  const [dismissedIds, suppressedIds] = await Promise.all([
    loadDismissedPotentialOpportunityIds(),
    loadSuppressedPotentialOpportunityIds(),
  ]);
  if (!clean) return { dismissedIds, suppressedIds };

  const nextDismissedIds = dismissedIds.filter((candidate) => candidate !== clean);
  const nextSuppressedIds = suppressedIds.includes(clean) ? suppressedIds : [...suppressedIds, clean];
  await Promise.all([
    persistIds(DISMISSALS_KEY, nextDismissedIds),
    persistIds(SUPPRESSIONS_KEY, nextSuppressedIds),
  ]);
  return {
    dismissedIds: nextDismissedIds,
    suppressedIds: nextSuppressedIds,
  };
}
