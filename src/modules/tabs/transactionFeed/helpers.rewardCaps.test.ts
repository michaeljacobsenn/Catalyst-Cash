import { describe, expect, it } from "vitest";

import { injectOTACatalog } from "../../rewardsCatalog.js";
import { estimateRewardCapUsage } from "./helpers";

describe("shared reward cap transaction usage", () => {
  it("aggregates direct and portal flight spend by cap key within the annual window", () => {
    const cardName = "Synthetic Shared Flight Cap";
    injectOTACatalog({
      [cardName]: {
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
      },
    });

    const spendMap = estimateRewardCapUsage(
      [{ id: "platinum", name: cardName }] as never[],
      [
        { date: "2026-02-10", amount: 200, category: "travel", merchantName: "Delta Air Lines", linkedCardId: "platinum" },
        { date: "2026-03-10", amount: 300, category: "travel", merchantName: "Amex Travel", merchantMcc: 4511, linkedCardId: "platinum" },
        { date: "2025-12-31", amount: 400, category: "travel", merchantName: "Delta Air Lines", linkedCardId: "platinum" },
        { date: "2026-04-10", amount: 500, category: "travel", merchantName: "Amex Travel", merchantMcc: 7011, linkedCardId: "platinum" },
        { date: "2026-05-10", amount: 600, category: "travel", merchantName: "Hilton Garden Inn", merchantMcc: 7011, linkedCardId: "platinum" },
      ],
      new Date("2026-07-25T12:00:00")
    );

    expect(spendMap).toEqual({
      platinum: {
        "platinum-flight-5x": 500,
      },
    });
  });
});
