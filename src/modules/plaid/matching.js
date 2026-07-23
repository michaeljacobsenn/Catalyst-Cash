// Plaid portfolio matching, link repair, and balance application.

import {
  applyKnownPlaidCardProductIdentity,
  repairKnownPlaidCardProductIdentity,
  resolveKnownCardProductIdentity,
} from "../cardProductIdentity.js";
import { getIssuerCards } from "../issuerCards.js";
import { getCardCatalogDefaults, resolveCatalogCardKey } from "../rewardsCatalog.js";
import { log } from "../logger.js";
import {
  findLikelyBankDuplicates,
  findLikelyCardDuplicates,
} from "../plaidDuplicateResolution.js";
import {
  dedupeConnectionAccounts,
  filterIgnoredPlaidConnectionAccounts,
  getConnections,
  saveConnections,
} from "./connectionState.js";
import { normalizePlaidBalanceSnapshot } from "./balanceSnapshot.js";

const INVESTMENT_ACCOUNT_SUBTYPES = new Set([
  "401a",
  "401k",
  "403b",
  "457b",
  "529",
  "brokerage",
  "cash isa",
  "crypto exchange",
  "education savings account",
  "fixed annuity",
  "gic",
  "health reimbursement arrangement",
  "hsa",
  "ira",
  "isa",
  "lif",
  "life insurance",
  "lira",
  "lrif",
  "lrsp",
  "non custodial wallet",
  "non taxable brokerage account",
  "pension",
  "profit sharing plan",
  "rdsp",
  "resp",
  "retirement",
  "rif",
  "rlif",
  "roth",
  "roth 401k",
  "rrif",
  "rrsp",
  "sep ira",
  "simple ira",
  "sipp",
  "stock plan",
  "tfsa",
  "trust",
  "ugma",
  "utma",
  "variable annuity",
]);

function normalizePlaidAccountType(value) {
  return String(value || "").trim().toLowerCase();
}

function isMerrillInstitution(value) {
  return /\bmerrill\b/i.test(String(value || ""));
}

function isMerrillInvestmentLikeAccount(account = {}, institutionName = "") {
  if (!isMerrillInstitution(institutionName)) return false;
  const name = normText([account.officialName, account.name].filter(Boolean).join(" "));
  const subtype = normalizePlaidAccountType(account.subtype);
  if (!name && !subtype) return false;

  if (
    name.includes("cash management account") ||
    /\bcma\b/.test(name) ||
    name.includes("brokerage") ||
    name.includes("merrill edge") ||
    name.includes("investment") ||
    name.includes("ira") ||
    subtype === "brokerage"
  ) {
    return true;
  }

  return false;
}

function isPlaidInvestmentAccount(account = {}, institutionName = "") {
  const type = normalizePlaidAccountType(account.type);
  const subtype = normalizePlaidAccountType(account.subtype);
  if (type === "investment") return true;
  if (isMerrillInvestmentLikeAccount(account, institutionName)) return true;
  return (!type || type === "other") && INVESTMENT_ACCOUNT_SUBTYPES.has(subtype);
}

function normalizePlaidAccountId(value) {
  return String(value || "").trim();
}

function normalizeDateKey(value) {
  if (!value) return null;
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
    const parsed = new Date(trimmed);
    return Number.isFinite(parsed.getTime()) ? parsed.toISOString().slice(0, 10) : null;
  }
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) ? parsed.toISOString().slice(0, 10) : null;
}

function getPlaidOwnedSinceEstimate(acct = {}, connection = {}) {
  const candidates = [
    acct.earliestActivityDate,
    acct.firstActivityDate,
    acct.firstTransactionDate,
    acct.firstTransactionAt,
    acct.openedDate,
    acct.openedAt,
    acct.createdAt,
    acct.addedAt,
    acct.lastActivityDate,
    acct.lastTransactionDate,
    connection.linkedAt,
    connection.createdAt,
    connection.lastLiabilitySync,
    connection.lastSync,
  ]
    .map(normalizeDateKey)
    .filter(Boolean)
    .sort();
  return candidates[0] || null;
}

function getOwnedSinceEstimateFields(card, acct, connection) {
  if (card?.ownedSince) return {};
  const ownedSince = getPlaidOwnedSinceEstimate(acct, connection);
  return ownedSince ? { ownedSince, ownedSinceEstimated: true } : {};
}

function getIgnoredPlaidAccountIds(connection = {}) {
  return new Set(
    Array.from(connection?._ignoredPlaidAccountIds || [])
      .map(normalizePlaidAccountId)
      .filter(Boolean)
  );
}

function filterIgnoredConnectionAccounts(connection = {}, ignoredAccounts = []) {
  const ignored = getIgnoredPlaidAccountIds(connection);
  const locallyFiltered = ignored.size === 0
    ? dedupeConnectionAccounts(connection.accounts || [])
    : dedupeConnectionAccounts(connection.accounts || []).filter(
    account => !ignored.has(normalizePlaidAccountId(account?.plaidAccountId || account?.id))
  );
  return filterIgnoredPlaidConnectionAccounts({ ...connection, accounts: locallyFiltered }, ignoredAccounts);
}

const INSTITUTION_ALIASES = {
  "american express": "American Express",
  "american express card": "American Express",
  amex: "American Express",
  "bank of america": "Bank of America",
  barclays: "Barclays",
  "barclays bank": "Barclays",
  "barclays - cards": "Barclays",
  "barclays card": "Barclays",
  "barclays cards": "Barclays",
  "barclays us": "Barclays",
  "barclays bank delaware": "Barclays",
  "capital one": "Capital One",
  "capital one 360": "Capital One",
  "capital one checking": "Capital One",
  "capital one savings": "Capital One",
  "360 checking": "Capital One",
  "360 savings": "Capital One",
  "360 performance savings": "Capital One",
  chase: "Chase",
  "jpmorgan chase": "Chase",
  "chase bank": "Chase",
  citibank: "Citi",
  citi: "Citi",
  "citi cards": "Citi",
  "citibank online": "Citi",
  "citibank na": "Citi",
  "citicards": "Citi",
  "citi retail services": "Citi",
  discover: "Discover",
  "discover bank": "Discover",
  "discover financial": "Discover",
  fnbo: "FNBO",
  "first national bank of omaha": "FNBO",
  "goldman sachs": "Goldman Sachs",
  "marcus by goldman sachs": "Goldman Sachs",
  "goldman sachs bank usa": "Goldman Sachs",
  hsbc: "HSBC",
  "hsbc bank": "HSBC",
  "navy federal": "Navy Federal",
  "navy federal credit union": "Navy Federal",
  penfed: "PenFed",
  "pentagon federal credit union": "PenFed",
  "penfed credit union": "PenFed",
  synchrony: "Synchrony",
  "synchrony bank": "Synchrony",
  "synchrony financial": "Synchrony",
  "td bank": "TD Bank",
  "td bank na": "TD Bank",
  "us bank": "US Bank",
  "u.s. bank": "US Bank",
  "us bank na": "US Bank",
  usaa: "USAA",
  "usaa savings bank": "USAA",
  "usaa federal savings bank": "USAA",
  "wells fargo": "Wells Fargo",
  "wells fargo bank": "Wells Fargo",
  ally: "Ally",
  "ally bank": "Ally",
  "ally financial": "Ally",
};

