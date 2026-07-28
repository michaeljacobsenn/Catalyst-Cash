import { describe, expect, it } from "vitest";
import { buildSignupBonusPayoutEvidence } from "../signupBonusPayoutEvidence.js";
import type { TransactionRecord } from "../tabs/transactionFeed/types";
import { buildValueProof } from "./model";

function txn(overrides: Partial<TransactionRecord>): TransactionRecord {
  return {
    id: "txn-1",
    date: "2026-03-10",
    amount: 100,
    category: "catch-all",
    description: "Purchase",
    linkedCardId: "card-citi",
    ...overrides,
  };
}

describe("value proof payout and renewal evidence", () => {
  it("records noncash receipt without inventing a USD value", () => {
    const confirmedAt = "2026-07-20T12:00:00.000Z";
    const payoutEvidence = buildSignupBonusPayoutEvidence({
      bonusId: "bonus-points",
      cardId: "card-points",
      rewardCurrency: "TEST_POINTS",
      startDate: "2026-04-01",
      postedRewardAmount: 60_000,
      postedAt: "2026-07-19",
      confirmedAt,
      referenceTime: confirmedAt,
      valuation: null,
    });
    const result = buildValueProof({
      period: "ytd",
      referenceDate: "2026-07-21",
      signupBonuses: [{
        id: "bonus-points",
        cardId: "card-points",
        cardName: "Points Card",
        rewardAmount: 60_000,
        rewardCurrency: "TEST_POINTS",
        spendRequired: 4_000,
        startDate: "2026-04-01",
        endDate: "2026-07-31",
        payoutEvidence,
      }],
    });

    expect(result.totalAttestedCents).toBe(0);
    expect(result.components.find((component) => component.component === "signup_bonus")?.uncountedLines).toEqual([
      expect.objectContaining({
        cents: 0,
        estimated: true,
        valueStatus: "user_attested",
        detail: expect.stringContaining("no current USD valuation"),
      }),
    ]);
  });

  it("keeps custom CPP payout and archive values visible only as excluded manual estimates", () => {
    const confirmedAt = "2026-07-20T12:00:00.000Z";
    const payoutEvidence = buildSignupBonusPayoutEvidence({
      bonusId: "bonus-custom-value",
      cardId: "card-custom-value",
      rewardCurrency: "CHASE_UR",
      postedRewardAmount: 60_000,
      postedAt: "2026-07-19",
      confirmedAt,
      referenceTime: confirmedAt,
      valuation: {
        valueUsd: 900,
        centsPerPoint: 1.5,
        source: "custom",
        valuedAt: confirmedAt,
      },
    });
    const result = buildValueProof({
      period: "ytd",
      referenceDate: "2026-07-21",
      signupBonuses: [{
        id: "bonus-custom-value",
        cardId: "card-custom-value",
        cardName: "Manual Value Card",
        rewardAmount: 60_000,
        rewardCurrency: "CHASE_UR",
        spendRequired: 4_000,
        payoutEvidence,
      }],
      signupBonusArchive: [{
        bonusId: "crafted-custom-archive",
        cardId: "card-crafted",
        cardName: "Crafted Archive",
        rewardAmount: 60_000,
        rewardCurrency: "CHASE_UR",
        rewardValue: 90_000,
        rewardValueEvidenceVerified: true,
        rewardValueSource: "custom",
        status: "completed",
        completedAt: "2026-07-18T12:00:00.000Z",
      }],
    });

    expect(payoutEvidence).toBeTruthy();
    expect(result.totalAttestedCents).toBe(0);
    expect(result.totalProjectedCents).toBe(0);
    expect(result.components.find((component) => component.component === "signup_bonus")?.uncountedLines).toEqual([
      expect.objectContaining({
        cents: 0,
        label: "Received · Manual Value Card",
        valueStatus: "user_attested",
        detail: expect.stringContaining("manual estimate excluded from automatic guidance"),
      }),
    ]);
  });

  it("excludes an exact same-card, date, and USD payout collision from the attested subtotal", () => {
    const confirmedAt = "2026-07-20T12:00:00.000Z";
    const payoutEvidence = buildSignupBonusPayoutEvidence({
      bonusId: "bonus-duplicate",
      cardId: "card-shared",
      rewardCurrency: "CASH",
      postedRewardAmount: 25,
      postedAt: "2026-07-18",
      confirmedAt,
      referenceTime: confirmedAt,
      valuation: { valueUsd: 25, centsPerPoint: 100, source: "cash", valuedAt: confirmedAt },
    });
    const result = buildValueProof({
      period: "ytd",
      referenceDate: "2026-07-21",
      signupBonuses: [{
        id: "bonus-duplicate",
        cardId: "card-shared",
        cardName: "Shared Card",
        rewardAmount: 25,
        rewardCurrency: "CASH",
        spendRequired: 100,
        payoutEvidence,
      }],
      cardIncentives: [{
        id: "incentive-duplicate",
        definitionId: "incentive:test",
        kind: "task_chain",
        cardId: "card-shared",
        cardName: "Shared Card",
        issuer: "Issuer",
        status: "received",
        createdAt: "2026-07-01T12:00:00.000Z",
        updatedAt: confirmedAt,
        accountOpenedAt: "2026-07-01",
        eligibilityConfirmedAt: "2026-07-01T12:00:00.000Z",
        confirmedPayout: {
          valueUsd: 25,
          postedAt: "2026-07-18",
          confirmedAt,
          confirmationSource: "user",
        },
      }],
    });

    expect(result.totalAttestedCents).toBe(2_500);
    expect(result.components.find((component) => component.component === "signup_bonus")?.uncountedLines).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ label: "Possible Duplicate · Shared Card", valueStatus: "reversed" }),
        expect.objectContaining({ label: "Confirmed received · Shared Card", valueStatus: "user_attested" }),
      ])
    );
  });

  it("separates user-confirmed issuer payouts from independently verified value", () => {
    const projected = {
      id: "tracked-discover",
      definitionId: "incentive:discover-match",
      kind: "earnings_match",
      cardId: "discover",
      cardName: "Discover it Cash Back",
      issuer: "Discover",
      status: "tracking",
      createdAt: "2026-07-13T20:00:00.000Z",
      updatedAt: "2026-07-13T20:00:00.000Z",
      accountOpenedAt: "2026-07-01",
      matchEndsAt: "2027-07-01",
      eligibilityConfirmedAt: "2026-07-13T20:00:00.000Z",
      projection: {
        estimatedValueUsd: 999,
        calculatedAt: "2026-07-13T20:00:00.000Z",
        label: "estimate",
      },
      realizedValueUsd: 999,
    };
    const projectedOnly = buildValueProof({
      period: "ytd",
      referenceDate: "2026-07-20",
      cardIncentives: [
        projected,
        {
          ...projected,
          id: "tracked-rise",
          definitionId: "incentive:rise",
          kind: "task_chain",
          cardId: "rise",
          cardName: "Chase Freedom Rise",
          issuer: "Chase",
          status: "holding",
          projection: {
            estimatedValueUsd: 25,
            calculatedAt: "2026-07-13T20:00:00.000Z",
            label: "estimate",
          },
        },
      ],
    });

    expect(projectedOnly.totalFoundCents).toBe(0);
    expect(projectedOnly.foundLines).toEqual([]);

    const confirmed = buildValueProof({
      period: "ytd",
      referenceDate: "2026-07-20",
      cardIncentives: [{
        ...projected,
        status: "received",
        confirmedPayout: {
          valueUsd: 12.34,
          postedAt: "2026-07-18",
          confirmedAt: "2026-07-19T12:00:00.000Z",
          confirmationSource: "user",
        },
        archivedAt: "2026-07-20T10:00:00.000Z",
      }],
    });

    expect(confirmed.totalFoundCents).toBe(0);
    expect(confirmed.totalAttestedCents).toBe(1234);
    expect(confirmed.components.find((component) => component.component === "signup_bonus")?.uncountedLines).toEqual([
      expect.objectContaining({
        cents: 1234,
        label: "Confirmed received · Discover it Cash Back",
        detail: expect.stringContaining("Projected value is excluded"),
        source: "Issuer-reported · user confirmed",
        valueStatus: "user_attested",
      }),
    ]);
  });

  it("keeps cessation-inferred renewal tombstones projected until ledger verification", () => {
    const huluCharges = [
      txn({ id: "hulu-1", date: "2026-02-14", amount: 18.99, merchantName: "Hulu" }),
      txn({ id: "hulu-2", date: "2026-03-14", amount: 18.99, merchantName: "Hulu" }),
      txn({ id: "hulu-3", date: "2026-04-14", amount: 18.99, merchantName: "Hulu" }),
    ];
    const deletedRenewalKeys = [
      "merchant:hulu|amount:1899",
      "merchant:hulu|amount:1899|cadence:1:months",
      "merchant:hulu|amount:1899|day:14",
      "id:ren-1",
    ];
    const allTime = buildValueProof({
      period: "all_time",
      referenceDate: "2026-06-11",
      transactions: huluCharges,
      deletedRenewalKeys,
    });
    const ytd = buildValueProof({
      period: "ytd",
      referenceDate: "2026-06-11",
      transactions: huluCharges,
      deletedRenewalKeys,
    });

    expect(allTime.totalFoundCents).toBe(0);
    expect(allTime.totalProjectedCents).toBe(1899);
    expect(allTime.foundLines).toHaveLength(0);
    expect(ytd.totalFoundCents).toBe(0);
  });

  it("re-evaluates legacy tombstones on load, demoting false positives to visible uncounted removed items", () => {
    const result = buildValueProof({
      period: "all_time",
      referenceDate: "2026-06-11",
      transactions: [
        txn({ id: "hulu-1", date: "2026-02-14", amount: 18.99, merchantName: "Hulu" }),
        txn({ id: "hulu-2", date: "2026-03-14", amount: 18.99, merchantName: "Hulu" }),
        txn({ id: "acura-1", date: "2026-02-01", amount: 682, merchantName: "ACURA FINANCIAL SVCS PAYMT" }),
        txn({ id: "acura-2", date: "2026-03-01", amount: 682, merchantName: "ACURA FINANCIAL SVCS PAYMT" }),
        txn({ id: "acura-3", date: "2026-04-01", amount: 682, merchantName: "ACURA FINANCIAL SVCS PAYMT" }),
      ],
      deletedRenewalKeys: [
        "merchant:hulu|amount:1899",
        "merchant:acura loan payment|amount:68200",
        "merchant:gifts annual|amount:350000",
        "merchant:sirius xm|amount:1699",
        "merchant:siriusxm radio|amount:1699",
      ],
    });

    const renewalComponent = result.components.find((component) => component.component === "renewal_savings");
    expect(result.totalFoundCents).toBe(0);
    expect(result.totalProjectedCents).toBe(1899);
    expect(renewalComponent?.foundCents).toBe(0);
    expect(renewalComponent?.uncountedLines?.map((line) => line.label)).toEqual([
      "Hulu",
      "Gifts Annual",
      "Acura Loan Payment",
      "Sirius Xm",
    ]);
    expect(renewalComponent?.uncountedLines?.map((line) => line.detail)).toEqual([
      "Billing stopped — one estimated $18.99 charge avoided. Ledger verification is still required",
      "No repeat charges found for this item",
      "Loan, card, or transfer-style payment — not a countable service",
      "No repeat charges found for this item",
    ]);
    expect(result.foundLines).toEqual([]);
  });

  it("does not count either a cancellation tombstone or action-recorded outcome as verified", () => {
    const cancelledGym = {
      id: "ren-gym",
      name: "Gym Membership",
      amount: 45,
      interval: 1,
      intervalUnit: "months",
      nextDue: "2026-05-15",
      status: "cancelled" as const,
    };
    const withoutOutcome = buildValueProof({
      period: "all_time",
      referenceDate: "2026-06-11",
      deletedRenewalKeys: ["merchant:gym membership|amount:4500", "id:ren-gym"],
      trackedRenewals: [cancelledGym],
    });
    const withOutcome = buildValueProof({
      period: "all_time",
      referenceDate: "2026-06-11",
      deletedRenewalKeys: ["merchant:gym membership|amount:4500", "id:ren-gym"],
      trackedRenewals: [cancelledGym],
      explicitSavingsOutcomes: [{ kind: "cancelled", beforeCents: 54000, afterCents: 0, cycleSavingsCents: 4500, nextDue: "2026-05-15", interval: 1, intervalUnit: "months", ts: "2026-05-01T00:00:00Z", renewalId: "ren-gym", label: "Gym Membership" }],
    });

    expect(withoutOutcome.totalFoundCents).toBe(0);
    expect(withoutOutcome.totalProjectedCents).toBe(4500);
    expect(withOutcome.totalFoundCents).toBe(0);
    expect(withOutcome.totalProjectedCents).toBe(54000);
    expect(withOutcome.components.find((component) => component.component === "renewal_savings")?.uncountedLines?.map((line) => line.source)).toEqual([
      "Savings outcome provider",
    ]);
    expect(withOutcome.components.find((component) => component.component === "renewal_savings")?.uncountedLines?.[0]).toMatchObject({
      label: "Gym Membership",
      detail: "Action recorded; projected savings await ledger verification",
    });
  });

  it("counts only explicitly ledger-verified renewal value", () => {
    const result = buildValueProof({
      period: "ytd",
      referenceDate: "2026-04-15",
      explicitSavingsOutcomes: [
        { kind: "cancelled", beforeCents: 12000, afterCents: 0, cycleSavingsCents: 1000, nextDue: "2026-01-15", interval: 1, intervalUnit: "months", ts: "2026-01-01T00:00:00Z", renewalId: "ren-1", label: "Plan", verificationStatus: "ledger_verified", verifiedCents: 3000, verifiedAt: "2026-04-01T00:00:00Z", verificationSource: "ledger_transaction", verificationEvidenceId: "ledger-proof-1", calculationPolicyVersion: "renewal-v2" },
        { kind: "renewal", beforeCents: 1000, afterCents: 1000, ts: "2026-04-02T00:00:00Z", renewalId: "ren-2" },
        { kind: "renewal", beforeCents: 500, afterCents: 1000, ts: "2026-04-03T00:00:00Z", renewalId: "ren-3" },
      ],
    });

    expect(result.totalFoundCents).toBe(3000);
    expect(result.foundLines[0]).toMatchObject({
      label: "Plan",
      detail: "$30 verified from matched ledger evidence",
      valueStatus: "evidence_verified",
    });
  });

  it("recognizes each renewal outcome in its correct period without demoting old verification", () => {
    const result = buildValueProof({
      period: "ytd",
      referenceDate: "2026-07-21",
      explicitSavingsOutcomes: [
        { kind: "cancelled", beforeCents: 12000, afterCents: 0, ts: "2025-01-01T00:00:00Z", renewalId: "old-verified", label: "Old Verified", verificationStatus: "ledger_verified", verifiedCents: 3000, verifiedAt: "2025-04-01T00:00:00Z", verificationSource: "ledger_transaction", verificationEvidenceId: "ledger-old", calculationPolicyVersion: "renewal-v2" },
        { kind: "cancelled", beforeCents: 12000, afterCents: 0, ts: "2026-01-01T00:00:00Z", renewalId: "current-verified", label: "Current Verified", verificationStatus: "ledger_verified", verifiedCents: 2000, verifiedAt: "2026-04-01T00:00:00Z", verificationSource: "ledger_transaction", verificationEvidenceId: "ledger-current", calculationPolicyVersion: "renewal-v2" },
        { kind: "cancelled", beforeCents: 14400, afterCents: 0, ts: "2025-06-01T00:00:00Z", renewalId: "old-projected", label: "Old Projected", verificationStatus: "action_recorded" },
        { kind: "cancelled", beforeCents: 18000, afterCents: 0, ts: "2026-06-01T00:00:00Z", renewalId: "current-projected", label: "Current Projected", verificationStatus: "action_recorded" },
        { kind: "negotiated", beforeCents: 24000, afterCents: 18000, ts: "2025-12-01T00:00:00Z", renewalId: "current-attested", label: "Current Attested", verificationStatus: "user_attested", verifiedCents: 500, verifiedAt: "2026-02-01T00:00:00Z", verificationSource: "user_attestation", verificationEvidenceId: "attestation-current", calculationPolicyVersion: "renewal-v2" },
        { kind: "negotiated", beforeCents: 24000, afterCents: 18000, ts: "2026-01-01T00:00:00Z", renewalId: "old-attested", label: "Old Attested", verificationStatus: "user_attested", verifiedCents: 400, verifiedAt: "2025-12-31T00:00:00Z", verificationSource: "user_attestation", verificationEvidenceId: "attestation-old", calculationPolicyVersion: "renewal-v2" },
        { kind: "cancelled", beforeCents: 9600, afterCents: 0, ts: "2025-03-01T00:00:00Z", renewalId: "current-reversed", label: "Current Reversed", verificationStatus: "reversed", reversedAt: "2026-03-01T00:00:00Z" },
      ],
    });

    expect(result.totalFoundCents).toBe(2000);
    expect(result.totalProjectedCents).toBe(18000);
    expect(result.totalAttestedCents).toBe(500);
    expect(result.components.find((component) => component.component === "renewal_savings")?.uncountedLines?.map((line) => line.label)).toEqual([
      "Current Projected",
      "Current Attested",
      "Current Reversed",
    ]);
    expect(result.components.find((component) => component.component === "renewal_savings")?.uncountedLines).toEqual([
      expect.objectContaining({ label: "Current Projected", ts: Date.parse("2026-06-01T00:00:00Z") }),
      expect.objectContaining({ label: "Current Attested", ts: Date.parse("2026-02-01T00:00:00Z") }),
      expect.objectContaining({ label: "Current Reversed", ts: Date.parse("2026-03-01T00:00:00Z") }),
    ]);
    expect(JSON.stringify(result)).not.toContain("Old Verified");
    expect(JSON.stringify(result)).not.toContain("Old Projected");
    expect(JSON.stringify(result)).not.toContain("Old Attested");
  });

  it("demotes active-again legacy outcomes without endedAt to uncounted renewal rows", () => {
    const result = buildValueProof({
      period: "all_time",
      referenceDate: "2026-06-11",
      trackedRenewals: [{ name: "Streaming Plus", amount: 15, interval: 1, intervalUnit: "months", nextDue: "2026-07-15" }],
      explicitSavingsOutcomes: [
        {
          kind: "cancelled",
          beforeCents: 18000,
          afterCents: 0,
          ts: "2026-01-01T00:00:00Z",
          renewalId: "renewal-streaming-plus-1500-1-months-2026-03-15",
        },
      ],
    });

    const renewalComponent = result.components.find((component) => component.component === "renewal_savings");
    expect(result.totalFoundCents).toBe(0);
    expect(renewalComponent?.uncountedLines).toEqual([
      expect.objectContaining({
        label: "Streaming Plus",
        detail: "Subscription is active again; savings outcome needs an ended date",
      }),
    ]);
  });
});
