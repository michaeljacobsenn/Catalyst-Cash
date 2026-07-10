import { describe, expect, it, vi } from "vitest";

import {
  buildPausedRenewal,
  buildSkippedRenewal,
  buildSkippedRenewalFromVisibleDue,
  getRenewalEffectiveAmount,
  getRenewalIntroEndDate,
  getProjectedRenewalNextDue,
  isRenewalPaused,
  reanchorRenewal,
  rolloverRenewalForToday,
} from "./renewalSchedule";

describe("renewal schedule rollover", () => {
  it("rolls weekly subscriptions to the next renewal after the due date passes", () => {
    expect(
      getProjectedRenewalNextDue(
        { name: "Weekly Pass", amount: 10, interval: 1, intervalUnit: "weeks", nextDue: "2026-04-24" },
        "2026-04-25"
      )
    ).toBe("2026-05-01");
  });

  it("does not roll a renewal that is due today", () => {
    expect(
      getProjectedRenewalNextDue(
        { name: "Weekly Pass", amount: 10, interval: 1, intervalUnit: "weeks", nextDue: "2026-04-25" },
        "2026-04-25"
      )
    ).toBe("2026-04-25");
  });

  it("archives one-time expenses only after their date passes", () => {
    const dueToday = rolloverRenewalForToday(
      { name: "Haircut", amount: 45, interval: 1, intervalUnit: "one-time", nextDue: "2026-04-25" },
      "2026-04-25"
    );
    const pastDue = rolloverRenewalForToday(
      { name: "Haircut", amount: 45, interval: 1, intervalUnit: "one-time", nextDue: "2026-04-24" },
      "2026-04-25"
    );

    expect(dueToday.changed).toBe(false);
    expect(pastDue.changed).toBe(true);
    expect(pastDue.renewal.archivedAt).toBe("2026-04-25");
    expect(pastDue.renewal.isExpired).toBe(true);
  });

  it("rolls missed recurring dates across multiple cycles", () => {
    const result = rolloverRenewalForToday(
      { name: "Weekly Pass", amount: 10, interval: 1, intervalUnit: "weeks", nextDue: "2026-04-03" },
      "2026-04-25"
    );

    expect(result.changed).toBe(true);
    expect(result.renewal.nextDue).toBe("2026-05-01");
  });

  it("respects cancelled, archived, and disabled renewals", () => {
    expect(
      rolloverRenewalForToday(
        { name: "Cancelled", amount: 10, interval: 1, intervalUnit: "weeks", nextDue: "2026-04-24", isCancelled: true },
        "2026-04-25"
      ).changed
    ).toBe(false);
    expect(
      rolloverRenewalForToday(
        { name: "Archived", amount: 10, interval: 1, intervalUnit: "weeks", nextDue: "2026-04-24", archivedAt: "2026-04-24" },
        "2026-04-25"
      ).changed
    ).toBe(false);
    expect(
      rolloverRenewalForToday(
        { name: "Disabled", amount: 10, interval: 0, intervalUnit: "weeks", nextDue: "2026-04-24" },
        "2026-04-25"
      ).changed
    ).toBe(false);
  });

  it("marks skipped renewals with the original and next active renewal dates", () => {
    const skipped = buildSkippedRenewal(
      { name: "Netflix", amount: 15, interval: 1, intervalUnit: "months", nextDue: "2026-05-20" },
      "2026-05-14"
    );

    expect(skipped).toMatchObject({
      status: "skipped",
      skipDate: "2026-05-14",
      originalRenewalDate: "2026-05-20",
      nextActiveRenewalDate: "2026-06-20",
      nextDue: "2026-06-20",
    });
  });

  it("skips from the visible monthly due date by exactly one cadence interval", () => {
    const skipped = buildSkippedRenewalFromVisibleDue(
      { name: "Monthly Service", amount: 15, interval: 1, intervalUnit: "months", nextDue: "2026-04-17" },
      "2026-05-17",
      "2026-05-16"
    );

    expect(skipped).toMatchObject({
      status: "skipped",
      originalRenewalDate: "2026-05-17",
      nextActiveRenewalDate: "2026-06-17",
      nextDue: "2026-06-17",
    });
  });

  it("skips from the visible weekly due date by exactly one cadence interval", () => {
    const skipped = buildSkippedRenewalFromVisibleDue(
      { name: "Weekly Service", amount: 10, interval: 1, intervalUnit: "weeks", nextDue: "2026-05-20" },
      "2026-05-27",
      "2026-05-16"
    );

    expect(skipped).toMatchObject({
      status: "skipped",
      originalRenewalDate: "2026-05-27",
      nextActiveRenewalDate: "2026-06-03",
      nextDue: "2026-06-03",
    });
  });

  it("reactivates skipped renewals when the next active renewal date arrives", () => {
    const result = rolloverRenewalForToday(
      {
        name: "Netflix",
        amount: 15,
        interval: 1,
        intervalUnit: "months",
        nextDue: "2026-06-20",
        status: "skipped",
        skipDate: "2026-05-14",
        originalRenewalDate: "2026-05-20",
        nextActiveRenewalDate: "2026-06-20",
      },
      "2026-06-20"
    );

    expect(result.changed).toBe(true);
    expect(result.renewal.status).toBe("active");
    expect(result.renewal.skipDate).toBeUndefined();
    expect(result.renewal.nextDue).toBe("2026-06-20");
  });

  it("supports consecutive skips across billing cycles", () => {
    const firstSkip = buildSkippedRenewal(
      { name: "Netflix", amount: 15, interval: 1, intervalUnit: "months", nextDue: "2026-05-20" },
      "2026-05-14"
    );
    const reactivated = rolloverRenewalForToday(firstSkip, "2026-06-20").renewal;
    const secondSkip = buildSkippedRenewal(reactivated, "2026-06-20");

    expect(secondSkip).toMatchObject({
      status: "skipped",
      skipDate: "2026-06-20",
      originalRenewalDate: "2026-06-20",
      nextActiveRenewalDate: "2026-07-20",
      nextDue: "2026-07-20",
    });
  });

  it("keeps skipped and cancelled states distinct", () => {
    const result = rolloverRenewalForToday(
      {
        name: "Netflix",
        amount: 15,
        interval: 1,
        intervalUnit: "months",
        nextDue: "2026-06-20",
        status: "cancelled",
        isCancelled: true,
        cancelledAt: "2026-05-14",
        skipDate: "2026-05-14",
      },
      "2026-06-20"
    );

    expect(result.changed).toBe(false);
    expect(result.renewal.status).toBe("cancelled");
    expect(result.renewal.skipDate).toBe("2026-05-14");
  });

  it.each([
    ["monthly", { interval: 1, intervalUnit: "months" }, "2026-07-09"],
    ["weekly", { interval: 2, intervalUnit: "weeks" }, "2026-07-09"],
    ["yearly", { interval: 1, intervalUnit: "years" }, "2026-07-09"],
    ["custom quarterly", { interval: 3, intervalUnit: "months" }, "2026-07-09"],
    ["past restart", { interval: 1, intervalUnit: "months" }, "2026-01-31"],
    ["today restart", { interval: 1, intervalUnit: "months" }, "2026-07-09"],
    ["one-time", { interval: 1, intervalUnit: "one-time" }, "2026-07-09"],
  ])("reanchors a restored %s renewal to the chosen restart date", (_label, cadence, restartDate) => {
    const restored = reanchorRenewal(
      {
        name: "Restored",
        amount: 20,
        ...cadence,
        nextDue: "2026-05-01",
        status: "cancelled",
        isCancelled: true,
        cancelledAt: "2026-05-01",
        archivedAt: "2026-05-02",
        isExpired: true,
      },
      restartDate
    );

    expect(restored).toMatchObject({
      status: "active",
      isCancelled: false,
      nextDue: restartDate,
    });
    expect(restored.cancelledAt).toBeUndefined();
    expect(restored.archivedAt).toBeUndefined();
    expect(restored.isExpired).toBeUndefined();
  });

  it("preserves the restart phase when a reanchored renewal rolls forward", () => {
    const restored = reanchorRenewal(
      { name: "Month End", amount: 20, interval: 1, intervalUnit: "months", nextDue: "2026-01-15" },
      "2026-01-31"
    );

    expect(getProjectedRenewalNextDue(restored, "2026-02-01")).toBe("2026-02-28");
  });

  it("pauses renewals until a target resume date and reactivates on rollover", () => {
    const paused = buildPausedRenewal(
      { name: "Streaming", amount: 20, interval: 1, intervalUnit: "months", nextDue: "2026-06-15" },
      "2026-08-01",
      "2026-06-10"
    );

    expect(isRenewalPaused(paused, "2026-07-31")).toBe(true);
    expect(rolloverRenewalForToday(paused, "2026-07-31")).toMatchObject({ changed: false });

    const reactivated = rolloverRenewalForToday(paused, "2026-08-01");
    expect(reactivated.changed).toBe(true);
    expect(reactivated.renewal).toMatchObject({
      status: "active",
      nextDue: "2026-08-01",
    });
    expect(reactivated.renewal.pausedUntil).toBeUndefined();
  });

  it("uses intro pricing until the promo end date and records expected step-up history once", () => {
    const renewal = {
      name: "Trial Service",
      amount: 12,
      interval: 1,
      intervalUnit: "months",
      nextDue: "2026-06-10",
      startedAt: "2026-06-01",
      introPrice: 0,
      freeTrial: true,
      introCycles: 1,
    };

    expect(getRenewalIntroEndDate(renewal)).toBe("2026-07-01");
    expect(getRenewalEffectiveAmount(renewal, "2026-06-30")).toBe(0);
    expect(getRenewalEffectiveAmount(renewal, "2026-07-01")).toBe(12);

    const steppedUp = rolloverRenewalForToday(renewal, "2026-07-02").renewal;
    expect(steppedUp.priceHistory).toEqual([
      { amount: 0, effectiveAt: "2026-06-01", source: "manual" },
      { amount: 12, effectiveAt: "2026-07-01", source: "intro_step_up" },
    ]);
    expect(rolloverRenewalForToday(steppedUp, "2026-07-03").renewal.priceHistory).toEqual(steppedUp.priceHistory);
  });
});

describe("today resolution at the UTC date boundary", () => {
  it("falls back to the local calendar day, not the UTC day", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    // 11:30 PM Eastern on 2026-07-09 - already 2026-07-10 in UTC.
    vi.setSystemTime(new Date("2026-07-10T03:30:00Z"));
    try {
      const now = new Date();
      const pad = (n: number) => String(n).padStart(2, "0");
      const localToday = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
      const renewal = { id: "r1", name: "Sub", amount: 10, interval: 1, intervalUnit: "months", nextDue: "2026-06-01" };
      expect(reanchorRenewal(renewal as never, "").nextDue).toBe(localToday);
    } finally {
      vi.useRealTimers();
    }
  });
});