function normalizeInstitution(plaidName) {
  if (!plaidName) return null;
  const lower = plaidName.toLowerCase().trim();

  // Exact match
  if (INSTITUTION_ALIASES[lower]) return INSTITUTION_ALIASES[lower];

  // Fuzzy fallback: strip common Plaid suffixes and try again
  const stripped = lower
    .replace(/\s*-\s*(cards?|online|banking|credit|na|bank)$/i, "")
    .replace(/\s+(credit union|bank|na|financial|card services?|savings bank|online)$/i, "")
    .trim();
  if (stripped !== lower && INSTITUTION_ALIASES[stripped]) return INSTITUTION_ALIASES[stripped];

  // Last resort: check if any alias key is a prefix of the Plaid name
  for (const [alias, canonical] of Object.entries(INSTITUTION_ALIASES)) {
    if (lower.startsWith(alias + " ") || lower.startsWith(alias + "-")) return canonical;
  }

  return plaidName;
}

function normText(v) {
  return String(v || "")
    .toLowerCase()
    .trim();
}

function normDigits(v) {
  return String(v || "").replace(/\D/g, "");
}

function extractLast4(card) {
  if (!card) return null;
  const direct = [card.last4, card.mask].map(normDigits).find(v => v.length >= 4);
  if (direct) return direct.slice(-4);

  const notesMatch = String(card.notes || "").match(/···\s?(\d{4})/);
  if (notesMatch) return notesMatch[1];
  return null;
}

function sameInstitution(a, b) {
  // Normalize both sides through the alias table so
  // "Amex" matches "American Express", "Chase Bank" matches "Chase", etc.
  const normA = normalizeInstitution(a) || a;
  const normB = normalizeInstitution(b) || b;
  return normText(normA) === normText(normB);
}

function getEffectiveCardInstitution(card) {
  return resolveKnownCardProductIdentity(card)?.institution || card?.institution;
}

function sameConnection(record, connectionId) {
  return Boolean(
    record?._plaidConnectionId &&
      connectionId &&
      String(record._plaidConnectionId).trim() === String(connectionId).trim()
  );
}

function normalizedAccountName(account) {
  return normText(account?.officialName || account?.name);
}

function normalizePlaidDepositoryAccountType(account) {
  const subtype = normText(account?.subtype);
  const name = normText(account?.officialName || account?.name);
  if (
    subtype.includes("saving") ||
    subtype.includes("money market") ||
    subtype === "cd" ||
    subtype.includes("certificate") ||
    subtype === "hsa" ||
    name.includes("saving") ||
    name.includes("vault") ||
    name.includes("money market") ||
    name.includes("certificate")
  ) {
    return "savings";
  }
  return "checking";
}

function displayAccountTypeLabel(accountType) {
  return accountType === "savings" ? "Savings" : "Checking";
}

function buildPlaidCashAccountName(account, accountType) {
  const rawName = String(account?.officialName || account?.name || "").trim();
  if (rawName) return rawName;
  const last4 = normDigits(account?.mask).slice(-4);
  return `${displayAccountTypeLabel(accountType)} account${last4 ? ` ···${last4}` : ""}`;
}

function isGenericPlaidCardName(name) {
  const lower = normText(name).replace(/[^a-z0-9]+/g, " ").trim();
  if (!lower) return true;
  if ([
    "card",
    "credit",
    "credit card",
    "visa",
    "visa card",
    "mastercard",
    "master card",
    "mastercard credit card",
    "platinum",
    "platinum card",
    "rewards",
    "rewards card",
  ].includes(lower)) return true;
  // Plaid (notably Chase) often returns placeholder names like "CARD XXXX",
  // "CARD 1234", or "VISA ····5678". After the alnum normalization above these
  // collapse to e.g. "card xxxx" / "card 1234", which the exact list misses.
  // Treat any generic descriptor followed only by a mask token as generic so the
  // import uses the cleaner issuer fallback instead of persisting the placeholder.
  return /^(?:card|credit|credit card|visa|visa card|mastercard|master card|amex|american express|discover|platinum|platinum card|rewards|rewards card)(?:\s+[x0-9]+)$/.test(lower);
}

function buildPlaidCardFallbackName(institution, account) {
  const last4 = normDigits(account?.mask).slice(-4);
  const issuer = String(institution || "Imported").trim();
  return `${issuer} credit card${last4 ? ` ···${last4}` : ""}`;
}

/**
 * Map a Plaid loan account subtype to a short debt-type label for display.
 * (decisionRules classifies by NAME, not this field — this is display-only.)
 */
function plaidLoanDebtType(account) {
  const subtype = normText(account?.subtype);
  if (subtype.includes("student")) return "student-loan";
  if (subtype.includes("mortgage") || subtype.includes("home equity") || subtype === "heloc") return "mortgage";
  if (subtype.includes("auto")) return "auto-loan";
  if (subtype.includes("personal")) return "personal-loan";
  if (subtype.includes("business") || subtype.includes("commercial")) return "business-loan";
  if (subtype.includes("line of credit") || subtype === "loc") return "line-of-credit";
  return "loan";
}

/**
 * Build an audit-legible loan name. decisionRules.classifyDebtKind matches the NAME string
 * for "student loan" / "auto" / "mortgage" / "personal loan" — so we fold the loan kind into
 * the name (not just the type field) to keep student-loan guardrails firing.
 */
function buildPlaidLoanName(institution, account) {
  const rawName = String(account?.officialName || account?.name || "").trim();
  const subtype = normText(account?.subtype);
  const kindLabel =
    subtype.includes("student") ? "Student Loan"
    : (subtype.includes("mortgage")) ? "Mortgage"
    : (subtype.includes("home equity") || subtype === "heloc") ? "Home Equity Loan"
    : subtype.includes("auto") ? "Auto Loan"
    : subtype.includes("personal") ? "Personal Loan"
    : (subtype.includes("business") || subtype.includes("commercial")) ? "Business Loan"
    : subtype.includes("line of credit") ? "Personal Line of Credit"
    : "Loan";
  // Prefer Plaid's own name when it already reads like a loan; otherwise synthesize one
  // that the audit can classify (institution + kind).
  if (rawName) {
    const lowerName = normText(rawName);
    const alreadyKindLabeled = /(loan|mortgage|heloc|line of credit)/.test(lowerName);
    if (alreadyKindLabeled) return rawName;
    return `${rawName} ${kindLabel}`.trim();
  }
  const issuer = String(institution || "Imported").trim();
  const last4 = normDigits(account?.mask).slice(-4);
  return `${issuer} ${kindLabel}${last4 ? ` ···${last4}` : ""}`.trim();
}

/** Find an already-Plaid-linked debt for this account (link repair on re-sync). */
function findDebtMatchForPlaidAccount(nonCardDebts = [], acct, connectionId) {
  const matchByPlaidId = nonCardDebts.find(d => d?._plaidAccountId === acct.plaidAccountId);
  if (matchByPlaidId) return matchByPlaidId;
  // Fall back to a same-connection record that lost its account id (rare).
  return findUnique(
    nonCardDebts.filter(d => sameConnection(d, connectionId) && !d?._plaidAccountId)
  );
}

/** Repair a linked debt's balance/link metadata in place. Returns true if anything changed. */
function repairDebtPlaidLink(debt, acct, connection, plaidBalance) {
  let changed = false;
  if (debt._plaidAccountId !== acct.plaidAccountId) { debt._plaidAccountId = acct.plaidAccountId; changed = true; }
  if (debt._plaidConnectionId !== connection.id) { debt._plaidConnectionId = connection.id; changed = true; }
  const nextBalance = plaidBalance?.current;
  if (nextBalance != null && debt._plaidBalance !== nextBalance) {
    debt._plaidBalance = nextBalance;
    debt.balance = nextBalance;
    changed = true;
  }
  return changed;
}

