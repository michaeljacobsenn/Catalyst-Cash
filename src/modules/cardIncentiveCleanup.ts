import {
  CARD_INCENTIVES_KEY,
  normalizeCardIncentives,
  type CardIncentiveStorage,
} from "./cardIncentives.js";

function normalizeId(value: unknown) {
  return String(value || "").trim();
}

export function pruneCardIncentiveReferencesForActiveCards(
  data: Record<string, unknown> = {},
  activeCards: Array<{ id?: string | null }> = []
) {
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return { changed: false, removedCount: 0, removedIds: [] as string[] };
  }

  const activeCardIds = new Set(
    (Array.isArray(activeCards) ? activeCards : [])
      .map((card) => normalizeId(card?.id))
      .filter(Boolean)
  );
  const incentives = normalizeCardIncentives(data[CARD_INCENTIVES_KEY]);
  const removedIds: string[] = [];
  const kept = incentives.filter((incentive) => {
    if (activeCardIds.has(incentive.cardId)) return true;
    removedIds.push(incentive.id);
    return false;
  });
  const changed = kept.length !== incentives.length;
  if (changed) data[CARD_INCENTIVES_KEY] = kept;
  return { changed, removedCount: removedIds.length, removedIds };
}

export async function pruneStoredCardIncentiveReferencesForActiveCards(
  storage: CardIncentiveStorage,
  activeCards: Array<{ id?: string | null }> = []
) {
  if (!storage || typeof storage.get !== "function" || typeof storage.set !== "function") {
    return { changed: false, removedCount: 0, removedIds: [] as string[] };
  }
  const data = {
    [CARD_INCENTIVES_KEY]: await storage.get(CARD_INCENTIVES_KEY),
  };
  const result = pruneCardIncentiveReferencesForActiveCards(data, activeCards);
  if (result.changed) {
    await storage.set(CARD_INCENTIVES_KEY, data[CARD_INCENTIVES_KEY]);
  }
  return result;
}
