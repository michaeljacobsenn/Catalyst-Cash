import { describe, expect, it } from "vitest";
import type { Renewal } from "../../types/index.js";
import type { TransactionRecord } from "../tabs/transactionFeed/types";
import { getRenewalTombstoneKeys } from "../renewalTombstones.js";
import { RENEWAL_REMOVED_REASONS, evaluateRenewalTombstones } from "./renewalSavings";

function txn(id: string, date: string, amount: number, merchantName: string, overrides: Partial<TransactionRecord> = {}): TransactionRecord {
  return { id, date, amount, merchantName, category: "catch-all", description: merchantName, ...overrides };
}

const huluTransactions = [
  txn("hulu-1", "2026-02-14", 18.99, "Hulu"),
  txn("hulu-2", "2026-03-14", 18.99, "Hulu"),
  txn("hulu-3", "2026-04-14", 18.99, "Hulu"),
];

const acuraTransactions = [
  txn("acura-1", "2026-02-01", 682, "ACURA FINANCIAL SVCS PAYMT"),
  txn("acura-2", "2026-03-01", 682, "ACURA FINANCIAL SVCS PAYMT"),
  txn("acura-3", "2026-04-01", 682, "ACURA FINANCIAL SVCS PAYMT"),
];

const siriusTransactions = [
  txn("sirius-1", "2026-02-05", 16.99, "SiriusXM Radio"),
  txn("sirius-2", "2026-03-05", 16.99, "Sirius XM"),
  txn("sirius-3", "2026-04-05", 16.99, "SiriusXM Radio"),
];

const cancelledGym: Renewal = {
  id: "ren-gym",
  name: "Gym Membership",
  amount: 45,
  interval: 1,
  intervalUnit: "months",
  status: "cancelled",
  nextDue: "2026-07-14",
};