/**
 * Likely-duplicate manual debts for an incoming Plaid loan: same institution OR closely
 * matching name, and a balance within 2% (or $50). Surfaced as a duplicate candidate so the
 * user merges rather than double-counting. Mirrors findLikelyBankDuplicates' intent.
 */
function findLikelyDebtDuplicates(manualDebts = [], { institution, name, balance } = {}) {
  const targetName = normText(name);
  const targetBalance = Number(balance);
  const hasBalance = Number.isFinite(targetBalance) && targetBalance > 0;
  return manualDebts
    .map((debt) => {
      const debtBalance = Number(debt?.balance);
      const balanceClose =
        hasBalance && Number.isFinite(debtBalance) && debtBalance > 0
          ? Math.abs(debtBalance - targetBalance) <= Math.max(50, targetBalance * 0.02)
          : false;
      const debtName = normText(debt?.name);
      const nameOverlap =
        targetName && debtName &&
        (debtName.includes(targetName) || targetName.includes(debtName) ||
          (institution && debtName.includes(normText(institution))));
      return balanceClose && nameOverlap ? { debt } : null;
    })
    .filter(Boolean);
}

function findUnique(items) {
  return Array.isArray(items) && items.length === 1 ? items[0] : null;
}

function isCancelledCardRecord(card) {
  return Boolean(card?.isCancelled || card?.cancelledAt || String(card?.status || "").toLowerCase() === "cancelled");
}

function findCancelledCardMatchForPlaidAccount(cards = [], acct, normalizedInst, connectionId) {
  const cancelledCards = cards.filter(isCancelledCardRecord);
  const matchByPlaidId = cancelledCards.find(c => c?._plaidAccountId === acct.plaidAccountId);
  if (matchByPlaidId) return matchByPlaidId;

  const acctLast4 = normDigits(acct.mask).slice(-4) || null;
  if (!acctLast4) return null;

  const candidates = cancelledCards.filter(c => sameInstitution(getEffectiveCardInstitution(c), normalizedInst) && extractLast4(c) === acctLast4);
  return findUnique(candidates.filter(c => sameConnection(c, connectionId))) || findUnique(candidates);
}

function findCardMatchForPlaidAccount(cards = [], acct, normalizedInst, connectionId) {
  const activeCards = cards.filter(card => !isCancelledCardRecord(card));
  const matchByPlaidId = activeCards.find(c => c?._plaidAccountId === acct.plaidAccountId);
  if (matchByPlaidId) return matchByPlaidId;

  const acctLast4 = normDigits(acct.mask).slice(-4) || null;
  if (!acctLast4) return null;

  const candidates = activeCards.filter(c => sameInstitution(getEffectiveCardInstitution(c), normalizedInst) && extractLast4(c) === acctLast4);
  const sameConnectionMatch = findUnique(candidates.filter(c => sameConnection(c, connectionId)));
  if (sameConnectionMatch) return sameConnectionMatch;

  // Manual cards have no Plaid id yet. These are safe to attach by issuer + last4.
  return findUnique(candidates.filter(c => !c?._plaidAccountId));
}

function findBankMatchForPlaidAccount(bankAccounts = [], acct, normalizedInst, connectionId) {
  const matchByPlaidId = bankAccounts.find(b => b?._plaidAccountId === acct.plaidAccountId);
  if (matchByPlaidId) return matchByPlaidId;

  const acctLast4 = normDigits(acct.mask).slice(-4) || null;
  const acctType = normalizePlaidDepositoryAccountType(acct);
  const acctName = normalizedAccountName(acct);
  const candidates = bankAccounts.filter(account => {
    if (!sameInstitution(account?.bank, normalizedInst)) return false;
    const effectiveAccountType = account?._plaidAccountTypeOverride || account?.accountType;
    if (effectiveAccountType && effectiveAccountType !== acctType && !account?._plaidAccountTypeOverride) return false;
    const accountLast4 = extractLast4(account);
    if (acctLast4 && accountLast4) return accountLast4 === acctLast4;
    return acctName && normText(account?.name) === acctName;
  });

  const sameConnectionMatch = findUnique(candidates.filter(account => sameConnection(account, connectionId)));
  if (sameConnectionMatch) return sameConnectionMatch;
  return findUnique(candidates.filter(account => !account?._plaidAccountId));
}

function repairCardPlaidLink(card, acct, connection, plaidBalance) {
  if (!card) return false;
  const acctLast4 = normDigits(acct.mask).slice(-4) || null;
  const before = JSON.stringify([
    card._plaidAccountId,
    card._plaidConnectionId,
    card.mask,
    card.last4,
    card._plaidBalance,
    card._plaidAvailable,
    card._plaidLimit,
    card._plaidManualFallback,
    card.ownedSince,
    card.ownedSinceEstimated,
  ]);

  card._plaidAccountId = acct.plaidAccountId;
  card._plaidConnectionId = connection.id;
  card._plaidManualFallback = false;
  if (!card.mask && acct.mask) card.mask = acct.mask;
  if (!card.last4 && acctLast4) card.last4 = acctLast4;
  if (plaidBalance.current !== null && plaidBalance.current !== undefined) card._plaidBalance = plaidBalance.current;
  if (plaidBalance.available !== null && plaidBalance.available !== undefined) card._plaidAvailable = plaidBalance.available;
  if (plaidBalance.limit !== null && plaidBalance.limit !== undefined) card._plaidLimit = plaidBalance.limit;
  Object.assign(card, getOwnedSinceEstimateFields(card, acct, connection));
  const identityChanged = applyKnownPlaidCardProductIdentity(card);

  return identityChanged || before !== JSON.stringify([
    card._plaidAccountId,
    card._plaidConnectionId,
    card.mask,
    card.last4,
    card._plaidBalance,
    card._plaidAvailable,
    card._plaidLimit,
    card._plaidManualFallback,
    card.ownedSince,
    card.ownedSinceEstimated,
  ]);
}

function repairBankPlaidLink(account, acct, connection) {
  if (!account) return false;
  const before = JSON.stringify([
    account._plaidAccountId,
    account._plaidConnectionId,
    account._plaidBalance,
    account._plaidAvailable,
    account._plaidBalanceObservedAt,
    account._plaidManualFallback,
  ]);

  account._plaidAccountId = acct.plaidAccountId;
  account._plaidConnectionId = connection.id;
  account._plaidManualFallback = false;
  if (acct.balance?.current !== null && acct.balance?.current !== undefined) account._plaidBalance = acct.balance.current;
  if (acct.balance?.available !== null && acct.balance?.available !== undefined) account._plaidAvailable = acct.balance.available;
  if (acct.balanceObservedAt) account._plaidBalanceObservedAt = acct.balanceObservedAt;

  return before !== JSON.stringify([
    account._plaidAccountId,
    account._plaidConnectionId,
    account._plaidBalance,
    account._plaidAvailable,
    account._plaidBalanceObservedAt,
    account._plaidManualFallback,
  ]);
}

