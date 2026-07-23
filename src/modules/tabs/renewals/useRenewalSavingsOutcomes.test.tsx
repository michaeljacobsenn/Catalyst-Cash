/* @vitest-environment jsdom */

import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  load: vi.fn(),
  commit: vi.fn(),
  commitMutation: vi.fn(),
  restore: vi.fn(),
  verify: vi.fn(),
  repair: vi.fn(),
  track: vi.fn(),
  trackRealized: vi.fn(),
  errorHaptic: vi.fn(),
}));

vi.mock("../../subscriptionSavingsOutcomes.js", () => ({
  loadSubscriptionSavingsOutcomes: mocks.load,
}));

vi.mock("../../renewalFinancialState/runtime.js", () => ({
  commitRenewalFinancialAction: mocks.commit,
  commitRenewalFinancialRenewalMutation: mocks.commitMutation,
  repairRenewalFinancialCompatibilityShadow: mocks.repair,
}));
vi.mock("../../renewalFinancialState/lifecycleRuntime.js", () => ({
  commitRenewalFinancialRestore: mocks.restore,
  verifyRenewalFinancialOutcomesFromLedger: mocks.verify,
}));

vi.mock("../../funnelAnalytics.js", () => ({
  trackSavingsOutcomeRecorded: mocks.track,
  trackPotentialOpportunityActionRecorded: mocks.trackRealized,
}));

vi.mock("../../haptics.js", () => ({
  haptic: {
    error: mocks.errorHaptic,
  },
}));

import type { SubscriptionSavingsOutcome } from "../../subscriptionSavingsOutcomes.js";
import {
  SAVINGS_OUTCOME_READ_ERROR,
  SAVINGS_OUTCOME_SHADOW_ERROR,
  SAVINGS_OUTCOME_WRITE_ERROR,
  useRenewalSavingsOutcomes,
} from "./useRenewalSavingsOutcomes";

const SAVED_OUTCOME: SubscriptionSavingsOutcome = {
  kind: "negotiated",
  renewalId: "streaming",
  beforeCents: 2000,
  afterCents: 1500,
  ts: 1,
  verificationStatus: "action_recorded",
};
const RENEWAL = { id: "streaming", name: "Streaming", amount: 20, interval: 1, intervalUnit: "months" };

function action(onCommitted = vi.fn()) {
  return {
    currentRenewals: [RENEWAL],
    renewalIndex: 0,
    nextCycleAmountCents: 1500,
    onCommitted,
  };
}

beforeEach(() => {
  mocks.load.mockReset().mockResolvedValue([]);
  mocks.repair.mockReset().mockResolvedValue(null);
  mocks.verify.mockReset().mockResolvedValue(null);
  mocks.commit.mockReset().mockResolvedValue({
    renewals: [{ ...RENEWAL, amount: 15 }],
    outcomes: [SAVED_OUTCOME],
    shadowSynced: true,
    alreadyApplied: false,
  });
  mocks.commitMutation.mockReset().mockResolvedValue({
    renewals: [{ ...RENEWAL, amount: 12 }],
    outcomes: [{ ...SAVED_OUTCOME, endedAt: 2 }],
    shadowSynced: true,
    alreadyApplied: false,
  });
  mocks.restore.mockReset().mockResolvedValue({
    renewals: [{ ...RENEWAL, status: "active", isCancelled: false, nextDue: "2026-08-01" }],
    outcomes: [],
    shadowSynced: true,
    alreadyApplied: false,
  });
  mocks.track.mockReset().mockResolvedValue(true);
  mocks.trackRealized.mockReset().mockResolvedValue(true);
  mocks.errorHaptic.mockReset().mockResolvedValue(undefined);
});

afterEach(() => {
  cleanup();
});

