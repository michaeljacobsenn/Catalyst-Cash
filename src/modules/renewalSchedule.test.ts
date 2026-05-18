import { describe, expect, it } from "vitest";

import {
  buildSkippedRenewal,
  buildSkippedRenewalFromVisibleDue,
  getProjectedRenewalNextDue,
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
});
