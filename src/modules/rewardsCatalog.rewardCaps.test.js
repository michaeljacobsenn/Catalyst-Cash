import { afterEach, describe, expect, it } from "vitest";

import { REWARDS_CATALOG, rankOptimalCards } from "./rewardsCatalog.js";

const SYNTHETIC_CARD_NAME = "Synthetic Platinum Flight Cap";

afterEach(() => {
  delete REWARDS_CATALOG[SYNTHETIC_CARD_NAME];
});

describe("shared annual reward cap ranking", () => {
  it("honors a $500,000 flight cap at every purchase boundary and booking channel", () => {
    const card = { id: "synthetic-platinum", name: SYNTHETIC_CARD_NAME };
    REWARDS_CATALOG[SYNTHETIC_CARD_NAME] = {
      currency: "AMEX_MR",
      travel: 1,
      "catch-all": 1,
      caps: {
        "platinum-flight-5x": { amount: 500_000, period: "year" },
      },
      bonusRules: [
        { merchantBrands: ["delta"], multiplier: 5, capKey: "platinum-flight-5x" },
        { merchantBrands: ["amex_travel"], mccs: [4511], multiplier: 5, capKey: "platinum-flight-5x" },
        { merchantBrands: ["amex_travel"], mccs: [7011], multiplier: 5 },
      ],
    };

    const rankFlight = (used, spend, merchantName = "Delta Air Lines", merchantMcc) =>
      rankOptimalCards([card], "travel", {}, {
        evidenceMode: "manual-preview",
        merchantName,
        merchantMcc,
        spendAmount: spend,
        usedCaps: {
          [card.id]: { "platinum-flight-5x": used },
        },
      })?.[0];

    expect(rankFlight(499_800, 100)).toMatchObject({ effectiveYield: 7.5, rewardCap: 500_000 });
    expect(rankFlight(499_900, 100)).toMatchObject({ effectiveYield: 7.5, rewardCap: 500_000 });
    expect(rankFlight(499_900, 200)).toMatchObject({ effectiveYield: 4.5, rewardCap: 500_000 });
    expect(rankFlight(500_000, 100)).toMatchObject({ effectiveYield: 1.5, rewardCap: 500_000 });
    expect(rankFlight(500_100, 100)).toMatchObject({ effectiveYield: 1.5, rewardCap: 500_000 });
    expect(rankFlight(499_900, 200, "Amex Travel", 4511)).toMatchObject({
      effectiveYield: 4.5,
      capKey: "platinum-flight-5x",
    });
    expect(rankFlight(500_000, 100, "Amex Travel", 7011)).toMatchObject({
      effectiveYield: 7.5,
      rewardCap: null,
    });
    expect(rankFlight(500_000, 100, "Hilton Garden Inn", 7011)).toMatchObject({
      effectiveYield: 1.5,
      rewardCap: null,
    });
  });
});
