import { validateNativeRewardsProofAssociation } from "../../shared/catalogValueHash.js";
import {
  REWARDS_EVIDENCE_RECEIPT,
  REWARDS_EVIDENCE_RECEIPT_SCHEMA_VERSION,
} from "./rewardsEvidenceReceipt.js";
import { isDecisionSectionRuntimeAuthorized } from "../../shared/recordCurrentnessRuntime.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const REWARDS_EVIDENCE_MAX_FUTURE_SKEW_MS = 5 * 60 * 1000;
const EVIDENCE_HASH_PATTERN = /^[a-f0-9]{64}$/;

export const SUPPORTED_REWARDS_EVIDENCE_ALGORITHM_VERSION = "rewards-semantic-evidence-v5";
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

function receiptRowMatchesCatalog(cardName, receiptRow, catalog) {
  if (!isPlainEvidenceObject(receiptRow) || !isPlainEvidenceObject(receiptRow.resolvedRow)) return false;
  if (Object.prototype.hasOwnProperty.call(receiptRow, "sourceUrl")) return false;
  const inheritanceChain = receiptInheritanceChain(cardName, receiptRow);
  if (!inheritanceChain) return false;
  if (!Array.isArray(receiptRow.provedClaimIds) || receiptRow.provedClaimIds.length === 0) return false;
  if (new Set(receiptRow.provedClaimIds).size !== receiptRow.provedClaimIds.length) return false;
  if (!receiptRow.provedClaimIds.every((claimId) => typeof claimId === "string" && claimId.length > 0)) return false;
  if (!Number.isFinite(Date.parse(String(receiptRow.observedAt || "")))) return false;
  const sourceUrl = String(receiptRow.resolvedRow.source || "");
  if (!strictHttpsEvidenceUrl(sourceUrl)) return false;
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
    && String(resolved.row.source || "") === sourceUrl
  );
}

export function validateRewardsEvidenceReceipt(receipt, catalog) {
  if (!isPlainEvidenceObject(receipt) || !isPlainEvidenceObject(catalog)) return false;
  if (receipt.schemaVersion !== REWARDS_EVIDENCE_RECEIPT_SCHEMA_VERSION) return false;
  if (receipt.algorithmVersion !== SUPPORTED_REWARDS_EVIDENCE_ALGORITHM_VERSION) return false;
  if (receipt.freshnessSlaDays !== HOME_REWARD_RULE_EVIDENCE_MAX_AGE_DAYS) return false;
  if (receipt.surfaceContractHash !== REWARDS_EVIDENCE_RECEIPT.surfaceContractHash) return false;
  if (!Number.isFinite(Date.parse(String(receipt.generatedAt || "")))) return false;
  if (!isPlainEvidenceObject(receipt.rows) || Object.keys(receipt.rows).length === 0) return false;
  return Object.entries(receipt.rows).every(([cardName, receiptRow]) =>
    receiptRowMatchesCatalog(cardName, receiptRow, catalog) && validateNativeRewardsProofAssociation(receipt, receiptRow)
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
}) {
  if (!isDecisionSectionRuntimeAuthorized("REWARDS_CATALOG")) {
    return { eligible: false, cardKey: null, reason: "record_currentness_not_authorized" };
  }
  const cardKey = resolveCatalogCardKey(cardNameOrKey);
  if (!cardKey) {
    return { eligible: false, cardKey: null, reason: "reward_rule_unverified" };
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
  if (currency !== "CASH") {
    return { eligible: false, cardKey, currency, reason: "valuation_unverified" };
  }
  if (Number(resolvedRules?.rotating) > 0) {
    const quarterPrefix = `rotating:${getCurrentRewardQuarter(reference)}:`;
    if (!receiptRow.provedClaimIds.some((claimId) => claimId.startsWith(quarterPrefix))) {
      return { eligible: false, cardKey, currency, reason: "rotating_rule_unverified" };
    }
  }

  return {
    eligible: true,
    cardKey,
    currency,
    ruleSourceUrl: receiptRow.resolvedRow.source,
    ruleReviewedAt: receiptRow.observedAt.slice(0, 10),
    evidenceObservedAt: receiptRow.observedAt,
    evidenceAlgorithmVersion: receipt.algorithmVersion,
    rowFactHash: receiptRow.rowFactHash,
    claimSetHash: receiptRow.claimSetHash,
    sourcePolicyHash: receiptRow.sourcePolicyHash,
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
  if (!isDecisionSectionRuntimeAuthorized("REWARDS_CATALOG")) {
    return {
      eligible: false,
      cardKey: null,
      annualFee: null,
      reason: "record_currentness_not_authorized",
    };
  }
  const cardKey = resolveCatalogCardKey(cardNameOrKey);
  if (!cardKey) {
    return { eligible: false, cardKey: null, annualFee: null, reason: "annual_fee_unverified" };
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
    sourceUrl: receiptRow.resolvedRow.source,
    evidenceObservedAt: receiptRow.observedAt,
    rowFactHash: receiptRow.rowFactHash,
    claimSetHash: receiptRow.claimSetHash,
  };
}