function cardDedupeKey(card) {
  const identity = resolveKnownCardProductIdentity(card);
  const effectiveInstitution = identity?.institution || card?.institution;
  const effectiveName = identity?.name || card?.name || card?.nickname;
  const inst = normText(normalizeInstitution(effectiveInstitution) || effectiveInstitution);
  const name = normText(effectiveName);
  const last4 = extractLast4(card);
  if (!inst || !name) return null;
  if (last4) return `card|${inst}|${name}|${last4}`;
  if (card?._plaidConnectionId) return `card|${inst}|${name}|conn:${String(card._plaidConnectionId)}`;
  return null;
}

function bankDedupeKey(account) {
  const bank = normText(normalizeInstitution(account?.bank) || account?.bank);
  const name = normText(account?.name);
  const type = normText(account?.accountType);
  const last4 = extractLast4(account);
  if (!bank || !name) return null;
  if (last4) return `bank|${bank}|${type}|${name}|${last4}`;
  if (account?._plaidConnectionId) return `bank|${bank}|${type}|${name}|conn:${String(account._plaidConnectionId)}`;
  return null;
}

function countFilledFields(record, fields) {
  return fields.reduce((score, field) => {
    const value = record?.[field];
    return score + (value !== null && value !== undefined && value !== "" ? 1 : 0);
  }, 0);
}

function pickBestCardRecord(group) {
  return group
    .map((card, index) => ({
      card,
      index,
      score:
        countFilledFields(card, [
          "annualFee",
          "annualFeeDue",
          "apr",
          "statementCloseDay",
          "paymentDueDay",
          "minPayment",
          "limit",
        ]) +
        (String(card?.notes || "").startsWith("Auto-imported from Plaid") ? 0 : 1) +
        (String(card?.id || "").startsWith("plaid_") ? 0 : 1),
    }))
    .sort((a, b) => b.score - a.score || a.index - b.index)[0]?.card;
}

function pickBestBankRecord(group) {
  return group
    .map((account, index) => ({
      account,
      index,
      score:
        countFilledFields(account, ["apy", "notes", "_plaidBalance", "_plaidAvailable"]) +
        (String(account?.id || "").startsWith("plaid_") ? 0 : 1),
    }))
    .sort((a, b) => b.score - a.score || a.index - b.index)[0]?.account;
}

function mergePlaidMetadata(keeper, duplicate, plaidFields) {
  const merged = { ...duplicate, ...keeper };
  for (const field of plaidFields) {
    if (duplicate?.[field] !== null && duplicate?.[field] !== undefined && duplicate?.[field] !== "") {
      merged[field] = duplicate[field];
    }
  }
  for (const [field, value] of Object.entries(duplicate || {})) {
    if (merged[field] === null || merged[field] === undefined || merged[field] === "") {
      merged[field] = value;
    }
  }
  if (keeper?._plaidManualFallback === false || duplicate?._plaidManualFallback === false) {
    merged._plaidManualFallback = false;
  }
  return merged;
}

export function dedupePlaidPortfolioRecords(cards = [], bankAccounts = []) {
  const cardGroups = new Map();
  for (const card of cards) {
    const key = cardDedupeKey(card);
    if (!key) continue;
    if (!cardGroups.has(key)) cardGroups.set(key, []);
    cardGroups.get(key).push(card);
  }

  const removedCardIds = new Set();
  const cardReplacements = new Map();
  for (const group of cardGroups.values()) {
    if (group.length < 2) continue;
    const keeper = pickBestCardRecord(group);
    if (!keeper) continue;
    let merged = { ...keeper };
    for (const duplicate of group) {
      if (duplicate === keeper) continue;
      merged = mergePlaidMetadata(merged, duplicate, [
        "_plaidAccountId",
        "_plaidConnectionId",
        "_plaidBalance",
        "_plaidAvailable",
      "_plaidLimit",
      "_plaidManualFallback",
      "_plaidReviewRequired",
      "_plaidReviewReason",
      "mask",
      "last4",
      ]);
      removedCardIds.add(duplicate.id);
    }
    cardReplacements.set(keeper.id, merged);
  }

  const bankGroups = new Map();
  for (const account of bankAccounts) {
    const key = bankDedupeKey(account);
    if (!key) continue;
    if (!bankGroups.has(key)) bankGroups.set(key, []);
    bankGroups.get(key).push(account);
  }

  const removedBankIds = new Set();
  const bankReplacements = new Map();
  for (const group of bankGroups.values()) {
    if (group.length < 2) continue;
    const keeper = pickBestBankRecord(group);
    if (!keeper) continue;
    let merged = { ...keeper };
    for (const duplicate of group) {
      if (duplicate === keeper) continue;
      merged = mergePlaidMetadata(merged, duplicate, [
        "_plaidAccountId",
        "_plaidConnectionId",
        "_plaidBalance",
        "_plaidAvailable",
        "_plaidManualFallback",
      ]);
      removedBankIds.add(duplicate.id);
    }
    bankReplacements.set(keeper.id, merged);
  }

  return {
    cards: cards
      .filter(card => !removedCardIds.has(card?.id))
      .map(card => cardReplacements.get(card?.id) || card),
    bankAccounts: bankAccounts
      .filter(account => !removedBankIds.has(account?.id))
      .map(account => bankReplacements.get(account?.id) || account),
    changed: removedCardIds.size > 0 || removedBankIds.size > 0,
    removedCardCount: removedCardIds.size,
    removedBankAccountCount: removedBankIds.size,
  };
}

/**
 * Auto-match Plaid accounts to existing cards and bank accounts.
 *
 * Matching strategy (in priority order):
 *   1. Exact mask (last 4) + institution match → high confidence
 *   2. Institution + account name substring match → medium confidence
 *   3. Unmatched accounts are flagged for manual linking
 *
 * @param {Object} connection - Plaid connection with accounts
 * @param {Array} cards - Current card-portfolio array
 * @param {Array} bankAccounts - Current bank-accounts array
 * @returns {Object} { matched, unmatched, newCards, newBankAccounts }
 */
export function fuzzyMatchCardName(plaidName, catalogNames) {
  if (!plaidName || !catalogNames || !catalogNames.length) return plaidName;

  // exact match
  const exact = catalogNames.find(c => c.toLowerCase() === plaidName.toLowerCase());
  if (exact) return exact;

  const catalogKey = resolveCatalogCardKey(plaidName);
  const variantOrAlias = catalogKey && catalogNames.find(c => c.toLowerCase() === catalogKey.toLowerCase());
  if (variantOrAlias) return variantOrAlias;

  // Tokenize based on alphanumeric chars
  const getTokens = str =>
    str
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, "")
      .split(/\s+/)
      .filter(Boolean);
  const plaidTokens = getTokens(plaidName);

  let bestMatch = null;
  let bestScore = 0;

  for (const catName of catalogNames) {
    const catTokens = getTokens(catName);
    let matchCount = 0;

    for (const pt of plaidTokens) {
      if (catTokens.includes(pt)) {
        matchCount++;
      }
    }

    // Bonus for subset matching (if plaid tokens are fully contained)
    if (matchCount === plaidTokens.length && matchCount > bestScore) {
      bestScore = matchCount + 10;
      bestMatch = catName;
    } else if (matchCount > bestScore && matchCount >= plaidTokens.length / 2) {
      bestScore = matchCount;
      bestMatch = catName;
    }
  }

  return bestMatch || plaidName;
}

