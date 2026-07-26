import { resolveCatalogCardKey } from "./rewardsCatalog.js";

// A public card-product name is not a direct identifier, and the AI needs the
// canonical product to reason about fees and rewards. Consent already explains
// that card metadata can be sent. A catalog match therefore becomes the catalog's
// canonical name before the prompt leaves the device; the original label never
// passes through merely because it contains a product name. User-authored labels,
// nicknames, institutions, goals, and account names keep getting placeholders.
export function buildScrubber(cards = [], renewals = [], config = {}, form = {}) {
  const map = new Map();
  const protectedNames = new Map();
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

  // Public product identity is replaced with its canonical catalog name and
  // protected from later placeholder passes. The source can contain an alias or
  // user-authored prefix; only the canonical value reaches the model.
  const addProtectedName = (sourceValue, publicName) => {
    if (!sourceValue || typeof sourceValue !== "string") return;
    if (!publicName || typeof publicName !== "string") return;
    const source = sourceValue.trim();
    const canonical = publicName.trim();
    if (source.length < 3 || canonical.length < 3) return;
    protectedNames.set(source, canonical);
    // Upstream prompt builders may already emit the resolved catalog key. Protect
    // that form too so a separately scrubbed issuer label cannot corrupt it on a
    // second pass.
    protectedNames.set(canonical, canonical);
  };

  // Credit cards. A catalog match sends the canonical product name, never the
  // original label. Institutions remain scrubbed: the canonical product supplies
  // the analytical identity without disclosing a separately authored bank label.
  cards.forEach(c => {
    const catalogKey = c?.name
      ? resolveCatalogCardKey(c.name, { institution: c.institution, issuer: c.issuer })
      : null;
    if (catalogKey) {
      addProtectedName(c.name, catalogKey);
    } else {
      addMap(c.name, "Credit Card", () => cIdx++);
    }
    addMap(c.institution, "Bank", () => bIdx++);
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

  // A protected product source wins over a placeholder mapping for that exact
  // string. The canonical replacement itself is inserted only after all private
  // mappings run, so an issuer token inside it cannot be rewritten.
  for (const source of protectedNames.keys()) map.delete(source);

  // Sort by length descending to replace the longest matched strings first
  // (e.g. "Chase Sapphire Reserve" before "Chase")
  const scrubList = Array.from(map.entries()).sort((a, b) => b[0].length - a[0].length);
  const protectedList = Array.from(protectedNames.entries()).sort((a, b) => b[0].length - a[0].length);

  // Unscrub map needs to replace the exact generic token with the real name
  const unscrubList = scrubList.map(([real, fake]) => [fake, real]).sort((a, b) => b[0].length - a[0].length);

  // Escape regex characters
  const escapeRegex = str => str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // Preserve the delimiter as capture 1 instead of relying on \b. A word boundary
  // fails for names ending in punctuation or emoji and only understands ASCII-ish
  // word characters; this form handles those labels without matching substrings.
  const boundedRegex = (value, flags = "gi") =>
    new RegExp(`(^|[^\\p{L}\\p{N}_])${escapeRegex(value)}(?=$|[^\\p{L}\\p{N}_])`, `${flags}u`);

  // Build RegExp objects once per scrubber instance for performance.
  const scrubRegexes = scrubList.map(([real, fake]) => ({
    regex: boundedRegex(real),
    fake,
  }));

  const unscrubRegexes = unscrubList.map(([fake, real]) => ({
    // Bound the positional token so "Credit Card 1" cannot rewrite the prefix of
    // an unrelated "Credit Card 10" response.
    regex: boundedRegex(fake, "g"),
    real,
  }));

  // Protected sources are masked before placeholders run. Restoring the canonical
  // value afterward both strips private prefixes and prevents an issuer mapping
  // from corrupting a public product name from the inside.
  const protectedRegexes = protectedList.map(([source, publicName], index) => ({
    regex: boundedRegex(source),
    sentinel: `\u0001${index}\u0001`,
    publicName,
  }));

  return {
    scrub: text => {
      if (!text) return text;
      let result = text;
      for (const { regex, sentinel } of protectedRegexes) {
        result = result.replace(regex, (_match, prefix) => `${prefix}${sentinel}`);
      }
      for (const { regex, fake } of scrubRegexes) {
        result = result.replace(regex, (_match, prefix) => `${prefix}${fake}`);
      }
      for (const { sentinel, publicName } of protectedRegexes) {
        result = result.split(sentinel).join(publicName);
      }
      return result;
    },
    unscrub: text => {
      if (!text) return text;
      let result = text;
      for (const { regex, real } of unscrubRegexes) {
        result = result.replace(regex, (_match, prefix) => `${prefix}${real}`);
      }
      return result;
    },
    hasMappings: scrubList.length > 0 || protectedRegexes.length > 0,
  };
}
