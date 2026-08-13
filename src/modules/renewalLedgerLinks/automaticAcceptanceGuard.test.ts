import { describe, expect, it } from "vitest";

import { automaticAcceptanceConflicts } from "./automaticAcceptanceGuard.js";
import type {
  RenewalLedgerLinkRecord,
  RenewalLedgerLinkStoreV1,
  RenewalLedgerTransaction,
} from "./types.js";

const transaction = (id: string, date: string): RenewalLedgerTransaction => ({
  id,
  merchantName: "Streamly",
  merchantKey: "streamly",
  date,
  amount: 19.99,
  linkedCardId: "card-1",
  pending: false,
});

const futureRuleRecord = (): RenewalLedgerLinkRecord => ({
  renewalId: "renewal-other",
  mode: "confirmed_series",
  futureMatchingApproved: true,
  merchantKeys: ["streamly"],
  merchantEntityIds: [],
  cadence: { interval: 1, intervalUnit: "months", anchorDate: "2026-05-15", dayWindow: 3 },
  amountPolicy: { expectedCycleCents: 1999, behavior: "fixed", toleranceCents: 200 },
  anchors: [],
  exclusions: [],
  priceReviewDismissals: [],
  provenance: "detected",
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
  futureMatching: {
    state: "on",
    periods: [{
      startDate: "2026-01-01",
      basis: {
        paymentSourceId: "card-1",
        merchantKeys: ["streamly"],
        merchantEntityIds: [],
        cadence: { interval: 1, intervalUnit: "months", anchorDate: "2026-05-15", dayWindow: 3 },
        amountPolicy: { expectedCycleCents: 1999, behavior: "fixed", toleranceCents: 200 },
      },
      openedBy: "user_approval",
      updatedAt: "2026-01-01T00:00:00Z",
    }],
  },
});

describe("automatic acceptance ownership guard", () => {
  it("fails closed when another expense owns evidence only through its approved rule", () => {
    const store: RenewalLedgerLinkStoreV1 = {
      schemaVersion: 1,
      matcherVersion: 1,
      updatedAt: "2026-07-15T00:00:00Z",
      byRenewalId: { "renewal-other": futureRuleRecord() },
    };
    const evidence = [
      transaction("streamly-may", "2026-05-15"),
      transaction("streamly-jun", "2026-06-15"),
      transaction("streamly-jul", "2026-07-15"),
    ];
    const renewals = [
      { id: "renewal-target", name: "Streamly", amount: 19.99, interval: 1, intervalUnit: "months", chargedToId: "card-1" },
      { id: "renewal-other", name: "Streamly", amount: 19.99, interval: 1, intervalUnit: "months", chargedToId: "card-1" },
    ];

    expect(automaticAcceptanceConflicts(store, "renewal-target", evidence, renewals)).toBe(true);
  });
});
