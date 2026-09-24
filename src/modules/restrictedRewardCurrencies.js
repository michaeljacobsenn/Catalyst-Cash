// Rewards an issuer lets you spend with one merchant only. They are not cash: a Bean Buck is worth
// $1 toward a future L.L.Bean purchase and nothing anywhere else. So they are never ranked as
// cash-equivalent value or counted as spending power. Their earn rate is shown at face value, with
// the restriction beside it, and no conversion rate to cash is invented: a person may value them
// explicitly in a manual preview, and until then their cash-equivalent value is zero.
import { RESTRICTED_REWARD_CURRENCIES } from "../../shared/restrictedRewardPrograms.js";

export { RESTRICTED_REWARD_CURRENCIES };

// Interim, reviewed: these two catalog rows still carry `currency: "CASH"`, which their current
// evidence receipt binds byte-for-byte. Rewriting the rows would invalidate that receipt for every
// card, so the program applies where rules are resolved until the catalog/receipt cascade re-issues
// the rows with the program token. Keyed by exact catalog key: no issuer-wide or fuzzy matching.
export const RESTRICTED_REWARD_CARD_PROGRAMS = Object.freeze({
  "L.L.Bean Mastercard": "LLBEAN_BEAN_BUCKS",
  "T-Mobile Visa": "TMOBILE_REWARDS",
});

export function isRestrictedRewardCurrency(currency) {
  return typeof currency === "string" && Object.hasOwn(RESTRICTED_REWARD_CURRENCIES, currency);
}

export function restrictedRewardProgram(currency) {
  return isRestrictedRewardCurrency(currency) ? RESTRICTED_REWARD_CURRENCIES[currency] : null;
}

/** The program a catalog card's rewards are restricted to, if any: by its own token, else the interim mapping. */
export function restrictedRewardCurrencyForCard(catalogKey, currency) {
  if (isRestrictedRewardCurrency(currency)) return currency;
  return typeof catalogKey === "string" && Object.hasOwn(RESTRICTED_REWARD_CARD_PROGRAMS, catalogKey)
    ? RESTRICTED_REWARD_CARD_PROGRAMS[catalogKey] : null;
}

/**
 * The rules with the card's restricted program, if any: its own, else the nearest variant parent's, as a
 * variant inherits its parent's rates. `parentKeyOf(key)` names a row's parent; a cycle stops the walk.
 */
export function withRestrictedRewardCurrency(catalogKey, rules, parentKeyOf) {
  if (!rules) return rules;
  const seen = new Set();
  for (let key = catalogKey; key && !seen.has(key); key = parentKeyOf(key)) {
    seen.add(key);
    const restricted = restrictedRewardCurrencyForCard(key, rules.currency);
    if (restricted) return { ...rules, currency: restricted };
  }
  return rules;
}

const rateNumber = (value) => {
  const number = Number(value);
  const normalized = Number.isFinite(number) ? Number.parseFloat(number.toFixed(2)) : 0;
  return Number.isInteger(normalized) ? String(normalized) : normalized.toString();
};

/** "5% in Bean Bucks (L.L.Bean only)"; the short form "5% Bean Bucks". Null for any other currency. */
export function formatRestrictedRewardRate(multiplier, currency, { short = false } = {}) {
  const program = restrictedRewardProgram(currency);
  if (!program) return null;
  return short ? `${rateNumber(multiplier)}% ${program.label}` : `${rateNumber(multiplier)}% in ${program.label} (${program.redeemableAt} only)`;
}
