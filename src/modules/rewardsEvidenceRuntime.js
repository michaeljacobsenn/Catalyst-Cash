import { hashCatalogValueSync, validateNativeRewardsProofAssociation } from "../../shared/catalogValueHash.js";
import {
  REWARDS_EVIDENCE_RECEIPT,
  REWARDS_EVIDENCE_RECEIPT_SCHEMA_VERSION,
} from "./rewardsEvidenceReceipt.js";
import { isDecisionSectionRuntimeAuthorized } from "../../shared/recordCurrentnessRuntime.js";
import { getRewardsRecordAccess } from "./ota/rewardsRecordAdmission.js";
import { isRestrictedRewardCurrency } from "./restrictedRewardCurrencies.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const REWARDS_EVIDENCE_MAX_FUTURE_SKEW_MS = 5 * 60 * 1000;
const EVIDENCE_HASH_PATTERN = /^[a-f0-9]{64}$/;

// A receipt names the one evaluator identity that produced every row. v6 is the current
// evaluator; v5 is historical and stays valid for receipts it produced (the bundled one).
// A row's record binding must name its receipt's identity, so rows never mix identities.
export const SUPPORTED_REWARDS_EVIDENCE_ALGORITHM_VERSION = "rewards-semantic-evidence-v6";
export const SUPPORTED_REWARDS_EVIDENCE_ALGORITHM_VERSIONS = Object.freeze([
  "rewards-semantic-evidence-v5",
  SUPPORTED_REWARDS_EVIDENCE_ALGORITHM_VERSION,
]);

export function isSupportedRewardsEvidenceAlgorithmVersion(value) {
  return SUPPORTED_REWARDS_EVIDENCE_ALGORITHM_VERSIONS.includes(value);
}

// No producer emits v5 any more, so a v5 label can only be one of the receipts v5 really
// produced. The bundled 2026-09-12 receipt (also published in public/ and site/ catalog.json)
// is the only one; any other v5-labelled receipt is refused. Hashed on every check: receipts
// are plain objects, and an admission must not outlive a later in-place change.
export const HISTORICAL_V5_REWARDS_EVIDENCE_RECEIPT_HASHES = Object.freeze([
  "96e46a8fde3d911ebfe7609081ed4fd0fe7b8d63a31288138aee73e31bbb27b0",
]);

// Its observations stay v5 observations under any other label: a row carrying one of their
// (capture, observed instant) pairs is refused in a receipt that names another identity, however
// the rest of the receipt is changed, and whatever format the instant is written in. Pinned here
// rather than read from the bundled receipt, so the rule holds in builds that bundle a different
// receipt. (Rows must also state observedAt canonically; see receiptRowMatchesCatalog.)
export const HISTORICAL_V5_REWARDS_EVIDENCE_OBSERVATIONS = Object.freeze([
  "04ef8de1b3d1122b2055dd3a04a172ecc22c11fff9a07473c05e6f7b776ae3d8@2026-09-12T02:08:14.107Z",
  "437d76ff2acb8ca3456385c992219cc7fffab05cd7088fcd00f65f2c88e79bb9@2026-09-12T02:08:06.165Z",
  "75aea2534022830b7de90a9a9ebbda3c8d972fea8490e808a3510e90ad9d5beb@2026-09-12T02:08:17.897Z",
  "8fc096f40e811ded56f49a05ca7259302fc3d1b262dae46bdb7018480635e790@2026-09-12T02:08:11.026Z",
  "a68056e54c2648daeb6ebad67b0822de33b3177521505b6f175b1bf106c8d07f@2026-09-11T13:52:21.934Z",
  "ab06b7612cc49e21f2a151a384e7c3971cb02fcbcd4899a87f4af74a2db171f6@2026-09-11T13:52:07.046Z",
  "c04434db51b3e16a491fd6da0fb7a0b3a3eb9bd5c28132e67ae448dcf856c476@2026-09-12T02:08:05.521Z",
  "c29cb97a36d240985ee18a99c1c1a0c34bce34c7f745d2e1ddd0d54ec13e2ed0@2026-09-12T02:08:12.109Z",
  "d347d3f95dcb2252a0795e0a4df2ca6e6d6e5a7401e8d1259803b0535f8d65b9@2026-09-11T13:51:42.216Z",
  "dbfe946cf1a623a2729310c6a76179776f0b5d73c1ec47563c74b6d49dbc4d13@2026-09-12T02:08:17.424Z",
  "e73e19baada799cae6e8012861929ade7963c71f646bec5f833e233414eb2f59@2026-09-12T02:08:13.542Z",
  "ec1e8660974db86de26cedbf7ef714a01fbfbf699af80a4692fbf2aa836cb9da@2026-09-12T02:08:14.688Z",
  "f81da154c0850b04fe0f529774654179109dcc1db7050c39b0b08f089b0e55c2@2026-09-12T02:08:12.878Z",
  "fa1ca630803a3bae85b27853b4cc75f19bd4e40e83c064cb5be6cb2d7d95dd35@2026-09-11T13:51:56.406Z",
  "fe9d9e993418159cc4fd0a083665f1a5c86906877ae322493f424eadc56570b0@2026-09-12T02:08:15.550Z",
]);

