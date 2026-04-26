import { describe, expect, it } from "vitest";

import { getProjectedRenewalNextDue, rolloverRenewalForToday } from "./renewalSchedule";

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
});
