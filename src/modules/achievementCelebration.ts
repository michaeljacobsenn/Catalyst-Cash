export interface AchievementCelebrationPayload {
  badgeIds: string[];
}

type AchievementCelebrationListener = (payload: AchievementCelebrationPayload) => void;

let activeListener: AchievementCelebrationListener | null = null;
let pendingBadgeIds: string[] = [];

function normalizeBadgeIds(badgeIds: unknown): string[] {
  return Array.from(new Set(
    (Array.isArray(badgeIds) ? badgeIds : [])
      .map((badgeId) => String(badgeId || "").trim())
      .filter(Boolean)
  ));
}

export function showAchievementCelebration(badgeIds: unknown): void {
  const normalized = normalizeBadgeIds(badgeIds);
  if (normalized.length === 0) return;
  if (activeListener) {
    activeListener({ badgeIds: normalized });
    return;
  }
  pendingBadgeIds = normalizeBadgeIds([...pendingBadgeIds, ...normalized]);
}

export function subscribeAchievementCelebration(listener: AchievementCelebrationListener): () => void {
  activeListener = listener;
  if (pendingBadgeIds.length > 0) {
    const badgeIds = pendingBadgeIds;
    pendingBadgeIds = [];
    listener({ badgeIds });
  }
  return () => {
    if (activeListener === listener) activeListener = null;
  };
}
