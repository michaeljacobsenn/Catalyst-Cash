import { describe, expect, it } from "vitest";

import { previewLegacyRenewalFinancialStateMigration } from "./migration";

const NOW = "2026-07-21T12:00:00.000Z";

describe("legacy renewal financial state migration preview", () => {
  it("is deterministic, additive, and assigns stable IDs without writing", () => {
    const input = {
      legacyRenewals: [{ name: "Streaming Plus", amount: 20, interval: 1, intervalUnit: "months" }],
      legacyOutcomes: [{
        kind: "cancelled",
        renewalId: "renewal-streaming-plus-2000-1-months",
        beforeCents: 24000,
        afterCents: 0,
        ts: "2026-07-20T12:00:00Z",
      }],
      previewedAt: NOW,
    };
    const first = previewLegacyRenewalFinancialStateMigration(input);
    const second = previewLegacyRenewalFinancialStateMigration(input);
    expect(first).toEqual(second);
    expect(first.status).toBe("ready");
    if (first.status !== "ready") return;
    expect(first.state.renewals[0]?.id).toBe("renewal-streaming-plus-2000-1-months");
    expect(first.state.outcomes[0]).toMatchObject({
      verificationStatus: "action_recorded",
      committedRevision: 0,
    });
    expect(first.state.migration).toMatchObject({
      source: "legacy_v1",
      legacyRenewalCount: 1,
      legacyOutcomeCount: 1,
      deduplicatedOutcomeCount: 0,
    });
  });

  it("preserves immutable history and only deduplicates exact legacy repeats", () => {
    const preview = previewLegacyRenewalFinancialStateMigration({
      legacyRenewals: [{ id: "renewal-1", name: "Streaming", amount: 20, interval: 1, intervalUnit: "months" }],
      legacyOutcomes: [
        { kind: "negotiated", renewalId: "renewal-1", beforeCents: 24000, afterCents: 18000, ts: 1 },
        { kind: "negotiated", renewalId: "renewal-1", beforeCents: 24000, afterCents: 12000, ts: 2 },
        { kind: "negotiated", renewalId: "renewal-1", beforeCents: 24000, afterCents: 12000, ts: 2 },
      ],
      previewedAt: NOW,
    });
    expect(preview.status).toBe("ready");
    if (preview.status !== "ready") return;
    expect(preview.state.outcomes).toHaveLength(2);
    expect(preview.state.outcomes[0]).toMatchObject({
      afterAnnualCents: 18000,
      endedAt: "1970-01-01T00:00:00.002Z",
    });
    expect(preview.state.outcomes[1]).toMatchObject({
      afterAnnualCents: 12000,
    });
    expect(preview.state.outcomes[1]).not.toHaveProperty("endedAt");
    expect(preview.state.migration?.deduplicatedOutcomeCount).toBe(1);
  });

  it("preserves verification, schedule, and ended-state evidence", () => {
    const preview = previewLegacyRenewalFinancialStateMigration({
      legacyRenewals: [{ id: "renewal-1", name: "Streaming", amount: 20, interval: 1, intervalUnit: "months" }],
      legacyOutcomes: [{
        kind: "negotiated",
        renewalId: "renewal-1",
        beforeCents: 24000,
        afterCents: 18000,
        cycleSavingsCents: 500,
        nextDue: "2026-08-01",
        interval: 1,
        intervalUnit: "months",
        ts: "2026-07-20T12:00:00Z",
        verificationStatus: "ledger_verified",
        verifiedCents: 100,
        verifiedAt: "2026-07-21T14:00:00Z",
        verificationSource: "ledger_transaction",
        verificationEvidenceId: "transaction-1",
        endedAt: "2026-07-21T18:00:00Z",
      }],
      previewedAt: NOW,
    });
    expect(preview.status).toBe("ready");
    if (preview.status !== "ready") return;
    expect(preview.state.outcomes[0]).toMatchObject({
      cycleSavingsCents: 500,
      nextDue: "2026-08-01",
      interval: 1,
      intervalUnit: "months",
      verificationStatus: "ledger_verified",
      verifiedCents: 100,
      verificationSource: "ledger_transaction",
      endedAt: "2026-07-21T18:00:00.000Z",
    });
  });

  it.each([
    ["non-array renewals", {}, [], "legacy_renewals_not_array"],
    ["non-array outcomes", [], {}, "legacy_outcomes_not_array"],
    ["invalid renewal", [{ id: "broken" }], [], "invalid_legacy_renewal"],
    ["invalid outcome", [], [{ kind: "cancelled" }], "invalid_legacy_outcome"],
    ["invalid outcome schedule", [], [{
      kind: "cancelled",
      renewalId: "renewal-1",
      beforeCents: 12000,
      afterCents: 0,
      ts: 1,
      interval: 0,
    }], "invalid_legacy_outcome"],
  ])("fails closed for %s", (_label, legacyRenewals, legacyOutcomes, issue) => {
    expect(previewLegacyRenewalFinancialStateMigration({
      legacyRenewals,
      legacyOutcomes,
      previewedAt: NOW,
    })).toMatchObject({ status: "corrupt", issues: expect.arrayContaining([issue]) });
  });
});
