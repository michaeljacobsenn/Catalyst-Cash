import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const CATALOG_PATHS = [
  path.join(ROOT, "public/data/catalog.json"),
  path.join(ROOT, "site/data/catalog.json"),
];
const CATEGORY_KEYS = new Set([
  "dining",
  "groceries",
  "gas",
  "travel",
  "transit",
  "online_shopping",
  "wholesale_clubs",
  "streaming",
  "drugstores",
  "utilities",
  "shipping",
  "catch-all",
  "rotating",
]);

function parseIsoDate(value) {
  if (typeof value !== "string" || !value.trim()) return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
}

function assert(condition, message, errors) {
  if (!condition) errors.push(message);
}

function validateRule(rule, cardName, index, errors) {
  assert(rule && typeof rule === "object" && !Array.isArray(rule), `${cardName} bonusRules[${index}] must be an object`, errors);
  if (!rule || typeof rule !== "object") return;

  if (rule.multiplier != null) {
    const multiplier = Number(rule.multiplier);
    assert(Number.isFinite(multiplier) && multiplier >= 0 && multiplier <= 25, `${cardName} bonusRules[${index}].multiplier is out of range`, errors);
  }

  for (const key of ["categories", "merchantBrands", "merchantTypes", "rewardCategories", "mccs", "portalPrograms"]) {
    if (rule[key] != null) {
      assert(Array.isArray(rule[key]), `${cardName} bonusRules[${index}].${key} must be an array`, errors);
    }
  }
}

function validateCaps(caps, cardName, errors) {
  if (caps == null) return;
  assert(typeof caps === "object" && !Array.isArray(caps), `${cardName}.caps must be an object`, errors);
  if (!caps || typeof caps !== "object" || Array.isArray(caps)) return;

  for (const [key, value] of Object.entries(caps)) {
    const amount = typeof value === "object" && value !== null ? Number(value.amount) : Number(value);
    assert(Number.isFinite(amount) && amount >= 0, `${cardName}.caps.${key} must be a non-negative amount`, errors);
  }
}

function validateCatalog(filePath) {
  const errors = [];
  const raw = fs.readFileSync(filePath, "utf8");
  const payload = JSON.parse(raw);
  const catalog = payload.REWARDS_CATALOG;

  assert(typeof payload.version === "string" && payload.version.length > 0, `${filePath} is missing version`, errors);
  assert(Boolean(parseIsoDate(payload.generatedAt)), `${filePath} is missing a valid generatedAt`, errors);
  assert(Boolean(parseIsoDate(payload.reviewedAt)), `${filePath} is missing a valid reviewedAt`, errors);
  assert(catalog && typeof catalog === "object" && !Array.isArray(catalog), `${filePath} is missing REWARDS_CATALOG`, errors);

  if (catalog && typeof catalog === "object") {
    for (const [cardName, rules] of Object.entries(catalog)) {
      assert(typeof cardName === "string" && cardName.trim().length > 0, `${filePath} has a blank card name`, errors);
      assert(rules && typeof rules === "object" && !Array.isArray(rules), `${cardName} rules must be an object`, errors);
      if (!rules || typeof rules !== "object" || Array.isArray(rules)) continue;

      assert(typeof rules.currency === "string" && rules.currency.trim().length > 0, `${cardName} is missing currency`, errors);
      let hasRewardCategory = false;
      for (const [key, value] of Object.entries(rules)) {
        if (!CATEGORY_KEYS.has(key)) continue;
        const multiplier = Number(value);
        assert(Number.isFinite(multiplier) && multiplier >= 0 && multiplier <= 25, `${cardName}.${key} multiplier is out of range`, errors);
        hasRewardCategory = true;
      }
      assert(hasRewardCategory, `${cardName} has no reward category multiplier`, errors);

      if (rules.notes != null) {
        assert(typeof rules.notes === "string", `${cardName}.notes must be a string`, errors);
      }
      if (rules.bonusRules != null) {
        assert(Array.isArray(rules.bonusRules), `${cardName}.bonusRules must be an array`, errors);
        if (Array.isArray(rules.bonusRules)) {
          rules.bonusRules.forEach((rule, index) => validateRule(rule, cardName, index, errors));
        }
      }
      validateCaps(rules.caps, cardName, errors);
    }
  }

  return errors;
}

const allErrors = CATALOG_PATHS.flatMap((filePath) => validateCatalog(filePath));

if (allErrors.length > 0) {
  console.error("Rewards catalog validation failed:");
  for (const error of allErrors) console.error(`- ${error}`);
  process.exit(1);
}

console.log(`Rewards catalog validation passed for ${CATALOG_PATHS.length} catalogs.`);
