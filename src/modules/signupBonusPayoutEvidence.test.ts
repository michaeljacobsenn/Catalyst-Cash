import { describe, expect, it } from "vitest";

import {
  buildSignupBonusPayoutEvidence,
  buildSignupBonusPayoutSubjectFingerprint,
  isSignupBonusPayoutValuationEvidenceVerified,
  normalizeSignupBonusPayoutEvidence,
} from "./signupBonusPayoutEvidence";
import { normalizeSignupBonuses } from "./signupBonuses";

const SUBJECT = {
  bonusId: "bonus-1",
  cardId: "card-1",
  rewardCurrency: "CHASE_UR",
  startDate: "2026-04-01",
};
const CONFIRMED_AT = "2026-07-20T15:00:00.000Z";
const REFERENCE_TIME = "2026-07-20T15:01:00.000Z";

function buildPointsEvidence() {
  return buildSignupBonusPayoutEvidence({
    ...SUBJECT,
    postedRewardAmount: 60_000,
    postedAt: "2026-07-18",
    confirmedAt: CONFIRMED_AT,
    referenceTime: REFERENCE_TIME,
    valuation: {
      valueUsd: 750,
      centsPerPoint: 1.25,
      source: "catalog",
      sourceUrl: "https://issuer.example/rewards/value",
      reviewedAt: "2026-07-15",
      valuedAt: "2026-07-20T14:59:00.000Z",
    },
  });
}

