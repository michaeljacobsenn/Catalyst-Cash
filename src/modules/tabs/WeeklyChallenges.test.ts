import { describe, expect, it } from "vitest";

import { getWeekKey, normalizeChallengeStats } from "./WeeklyChallenges.js";

describe("WeeklyChallenges math", () => {
  it("handles ISO week boundaries", () => {
    expect(getWeekKey(new Date(2024, 11, 30))).toBe("2025-W01");
    expect(getWeekKey(new Date(2025, 0, 5))).toBe("2025-W01");
  });

  it("normalizes persisted counters and week keys", () => {
    expect(normalizeChallengeStats({
      totalCompleted: "12",
      streak: Number.POSITIVE_INFINITY,
      totalPoints: -40,
      lastWeek: "2026-W54",
    })).toEqual({
      totalCompleted: 12,
      streak: 0,
      totalPoints: 0,
      lastWeek: "",
    });
  });

  it("caps counters that could overflow the interface", () => {
    expect(normalizeChallengeStats({ totalCompleted: Number.MAX_SAFE_INTEGER }).totalCompleted).toBe(999_999);
  });
});
