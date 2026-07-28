import fs from "node:fs";
import path from "node:path";

import { validateOtaDataSections } from "../shared/otaDataSections.js";
import { normalizeIdleCashRatePolicy } from "../shared/idleCashRatePolicy.js";
import { validatePublicCardIncentiveDefinition } from "../src/modules/publicCardIncentiveCatalog.js";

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
const PUBLIC_OFFER_CATEGORIES = new Set([
  "dining",
  "groceries",
  "gas",
  "travel",
  "online_shopping",
  "streaming",
  "drugstores",
  "shipping",
  "utilities",
  "catch-all",
]);
const LOYALTY_LOGO_HOST = "catalystcash.app";
const LOYALTY_LOGO_PATH_PATTERN = /^\/img\/loyalty-logos\/[a-z0-9-]+\.[a-f0-9]{12}\.webp$/;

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
    const hasSource = typeof entry.source === "string" && entry.source.trim().length > 0;
    const isExplicitEvidenceDebt = entry.source === null &&
      entry.evidenceStatus === "EVIDENCE_DEBT" &&
      typeof entry.methodology === "string" && entry.methodology.trim().length > 0;
    assert(
      hasSource || isExplicitEvidenceDebt,
      `${filePath} VALUATIONS_METADATA.${currency} needs a source or explicit EVIDENCE_DEBT`,
      errors
    );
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

