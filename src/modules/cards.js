export function ensureCardIds(cards = []) {
  let changed = false;
  const updated = cards.map((c, idx) => {
    if (c && c.id) return c;
    const id = typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : `card_${Date.now()}_${idx}`;
    changed = true;
    return { ...c, id };
  });
  return { cards: updated, changed };
}

const CARD_ISSUER_DISPLAY_ALIASES = Object.freeze({
  "alliant credit union": ["Alliant"],
  "american express": ["Amex"],
  "amex": ["American Express"],
  "bank of america": ["BofA", "BOA"],
  "bofa": ["Bank of America", "BOA"],
  "boa": ["Bank of America", "BofA"],
  "bread financial": ["Bread"],
  "citibank": ["Citi"],
  "citizens bank": ["Citizens"],
  "digital federal credit union dcu": ["DCU"],
  "pnc bank": ["PNC"],
  "state employees cu": ["SECU"],
  "td bank": ["TD"],
  "us bank": ["U.S. Bank", "U.S. Bancorp"],
});

function normalizeCardIssuerAliasKey(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function escapeCardNamePattern(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function getCardIssuerDisplayAliases(institution) {
  const issuer = String(institution || "").trim();
  if (!issuer || /^(other|unknown)$/i.test(issuer)) return [];

  const aliases = [
    issuer,
    ...(CARD_ISSUER_DISPLAY_ALIASES[normalizeCardIssuerAliasKey(issuer)] || []),
  ];
  const parentheticalAcronym = issuer.match(/\(([^)]+)\)\s*$/)?.[1]?.trim();
  if (parentheticalAcronym) aliases.push(parentheticalAcronym);

  return Array.from(new Set(aliases.filter(Boolean)))
    .sort((left, right) => right.length - left.length);
}

export function getCardProductDisplayName(name, institution) {
  const sourceName = String(name || "").trim();
  if (!sourceName) return "";
  if (/^(credit card|card)$/i.test(sourceName)) return "Card";

  let displayName = sourceName;
  let removedIssuer = false;
  for (const alias of getCardIssuerDisplayAliases(institution)) {
    const aliasPattern = escapeCardNamePattern(alias).replace(/\s+/g, "\\s+");
    const matcher = new RegExp(`(^|[^a-z0-9])${aliasPattern}[®™]?(?=$|[^a-z0-9])`, "gi");
    const nextName = displayName.replace(matcher, "$1");
    if (nextName !== displayName) removedIssuer = true;
    displayName = nextName;
  }

  displayName = displayName
    .replace(/\s+\b(?:from|by)\b\s*$/i, "")
    .replace(/^\s*(?:[/|:;,–—-]\s*)+/, "")
    .replace(/(?:\s*[/|:;,–—-])+\s*$/, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\s+credit card$/i, "")
    .replace(/\s+card$/i, "")
    .trim();

  return displayName || (removedIssuer ? "Card" : sourceName);
}

export function getCardLabel(cards, card) {
  if (!card) return "";
  const name = card.name || "";
  const nick = (card.nickname || "").trim();
  const base = nick && nick.toLowerCase() !== name.toLowerCase() ? `${nick} (${name})` : name || nick;
  const dupes = cards.filter(c => c.institution === card.institution && c.name === card.name);
  if (dupes.length <= 1) return base;
  const index = dupes.findIndex(c => c.id === card.id);
  const n = index >= 0 ? index + 1 : 1;
  return `${base} #${n}`;
}

export function resolveCardLabel(cards, cardId, fallbackName = "") {
  const card = cards.find(c => c.id === cardId);
  return card ? getCardLabel(cards, card) : fallbackName;
}

/** Compact card label for tight spaces (e.g., InputForm dropdowns) */
export function getShortCardLabel(cards, card) {
  if (!card) return "";
  let name = card.name || "";
  // Strip verbose suffixes
  name = name
    .replace(/ American Express Card$/i, "")
    .replace(/ from American Express$/i, "")
    .replace(/ Visa Signature Card$/i, "")
    .replace(/ World Elite Mastercard$/i, "")
    .replace(/ Visa Card$/i, "")
    .replace(/ Mastercard$/i, "")
    .replace(/ credit card$/i, "")
    .replace(/ Card$/i, "")
    .trim();
  // Abbreviate "Business" → "Biz" for business cards
  if (name.length > 28) name = name.replace(/\bBusiness\b/g, "Biz");
  const nick = (card.nickname || "").trim();
  const base = nick && nick.toLowerCase() !== name.toLowerCase() ? `${nick} (${name})` : name || nick;
  const dupes = cards.filter(c => c.institution === card.institution && c.name === card.name);
  if (dupes.length <= 1) return base;
  const index = dupes.findIndex(c => c.id === card.id);
  return `${base} #${index >= 0 ? index + 1 : 1}`;
}

export function getCardInstitutionLabel(card) {
  return String(card?.institution || card?.issuer || card?.bank || "").trim() || "Other";
}

export function sortCardsForSelection(cards = [], labelFn = getShortCardLabel) {
  const sourceCards = Array.isArray(cards) ? cards : [];
  return [...sourceCards].sort((left, right) => {
    const institutionCompare = getCardInstitutionLabel(left).localeCompare(getCardInstitutionLabel(right), undefined, { sensitivity: "base" });
    if (institutionCompare !== 0) return institutionCompare;
    const leftLabel = labelFn(sourceCards, left) || left?.nickname || left?.name || "";
    const rightLabel = labelFn(sourceCards, right) || right?.nickname || right?.name || "";
    const cardCompare = String(leftLabel).localeCompare(String(rightLabel), undefined, { sensitivity: "base" });
    if (cardCompare !== 0) return cardCompare;
    return String(left?.id || "").localeCompare(String(right?.id || ""), undefined, { sensitivity: "base" });
  });
}

export function buildCardSelectionGroups(cards = [], labelFn = getShortCardLabel) {
  const sourceCards = Array.isArray(cards) ? cards : [];
  const groups = [];
  for (const card of sortCardsForSelection(sourceCards, labelFn)) {
    const institution = getCardInstitutionLabel(card);
    let group = groups.find((entry) => entry.label === institution);
    if (!group) {
      group = { label: institution, cards: [] };
      groups.push(group);
    }
    group.cards.push(card);
  }
  return groups;
}