function isHistoricalV5Observation(row) {
  const instant = Date.parse(String(row?.observedAt ?? ""));
  return Number.isFinite(instant) && HISTORICAL_V5_REWARDS_EVIDENCE_OBSERVATIONS.some((entry) => {
    const separator = entry.indexOf("@");
    return entry.slice(0, separator) === row.evidenceCaptureHash && Date.parse(entry.slice(separator + 1)) === instant;
  });
}

/** The identity rules a receipt must meet before any row is read (also applied at bundle sync). */
export function isRewardsEvidenceReceiptIdentityAdmitted(receipt) {
  if (receipt?.algorithmVersion === "rewards-semantic-evidence-v5") {
    return HISTORICAL_V5_REWARDS_EVIDENCE_RECEIPT_HASHES.includes(hashCatalogValueSync(receipt));
  }
  const rows = isPlainEvidenceObject(receipt?.rows) ? Object.values(receipt.rows) : [];
  return !rows.some((row) => isPlainEvidenceObject(row) && isHistoricalV5Observation(row));
}

export const HOME_REWARD_RULE_EVIDENCE_MAX_AGE_DAYS = 1;

function strictHttpsEvidenceUrl(value) {
  if (typeof value !== "string" || !value || value.trim() !== value) return null;
  try {
    const parsed = new URL(value);
    return parsed.protocol === "https:" && parsed.hostname ? parsed.href : null;
  } catch {
    return null;
  }
}

function isPlainEvidenceObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function sortEvidenceValue(value) {
  if (Array.isArray(value)) return value.map(sortEvidenceValue);
  if (!isPlainEvidenceObject(value)) return value;
  return Object.fromEntries(
    Object.entries(value)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, nested]) => [key, sortEvidenceValue(nested)])
  );
}

function canonicalEvidenceJson(value) {
  return JSON.stringify(sortEvidenceValue(value));
}

function resolveEvidenceReceiptRow(catalog, cardName, visited = new Set()) {
  if (visited.has(cardName)) return null;
  const directRow = catalog?.[cardName];
  if (!isPlainEvidenceObject(directRow)) return null;
  const nextVisited = new Set(visited);
  nextVisited.add(cardName);
  if (!directRow.variantOf) {
    return { row: { ...directRow }, inheritanceChain: [cardName] };
  }
  const parent = resolveEvidenceReceiptRow(catalog, String(directRow.variantOf), nextVisited);
  return parent
    ? {
        row: { ...parent.row, ...directRow },
        inheritanceChain: [...parent.inheritanceChain, cardName],
      }
    : { row: { ...directRow }, inheritanceChain: [cardName] };
}

function receiptInheritanceChain(cardName, receiptRow) {
  const inheritanceChain = receiptRow.inheritanceChain === undefined
    ? [cardName]
    : receiptRow.inheritanceChain;
  if (!Array.isArray(inheritanceChain)
    || inheritanceChain.length === 0
    || inheritanceChain.some((entry) => typeof entry !== "string" || entry.length === 0)) {
    return null;
  }
  return inheritanceChain;
}

function receiptSourceUrl(receiptRow) {
  const catalogSource = strictHttpsEvidenceUrl(String(receiptRow?.resolvedRow?.source || ""));
  if (catalogSource) return catalogSource;
  const nativeSources = receiptRow?.recordEvidenceBinding?.sources;
  return receiptRow?.recordEvidenceProvenance != null
    && Array.isArray(nativeSources) && nativeSources.length === 1
    ? strictHttpsEvidenceUrl(nativeSources[0]?.url)
    : null;
}