export function autoMatchAccounts(
  connection,
  cards = [],
  bankAccounts = [],
  cardCatalog = null,
  plaidInvestments = [],
  options = {}
) {
  const allowLikelyDuplicates = options?.allowLikelyDuplicates !== false;
  const nonCardDebts = Array.isArray(options?.nonCardDebts) ? options.nonCardDebts : [];
  const matched = [];
  const unmatched = [];
  const newCards = [];
  const newBankAccounts = [];
  const newPlaidInvestments = [];
  const newNonCardDebts = [];
  const reclassifiedBankPlaidAccountIds = new Set();
  let repairedLinks = 0;
  /** @type {Array<{ kind: "card" | "bank" | "debt", plaidAccountId: string, importedId: string, importedLabel: string, institution: string, existingIds: string[] }>} */
  const duplicateCandidates = [];

  const normalizedInst = normalizeInstitution(connection.institutionName);
  const ignoredPlaidAccountIds = getIgnoredPlaidAccountIds(connection);

  for (const acct of connection.accounts) {
    const plaidAccountId = normalizePlaidAccountId(acct?.plaidAccountId || acct?.id);
    if (plaidAccountId && ignoredPlaidAccountIds.has(plaidAccountId)) {
      unmatched.push(acct);
      continue;
    }
    let linkedId = null;
    let linkedType = null; // "card" | "bank"

    if (acct.type === "credit") {
      const acctLast4 = normDigits(acct.mask).slice(-4) || null;
      const rawPlaidCardName = String(acct.officialName || acct.name || "").trim();
      const knownCardIdentity = resolveKnownCardProductIdentity({ institution: normalizedInst, name: rawPlaidCardName });
      const cardInstitution = knownCardIdentity?.institution || normalizedInst;
      const acctName = normText(rawPlaidCardName);
      const plaidBalance = normalizePlaidBalanceSnapshot(acct.balance, null, { deriveLimit: true });

      const cancelledCardMatch = findCancelledCardMatchForPlaidAccount(cards, acct, cardInstitution, connection.id);
      if (cancelledCardMatch) {
        unmatched.push(acct);
        continue;
      }

      // Try to match to existing card
      const cardMatch = findCardMatchForPlaidAccount(cards, acct, cardInstitution, connection.id);

      const duplicateMatches =
        !cardMatch && acctName
          ? findLikelyCardDuplicates(
              cards.filter((card) => !card?._plaidAccountId && !isCancelledCardRecord(card)),
              {
              institution: cardInstitution,
              name: acct.officialName || acct.name,
              last4: acctLast4,
              }
            )
          : [];

      if (cardMatch) {
        if (repairCardPlaidLink(cardMatch, acct, connection, plaidBalance)) repairedLinks += 1;
        linkedId = cardMatch.id;
        linkedType = "card";
        acct.linkedCardId = cardMatch.id;
      } else if (duplicateMatches.length > 0 && !allowLikelyDuplicates) {
        // In background hydration paths, avoid silently materializing likely duplicates.
      } else {
        // Prepare a new card record for user to review
        const catCards =
          cardCatalog && cardInstitution ? getIssuerCards(cardInstitution, cardCatalog).map(c => c.name) : [];
        const catalogMiss = !knownCardIdentity && catCards.length === 0;
        const genericPlaidName = isGenericPlaidCardName(rawPlaidCardName);
        const reviewReasons = [
          catalogMiss ? "issuer-catalog-miss" : null,
          genericPlaidName ? "generic-plaid-name" : null,
        ].filter(Boolean);
        const bestName = knownCardIdentity?.name || (genericPlaidName
          ? buildPlaidCardFallbackName(normalizedInst, acct)
          : fuzzyMatchCardName(rawPlaidCardName, catCards));

        const newCard = {
          id: `plaid_${acct.plaidAccountId}`,
          name: bestName,
          institution: cardInstitution || "Other",
          nickname: "",
          limit: plaidBalance.limit,
          mask: acct.mask || null,
          last4: acctLast4,
          annualFee: getCardCatalogDefaults(bestName).annualFee,
          annualFeeDue: "",
          annualFeeWaived: false,
          notes: `Auto-imported from Plaid (···${acct.mask || "?"})${reviewReasons.length > 0 ? ". Review card name and rewards before relying on Best Card rankings." : ""}`,
          apr: null,
          hasPromoApr: false,
          promoAprAmount: null,
          promoAprExp: "",
          statementCloseDay: null,
          paymentDueDay: null,
          minPayment: null,
          ...getOwnedSinceEstimateFields(null, acct, connection),
          _plaidAccountId: acct.plaidAccountId,
          _plaidConnectionId: connection.id,
          _plaidBalance: plaidBalance.current,
          _plaidAvailable: plaidBalance.available,
          _plaidLimit: plaidBalance.limit,
          ...(reviewReasons.length > 0
            ? {
                _plaidReviewRequired: true,
                _plaidReviewReason: reviewReasons.join(","),
              }
            : {}),
        };
        newCards.push(newCard);
        linkedId = newCard.id;
        linkedType = "card";
        acct.linkedCardId = newCard.id;
        if (duplicateMatches.length > 0) {
          duplicateCandidates.push({
            kind: /** @type {"card"} */ ("card"),
            plaidAccountId: acct.plaidAccountId,
            importedId: newCard.id,
            importedLabel: bestName,
            institution: normalizedInst || "Other",
            existingIds: duplicateMatches.map((match) => match.card?.id).filter(Boolean),
          });
        }
      }
    } else if (isPlaidInvestmentAccount(acct, connection.institutionName)) {
      // Try to match to existing plaid investment
      const matchByPlaidId = plaidInvestments.find(i => i._plaidAccountId === acct.plaidAccountId);
      const misclassifiedBank = bankAccounts.find(
        b => b?._plaidAccountId === acct.plaidAccountId || (acct.linkedBankAccountId && b?.id === acct.linkedBankAccountId)
      );
      if (matchByPlaidId) {
        linkedId = matchByPlaidId.id;
        linkedType = "investment";
        acct.linkedInvestmentId = matchByPlaidId.id;
        acct.linkedBankAccountId = null;
        if (misclassifiedBank?._plaidAccountId) reclassifiedBankPlaidAccountIds.add(misclassifiedBank._plaidAccountId);
        if (misclassifiedBank?.id) reclassifiedBankPlaidAccountIds.add(`id:${misclassifiedBank.id}`);
      } else {
        // Heuristic bucket classification
        const n = normText(acct.officialName || acct.name);
        let bucket = "brokerage";
        if (n.includes("roth") || n.includes("ira") || n.includes("rollover")) bucket = "roth";
        else if (n.includes("401k") || n.includes("401(k)")) bucket = "k401";
        else if (n.includes("hsa") || n.includes("health savings")) bucket = "hsa";
        else if (n.includes("crypto") || n.includes("bitcoin") || n.includes("coinbase")) bucket = "crypto";

        const newInv = {
          id: misclassifiedBank?.id || `plaid_${acct.plaidAccountId}`,
          institution: misclassifiedBank?.bank || normalizedInst || "Other",
          name: misclassifiedBank?.name || acct.officialName || acct.name,
          bucket, // roth, k401, brokerage, hsa, crypto
          ...(misclassifiedBank?.notes ? { notes: misclassifiedBank.notes } : {}),
          _plaidBalance: acct.balance?.current ?? misclassifiedBank?._plaidBalance ?? (Number(misclassifiedBank?.balance) || 0),
          _plaidAccountId: acct.plaidAccountId,
          _plaidConnectionId: connection.id,
        };
        newPlaidInvestments.push(newInv);
        linkedId = newInv.id;
        linkedType = "investment";
        acct.linkedInvestmentId = newInv.id;
        acct.linkedBankAccountId = null;
        if (misclassifiedBank?._plaidAccountId) reclassifiedBankPlaidAccountIds.add(misclassifiedBank._plaidAccountId);
        if (misclassifiedBank?.id) reclassifiedBankPlaidAccountIds.add(`id:${misclassifiedBank.id}`);
      }
    } else if (acct.type === "depository") {
      const accountType = normalizePlaidDepositoryAccountType(acct);
      // Try to match to existing bank account
      const bankMatch = findBankMatchForPlaidAccount(bankAccounts, acct, normalizedInst, connection.id);
      const duplicateMatches = !bankMatch
        ? findLikelyBankDuplicates(bankAccounts.filter((account) => !account?._plaidAccountId), {
            bank: normalizedInst,
            accountType,
            name: buildPlaidCashAccountName(acct, accountType),
          })
        : [];

      if (bankMatch) {
        if (repairBankPlaidLink(bankMatch, acct, connection)) repairedLinks += 1;
        linkedId = bankMatch.id;
        linkedType = "bank";
        acct.linkedBankAccountId = bankMatch.id;
      } else if (duplicateMatches.length > 0 && !allowLikelyDuplicates) {
        // In background hydration paths, avoid silently materializing likely duplicates.
      } else {
        // Prepare a new bank account record
        const newBank = {
          id: `plaid_${acct.plaidAccountId}`,
          bank: normalizedInst || "Other",
          accountType,
          name: buildPlaidCashAccountName(acct, accountType),
          apy: null,
          notes: `Auto-imported from Plaid (···${acct.mask || "?"})`,
          _plaidAccountId: acct.plaidAccountId,
          _plaidConnectionId: connection.id,
          _plaidBalance: acct.balance?.current ?? null,
          _plaidAvailable: acct.balance?.available ?? null,
          ...(acct.balanceObservedAt ? { _plaidBalanceObservedAt: acct.balanceObservedAt } : {}),
        };
        newBankAccounts.push(newBank);
        linkedId = newBank.id;
        linkedType = "bank";
        acct.linkedBankAccountId = newBank.id;
        if (duplicateMatches.length > 0) {
          duplicateCandidates.push({
            kind: /** @type {"bank"} */ ("bank"),
            plaidAccountId: acct.plaidAccountId,
            importedId: newBank.id,
            importedLabel: newBank.name,
            institution: normalizedInst || "Other",
            existingIds: duplicateMatches.map((match) => match.account?.id).filter(Boolean),
          });
        }
      }
    } else if (acct.type === "loan") {
      // Loans (student / auto / personal / business / mortgage) → tracked nonCardDebts.
      // Phase 1: balance-only. Rich liability terms (APR, due date, repayment plan)
      // are layered in by fetchLiabilities (Phase 2). The audit (decisionRules) classifies
      // by NAME, not type, so the imported name must be audit-legible.
      const debtMatch = findDebtMatchForPlaidAccount(nonCardDebts, acct, connection.id);
      const importedName = buildPlaidLoanName(normalizedInst, acct);
      const plaidLoanBalance = normalizePlaidBalanceSnapshot(acct.balance, null, { deriveLimit: false });

      if (debtMatch) {
        // Existing Plaid-linked debt: repair link/balance in place rather than re-create.
        if (repairDebtPlaidLink(debtMatch, acct, connection, plaidLoanBalance)) repairedLinks += 1;
        linkedId = debtMatch.id;
        linkedType = "debt";
        acct.linkedDebtId = debtMatch.id;
      } else {
        const duplicateMatches = findLikelyDebtDuplicates(
          nonCardDebts.filter((debt) => !debt?._plaidAccountId),
          { institution: normalizedInst, name: importedName, balance: plaidLoanBalance.current }
        );

        if (duplicateMatches.length > 0 && !allowLikelyDuplicates) {
          // Background hydration: avoid silently materializing a likely duplicate.
        } else {
          const newDebt = {
            id: `plaid_${acct.plaidAccountId}`,
            name: importedName,
            balance: plaidLoanBalance.current ?? 0,
            minPayment: 0,
            apr: 0,
            type: plaidLoanDebtType(acct),
            linkedAssetId: null,
            notes: `Auto-imported from Plaid (···${acct.mask || "?"})`,
            _plaidAccountId: acct.plaidAccountId,
            _plaidConnectionId: connection.id,
            _plaidBalance: plaidLoanBalance.current ?? null,
          };
          newNonCardDebts.push(newDebt);
          linkedId = newDebt.id;
          linkedType = "debt";
          acct.linkedDebtId = newDebt.id;
          if (duplicateMatches.length > 0) {
            duplicateCandidates.push({
              kind: /** @type {"debt"} */ ("debt"),
              plaidAccountId: acct.plaidAccountId,
              importedId: newDebt.id,
              importedLabel: newDebt.name,
              institution: normalizedInst || "Other",
              existingIds: duplicateMatches.map((match) => match.debt?.id).filter(Boolean),
            });
          }
        }
      }
    }

    if (linkedId) {
      matched.push({ plaidAccount: acct, linkedId, linkedType });
    } else {
      unmatched.push(acct);
    }
  }

  return { matched, unmatched, newCards, newBankAccounts, newPlaidInvestments, newNonCardDebts, duplicateCandidates, repairedLinks, reclassifiedBankPlaidAccountIds };
}