function isHttpsUrl(value) {
  if (value == null) return true;
  if (typeof value !== "string" || value.length > 240) return false;
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

function validateCardMatchers(matchers, fieldName, errors) {
  assert(Array.isArray(matchers) && matchers.length > 0, `${fieldName} must include at least one card matcher`, errors);
  if (!Array.isArray(matchers)) return;
  matchers.forEach((matcher, index) => {
    const prefix = `${fieldName}[${index}]`;
    assert(matcher && typeof matcher === "object" && !Array.isArray(matcher), `${prefix} must be an object`, errors);
    if (!matcher || typeof matcher !== "object" || Array.isArray(matcher)) return;
    const hasIssuer = typeof matcher.issuer === "string" && matcher.issuer.trim().length > 0;
    const hasNames = Array.isArray(matcher.names) && matcher.names.some((name) => typeof name === "string" && name.trim().length > 0);
    assert(hasIssuer || hasNames, `${prefix} must include issuer or names`, errors);
    if (matcher.names != null) {
      assert(Array.isArray(matcher.names) && matcher.names.length <= 16, `${prefix}.names must be an array with 16 or fewer entries`, errors);
    }
    if (matcher.requiresProductMatch != null) {
      assert(typeof matcher.requiresProductMatch === "boolean", `${prefix}.requiresProductMatch must be boolean`, errors);
    }
  });
}

function validatePublicOffers(offers, filePath, errors) {
  if (offers == null) return;
  assert(Array.isArray(offers), `${filePath} PUBLIC_OFFERS must be an array`, errors);
  if (!Array.isArray(offers)) return;
  const seenIds = new Set();
  offers.forEach((offer, index) => {
    const field = `${filePath} PUBLIC_OFFERS[${index}]`;
    assert(offer && typeof offer === "object" && !Array.isArray(offer), `${field} must be an object`, errors);
    if (!offer || typeof offer !== "object" || Array.isArray(offer)) return;
    assert(typeof offer.id === "string" && offer.id.startsWith("pub:"), `${field}.id must start with pub:`, errors);
    assert(!seenIds.has(String(offer.id).toLowerCase()), `${field}.id is duplicated`, errors);
    seenIds.add(String(offer.id).toLowerCase());
    assert(typeof offer.title === "string" && offer.title.trim().length > 0, `${field}.title is required`, errors);
    assert(Boolean(offer.merchantName || offer.category), `${field} needs merchantName or category`, errors);
    if (offer.category != null) assert(PUBLIC_OFFER_CATEGORIES.has(offer.category), `${field}.category is invalid`, errors);
    for (const key of ["percentBack", "fixedValue", "minSpend", "maxReward"]) {
      if (offer[key] != null) assert(Number(offer[key]) >= 0, `${field}.${key} must be non-negative`, errors);
    }
    assert((Number(offer.percentBack) || 0) > 0 || (Number(offer.fixedValue) || 0) > 0, `${field} needs percentBack or fixedValue`, errors);
    if (offer.expiresAt != null) assert(Boolean(parseIsoDate(offer.expiresAt)), `${field}.expiresAt must be a valid date`, errors);
    validateCardMatchers(offer.cardMatchers, `${field}.cardMatchers`, errors);
  });
}

function validatePublicWelcomeBonuses(bonuses, filePath, errors) {
  if (bonuses == null) return;
  assert(Array.isArray(bonuses), `${filePath} PUBLIC_WELCOME_BONUSES must be an array`, errors);
  if (!Array.isArray(bonuses)) return;
  const seenIds = new Set();
  bonuses.forEach((bonus, index) => {
    const field = `${filePath} PUBLIC_WELCOME_BONUSES[${index}]`;
    assert(bonus && typeof bonus === "object" && !Array.isArray(bonus), `${field} must be an object`, errors);
    if (!bonus || typeof bonus !== "object" || Array.isArray(bonus)) return;
    assert(typeof bonus.id === "string" && bonus.id.startsWith("bonus:"), `${field}.id must start with bonus:`, errors);
    assert(!seenIds.has(String(bonus.id).toLowerCase()), `${field}.id is duplicated`, errors);
    seenIds.add(String(bonus.id).toLowerCase());
    for (const key of ["issuer", "cardName", "title", "rewardCurrency"]) {
      assert(typeof bonus[key] === "string" && bonus[key].trim().length > 0, `${field}.${key} is required`, errors);
    }
    assert(Number(bonus.rewardAmount) > 0, `${field}.rewardAmount must be positive`, errors);
    if (bonus.instantOffer != null) assert(typeof bonus.instantOffer === "boolean", `${field}.instantOffer must be boolean`, errors);
    if (bonus.instantOffer === true) {
      // Granted-on-approval offers (e.g. Prime Visa gift card) have no spend goal;
      // both fields must be exactly 0 so the tracker never renders a bogus target.
      assert(Number(bonus.spendRequired) === 0, `${field}.spendRequired must be 0 for instantOffer entries`, errors);
      assert(Number(bonus.spendWindowDays) === 0, `${field}.spendWindowDays must be 0 for instantOffer entries`, errors);
    } else {
      assert(Number(bonus.spendRequired) > 0, `${field}.spendRequired must be positive`, errors);
      assert(Number(bonus.spendWindowDays) > 0 && Number(bonus.spendWindowDays) <= 730, `${field}.spendWindowDays is out of range`, errors);
    }
    assert(Boolean(parseIsoDate(bonus.verifiedAt)), `${field}.verifiedAt must be a valid date`, errors);
    assert(isHttpsUrl(bonus.source), `${field}.source must be an https URL`, errors);
    if (bonus.startsAt != null) assert(Boolean(parseIsoDate(bonus.startsAt)), `${field}.startsAt must be a valid date`, errors);
    if (bonus.endsAt != null) assert(Boolean(parseIsoDate(bonus.endsAt)), `${field}.endsAt must be a valid date`, errors);
    if (bonus.isVariableOffer != null) assert(typeof bonus.isVariableOffer === "boolean", `${field}.isVariableOffer must be boolean`, errors);
    if (bonus.limitedTime != null) assert(typeof bonus.limitedTime === "boolean", `${field}.limitedTime must be boolean`, errors);
    // Limited-time/elevated promos must carry an expiry so they age out without a deploy.
    // The prose heuristic keeps the flag and notes from drifting apart.
    const flaggedLimitedTime =
      bonus.limitedTime === true ||
      /limited[-\s]?time|elevated offer/i.test(`${bonus.title || ""} ${bonus.notes || ""}`);
    if (flaggedLimitedTime) {
      assert(
        Boolean(parseIsoDate(bonus.endsAt)) || Boolean(parseIsoDate(bonus.expiresAt)),
        `${field} is flagged limited-time and must include a valid endsAt (or expiresAt)`,
        errors
      );
    }
    validateCardMatchers(bonus.cardMatchers, `${field}.cardMatchers`, errors);
  });
}

function validateLoyaltyPrograms(programs, filePath, errors) {
  assert(Array.isArray(programs), `${filePath} LOYALTY_PROGRAMS must be an array`, errors);
  if (!Array.isArray(programs)) return;

  const seenIds = new Set();
  programs.forEach((program, index) => {
    const field = `${filePath} LOYALTY_PROGRAMS[${index}]`;
    assert(program && typeof program === "object" && !Array.isArray(program), `${field} must be an object`, errors);
    if (!program || typeof program !== "object" || Array.isArray(program)) return;

    const id = typeof program.id === "string" ? program.id.trim() : "";
    assert(id.length > 0, `${field}.id is required`, errors);
    assert(!seenIds.has(id), `${field}.id is duplicated`, errors);
    seenIds.add(id);
    assert(typeof program.logoUrl === "string" && program.logoUrl.trim().length > 0, `${field}.logoUrl is required`, errors);
    if (typeof program.logoUrl !== "string" || !program.logoUrl.trim()) return;

    let logoUrl;
    try {
      logoUrl = new URL(program.logoUrl);
    } catch {
      assert(false, `${field}.logoUrl must be a valid absolute URL`, errors);
      return;
    }

    assert(logoUrl.protocol === "https:", `${field}.logoUrl must use https`, errors);
    assert(logoUrl.hostname === LOYALTY_LOGO_HOST, `${field}.logoUrl must use ${LOYALTY_LOGO_HOST}`, errors);
    assert(!logoUrl.port && !logoUrl.username && !logoUrl.password, `${field}.logoUrl must not include credentials or a port`, errors);
    assert(!logoUrl.search && !logoUrl.hash, `${field}.logoUrl must not include a query or fragment`, errors);
    assert(LOYALTY_LOGO_PATH_PATTERN.test(logoUrl.pathname), `${field}.logoUrl must use a content-hashed loyalty-logo path`, errors);
    if (!LOYALTY_LOGO_PATH_PATTERN.test(logoUrl.pathname)) return;

    const fileName = path.posix.basename(logoUrl.pathname);
    assert(fileName.startsWith(`${id}.`), `${field}.logoUrl filename must start with its program id`, errors);
    const localPath = path.join(ROOT, "site", logoUrl.pathname.slice(1));
    assert(fs.existsSync(localPath), `${field}.logoUrl points to missing file ${path.relative(ROOT, localPath)}`, errors);
  });
}

function validatePublicCardIncentives(incentives, filePath, errors) {
  if (incentives == null) return;
  assert(Array.isArray(incentives), `${filePath} PUBLIC_CARD_INCENTIVES must be an array`, errors);
  if (!Array.isArray(incentives)) return;

  const seenIds = new Set();
  incentives.forEach((incentive, index) => {
    const field = `${filePath} PUBLIC_CARD_INCENTIVES[${index}]`;
    assert(validatePublicCardIncentiveDefinition(incentive), `${field} is invalid`, errors);
    const id = String(incentive?.id || "").toLowerCase();
    assert(!seenIds.has(id), `${field}.id is duplicated`, errors);
    seenIds.add(id);
  });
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
  validatePublicOffers(payload.PUBLIC_OFFERS, filePath, errors);
  validatePublicWelcomeBonuses(payload.PUBLIC_WELCOME_BONUSES, filePath, errors);
  validateLoyaltyPrograms(payload.LOYALTY_PROGRAMS, filePath, errors);
  validatePublicCardIncentives(payload.PUBLIC_CARD_INCENTIVES, filePath, errors);
  assert(Boolean(normalizeIdleCashRatePolicy(payload.IDLE_CASH_RATE_POLICY)), `${filePath} IDLE_CASH_RATE_POLICY is invalid`, errors);
  const otaDataSections = validateOtaDataSections(payload);
  for (const error of otaDataSections.errors) {
    errors.push(`${filePath} ${error}`);
  }

  if (catalog && typeof catalog === "object") {
    for (const [cardName, rules] of Object.entries(catalog)) {
      assert(typeof cardName === "string" && cardName.trim().length > 0, `${filePath} has a blank card name`, errors);
      assert(rules && typeof rules === "object" && !Array.isArray(rules), `${cardName} rules must be an object`, errors);
      if (!rules || typeof rules !== "object" || Array.isArray(rules)) continue;

      if (rules.variantOf != null) {
        assert(typeof rules.variantOf === "string" && Boolean(catalog[rules.variantOf]), `${cardName}.variantOf must name a catalog parent`, errors);
      }
      const effectiveRules = rules.variantOf && catalog[rules.variantOf] ? { ...catalog[rules.variantOf], ...rules } : rules;
      assert(typeof effectiveRules.currency === "string" && effectiveRules.currency.trim().length > 0, `${cardName} is missing currency`, errors);
      let hasRewardCategory = false;
      for (const [key, value] of Object.entries(effectiveRules)) {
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
