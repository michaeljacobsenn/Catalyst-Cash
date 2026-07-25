import { describe, expect, it } from "vitest";

import { transactionFingerprint } from "./renewalLedgerLinks/normalize.js";
import { buildDetectedSubscriptionCandidates } from "./useSubscriptions.js";

const cards = [{ id: "card-1", name: "Everyday Card" }];
const renewals = [{
  id: "renewal-1",
  name: "Openai Chatgpt Subscription",
  amount: 20,
  interval: 1,
  intervalUnit: "months",
  chargedToId: "card-1",
  nextDue: "2026-03-05",
}];

function transaction(id, date) {
  return {
    id,
    description: "OPENAI CHATGPT SUBSCRIPTION",
    merchantKey: "openai_chatgpt_subscription",
    amount: 20,
    date,
    linkedCardId: "card-1",
    category: "subscription",
    pending: false,
  };
}

function decision(row, state) {
  return {
    transactionId: row.id,
    fingerprint: transactionFingerprint(row),
    state,
    origin: "manual",
    updatedAt: "2026-02-06T00:00:00Z",
  };
}

function store({ anchors = [], exclusions = [] } = {}) {
  return {
    schemaVersion: 1,
    matcherVersion: 1,
    updatedAt: "2026-02-06T00:00:00Z",
    byRenewalId: {
      "renewal-1": {
        renewalId: "renewal-1",
        mode: "manual_only",
        futureMatchingApproved: false,
        merchantKeys: ["openai_chatgpt_subscription"],
        merchantEntityIds: [],
        cadence: { interval: 1, intervalUnit: "months", anchorDate: "2026-02-05", dayWindow: 3 },
        amountPolicy: { expectedCycleCents: 2000, behavior: "fixed", toleranceCents: 300 },
        anchors,
        exclusions,
        priceReviewDismissals: [],
        provenance: "manual",
        createdAt: "2026-02-06T00:00:00Z",
        updatedAt: "2026-02-06T00:00:00Z",
      },
    },
  };
}

describe("subscription detection relationship deduplication", () => {
  const january = transaction("jan", "2026-01-05");
  const february = transaction("feb", "2026-02-05");
  const transactions = [january, february];

  it("keeps a partially owned series visible and explains the existing link", () => {
    const candidates = buildDetectedSubscriptionCandidates({
      txns: transactions,
      existingRenewals: renewals,
      cards,
      relationshipStore: store({ anchors: [decision(january, "confirmed")] }),
    });

    expect(candidates).toHaveLength(1);
    expect(candidates[0]?.relationshipReview).toMatchObject({
      renewalId: "renewal-1",
      renewalName: "Openai Chatgpt Subscription",
      state: "review",
    });
  });

  it("suppresses a duplicate only when every evidence charge belongs to one active expense", () => {
    const candidates = buildDetectedSubscriptionCandidates({
      txns: transactions,
      existingRenewals: renewals,
      cards,
      relationshipStore: store({
        anchors: [decision(january, "confirmed"), decision(february, "confirmed")],
      }),
    });

    expect(candidates).toEqual([]);
  });

  it("does not treat an explicit exclusion as ownership", () => {
    const candidates = buildDetectedSubscriptionCandidates({
      txns: transactions,
      existingRenewals: renewals,
      cards,
      relationshipStore: store({ exclusions: [decision(january, "excluded")] }),
    });

    expect(candidates).toHaveLength(1);
    expect(candidates[0]?.relationshipReview).toMatchObject({
      state: "review",
      reasons: ["relationship_conflict"],
    });
  });
});
