import { describe, expect, it } from "vitest";

import { withFutureMatchingClosed } from "../renewalLedgerLinks/futureMatching";
import type { RenewalLedgerLinkStoreV1 } from "../renewalLedgerLinks/types";
import { deriveRenewalLedgerVerificationCommands } from "./ledgerVerification";
import { createEmptyRenewalFinancialState, fingerprintRenewal } from "./normalize";
import { applyRenewalFinancialCommand } from "./reducer";
import type {
  RecordRenewalLedgerVerificationCommand,
  RenewalFinancialCommand,
  RenewalFinancialStateV2,
} from "./types";

const ACTION_AT = "2026-07-01T12:00:00.000Z";
const OBSERVED_AT = "2026-07-21T12:00:00.000Z";
const EVIDENCE = "opportunity-evidence";

function attribution(evidenceFingerprint = EVIDENCE) {
  return {
    sourceType: "renewal_savings" as const,
    originSource: "potential_opportunities" as const,
    opportunityId: "opportunity-1",
    evidenceFingerprint,
    observedAt: "2026-07-01",
  };
}

function linkStore(renewalId: string): RenewalLedgerLinkStoreV1 {
  return {
    schemaVersion: 1,
    matcherVersion: 1,
    updatedAt: OBSERVED_AT,
    byRenewalId: {
      [renewalId]: {
        renewalId,
        mode: "confirmed_series",
        futureMatchingApproved: true,
        merchantKeys: ["streaming"],
        merchantEntityIds: [],
        cadence: { interval: 1, intervalUnit: "months", anchorDate: "2026-06-15", dayWindow: 7 },
        amountPolicy: { expectedCycleCents: 2000, behavior: "fixed", toleranceCents: 100 },
        anchors: [],
        exclusions: [],
        priceReviewDismissals: [],
        provenance: "manual",
        createdAt: "2026-06-01T12:00:00.000Z",
        updatedAt: "2026-07-01T12:00:00.000Z",
      },
    },
  };
}

function actionState(
  kind: "negotiated" | "cancelled",
  {
    occurredAt = ACTION_AT,
    effectiveDate = "2026-07-01",
  }: { occurredAt?: string; effectiveDate?: string } = {}
) {
  const renewal = {
    id: "renewal-1",
    name: "Streaming",
    amount: 20,
    interval: 1,
    intervalUnit: "months",
    nextDue: "2026-07-10",
    chargedToId: "account-1",
  };
  const initial = { ...createEmptyRenewalFinancialState(ACTION_AT), renewals: [renewal] };
  const command: RenewalFinancialCommand = kind === "negotiated"
    ? {
        kind: "record_negotiation",
        commandId: "action-negotiate",
        expectedRevision: 0,
        renewalId: renewal.id,
        expectedRenewalFingerprint: fingerprintRenewal(renewal),
        sourceAttribution: attribution(),
        occurredAt,
        calculationPolicyVersion: "action-v1",
        nextCycleAmountCents: 1500,
      }
    : {
        kind: "record_cancellation",
        commandId: "action-cancel",
        expectedRevision: 0,
        renewalId: renewal.id,
        expectedRenewalFingerprint: fingerprintRenewal(renewal),
        sourceAttribution: attribution(),
        occurredAt,
        calculationPolicyVersion: "action-v1",
        effectiveDate,
      };
  const applied = applyRenewalFinancialCommand(initial, command, { resolvedEvidenceFingerprint: EVIDENCE });
  if (applied.status !== "applied") throw new Error(`fixture action rejected: ${applied.status}`);
  return applied.state;
}

