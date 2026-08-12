import { describe, expect, it } from "vitest";

import {
  buildDetectedSubscriptionCandidates,
  userFacingSubscriptionError,
} from "./useSubscriptions.js";
import { buildDemoRecurringDetectionTransactions, buildDemoScenario } from "./demoScenario.js";

const cards = [
  { id: "card_1", name: "Delta SkyMiles Gold Business", _plaidAccountId: "plaid_card_1" },
  { id: "card_2", name: "Blue Cash Preferred", _plaidAccountId: "plaid_card_2" },
];

function chatGptTxn(id, date, overrides = {}) {
  return {
    id,
    description: "OPENAI CHATGPT SUBSCRIPTION",
    amount: 20,
    date,
    linkedCardId: "card_1",
    accountId: "plaid_card_1",
    accountName: "Delta SkyMiles Gold Business",
    category: "subscription",
    ...overrides,
  };
}

describe("subscription auto-detection", () => {
  it("gives every demo phase an evidence-backed Microsoft 365 subscription to review", () => {
    const referenceDate = new Date("2026-05-20T12:00:00.000Z");
    const scenario = buildDemoScenario(referenceDate, "steady_builder");
    const candidates = buildDetectedSubscriptionCandidates({
      txns: buildDemoRecurringDetectionTransactions(referenceDate, "steady_builder"),
      existingRenewals: scenario.renewals,
      cards: scenario.cards,
      bankAccounts: scenario.bankAccounts,
    });

    expect(candidates).toEqual([
      expect.objectContaining({ name: "Microsoft", amount: 9.99, frequency: "monthly" }),
    ]);
  });

  it("keeps two same-card ChatGPT subscriptions that renew on the same day", () => {
    const candidates = buildDetectedSubscriptionCandidates({
      txns: [
        chatGptTxn("jan-a", "2026-01-05"),
        chatGptTxn("jan-b", "2026-01-05"),
        chatGptTxn("feb-a", "2026-02-05"),
        chatGptTxn("feb-b", "2026-02-05"),
      ],
      cards,
    });

    expect(candidates).toHaveLength(2);
    expect(candidates.map((candidate) => candidate.name)).toEqual([
      "Openai Chatgpt Subscription #1",
      "Openai Chatgpt Subscription #2",
    ]);
    expect(candidates.map((candidate) => candidate.nextDue)).toEqual(["2026-03-05", "2026-03-05"]);
    expect(candidates.every((candidate) => candidate.chargedToId === "card_1")).toBe(true);
  });

  it("keeps two same-card ChatGPT subscriptions that renew on different days", () => {
    const candidates = buildDetectedSubscriptionCandidates({
      txns: [
        chatGptTxn("jan-05", "2026-01-05"),
        chatGptTxn("feb-05", "2026-02-05"),
        chatGptTxn("jan-22", "2026-01-22"),
        chatGptTxn("feb-22", "2026-02-22"),
      ],
      cards,
    });

    expect(candidates).toHaveLength(2);
    expect(candidates.map((candidate) => candidate.nextDue)).toEqual(["2026-03-22", "2026-03-05"]);
    expect(candidates.map((candidate) => candidate.intervalUnit)).toEqual(["months", "months"]);
  });

  it("suggests only the untracked duplicate when one identical lane already exists", () => {
    const candidates = buildDetectedSubscriptionCandidates({
      txns: [
        chatGptTxn("jan-a", "2026-01-05"),
        chatGptTxn("jan-b", "2026-01-05"),
        chatGptTxn("feb-a", "2026-02-05"),
        chatGptTxn("feb-b", "2026-02-05"),
      ],
      existingRenewals: [
        {
          name: "Openai Chatgpt Subscription #1",
          amount: 20,
          interval: 1,
          intervalUnit: "months",
          chargedToId: "card_1",
          nextDue: "2026-03-05",
        },
      ],
      cards,
    });

    expect(candidates).toHaveLength(1);
    expect(candidates[0]?.name).toBe("Openai Chatgpt Subscription #2");
  });

  it("treats a subscription moved to a different card as one billing lane", () => {
    const candidates = buildDetectedSubscriptionCandidates({
      txns: [
        chatGptTxn("jan-card-1", "2026-01-05"),
        chatGptTxn("feb-card-2", "2026-02-05", {
          linkedCardId: "card_2",
          accountId: "plaid_card_2",
          accountName: "Blue Cash Preferred",
        }),
      ],
      cards,
    });

    expect(candidates).toHaveLength(1);
    expect(candidates[0]?.name).toBe("Openai Chatgpt Subscription");
    expect(candidates[0]?.chargedToId).toBe("card_2");
    expect(candidates[0]?.nextDue).toBe("2026-03-05");
  });

  it("downgrades a stable three-charge series to likely when its payment source changes", () => {
    const candidates = buildDetectedSubscriptionCandidates({
      txns: [
        chatGptTxn("jan-card-1", "2026-01-05"),
        chatGptTxn("feb-card-2", "2026-02-05", {
          linkedCardId: "card_2",
          accountId: "plaid_card_2",
          accountName: "Blue Cash Preferred",
        }),
        chatGptTxn("mar-card-2", "2026-03-05", {
          linkedCardId: "card_2",
          accountId: "plaid_card_2",
          accountName: "Blue Cash Preferred",
        }),
      ],
      cards,
    });

    expect(candidates).toHaveLength(1);
    expect(candidates[0]).toMatchObject({
      chargedToId: "card_2",
      matchTier: "likely",
      occurrenceCount: 3,
    });
  });

  it("does not suggest a duplicate when the tracked subscription changed cards", () => {
    const candidates = buildDetectedSubscriptionCandidates({
      txns: [
        chatGptTxn("jan-card-1", "2026-01-05"),
        chatGptTxn("feb-card-2", "2026-02-05", {
          linkedCardId: "card_2",
          accountId: "plaid_card_2",
          accountName: "Blue Cash Preferred",
        }),
      ],
      existingRenewals: [
        {
          name: "Openai Chatgpt Subscription",
          amount: 20,
          interval: 1,
          intervalUnit: "months",
          chargedToId: "card_1",
          nextDue: "2026-03-05",
        },
      ],
      cards,
    });

    expect(candidates).toHaveLength(0);
  });

  it("does not let legacy dismissed ids suppress fresh linked transaction suggestions", () => {
    const firstScan = buildDetectedSubscriptionCandidates({
      txns: [
        chatGptTxn("jan-card-1", "2026-01-05"),
        chatGptTxn("feb-card-1", "2026-02-05"),
      ],
      cards,
    });
    expect(firstScan).toHaveLength(1);

    const legacyDismissedIds = new Set([firstScan[0]?.id]);
    const freshScan = buildDetectedSubscriptionCandidates({
      txns: [
        chatGptTxn("fresh-jan-card-1", "2026-01-05", { accountId: "fresh_plaid_card_1" }),
        chatGptTxn("fresh-feb-card-1", "2026-02-05", { accountId: "fresh_plaid_card_1" }),
      ],
      cards,
      dismissedIds: legacyDismissedIds,
    });

    expect(freshScan).toHaveLength(1);
    expect(freshScan[0]?.name).toBe("Openai Chatgpt Subscription");
  });

  it("keeps exact dismissed transaction lanes hidden until new linked transaction data appears", () => {
    const txns = [
      chatGptTxn("jan-card-1", "2026-01-05"),
      chatGptTxn("feb-card-1", "2026-02-05"),
    ];
    const firstScan = buildDetectedSubscriptionCandidates({ txns, cards });
    expect(firstScan).toHaveLength(1);

    const dismissedIds = new Set([firstScan[0]?.dismissalKey]);
    expect(buildDetectedSubscriptionCandidates({ txns, cards, dismissedIds })).toHaveLength(0);

    const relinkedScan = buildDetectedSubscriptionCandidates({
      txns: [
        chatGptTxn("new-jan-card-1", "2026-01-05", { accountId: "new_plaid_card_1" }),
        chatGptTxn("new-feb-card-1", "2026-02-05", { accountId: "new_plaid_card_1" }),
      ],
      cards,
      dismissedIds,
    });
    expect(relinkedScan).toHaveLength(1);
  });

  it("keeps simultaneous subscriptions on different cards when both charge in each cycle", () => {
    const candidates = buildDetectedSubscriptionCandidates({
      txns: [
        chatGptTxn("jan-a-card-1", "2026-01-05"),
        chatGptTxn("jan-b-card-2", "2026-01-05", {
          linkedCardId: "card_2",
          accountId: "plaid_card_2",
          accountName: "Blue Cash Preferred",
        }),
        chatGptTxn("feb-a-card-1", "2026-02-05"),
        chatGptTxn("feb-b-card-2", "2026-02-05", {
          linkedCardId: "card_2",
          accountId: "plaid_card_2",
          accountName: "Blue Cash Preferred",
        }),
      ],
      cards,
    });

    expect(candidates).toHaveLength(2);
    expect(candidates.map((candidate) => candidate.name)).toEqual([
      "Openai Chatgpt Subscription #1",
      "Openai Chatgpt Subscription #2",
    ]);
  });

  it("does not suggest one-off expenses that only look like subscriptions once", () => {
    const candidates = buildDetectedSubscriptionCandidates({
      txns: [
        chatGptTxn("one-off", "2026-02-05", {
          description: "OPENAI CHATGPT ONE TIME CREDIT PACK",
          category: "subscription",
        }),
      ],
      cards,
    });

    expect(candidates).toHaveLength(0);
  });

  it("does not suggest repeated one-time packs or order-like charges as subscriptions", () => {
    const candidates = buildDetectedSubscriptionCandidates({
      txns: [
        chatGptTxn("pack-jan", "2026-01-05", {
          description: "OPENAI CHATGPT ONE TIME CREDIT PACK",
          category: "subscription",
        }),
        chatGptTxn("pack-feb", "2026-02-05", {
          description: "OPENAI CHATGPT ONE TIME CREDIT PACK",
          category: "subscription",
        }),
        {
          id: "ticket-jan",
          description: "TICKETMASTER EVENT TICKET ORDER #123456",
          amount: 84.5,
          date: "2026-01-12",
          category: "subscription",
        },
        {
          id: "ticket-feb",
          description: "TICKETMASTER EVENT TICKET ORDER #234567",
          amount: 84.5,
          date: "2026-02-12",
          category: "subscription",
        },
      ],
      cards,
    });

    expect(candidates).toHaveLength(0);
  });

  it("surfaces BNPL installments with fixed pay-in-4 metadata", () => {
    const candidates = buildDetectedSubscriptionCandidates({
      txns: [
        chatGptTxn("affirm-1", "2026-01-01", { description: "AFFIRM PAY IN 4", amount: 50 }),
        chatGptTxn("affirm-2", "2026-01-15", { description: "AFFIRM PAY IN 4", amount: 50 }),
      ],
      cards,
    });

    expect(candidates).toHaveLength(1);
    expect(candidates[0]).toMatchObject({
      evidenceLevel: "probable_bnpl",
      totalInstallmentCount: 4,
      completedInstallmentCount: 2,
      remainingInstallmentCount: 2,
      remainingAmountCents: 10000,
      expectedEndDate: "2026-02-12",
    });
  });

  it("does not drop clear recurring merchants just because the descriptor says payment", () => {
    const candidates = buildDetectedSubscriptionCandidates({
      txns: [
        {
          id: "geico-jan",
          description: "GEICO AUTO PAYMENT",
          amount: 128,
          date: "2026-01-08",
          category: "insurance",
        },
        {
          id: "geico-feb",
          description: "GEICO AUTO PAYMENT",
          amount: 128,
          date: "2026-02-08",
          category: "insurance",
        },
      ],
    });

    expect(candidates).toHaveLength(1);
    expect(candidates[0]).toMatchObject({
      name: "Geico Auto Payment",
      category: "insurance",
      nextDue: "2026-03-08",
    });
  });

  it("maps detected utilities to housing instead of subscriptions", () => {
    const candidates = buildDetectedSubscriptionCandidates({
      txns: [
        {
          id: "xfinity-jan",
          description: "XFINITY INTERNET AUTOPAY",
          amount: 82,
          date: "2026-01-12",
          category: "subscription",
        },
        {
          id: "xfinity-feb",
          description: "XFINITY INTERNET AUTOPAY",
          amount: 82,
          date: "2026-02-12",
          category: "subscription",
        },
      ],
    });

    expect(candidates).toHaveLength(1);
    expect(candidates[0]).toMatchObject({
      name: "Xfinity Internet Autopay",
      category: "housing",
    });
  });

  it("maps stable transportation charges to transport", () => {
    const candidates = buildDetectedSubscriptionCandidates({
      txns: [
        {
          id: "ezpass-jan",
          description: "EZPASS REBILL",
          amount: 52.5,
          date: "2026-01-04",
          category: "TRANSPORTATION",
          subcategory: "TOLLS_AND_BRIDGES",
        },
        {
          id: "ezpass-feb",
          description: "EZPASS REBILL",
          amount: 52.5,
          date: "2026-02-04",
          category: "TRANSPORTATION",
          subcategory: "TOLLS_AND_BRIDGES",
        },
      ],
    });

    expect(candidates).toHaveLength(1);
    expect(candidates[0]?.category).toBe("transport");
  });

  it("maps fitness and health renewals to medical", () => {
    const candidates = buildDetectedSubscriptionCandidates({
      txns: [
        {
          id: "planet-jan",
          description: "PLANET FITNESS CLUB FEE",
          amount: 24.99,
          date: "2026-01-20",
          category: "PERSONAL_CARE",
          subcategory: "GYMS_AND_FITNESS_CENTERS",
        },
        {
          id: "planet-feb",
          description: "PLANET FITNESS CLUB FEE",
          amount: 24.99,
          date: "2026-02-20",
          category: "PERSONAL_CARE",
          subcategory: "GYMS_AND_FITNESS_CENTERS",
        },
      ],
    });

    expect(candidates).toHaveLength(1);
    expect(candidates[0]?.category).toBe("medical");
  });

  it("does not resuggest a deleted detected renewal", () => {
    const deletedRenewalKeys = new Set([
      "merchant:openai chatgpt subscription|amount:2000",
    ]);

    const candidates = buildDetectedSubscriptionCandidates({
      txns: [
        chatGptTxn("jan", "2026-01-05"),
        chatGptTxn("feb", "2026-02-05"),
      ],
      cards,
      deletedRenewalKeys,
    });

    expect(candidates).toHaveLength(0);
  });

  it("detects a recurring merchant that is not in the curated keyword list", () => {
    const candidates = buildDetectedSubscriptionCandidates({
      txns: [
        {
          id: "acme-jan",
          description: "ACME ROBOTICS CLOUD",
          amount: 42,
          date: "2026-01-09",
          category: "general services",
        },
        {
          id: "acme-feb",
          description: "ACME ROBOTICS CLOUD",
          amount: 42,
          date: "2026-02-09",
          category: "general services",
        },
        {
          id: "acme-mar",
          description: "ACME ROBOTICS CLOUD",
          amount: 42,
          date: "2026-03-09",
          category: "general services",
        },
      ],
    });

    expect(candidates).toHaveLength(1);
    expect(candidates[0]).toMatchObject({
      name: "Acme Robotics Cloud",
      intervalUnit: "months",
      amount: 42,
    });
  });

  it("never labels finite BNPL installments as a strong recurring match", () => {
    const candidates = buildDetectedSubscriptionCandidates({
      txns: [
        chatGptTxn("affirm-1", "2026-01-01", { description: "AFFIRM PAY IN 4", amount: 50 }),
        chatGptTxn("affirm-2", "2026-01-15", { description: "AFFIRM PAY IN 4", amount: 50 }),
        chatGptTxn("affirm-3", "2026-01-29", { description: "AFFIRM PAY IN 4", amount: 50 }),
      ],
      cards,
    });

    expect(candidates).toHaveLength(1);
    expect(candidates[0]).toMatchObject({
      evidenceLevel: "probable_bnpl",
      broadCategory: "installments",
      matchTier: "likely",
    });
  });

  it("redacts raw subscription scan errors", () => {
    expect(userFacingSubscriptionError("renewal-ledger-links-v1 storage failed"))
      .toBe("Catalyst could not finish subscription suggestions. Try again.");
    expect(userFacingSubscriptionError(new Error("Native Preferences failed")))
      .toBe("Catalyst could not finish subscription suggestions. Try again.");
    expect(userFacingSubscriptionError(null)).toBeNull();
  });
});