function mergeUniqueById(existing = [], incoming = []) {
  if (!Array.isArray(incoming) || incoming.length === 0) return [...existing];
  const map = new Map((existing || []).map(item => [item?.id, item]));
  for (const item of incoming) {
    if (item?.id && !map.has(item.id)) map.set(item.id, item);
  }
  return Array.from(map.values());
}

export function ensureConnectionAccountsPresent(
  connection,
  cards = [],
  bankAccounts = [],
  cardCatalog = null,
  plaidInvestments = [],
  options = {}
) {
  const nonCardDebts = Array.isArray(options?.nonCardDebts) ? options.nonCardDebts : [];
  const {
    newCards,
    newBankAccounts,
    newPlaidInvestments,
    newNonCardDebts = [],
    duplicateCandidates = [],
    repairedLinks = 0,
    reclassifiedBankPlaidAccountIds = new Set(),
  } = autoMatchAccounts(
    connection,
    cards,
    bankAccounts,
    cardCatalog,
    plaidInvestments,
    options
  );

  return {
    updatedCards: mergeUniqueById(cards, newCards),
    updatedBankAccounts: mergeUniqueById(bankAccounts, newBankAccounts).filter((account) => {
      const plaidAccountId = String(account?._plaidAccountId || "").trim();
      const recordId = String(account?.id || "").trim();
      return (
        (!plaidAccountId || !reclassifiedBankPlaidAccountIds.has(plaidAccountId)) &&
        (!recordId || !reclassifiedBankPlaidAccountIds.has(`id:${recordId}`))
      );
    }),
    updatedPlaidInvestments: mergeUniqueById(plaidInvestments, newPlaidInvestments),
    // Existing debts may have been mutated in place by repairDebtPlaidLink (balance refresh);
    // mergeUniqueById preserves those mutations and appends any newly imported loans.
    updatedNonCardDebts: mergeUniqueById(nonCardDebts, newNonCardDebts),
    importedCards: newCards.length,
    importedBankAccounts: newBankAccounts.length,
    importedPlaidInvestments: newPlaidInvestments.length,
    importedNonCardDebts: newNonCardDebts.length,
    duplicateCandidates,
    changed:
      repairedLinks > 0 ||
      reclassifiedBankPlaidAccountIds.size > 0 ||
      newCards.length > 0 ||
      newBankAccounts.length > 0 ||
      newPlaidInvestments.length > 0 ||
      newNonCardDebts.length > 0,
  };
}

