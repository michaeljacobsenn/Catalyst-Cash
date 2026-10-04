import { canonicalRewardsRecordParts } from "./catalog-decision-record-values.mjs";

export function buildRotatingCategoriesSelector(REWARDS_CATALOG, {
  normalizeIdentity = value => String(value).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, ""),
  makeRecord = (recordId, value) => ({ recordId, value, tombstone: false }),
} = {}) {
  const records = [];
  const excluded = {};
  for (const [cardKey, rules] of Object.entries(REWARDS_CATALOG)) {
    if (rules?.abstract === true) continue;
    const { rotatingCalendar } = canonicalRewardsRecordParts(REWARDS_CATALOG, cardKey);
    if (!rotatingCalendar) continue;
    for (const [quarter, terms] of Object.entries(rotatingCalendar)) {
      if (!/^20\d{2}-Q[1-4]$/.test(quarter)) throw new TypeError("ROTATING_QUARTER_ID_INVALID:" + quarter);
      const recordId = `rotating:${normalizeIdentity(cardKey)}:${quarter}`;
      if (terms?.status === "tba" && Array.isArray(terms.categories) && terms.categories.length === 0) {
        const cohortId = `unannounced-${quarter.toLowerCase()}-rotating-slots`;
        (excluded[cohortId] ||= []).push(recordId);
      } else {
        records.push(makeRecord(recordId, { cardKey, quarter, ...terms }));
      }
    }
  }
  return { records, exclusions: excluded, tombstones: {} };
}