describe("useRenewalSavingsOutcomes", () => {
  it("fails closed and surfaces a read error when saved outcomes cannot be verified", async () => {
    mocks.load.mockRejectedValueOnce(new Error("read unavailable"));
    const { result } = renderHook(() => useRenewalSavingsOutcomes());

    await waitFor(() => expect(result.current.savingsOutcomeError).toBe(SAVINGS_OUTCOME_READ_ERROR));
    expect(result.current.savingsOutcomesTrusted).toBe(false);
    expect(result.current.savingsOutcomes).toEqual([]);

    mocks.load.mockResolvedValueOnce([SAVED_OUTCOME]);
    act(() => {
      result.current.retrySavingsOutcomes();
    });
    await waitFor(() => expect(result.current.savingsOutcomesTrusted).toBe(true));
    expect(result.current.savingsOutcomes).toEqual([SAVED_OUTCOME]);
    expect(result.current.savingsOutcomeError).toBeNull();
    expect(mocks.load).toHaveBeenCalledTimes(2);
  });

  it("does not commit renewal UI until the outcome write resolves successfully", async () => {
    let resolveWrite!: (value: unknown) => void;
    mocks.commit.mockReturnValue(new Promise((resolve) => {
      resolveWrite = resolve;
    }));
    const onCommitted = vi.fn();
    const { result } = renderHook(() => useRenewalSavingsOutcomes());

    await waitFor(() => expect(mocks.load).toHaveBeenCalledTimes(1));

    let operation!: Promise<boolean>;
    act(() => {
      operation = result.current.recordSavingsOutcome(SAVED_OUTCOME, action(onCommitted));
    });
    expect(onCommitted).not.toHaveBeenCalled();

    let success = false;
    await act(async () => {
      resolveWrite({
        renewals: [{ ...RENEWAL, amount: 15 }],
        outcomes: [SAVED_OUTCOME],
        shadowSynced: true,
        alreadyApplied: false,
      });
      success = await operation;
    });

    expect(success).toBe(true);
    expect(onCommitted).toHaveBeenCalledTimes(1);
    expect(result.current.savingsOutcomes).toEqual([SAVED_OUTCOME]);
    expect(result.current.savingsOutcomesTrusted).toBe(true);
    expect(mocks.track).toHaveBeenCalledWith({
      source: "renewals",
      outcome: "negotiated",
    });
    expect(mocks.trackRealized).not.toHaveBeenCalled();
    expect(mocks.errorHaptic).not.toHaveBeenCalled();
  });

  it("routes a regular renewal edit through canonical mutation before returning the persisted snapshot", async () => {
    const { result } = renderHook(() => useRenewalSavingsOutcomes({
      currentRenewals: [RENEWAL],
      renewalsReady: true,
    }));
    await waitFor(() => expect(mocks.load).toHaveBeenCalledTimes(1));
    const editedRenewals = [{ ...RENEWAL, amount: 12 }];

    let persisted: typeof editedRenewals = [];
    await act(async () => {
      persisted = await result.current.commitRenewalMutation([RENEWAL], editedRenewals);
    });

    expect(mocks.commitMutation).toHaveBeenCalledWith({
      currentRenewals: [RENEWAL],
      nextRenewals: editedRenewals,
      legacyOutcomes: [],
    });
    expect(persisted).toEqual(editedRenewals);
    expect(result.current.savingsOutcomes).toEqual([{ ...SAVED_OUTCOME, endedAt: 2 }]);
    expect(result.current.savingsOutcomeError).toBeNull();
  });

  it("attributes an action-recorded outcome only when it came from a potential opportunity", async () => {
    const { result } = renderHook(() => useRenewalSavingsOutcomes());
    await waitFor(() => expect(mocks.load).toHaveBeenCalledTimes(1));

    await act(async () => {
      await result.current.recordSavingsOutcome(
        SAVED_OUTCOME,
        action(),
        {
          sourceType: "renewal_savings",
          opportunityId: "streaming",
          evidenceFingerprint: "evidence-1",
          observedAt: "1970-01-01",
        }
      );
    });

    expect(mocks.trackRealized).toHaveBeenCalledWith({
      surface: "renewals",
      sourceType: "renewal_savings",
      outcome: "negotiated",
      daysToRealizeBucket: "0-1",
    });
  });

  it("preserves the current UI and reports an indeterminate save state when recording fails", async () => {
    mocks.commit.mockRejectedValueOnce(new Error("write unavailable"));
    const onCommitted = vi.fn();
    const { result } = renderHook(() => useRenewalSavingsOutcomes());

    await waitFor(() => expect(mocks.load).toHaveBeenCalledTimes(1));

    let success = true;
    await act(async () => {
      success = await result.current.recordSavingsOutcome(SAVED_OUTCOME, action(onCommitted));
    });

    expect(success).toBe(false);
    expect(onCommitted).not.toHaveBeenCalled();
    expect(result.current.savingsOutcomes).toEqual([]);
    expect(result.current.savingsOutcomeError).toBe(SAVINGS_OUTCOME_WRITE_ERROR);
    expect(result.current.savingsOutcomeError).toBe(
      "The action may already be saved, but Catalyst Cash couldn’t verify the final state. Review this renewal before repeating the action."
    );
    expect(mocks.errorHaptic).toHaveBeenCalledTimes(1);
    expect(mocks.track).not.toHaveBeenCalled();

    await act(async () => {
      success = await result.current.recordSavingsOutcome(SAVED_OUTCOME, action(onCommitted));
    });
    expect(success).toBe(true);
    expect(onCommitted).toHaveBeenCalledTimes(1);
    expect(result.current.savingsOutcomeError).toBeNull();
  });

  it("does not commit a restore when ending the prior outcome fails", async () => {
    mocks.restore.mockRejectedValueOnce(new Error("write unavailable"));
    const onCommitted = vi.fn();
    const { result } = renderHook(() => useRenewalSavingsOutcomes());

    await waitFor(() => expect(mocks.load).toHaveBeenCalledTimes(1));

    let success = true;
    await act(async () => {
      success = await result.current.finishSavingsOutcomeForRenewal(
        {
          currentRenewals: [{ ...RENEWAL, status: "cancelled", isCancelled: true }],
          renewalId: "streaming",
          restartDate: "2026-08-01",
        },
        onCommitted
      );
    });

    expect(success).toBe(false);
    expect(onCommitted).not.toHaveBeenCalled();
    expect(result.current.savingsOutcomeError).toBe(SAVINGS_OUTCOME_WRITE_ERROR);
    expect(mocks.errorHaptic).toHaveBeenCalledTimes(1);
  });

  it("keeps demo outcome actions local without attempting persistence", async () => {
    const onCommitted = vi.fn();
    const { result } = renderHook(() => useRenewalSavingsOutcomes({ isDemo: true }));

    let success = false;
    await act(async () => {
      success = await result.current.recordSavingsOutcome(SAVED_OUTCOME, action(onCommitted));
    });

    expect(success).toBe(true);
    expect(onCommitted).toHaveBeenCalledTimes(1);
    expect(mocks.commit).not.toHaveBeenCalled();
    expect(mocks.errorHaptic).not.toHaveBeenCalled();
  });

  it("keeps a canonically saved action visible and offers repair when its compatibility shadow fails", async () => {
    mocks.commit.mockResolvedValueOnce({
      renewals: [{ ...RENEWAL, amount: 15 }],
      outcomes: [SAVED_OUTCOME],
      shadowSynced: false,
      alreadyApplied: false,
    });
    const onCommitted = vi.fn();
    const { result } = renderHook(() => useRenewalSavingsOutcomes());
    await waitFor(() => expect(mocks.load).toHaveBeenCalledTimes(1));

    await act(async () => {
      await result.current.recordSavingsOutcome(SAVED_OUTCOME, action(onCommitted));
    });

    expect(onCommitted).toHaveBeenCalledWith([{ ...RENEWAL, amount: 15 }]);
    expect(result.current.savingsOutcomes).toEqual([SAVED_OUTCOME]);
    expect(result.current.savingsOutcomeError).toBe(SAVINGS_OUTCOME_SHADOW_ERROR);
    expect(mocks.errorHaptic).not.toHaveBeenCalled();
  });
});
