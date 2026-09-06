// Structural validation of a rewards-catalog OTA payload.
//
// Extracted from ota.js under refactor-when-touched: that module grew when the
// rollback floor was added, and this block is a self-contained unit — it
// inspects a payload's shape and says yes or no, with no transport, storage or
// acceptance concerns in it.

import { log } from "../logger.js";
import { parseCatalogDate } from "./rewardsCatalogPackage.js";

const CARD_STATUS_VALUES = new Set(["active", "discontinued"]);
const ROTATING_STATUS_VALUES = new Set(["tba"]);

export function validateCategoryList(value, fieldName) {
  if (!Array.isArray(value)) {
    log.warn("ota", `Invalid category list at ${fieldName}. Rejecting payload.`);
    return false;
  }
  return value.every((entry) => typeof entry === "string" && entry.trim().length > 0);
}

export function validateRotatingCalendarPayload(calendar, cardName) {
  if (calendar == null) return true;
  if (typeof calendar !== "object" || Array.isArray(calendar)) {
    log.warn("ota", `Invalid rotatingCalendar for card "${cardName}". Rejecting payload.`);
    return false;
  }
  for (const [quarter, entry] of Object.entries(calendar)) {
    if (!/^\d{4}-Q[1-4]$/.test(quarter) || !entry || typeof entry !== "object" || Array.isArray(entry)) {
      log.warn("ota", `Invalid rotating quarter for card "${cardName}". Rejecting payload.`);
      return false;
    }
    if (!validateCategoryList(entry.categories, `${cardName}.${quarter}.categories`)) return false;
    if (entry.status != null && !ROTATING_STATUS_VALUES.has(entry.status)) {
      log.warn("ota", `Invalid rotating status for card "${cardName}". Rejecting payload.`);
      return false;
    }
    if (!entry.status && (!entry.source || !parseCatalogDate(entry.verifiedAt))) {
      log.warn("ota", `Rotating quarter for card "${cardName}" is missing source or verifiedAt. Rejecting payload.`);
      return false;
    }
  }
  return true;
}

export function validateSignupBonusCalendarPayload(calendar, cardName) {
  if (calendar == null) return true;
  if (!Array.isArray(calendar)) {
    log.warn("ota", `Invalid signupBonusCalendar for card "${cardName}". Rejecting payload.`);
    return false;
  }
  return calendar.every((entry) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return false;
    if (!(Number(entry.amount) > 0)) return false;
    if (typeof entry.currency !== "string" || !entry.currency.trim()) return false;
    if (!(Number(entry.spendRequired) >= 0)) return false;
    if (!(Number(entry.spendWindowDays) >= 0)) return false;
    if (entry.startsAt != null && !parseCatalogDate(entry.startsAt)) return false;
    if (entry.endsAt != null && !parseCatalogDate(entry.endsAt)) return false;
    if (entry.verifiedAt != null && !parseCatalogDate(entry.verifiedAt)) return false;
    return true;
  });
}

