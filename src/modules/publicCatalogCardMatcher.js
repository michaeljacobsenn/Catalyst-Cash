/**
 * Shared client-side matcher contract for public offers, welcome bonuses, and
 * card incentives. Legacy `names` use conservative token-phrase matching;
 * `exactNames` require normalized whole-name equality. `excludedNames` and
 * `excludedTokens` always veto a match. An `audience` constraint accepts
 * only `personal` or `business` and fails closed when card audience is
 * missing or contradictory.
 */

const ISSUER_ALIASES = {
  "american express": ["amex", "american express"],
  chase: ["chase", "jpmorgan chase", "jp morgan chase", "j.p. morgan"],
  "capital one": ["capital one", "capitalone"],
  citi: ["citi", "citibank", "citi bank"],
  "bank of america": ["bank of america", "bofa", "boa"],
  "us bank": ["us bank", "u s bank", "u.s. bank"],
  "wells fargo": ["wells fargo"],
  discover: ["discover"],
  merrill: ["merrill", "merrill edge", "merrill lynch"],
};

const ALLOWED_AUDIENCES = new Set(["personal", "business"]);
const BUSINESS_AUDIENCE_TOKENS = new Set(["business", "commercial", "corporate"]);
const PERSONAL_AUDIENCE_TOKENS = new Set(["consumer", "personal"]);

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function normalizePublicCatalogMatcherText(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9+]+/g, " ")
    .trim();
}

function tokenize(value) {
  return normalizePublicCatalogMatcherText(value).split(/\s+/).filter(Boolean);
}

function containsNormalizedPhrase(text, phrase) {
  const textTokens = tokenize(text);
  const phraseTokens = tokenize(phrase);
  if (!textTokens.length || !phraseTokens.length || phraseTokens.length > textTokens.length) return false;
  for (let index = 0; index <= textTokens.length - phraseTokens.length; index += 1) {
    if (phraseTokens.every((token, offset) => textTokens[index + offset] === token)) return true;
  }
  return false;
}

function isSafeMatcherText(value, maxLength) {
  return (
    typeof value === "string" &&
    value === value.trim() &&
    value.length > 0 &&
    value.length <= maxLength &&
    !Array.from(value).some((char) => {
      const code = char.charCodeAt(0);
      return code <= 31 || code === 127;
    })
  );
}

function validateTextList(value, { maxEntries, maxLength, singleToken = false }) {
  if (value == null) return true;
  if (!Array.isArray(value) || value.length === 0 || value.length > maxEntries) return false;
  return value.every((entry) => {
    if (!isSafeMatcherText(entry, maxLength)) return false;
    return !singleToken || tokenize(entry).length === 1;
  });
}

function normalizeIssuer(value) {
  const normalized = normalizePublicCatalogMatcherText(value);
  if (!normalized) return "";
  for (const [issuer, aliases] of Object.entries(ISSUER_ALIASES)) {
    if (aliases.some((alias) => normalized === normalizePublicCatalogMatcherText(alias) || containsNormalizedPhrase(normalized, alias))) {
      return issuer;
    }
  }
  return normalized;
}

function normalizeAudience(value) {
  const normalized = normalizePublicCatalogMatcherText(value);
  if (normalized === "personal" || normalized === "consumer" || normalized === "individual") return "personal";
  if (normalized === "business" || normalized === "commercial" || normalized === "corporate" || normalized === "small business") return "business";
  return null;
}

function getCardNameCandidates(card) {
  return [card?.name, card?.nickname]
    .map((value) => String(value || "").trim())
    .filter(Boolean);
}

function isGenericCardName(value) {
  const text = normalizePublicCatalogMatcherText(value);
  return !text || /^card(?:\s+[x0-9*]+)?$/.test(text) || /^credit card(?:\s+[x0-9*]+)?$/.test(text);
}

function getProductNameCandidates(card) {
  if (isGenericCardName(card?.name)) return [];
  return getCardNameCandidates(card).filter((candidate) => !isGenericCardName(candidate));
}

function inferAudienceFromProductNames(card) {
  const tokens = new Set(getProductNameCandidates(card).flatMap(tokenize));
  const hasBusinessMarker = [...BUSINESS_AUDIENCE_TOKENS].some((token) => tokens.has(token));
  const hasPersonalMarker = [...PERSONAL_AUDIENCE_TOKENS].some((token) => tokens.has(token));
  if (hasBusinessMarker === hasPersonalMarker) return null;
  return hasBusinessMarker ? "business" : "personal";
}

