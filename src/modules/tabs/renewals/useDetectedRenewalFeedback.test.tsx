// @vitest-environment jsdom

import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Renewal } from "../../../types/index.js";
import type {
  DetectedRenewalSuggestion,
  RenewalLedgerTransaction,
} from "../../renewalLedgerLinks/types.js";

const mocks = vi.hoisted(() => ({
  acceptDetectedEvidenceForRenewal: vi.fn(),
  buildRelationshipFromEvidence: vi.fn(),
  createRelationship: vi.fn(),
  removeRenewalLedgerRelationship: vi.fn(),
  requestImportantAutoBackup: vi.fn(),
}));

vi.mock("../../renewalLedgerLinks/actions.js", () => ({
  acceptDetectedEvidenceForRenewal: mocks.acceptDetectedEvidenceForRenewal,
  buildRelationshipFromEvidence: mocks.buildRelationshipFromEvidence,
  createRelationship: mocks.createRelationship,
  removeRenewalLedgerRelationship: mocks.removeRenewalLedgerRelationship,
}));

vi.mock("../../autoBackupSignals.js", () => ({
  requestImportantAutoBackup: mocks.requestImportantAutoBackup,
}));

import { useDetectedRenewalCreation } from "./useDetectedRenewalCreation.js";
import { useDetectedSuggestionDecisions } from "./useDetectedSuggestionDecisions.js";

const renewal = {
  id: "renewal-1",
  name: "Stream Co",
  amount: 12,
  interval: 1,
  intervalUnit: "months",
  chargedToId: "card-1",
} as Renewal;

const suggestion: DetectedRenewalSuggestion = {
  id: "suggestion-1",
  dismissalKey: "dismissal-1",
  name: "Stream Co",
  merchantKey: "stream_co",
  transactionIds: ["txn-1"],
  occurrenceCount: 1,
  evidenceLevel: "manual_review",
  amountStability: "unknown",
  cycleAmountCents: 1200,
  monthlyAmountCents: 1200,
  annualAmountCents: 14400,
  amount: 12,
  interval: 1,
  intervalUnit: "months",
  cadence: "monthly",
  nextDue: "",
  lastSeenAt: "2026-07-15",
  txDate: "2026-07-15",
  paymentSource: { id: "card-1", type: "card", label: "Card" },
  chargedTo: "Card",
  chargedToId: "card-1",
  chargedToType: "card",
  seriesId: "series-1",
  laneId: "lane-1",
  matchTier: "possible",
  category: "subs",
  source: "Ledger review",
  frequency: "monthly",
};

const transaction = {
  id: "txn-1",
  date: "2026-07-15",
  amount: 12,
  merchantName: "Stream Co",
  linkedCardId: "card-1",
} as RenewalLedgerTransaction;

