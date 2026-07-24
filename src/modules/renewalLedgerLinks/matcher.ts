import type { Renewal } from "../../types/index.js";

import {
  cadencePolicyMatches,
  evaluateFutureMatching,
  renewalPaymentSourceId,
} from "./futureMatching.js";
import {
  canonicalMerchantKey,
  describeRenewalLedgerTransaction,
  transactionId,
} from "./normalize.js";
import type {
  RenewalLedgerLinkRecord,
  RenewalLedgerMatcherInput,
  RenewalLedgerMatchReason,
  RenewalLedgerMatchResult,
  RenewalLedgerTransactionMatch,
} from "./types.js";

const FIXED_PRICE_REVIEW_FLOOR_CENTS = 100;
const FIXED_PRICE_REVIEW_RATE = 0.03;

function addToIndex(index: Map<string, Set<string>>, key: string, renewalId: string) {
  if (!key) return;
  const values = index.get(key) || new Set<string>();
  values.add(renewalId);
  index.set(key, values);
}

function cadenceMatches(record: RenewalLedgerLinkRecord, date: string) {
  return cadencePolicyMatches(record.cadence, date);
}

function renewalSourceId(renewal: Renewal | undefined) {
  return renewalPaymentSourceId(renewal);
}

function transientRenewalCadenceMatches(renewal: Renewal, date: string) {
  const anchor = String(renewal.nextDue || "").slice(0, 10);
  if (!anchor) return false;
  return cadencePolicyMatches({
    interval: Math.max(1, Number(renewal.interval) || 1),
    intervalUnit: String(renewal.intervalUnit || "months"),
    anchorDate: anchor,
    dayWindow: 3,
  }, date);
}

function pushMatch(result: RenewalLedgerMatchResult, match: RenewalLedgerTransactionMatch) {
  result.byTransactionId.set(match.transactionId, match);
  for (const renewalId of [match.renewalId, ...match.competingRenewalIds].filter(Boolean) as string[]) {
    const list = result.byRenewalId.get(renewalId);
    if (list) list.push(match);
    else result.byRenewalId.set(renewalId, [match]);
  }
}

function currentExpectedCycleCents(record: RenewalLedgerLinkRecord, renewal: Renewal | undefined) {
  const currentAmount = Number(renewal?.amount);
  if (Number.isFinite(currentAmount) && currentAmount > 0) return Math.round(currentAmount * 100);
  return record.amountPolicy.expectedCycleCents;
}

function fixedPriceReviewThresholdCents(record: RenewalLedgerLinkRecord, expectedCycleCents: number) {
  const reviewThreshold = Math.max(
    FIXED_PRICE_REVIEW_FLOOR_CENTS,
    Math.round(expectedCycleCents * FIXED_PRICE_REVIEW_RATE)
  );
  return Math.min(record.amountPolicy.toleranceCents, reviewThreshold);
}

function priceReviewDismissalKey(
  renewalId: string,
  fingerprint: string,
  expectedCycleCents: number
) {
  return JSON.stringify([renewalId, fingerprint, expectedCycleCents]);
}

interface Claim {
  renewalId: string;
  reasons: RenewalLedgerMatchReason[];
  priceReview: boolean;
  approved: boolean;
}