describe("renewal ledger verification", () => {
  it("derives negotiated savings only from one exact posted linked charge", () => {
    const state = actionState("negotiated");
    const commands = deriveRenewalLedgerVerificationCommands({
      state,
      now: Date.parse(OBSERVED_AT),
      snapshot: {
        transactions: [{
          id: "transaction-1",
          date: "2026-07-15",
          amount: 15,
          merchantName: "Streaming",
          itemId: "item-1",
          accountId: "account-1",
          pending: false,
        } as never],
        linkStore: linkStore("renewal-1"),
        linksCompatible: true,
        fetchedAt: OBSERVED_AT,
        stale: false,
        historyRetainedDays: 395,
        transactionSnapshot: { kind: "preview", completeItemIds: ["item-1"], lastSyncedAt: OBSERVED_AT },
      },
    });

    expect(commands).toHaveLength(1);
    expect(commands[0]).toMatchObject({
      verificationSource: "ledger_transaction",
      evidenceAmountCents: 1500,
      verifiedAt: OBSERVED_AT,
    });
    expect(commands[0]).not.toHaveProperty("verifiedCents");
    const applied = applyRenewalFinancialCommand(state, commands[0] as RecordRenewalLedgerVerificationCommand, {
      resolvedEvidenceFingerprint: commands[0]?.sourceAttribution.evidenceFingerprint || "",
    });
    expect(applied.status).toBe("applied");
    if (applied.status !== "applied") return;
    expect(applied.state.outcomes[0]).toMatchObject({
      verificationStatus: "ledger_verified",
      verifiedCents: 500,
      verificationEvidenceId: expect.stringMatching(/^ledger-transaction:/),
    });
  });

  it("rejects zero, negative, pre-action, and reused evidence", () => {
    const state = actionState("negotiated");
    const target = state.outcomes[0];
    const renewal = state.renewals[0];
    if (!target || !renewal) throw new Error("fixture missing");
    const base: RecordRenewalLedgerVerificationCommand = {
      kind: "record_ledger_verification",
      commandId: "verify-1",
      expectedRevision: state.revision,
      renewalId: target.renewalId,
      expectedRenewalFingerprint: fingerprintRenewal(renewal),
      sourceAttribution: attribution("ledger-proof"),
      occurredAt: "2026-07-10T12:00:00.000Z",
      calculationPolicyVersion: "ledger-v1",
      outcomeId: target.id,
      verificationSource: "ledger_transaction",
      verificationEvidenceId: "ledger-transaction:proof-1",
      verifiedAt: "2026-07-10T12:00:00.000Z",
      evidenceAmountCents: 1500,
    };
    expect(applyRenewalFinancialCommand(state, { ...base, evidenceAmountCents: 0 }, {
      resolvedEvidenceFingerprint: "ledger-proof",
    })).toMatchObject({ status: "rejected", reason: "invalid_command" });
    expect(applyRenewalFinancialCommand(state, { ...base, evidenceAmountCents: -1 }, {
      resolvedEvidenceFingerprint: "ledger-proof",
    })).toMatchObject({ status: "rejected", reason: "invalid_command" });
    expect(applyRenewalFinancialCommand(state, {
      ...base,
      occurredAt: "2026-06-30T12:00:00.000Z",
      verifiedAt: "2026-06-30T12:00:00.000Z",
    }, { resolvedEvidenceFingerprint: "ledger-proof" })).toMatchObject({
      status: "rejected",
      reason: "invalid_transition",
    });

    const verified = applyRenewalFinancialCommand(state, base, { resolvedEvidenceFingerprint: "ledger-proof" });
    expect(verified.status).toBe("applied");
    if (verified.status !== "applied") return;
    const secondOutcome = {
      ...verified.state.outcomes[0],
      id: "outcome:second-action",
      commandId: "second-action",
      commandFingerprint: "second-action-fingerprint",
      committedRevision: verified.state.revision,
      renewalId: "renewal-2",
      verificationStatus: "action_recorded" as const,
      verifiedCents: undefined,
      verifiedAt: undefined,
      verificationSource: undefined,
      verificationEvidenceId: undefined,
      verificationCommandId: undefined,
      verificationCommandFingerprint: undefined,
      verificationCommittedRevision: undefined,
    };
    const secondRenewal = { ...renewal, id: "renewal-2" };
    const duplicateState = {
      ...verified.state,
      renewals: [...verified.state.renewals, secondRenewal],
      outcomes: [...verified.state.outcomes, secondOutcome],
    } as RenewalFinancialStateV2;
    const reused: RecordRenewalLedgerVerificationCommand = {
      ...base,
      commandId: "verify-2",
      expectedRevision: duplicateState.revision,
      renewalId: "renewal-2",
      expectedRenewalFingerprint: fingerprintRenewal(secondRenewal),
      outcomeId: secondOutcome.id,
    };
    expect(applyRenewalFinancialCommand(duplicateState, reused, {
      resolvedEvidenceFingerprint: "ledger-proof",
    })).toMatchObject({ status: "rejected", reason: "evidence_reused" });
  });

  it("verifies a cancellation only after fresh complete scoped coverage proves the due window is empty", () => {
    const state = actionState("cancelled");
    const baseSnapshot = {
      transactions: [{
        id: "historical-transaction",
        date: "2026-06-10",
        amount: 20,
        merchantName: "Streaming",
        itemId: "item-1",
        accountId: "account-1",
      } as never],
      linkStore: linkStore("renewal-1"),
      linksCompatible: true,
      fetchedAt: OBSERVED_AT,
      stale: false,
      historyRetainedDays: 395,
      transactionSnapshot: { kind: "full", completeItemIds: ["item-1"], lastSyncedAt: OBSERVED_AT },
    };
    const commands = deriveRenewalLedgerVerificationCommands({
      state,
      snapshot: baseSnapshot,
      now: Date.parse(OBSERVED_AT),
    });
    expect(commands).toHaveLength(1);
    expect(commands[0]).toMatchObject({
      verificationSource: "ledger_absence_window",
      absenceWindowStart: "2026-07-07",
      absenceWindowEnd: "2026-07-17",
    });

    const relationship = baseSnapshot.linkStore.byRenewalId["renewal-1"];
    if (!relationship) throw new Error("relationship fixture missing");
    const closedRelationship = withFutureMatchingClosed(relationship, {
      renewal: state.renewals[0],
      endDate: "2026-07-01",
      closedBy: "lifecycle_suspended",
      now: OBSERVED_AT,
    });
    expect(closedRelationship.futureMatchingApproved).toBe(false);
    expect(deriveRenewalLedgerVerificationCommands({
      state,
      snapshot: {
        ...baseSnapshot,
        linkStore: {
          ...baseSnapshot.linkStore,
          byRenewalId: { "renewal-1": closedRelationship },
        },
      },
      now: Date.parse(OBSERVED_AT),
    })).toHaveLength(1);

    expect(deriveRenewalLedgerVerificationCommands({
      state,
      snapshot: {
        ...baseSnapshot,
        transactions: [
          ...baseSnapshot.transactions,
          { id: "late-charge", date: "2026-07-11", amount: 20, merchantName: "Streaming", itemId: "item-1" } as never,
        ],
      },
      now: Date.parse(OBSERVED_AT),
    })).toEqual([]);
    expect(deriveRenewalLedgerVerificationCommands({
      state,
      snapshot: {
        ...baseSnapshot,
        transactions: [
          ...baseSnapshot.transactions,
          { id: "moved-charge", date: "2026-07-11", amount: 20, merchantName: "Streaming", itemId: "item-2" } as never,
        ],
        transactionSnapshot: {
          ...baseSnapshot.transactionSnapshot,
          completeItemIds: ["item-1", "item-2"],
        },
      },
      now: Date.parse(OBSERVED_AT),
    })).toEqual([]);
    expect(deriveRenewalLedgerVerificationCommands({
      state,
      snapshot: { ...baseSnapshot, transactionSnapshot: { ...baseSnapshot.transactionSnapshot, kind: "preview" } },
      now: Date.parse(OBSERVED_AT),
    })).toEqual([]);
    expect(deriveRenewalLedgerVerificationCommands({
      state,
      snapshot: { ...baseSnapshot, fetchedAt: "2026-07-18T00:00:00.000Z" },
      now: Date.parse(OBSERVED_AT),
    })).toEqual([]);
  });

  it("does not attribute an empty due window to a cancellation effective on or after that window begins", () => {
    const state = actionState("cancelled", {
      occurredAt: "2026-07-07T12:00:00.000Z",
      effectiveDate: "2026-07-07",
    });
    const snapshot = {
      transactions: [{
        id: "historical-transaction",
        date: "2026-06-10",
        amount: 20,
        merchantName: "Streaming",
        itemId: "item-1",
        accountId: "account-1",
      } as never],
      linkStore: linkStore("renewal-1"),
      linksCompatible: true,
      fetchedAt: OBSERVED_AT,
      stale: false,
      historyRetainedDays: 395,
      transactionSnapshot: { kind: "full", completeItemIds: ["item-1"], lastSyncedAt: OBSERVED_AT },
    };

    expect(deriveRenewalLedgerVerificationCommands({
      state,
      snapshot,
      now: Date.parse(OBSERVED_AT),
    })).toEqual([]);

    const target = state.outcomes[0];
    const cancelledRenewal = state.renewals[0];
    if (!target || !cancelledRenewal) throw new Error("fixture missing");
    const forgedCommand: RecordRenewalLedgerVerificationCommand = {
      kind: "record_ledger_verification",
      commandId: "verify-late-cancellation",
      expectedRevision: state.revision,
      renewalId: target.renewalId,
      expectedRenewalFingerprint: fingerprintRenewal(cancelledRenewal),
      sourceAttribution: attribution("late-window-proof"),
      occurredAt: OBSERVED_AT,
      calculationPolicyVersion: "ledger-v1",
      outcomeId: target.id,
      verificationSource: "ledger_absence_window",
      verificationEvidenceId: "ledger-absence:late-window",
      verifiedAt: OBSERVED_AT,
      absenceWindowStart: "2026-07-07",
      absenceWindowEnd: "2026-07-17",
    };
    expect(applyRenewalFinancialCommand(state, forgedCommand, {
      resolvedEvidenceFingerprint: "late-window-proof",
    })).toMatchObject({ status: "rejected", reason: "invalid_transition" });
  });
});