describe("signup bonus payout evidence", () => {
  it("builds versioned issuer-activity evidence with a frozen sourced valuation", () => {
    expect(buildPointsEvidence()).toMatchObject({
      version: 1,
      postedRewardAmount: 60_000,
      rewardCurrency: "CHASE_UR",
      postedAt: "2026-07-18",
      confirmedAt: CONFIRMED_AT,
      confirmationSource: "user_issuer_activity",
      subjectFingerprint: expect.stringMatching(/^sbs1-[0-9a-f]{16}$/),
      fingerprint: expect.stringMatching(/^sbp1-[0-9a-f]{16}$/),
      valuation: {
        version: 1,
        valueUsd: 750,
        centsPerPoint: 1.25,
        source: "catalog",
        sourceUrl: "https://issuer.example/rewards/value",
        reviewedAt: "2026-07-15",
        valuedAt: "2026-07-20T14:59:00.000Z",
        fingerprint: expect.stringMatching(/^sbv1-[0-9a-f]{16}$/),
      },
    });
  });

  it("allows receipt confirmation without claiming an unsupported dollar value", () => {
    expect(buildSignupBonusPayoutEvidence({
      ...SUBJECT,
      postedRewardAmount: 60_000,
      postedAt: "2026-07-18",
      confirmedAt: CONFIRMED_AT,
      referenceTime: REFERENCE_TIME,
      valuation: null,
    })).toMatchObject({
      postedRewardAmount: 60_000,
      valuation: null,
    });
  });

  it("preserves custom CPP only as a manual estimate outside automatic guidance", () => {
    const custom = buildSignupBonusPayoutEvidence({
      ...SUBJECT,
      postedRewardAmount: 60_000,
      postedAt: "2026-07-18",
      confirmedAt: CONFIRMED_AT,
      referenceTime: REFERENCE_TIME,
      valuation: {
        valueUsd: 900,
        centsPerPoint: 1.5,
        source: "custom",
        valuedAt: "2026-07-20T14:59:00.000Z",
      },
    });
    expect(custom?.valuation).toMatchObject({ valueUsd: 900, source: "custom" });
    expect(isSignupBonusPayoutValuationEvidenceVerified(custom)).toBe(false);

    const craftedCatalog = buildSignupBonusPayoutEvidence({
      ...SUBJECT,
      postedRewardAmount: 60_000,
      postedAt: "2026-07-18",
      confirmedAt: CONFIRMED_AT,
      referenceTime: REFERENCE_TIME,
      valuation: {
        valueUsd: 900,
        centsPerPoint: 1.5,
        source: "catalog",
        sourceUrl: "https://attacker.example/value",
        reviewedAt: "2026-07-15",
        valuedAt: "2026-07-20T14:59:00.000Z",
      },
    });
    expect(craftedCatalog).toBeTruthy();
    expect(isSignupBonusPayoutValuationEvidenceVerified(craftedCatalog)).toBe(false);
  });

  it("requires exact cash math and does not accept cash semantics for points", () => {
    const cash = buildSignupBonusPayoutEvidence({
      bonusId: "cash-bonus",
      cardId: "card-1",
      rewardCurrency: "USD",
      startDate: "2026-04-01",
      postedRewardAmount: 250,
      postedAt: "2026-07-18",
      confirmedAt: CONFIRMED_AT,
      referenceTime: REFERENCE_TIME,
      valuation: {
        valueUsd: 250,
        centsPerPoint: 100,
        source: "cash",
        valuedAt: CONFIRMED_AT,
      },
    });
    expect(cash?.valuation).toMatchObject({ valueUsd: 250, source: "cash" });
    expect(isSignupBonusPayoutValuationEvidenceVerified(cash)).toBe(true);
    expect(buildSignupBonusPayoutEvidence({
      ...SUBJECT,
      postedRewardAmount: 60_000,
      postedAt: "2026-07-18",
      confirmedAt: CONFIRMED_AT,
      referenceTime: REFERENCE_TIME,
      valuation: {
        valueUsd: 60_000,
        centsPerPoint: 100,
        source: "cash",
        valuedAt: CONFIRMED_AT,
      },
    })).toBeNull();
  });

  it("rejects inconsistent dollar math and stale or unsourced catalog valuations", () => {
    const base = {
      ...SUBJECT,
      postedRewardAmount: 60_000,
      postedAt: "2026-07-18",
      confirmedAt: CONFIRMED_AT,
      referenceTime: REFERENCE_TIME,
    };
    expect(buildSignupBonusPayoutEvidence({
      ...base,
      valuation: {
        valueUsd: 900,
        centsPerPoint: 1.25,
        source: "catalog",
        sourceUrl: "https://issuer.example/rewards/value",
        reviewedAt: "2026-07-15",
        valuedAt: CONFIRMED_AT,
      },
    })).toBeNull();
    expect(buildSignupBonusPayoutEvidence({
      ...base,
      valuation: {
        valueUsd: 750,
        centsPerPoint: 1.25,
        source: "catalog",
        sourceUrl: "http://issuer.example/rewards/value",
        reviewedAt: "2026-07-15",
        valuedAt: CONFIRMED_AT,
      },
    })).toBeNull();
    expect(buildSignupBonusPayoutEvidence({
      ...base,
      valuation: {
        valueUsd: 750,
        centsPerPoint: 1.25,
        source: "catalog",
        sourceUrl: "https://issuer.example/rewards/value",
        reviewedAt: "2026-05-01",
        valuedAt: CONFIRMED_AT,
      },
    })).toBeNull();
  });

  it("enforces the seven-day valuation freshness SLA at snapshot creation", () => {
    const base = {
      ...SUBJECT,
      postedRewardAmount: 60_000,
      postedAt: "2026-07-18",
      confirmedAt: CONFIRMED_AT,
      referenceTime: REFERENCE_TIME,
    };
    const valuation = (reviewedAt: string) => ({
      valueUsd: 750,
      centsPerPoint: 1.25,
      source: "catalog",
      sourceUrl: "https://issuer.example/rewards/value",
      reviewedAt,
      valuedAt: CONFIRMED_AT,
    });
    expect(buildSignupBonusPayoutEvidence({
      ...base,
      valuation: valuation("2026-07-13"),
    })).toBeTruthy();
    expect(buildSignupBonusPayoutEvidence({
      ...base,
      valuation: valuation("2026-07-12"),
    })).toBeNull();
  });

  it("allows a one-day UTC boundary for local posting dates but rejects impossible chronology", () => {
    expect(buildSignupBonusPayoutEvidence({
      ...SUBJECT,
      postedRewardAmount: 60_000,
      postedAt: "2026-07-21",
      confirmedAt: CONFIRMED_AT,
      referenceTime: REFERENCE_TIME,
    })).toBeTruthy();
    expect(buildSignupBonusPayoutEvidence({
      ...SUBJECT,
      postedRewardAmount: 60_000,
      postedAt: "2026-07-22",
      confirmedAt: CONFIRMED_AT,
      referenceTime: REFERENCE_TIME,
    })).toBeNull();
    expect(buildSignupBonusPayoutEvidence({
      ...SUBJECT,
      postedRewardAmount: 60_000,
      postedAt: "2026-07-18",
      confirmedAt: "2026-07-21T15:00:00.000Z",
      referenceTime: REFERENCE_TIME,
    })).toBeNull();
    expect(buildSignupBonusPayoutEvidence({
      ...SUBJECT,
      postedRewardAmount: 60_000,
      postedAt: "2026-03-31",
      confirmedAt: CONFIRMED_AT,
      referenceTime: REFERENCE_TIME,
    })).toBeNull();
    expect(buildSignupBonusPayoutEvidence({
      ...SUBJECT,
      postedRewardAmount: 60_000,
      postedAt: "2026-07-18",
      confirmedAt: "2026-02-30T15:00:00.000Z",
      referenceTime: REFERENCE_TIME,
    })).toBeNull();
  });

  it("rejects invalid amounts and unsafe subject identifiers", () => {
    const base = {
      ...SUBJECT,
      postedAt: "2026-07-18",
      confirmedAt: CONFIRMED_AT,
      referenceTime: REFERENCE_TIME,
    };
    expect(buildSignupBonusPayoutEvidence({ ...base, postedRewardAmount: 0 })).toBeNull();
    expect(buildSignupBonusPayoutEvidence({ ...base, postedRewardAmount: Number.POSITIVE_INFINITY })).toBeNull();
    expect(buildSignupBonusPayoutEvidence({ ...base, postedRewardAmount: 100_000_001 })).toBeNull();
    expect(buildSignupBonusPayoutEvidence({ ...base, postedRewardAmount: "points:60000" })).toBeNull();
    expect(buildSignupBonusPayoutSubjectFingerprint({
      bonusId: "bonus\u202E1",
      cardId: "card-1",
      rewardCurrency: "CHASE_UR",
    })).toBeNull();
  });

  it("normalizes only exact, untampered evidence bound to the same card and currency", () => {
    const evidence = buildPointsEvidence();
    expect(evidence).toBeTruthy();
    expect(normalizeSignupBonusPayoutEvidence(evidence, {
      ...SUBJECT,
      referenceTime: REFERENCE_TIME,
    })).toEqual(evidence);
    expect(normalizeSignupBonusPayoutEvidence(evidence, {
      ...SUBJECT,
      cardId: "different-card",
      referenceTime: REFERENCE_TIME,
    })).toBeNull();
    expect(normalizeSignupBonusPayoutEvidence(evidence, {
      ...SUBJECT,
      rewardCurrency: "AMEX_MR",
      referenceTime: REFERENCE_TIME,
    })).toBeNull();
    expect(normalizeSignupBonusPayoutEvidence({
      ...evidence,
      postedRewardAmount: 70_000,
    }, {
      ...SUBJECT,
      referenceTime: REFERENCE_TIME,
    })).toBeNull();
    expect(normalizeSignupBonusPayoutEvidence({
      ...evidence,
      rewardCurrency: "AMEX_MR",
    }, {
      ...SUBJECT,
      referenceTime: REFERENCE_TIME,
    })).toBeNull();
    expect(normalizeSignupBonusPayoutEvidence({
      ...evidence,
      valuation: evidence?.valuation ? { ...evidence.valuation, version: 2 } : null,
    }, {
      ...SUBJECT,
      referenceTime: REFERENCE_TIME,
    })).toBeNull();
    expect(normalizeSignupBonusPayoutEvidence({
      ...evidence,
      valuation: evidence ? { ...evidence.valuation, valueUsd: 751 } : null,
    }, {
      ...SUBJECT,
      referenceTime: REFERENCE_TIME,
    })).toBeNull();
  });

  it("survives signup-bonus persistence while failing closed after identity changes", () => {
    const payoutEvidence = buildPointsEvidence();
    expect(payoutEvidence).toBeTruthy();
    const stored = {
      id: "bonus-1",
      cardId: "card-1",
      rewardAmount: 60_000,
      rewardCurrency: "CHASE_UR",
      spendRequired: 4_000,
      startDate: "2026-04-01",
      endDate: "2026-07-01",
      payoutEvidence,
    };
    const normalized = normalizeSignupBonuses([stored])[0];
    expect(normalized?.payoutEvidence).toEqual(payoutEvidence);
    expect(normalizeSignupBonuses([{
      ...stored,
      rewardAmount: 75_000,
      endDate: "2026-07-15",
    }])[0]?.payoutEvidence).toEqual(payoutEvidence);
    expect(normalizeSignupBonuses([{ ...stored, cardId: "different-card" }])[0]?.payoutEvidence).toBeUndefined();
    expect(normalizeSignupBonuses([{ ...stored, rewardCurrency: "AMEX_MR" }])[0]?.payoutEvidence).toBeUndefined();
  });
});
