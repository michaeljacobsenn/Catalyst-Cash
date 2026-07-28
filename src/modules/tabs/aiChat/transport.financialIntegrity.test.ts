import { describe, expect, it } from "vitest";

import { buildCompactFinancialBrief } from "./transport";

describe("AI chat transport financial integrity", () => {
  it("keeps missing financial values unknown and excludes invalid ledger amounts", () => {
    const brief = buildCompactFinancialBrief({
      current: { date: "2026-07-25", parsed: { dashboardCard: [] } },
      financialConfig: {
        currencyCode: "USD",
        incomeSources: [{ name: "Side work", amount: null }],
        budgetCategories: [{ name: "Flexible", monthlyTarget: null }],
        nonCardDebts: [{ id: "loan-unknown", name: "Unknown loan", balance: null }],
        plaidInvestments: [{ id: "investment-unknown", bucket: "brokerage", _plaidBalance: null }],
      },
      cards: [{
        id: "card-unknown",
        name: "Unknown card",
        institution: "Bank",
        balance: null,
        limit: null,
        annualFee: 95,
        ownedSince: "2023-01-01",
      }],
      bankAccounts: [],
      renewals: [],
      transactions: [
        { date: "2026-07-25", amount: null, description: "Missing amount", category: "Other" },
        { date: "2026-07-24", amount: "not-a-number", description: "Invalid amount", category: "Other" },
      ],
      history: [],
      trendContext: [],
    } as never);

    expect(brief.income.sources[0]?.amount).toBeNull();
    expect(brief.cards[0]).toMatchObject({ balance: null, limit: null, utilization: null });
    expect(brief.credit).toMatchObject({ totalCardDebt: null, overallUtilization: null });
    expect(brief.debt).toMatchObject({ totalNonCardDebt: null, totalDebt: null });
    expect(brief.debt.nonCardDebts[0]?.balance).toBeNull();
    expect(brief.budget.monthlyTarget).toBeNull();
    expect(brief.budget.categories[0]?.monthlyTarget).toBeNull();
    expect(brief.portfolio).toMatchObject({
      totalTrackedInvestments: null,
      unpricedInvestmentSourceCount: 1,
    });
    expect(brief.portfolio.buckets[0]).toMatchObject({ balance: null, unpricedSourceCount: 1 });
    expect(brief.ledger).toMatchObject({ retainedCount: 0, invalidAmountCount: 2 });
    expect(brief.cardReview?.findings[0]?.blockers.join(" ")).toContain("Balance is unknown");
  });

  it("preserves typed annual-fee renewal provenance for Worker revalidation", () => {
    const brief = buildCompactFinancialBrief({
      current: { date: "2026-07-25", parsed: { dashboardCard: [] } },
      financialConfig: { currencyCode: "USD" },
      cards: [],
      bankAccounts: [],
      renewals: [{
        id: "card-af-confirmed",
        name: "Confirmed Card Annual Fee",
        amount: 95,
        interval: 1,
        intervalUnit: "years",
        nextDue: "2026-07-28",
        category: "af",
        isCardAF: true,
        annualFeeSource: "user_confirmed",
        currencyCode: "USD",
      }],
      history: [],
      trendContext: [],
    } as never);

    expect(brief.renewals.items[0]).toMatchObject({
      name: "Confirmed Card Annual Fee",
      amount: 95,
      isCardAF: true,
      annualFeeSource: "user_confirmed",
      currencyCode: "USD",
    });
    expect(brief.nearTerm.items[0]).toMatchObject({
      name: "Confirmed Card Annual Fee",
      amount: 95,
      isCardAF: true,
      annualFeeSource: "user_confirmed",
      currencyCode: "USD",
    });
  });

  it("honors investment-source exclusions before building AI context", () => {
    const brief = buildCompactFinancialBrief({
      current: { date: "2026-07-25", parsed: { dashboardCard: [] } },
      financialConfig: {
        currencyCode: "USD",
        plaidInvestments: [
          { id: "keep-linked", bucket: "brokerage", _plaidBalance: 1000 },
          { id: "hide-linked", bucket: "brokerage", _plaidBalance: 9000 },
        ],
        holdings: {
          retirement: [
            { id: "keep-manual", symbol: "KEEP", manualValue: 100 },
            { id: "hide-manual", symbol: "HIDE", manualValue: 5000 },
          ],
        },
        excludedInvestmentSourceIds: [
          "plaid:hide-linked",
          "manual-holding:retirement:hide-manual",
        ],
      },
      cards: [],
      bankAccounts: [],
      renewals: [],
      history: [],
      trendContext: [],
    } as never);

    expect(brief.portfolio).toMatchObject({
      totalTrackedInvestments: 1100,
      plaidInvestmentCount: 1,
      manualHoldingCount: 1,
    });
    expect(brief.portfolio.holdings.map((holding) => holding.symbol)).toEqual(["KEEP"]);
    expect(JSON.stringify(brief.portfolio)).not.toContain("HIDE");
    expect(JSON.stringify(brief.portfolio)).not.toContain("9000");
  });
});
