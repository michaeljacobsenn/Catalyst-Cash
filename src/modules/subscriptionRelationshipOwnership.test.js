import { describe, expect, it } from "vitest";

import { buildSubscriptionRelationshipOwnership } from "./subscriptionRelationshipOwnership.js";
import { transactionFingerprint } from "./renewalLedgerLinks/normalize.js";

const transaction = (id, extra = {}) => ({
  id,
  merchantName: "Streamly",
  merchantKey: "streamly",
  date: "2026-07-15",
  amount: 19.99,
  linkedCardId: "card-1",
  pending: false,
  ...extra,
});

const renewal = (id, extra = {}) => ({
  id,
  name: "Streamly",
  amount: 19.99,
  interval: 1,
  intervalUnit: "months",
  chargedToId: "card-1",
  ...extra,
});

function trackedRecord(renewalId, overrides = {}) {
  return {
    renewalId,
    mode: "confirmed_series",
    futureMatchingApproved: true,
    merchantKeys: ["streamly"],
    merchantEntityIds: [],
    cadence: { interval: 1, intervalUnit: "months", anchorDate: "2026-06-15", dayWindow: 3 },
    amountPolicy: { expectedCycleCents: 1999, behavior: "fixed", toleranceCents: 200 },
    anchors: [],
    exclusions: [],
    priceReviewDismissals: [],
    provenance: "manual",
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}

function storeWith(records) {
  return {
    schemaVersion: 1,
    matcherVersion: 1,
    byRenewalId: Object.fromEntries(records.map((record) => [record.renewalId, record])),
    updatedAt: "2026-01-01T00:00:00Z",
  };
}

describe("buildSubscriptionRelationshipOwnership", () => {
  it("owns only unambiguous linked evidence and keeps partial or excluded evidence visible", () => {
    const anchored = transaction("anchored-1");
    const excluded = transaction("excluded-1", { date: "2026-05-15" });
    const ownership = buildSubscriptionRelationshipOwnership({
      relationshipStore: storeWith([trackedRecord("renewal-1", {
        anchors: [{
          transactionId: "anchored-1",
          fingerprint: transactionFingerprint(anchored),
          state: "confirmed",
          origin: "manual",
          updatedAt: "2026-07-15T00:00:00Z",
        }],
        exclusions: [{
          transactionId: "excluded-1",
          fingerprint: transactionFingerprint(excluded),
          state: "excluded",
          origin: "manual",
          updatedAt: "2026-07-15T00:00:00Z",
        }],
      })]),
      existingRenewals: [renewal("renewal-1")],
      transactions: [anchored, excluded],
    });

    expect(ownership.ownsTransaction("anchored-1")).toBe(true);
    expect(ownership.ownsTransaction("excluded-1")).toBe(false);
    expect(ownership.suggestionIsOwned({ transactionIds: ["anchored-1", "other"] })).toBe(false);
    expect(ownership.classifySuggestion({ transactionIds: ["anchored-1", "other"] })).toMatchObject({
      state: "review",
      renewalId: "renewal-1",
      renewalName: "Streamly",
    });
    expect(ownership.classifySuggestion({ transactionIds: ["excluded-1"] })).toMatchObject({
      state: "unresolved",
    });
  });

  it("owns future charges matched by the approved rule even without anchors", () => {
    const futureCharge = transaction("future-1", { date: "2026-07-15" });
    const ownership = buildSubscriptionRelationshipOwnership({
      relationshipStore: storeWith([trackedRecord("renewal-1")]),
      existingRenewals: [renewal("renewal-1")],
      transactions: [futureCharge],
    });

    expect(ownership.ownsTransaction("future-1")).toBe(true);
    expect(ownership.suggestionIsOwned({ transactionIds: ["future-1"] })).toBe(true);
  });

  it("does not suppress candidates on merely-suggested evidence", () => {
    const driftedSource = transaction("drifted-1", { linkedCardId: "card-9" });
    const ownership = buildSubscriptionRelationshipOwnership({
      relationshipStore: storeWith([trackedRecord("renewal-1")]),
      existingRenewals: [renewal("renewal-1")],
      transactions: [driftedSource],
    });

    expect(ownership.ownsTransaction("drifted-1")).toBe(false);
    expect(ownership.suggestionIsOwned({ transactionIds: ["drifted-1"] })).toBe(false);
  });

  it("does not let an inactive expense suppress a newly recurring series", () => {
    const anchored = transaction("inactive-anchor");
    const ownership = buildSubscriptionRelationshipOwnership({
      relationshipStore: storeWith([trackedRecord("renewal-1", {
        anchors: [{
          transactionId: "inactive-anchor",
          fingerprint: transactionFingerprint(anchored),
          state: "confirmed",
          origin: "manual",
          updatedAt: "2026-07-15T00:00:00Z",
        }],
      })]),
      existingRenewals: [renewal("renewal-1", { isCancelled: true })],
      transactions: [anchored],
    });

    expect(ownership.ownsTransaction("inactive-anchor")).toBe(false);
    expect(ownership.suggestionIsOwned({ transactionIds: ["inactive-anchor"] })).toBe(false);
  });

  it("owns nothing without a relationship store", () => {
    const ownership = buildSubscriptionRelationshipOwnership({
      relationshipStore: null,
      existingRenewals: [renewal("renewal-1")],
      transactions: [transaction("charge-1")],
    });
    expect(ownership.ownedTransactionIds.size).toBe(0);
    expect(ownership.suggestionIsOwned({ transactionIds: ["charge-1"] })).toBe(false);
  });
});
