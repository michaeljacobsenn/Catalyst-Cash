export function createSignupBonusInstanceId(
  existingBonuses: Array<{ id?: unknown }> = [],
  timestamp = Date.now()
) {
  const safeTimestamp = Number.isFinite(timestamp) ? Math.max(0, Math.floor(timestamp)) : 0;
  const baseId = `signup-bonus-${safeTimestamp}`;
  const existingIds = new Set(existingBonuses.map((bonus) => String(bonus?.id || "").trim()));
  if (!existingIds.has(baseId)) return baseId;
  let suffix = 2;
  while (existingIds.has(`${baseId}-${suffix}`)) suffix += 1;
  return `${baseId}-${suffix}`;
}
