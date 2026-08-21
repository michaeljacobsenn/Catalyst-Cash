import { describe, expect, it } from "vitest";

import {
  addCalendarMonthsClamped,
  buildTaskChainReminderSchedule,
  deriveTaskChainTimeline,
  getTaskChainStatus,
  type TaskChainQualification,
} from "./cardIncentiveTaskChain.js";

const QUALIFICATION: TaskChainQualification = {
  completionWindow: { months: 3 },
  tasks: [
    {
      id: "enroll-autopay",
      dueOffsetMonths: 3,
    },
    {
      id: "remain-enrolled",
      dependsOn: "enroll-autopay",
      waitAfterDependencyDays: 90,
    },
  ],
  postingWindowDays: { minimum: 42, maximum: 56 },
};

describe("card incentive task-chain dates and reminders", () => {
  it("uses calendar months with end-of-month clamping instead of guessing 90 days", () => {
    expect(addCalendarMonthsClamped("2026-01-31", 3)).toBe("2026-04-30");
    expect(addCalendarMonthsClamped("2024-11-30", 3)).toBe("2025-02-28");

    const timeline = deriveTaskChainTimeline({
      accountOpenedAt: "2026-01-31",
      qualification: QUALIFICATION,
    });
    expect(timeline).toMatchObject({
      enrollmentDeadlineAt: "2026-04-30",
      enrolledAt: null,
      holdEndsAt: null,
    });
  });

  it("derives the 90-day hold and 6-to-8-week posting window from actual enrollment", () => {
    const timeline = deriveTaskChainTimeline({
      accountOpenedAt: "2026-01-31",
      qualification: QUALIFICATION,
      taskProgress: [
        { taskId: "enroll-autopay", completedAt: "2026-04-15" },
        { taskId: "remain-enrolled", completedAt: "2026-07-14" },
      ],
    });

    expect(timeline).toMatchObject({
      enrollmentDeadlineAt: "2026-04-30",
      enrolledAt: "2026-04-15",
      holdEndsAt: "2026-07-14",
      holdConfirmedAt: "2026-07-14",
      postingEarliestAt: "2026-08-25",
      postingLatestAt: "2026-09-08",
    });
  });

  it("handles each deadline boundary without realizing the reward", () => {
    const beforeEnrollment = deriveTaskChainTimeline({
      accountOpenedAt: "2026-01-31",
      qualification: QUALIFICATION,
    });
    expect(beforeEnrollment).toBeTruthy();
    if (!beforeEnrollment) throw new Error("Expected enrollment timeline");
    expect(getTaskChainStatus(beforeEnrollment, "action_required", "2026-04-30")).toBe(
      "action_required"
    );
    expect(getTaskChainStatus(beforeEnrollment, "action_required", "2026-05-01")).toBe(
      "missed"
    );
    expect(getTaskChainStatus(
      beforeEnrollment,
      "action_required",
      new Date(2026, 3, 30, 23, 30)
    )).toBe("action_required");

    const holding = deriveTaskChainTimeline({
      accountOpenedAt: "2026-01-31",
      qualification: QUALIFICATION,
      taskProgress: [{ taskId: "enroll-autopay", completedAt: "2026-04-15" }],
    });
    expect(holding).toBeTruthy();
    if (!holding) throw new Error("Expected holding timeline");
    expect(getTaskChainStatus(holding, "holding", "2026-07-13")).toBe("holding");
    expect(getTaskChainStatus(holding, "holding", "2026-07-14")).toBe("action_required");

    const completed = deriveTaskChainTimeline({
      accountOpenedAt: "2026-01-31",
      qualification: QUALIFICATION,
      taskProgress: [
        { taskId: "enroll-autopay", completedAt: "2026-04-15" },
        { taskId: "remain-enrolled", completedAt: "2026-07-14" },
      ],
    });
    if (!completed) throw new Error("Expected completed timeline");
    expect(getTaskChainStatus(completed, "awaiting_post", "2026-07-14")).toBe(
      "awaiting_post"
    );
  });

  it("schedules 14, 7, and 1-day deadline nudges, then hold and posting checks", () => {
    const initial = deriveTaskChainTimeline({
      accountOpenedAt: "2026-01-31",
      qualification: QUALIFICATION,
    });
    if (!initial) throw new Error("Expected initial reminder timeline");
    expect(buildTaskChainReminderSchedule({
      timeline: initial,
      referenceDate: "2026-04-01T00:00:00Z",
    }).map((reminder) => [reminder.key, reminder.at])).toEqual([
      ["deadline_14d", "2026-04-16T09:00:00"],
      ["deadline_7d", "2026-04-23T09:00:00"],
      ["deadline_1d", "2026-04-29T09:00:00"],
    ]);

    const holding = deriveTaskChainTimeline({
      accountOpenedAt: "2026-01-31",
      qualification: QUALIFICATION,
      taskProgress: [{ taskId: "enroll-autopay", completedAt: "2026-04-15" }],
    });
    if (!holding) throw new Error("Expected holding reminder timeline");
    expect(buildTaskChainReminderSchedule({
      timeline: holding,
      referenceDate: "2026-06-01T00:00:00Z",
    }).map((reminder) => [reminder.key, reminder.at])).toEqual([
      ["hold_complete", "2026-07-14T09:00:00"],
    ]);

    const completed = deriveTaskChainTimeline({
      accountOpenedAt: "2026-01-31",
      qualification: QUALIFICATION,
      taskProgress: [
        { taskId: "enroll-autopay", completedAt: "2026-04-15" },
        { taskId: "remain-enrolled", completedAt: "2026-07-14" },
      ],
    });
    if (!completed) throw new Error("Expected completed reminder timeline");
    expect(buildTaskChainReminderSchedule({
      timeline: completed,
      referenceDate: "2026-08-01T00:00:00Z",
    }).map((reminder) => [reminder.key, reminder.at])).toEqual([
      ["posting_latest", "2026-09-08T09:00:00"],
    ]);
  });
});
