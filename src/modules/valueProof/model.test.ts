import { describe, expect, it } from "vitest";
import type { Card as PortfolioCard } from "../../types/index.js";
import type { TransactionRecord } from "../tabs/transactionFeed/types";
import { buildValueProof } from "./model";

const citiDoubleCash: PortfolioCard = {
  id: "card-citi",
  institution: "Citi",
  name: "Citi Double Cash Credit Card",
};

const chaseFreedom: PortfolioCard = {
  id: "card-chase",
  institution: "Chase",
  name: "Chase Freedom Unlimited",
};

function txn(overrides: Partial<TransactionRecord>): TransactionRecord {
  return {
    id: "txn-1",
    date: "2026-03-10",
    amount: 100,
    category: "catch-all",
    description: "Purchase",
    linkedCardId: "card-citi",
    ...overrides,
  };
}

describe("value proof model", () => {
  it("returns an empty result for fresh installs", () => {
    const result = buildValueProof({ referenceDate: "2026-06-11", period: "ytd" });
    expect(result.totalFoundCents).toBe(0);
    expect(result.totalMissedCents).toBe(0);
    expect(result.foundLines).toEqual([]);
  });

  it("excludes demo data instead of counting it", () => {
    const result = buildValueProof({
      excludeDemo: true,
      period: "ytd",
      referenceDate: "2026-06-11",
      cards: [citiDoubleCash],
      transactions: [txn({ amount: 100 })],
    });

    expect(result.excludedDemo).toBe(true);
    expect(result.totalFoundCents).toBe(0);
  });

  it("counts realized known-card rewards in cents and rounds conservatively", () => {
    const result = buildValueProof({
      period: "ytd",
      referenceDate: "2026-06-11",
      cards: [citiDoubleCash],
      transactions: [txn({ amount: 12.345, linkedCardId: "card-citi" })],
    });

    expect(result.totalFoundCents).toBe(37);
    expect(result.components.find((component) => component.component === "realized_rewards")?.foundCents).toBe(37);
  });

  it("keeps missed rewards separate from found value", () => {
    const result = buildValueProof({
      period: "ytd",
      referenceDate: "2026-06-11",
      cards: [chaseFreedom, citiDoubleCash],
      transactions: [txn({ linkedCardId: "card-chase", amount: 100 })],
    });

    expect(result.totalFoundCents).toBe(225);
    expect(result.totalMissedCents).toBe(75);
    expect(result.foundLines).toHaveLength(1);
    expect(result.missedLines).toHaveLength(1);
  });

  it("counts only completed signup bonus archive entries inside the selected period", () => {
    const result = buildValueProof({
      period: "ytd",
      referenceDate: "2026-06-11",
      signupBonusArchive: [
        { status: "completed", rewardValue: 250, cardName: "Travel Card", completedAt: "2026-02-01T12:00:00Z" },
        { status: "expired", rewardValue: 300, cardName: "Expired Card", archivedAt: "2026-02-01T12:00:00Z" },
        { status: "completed", rewardValue: 500, cardName: "Old Card", completedAt: "2025-12-31T12:00:00Z" },
      ],
    });

    expect(result.totalFoundCents).toBe(25000);
    expect(result.components.find((component) => component.component === "signup_bonus")?.foundCents).toBe(25000);
  });

  it("counts parseable renewal tombstones once for all-time only", () => {
    const allTime = buildValueProof({
      period: "all_time",
      referenceDate: "2026-06-11",
      deletedRenewalKeys: [
        "merchant:hulu|amount:1899",
        "merchant:hulu|amount:1899|cadence:1:months",
        "id:ren-1",
      ],
    });
    const ytd = buildValueProof({
      period: "ytd",
      referenceDate: "2026-06-11",
      deletedRenewalKeys: ["merchant:hulu|amount:1899"],
    });

    expect(allTime.totalFoundCents).toBe(1899);
    expect(ytd.totalFoundCents).toBe(0);
  });

  it("counts explicit savings outcome deltas without counting negative or zero deltas", () => {
    const result = buildValueProof({
      period: "ytd",
      referenceDate: "2026-06-11",
      explicitSavingsOutcomes: [
        { kind: "renewal", beforeCents: 2500, afterCents: 1000, ts: "2026-04-01T00:00:00Z", renewalId: "ren-1" },
        { kind: "renewal", beforeCents: 1000, afterCents: 1000, ts: "2026-04-02T00:00:00Z", renewalId: "ren-2" },
        { kind: "renewal", beforeCents: 500, afterCents: 1000, ts: "2026-04-03T00:00:00Z", renewalId: "ren-3" },
      ],
    });

    expect(result.totalFoundCents).toBe(1500);
  });
});
