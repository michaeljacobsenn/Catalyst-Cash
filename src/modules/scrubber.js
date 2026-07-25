import { resolveCatalogCardKey } from "./rewardsCatalog.js";

// Card *product* identity (a public catalog name like "Chase Sapphire Preferred"
// and its issuer) carries no information about who the user is, and the AI cannot
// reason about fees, earn rates, or downgrade paths without it. So catalog-matched
// products pass through verbatim while user-authored labels — nicknames, custom
// card names, goal and account names — keep getting placeholders. Direct
// identifiers (last4, account numbers, email, SSN) are stripped upstream by
// safeContextLabel / redactSensitiveFreeText and never reach this layer.
export function buildScrubber(cards = [], renewals = [], config = {}, form = {}) {
  const map = new Map();
  const passThrough = new Set();
  let cIdx = 1,
    rIdx = 1,
    dIdx = 1,
    bIdx = 1,
    iIdx = 1,
    sgIdx = 1,
    aIdx = 1,
    nIdx = 1,
    catIdx = 1;

  // Helper to safely add mappings (longer names first when sorting later)
  const addMap = (realName, prefix, getIdx) => {
    if (!realName || typeof realName !== "string") return;
    const name = realName.trim();
    if (name.length < 3) return; // Don't scrub very short acronyms to avoid false positives
    if (!map.has(name)) {
      map.set(name, `${prefix} ${getIdx()}`);
    }
  };

  // Helper for public product identity we deliberately leave intact.
  const addPassThrough = value => {
    if (!value || typeof value !== "string") return;
    const name = value.trim();
    if (name.length < 3) return;
    passThrough.add(name);
  };

  // Credit Cards. A card whose name resolves to a public rewards-catalog product
  // keeps its name and issuer; anything unmatched is treated as user-authored.
  cards.forEach(c => {
    const catalogKey = c?.name
      ? resolveCatalogCardKey(c.name, { institution: c.institution, issuer: c.issuer })
      : null;
    if (catalogKey) {
      addPassThrough(c.name);
      addPassThrough(c.institution);
    } else {
      addMap(c.name, "Credit Card", () => cIdx++);
      addMap(c.institution, "Bank", () => bIdx++);
    }
    // Nicknames are always user-authored ("Mom's card"), and getCardLabel embeds
    // them in prompt text as "Nickname (Card Name)", so they must be scrubbed.
    addMap(c.nickname, "Card Nickname", () => nIdx++);
  });

  // Subscriptions & Renewals
  renewals.forEach(r => {
    addMap(r.name, "Subscription", () => rIdx++);
    if (r.chargedTo && r.chargedTo !== "checking") {
      addMap(r.chargedTo, "Account", () => bIdx++);
    }
  });

  // Non-card debts
  (config.nonCardDebts || []).forEach(d => {
    addMap(d.name, "Loan", () => dIdx++);
    addMap(d.originalCreditor, "Creditor", () => dIdx++);
    addMap(d.collectionAgency, "Collector", () => dIdx++);
  });

  // Income Sources
  (config.incomeSources || []).forEach(inc => {
    addMap(inc.name, "Income Source", () => iIdx++);
  });

  // Budget Categories
  (config.budgetCategories || []).forEach(cat => {
    addMap(cat.name, "Category", () => catIdx++);
  });

  // Planning labels that can appear in audit snapshots
  (config.savingsGoals || []).forEach(goal => {
    addMap(goal.name, "Savings Goal", () => sgIdx++);
  });

  (config.otherAssets || []).forEach(asset => {
    addMap(asset.name, "Other Asset", () => aIdx++);
  });

  (config.plaidInvestments || []).forEach(account => {
    addMap(account.name, "Investment Account", () => aIdx++);
    addMap(account.institution, "Institution", () => bIdx++);
  });

  // Form Debts (ones not in config)
  (form.debts || []).forEach(d => {
    addMap(d.name, "Debt", () => dIdx++);
  });

  (form.cashAccounts || []).forEach(account => {
    addMap(account.name, "Cash Account", () => bIdx++);
    addMap(account.bank, "Bank", () => bIdx++);
  });

  // A pass-through product name wins over any placeholder mapping for the same
  // string, so the two lists stay disjoint. This also means an issuer already
  // disclosed by a catalog product name ("Chase" inside "Chase Sapphire
  // Preferred") is not separately scrubbed elsewhere — hiding the standalone
  // token would buy nothing once the product name is visible.
  for (const name of passThrough) map.delete(name);

  // Sort by length descending to replace the longest matched strings first
  // (e.g. "Chase Sapphire Reserve" before "Chase")
  const scrubList = Array.from(map.entries()).sort((a, b) => b[0].length - a[0].length);
  const passThroughList = Array.from(passThrough).sort((a, b) => b.length - a.length);

  // Unscrub map needs to replace the exact generic token with the real name
  const unscrubList = scrubList.map(([real, fake]) => [fake, real]).sort((a, b) => b[0].length - a[0].length);

  // Escape regex characters
  const escapeRegex = str => str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

  // Build RegExp objects once per scrubber instance for performance
  const scrubRegexes = scrubList.map(([real, fake]) => ({
    // Use word boundaries \b to prevent replacing substrings (e.g. "art" inside "cart")
    regex: new RegExp(`\\b${escapeRegex(real)}\\b`, "gi"), // Case insensitive for scrubbing
    fake,
  }));

  const unscrubRegexes = unscrubList.map(([fake, real]) => ({
    regex: new RegExp(escapeRegex(fake), "g"), // Case sensitive for unscrubbing our own injected tokens
    real,
  }));

  // Pass-through names are masked with a sentinel before any placeholder runs, so
  // a shorter mapping can never corrupt them from the inside. Without this, an
  // unmatched card that maps its issuer ("Chase" -> "Bank 1") would rewrite a
  // matched product name into "Bank 1 Sapphire Preferred". U+0001 cannot appear in
  // a \b-anchored name regex, so sentinels are inert during the placeholder pass.
  const passThroughRegexes = passThroughList.map((real, index) => ({
    regex: new RegExp(`\\b${escapeRegex(real)}\\b`, "gi"),
    sentinel: `\u0001${index}\u0001`,
    real,
  }));

  return {
    scrub: text => {
      if (!text) return text;
      let result = text;
      for (const { regex, sentinel } of passThroughRegexes) {
        result = result.replace(regex, sentinel);
      }
      for (const { regex, fake } of scrubRegexes) {
        result = result.replace(regex, fake);
      }
      for (const { sentinel, real } of passThroughRegexes) {
        result = result.split(sentinel).join(real);
      }
      return result;
    },
    unscrub: text => {
      if (!text) return text;
      let result = text;
      for (const { regex, real } of unscrubRegexes) {
        result = result.replace(regex, real);
      }
      return result;
    },
    hasMappings: scrubList.length > 0,
  };
}