describe("evaluateRenewalTombstones", () => {
  it("counts a tombstone once at one cycle when recurring charges have stopped", () => {
    const result = evaluateRenewalTombstones({
      deletedRenewalKeys: [
        "merchant:hulu|amount:1899",
        "merchant:hulu|amount:1899|cadence:1:months",
        "merchant:hulu|amount:1899|day:14",
        "id:rec-hulu",
      ],
      transactions: huluTransactions,
      referenceDate: "2026-06-11",
    });

    expect(result.counted).toEqual([{ merchantKey: "hulu", label: "Hulu", amountCents: 1899 }]);
    expect(result.removed).toEqual([]);
  });

  it("does not count recurrence evidence while the next charge is still inside the expected window", () => {
    const result = evaluateRenewalTombstones({
      deletedRenewalKeys: ["merchant:hulu|amount:1899"],
      transactions: huluTransactions,
      referenceDate: "2026-05-20",
    });

    expect(result.counted).toEqual([]);
    expect(result.removed).toEqual([
      expect.objectContaining({ merchantKey: "hulu", amountCents: 1899, reason: RENEWAL_REMOVED_REASONS.stillCharging }),
    ]);
  });

  it("never counts loan-style payments as savings even when they recur", () => {
    const result = evaluateRenewalTombstones({
      deletedRenewalKeys: ["merchant:acura loan payment|amount:68200"],
      transactions: acuraTransactions,
      referenceDate: "2026-06-11",
    });

    expect(result.counted).toEqual([]);
    expect(result.removed).toEqual([
      expect.objectContaining({ amountCents: 68200, reason: RENEWAL_REMOVED_REASONS.paymentLike }),
    ]);
  });

  it("uses evidencing transaction categories to catch bare vehicle-finance tombstones", () => {
    const result = evaluateRenewalTombstones({
      deletedRenewalKeys: ["merchant:acura|amount:68200"],
      transactions: [
        txn("acura-1", "2026-02-01", 682, "Acura", { category: "payments" }),
        txn("acura-2", "2026-03-01", 682, "Acura", { category: "payments" }),
        txn("acura-3", "2026-04-01", 682, "Acura", { category: "payments" }),
      ],
      referenceDate: "2026-06-11",
    });

    expect(result.counted).toEqual([]);
    expect(result.removed).toEqual([
      expect.objectContaining({ merchantKey: "acura", reason: RENEWAL_REMOVED_REASONS.paymentLike }),
    ]);
  });

  it("moves one-off charges without recurrence evidence to removed items", () => {
    const result = evaluateRenewalTombstones({
      deletedRenewalKeys: [
        "merchant:gifts annual|amount:350000",
        "merchant:vape bulk order|amount:18800",
        "merchant:uni ball pens|amount:1250",
      ],
      transactions: [txn("gifts-1", "2026-05-20", 3500, "Gifts Annual")],
    });

    expect(result.counted).toEqual([]);
    expect(result.removed).toHaveLength(3);
    expect(result.removed.map((entry) => entry.reason)).toEqual([
      RENEWAL_REMOVED_REASONS.noRecurrence,
      RENEWAL_REMOVED_REASONS.noRecurrence,
      RENEWAL_REMOVED_REASONS.noRecurrence,
    ]);
  });

  it("dedupes tombstones by normalized merchant across billing descriptors", () => {
    const result = evaluateRenewalTombstones({
      deletedRenewalKeys: [
        "merchant:sirius xm|amount:1699",
        "merchant:siriusxm radio|amount:1699",
      ],
      transactions: siriusTransactions,
      referenceDate: "2026-06-11",
    });

    expect(result.counted).toHaveLength(1);
    expect(result.counted[0]).toMatchObject({ merchantKey: "siriusxm", amountCents: 1699 });
    expect(result.removed).toEqual([]);
  });

  it("counts a cancelled tracked renewal the user accepted without transaction evidence", () => {
    const result = evaluateRenewalTombstones({
      deletedRenewalKeys: getRenewalTombstoneKeys(cancelledGym),
      trackedRenewals: [cancelledGym],
    });

    expect(result.counted).toEqual([
      expect.objectContaining({ label: "Gym Membership", amountCents: 4500 }),
    ]);
  });

  it("skips a cancelled tracked renewal already counted by an explicit savings outcome", () => {
    const result = evaluateRenewalTombstones({
      deletedRenewalKeys: getRenewalTombstoneKeys(cancelledGym),
      trackedRenewals: [cancelledGym],
      explicitSavingsOutcomes: [{ renewalId: "ren-gym" }],
    });

    expect(result.counted).toEqual([]);
    expect(result.removed).toEqual([]);
  });

  it("does not count a tombstone that still matches an active tracked renewal", () => {
    const activeGym: Renewal = { ...cancelledGym, status: "active" };
    const result = evaluateRenewalTombstones({
      deletedRenewalKeys: getRenewalTombstoneKeys(activeGym),
      trackedRenewals: [activeGym],
    });

    expect(result.counted).toEqual([]);
    expect(result.removed).toEqual([
      expect.objectContaining({ reason: RENEWAL_REMOVED_REASONS.stillTracked }),
    ]);
  });

  it("matches active tracked renewals by canonical merchant subset, not exact tombstone key", () => {
    const result = evaluateRenewalTombstones({
      deletedRenewalKeys: ["merchant:acura|amount:68200"],
      trackedRenewals: [
        {
          id: "ren-acura",
          name: "Acura ZDX",
          amount: 682,
          interval: 1,
          intervalUnit: "months",
          status: "active",
          nextDue: "2026-07-08",
        },
      ],
      transactions: [
        txn("acura-1", "2026-04-08", 682, "Acura"),
        txn("acura-2", "2026-05-08", 682, "Acura"),
        txn("acura-3", "2026-06-08", 682, "Acura"),
      ],
      referenceDate: "2026-07-03",
    });

    expect(result.counted).toEqual([]);
    expect(result.removed).toEqual([
      expect.objectContaining({ merchantKey: "acura", amountCents: 68200, reason: RENEWAL_REMOVED_REASONS.stillTracked }),
    ]);
  });

  it("requires confirmed recurring evidence before deleted-intent tombstones can count", () => {
    const key = "merchant:city electric utility|amount:10000";
    const result = evaluateRenewalTombstones({
      deletedRenewalKeys: [key],
      deletedRenewalIntents: { [key]: "deleted" },
      transactions: [
        txn("utility-1", "2026-01-11", 60, "City Electric Utility", { category: "Utilities" }),
        txn("utility-2", "2026-02-10", 100, "City Electric Utility", { category: "Utilities" }),
        txn("utility-3", "2026-03-11", 130, "City Electric Utility", { category: "Utilities" }),
      ],
      referenceDate: "2026-06-11",
    });

    expect(result.counted).toEqual([]);
    expect(result.removed).toEqual([
      expect.objectContaining({ merchantKey: "city electric utility", reason: RENEWAL_REMOVED_REASONS.noRecurrence }),
    ]);
  });
});