function normalizeCatalogLookupName(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\b(credit card|card)\b/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function resolveCatalogRuleKey(catalog, reference) {
  const directKey = String(reference || "").trim();
  if (!directKey) return null;
  if (Object.prototype.hasOwnProperty.call(catalog, directKey)) return directKey;

  const normalizedReference = normalizeCatalogLookupName(directKey);
  if (!normalizedReference) return null;
  const matches = Object.entries(catalog)
    .filter(([key, rules]) => {
      if (normalizeCatalogLookupName(key) === normalizedReference) return true;
      return Array.isArray(rules?.aliases) && rules.aliases.some((alias) => normalizeCatalogLookupName(alias) === normalizedReference);
    })
    .map(([key]) => key);
  return matches.length === 1 ? matches[0] : null;
}

function resolveCatalogCurrency(catalog, cardName, visited = new Set()) {
  const cardKey = resolveCatalogRuleKey(catalog, cardName);
  if (!cardKey || visited.has(cardKey)) return null;
  visited.add(cardKey);

  const rules = catalog[cardKey];
  if (!rules || typeof rules !== "object" || Array.isArray(rules)) return null;
  if (typeof rules.currency === "string" && rules.currency.trim()) return rules.currency.trim();
  if (typeof rules.variantOf !== "string" || !rules.variantOf.trim()) return null;
  return resolveCatalogCurrency(catalog, rules.variantOf, visited);
}

export function validateCatalogPayload(catalog) {
  if (!catalog || typeof catalog !== "object" || Array.isArray(catalog)) return false;
  for (const [cardName, rules] of Object.entries(catalog)) {
    if (typeof rules !== "object" || rules === null || Array.isArray(rules)) {
      log.warn("ota", `Invalid rules for card "${cardName}". Rejecting payload.`);
      return false;
    }
    if (!resolveCatalogCurrency(catalog, cardName)) {
      log.warn("ota", `Missing currency for card "${cardName}". Rejecting payload.`);
      return false;
    }
    // Multiplier bounds check (0-20 is generous for hotel points like Hilton 14x)
    for (const [key, val] of Object.entries(rules)) {
      if (["currency", "caps", "capPeriods", "notes", "annualFee", "pointValuation", "bonusRules", "choiceBonuses", "rotatingCalendar", "signupBonusCalendar", "cardStatus", "discontinuedAt", "lastReviewed"].includes(key)) continue;
      if (["rotating", "highest-spend"].includes(key)) {
        if (typeof val !== "number" || val < 0 || val > 20) {
          log.warn("ota", `Multiplier out of bounds: ${cardName}.${key} = ${val}`);
          return false;
        }
        continue;
      }
      if (key === "catch-all" || typeof val === "number") {
        if (typeof val === "number" && (val < 0 || val > 20)) {
          log.warn("ota", `Multiplier out of bounds: ${cardName}.${key} = ${val}`);
          return false;
        }
      }
    }
    if (rules.cardStatus != null && !CARD_STATUS_VALUES.has(rules.cardStatus)) {
      log.warn("ota", `Invalid cardStatus for card "${cardName}". Rejecting payload.`);
      return false;
    }
    if (rules.discontinuedAt != null && !parseCatalogDate(rules.discontinuedAt)) {
      log.warn("ota", `Invalid discontinuedAt for card "${cardName}". Rejecting payload.`);
      return false;
    }
    if (rules.lastReviewed != null && !parseCatalogDate(rules.lastReviewed)) {
      log.warn("ota", `Invalid lastReviewed for card "${cardName}". Rejecting payload.`);
      return false;
    }
    if (rules.caps && (typeof rules.caps !== "object" || Array.isArray(rules.caps))) {
      log.warn("ota", `Invalid caps for card "${cardName}". Rejecting payload.`);
      return false;
    }
    if (rules.caps) {
      for (const [capKey, capValue] of Object.entries(rules.caps)) {
        const amount = typeof capValue === "object" && capValue !== null ? Number(capValue.amount) : Number(capValue);
        if (typeof capKey !== "string" || !Number.isFinite(amount) || amount < 0 || amount > 250000) {
          log.warn("ota", `Invalid cap for card "${cardName}" at ${capKey}.`);
          return false;
        }
      }
    }
    if (rules.bonusRules && !Array.isArray(rules.bonusRules)) {
      log.warn("ota", `Invalid bonusRules for card "${cardName}". Rejecting payload.`);
      return false;
    }
    if (Array.isArray(rules.bonusRules)) {
      for (const rule of rules.bonusRules) {
        if (!rule || typeof rule !== "object" || typeof rule.multiplier !== "number" || rule.multiplier < 0 || rule.multiplier > 20) {
          log.warn("ota", `Invalid bonus rule for card "${cardName}". Rejecting payload.`);
          return false;
        }
        for (const key of ["categories", "merchantBrands", "merchantTypes", "rewardCategories", "mccs", "portalPrograms"]) {
          if (rule[key] != null && !Array.isArray(rule[key])) {
            log.warn("ota", `Invalid ${key} bonus rule for card "${cardName}". Rejecting payload.`);
            return false;
          }
        }
      }
    }
    if (rules.choiceBonuses && !Array.isArray(rules.choiceBonuses)) {
      log.warn("ota", `Invalid choiceBonuses for card "${cardName}". Rejecting payload.`);
      return false;
    }
    if (Array.isArray(rules.choiceBonuses)) {
      for (const rule of rules.choiceBonuses) {
        if (!rule || typeof rule !== "object" || typeof rule.multiplier !== "number" || rule.multiplier < 0 || rule.multiplier > 20) {
          log.warn("ota", `Invalid choice bonus for card "${cardName}". Rejecting payload.`);
          return false;
        }
        if (rule.categories != null && !Array.isArray(rule.categories)) {
          log.warn("ota", `Invalid choice bonus categories for card "${cardName}". Rejecting payload.`);
          return false;
        }
      }
    }
    if (!validateRotatingCalendarPayload(rules.rotatingCalendar, cardName)) return false;
    if (!validateSignupBonusCalendarPayload(rules.signupBonusCalendar, cardName)) {
      log.warn("ota", `Invalid signup bonus calendar for card "${cardName}". Rejecting payload.`);
      return false;
    }
  }
  return true;
}