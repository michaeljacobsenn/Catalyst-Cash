import { hashCatalogValueSync } from "./catalogValueHash.js";

function isPlainObject(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function requirePlainObject(value, field) {
  if (!isPlainObject(value)) throw new TypeError(field + " must be a plain object");
  return value;
}

export function normalizeRewardsIdentity(value) {
  return String(value ?? "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/&/g, " and ")
    .replace(/\+/g, " plus ")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function resolveRewardsCatalogRules(catalog, cardKey, visited = new Set()) {
  const value = requirePlainObject(catalog, "REWARDS_CATALOG");
  const key = String(cardKey);
  if (visited.has(key)) throw new TypeError("REWARDS_CATALOG variant cycle at " + key);
  const rules = requirePlainObject(value[key], "REWARDS_CATALOG." + key);
  if (rules.variantOf == null) return { ...rules };
  if (typeof rules.variantOf !== "string"
    || rules.variantOf.trim() !== rules.variantOf
    || !Object.hasOwn(value, rules.variantOf)) {
    throw new TypeError("REWARDS_CATALOG." + key + ".variantOf must name an exact catalog key");
  }
  const nextVisited = new Set(visited);
  nextVisited.add(key);
  return {
    ...resolveRewardsCatalogRules(value, rules.variantOf, nextVisited),
    ...rules,
  };
}

export function canonicalRewardsRecordParts(catalog, cardKey) {
  const value = requirePlainObject(catalog, "REWARDS_CATALOG");
  const sourceRules = requirePlainObject(value[cardKey], "REWARDS_CATALOG." + cardKey);
  if (sourceRules.abstract === true) {
    throw new TypeError("abstract rewards templates are not independent catalog records");
  }
  const resolved = resolveRewardsCatalogRules(value, cardKey);
  const {
    abstract: _inheritedTemplateMarker,
    rotatingCalendar = null,
    ...cardRules
  } = resolved;
  return {
    recordValue: { cardKey, ...cardRules },
    rotatingCalendar,
  };
}

export function deriveRewardsAvailabilityRecords(catalog) {
  const value = requirePlainObject(catalog, "REWARDS_CATALOG");
  const records = [];
  for (const [cardKey, rules] of Object.entries(value)) {
    if (rules?.abstract === true) continue;
    const normalized = normalizeRewardsIdentity(cardKey);
    const parts = canonicalRewardsRecordParts(value, cardKey);
    const parentRecordId = "rewards-card:" + normalized;
    records.push({
      surfaceId: "REWARDS_CATALOG",
      recordId: parentRecordId,
      recordValueHash: hashCatalogValueSync(parts.recordValue),
      cardKey,
      parentRecordId: null,
    });
    for (const [quarter, terms] of Object.entries(parts.rotatingCalendar || {})) {
      if (terms?.status === "tba" && Array.isArray(terms.categories)
        && terms.categories.length === 0) continue;
      records.push({
        surfaceId: "ROTATING_CATEGORIES",
        recordId: `rotating:${normalized}:${quarter}`,
        recordValueHash: hashCatalogValueSync({ cardKey, quarter, ...terms }),
        cardKey,
        parentRecordId,
      });
    }
  }
  return records.sort((left, right) => left.surfaceId.localeCompare(right.surfaceId)
    || left.recordId.localeCompare(right.recordId));
}

export function buildRewardsBaselineDescriptor(catalog, releaseDigest, kind = "BUILT_IN") {
  const records = deriveRewardsAvailabilityRecords(catalog).map((record) => ({
    surfaceId: record.surfaceId,
    recordId: record.recordId,
    recordValueHash: record.recordValueHash,
  }));
  return {
    kind,
    releaseDigest,
    records,
  };
}
