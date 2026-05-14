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
  "home_improvement",
  "wholesale_clubs",
  "streaming",
  "drugstores",
  "utilities",
  "shipping",
  "catch-all",
  "rotating",
]);
const CARD_STATUS_VALUES = new Set(["active", "discontinued"]);
const ROTATING_STATUS_VALUES = new Set(["tba"]);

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

function validateChoiceBonus(rule, cardName, index, errors) {
  assert(rule && typeof rule === "object" && !Array.isArray(rule), `${cardName} choiceBonuses[${index}] must be an object`, errors);
  if (!rule || typeof rule !== "object") return;
  const multiplier = Number(rule.multiplier);
  assert(Number.isFinite(multiplier) && multiplier >= 0 && multiplier <= 25, `${cardName} choiceBonuses[${index}].multiplier is out of range`, errors);
  if (rule.categories != null) {
    assert(Array.isArray(rule.categories), `${cardName} choiceBonuses[${index}].categories must be an array`, errors);
  }
}

function validateCategoryList(value, fieldName, errors) {
  assert(Array.isArray(value), `${fieldName} must be an array`, errors);
  if (!Array.isArray(value)) return;
  for (const category of value) {
    assert(typeof category === "string" && category.trim().length > 0, `${fieldName} has a blank category`, errors);
  }
}

function validateRotatingCalendar(calendar, cardName, errors) {
  if (calendar == null) return;
  assert(typeof calendar === "object" && !Array.isArray(calendar), `${cardName}.rotatingCalendar must be an object`, errors);
  if (!calendar || typeof calendar !== "object" || Array.isArray(calendar)) return;

  for (const [quarter, entry] of Object.entries(calendar)) {
    assert(/^\d{4}-Q[1-4]$/.test(quarter), `${cardName}.rotatingCalendar has invalid quarter "${quarter}"`, errors);
    assert(entry && typeof entry === "object" && !Array.isArray(entry), `${cardName}.rotatingCalendar.${quarter} must be an object`, errors);
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    validateCategoryList(entry.categories, `${cardName}.rotatingCalendar.${quarter}.categories`, errors);
    if (entry.status != null) {
      assert(ROTATING_STATUS_VALUES.has(entry.status), `${cardName}.rotatingCalendar.${quarter}.status is invalid`, errors);
    }
    if (!entry.status) {
      assert(typeof entry.source === "string" && entry.source.trim().length > 0, `${cardName}.rotatingCalendar.${quarter}.source is required`, errors);
      assert(Boolean(parseIsoDate(entry.verifiedAt)), `${cardName}.rotatingCalendar.${quarter}.verifiedAt must be a valid date`, errors);
    }
  }
}

function validateSignupBonusCalendar(calendar, cardName, errors) {
  if (calendar == null) return;
  assert(Array.isArray(calendar), `${cardName}.signupBonusCalendar must be an array`, errors);
  if (!Array.isArray(calendar)) return;
  calendar.forEach((entry, index) => {
    const field = `${cardName}.signupBonusCalendar[${index}]`;
    assert(entry && typeof entry === "object" && !Array.isArray(entry), `${field} must be an object`, errors);
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return;
    assert(Number(entry.amount) > 0, `${field}.amount must be positive`, errors);
    assert(typeof entry.currency === "string" && entry.currency.trim().length > 0, `${field}.currency is required`, errors);
    assert(Number(entry.spendRequired) >= 0, `${field}.spendRequired must be non-negative`, errors);
    assert(Number(entry.spendWindowDays) >= 0, `${field}.spendWindowDays must be non-negative`, errors);
    if (entry.startsAt != null) assert(Boolean(parseIsoDate(entry.startsAt)), `${field}.startsAt must be a valid date`, errors);
    if (entry.endsAt != null) assert(Boolean(parseIsoDate(entry.endsAt)), `${field}.endsAt must be a valid date`, errors);
    if (entry.verifiedAt != null) assert(Boolean(parseIsoDate(entry.verifiedAt)), `${field}.verifiedAt must be a valid date`, errors);
  });
}

function validateValuations(payload, filePath, errors) {
  assert(payload.VALUATIONS && typeof payload.VALUATIONS === "object" && !Array.isArray(payload.VALUATIONS), `${filePath} is missing VALUATIONS`, errors);
  if (!payload.VALUATIONS || typeof payload.VALUATIONS !== "object" || Array.isArray(payload.VALUATIONS)) return;

  for (const [currency, cpp] of Object.entries(payload.VALUATIONS)) {
    assert(typeof currency === "string" && currency.trim().length > 0, `${filePath} has a blank valuation currency`, errors);
    assert(typeof cpp === "number" && cpp >= 0.1 && cpp <= 5, `${filePath} VALUATIONS.${currency} is out of range`, errors);
  }

  const metadata = payload.VALUATIONS_METADATA;
  assert(metadata && typeof metadata === "object" && !Array.isArray(metadata), `${filePath} is missing VALUATIONS_METADATA`, errors);
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) return;

  for (const currency of Object.keys(payload.VALUATIONS)) {
    const entry = metadata[currency];
    assert(entry && typeof entry === "object" && !Array.isArray(entry), `${filePath} VALUATIONS_METADATA.${currency} is missing`, errors);
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    assert(Boolean(parseIsoDate(entry.reviewedAt)), `${filePath} VALUATIONS_METADATA.${currency}.reviewedAt must be a valid date`, errors);
    assert(typeof entry.source === "string" && entry.source.trim().length > 0, `${filePath} VALUATIONS_METADATA.${currency}.source is required`, errors);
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
  assert(Number(payload.schemaVersion) === 2, `${filePath} has unsupported schemaVersion`, errors);
  assert(Boolean(parseIsoDate(payload.generatedAt)), `${filePath} is missing a valid generatedAt`, errors);
  assert(Boolean(parseIsoDate(payload.reviewedAt)), `${filePath} is missing a valid reviewedAt`, errors);
  assert(catalog && typeof catalog === "object" && !Array.isArray(catalog), `${filePath} is missing REWARDS_CATALOG`, errors);
  validateValuations(payload, filePath, errors);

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
      if (rules.cardStatus != null) {
        assert(CARD_STATUS_VALUES.has(rules.cardStatus), `${cardName}.cardStatus is invalid`, errors);
      }
      if (rules.discontinuedAt != null) {
        assert(Boolean(parseIsoDate(rules.discontinuedAt)), `${cardName}.discontinuedAt must be a valid date`, errors);
      }
      if (rules.lastReviewed != null) {
        assert(Boolean(parseIsoDate(rules.lastReviewed)), `${cardName}.lastReviewed must be a valid date`, errors);
      }
      if (rules.bonusRules != null) {
        assert(Array.isArray(rules.bonusRules), `${cardName}.bonusRules must be an array`, errors);
        if (Array.isArray(rules.bonusRules)) {
          rules.bonusRules.forEach((rule, index) => validateRule(rule, cardName, index, errors));
        }
      }
      if (rules.choiceBonuses != null) {
        assert(Array.isArray(rules.choiceBonuses), `${cardName}.choiceBonuses must be an array`, errors);
        if (Array.isArray(rules.choiceBonuses)) {
          rules.choiceBonuses.forEach((rule, index) => validateChoiceBonus(rule, cardName, index, errors));
        }
      }
      validateCaps(rules.caps, cardName, errors);
      validateRotatingCalendar(rules.rotatingCalendar, cardName, errors);
      validateSignupBonusCalendar(rules.signupBonusCalendar, cardName, errors);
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
