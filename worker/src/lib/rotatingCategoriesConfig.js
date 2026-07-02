import catalogPayload from "../../../public/data/catalog.json" with { type: "json" };

const DEFAULT_REWARDS_CATALOG = catalogPayload?.REWARDS_CATALOG || {};

export function getCurrentRewardQuarter(referenceDate = new Date()) {
  const date = referenceDate instanceof Date ? referenceDate : new Date(referenceDate);
  const year = date.getUTCFullYear();
  const quarter = Math.floor(date.getUTCMonth() / 3) + 1;
  return `${year}-Q${quarter}`;
}

function normalizeCategories(value) {
  if (!Array.isArray(value)) return [];
  return value.map((category) => String(category || "").trim()).filter(Boolean);
}

export function buildRotatingCategoriesConfig(referenceDate = new Date(), catalog = DEFAULT_REWARDS_CATALOG) {
  const quarter = getCurrentRewardQuarter(referenceDate);
  const config = {};
  if (!catalog || typeof catalog !== "object") return config;

  for (const [cardName, rules] of Object.entries(catalog)) {
    const entry = rules?.rotatingCalendar?.[quarter];
    const categories = normalizeCategories(entry?.categories);
    if (categories.length > 0) {
      config[cardName] = categories;
    }
  }
  return config;
}