function receiptRowMatchesCatalog(cardName, receiptRow, catalog) {
  if (!isPlainEvidenceObject(receiptRow) || !isPlainEvidenceObject(receiptRow.resolvedRow)) return false;
  if (Object.prototype.hasOwnProperty.call(receiptRow, "sourceUrl")) return false;
  const inheritanceChain = receiptInheritanceChain(cardName, receiptRow);
  if (!inheritanceChain) return false;
  if (!Array.isArray(receiptRow.provedClaimIds) || receiptRow.provedClaimIds.length === 0) return false;
  if (new Set(receiptRow.provedClaimIds).size !== receiptRow.provedClaimIds.length) return false;
  if (!receiptRow.provedClaimIds.every((claimId) => typeof claimId === "string" && claimId.length > 0)) return false;
  // Canonical ISO only (every producer writes toISOString), so one instant has one spelling.
  const observedMs = Date.parse(String(receiptRow.observedAt || ""));
  if (!Number.isFinite(observedMs) || new Date(observedMs).toISOString() !== receiptRow.observedAt) return false;
  const sourceUrl = receiptSourceUrl(receiptRow);
  if (!sourceUrl) return false;
  for (const hash of [
    receiptRow.claimSetHash,
    receiptRow.contentHash,
    receiptRow.evidenceCaptureHash,
    receiptRow.rowFactHash,
    receiptRow.sourcePolicyHash,
  ]) {
    if (!EVIDENCE_HASH_PATTERN.test(String(hash || ""))) return false;
  }
  const resolved = resolveEvidenceReceiptRow(catalog, cardName);
  return Boolean(
    resolved
    && canonicalEvidenceJson(resolved.inheritanceChain) === canonicalEvidenceJson(inheritanceChain)
    && canonicalEvidenceJson(resolved.row) === canonicalEvidenceJson(receiptRow.resolvedRow)
    && (!resolved.row.source || strictHttpsEvidenceUrl(String(resolved.row.source)) === sourceUrl)
  );
}

export function validateRewardsEvidenceReceipt(receipt, catalog) {
  if (!isPlainEvidenceObject(receipt) || !isPlainEvidenceObject(catalog)) return false;
  if (receipt.schemaVersion !== REWARDS_EVIDENCE_RECEIPT_SCHEMA_VERSION) return false;
  if (!isSupportedRewardsEvidenceAlgorithmVersion(receipt.algorithmVersion)) return false;
  if (!isRewardsEvidenceReceiptIdentityAdmitted(receipt)) return false;
  if (receipt.freshnessSlaDays !== HOME_REWARD_RULE_EVIDENCE_MAX_AGE_DAYS) return false;
  if (receipt.surfaceContractHash !== REWARDS_EVIDENCE_RECEIPT.surfaceContractHash) return false;
  if (!Number.isFinite(Date.parse(String(receipt.generatedAt || "")))) return false;
  if (!isPlainEvidenceObject(receipt.rows) || Object.keys(receipt.rows).length === 0) return false;
  return Object.entries(receipt.rows).every(([cardName, receiptRow]) =>
    receiptRowMatchesCatalog(cardName, receiptRow, catalog)
    && (receiptRow.recordEvidenceBinding == null || receiptRow.recordEvidenceBinding.adapterId === receipt.algorithmVersion)
    && validateNativeRewardsProofAssociation(receipt, receiptRow)
  );
}

export function getRewardsEvidenceFreshnessFailure(
  receiptRow,
  referenceDate,
  freshnessSlaDays,
) {
  const reference = referenceDate instanceof Date ? referenceDate : new Date(referenceDate);
  const referenceMs = reference.getTime();
  const observedMs = Date.parse(receiptRow?.observedAt);
  if (!Number.isFinite(referenceMs) || !Number.isFinite(observedMs)) {
    return "evidence_receipt_invalid";
  }
  const ageMs = referenceMs - observedMs;
  if (ageMs < -REWARDS_EVIDENCE_MAX_FUTURE_SKEW_MS) {
    return "evidence_receipt_from_future";
  }
  if (ageMs > freshnessSlaDays * DAY_MS) {
    return "evidence_receipt_stale";
  }
  return null;
}

