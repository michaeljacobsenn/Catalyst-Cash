import { describe, expect, it } from "vitest";

import { createEmptyRenewalFinancialState, fingerprintRenewal } from "./normalize";
import { applyRenewalFinancialCommand } from "./reducer";
import type { RenewalFinancialCommand, RenewalFinancialStateV2 } from "./types";

const NOW = "2026-07-21T12:00:00.000Z";
const EVIDENCE = "evidence-abc";
const renewal = { id: "renewal-1", name: "Streaming", amount: 20, interval: 1, intervalUnit: "months" };

function state(): RenewalFinancialStateV2 {
  return { ...createEmptyRenewalFinancialState(NOW), renewals: [renewal] };
}

function cancellation(overrides: Partial<RenewalFinancialCommand> = {}): RenewalFinancialCommand {
  return {
    commandId: "command-cancel-1",
    kind: "record_cancellation",
    expectedRevision: 0,
    renewalId: "renewal-1",
    expectedRenewalFingerprint: fingerprintRenewal(renewal),
    sourceAttribution: {
      sourceType: "renewal_savings",
      opportunityId: "opportunity-1",
      evidenceFingerprint: EVIDENCE,
      observedAt: "2026-07-21",
    },
    occurredAt: NOW,
    calculationPolicyVersion: "renewal-v1",
    effectiveDate: "2026-07-21",
    ...overrides,
  } as RenewalFinancialCommand;
}

describe("renewal financial command reducer", () => {
  it("atomically derives the renewal mutation, action-recorded outcome, and receipt", () => {
    const result = applyRenewalFinancialCommand(state(), cancellation(), { resolvedEvidenceFingerprint: EVIDENCE });
    expect(result.status).toBe("applied");
    if (result.status !== "applied") return;
    expect(result.state.revision).toBe(1);
    expect(result.state.renewals[0]).toMatchObject({ status: "cancelled", isCancelled: true, cancelledAt: "2026-07-21" });
    expect(result.state.outcomes).toEqual([
      expect.objectContaining({
        commandId: "command-cancel-1",
        kind: "cancelled",
        beforeAnnualCents: 24000,
        afterAnnualCents: 0,
        verificationStatus: "action_recorded",
      }),
    ]);
    expect(result.state.recentReceipts[0]).toMatchObject({ commandId: "command-cancel-1", committedRevision: 1 });
  });

  it("is idempotent even when the original expected revision is now stale", () => {
    const first = applyRenewalFinancialCommand(state(), cancellation(), { resolvedEvidenceFingerprint: EVIDENCE });
    expect(first.status).toBe("applied");
    if (first.status !== "applied") return;
    const duplicate = applyRenewalFinancialCommand(first.state, cancellation(), { resolvedEvidenceFingerprint: EVIDENCE });
    expect(duplicate.status).toBe("already_applied");
    expect(duplicate.state.outcomes).toHaveLength(1);
    expect(duplicate.state.revision).toBe(1);
  });

  it("rejects command-ID reuse with different content", () => {
    const first = applyRenewalFinancialCommand(state(), cancellation(), { resolvedEvidenceFingerprint: EVIDENCE });
    expect(first.status).toBe("applied");
    if (first.status !== "applied") return;
    const conflict = applyRenewalFinancialCommand(
      first.state,
      cancellation({ effectiveDate: "2026-07-22" } as Partial<RenewalFinancialCommand>),
      { resolvedEvidenceFingerprint: EVIDENCE }
    );
    expect(conflict).toMatchObject({ status: "rejected", reason: "command_id_conflict" });
  });

  it.each([
    ["stale revision", cancellation({ expectedRevision: 1 }), EVIDENCE, "stale_revision"],
    ["changed renewal", cancellation({ expectedRenewalFingerprint: "different" }), EVIDENCE, "renewal_changed"],
    ["changed evidence", cancellation(), "different", "evidence_changed"],
    ["missing renewal", cancellation({ renewalId: "missing" }), EVIDENCE, "renewal_missing"],
  ])("rejects %s", (_label, command, evidence, reason) => {
    expect(applyRenewalFinancialCommand(state(), command as RenewalFinancialCommand, {
      resolvedEvidenceFingerprint: evidence,
    })).toMatchObject({ status: "rejected", reason });
  });

  it("records only a strictly lower negotiated cycle amount", () => {
    const command: RenewalFinancialCommand = {
      ...cancellation(),
      commandId: "command-negotiate-1",
      kind: "record_negotiation",
      nextCycleAmountCents: 1500,
    };
    const result = applyRenewalFinancialCommand(state(), command, { resolvedEvidenceFingerprint: EVIDENCE });
    expect(result.status).toBe("applied");
    if (result.status !== "applied") return;
    expect(result.state.renewals[0]).toMatchObject({ amount: 15, savingsOutcomeKind: "negotiated" });
    expect(result.state.outcomes[0]).toMatchObject({ beforeAnnualCents: 24000, afterAnnualCents: 18000 });

    expect(applyRenewalFinancialCommand(state(), { ...command, nextCycleAmountCents: 2000 }, {
      resolvedEvidenceFingerprint: EVIDENCE,
    })).toMatchObject({ status: "rejected", reason: "invalid_transition" });
  });

  it("retains idempotency after a receipt is compacted because outcomes keep command identity", () => {
    const first = applyRenewalFinancialCommand(state(), cancellation(), { resolvedEvidenceFingerprint: EVIDENCE });
    expect(first.status).toBe("applied");
    if (first.status !== "applied") return;
    const compacted = { ...first.state, recentReceipts: [] };
    expect(applyRenewalFinancialCommand(compacted, cancellation(), {
      resolvedEvidenceFingerprint: EVIDENCE,
    })).toMatchObject({ status: "already_applied" });
  });

  it("ends an earlier active outcome when a later command supersedes it", () => {
    const negotiation: RenewalFinancialCommand = {
      ...cancellation(),
      commandId: "command-negotiate-1",
      kind: "record_negotiation",
      nextCycleAmountCents: 1500,
    };
    const first = applyRenewalFinancialCommand(state(), negotiation, { resolvedEvidenceFingerprint: EVIDENCE });
    expect(first.status).toBe("applied");
    if (first.status !== "applied") return;
    const currentRenewal = first.state.renewals[0];
    if (!currentRenewal) return;
    const laterCancellation = cancellation({
      commandId: "command-cancel-2",
      expectedRevision: 1,
      expectedRenewalFingerprint: fingerprintRenewal(currentRenewal),
      occurredAt: "2026-07-21T18:00:00.000Z",
      effectiveDate: "2026-07-22",
    } as Partial<RenewalFinancialCommand>);
    const second = applyRenewalFinancialCommand(first.state, laterCancellation, {
      resolvedEvidenceFingerprint: EVIDENCE,
    });
    expect(second.status).toBe("applied");
    if (second.status !== "applied") return;
    expect(second.state.outcomes[0]).toMatchObject({
      endedAt: "2026-07-21T18:00:00.000Z",
      supersededByCommandId: "command-cancel-2",
    });
    expect(second.state.outcomes[1]).toMatchObject({ kind: "cancelled" });
  });
});
