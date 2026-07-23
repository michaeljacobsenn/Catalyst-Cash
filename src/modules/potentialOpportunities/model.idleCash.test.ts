import { describe, expect, it } from "vitest";

import {
  buildBankPayload,
  createInitialBankForm,
} from "../tabs/addAccount/helpers";
import { buildPotentialOpportunities } from "./model";
import { buildIdleCashEvidenceFingerprint } from "./idleCashCandidate";

describe("potential opportunities idle-cash model", () => {
  it("uses only savings-style balances for rate gaps and fails closed on stale rates", () => {
    const checkingOnly = buildPotentialOpportunities({
      referenceDate: "2026-07-22",
      idleCash: {
        accounts: [{ id: "checking-1", accountType: "checking", balance: 25000, apy: 0 }],
      },
      isPro: true,
    });
    expect(checkingOnly.items).toEqual([]);

    const savings = buildPotentialOpportunities({
      referenceDate: "2026-07-22",
      idleCash: {
        accounts: [
          { id: "checking-1", accountType: "checking", balance: 25000, apy: 0 },
          { id: "savings-1", accountType: "savings", balance: 10000, apy: 0.4, balanceObservedAt: "2026-07-20", apyObservedAt: "2026-07-20" },
        ],
      },
      isPro: true,
    });
    expect(savings.items[0]).toMatchObject({
      sourceType: "idle_cash",
      amountCents: 30000,
      amountLabel: "Rate gap",
      amountSuffix: "/yr",
      targetId: "savings-1",
      targetIds: ["savings-1"],
      observedAt: "2026-07-22",
      evidenceLinks: [
        { label: "Official Rate Source", url: "https://www.marcus.com/us/en/savings/high-yield-savings" },
        { label: "Official Account Terms", url: "https://www.marcus.com/content/dam/marcus/us/en/pdfs/Marcus_Deposit_Account_Agreement1.pdf" },
        { label: "FDIC Coverage Source", url: "https://www.fdic.gov/resources/deposit-insurance/understanding-deposit-insurance" },
      ],
    });
    expect(savings.items[0].targetIds).not.toContain("checking-1");

    const stale = buildPotentialOpportunities({
      referenceDate: "2026-09-01",
      idleCash: {
        accounts: [{ id: "savings-1", accountType: "savings", balance: 10000, apy: 0.4, balanceObservedAt: "2026-08-31", apyObservedAt: "2026-08-31" }],
      },
      isPro: true,
    });
    expect(stale.items).toEqual([]);
  });

  it("can evaluate a freshly entered manual savings account without fabricated evidence", () => {
    const manualAccount = {
      id: "manual-savings-1",
      ...buildBankPayload({
        ...createInitialBankForm(),
        bank: "Chase",
        accountType: "savings",
        productName: "Chase Savings",
        balance: "10000",
        apy: "0.5",
      }, "2026-07-22T12:00:00.000Z"),
    };

    const result = buildPotentialOpportunities({
      referenceDate: "2026-07-22",
      idleCash: { accounts: [manualAccount] },
      isPro: true,
    });

    expect(manualAccount).toMatchObject({
      balanceObservedAt: "2026-07-22T12:00:00.000Z",
      apyObservedAt: "2026-07-22T12:00:00.000Z",
    });
    expect(result.items[0]).toMatchObject({
      sourceType: "idle_cash",
      amountCents: 29000,
      targetIds: ["manual-savings-1"],
    });
  });

  it("keeps Not Relevant identity stable across freshness-only benchmark updates", () => {
    const evidence = {
      id: "idle-cash-yield",
      annualDeltaCents: 30000,
      currentWeightedApy: 0.4,
      benchmarkApy: 3.4,
      benchmarkName: "Marcus High-Yield Online Savings Account",
      benchmarkBank: "Marcus by Goldman Sachs",
      benchmarkMaxEligibleBalanceCents: 100_000_000,
      balanceCents: 1_000_000,
      sourceEligibleBalanceCents: 1_000_000,
      capacityLimited: false,
      insuranceLimited: true,
      standardCoverageLimitCents: 25_000_000,
      insuredCapacityCents: 25_000_000,
      existingBenchmarkDepositCents: 0,
      insuredBank: "Goldman Sachs Bank USA",
      insuranceCoverageBasis: "per_depositor_per_insured_bank_per_ownership_category",
      insuranceSourceUrl: "https://www.fdic.gov/resources/deposit-insurance/understanding-deposit-insurance",
      asOf: "2026-07-20",
      sourceUrl: "https://example.com/rate",
      termsUrl: "https://example.com/terms",
      expiresAt: "2026-07-27",
      eligibleAccountIds: ["savings-1"],
    };

    expect(buildIdleCashEvidenceFingerprint({ ...evidence, asOf: "2026-07-27", expiresAt: "2026-08-03" }))
      .toBe(buildIdleCashEvidenceFingerprint(evidence));
    expect(buildIdleCashEvidenceFingerprint({ ...evidence, balanceCents: 1_000_100 }))
      .toBe(buildIdleCashEvidenceFingerprint(evidence));
    expect(buildIdleCashEvidenceFingerprint({ ...evidence, benchmarkApy: 3.5, annualDeltaCents: 31000 }))
      .not.toBe(buildIdleCashEvidenceFingerprint(evidence));
    expect(buildIdleCashEvidenceFingerprint({ ...evidence, benchmarkName: "Different Savings Product" }))
      .not.toBe(buildIdleCashEvidenceFingerprint(evidence));
  });
});