/**
 * Persist in-memory account link IDs back to storage.
 * Without this, refresh fetches a stale connection with null links.
 */
export async function saveConnectionLinks(connection) {
  if (!connection?.id || !Array.isArray(connection.accounts)) return;

  const conns = await getConnections();
  const idx = conns.findIndex(c => c.id === connection.id);
  if (idx < 0) return;

  const linkByAccountId = new Map(
    dedupeConnectionAccounts(connection.accounts).map(a => [
      a.plaidAccountId,
      {
        linkedCardId: a.linkedCardId,
        linkedBankAccountId: a.linkedBankAccountId,
        linkedInvestmentId: a.linkedInvestmentId,
      },
    ])
  );

  conns[idx].accounts = dedupeConnectionAccounts((conns[idx].accounts || []).map(acct => {
    const patch = linkByAccountId.get(acct.plaidAccountId);
    if (!patch) return acct;
    return {
      ...acct,
      linkedCardId: patch.linkedCardId ?? acct.linkedCardId ?? null,
      linkedBankAccountId: patch.linkedBankAccountId ?? acct.linkedBankAccountId ?? null,
      linkedInvestmentId: patch.linkedInvestmentId ?? acct.linkedInvestmentId ?? null,
    };
  }));

  await saveConnections(conns);
}

/**
 * @param {{
 *   connectionId: string,
 *   plaidAccountId: string,
 *   linkedCardId?: string | null,
 *   linkedBankAccountId?: string | null,
 * }} params
 */
export async function reassignStoredPlaidLink({
  connectionId,
  plaidAccountId,
  linkedCardId = null,
  linkedBankAccountId = null,
}) {
  const normalizedConnectionId = String(connectionId || "").trim();
  const normalizedPlaidAccountId = String(plaidAccountId || "").trim();
  if (!normalizedConnectionId || !normalizedPlaidAccountId) return false;

  const conns = await getConnections();
  const idx = conns.findIndex((connection) => String(connection?.id || "").trim() === normalizedConnectionId);
  if (idx < 0) return false;

  let changed = false;
  conns[idx].accounts = (conns[idx].accounts || []).map((account) => {
    if (String(account?.plaidAccountId || "").trim() !== normalizedPlaidAccountId) return account;
    changed = true;
    return {
      ...account,
      linkedCardId,
      linkedBankAccountId,
    };
  });

  if (!changed) return false;
  await saveConnections(conns);
  return true;
}

/**
 * Apply balance sync results to cards and bank accounts.
 * Updates the balance field on matched records.
 *
 * @param {Object} connection - Refreshed connection with updated balances
 * @param {Array} cards - Current card-portfolio
 * @param {Array} bankAccounts - Current bank-accounts
 * @returns {{ updatedCards, updatedBankAccounts, balanceSummary }}
 */