export function matchRenewalLedgerTransactions({
  store,
  renewals,
  transactions,
}: RenewalLedgerMatcherInput): RenewalLedgerMatchResult {
  const result: RenewalLedgerMatchResult = {
    byTransactionId: new Map(),
    byRenewalId: new Map(),
    transactionsById: new Map(),
    fingerprintCollisions: new Set(),
  };
  const renewalById = new Map((renewals || []).map((renewal) => [String(renewal.id || ""), renewal]));
  const records = Object.values(store.byRenewalId || {});
  const relationshipById = new Map(records.map((record) => [record.renewalId, record]));
  for (const record of records) result.byRenewalId.set(record.renewalId, []);
  const merchantIndex = new Map<string, Set<string>>();
  const exclusionTransactionIndex = new Map<string, Set<string>>();
  const exclusionFingerprintIndex = new Map<string, Set<string>>();
  const anchorTransactionIndex = new Map<string, Set<string>>();
  const anchorFingerprintIndex = new Map<string, Set<string>>();
  const priceDismissalFingerprintKeys = new Set<string>();
  const legacyMerchantIndex = new Map<string, string[]>();
  for (const record of records) {
    for (const key of record.merchantKeys) addToIndex(merchantIndex, `key:${key}`, record.renewalId);
    for (const entityId of record.merchantEntityIds) addToIndex(merchantIndex, `entity:${entityId}`, record.renewalId);
    for (const decision of record.exclusions) {
      if (decision.transactionId) addToIndex(exclusionTransactionIndex, decision.transactionId, record.renewalId);
      else addToIndex(exclusionFingerprintIndex, decision.fingerprint, record.renewalId);
    }
    for (const decision of record.anchors) {
      if (decision.transactionId) addToIndex(anchorTransactionIndex, decision.transactionId, record.renewalId);
      else addToIndex(anchorFingerprintIndex, decision.fingerprint, record.renewalId);
    }
    for (const dismissal of record.priceReviewDismissals) {
      const key = priceReviewDismissalKey(
        record.renewalId,
        dismissal.fingerprint,
        dismissal.expectedCycleCents
      );
      priceDismissalFingerprintKeys.add(key);
    }
  }
  for (const renewal of renewals || []) {
    const renewalId = String(renewal.id || "");
    if (!renewalId || relationshipById.has(renewalId)) continue;
    const key = canonicalMerchantKey(renewal.name);
    if (key) legacyMerchantIndex.set(key, [...(legacyMerchantIndex.get(key) || []), renewalId]);
  }

  const fingerprints = new Map<string, string[]>();
  const descriptors = new Map<string, ReturnType<typeof describeRenewalLedgerTransaction>>();
  for (const transaction of transactions || []) {
    const id = transactionId(transaction);
    if (!id) continue;
    result.transactionsById.set(id, transaction);
    const descriptor = describeRenewalLedgerTransaction(transaction);
    descriptors.set(id, descriptor);
    const ids = fingerprints.get(descriptor.fingerprint);
    if (ids) ids.push(id);
    else fingerprints.set(descriptor.fingerprint, [id]);
  }
  for (const [fingerprint, ids] of fingerprints) {
    if (ids.length > 1) result.fingerprintCollisions.add(fingerprint);
  }

  for (const [id, transaction] of result.transactionsById) {
    if (transaction.pending === true) {
      pushMatch(result, { transactionId: id, renewalId: null, competingRenewalIds: [], state: "unlinked", reasons: ["pending"], priceReview: false });
      continue;
    }
    const descriptor = descriptors.get(id);
    if (!descriptor) continue;
    if (!descriptor.eligible) {
      pushMatch(result, { transactionId: id, renewalId: null, competingRenewalIds: [], state: "unlinked", reasons: [], priceReview: false });
      continue;
    }
    const fingerprint = descriptor.fingerprint;
    const fingerprintCollision = result.fingerprintCollisions.has(fingerprint);
    const exactExclusions = [...(exclusionTransactionIndex.get(id) || [])];
    if (exactExclusions.length > 0) {
      const [first, ...rest] = exactExclusions;
      pushMatch(result, {
        transactionId: id,
        renewalId: first || null,
        competingRenewalIds: rest,
        state: "excluded",
        reasons: ["explicitly_excluded"],
        priceReview: false,
      });
      continue;
    }
    const fingerprintExclusions = [...(exclusionFingerprintIndex.get(fingerprint) || [])];
    if (fingerprintExclusions.length > 0 && !fingerprintCollision) {
      const [first, ...rest] = fingerprintExclusions;
      pushMatch(result, {
        transactionId: id,
        renewalId: first || null,
        competingRenewalIds: rest,
        state: "excluded",
        reasons: ["explicitly_excluded"],
        priceReview: false,
      });
      continue;
    }

    const exactClaims = [...(anchorTransactionIndex.get(id) || [])];
    if (exactClaims.length === 1) {
      pushMatch(result, {
        transactionId: id,
        renewalId: exactClaims[0] || null,
        competingRenewalIds: [],
        state: "linked",
        reasons: ["explicitly_confirmed"],
        priceReview: false,
      });
      continue;
    }
    if (exactClaims.length > 1) {
      pushMatch(result, {
        transactionId: id,
        renewalId: null,
        competingRenewalIds: exactClaims,
        state: "suggested",
        reasons: ["competing_expense"],
        priceReview: false,
      });
      continue;
    }
    if (fingerprintExclusions.length > 0) {
      pushMatch(result, {
        transactionId: id,
        renewalId: null,
        competingRenewalIds: fingerprintExclusions,
        state: "suggested",
        reasons: ["competing_expense"],
        priceReview: false,
      });
      continue;
    }
    const fingerprintClaims = [...(anchorFingerprintIndex.get(fingerprint) || [])];
    if (fingerprintClaims.length === 1 && !fingerprintCollision) {
      pushMatch(result, {
        transactionId: id,
        renewalId: fingerprintClaims[0] || null,
        competingRenewalIds: [],
        state: "linked",
        reasons: ["explicitly_confirmed"],
        priceReview: false,
      });
      continue;
    }
    if (fingerprintClaims.length > 1 || (fingerprintClaims.length > 0 && fingerprintCollision)) {
      pushMatch(result, {
        transactionId: id,
        renewalId: null,
        competingRenewalIds: fingerprintClaims,
        state: "suggested",
        reasons: ["competing_expense"],
        priceReview: false,
      });
      continue;
    }

    const candidates = new Set<string>();
    const merchantKey = descriptor.merchantKey;
    const entityId = descriptor.merchantEntityId;
    for (const renewalId of merchantIndex.get(`key:${merchantKey}`) || []) candidates.add(renewalId);
    for (const renewalId of merchantIndex.get(`entity:${entityId}`) || []) candidates.add(renewalId);
    const claims: Claim[] = [];
    for (const renewalId of candidates) {
      const record = relationshipById.get(renewalId);
      if (!record) continue;
      const reasons: RenewalLedgerMatchReason[] = ["same_merchant"];
      if (!cadenceMatches(record, descriptor.date)) continue;
      reasons.push("cadence_match");
      const expectedSource = renewalSourceId(renewalById.get(renewalId));
      const actualSource = descriptor.paymentSourceId;
      if (expectedSource && actualSource && expectedSource === actualSource) {
        reasons.push("same_payment_source");
      } else if (expectedSource && actualSource) {
        reasons.push("payment_source_changed");
      }
      const expectedCycleCents = currentExpectedCycleCents(record, renewalById.get(renewalId));
      const amountDelta = Math.abs(descriptor.amountCents - expectedCycleCents);
      const priceReviewThresholdCents = fixedPriceReviewThresholdCents(record, expectedCycleCents);
      const amountChanged = record.amountPolicy.behavior === "fixed" &&
        amountDelta > 0 &&
        amountDelta >= priceReviewThresholdCents;
      if (amountChanged) reasons.push("amount_changed");
      if (fingerprintCollision) reasons.push("competing_expense");
      const priceDismissal = !fingerprintCollision && priceDismissalFingerprintKeys.has(priceReviewDismissalKey(
        renewalId,
        fingerprint,
        expectedCycleCents
      ));
      const priceReview = amountChanged && !priceDismissal;
      // Automatic linking is governed by the approval rule in force on the
      // charge date, evaluated against that period's snapshotted basis — never
      // against today's payment source or price.
      const evaluation = evaluateFutureMatching({
        record,
        renewal: renewalById.get(renewalId),
        candidate: {
          date: descriptor.date,
          amountCents: descriptor.amountCents,
          merchantKey: descriptor.merchantKey,
          merchantEntityId: descriptor.merchantEntityId,
          paymentSourceId: descriptor.paymentSourceId,
        },
      });
      const approved = evaluation.allowed && !fingerprintCollision;
      claims.push({ renewalId, reasons, priceReview, approved });
    }

    const approvedClaims = claims.filter((claim) => claim.approved);
    if (approvedClaims.length === 1) {
      const claim = approvedClaims[0];
      if (!claim) continue;
      pushMatch(result, {
        transactionId: id,
        renewalId: claim.renewalId,
        competingRenewalIds: [],
        state: "linked",
        reasons: claim.reasons,
        priceReview: claim.priceReview,
      });
    } else if (approvedClaims.length > 1) {
      pushMatch(result, {
        transactionId: id,
        renewalId: null,
        competingRenewalIds: approvedClaims.map((claim) => claim.renewalId),
        state: "suggested",
        reasons: ["competing_expense"],
        priceReview: false,
      });
    } else if (claims.length === 1) {
      const claim = claims[0];
      if (!claim) continue;
      pushMatch(result, {
        transactionId: id,
        renewalId: claim.renewalId,
        competingRenewalIds: [],
        state: "suggested",
        reasons: claim.reasons,
        priceReview: claim.priceReview,
      });
    } else if (claims.length > 1) {
      pushMatch(result, {
        transactionId: id,
        renewalId: null,
        competingRenewalIds: claims.map((claim) => claim.renewalId),
        state: "suggested",
        reasons: ["competing_expense"],
        priceReview: false,
      });
    } else {
      const fuzzyRenewalIds = legacyMerchantIndex.get(merchantKey) || [];
      const transientClaims = fuzzyRenewalIds.filter((renewalId) => {
        const renewal = renewalById.get(renewalId);
        if (!renewal || !transientRenewalCadenceMatches(renewal, descriptor.date)) return false;
        const expectedSource = renewalSourceId(renewal);
        return !expectedSource || Boolean(descriptor.paymentSourceId && descriptor.paymentSourceId === expectedSource);
      });
      if (transientClaims.length === 1) {
        const transientRenewalId = transientClaims[0];
        if (!transientRenewalId) continue;
        const renewal = renewalById.get(transientRenewalId);
        const reasons: RenewalLedgerMatchReason[] = ["same_merchant", "cadence_match"];
        if (renewalSourceId(renewal)) reasons.push("same_payment_source");
        pushMatch(result, {
          transactionId: id,
          renewalId: transientRenewalId,
          competingRenewalIds: [],
          state: "suggested",
          reasons,
          priceReview: false,
        });
      } else if (transientClaims.length > 1) {
        pushMatch(result, {
          transactionId: id,
          renewalId: null,
          competingRenewalIds: transientClaims,
          state: "suggested",
          reasons: ["competing_expense"],
          priceReview: false,
        });
      } else if (fuzzyRenewalIds.length === 1) {
        pushMatch(result, {
          transactionId: id,
          renewalId: fuzzyRenewalIds[0] || null,
          competingRenewalIds: [],
          state: "estimated",
          reasons: ["legacy_fuzzy_estimate"],
          priceReview: false,
        });
      } else {
        pushMatch(result, { transactionId: id, renewalId: null, competingRenewalIds: [], state: "unlinked", reasons: [], priceReview: false });
      }
    }
  }

  return result;
}
