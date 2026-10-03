import { beforeEach, describe, expect, it, vi } from "vitest";

const storage = vi.hoisted(() => ({
  value: null as unknown,
  renewals: [] as unknown[],
  setResult: true,
  get: vi.fn(async (key: string) => key === "renewals" ? storage.renewals : storage.value),
  set: vi.fn(async (key: string, value: unknown) => {
    if (storage.setResult) {
      if (key === "renewals") storage.renewals = value as unknown[];
      else storage.value = value;
    }
    return storage.setResult;
  }),
}));
const autoBackup = vi.hoisted(() => ({ request: vi.fn() }));

vi.mock("../utils.js", () => ({ db: { get: storage.get, set: storage.set } }));
vi.mock("../autoBackupSignals.js", () => ({ requestImportantAutoBackup: autoBackup.request }));

import { acceptDetectedEvidenceForRenewal } from "./actions.js";
import { transactionFingerprint } from "./normalize.js";
import { resetRenewalLedgerLinkStorageForTests } from "./storage.js";
import type { RenewalLedgerLinkRecord } from "./types.js";

const renewal = (id: string) => ({ id, name: id, amount: 19.99, interval: 1, intervalUnit: "months" });
const transaction = (id: string, extra = {}) => ({
  id,
  merchantName: "Streamly",
  merchantKey: "streamly",
  date: "2026-07-15",
  amount: 19.99,
  linkedCardId: "card-1",
  pending: false,
  ...extra,
});
const relationship = (renewalId: string): RenewalLedgerLinkRecord => ({
  renewalId,
  mode: "confirmed_series",
  futureMatchingApproved: true,
  merchantKeys: ["streamly"],
  merchantEntityIds: [],
  cadence: { interval: 1, intervalUnit: "months", anchorDate: "2026-07-15", dayWindow: 3 },
  amountPolicy: { expectedCycleCents: 1999, behavior: "fixed", toleranceCents: 200 },
  anchors: [{
    transactionId: "transaction-1",
    fingerprint: transactionFingerprint(transaction("transaction-1")),
    state: "confirmed",
    origin: "detected_acceptance",
    updatedAt: "2026-07-17T00:00:00Z",
  }],
  exclusions: [],
  priceReviewDismissals: [],
  provenance: "detected",
  createdAt: "2026-07-17T00:00:00Z",
  updatedAt: "2026-07-17T00:00:00Z",
});

const detectedSuggestion = (evidence: Array<ReturnType<typeof transaction>>) => ({
  id: "streamly-suggestion",
  dismissalKey: "streamly-evidence",
  name: "Streamly",
  merchantKey: "streamly",
  transactionIds: evidence.map((row) => String(row.id)),
  occurrenceCount: 3,
  evidenceLevel: "confirmed_recurring" as const,
  amountStability: "stable" as const,
  cycleAmountCents: 1999,
  monthlyAmountCents: 1999,
  annualAmountCents: 23988,
  interval: 1,
  intervalUnit: "months",
  cadence: "monthly",
  nextDue: "2026-08-15",
  lastSeenAt: "2026-07-15",
  paymentSource: { id: "card-1", type: "card", label: "Everyday Card" },
  seriesId: "streamly-series",
  laneId: "streamly-lane",
  matchTier: "strong" as const,
  category: "subs",
  source: "Detected from 3 transactions",
  amount: 19.99,
  chargedTo: "Everyday Card",
  chargedToId: "card-1",
  chargedToType: "card",
  txDate: "2026-07-15",
  frequency: "monthly",
});

const automaticAcceptanceInput = (evidence: Array<ReturnType<typeof transaction>>) => ({
  renewal: { ...renewal("renewal-1"), name: "Streamly", chargedToId: "card-1" },
  suggestion: detectedSuggestion(evidence),
  transactions: evidence,
  renewals: [{ ...renewal("renewal-1"), name: "Streamly", chargedToId: "card-1" }],
  approveFuture: true,
  acceptanceOrigin: "automatic_strong_match" as const,
  now: "2026-07-16T00:00:00Z",
});