export function applyBalanceSync(connection, cards = [], bankAccounts = [], plaidInvestments = [], nonCardDebts = []) {
  const updatedCards = [...cards];
  const updatedBankAccounts = [...bankAccounts];
  const updatedPlaidInvestments = [...plaidInvestments];
  const updatedNonCardDebts = [...nonCardDebts];
  const balanceSummary = [];
  const connectionAccounts = filterIgnoredConnectionAccounts(connection || {});
  if (connection && Array.isArray(connection.accounts)) {
    connection.accounts = connectionAccounts;
  }

  for (const acct of connectionAccounts) {
    if (!acct.balance && !acct.liability) continue;

    // Self-healing fallback: recover link via plaid account id, then by institution + last4 mask.
    let fallbackCard = !acct.linkedCardId ? updatedCards.find(c => c._plaidAccountId === acct.plaidAccountId && !isCancelledCardRecord(c)) : null;
    // Last-resort: match by institution + last4 when plaid IDs have changed (e.g. after reconnect)
    if (!acct.linkedCardId && !fallbackCard && acct.type === "credit") {
      const rawPlaidCardName = String(acct.officialName || acct.name || "").trim();
      const knownCardIdentity = resolveKnownCardProductIdentity({ institution: connection.institutionName, name: rawPlaidCardName });
      const inst = knownCardIdentity?.institution || normalizeInstitution(connection.institutionName);
      const acctLast4 = normDigits(acct.mask).slice(-4) || null;
      if (inst && acctLast4) {
        fallbackCard = updatedCards.find(c => !isCancelledCardRecord(c) && sameInstitution(getEffectiveCardInstitution(c), inst) && extractLast4(c) === acctLast4);
        if (fallbackCard) {
          void log.warn("plaid", 
            `applyBalanceSync: matched card "${fallbackCard.nickname || fallbackCard.name}" by institution+last4 (${inst} ···${acctLast4})`
          );
          // Repair the stale plaid account id for future syncs
          fallbackCard._plaidAccountId = acct.plaidAccountId;
          fallbackCard._plaidConnectionId = connection.id;
          fallbackCard._plaidManualFallback = false;
          Object.assign(fallbackCard, getOwnedSinceEstimateFields(fallbackCard, acct, connection));
        }
      }
    }
    if (!acct.linkedCardId && fallbackCard) acct.linkedCardId = fallbackCard.id;

    if (acct.linkedCardId) {
      const idx = updatedCards.findIndex(c => c.id === acct.linkedCardId);
      if (idx >= 0) {
        if (isCancelledCardRecord(updatedCards[idx])) continue;
        const oldBal = updatedCards[idx]._plaidBalance;
        const card = repairKnownPlaidCardProductIdentity(updatedCards[idx]);
        const liab = acct.liability || {};
        const plaidBalance = normalizePlaidBalanceSnapshot(acct.balance, {
          current: card._plaidBalance ?? card.balance,
          available: card._plaidAvailable,
          limit: card._plaidLimit ?? card.limit ?? card.creditLimit,
        }, { deriveLimit: true });

        // Extract payment due day from Plaid's next_payment_due_date (ISO string → day-of-month)
        const plaidDueDay = liab.nextPaymentDueDate ? new Date(liab.nextPaymentDueDate).getUTCDate() : null;

        // Extract statement close day from Plaid's last_statement_issue_date
        // Statement typically closes ~21 days before payment due date
        const plaidStmtDay = liab.lastStatementDate ? new Date(liab.lastStatementDate).getUTCDate() : null;

        updatedCards[idx] = {
          ...card,
          // ── Balance data (always overwrite with latest) ──
          _plaidBalance: plaidBalance.current ?? card._plaidBalance,
          _plaidAvailable: plaidBalance.available ?? card._plaidAvailable,
          _plaidLimit: plaidBalance.limit ?? card._plaidLimit,
          _plaidLastSync: connection.lastSync || connection.lastLiabilitySync,
          _plaidAccountId: acct.plaidAccountId,
          _plaidConnectionId: connection.id,
          _plaidManualFallback: false,
          ...getOwnedSinceEstimateFields(card, acct, connection),
          // ── Liability metadata (store raw for reference) ──
          _plaidLiability: liab,
          // ── Plaid-wins: authoritative data overwrites local when Plaid provides it ──
          limit: plaidBalance.limit ?? card.limit ?? null,
          apr: liab.purchaseApr != null ? liab.purchaseApr : (card.apr ?? null),
          statementCloseDay: plaidStmtDay != null ? plaidStmtDay : (card.statementCloseDay ?? null),
          paymentDueDay: plaidDueDay != null ? plaidDueDay : (card.paymentDueDay ?? null),
          minPayment: liab.minimumPayment != null ? liab.minimumPayment : (card.minPayment ?? null),
        };
        void log.info("plaid", 
          `synced card "${updatedCards[idx].nickname || updatedCards[idx].name}": bal=${plaidBalance.current}, limit=${updatedCards[idx].limit}`
        );
        balanceSummary.push({
          name: updatedCards[idx].nickname || updatedCards[idx].name,
          type: "credit",
          balance: plaidBalance.current,
          previous: oldBal,
        });
      }
    }

    let fallbackBank = !acct.linkedBankAccountId
      ? updatedBankAccounts.find(b => b._plaidAccountId === acct.plaidAccountId)
      : null;
    // Last-resort: match by institution + name/subtype when plaid IDs have changed
    if (!acct.linkedBankAccountId && !fallbackBank && acct.type === "depository") {
      const inst = normalizeInstitution(connection.institutionName);
      const acctLast4 = normDigits(acct.mask).slice(-4) || null;
      const acctType = normalizePlaidDepositoryAccountType(acct);
      if (inst) {
        fallbackBank = updatedBankAccounts.find(
          b =>
            sameInstitution(b.bank, inst) &&
            // Match by mask/last4 in notes (e.g. "Auto-imported from Plaid (···8744)")
            ((acctLast4 && String(b.notes || "").includes(`···${acctLast4}`)) ||
              // Match by subtype (checking/savings) + institution when only 1 of that type at that bank
              (acctType === (b._plaidAccountTypeOverride || b.accountType) &&
                updatedBankAccounts.filter(bb => sameInstitution(bb.bank, inst) && (bb._plaidAccountTypeOverride || bb.accountType) === acctType)
                  .length === 1))
        );
        if (fallbackBank) {
          void log.warn("plaid", 
            `applyBalanceSync: matched bank "${fallbackBank.name}" by institution+mask/subtype (${inst})`
          );
          fallbackBank._plaidAccountId = acct.plaidAccountId;
          fallbackBank._plaidConnectionId = connection.id;
          fallbackBank._plaidManualFallback = false;
        }
      }
    }
    if (!acct.linkedBankAccountId && fallbackBank) acct.linkedBankAccountId = fallbackBank.id;

    if (acct.linkedBankAccountId) {
      const idx = updatedBankAccounts.findIndex(b => b.id === acct.linkedBankAccountId);
      if (idx >= 0) {
        const oldBal = updatedBankAccounts[idx]._plaidBalance;
        updatedBankAccounts[idx] = {
          ...updatedBankAccounts[idx],
          _plaidBalance: acct.balance?.current ?? updatedBankAccounts[idx]._plaidBalance,
          _plaidAvailable: acct.balance?.available ?? updatedBankAccounts[idx]._plaidAvailable,
          _plaidBalanceObservedAt:
            acct.balanceObservedAt ?? updatedBankAccounts[idx]._plaidBalanceObservedAt ?? null,
          _plaidLastSync: connection.lastSync,
          _plaidAccountId: acct.plaidAccountId,
          _plaidConnectionId: connection.id,
          _plaidManualFallback: false,
        };
        balanceSummary.push({
          name: updatedBankAccounts[idx].name,
          type: acct.subtype || "depository",
          balance: acct.balance.available ?? acct.balance.current,
          previous: oldBal,
        });
      }
    }

    const fallbackInv = !acct.linkedInvestmentId
      ? updatedPlaidInvestments.find(i => i._plaidAccountId === acct.plaidAccountId)
      : null;
    if (!acct.linkedInvestmentId && fallbackInv) acct.linkedInvestmentId = fallbackInv.id;

    if (acct.linkedInvestmentId) {
      const idx = updatedPlaidInvestments.findIndex(i => i.id === acct.linkedInvestmentId);
      if (idx >= 0) {
        const oldBal = updatedPlaidInvestments[idx]._plaidBalance;
        updatedPlaidInvestments[idx] = {
          ...updatedPlaidInvestments[idx],
          _plaidBalance: acct.balance.current,
          _plaidLastSync: connection.lastSync,
          _plaidAccountId: acct.plaidAccountId,
          _plaidConnectionId: connection.id,
        };
        balanceSummary.push({
          name: updatedPlaidInvestments[idx].name,
          type: "investment",
          balance: acct.balance.current,
          previous: oldBal,
        });
      }
    }

    // ── Loan accounts → linked nonCardDebts (balance-only, Phase 1) ──
    const fallbackDebt = !acct.linkedDebtId
      ? updatedNonCardDebts.find(d => d._plaidAccountId === acct.plaidAccountId)
      : null;
    if (!acct.linkedDebtId && fallbackDebt) acct.linkedDebtId = fallbackDebt.id;

    if (acct.linkedDebtId && acct.type === "loan") {
      const idx = updatedNonCardDebts.findIndex(d => d.id === acct.linkedDebtId);
      if (idx >= 0) {
        const existingDebt = updatedNonCardDebts[idx];
        const oldBal = existingDebt._plaidBalance;
        const nextBalance = acct.balance?.current;
        const liab = acct.liability || null;
        // Phase 2: Plaid-wins on terms it actually returns (student/mortgage). Each field is
        // applied ONLY when Plaid provides a non-null value, so personal/auto loans with no
        // liability object keep their existing (often manual) values — no zero-injection.
        const plaidApr = liab && liab.apr != null ? Number(liab.apr) : null;
        const plaidMin = liab && liab.minimumPayment != null ? Number(liab.minimumPayment) : null;
        const plaidDueDay = liab?.nextPaymentDueDate
          ? new Date(liab.nextPaymentDueDate).getUTCDate()
          : null;
        updatedNonCardDebts[idx] = {
          ...existingDebt,
          // Plaid-wins for balance on linked loans.
          ...(nextBalance != null ? { balance: nextBalance } : {}),
          ...(plaidApr != null && Number.isFinite(plaidApr) ? { apr: plaidApr } : {}),
          ...(plaidMin != null && Number.isFinite(plaidMin) ? { minPayment: plaidMin } : {}),
          ...(plaidDueDay != null && Number.isFinite(plaidDueDay) ? { dueDay: plaidDueDay } : {}),
          _plaidBalance: nextBalance ?? existingDebt._plaidBalance,
          ...(liab ? { _plaidLiability: liab } : {}),
          _plaidLastSync: connection.lastSync || connection.lastLiabilitySync,
          _plaidAccountId: acct.plaidAccountId,
          _plaidConnectionId: connection.id,
          _plaidManualFallback: false,
        };
        balanceSummary.push({
          name: updatedNonCardDebts[idx].name,
          type: "loan",
          balance: nextBalance,
          previous: oldBal,
        });
      }
    }
  }

  return { updatedCards, updatedBankAccounts, updatedPlaidInvestments, updatedNonCardDebts, balanceSummary };
}
