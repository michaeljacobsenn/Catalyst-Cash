import { describe, expect, it } from "vitest";

import {
  applyChallengeCompletion,
  getWeekKey,
  normalizeChallengeStats,
  revertChallengeCompletion,
  type WeeklyChallenge,
} from "./WeeklyChallenges.js";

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

  it("increments and reverses completion math without allowing negative counters", () => {
    const challenge: WeeklyChallenge = {
      id: "no_sub",
      emoji: "📵",
      title: "Review one subscription",
      desc: "Review it.",
      difficulty: "easy",
      points: 30,
      week: "2026-W01",
      completed: false,
    };
    const before = { totalCompleted: 4, streak: 4, totalPoints: 120, lastWeek: "2025-W52" };
    const after = applyChallengeCompletion(before, challenge);

    expect(after).toEqual({ totalCompleted: 5, streak: 5, totalPoints: 150, lastWeek: "2026-W01" });
    expect(revertChallengeCompletion(after, { ...challenge, completed: true })).toEqual(before);
    expect(revertChallengeCompletion(
      { totalCompleted: 0, streak: 0, totalPoints: 0, lastWeek: "2026-W01" },
      { ...challenge, completed: true },
    )).toEqual({ totalCompleted: 0, streak: 0, totalPoints: 0, lastWeek: "" });
  });
});