describe("renewal Ledger automatic acceptance actions", () => {
  beforeEach(() => {
    storage.value = null;
    storage.renewals = [renewal("renewal-1")];
    storage.setResult = true;
    storage.get.mockReset();
    storage.get.mockImplementation(async (key: string) => key === "renewals" ? storage.renewals : storage.value);
    storage.set.mockClear();
    autoBackup.request.mockClear();
    resetRenewalLedgerLinkStorageForTests();
  });

  it("records automatic strong-match provenance without pretending the user approved it", async () => {
    const evidence = [
      transaction("streamly-may", { date: "2026-05-15" }),
      transaction("streamly-jun", { date: "2026-06-15" }),
      transaction("streamly-jul", { date: "2026-07-15" }),
    ];
    await acceptDetectedEvidenceForRenewal(automaticAcceptanceInput(evidence));

    const store = storage.value as {
      byRenewalId: Record<string, {
        anchors: Array<{ origin: string }>;
        futureMatching?: { periods: Array<{ openedBy: string }> };
      }>;
    };
    expect(store.byRenewalId["renewal-1"]?.anchors.every((anchor) => anchor.origin === "detected_auto_match")).toBe(true);
    expect(store.byRenewalId["renewal-1"]?.futureMatching?.periods.at(-1)?.openedBy).toBe("detected_auto_match");
  });

  it("fails closed when the target relationship changes before automatic persistence", async () => {
    const evidence = [
      transaction("streamly-may", { date: "2026-05-15" }),
      transaction("streamly-jun", { date: "2026-06-15" }),
      transaction("streamly-jul", { date: "2026-07-15" }),
    ];
    storage.value = {
      schemaVersion: 1,
      matcherVersion: 1,
      updatedAt: "2026-07-15T00:00:00Z",
      byRenewalId: { "renewal-1": relationship("renewal-1") },
    };

    await expect(acceptDetectedEvidenceForRenewal(automaticAcceptanceInput(evidence))).rejects.toThrow(
      "Ledger decisions changed"
    );
    expect(storage.set).not.toHaveBeenCalled();
  });

  it("fails closed when evidence becomes owned before automatic persistence", async () => {
    const evidence = [
      transaction("streamly-may", { date: "2026-05-15" }),
      transaction("streamly-jun", { date: "2026-06-15" }),
      transaction("streamly-jul", { date: "2026-07-15" }),
    ];
    const [firstEvidence] = evidence;
    if (!firstEvidence) throw new Error("Expected automatic evidence");
    const otherRelationship = relationship("renewal-other");
    otherRelationship.anchors = [{
      transactionId: "streamly-may",
      fingerprint: transactionFingerprint(firstEvidence),
      state: "confirmed",
      origin: "manual",
      updatedAt: "2026-07-15T00:00:00Z",
    }];
    storage.value = {
      schemaVersion: 1,
      matcherVersion: 1,
      updatedAt: "2026-07-15T00:00:00Z",
      byRenewalId: { "renewal-other": otherRelationship },
    };

    await expect(acceptDetectedEvidenceForRenewal(automaticAcceptanceInput(evidence))).rejects.toThrow(
      "Ledger decisions changed"
    );
    expect(storage.set).not.toHaveBeenCalled();
  });

  it("rejects an inactive target at the durable mutation boundary", async () => {
    const evidence = [
      transaction("streamly-may", { date: "2026-05-15" }),
      transaction("streamly-jun", { date: "2026-06-15" }),
      transaction("streamly-jul", { date: "2026-07-15" }),
    ];
    const input = automaticAcceptanceInput(evidence);
    input.renewal = { ...input.renewal, status: "paused" as const };
    input.renewals = [input.renewal];

    await expect(acceptDetectedEvidenceForRenewal(input)).rejects.toThrow("no longer active");
    expect(storage.set).not.toHaveBeenCalled();
  });

  it("rejects a lifecycle change that lands after review but before the Ledger write", async () => {
    const evidence = [
      transaction("streamly-may", { date: "2026-05-15" }),
      transaction("streamly-jun", { date: "2026-06-15" }),
      transaction("streamly-jul", { date: "2026-07-15" }),
    ];
    const input = automaticAcceptanceInput(evidence);
    let renewalReads = 0;
    storage.get.mockImplementation(async (key: string) => {
      if (key !== "renewals") return storage.value;
      renewalReads += 1;
      return renewalReads === 1
        ? [input.renewal]
        : [{ ...input.renewal, status: "paused" as const }];
    });

    await expect(acceptDetectedEvidenceForRenewal(input)).rejects.toThrow("no longer active");
    expect(renewalReads).toBe(2);
    expect(storage.set).not.toHaveBeenCalled();
  });

  it("fails closed when a complete persisted renewal read reveals concurrent automatic ownership", async () => {
    const evidence = [
      transaction("streamly-may", { date: "2026-05-15" }),
      transaction("streamly-jun", { date: "2026-06-15" }),
      transaction("streamly-jul", { date: "2026-07-15" }),
    ];
    const input = automaticAcceptanceInput(evidence);
    const competingRelationship = relationship("renewal-other");
    competingRelationship.amountPolicy = { expectedCycleCents: 2999, behavior: "fixed", toleranceCents: 200 };
    competingRelationship.futureMatching = {
      state: "on",
      periods: [{
        startDate: "2026-01-01",
        basis: {
          paymentSourceId: "card-1",
          merchantKeys: ["streamly"],
          merchantEntityIds: [],
          cadence: { interval: 1, intervalUnit: "months", anchorDate: "2026-07-15", dayWindow: 3 },
          amountPolicy: { expectedCycleCents: 2999, behavior: "fixed", toleranceCents: 200 },
        },
        openedBy: "user_approval",
        updatedAt: "2026-07-15T00:00:00Z",
      }],
    };
    storage.value = {
      schemaVersion: 1,
      matcherVersion: 1,
      updatedAt: "2026-07-15T00:00:00Z",
      byRenewalId: { "renewal-other": competingRelationship },
    };
    const competingRenewal = {
      ...renewal("renewal-other"),
      name: "Streamly",
      amount: 29.99,
      chargedToId: "card-1",
      nextDue: "2026-07-15",
      priceHistory: [{ amount: 19.99, effectiveAt: "2026-07-15", source: "manual" }],
    };
    let renewalReads = 0;
    storage.get.mockImplementation(async (key: string) => {
      if (key !== "renewals") return storage.value;
      renewalReads += 1;
      return renewalReads < 3 ? [input.renewal] : [input.renewal, competingRenewal];
    });

    await expect(acceptDetectedEvidenceForRenewal(input)).rejects.toThrow("Ledger decisions changed");
    expect(renewalReads).toBe(3);
    expect(storage.set).not.toHaveBeenCalled();
  });
});
