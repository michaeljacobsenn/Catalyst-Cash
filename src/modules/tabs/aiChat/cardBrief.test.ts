import { describe, expect, it } from "vitest";

import { buildCompactFinancialBrief } from "./transport";

describe("ai chat card brief", () => {
  it("sends account age and annual-fee timing for keep/close decisions", () => {
    const brief = buildCompactFinancialBrief({
      current: { date: "2026-07-24", parsed: {} },
      financialConfig: { currencyCode: "USD" },
      cards: [
        {
          id: "card_old",
          name: "Chase Freedom",
          institution: "Chase",
          balance: 0,
          limit: 5000,
          ownedSince: "2016-03-01",
        },
        {
          id: "card_fee",
          name: "Chase Sapphire Reserve",
          institution: "Chase",
          balance: 900,
          limit: 20000,
          annualFee: 550,
          annualFeeDue: "2024-08-19",
          ownedSince: "2024-08-19",
        },
        {
          id: "card_waived",
          name: "Chase Sapphire Preferred",
          institution: "Chase",
          balance: 0,
          limit: 9000,
          annualFee: 95,
          annualFeeDue: "2025-01-10",
          annualFeeWaived: true,
          ownedSince: "2023-01-10",
        },
      ],
      bankAccounts: [],
      renewals: [],
      history: [],
      trendContext: [],
    } as never);

    const byName = Object.fromEntries(brief.cards.map((card) => [card.name, card]));

    // Oldest account is flagged even though it sorts last by balance.
    expect(byName["Chase Freedom"]).toMatchObject({
      ownedSince: "2016-03-01",
      isOldestAccount: true,
    });
    expect(byName["Chase Freedom"]?.accountAgeMonths).toBeGreaterThan(120);

    // A past anniversary rolls forward to the next hit rather than going negative.
    expect(byName["Chase Sapphire Reserve"]).toMatchObject({
      annualFee: 550,
      annualFeeWaived: false,
      isOldestAccount: false,
      annualFeeDaysAway: 26,
    });

    // A waived fee must not present as an upcoming charge.
    expect(byName["Chase Sapphire Preferred"]).toMatchObject({
      annualFeeWaived: true,
      annualFeeDaysAway: null,
    });
  });

  it("rolls 90-day ledger spend up per card", () => {
    const brief = buildCompactFinancialBrief({
      current: { date: "2026-07-24", parsed: {} },
      financialConfig: { currencyCode: "USD" },
      cards: [
        { id: "card_active", name: "Chase Freedom Unlimited", institution: "Chase", balance: 400, limit: 8000 },
        { id: "card_dormant", name: "Chase Sapphire Reserve", institution: "Chase", balance: 0, limit: 20000, annualFee: 550 },
      ],
      bankAccounts: [],
      renewals: [],
      history: [],
      trendContext: [],
      transactions: [
        { date: "2026-07-20", amount: 64.2, description: "Grocery run", linkedCardId: "card_active" },
        { date: "2026-07-02", amount: 35.8, description: "Gas", linkedCardId: "card_active" },
        // Refund on the active card must not count as use.
        { date: "2026-07-21", amount: 20, description: "Returned item", isCredit: true, linkedCardId: "card_active" },
        // Older than the 90-day window.
        { date: "2026-01-05", amount: 500, description: "Old flight", linkedCardId: "card_dormant" },
        // No card attribution at all.
        { date: "2026-07-19", amount: 12, description: "Coffee" },
      ],
    } as never);

    const byName = Object.fromEntries(brief.cards.map((card) => [card.name, card]));

    expect(byName["Chase Freedom Unlimited"]).toMatchObject({
      spend90Days: 100,
      transactionCount90Days: 2,
      lastUsedDate: "2026-07-20",
      daysSinceLastUse: 4,
    });

    // Dormant fee card: zero recent spend is the signal, and it is distinguishable
    // from "no ledger retained".
    expect(byName["Chase Sapphire Reserve"]).toMatchObject({
      spend90Days: 0,
      transactionCount90Days: 0,
      lastUsedDate: null,
      daysSinceLastUse: null,
    });
  });

  it("sends earn structure and fee-offsetting credits per card", () => {
    const brief = buildCompactFinancialBrief({
      current: { date: "2026-07-24", parsed: {} },
      financialConfig: { currencyCode: "USD" },
      cards: [
        { id: "card_csr", name: "Chase Sapphire Reserve", institution: "Chase", balance: 0, limit: 20000, annualFee: 550 },
      ],
      bankAccounts: [],
      renewals: [],
      history: [],
      trendContext: [],
      cardBenefits: [
        { id: "b1", cardId: "card_csr", cardName: "Chase Sapphire Reserve", name: "Travel credit", amount: 300, usedAmount: 300, cadence: "annual" },
        { id: "b2", cardId: "card_csr", cardName: "Chase Sapphire Reserve", name: "Dining credit", amount: 100, usedAmount: 25, cadence: "annual" },
      ],
    } as never);

    const card = brief.cards[0];

    // Earn side: the fee is only assessable against what the card actually earns.
    expect(card?.earn?.catalogMatched).toBe(true);
    expect(card?.earn?.bonusRates.map((rate) => rate.category)).toContain("dining");

    // Credit side: $400 of credits, $325 captured — this is the real fee offset.
    expect(card?.benefitCredits).toMatchObject({
      totalValue: 400,
      usedValue: 325,
      remainingValue: 75,
    });
  });

  it("reaches a close/downgrade verdict for a linked dormant fee card", () => {
    // Regression guard: a dormant card has no transactions, so it is absent from
    // the spend rollup. If absence read as "unknown", the retention engine could
    // never flag the exact card this feature exists to surface.
    const brief = buildCompactFinancialBrief({
      current: { date: "2026-07-24", parsed: {} },
      financialConfig: { currencyCode: "USD" },
      cards: [
        { id: "card_active", name: "Chase Freedom Unlimited", institution: "Chase", balance: 0, limit: 20000, ownedSince: "2015-01-01", _plaidAccountId: "acct_a" },
        { id: "card_dormant", name: "Chase Sapphire Reserve", institution: "Chase", balance: 0, limit: 3000, annualFee: 550, ownedSince: "2023-01-01", _plaidAccountId: "acct_b" },
      ],
      bankAccounts: [],
      renewals: [],
      history: [],
      trendContext: [],
      transactions: [{ date: "2026-07-20", amount: 64.2, description: "Grocery run", linkedCardId: "card_active" }],
    } as never);

    const dormant = brief.cards.find((card) => card.name === "Chase Sapphire Reserve");
    expect(dormant?.spend90Days).toBe(0);
    expect(dormant?.transactionCount90Days).toBe(0);

    const finding = brief.cardReview?.findings.find((entry) => entry.cardName === "Chase Sapphire Reserve");
    expect(finding?.spend90Days).toBe(0);
    expect(["close_candidate", "downgrade_candidate"]).toContain(finding?.verdict);
  });

  it("treats a manual card with no transaction feed as unknown, not unused", () => {
    // A card the user swipes without importing transactions must never look dormant.
    const brief = buildCompactFinancialBrief({
      current: { date: "2026-07-24", parsed: {} },
      financialConfig: { currencyCode: "USD" },
      cards: [
        { id: "card_linked", name: "Chase Freedom Unlimited", institution: "Chase", balance: 0, limit: 20000, ownedSince: "2015-01-01", _plaidAccountId: "acct_a" },
        { id: "card_manual", name: "Chase Sapphire Reserve", institution: "Chase", balance: 0, limit: 3000, annualFee: 550, ownedSince: "2023-01-01" },
      ],
      bankAccounts: [],
      renewals: [],
      history: [],
      trendContext: [],
      transactions: [{ date: "2026-07-20", amount: 64.2, description: "Grocery run", linkedCardId: "card_linked" }],
    } as never);

    const manual = brief.cards.find((card) => card.name === "Chase Sapphire Reserve");
    expect(manual?.spend90Days).toBeNull();

    const finding = brief.cardReview?.findings.find((entry) => entry.cardName === "Chase Sapphire Reserve");
    expect(finding?.spend90Days).toBeNull();
    expect(finding?.verdict).not.toBe("close_candidate");
  });

  it("reports null per-card spend when no ledger is retained", () => {
    const brief = buildCompactFinancialBrief({
      current: { date: "2026-07-24", parsed: {} },
      financialConfig: { currencyCode: "USD" },
      cards: [{ id: "card_1", name: "Chase Freedom", institution: "Chase", balance: 0, limit: 5000 }],
      bankAccounts: [],
      renewals: [],
      history: [],
      trendContext: [],
    } as never);

    // Absent data must never read as "never used".
    expect(brief.cards[0]).toMatchObject({
      spend90Days: null,
      transactionCount90Days: null,
    });
  });

  it("uses Plaid card balances and limits in Ask AI credit context", () => {
    const brief = buildCompactFinancialBrief({
      current: {
        date: "2026-05-09",
        parsed: {
          dashboardCard: [
            { category: "Checking", amount: "$72" },
            { category: "Vault", amount: "$8,900" },
          ],
        },
      },
      financialConfig: { currencyCode: "USD" },
      cards: [
        {
          id: "card_amex",
          name: "Amex Platinum",
          institution: "American Express",
          balance: 0,
          limit: 0,
          _plaidBalance: 310,
          _plaidLimit: 20000,
          _plaidAccountId: "plaid_amex",
        },
      ],
      bankAccounts: [],
      renewals: [],
      history: [],
      trendContext: [],
    } as never);

    expect(brief.credit).toMatchObject({
      totalCardDebt: 310,
      totalCardLimit: 20000,
      overallUtilization: 1.6,
      linkedCardCount: 1,
      largestCardLimit: 20000,
      hasEstablishedRevolvingCredit: true,
    });
    expect(brief.cards[0]).toMatchObject({
      balance: 310,
      limit: 20000,
      utilization: 1.6,
      plaidLinked: true,
    });
  });

  it("derives utilization only from cards with their own known limits", () => {
    const brief = buildCompactFinancialBrief({
      current: null,
      financialConfig: { currencyCode: "USD", creditUtilization: 88 },
      cards: [
        { id: "modeled", name: "Known limit", institution: "Bank", balance: 300, limit: 3000 },
        { id: "unknown", name: "Unknown limit", institution: "Bank", balance: 900 },
        { id: "business", name: "Business", institution: "Bank", type: "business", balance: 500, limit: 1000 },
      ],
      bankAccounts: [],
      renewals: [],
      history: [],
      trendContext: [],
    } as never);

    expect(brief.credit).toMatchObject({
      creditUtilization: null,
      totalCardLimit: 3000,
      overallUtilization: 10,
      largestCardLimit: 3000,
    });
  });
});