export function getHomeRewardRuleEvidenceRuntime({
  cardNameOrKey,
  referenceDate,
  catalog,
  receipt,
  resolveCatalogCardKey,
  resolveCatalogRulesByKey,
  getRewardsDecisionBindingFailure,
  getCurrentRewardQuarter,
  transactionDate = null,
}) {
  const cardKey = resolveCatalogCardKey(cardNameOrKey);
  if (!cardKey) {
    return { eligible: false, cardKey: null, reason: "reward_rule_unverified" };
  }
  const fullSectionAuthorized = isDecisionSectionRuntimeAuthorized("REWARDS_CATALOG");
  const recordAccess = getRewardsRecordAccess(cardKey, catalog, receipt, { transactionDate });
  if (!fullSectionAuthorized && !recordAccess) {
    return { eligible: false, cardKey, reason: "record_currentness_not_authorized" };
  }
  if (!validateRewardsEvidenceReceipt(receipt, catalog)) {
    return { eligible: false, cardKey, reason: "evidence_receipt_invalid" };
  }
  const receiptRow = receipt.rows[cardKey];
  if (!receiptRow) {
    return { eligible: false, cardKey, reason: "reward_rule_unverified" };
  }
  const freshnessFailure = getRewardsEvidenceFreshnessFailure(
    receiptRow,
    referenceDate,
    receipt.freshnessSlaDays,
  );
  if (freshnessFailure) {
    return { eligible: false, cardKey, reason: freshnessFailure };
  }
  const reference = referenceDate instanceof Date ? referenceDate : new Date(referenceDate);
  const bindingFailure = getRewardsDecisionBindingFailure(cardKey, receiptRow, reference);
  if (bindingFailure) {
    return { eligible: false, cardKey, reason: bindingFailure };
  }

  const resolvedRules = resolveCatalogRulesByKey(cardKey);
  const currency = String(resolvedRules?.currency || "CASH").trim() || "CASH";
  // A restricted reward needs no valuation evidence: its cash-equivalent value is zero by rule.
  if (currency !== "CASH" && !isRestrictedRewardCurrency(currency)) {
    return { eligible: false, cardKey, currency, reason: "valuation_unverified" };
  }
  const currentQuarter = getCurrentRewardQuarter(reference);
  const rotatingEligible = Number(resolvedRules?.rotating) > 0
    ? receiptRow.provedClaimIds.some((claimId) => claimId.startsWith(`rotating:${currentQuarter}:`))
      && (fullSectionAuthorized || Boolean(getRewardsRecordAccess(cardKey, catalog, receipt,
        { quarter: currentQuarter, transactionDate })))
    : null;

  return {
    eligible: true,
    cardKey,
    currency,
    ruleSourceUrl: receiptSourceUrl(receiptRow),
    ruleReviewedAt: receiptRow.observedAt.slice(0, 10),
    evidenceObservedAt: receiptRow.observedAt,
    evidenceAlgorithmVersion: receipt.algorithmVersion,
    rowFactHash: receiptRow.rowFactHash,
    claimSetHash: receiptRow.claimSetHash,
    sourcePolicyHash: receiptRow.sourcePolicyHash,
    currentQuarter,
    rotatingEligible,
    valuationSourceUrl: null,
    valuationReviewedAt: null,
  };
}

export function getCardAnnualFeeEvidenceRuntime({
  cardNameOrKey,
  referenceDate,
  catalog,
  receipt,
  resolveCatalogCardKey,
  resolveCatalogRulesByKey,
  getRewardsDecisionBindingFailure,
}) {
  const cardKey = resolveCatalogCardKey(cardNameOrKey);
  if (!cardKey) {
    return { eligible: false, cardKey: null, annualFee: null, reason: "annual_fee_unverified" };
  }
  if (!isDecisionSectionRuntimeAuthorized("REWARDS_CATALOG")
    && !getRewardsRecordAccess(cardKey, catalog, receipt)) {
    return { eligible: false, cardKey, annualFee: null, reason: "record_currentness_not_authorized" };
  }
  if (!validateRewardsEvidenceReceipt(receipt, catalog)) {
    return { eligible: false, cardKey, annualFee: null, reason: "evidence_receipt_invalid" };
  }
  const receiptRow = receipt.rows[cardKey];
  if (!receiptRow || !receiptRow.provedClaimIds.includes("annual-fee")) {
    return { eligible: false, cardKey, annualFee: null, reason: "annual_fee_unverified" };
  }
  const freshnessFailure = getRewardsEvidenceFreshnessFailure(
    receiptRow,
    referenceDate,
    receipt.freshnessSlaDays,
  );
  if (freshnessFailure) {
    return { eligible: false, cardKey, annualFee: null, reason: freshnessFailure };
  }
  const reference = referenceDate instanceof Date ? referenceDate : new Date(referenceDate);
  const bindingFailure = getRewardsDecisionBindingFailure(cardKey, receiptRow, reference);
  if (bindingFailure) {
    return { eligible: false, cardKey, annualFee: null, reason: bindingFailure };
  }
  const annualFee = Number(resolveCatalogRulesByKey(cardKey)?.annualFee);
  if (!Number.isFinite(annualFee) || annualFee < 0) {
    return { eligible: false, cardKey, annualFee: null, reason: "annual_fee_unverified" };
  }
  return {
    eligible: true,
    cardKey,
    annualFee,
    sourceUrl: receiptSourceUrl(receiptRow),
    evidenceObservedAt: receiptRow.observedAt,
    rowFactHash: receiptRow.rowFactHash,
    claimSetHash: receiptRow.claimSetHash,
  };
}
