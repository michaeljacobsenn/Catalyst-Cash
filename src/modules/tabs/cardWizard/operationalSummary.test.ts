import { afterEach, describe, expect, it, vi } from "vitest";

import { buildRewardsOperationalSummary } from "./operationalSummary.js";

describe("card wizard operational summary", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("counts active signup bonuses and picks the next future deadline", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-06-12T12:00:00Z"));

    expect(
      buildRewardsOperationalSummary({
        signupBonuses: [
          { id: "expired", cardId: "card-1", amount: 200, spendRequirement: 1000, endDate: "2026-06-01" },
          { id: "later", cardId: "card-2", amount: 300, spendRequirement: 2000, endDate: "2026-08-01" },
          { id: "next", cardId: "card-3", amount: 400, spendRequirement: 3000, endDate: "2026-07-01" },
        ],
      })
    ).toEqual([
      { label: "Active bonuses", value: "2", detail: "offers tracked" },
      { label: "Active offers", value: "0", detail: "card offers" },
      { label: "Next deadline", value: "07-01-2026", detail: "welcome offer" },
    ]);
  });

  it("counts only actionable active offers", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-06-12T12:00:00Z"));

    expect(
      buildRewardsOperationalSummary({
        activeOffers: [
          { id: "active", cardId: "card-1", merchantName: "Target", startsAt: "2026-06-01", expiresAt: "2026-07-01" },
          { id: "expired", cardId: "card-1", merchantName: "Coffee", startsAt: "2026-05-01", expiresAt: "2026-06-01" },
        ],
      })[1]
    ).toEqual({ label: "Active offers", value: "1", detail: "card offer" });
  });
});
