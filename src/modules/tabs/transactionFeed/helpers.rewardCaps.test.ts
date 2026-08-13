import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { REWARDS_CATALOG } from "../../rewardsCatalog.js";
import { buildRewardComparison, estimateRewardCapUsage } from "./helpers";

const SHARED_CAP_CARD_NAME = "Synthetic Annual Shared Cap";
const FLAT_CARD_NAME = "Synthetic Flat Baseline";

const sharedCapCard = {
  id: "shared-cap-card",
  name: SHARED_CAP_CARD_NAME,
  institution: "Test Issuer",
};
const flatCard = {
  id: "flat-card",
  name: FLAT_CARD_NAME,
  institution: "Test Issuer",
};

beforeEach(() => {
  REWARDS_CATALOG[SHARED_CAP_CARD_NAME] = {
    currency: "CASH",
    dining: 1,
    groceries: 1,
    "catch-all": 1,
    caps: {
      shared: { amount: 1_000, period: "year" },
    },
    bonusRules: [
      { categories: ["dining"], multiplier: 5, capKey: "shared" },
      { categories: ["groceries"], multiplier: 5, capKey: "shared" },
    ],
  };
  REWARDS_CATALOG[FLAT_CARD_NAME] = {
    currency: "CASH",
    dining: 2,
    groceries: 2,
    "catch-all": 2,
  };
});

afterEach(() => {
  delete REWARDS_CATALOG[SHARED_CAP_CARD_NAME];
  delete REWARDS_CATALOG[FLAT_CARD_NAME];
});

describe("annual shared reward-cap safety", () => {
  it("includes spend from earlier in the calendar year and excludes the prior year", () => {
    const usage = estimateRewardCapUsage(
      [sharedCapCard] as never[],
      [
        { date: "2026-01-10", amount: 600, category: "dining", linkedCardId: sharedCapCard.id },
        { date: "2026-02-10", amount: 400, category: "dining", linkedCardId: sharedCapCard.id },
        { date: "2025-12-31", amount: 900, category: "dining", linkedCardId: sharedCapCard.id },
      ],
      new Date("2026-07-25T12:00:00.000Z"),
      { evidenceMode: "manual-preview" }
    );

    expect(usage).toEqual({
      [sharedCapCard.id]: { shared: 1_000 },
    });
  });

  it("does not let future spend contaminate a historical cap estimate", () => {
    const usage = estimateRewardCapUsage(
      [sharedCapCard] as never[],
      [
        { date: "2026-07-25T23:59:59Z", amount: 600, category: "dining", linkedCardId: sharedCapCard.id },
        { date: "2026-08-01", amount: 1_000, category: "groceries", linkedCardId: sharedCapCard.id },
      ],
      new Date("2026-07-25T12:00:00.000Z"),
      { evidenceMode: "manual-preview" }
    );

    expect(usage).toEqual({
      [sharedCapCard.id]: { shared: 600 },
    });
  });

  it("aggregates every eligible category into one shared cap bucket", () => {
    const usage = estimateRewardCapUsage(
      [sharedCapCard] as never[],
      [
        { date: "2026-03-10", amount: 400, category: "dining", linkedCardId: sharedCapCard.id },
        { date: "2026-04-10", amount: 600, category: "groceries", linkedCardId: sharedCapCard.id },
      ],
      new Date("2026-07-25T12:00:00.000Z"),
      { evidenceMode: "manual-preview" }
    );

    expect(usage[sharedCapCard.id]).toEqual({ shared: 1_000 });
    expect(usage[sharedCapCard.id]).not.toHaveProperty("dining");
    expect(usage[sharedCapCard.id]).not.toHaveProperty("groceries");
  });

  it("uses the capped card's baseline rate when explaining a wrong-card purchase", () => {
    const comparison = buildRewardComparison(
      {
        id: "txn-wrong-card",
        date: "2026-07-25",
        amount: 100,
        category: "dining",
        linkedCardId: sharedCapCard.id,
      },
      [sharedCapCard, flatCard] as never[],
      undefined,
      {
        evidenceMode: "manual-preview",
        evidenceReferenceDate: "2026-07-25T12:00:00.000Z",
        usedCaps: {
          [sharedCapCard.id]: { shared: 1_000 },
        },
      }
    );

    expect(comparison).toMatchObject({
      usedCard: { id: sharedCapCard.id },
      bestCard: { id: flatCard.id },
      actualYield: 1,
      optimalYield: 2,
      incrementalRewardValue: 1,
      evidenceMode: "manual-preview",
    });
  });

  it("keeps manual cap previews available while automatic guidance remains fail-closed", () => {
    const transaction = {
      id: "txn-manual-only",
      date: "2026-07-25",
      amount: 100,
      category: "dining",
      linkedCardId: sharedCapCard.id,
    };
    const cards = [sharedCapCard, flatCard] as never[];

    expect(buildRewardComparison(transaction, cards, undefined, {
      evidenceReferenceDate: "2026-07-25T12:00:00.000Z",
      usedCaps: { [sharedCapCard.id]: { shared: 1_000 } },
    })).toBeNull();

    expect(buildRewardComparison(transaction, cards, undefined, {
      evidenceMode: "manual-preview",
      evidenceReferenceDate: "2026-07-25T12:00:00.000Z",
      usedCaps: { [sharedCapCard.id]: { shared: 1_000 } },
    })?.bestCard.id).toBe(flatCard.id);
  });

  it("does not manufacture automatic cap usage from incomplete category evidence", () => {
    const transactions = [{
      id: "txn-incomplete-evidence",
      date: "2026-05-10",
      amount: 250,
      category: "dining",
      linkedCardId: sharedCapCard.id,
    }];

    expect(estimateRewardCapUsage(
      [sharedCapCard] as never[],
      transactions,
      new Date("2026-07-25T12:00:00.000Z")
    )).toEqual({});

    expect(estimateRewardCapUsage(
      [sharedCapCard] as never[],
      transactions,
      new Date("2026-07-25T12:00:00.000Z"),
      { evidenceMode: "manual-preview" }
    )).toEqual({
      [sharedCapCard.id]: { shared: 250 },
    });
  });
});
