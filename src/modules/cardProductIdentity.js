const BANK_OF_AMERICA = "Bank of America";

export const BANK_OF_AMERICA_CARD_PRODUCTS = Object.freeze({
  customizedCashRewards: "Bank of America Customized Cash Rewards credit card",
  unlimitedCashRewards: "Bank of America Unlimited Cash Rewards credit card",
});

const KNOWN_CARD_PRODUCT_ALIASES = new Map([
  ["bank of america customized cash rewards", BANK_OF_AMERICA_CARD_PRODUCTS.customizedCashRewards],
  ["bank of america customized cash rewards credit card", BANK_OF_AMERICA_CARD_PRODUCTS.customizedCashRewards],
  ["bank of america customized cash rewards visa signature", BANK_OF_AMERICA_CARD_PRODUCTS.customizedCashRewards],
  ["customized cash rewards visa signature", BANK_OF_AMERICA_CARD_PRODUCTS.customizedCashRewards],
  ["merrill cash rewards", BANK_OF_AMERICA_CARD_PRODUCTS.customizedCashRewards],
  ["merrill customized cash rewards", BANK_OF_AMERICA_CARD_PRODUCTS.customizedCashRewards],
  ["merrill customized cash rewards visa signature", BANK_OF_AMERICA_CARD_PRODUCTS.customizedCashRewards],
  ["merrill lynch customized cash rewards", BANK_OF_AMERICA_CARD_PRODUCTS.customizedCashRewards],
  ["merrill lynch customized cash rewards visa signature", BANK_OF_AMERICA_CARD_PRODUCTS.customizedCashRewards],
  ["bank of america unlimited cash rewards", BANK_OF_AMERICA_CARD_PRODUCTS.unlimitedCashRewards],
  ["bank of america unlimited cash rewards credit card", BANK_OF_AMERICA_CARD_PRODUCTS.unlimitedCashRewards],
  ["bank of america unlimited cash rewards visa signature", BANK_OF_AMERICA_CARD_PRODUCTS.unlimitedCashRewards],
  ["unlimited cash rewards visa signature", BANK_OF_AMERICA_CARD_PRODUCTS.unlimitedCashRewards],
  ["merrill unlimited cash rewards", BANK_OF_AMERICA_CARD_PRODUCTS.unlimitedCashRewards],
  ["merrill unlimited cash rewards visa signature", BANK_OF_AMERICA_CARD_PRODUCTS.unlimitedCashRewards],
  ["merrill lynch unlimited cash rewards", BANK_OF_AMERICA_CARD_PRODUCTS.unlimitedCashRewards],
  ["merrill lynch unlimited cash rewards visa signature", BANK_OF_AMERICA_CARD_PRODUCTS.unlimitedCashRewards],
]);

const RESOLVED_REVIEW_REASONS = new Set(["issuer-catalog-miss", "generic-plaid-name"]);
const REVIEW_NOTE = "Review card name and rewards before relying on Best Card rankings.";

function normalizeIdentityText(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function isMerrillInstitutionName(value) {
  return /\bmerrill\b/i.test(String(value || ""));
}

export function resolveKnownCardProductIdentity(value = {}) {
  const source = typeof value === "string" ? { name: value } : value || {};
  const canonicalName = KNOWN_CARD_PRODUCT_ALIASES.get(normalizeIdentityText(source.name));
  if (!canonicalName) return null;
  return {
    institution: BANK_OF_AMERICA,
    name: canonicalName,
    catalogKey: canonicalName,
  };
}

function clearResolvedReviewState(card) {
  const next = { ...card };
  const remainingReasons = String(next._plaidReviewReason || "")
    .split(",")
    .map((reason) => reason.trim())
    .filter((reason) => reason && !RESOLVED_REVIEW_REASONS.has(reason));

  if (remainingReasons.length > 0) {
    next._plaidReviewRequired = true;
    next._plaidReviewReason = remainingReasons.join(",");
  } else {
    delete next._plaidReviewRequired;
    delete next._plaidReviewReason;
  }

  if (typeof next.notes === "string" && next.notes.includes(REVIEW_NOTE)) {
    const cleaned = next.notes
      .replace(/\s+Review card name and rewards before relying on Best Card rankings\.\s*$/i, "")
      .trim();
    if (cleaned) next.notes = cleaned;
    else delete next.notes;
  }

  return next;
}

export function repairKnownPlaidCardProductIdentity(card) {
  if (!card || typeof card !== "object" || card._nameUserSet || !card._plaidAccountId || !isMerrillInstitutionName(card.institution)) {
    return card;
  }

  const identity = resolveKnownCardProductIdentity(card);
  if (!identity) return card;

  return clearResolvedReviewState({
    ...card,
    institution: identity.institution,
    name: identity.name,
  });
}

export function applyKnownPlaidCardProductIdentity(card) {
  const repaired = repairKnownPlaidCardProductIdentity(card);
  if (!repaired || repaired === card) return false;

  for (const key of Object.keys(card)) {
    if (!(key in repaired)) delete card[key];
  }
  Object.assign(card, repaired);
  return true;
}

export function repairKnownPlaidCardProductIdentities(cards = []) {
  let changed = false;
  const repairedCards = (Array.isArray(cards) ? cards : []).map((card) => {
    const repaired = repairKnownPlaidCardProductIdentity(card);
    if (repaired !== card) changed = true;
    return repaired;
  });
  return { cards: changed ? repairedCards : cards, changed };
}