describe("detected renewal failure feedback", () => {
  afterEach(cleanup);

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.acceptDetectedEvidenceForRenewal.mockResolvedValue({});
    mocks.buildRelationshipFromEvidence.mockReturnValue({ renewalId: "renewal-1" });
    mocks.createRelationship.mockResolvedValue({});
    mocks.removeRenewalLedgerRelationship.mockResolvedValue({});
  });

  it("hides dismissal storage details and preserves a working retry", async () => {
    const dismissSuggestion = vi.fn()
      .mockRejectedValueOnce(new Error("Native Preferences write failed for renewal dismissal key"))
      .mockResolvedValueOnce(undefined);
    const { result } = renderHook(() => useDetectedSuggestionDecisions({
      renewals: [renewal],
      transactions: [transaction],
      dismissSuggestion,
      refreshSuggestions: vi.fn(),
    }));

    act(() => result.current.open(suggestion));
    await act(async () => result.current.dismissLane());

    expect(result.current.error).toBe("Catalyst could not save this choice. Try again.");
    expect(result.current.error).not.toContain("Preferences");
    expect(result.current.suggestion).toEqual(suggestion);

    await act(async () => result.current.dismissLane());

    expect(dismissSuggestion).toHaveBeenCalledTimes(2);
    expect(result.current.error).toBeNull();
    expect(result.current.suggestion).toBeNull();
  });

  it("hides relationship storage details and preserves a working retry", async () => {
    mocks.acceptDetectedEvidenceForRenewal
      .mockRejectedValueOnce(new Error("renewal-ledger-links-v1 encrypted store unavailable"))
      .mockResolvedValueOnce({});
    const dismissSuggestion = vi.fn().mockResolvedValue(undefined);
    const { result } = renderHook(() => useDetectedSuggestionDecisions({
      renewals: [renewal],
      transactions: [transaction],
      dismissSuggestion,
      refreshSuggestions: vi.fn(),
    }));

    act(() => result.current.open(suggestion));
    await act(async () => result.current.linkSelectedRenewal("renewal-1"));

    expect(result.current.error).toBe("Catalyst could not link these charges. Try again.");
    expect(result.current.error).not.toContain("renewal-ledger-links-v1");
    expect(dismissSuggestion).not.toHaveBeenCalled();
    expect(result.current.suggestion).toEqual(suggestion);

    await act(async () => result.current.linkSelectedRenewal("renewal-1"));

    expect(mocks.acceptDetectedEvidenceForRenewal).toHaveBeenCalledTimes(2);
    expect(dismissSuggestion).toHaveBeenCalledTimes(1);
    expect(result.current.error).toBeNull();
    expect(result.current.suggestion).toBeNull();
  });

  it("hides renewal persistence details while keeping the command retryable", async () => {
    const persistRenewals = vi.fn()
      .mockRejectedValueOnce(new Error("Capacitor secure storage native write returned false"))
      .mockResolvedValueOnce(undefined);
    const { result } = renderHook(() => useDetectedRenewalCreation(persistRenewals));
    const command = {
      renewal,
      suggestion,
      transactions: [transaction],
      nextRenewals: [renewal],
    };

    await act(async () => {
      await expect(result.current.createDetectedRenewal(command)).rejects.toThrow("native write returned false");
    });

    expect(result.current.error).toBe("Catalyst could not save this expense and its Ledger links.");
    expect(result.current.error).not.toContain("Capacitor");
    expect(result.current.saving).toBe(false);

    await act(async () => {
      await expect(result.current.createDetectedRenewal(command)).resolves.toEqual(renewal);
    });

    expect(persistRenewals).toHaveBeenCalledTimes(2);
    expect(result.current.error).toBeNull();
    expect(result.current.saving).toBe(false);
  });

  it("fails visibly when an already-tracked target disappears or becomes inactive", async () => {
    const dismissSuggestion = vi.fn();
    const { result, rerender } = renderHook(
      ({ currentRenewals }) => useDetectedSuggestionDecisions({
        renewals: currentRenewals,
        transactions: [transaction],
        dismissSuggestion,
        refreshSuggestions: vi.fn(),
      }),
      { initialProps: { currentRenewals: [renewal] as Renewal[] } }
    );

    act(() => result.current.open(suggestion));
    rerender({ currentRenewals: [] });
    await act(async () => result.current.linkSelectedRenewal("renewal-1"));

    expect(result.current.error).toBe("That expense is no longer available. Choose another active recurring expense.");
    expect(mocks.acceptDetectedEvidenceForRenewal).not.toHaveBeenCalled();
    expect(result.current.suggestion).toEqual(suggestion);

    rerender({ currentRenewals: [{ ...renewal, status: "paused" }] as Renewal[] });
    await act(async () => result.current.linkSelectedRenewal("renewal-1"));

    expect(result.current.error).toBe("That expense is no longer available. Choose another active recurring expense.");
    expect(mocks.acceptDetectedEvidenceForRenewal).not.toHaveBeenCalled();
  });
});
