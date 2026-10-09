import { describe, expect, it } from "vitest";

import { buildSnapshotRecurringItems } from "./snapshotRenewalContext.js";

const weekly = { name: "Weekly Pass", amount: 10, interval: 1, intervalUnit: "weeks", nextDue: "2026-04-03" };
const annualFee = { name: "Card Annual Fee", amount: 95, interval: 1, intervalUnit: "years", nextDue: "2026-09-01" };

describe("buildSnapshotRecurringItems", () => {
  it("rolls missed due dates forward to the snapshot day", () => {
    const items = buildSnapshotRecurringItems("2026-04-25", [weekly], []);

    expect(items).toHaveLength(1);
    expect(items[0].nextDue).toBe("2026-05-01");
  });

  it("leaves an item that is due on the snapshot day where it is", () => {
    const items = buildSnapshotRecurringItems("2026-04-03", [weekly], []);

    expect(items[0].nextDue).toBe("2026-04-03");
  });

  it("merges renewals and card annual fees into one obligation list", () => {
    const items = buildSnapshotRecurringItems("2026-04-25", [weekly], [annualFee]);

    expect(items.map((item) => item.name)).toEqual(["Weekly Pass", "Card Annual Fee"]);
    expect(items.map((item) => item.nextDue)).toEqual(["2026-05-01", "2026-09-01"]);
  });

  it("drops cancelled, archived, and expired items", () => {
    const items = buildSnapshotRecurringItems("2026-04-25", [
      { ...weekly, name: "Cancelled", isCancelled: true },
      { ...weekly, name: "Archived", archivedAt: "2026-04-10" },
      { ...weekly, name: "Expired", isExpired: true },
      { ...weekly, name: "Live" },
    ], []);

    expect(items.map((item) => item.name)).toEqual(["Live"]);
  });

  it("drops a one-time expense that the rollover itself just expired", () => {
    const oneTime = { name: "Haircut", amount: 45, interval: 1, intervalUnit: "one-time", nextDue: "2026-04-24" };

    expect(buildSnapshotRecurringItems("2026-04-24", [oneTime], [])).toHaveLength(1);
    expect(buildSnapshotRecurringItems("2026-04-25", [oneTime], [])).toEqual([]);
  });

  it("tolerates a missing or non-array list", () => {
    expect(buildSnapshotRecurringItems("2026-04-25")).toEqual([]);
    expect(buildSnapshotRecurringItems("2026-04-25", null, undefined)).toEqual([]);
    expect(buildSnapshotRecurringItems("2026-04-25", [weekly], null)).toHaveLength(1);
  });
});