export function resolvePublicCatalogCardAudience(card) {
  if (!isPlainObject(card)) return null;
  const explicitAudiences = [card.audience, card.type, card.cardType]
    .map(normalizeAudience)
    .filter(Boolean);
  const uniqueExplicitAudiences = new Set(explicitAudiences);
  if (uniqueExplicitAudiences.size > 1) return null;

  const explicitAudience = explicitAudiences[0] || null;
  const inferredAudience = inferAudienceFromProductNames(card);
  if (explicitAudience && inferredAudience && explicitAudience !== inferredAudience) return null;
  return explicitAudience || inferredAudience;
}

export function validatePublicCatalogCardMatcher(matcher, options = {}) {
  const {
    maxIssuerLength = 100,
    maxNameLength = 180,
    maxNames = 16,
  } = options;

  if (!isPlainObject(matcher)) return false;
  if (matcher.issuer != null && !isSafeMatcherText(matcher.issuer, maxIssuerLength)) return false;
  if (matcher.requiresProductMatch != null && typeof matcher.requiresProductMatch !== "boolean") return false;
  if (matcher.audience != null && !ALLOWED_AUDIENCES.has(matcher.audience)) return false;
  if (!validateTextList(matcher.names, { maxEntries: maxNames, maxLength: maxNameLength })) return false;
  if (!validateTextList(matcher.exactNames, { maxEntries: maxNames, maxLength: maxNameLength })) return false;
  if (!validateTextList(matcher.excludedNames, { maxEntries: maxNames, maxLength: maxNameLength })) return false;
  if (!validateTextList(matcher.excludedTokens, { maxEntries: maxNames, maxLength: 40, singleToken: true })) return false;

  const hasProductNames = Boolean(matcher.names?.length || matcher.exactNames?.length);
  if (!matcher.issuer && !hasProductNames) return false;
  if (matcher.requiresProductMatch === true && !hasProductNames) return false;
  return true;
}

export function validatePublicCatalogCardMatchers(value, options = {}) {
  const {
    required = false,
    maxMatchers = 12,
  } = options;
  if (value == null) return !required;
  if (!Array.isArray(value) || value.length === 0 || value.length > maxMatchers) return false;
  return value.every((matcher) => validatePublicCatalogCardMatcher(matcher, options));
}

function cardIssuerMatches(card, issuer) {
  const expectedIssuer = normalizeIssuer(issuer);
  if (!expectedIssuer) return true;
  const candidates = [card?.issuer, card?.institution, card?.name, card?.nickname]
    .map(normalizeIssuer)
    .filter(Boolean);
  return candidates.some((candidate) => (
    candidate === expectedIssuer ||
    containsNormalizedPhrase(candidate, expectedIssuer) ||
    containsNormalizedPhrase(expectedIssuer, candidate)
  ));
}

function hasExcludedProductName(card, excludedNames) {
  if (!excludedNames?.length) return false;
  const candidateKeys = getProductNameCandidates(card).map(normalizePublicCatalogMatcherText);
  const excludedKeys = excludedNames.map(normalizePublicCatalogMatcherText);
  return candidateKeys.some((candidate) => excludedKeys.includes(candidate));
}

function hasExcludedProductToken(card, excludedTokens) {
  if (!excludedTokens?.length) return false;
  const candidateTokens = new Set(getProductNameCandidates(card).flatMap(tokenize));
  return excludedTokens.some((token) => candidateTokens.has(normalizePublicCatalogMatcherText(token)));
}

function cardProductMatches(card, matcher) {
  const candidates = getProductNameCandidates(card);
  if (!candidates.length) return false;

  const exactNames = Array.isArray(matcher.exactNames) ? matcher.exactNames : [];
  if (exactNames.length) {
    const exactKeys = new Set(exactNames.map(normalizePublicCatalogMatcherText));
    if (candidates.some((candidate) => exactKeys.has(normalizePublicCatalogMatcherText(candidate)))) return true;
  }

  const legacyNames = Array.isArray(matcher.names) ? matcher.names : [];
  return legacyNames.some((name) => candidates.some((candidate) => containsNormalizedPhrase(candidate, name)));
}

export function publicCatalogCardMatcherMatches(card, matcher) {
  if (!isPlainObject(card) || !validatePublicCatalogCardMatcher(matcher)) return false;
  if (!cardIssuerMatches(card, matcher.issuer)) return false;
  if (hasExcludedProductName(card, matcher.excludedNames)) return false;
  if (hasExcludedProductToken(card, matcher.excludedTokens)) return false;

  if (matcher.audience != null && resolvePublicCatalogCardAudience(card) !== matcher.audience) return false;

  const hasProductNames = Boolean(matcher.names?.length || matcher.exactNames?.length);
  if (matcher.requiresProductMatch === false || !hasProductNames) return true;
  return cardProductMatches(card, matcher);
}
