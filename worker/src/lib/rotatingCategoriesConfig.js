import catalogPayload from "../../../public/data/catalog.json" with { type: "json" };

const DEFAULT_REWARDS_CATALOG = catalogPayload?.REWARDS_CATALOG || {};
const DEFAULT_REWARDS_EVIDENCE = catalogPayload?.REWARDS_EVIDENCE || {};
const DAY_MS = 86_400_000;
const MAX_FUTURE_SKEW_MS = 5 * 60 * 1000;
const SUPPORTED_EVIDENCE_ALGORITHM = "rewards-semantic-evidence-v4";
const SHA256_PATTERN = /^[a-f0-9]{64}$/;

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

function isPlainObject(value) {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function isHttpsUrl(value) {
  try {
    const url = new URL(String(value || ""));
    return url.protocol === "https:" && !url.username && !url.password;
  } catch {
    return false;
  }
}

function hasValidEvidenceHashes(row) {
  return [
    row?.claimSetHash,
    row?.contentHash,
    row?.evidenceCaptureHash,
    row?.rowFactHash,
    row?.sourcePolicyHash,
  ].every((value) => SHA256_PATTERN.test(String(value || "")));
}

function isReceiptBackedRotatingEntry({ cardName, entry, quarter, referenceDate, evidence }) {
  if (
    !isPlainObject(evidence) ||
    evidence.schemaVersion !== 1 ||
    evidence.algorithmVersion !== SUPPORTED_EVIDENCE_ALGORITHM ||
    !Number.isInteger(evidence.freshnessSlaDays) ||
    evidence.freshnessSlaDays < 0 ||
    !SHA256_PATTERN.test(String(evidence.surfaceContractHash || "")) ||
    !isPlainObject(evidence.rows)
  ) return false;

  const row = evidence.rows[cardName];
  if (
    !isPlainObject(row) ||
    !hasValidEvidenceHashes(row) ||
    !isHttpsUrl(row.sourceUrl) ||
    !Array.isArray(row.provedClaimIds) ||
    !isPlainObject(row.resolvedRow)
  ) return false;

  const reference = referenceDate instanceof Date ? referenceDate : new Date(referenceDate);
  const referenceMs = reference.getTime();
  const observedMs = Date.parse(String(row.observedAt || ""));
  if (!Number.isFinite(referenceMs) || !Number.isFinite(observedMs)) return false;
  const ageMs = referenceMs - observedMs;
  if (ageMs < -MAX_FUTURE_SKEW_MS || ageMs > evidence.freshnessSlaDays * DAY_MS) return false;

  const quarterPrefix = `rotating:${quarter}:`;
  if (!row.provedClaimIds.some((claimId) => String(claimId).startsWith(quarterPrefix))) return false;

  const receiptCategories = normalizeCategories(row.resolvedRow?.rotatingCalendar?.[quarter]?.categories);
  const catalogCategories = normalizeCategories(entry?.categories);
  return receiptCategories.length > 0 &&
    JSON.stringify(receiptCategories) === JSON.stringify(catalogCategories);
}

export function buildRotatingCategoriesConfig(
  referenceDate = new Date(),
  catalog = DEFAULT_REWARDS_CATALOG,
  evidence = DEFAULT_REWARDS_EVIDENCE
) {
  const quarter = getCurrentRewardQuarter(referenceDate);
  const config = {};
  if (!catalog || typeof catalog !== "object") return config;

  for (const [cardName, rules] of Object.entries(catalog)) {
    const entry = rules?.rotatingCalendar?.[quarter];
    const categories = normalizeCategories(entry?.categories);
    if (
      categories.length > 0 &&
      isReceiptBackedRotatingEntry({ cardName, entry, quarter, referenceDate, evidence })
    ) {
      config[cardName] = categories;
    }
  }
  return config;
}
