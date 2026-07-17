import { describe, expect, it } from "vitest";

import {
  MAX_TRANSACTION_DECISIONS_PER_LIST,
  normalizeRenewalLedgerLinkStore,
  transactionFingerprint,
} from "./normalize.js";

function validRecord(renewalId: string) {
  return {
    renewalId,
    mode: "confirmed_series",
    futureMatchingApproved: true,
    merchantKeys: ["Example Merchant"],
    merchantEntityIds: ["entity-1"],
    cadence: { interval: 1, intervalUnit: "months", anchorDate: "2026-01-15", dayWindow: 3 },
    amountPolicy: { expectedCycleCents: 1999, behavior: "fixed", toleranceCents: 200 },
    anchors: [],
    exclusions: [],
    provenance: "manual",
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
  };
}

describe("renewal Ledger link normalization", () => {
  it("retains valid siblings when one record is malformed", () => {
    const normalized = normalizeRenewalLedgerLinkStore({
      schemaVersion: 1,
      matcherVersion: 1,
      updatedAt: "2026-07-17T00:00:00Z",
      byRenewalId: {
        valid: validRecord("valid"),
        broken: { renewalId: "broken", cadence: {}, amountPolicy: {} },
      },
    });

    expect(normalized.compatible).toBe(true);
    expect(Object.keys(normalized.store.byRenewalId)).toEqual(["valid"]);
    expect(normalized.discardedRenewalIds).toEqual(["broken"]);
  });

  it("fails closed for unknown schema or matcher versions", () => {
    const normalized = normalizeRenewalLedgerLinkStore({
      schemaVersion: 2,
      matcherVersion: 9,
      byRenewalId: { valid: validRecord("valid") },
    });

    expect(normalized.compatible).toBe(false);
    expect(normalized.store.byRenewalId).toEqual({});
  });

  it("caps decision history beyond the Ledger retention horizon", () => {
    const anchors = Array.from({ length: MAX_TRANSACTION_DECISIONS_PER_LIST + 25 }, (_, index) => ({
      transactionId: `transaction-${index}`,
      fingerprint: `fingerprint-${index}`,
      state: "confirmed",
      origin: "manual",
      updatedAt: new Date(Date.UTC(2026, 0, 1, 0, 0, index)).toISOString(),
    }));
    const normalized = normalizeRenewalLedgerLinkStore({
      schemaVersion: 1,
      matcherVersion: 1,
      byRenewalId: { valid: { ...validRecord("valid"), anchors } },
      updatedAt: "2026-07-17T00:00:00Z",
    });

    expect(normalized.store.byRenewalId.valid?.anchors).toHaveLength(MAX_TRANSACTION_DECISIONS_PER_LIST);
  });

  it("fingerprints merchant, date, cents, and stable payment source without raw payloads", () => {
    const base = {
      id: "transaction-1",
      merchantName: "Example Merchant",
      date: "2026-07-15",
      amount: 19.99,
      linkedCardId: "card-1",
    };
    const fingerprint = transactionFingerprint(base);

    expect(fingerprint).toMatch(/^txnfp1_[a-z0-9]+$/);
    expect(fingerprint).not.toContain("Example");
    expect(transactionFingerprint({ ...base, linkedCardId: "card-2" })).not.toBe(fingerprint);
  });
});
