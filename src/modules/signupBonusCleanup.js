export const SIGNUP_BONUSES_KEY = "cw-signup-bonuses";
export const SIGNUP_BONUS_PROGRESS_CACHE_KEY = "cw-signup-bonus-progress-cache";
export const SIGNUP_BONUS_NOTIFIED_KEY = "cw-signup-bonus-notified";

function normalizeId(value) {
  return String(value || "").trim();
}

function isPlaidGeneratedCardId(value) {
  return /^plaid_/i.test(normalizeId(value));
}

function getActiveCardIds(cards = []) {
  return new Set(
    (Array.isArray(cards) ? cards : [])
      .map((card) => normalizeId(card?.id))
      .filter(Boolean)
  );
}

function shouldRemoveBonusForMissingCard(bonus, activeCardIds) {
  const cardId = normalizeId(bonus?.cardId);
  return Boolean(cardId && isPlaidGeneratedCardId(cardId) && !activeCardIds.has(cardId));
}

function shouldRemoveMetadataEntry(value, removedBonusIds, removedCardIds) {
  const direct = normalizeId(value);
  if (direct && (removedBonusIds.has(direct) || removedCardIds.has(direct))) return true;
  if (!value || typeof value !== "object") return false;

  const id = normalizeId(value.id || value.bonusId);
  const cardId = normalizeId(value.cardId);
  return Boolean(
    (id && removedBonusIds.has(id)) ||
      (cardId && removedCardIds.has(cardId))
  );
}

function pruneArrayMetadata(value, removedBonusIds, removedCardIds) {
  if (!Array.isArray(value)) return { value, changed: false };
  const next = value.filter((entry) => !shouldRemoveMetadataEntry(entry, removedBonusIds, removedCardIds));
  return { value: next, changed: next.length !== value.length };
}

function pruneObjectMetadata(value, removedBonusIds, removedCardIds) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return { value, changed: false };
  let changed = false;
  const next = {};
  for (const [key, entry] of Object.entries(value)) {
    if (
      removedBonusIds.has(normalizeId(key)) ||
      shouldRemoveMetadataEntry(entry, removedBonusIds, removedCardIds)
    ) {
      changed = true;
      continue;
    }
    next[key] = entry;
  }
  return { value: next, changed };
}

function pruneMetadata(value, removedBonusIds, removedCardIds) {
  if (Array.isArray(value)) return pruneArrayMetadata(value, removedBonusIds, removedCardIds);
  return pruneObjectMetadata(value, removedBonusIds, removedCardIds);
}

export function pruneSignupBonusReferencesForActiveCards(data = {}, activeCards = []) {
  if (!data || typeof data !== "object") {
    return { changed: false, removedBonusCount: 0, removedCardIds: [], removedBonusIds: [] };
  }

  const bonuses = Array.isArray(data[SIGNUP_BONUSES_KEY]) ? data[SIGNUP_BONUSES_KEY] : [];
  const activeCardIds = getActiveCardIds(activeCards);
  const removedCardIds = new Set();
  const removedBonusIds = new Set();
  const nextBonuses = bonuses.filter((bonus) => {
    if (!shouldRemoveBonusForMissingCard(bonus, activeCardIds)) return true;
    const bonusId = normalizeId(bonus?.id);
    const cardId = normalizeId(bonus?.cardId);
    if (bonusId) removedBonusIds.add(bonusId);
    if (cardId) removedCardIds.add(cardId);
    return false;
  });

  let changed = nextBonuses.length !== bonuses.length;
  if (changed) data[SIGNUP_BONUSES_KEY] = nextBonuses;

  if (removedBonusIds.size > 0 || removedCardIds.size > 0) {
    for (const key of [SIGNUP_BONUS_PROGRESS_CACHE_KEY, SIGNUP_BONUS_NOTIFIED_KEY]) {
      if (!(key in data)) continue;
      const pruned = pruneMetadata(data[key], removedBonusIds, removedCardIds);
      if (pruned.changed) {
        data[key] = pruned.value;
        changed = true;
      }
    }
  }

  return {
    changed,
    removedBonusCount: bonuses.length - nextBonuses.length,
    removedCardIds: Array.from(removedCardIds),
    removedBonusIds: Array.from(removedBonusIds),
  };
}

export async function pruneStoredSignupBonusReferencesForActiveCards(db, activeCards = []) {
  if (!db || typeof db.get !== "function" || typeof db.set !== "function") return { changed: false };
  const data = {
    [SIGNUP_BONUSES_KEY]: await db.get(SIGNUP_BONUSES_KEY),
    [SIGNUP_BONUS_PROGRESS_CACHE_KEY]: await db.get(SIGNUP_BONUS_PROGRESS_CACHE_KEY).catch(() => null),
    [SIGNUP_BONUS_NOTIFIED_KEY]: await db.get(SIGNUP_BONUS_NOTIFIED_KEY).catch(() => null),
  };
  const result = pruneSignupBonusReferencesForActiveCards(data, activeCards);
  if (!result.changed) return result;

  await db.set(SIGNUP_BONUSES_KEY, Array.isArray(data[SIGNUP_BONUSES_KEY]) ? data[SIGNUP_BONUSES_KEY] : []);
  await db.set(
    SIGNUP_BONUS_PROGRESS_CACHE_KEY,
    data[SIGNUP_BONUS_PROGRESS_CACHE_KEY] && typeof data[SIGNUP_BONUS_PROGRESS_CACHE_KEY] === "object"
      ? data[SIGNUP_BONUS_PROGRESS_CACHE_KEY]
      : {}
  );
  await db.set(
    SIGNUP_BONUS_NOTIFIED_KEY,
    data[SIGNUP_BONUS_NOTIFIED_KEY] && typeof data[SIGNUP_BONUS_NOTIFIED_KEY] === "object"
      ? data[SIGNUP_BONUS_NOTIFIED_KEY]
      : {}
  );
  return result;
}
