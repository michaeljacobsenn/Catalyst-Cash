import { describe, expect, it } from "vitest";

import {
  createEmptyRenewalFinancialState,
  fingerprintRenewal,
  normalizePendingRenewalFinancialCommand,
  normalizeRenewalFinancialState,
} from "./normalize";
import { RENEWAL_FINANCIAL_STATE_SCHEMA_VERSION } from "./types";

const NOW = "2026-07-21T12:00:00.000Z";

describe("renewal financial state normalization", () => {
  it("creates a versioned empty envelope with an explicit revision", () => {
    expect(createEmptyRenewalFinancialState(NOW)).toEqual({
      schemaVersion: RENEWAL_FINANCIAL_STATE_SCHEMA_VERSION,
      revision: 0,
      updatedAt: NOW,
      renewals: [],
      outcomes: [],
      recentReceipts: [],
      compatibilityShadowRevision: 0,
    });
  });

  it("distinguishes future versions from corrupt envelopes", () => {
    expect(normalizeRenewalFinancialState({ schemaVersion: 99 }).status).toBe("future_version");
    expect(normalizeRenewalFinancialState({ schemaVersion: 2 }).status).toBe("corrupt");
    expect(normalizeRenewalFinancialState([]).status).toBe("corrupt");
  });

  it("rejects duplicate identities and shadow revisions ahead of canonical state", () => {
    const renewal = { id: "renewal-1", name: "Service", amount: 20, interval: 1, intervalUnit: "months" };
    expect(normalizeRenewalFinancialState({
      ...createEmptyRenewalFinancialState(NOW),
      renewals: [renewal, renewal],
    }).status).toBe("corrupt");
    expect(normalizeRenewalFinancialState({
      ...createEmptyRenewalFinancialState(NOW),
      compatibilityShadowRevision: 1,
    }).status).toBe("corrupt");
  });

  it("rejects records ahead of the envelope revision and mismatched receipts", () => {
    const outcome = {
      id: "outcome-1",
      commandId: "command-1",
      commandFingerprint: "fingerprint-1",
      committedRevision: 1,
      kind: "cancelled",
      renewalId: "renewal-1",
      beforeAnnualCents: 12000,
      afterAnnualCents: 0,
      actionRecordedAt: NOW,
      verificationStatus: "action_recorded",
    };
    expect(normalizeRenewalFinancialState({
      ...createEmptyRenewalFinancialState(NOW),
      outcomes: [outcome],
    })).toMatchObject({ status: "corrupt", issues: ["record_revision_ahead_of_state"] });

    expect(normalizeRenewalFinancialState({
      ...createEmptyRenewalFinancialState(NOW),
      revision: 1,
      outcomes: [outcome],
      recentReceipts: [{
        commandId: "command-1",
        commandFingerprint: "different",
        committedRevision: 1,
        committedAt: NOW,
        renewalId: "renewal-1",
        outcomeId: "outcome-1",
      }],
    })).toMatchObject({ status: "corrupt", issues: ["receipt_outcome_mismatch"] });
  });

  it("fingerprints only the renewal fields that guard a financial transition", () => {
    const renewal = { id: "renewal-1", name: "Service", amount: 20, interval: 1, intervalUnit: "months" };
    expect(fingerprintRenewal({ ...renewal, category: "subs" })).toBe(fingerprintRenewal({ ...renewal, category: "other" }));
    expect(fingerprintRenewal({ ...renewal, amount: 21 })).not.toBe(fingerprintRenewal(renewal));
  });

  it("rejects future and internally inconsistent pending journals", () => {
    expect(normalizePendingRenewalFinancialCommand({ schemaVersion: 2 }).status).toBe("future_version");
    expect(normalizePendingRenewalFinancialCommand({
      schemaVersion: 1,
      preparedAt: NOW,
      preparedAgainstRevision: 2,
      command: {
        commandId: "command-1",
        kind: "record_cancellation",
        expectedRevision: 1,
        renewalId: "renewal-1",
        expectedRenewalFingerprint: "renewal-fingerprint",
        sourceAttribution: {
          sourceType: "renewal_savings",
          opportunityId: "opportunity-1",
          evidenceFingerprint: "evidence-1",
          observedAt: "2026-07-21",
        },
        occurredAt: NOW,
        calculationPolicyVersion: "renewal-v1",
        effectiveDate: "2026-07-21",
      },
    }).status).toBe("corrupt");
  });
});
