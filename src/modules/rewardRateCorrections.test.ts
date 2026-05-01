import { describe, expect, it } from "vitest";

import {
  buildRewardRateCorrectionReport,
  normalizeRewardRateCorrectionReports,
  summarizeRewardRateCorrections,
} from "./rewardRateCorrections";

describe("reward rate corrections", () => {
  it("builds a private correction report with normalized rates", () => {
    const report = buildRewardRateCorrectionReport({
      cardName: " Chase Freedom Flex ",
      category: "Dining",
      merchantName: "Beanie Cafe",
      expectedRate: "3x",
      observedRate: "1x",
      catalogVersion: "2026.05.01",
      now: new Date("2026-05-01T12:00:00.000Z"),
    });

    expect(report?.cardName).toBe("Chase Freedom Flex");
    expect(report?.expectedRate).toBe(3);
    expect(report?.observedRate).toBe(1);
    expect(report?.status).toBe("queued");
  });

  it("drops invalid rows and summarizes queued reports", () => {
    const reports = normalizeRewardRateCorrectionReports([
      { cardName: "Card", category: "dining", status: "queued" },
      { cardName: "Other", category: "travel", status: "reviewed" },
      { cardName: "", category: "gas" },
    ]);

    expect(reports).toHaveLength(2);
    expect(summarizeRewardRateCorrections(reports)).toMatchObject({
      total: 2,
      queued: 1,
      reviewed: 1,
      needsReview: true,
    });
  });
});
