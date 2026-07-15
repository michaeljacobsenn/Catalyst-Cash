import { afterEach, describe, expect, it, vi } from "vitest";

import { getDemoAuditPayload } from "./demoAudit.js";
import { buildDemoScenario, DEMO_SCENARIO_ORDER, getDefaultDemoScenarioId, getNextDemoScenarioId } from "./demoScenario.js";
import { buildInvestmentSnapshot } from "./dashboard/useDashboardData.js";
import { buildGroupedRenewalItems, buildRenewalGroups, calculateMonthlyRenewalTotal } from "./tabs/renewals/model";

function parseCurrency(value) {
  return Number(String(value || "").replace(/[^0-9.-]+/g, "")) || 0;
}

function roundedCurrency(value) {
  return Math.round((Number(value) || 0) * 100) / 100;
}

function sumByCategory(transactions = []) {
  return transactions.reduce((totals, transaction) => {
    const category = transaction?.category || "Uncategorized";
    totals[category] = roundedCurrency((totals[category] || 0) + (Number(transaction?.amount) || 0));
    return totals;
  }, {});
}

const WEEKS_PER_MONTH = 52 / 12;

const renewalCategoryMeta = {
  housing: { label: "Housing & Utilities", color: "#38d996" },
  subs: { label: "Subscriptions", color: "#a276ff" },
  insurance: { label: "Insurance", color: "#5dc9ff" },
  transport: { label: "Transportation", color: "#5dc9ff" },
  essentials: { label: "Groceries & Essentials", color: "#38d996" },
  medical: { label: "Medical & Health", color: "#38d996" },
  sinking: { label: "Sinking Funds", color: "#a276ff" },
  onetime: { label: "One-Time Expenses", color: "#5dc9ff" },
  inactive: { label: "Inactive & History", color: "#94a3b8" },
  af: { label: "Annual Fees", color: "#a276ff" },
};

afterEach(() => {
  vi.useRealTimers();
});

describe("demo audit payload", () => {
  it("loads the first John Smith demo stage with payoff-first guidance", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-05-17T12:00:00.000Z"));
    globalThis.window = globalThis.window || {};

    const scenario = buildDemoScenario(new Date("2026-05-17T12:00:00.000Z"));
    const payload = getDemoAuditPayload({}, []);
    const dashboardRows = new Map(
      (payload.audit.parsed.dashboardCard || []).map((row) => [row.category, row.amount])
    );
    const expectedChecking = Number(scenario.form.checking || 0);
    const expectedVault = Number(scenario.form.ally || scenario.form.savings || 0);

    expect(payload.audit.parsed.healthScore?.score).toBeGreaterThan(0);
    expect(payload.audit.parsed.healthScore?.score).toBeLessThanOrEqual(64);
    expect(payload.audit.parsed.degraded).toBeNull();
    expect(payload.audit.parsed.status).toBe("RED");
    expect(payload.audit.demoScenarioId).toBe(getDefaultDemoScenarioId());
    expect(payload.audit.demoScenarioName).toBe("John Smith - Month 1");
    expect(payload.audit.moveChecks).toEqual({});
    expect(payload.audit.demoPortfolio?.cards).toHaveLength(payload.demoCards.length);
    expect(payload.audit.demoPortfolio?.bankAccounts).toHaveLength(payload.demoBankAccounts.length);
    expect(payload.audit.demoPortfolio?.renewals).toHaveLength(payload.demoRenewals.length);

    expect(parseCurrency(dashboardRows.get("Checking"))).toBe(expectedChecking);
    expect(parseCurrency(dashboardRows.get("Vault"))).toBe(expectedVault);
    expect(parseCurrency(dashboardRows.get("Pending"))).toBeCloseTo(scenario.pendingTotal, 2);
    expect(parseCurrency(payload.audit.parsed.investments?.balance)).toBe(scenario.investmentTotal);
    expect(payload.audit.parsed.netWorth).toBe(scenario.netWorth);

    expect(payload.demoConfig.otherAssets).toEqual(scenario.financialConfig.otherAssets);
    expect(payload.demoConfig.savingsGoals).toEqual(scenario.financialConfig.savingsGoals);
    expect(payload.demoConfig.nonCardDebts).toEqual(scenario.financialConfig.nonCardDebts);
    expect(payload.demoConfig.nonCardDebts?.[0]).toMatchObject({ type: "collections", collectionStatus: "active" });
    expect(payload.demoConfig.holdings).toEqual(scenario.financialConfig.holdings);
    expect(payload.demoConfig).not.toHaveProperty("_demoPlanBaseline");
    expect(payload.demoBankAccounts.reduce((sum, account) => sum + (Number(account.balance) || 0), 0)).toBe(expectedChecking + expectedVault);
    expect(payload.demoCards.find((card) => card.nickname === "SavorOne")?.balance).toBe(5100);
    expect(payload.demoCards.filter((card) => (Number(card.balance) || 0) > 0)).toHaveLength(3);
    expect([
      payload.audit.parsed.structured.nextAction?.title,
      payload.audit.parsed.structured.nextAction?.detail,
    ].join(" ")).toContain("near-term obligations");
    expect(payload.audit.parsed.structured.nextAction?.title || "").toMatch(/\.$/);
    expect(payload.audit.parsed.structured.nextAction?.detail || "").toMatch(/\.$/);
    expect((payload.audit.parsed.moveItems || []).every((item) => Number(item.amount || 0) >= 0)).toBe(true);
    expect(payload.audit.parsed.moveItems.length).toBeGreaterThanOrEqual(3);
    expect(payload.nh).toHaveLength(7);
  });

  it("cycles to the next curated scenario instead of randomizing demo loads", () => {
    expect(getDefaultDemoScenarioId()).toBe("everyday_momentum");
    expect(getNextDemoScenarioId("everyday_momentum")).toBe("debt_reset");
    expect(getNextDemoScenarioId("debt_reset")).toBe("steady_builder");
    expect(getNextDemoScenarioId("steady_builder")).toBe("wealth_builder");
    expect(getNextDemoScenarioId("wealth_builder")).toBe("everyday_momentum");
  });

  it("rebuilds the canonical demo timeline while retaining real audits", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-05-17T12:00:00.000Z"));
    const realAudit = {
      ts: "2025-10-01T12:00:00.000Z",
      date: "2025-10-01",
      parsed: { healthScore: { score: 75 } },
      form: { date: "2025-10-01" },
      isTest: false,
      moveChecks: {},
    };
    const staleDemoAudit = { ...realAudit, ts: "stale-demo", isDemoHistory: true, demoScenarioId: "old-demo" };

    const payload = getDemoAuditPayload({}, [staleDemoAudit, realAudit], "wealth_builder");

    expect(payload.nh).toHaveLength(29);
    expect(payload.nh.slice(0, 28).every((audit) => audit.isDemoHistory)).toBe(true);
    expect(payload.nh.some((audit) => audit.demoScenarioId === "old-demo")).toBe(false);
    expect(payload.nh[28]).toMatchObject({ ts: realAudit.ts, date: realAudit.date, isTest: false });
  });

  it("keeps every curated demo scenario internally reconciled across app surfaces", () => {
    const referenceDate = new Date("2026-04-20T12:00:00.000Z");

    for (const scenarioId of DEMO_SCENARIO_ORDER) {
      const scenario = buildDemoScenario(referenceDate, scenarioId);
      const budgetFromTransactions = sumByCategory(scenario.parsedTransactions);
      const configuredBudgetCategories = new Set((scenario.financialConfig.budgetCategories || []).map((category) => category.name));
      const cardIds = new Set((scenario.cards || []).map((card) => card.id));
      const bankIds = new Set((scenario.bankAccounts || []).map((account) => account.id));
      const groupedRenewalItems = buildGroupedRenewalItems(scenario.renewals, [], scenario.todayStr);
      const visibleRenewalGroups = buildRenewalGroups(groupedRenewalItems, {
        sortBy: "type",
        showInactive: false,
        categoryMeta: renewalCategoryMeta,
      });
      const visibleRenewalCount = visibleRenewalGroups.reduce((sum, group) => sum + group.items.length, 0);
      const checkingTotal = scenario.bankAccounts
        .filter((account) => account.accountType !== "savings")
        .reduce((sum, account) => sum + (Number(account.balance) || 0), 0);
      const savingsTotal = scenario.bankAccounts
        .filter((account) => account.accountType === "savings")
        .reduce((sum, account) => sum + (Number(account.balance) || 0), 0);
      const investmentTotal = Object.values(scenario.holdingValues).reduce((sum, value) => sum + (Number(value) || 0), 0);
      const nonCardDebtTotal = (scenario.financialConfig.nonCardDebts || []).reduce((sum, debt) => sum + (Number(debt.balance) || 0), 0);
      const debtTotal = scenario.cards.reduce((sum, card) => sum + (Number(card.balance) || 0), 0) + nonCardDebtTotal;
      const expectedNetWorth = checkingTotal + savingsTotal + investmentTotal + scenario.otherAssetsTotal - debtTotal;

      expect(scenario.cards.every((card) => card.type === "credit"), scenarioId).toBe(true);
      expect(scenario.renewals.every((renewal) => {
        if (renewal.chargedToType === "card") return cardIds.has(renewal.chargedToId);
        if (renewal.chargedToType === "bank") return bankIds.has(renewal.chargedToId);
        return false;
      }), scenarioId).toBe(true);
      expect(visibleRenewalCount, scenarioId).toBe(scenario.renewals.filter((renewal) => !renewal.isCancelled).length);
      expect(calculateMonthlyRenewalTotal(groupedRenewalItems), scenarioId).toBeGreaterThan(0);

      for (const [category, actual] of Object.entries(scenario.budgetActuals || {})) {
        expect(configuredBudgetCategories.has(category), `${scenarioId}:${category}`).toBe(true);
        expect(roundedCurrency(budgetFromTransactions[category]), `${scenarioId}:${category}`).toBe(roundedCurrency(actual));
      }

      expect(scenario.investmentTotal, scenarioId).toBe(investmentTotal);
      expect(scenario.financialConfig.investmentBrokerage, scenarioId).toBe(scenario.holdingValues.brokerage);
      expect(scenario.financialConfig.investmentRoth, scenarioId).toBe(scenario.holdingValues.roth);
      expect(scenario.financialConfig.k401Balance, scenarioId).toBe(scenario.holdingValues.k401);
      expect(scenario.financialConfig.cryptoValue, scenarioId).toBe(scenario.holdingValues.crypto);
      expect(scenario.financialConfig.hsaBalance, scenarioId).toBe(scenario.holdingValues.hsa);
      expect(scenario.debtTotal, scenarioId).toBe(debtTotal);
      expect(scenario.netWorth, scenarioId).toBe(expectedNetWorth);
      expect(Number(scenario.form.checking), scenarioId).toBe(checkingTotal);
      expect(Number(scenario.form.ally), scenarioId).toBe(savingsTotal);
      expect(scenario.form.budgetActuals, scenarioId).toEqual(scenario.budgetActuals);
    }
  });

  it("emits monthly parsed categories for every curated demo audit stage", () => {
    const referenceDate = new Date("2026-04-20T12:00:00.000Z");

    for (const scenarioId of DEMO_SCENARIO_ORDER) {
      const scenario = buildDemoScenario(referenceDate, scenarioId);
      const payload = getDemoAuditPayload({}, [], scenarioId);

      for (const [category, weeklyActual] of Object.entries(scenario.budgetActuals || {})) {
        expect(payload.audit.parsed.categories?.[category]?.total, `${scenarioId}:${category}`).toBe(
          roundedCurrency(Number(weeklyActual) * WEEKS_PER_MONTH)
        );
      }
    }
  });

  it.each(DEMO_SCENARIO_ORDER)("populates parsed categories from budgetActuals for %s", (scenarioId) => {
    const referenceDate = new Date("2026-04-20T12:00:00.000Z");
    const scenario = buildDemoScenario(referenceDate, scenarioId);
    const payload = getDemoAuditPayload({}, [], scenarioId);

    expect(Object.keys(payload.audit.parsed.categories || {})).toEqual(Object.keys(scenario.budgetActuals || {}));
  });

  it("models one John Smith persona progressing across the four curated demo stages", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-05-17T12:00:00.000Z"));
    const referenceDate = new Date("2026-05-17T12:00:00.000Z");
    const stages = DEMO_SCENARIO_ORDER.map((scenarioId) => {
      const scenario = buildDemoScenario(referenceDate, scenarioId);
      const payload = getDemoAuditPayload({}, [], scenarioId);
      return { scenario, payload };
    });
    const first = stages[0].scenario;
    const cardIdentity = (scenario) => scenario.cards.map((card) => [card.institution, card.name, card.nickname, card.mask]);
    const bankIdentity = (scenario) => scenario.bankAccounts.map((account) => [account.bank, account.name, account.accountType, account.mask]);
    const goalIdentity = (scenario) => scenario.financialConfig.savingsGoals.map((goal) => goal.name);

    expect(stages.map(({ scenario }) => scenario.financialConfig.preferredName)).toEqual(["John Smith", "John Smith", "John Smith", "John Smith"]);
    for (const { scenario } of stages.slice(1)) {
      expect(cardIdentity(scenario)).toEqual(cardIdentity(first));
      expect(bankIdentity(scenario)).toEqual(bankIdentity(first));
      expect(goalIdentity(scenario)).toEqual(goalIdentity(first));
    }

    expect(stages.map(({ scenario }) => scenario.debtTotal)).toEqual([13535, 8275, 3650, 0]);
    expect(stages.map(({ scenario }) => scenario.bankAccounts.reduce((sum, account) => sum + (Number(account.balance) || 0), 0))).toEqual([4300, 5900, 7950, 10400]);
    expect(stages.map(({ scenario }) => scenario.investmentTotal)).toEqual([6112, 7170, 8646, 10680]);
    expect(stages.map(({ scenario }) => scenario.netWorth)).toEqual([5377, 12995, 20946, 28880]);
    const scores = stages.map(({ payload }) => payload.audit.parsed.healthScore?.score || 0);
    expect(scores.every((score, index) => index === 0 || score > scores[index - 1])).toBe(true);
    expect(stages.map(({ payload }) => payload.audit.demoScenarioName)).toEqual([
      "John Smith - Month 1",
      "John Smith - Month 3",
      "John Smith - Month 5",
      "John Smith - Month 6",
    ]);
    for (const { payload } of stages.slice(0, 3)) {
      expect(payload.audit.parsed.alertsCard.join(" ")).toContain("credit utilization");
    }
    expect(stages[3].payload.audit.parsed.status).toBe("GREEN");
    expect(stages[3].scenario.debtTotal).toBe(0);
    expect(stages.map(({ payload }) => payload.nh.length)).toEqual([7, 14, 21, 28]);
    stages.forEach(({ payload }, stageIndex) => {
      expect(payload.nh.filter((audit) => DEMO_SCENARIO_ORDER.includes(audit.demoScenarioId)).map((audit) => audit.demoScenarioId)).toEqual(
        DEMO_SCENARIO_ORDER.slice(0, stageIndex + 1).reverse()
      );
    });
    const chronologicalDates = stages[3].payload.nh.map((audit) => audit.date).reverse();
    expect(chronologicalDates[0]).toBe("2025-11-09");
    expect(chronologicalDates[chronologicalDates.length - 1]).toBe("2026-05-17");
    for (let index = 1; index < chronologicalDates.length; index += 1) {
      const previous = new Date(`${chronologicalDates[index - 1]}T12:00:00.000Z`);
      const current = new Date(`${chronologicalDates[index]}T12:00:00.000Z`);
      expect((current.getTime() - previous.getTime()) / (7 * 24 * 60 * 60 * 1000)).toBe(1);
    }
  });

  it("reconciles demo investment totals across seed, audit, and portfolio surfaces", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-05-17T12:00:00.000Z"));
    const expectedInvestments = {
      everyday_momentum: 6112,
      debt_reset: 7170,
      steady_builder: 8646,
      wealth_builder: 10680,
    };
    const divergentMarketPrices = {
      FXAIX: { price: 999 },
      VTI: { price: 999 },
      SCHD: { price: 999 },
    };

    for (const scenarioId of DEMO_SCENARIO_ORDER) {
      const scenario = buildDemoScenario(new Date("2026-05-17T12:00:00.000Z"), scenarioId);
      const payload = getDemoAuditPayload({}, [], scenarioId);
      const formInvestmentTotal = (payload.audit.form?.investments || []).reduce((sum, investment) => sum + (Number(investment?.amount) || 0), 0);
      const configInvestmentTotal =
        Number(payload.demoConfig.investmentBrokerage || 0) +
        Number(payload.demoConfig.investmentRoth || 0) +
        Number(payload.demoConfig.k401Balance || 0) +
        Number(payload.demoConfig.cryptoValue || 0) +
        Number(payload.demoConfig.hsaBalance || 0);
      const portfolioInvestmentSnapshot = buildInvestmentSnapshot(payload.demoConfig, divergentMarketPrices);

      expect(scenario.investmentTotal, scenarioId).toBe(expectedInvestments[scenarioId]);
      expect(parseCurrency(payload.audit.parsed.investments?.balance), scenarioId).toBe(scenario.investmentTotal);
      expect(formInvestmentTotal, scenarioId).toBe(scenario.investmentTotal);
      expect(configInvestmentTotal, scenarioId).toBe(scenario.investmentTotal);
      expect(portfolioInvestmentSnapshot.total, scenarioId).toBe(scenario.investmentTotal);
      expect(portfolioInvestmentSnapshot.displayTotal, scenarioId).toBe(scenario.investmentTotal);
    }
  });

  it("marks the latest healthy demo findings as informational", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-05-17T12:00:00.000Z"));

    const payload = getDemoAuditPayload({}, [], "wealth_builder");
    const structuredAlerts = payload.audit.parsed.structured?.alertsCard || [];

    expect(structuredAlerts).toHaveLength(5);
    expect(structuredAlerts.map((alert) => alert.level)).toEqual(["info", "info", "info", "info", "info"]);
    expect(payload.audit.parsed.alertsCard.slice(0, 3)).toEqual([
      "Info: Protected floor fully covered with $825.00 still open above it",
      "Info: Emergency reserve is 51% of target",
      "Info: 0% credit utilization across the wallet",
    ]);
  });

  it("loads a requested curated demo stage with the correct portfolio and audit data", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-05-17T12:00:00.000Z"));

    const payload = getDemoAuditPayload({}, [], "steady_builder");

    expect(payload.audit.demoScenarioId).toBe("steady_builder");
    expect(payload.audit.demoScenarioName).toBe("John Smith - Month 5");
    expect(payload.demoScenarioMeta.name).toBe("John Smith - Month 5");
    expect(payload.demoConfig._demoStage).toBe("steady_builder");
    expect(payload.demoConfig._demoPlanBaseline?.items).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: "escape_debt", numeric: true })])
    );
    expect(payload.audit.parsed.healthScore?.score).toBeGreaterThan(60);
    expect(payload.demoCards.find((card) => card.nickname === "SavorOne")?.balance).toBe(1450);
    expect(payload.demoBankAccounts.reduce((sum, account) => sum + (Number(account.balance) || 0), 0)).toBe(7950);
    expect(payload.demoRenewals.every((renewal) => renewal.id.startsWith("demo-steady-builder-ren-"))).toBe(true);
    expect(payload.audit.demoPortfolio?.cards).toEqual(payload.demoCards);
    expect(payload.audit.demoPortfolio?.bankAccounts).toEqual(payload.demoBankAccounts);
    expect(payload.audit.demoPortfolio?.renewals).toEqual(payload.demoRenewals);
  });

  it("includes a debt recovery scenario with payoff-first guidance", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-05-17T12:00:00.000Z"));
    globalThis.window = globalThis.window || {};

    const scenario = buildDemoScenario(new Date("2026-05-17T12:00:00.000Z"), "debt_reset");
    const payload = getDemoAuditPayload({}, [], "debt_reset");

    expect(payload.audit.demoScenarioId).toBe("debt_reset");
    expect(payload.audit.demoScenarioName).toBe("John Smith - Month 3");
    expect(payload.audit.parsed.healthScore?.score).toBeGreaterThan(30);
    expect(payload.audit.parsed.status).toBe("RED");
    const grossAssets =
      Number(scenario.form.checking || 0) +
      Number(scenario.form.ally || scenario.form.savings || 0) +
      scenario.investmentTotal +
      scenario.otherAssetsTotal;

    expect(scenario.debtTotal).toBeGreaterThan(0);
    expect(payload.demoCards.some((card) => Number(card.balance) > 0)).toBe(true);
    expect(scenario.netWorth).toBe(grossAssets - scenario.debtTotal);
    expect(payload.audit.parsed.netWorth).toBe(scenario.netWorth);
    expect([
      payload.audit.parsed.structured.nextAction?.title,
      payload.audit.parsed.structured.nextAction?.detail,
    ].join(" ")).toContain("near-term obligations");
    expect(payload.audit.parsed.alertsCard.join(" ")).toContain("credit utilization");
  });

  it("replaces real investment linkage state when demo mode is loaded", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-04-20T12:00:00.000Z"));

    const payload = getDemoAuditPayload(
      {
        plaidInvestments: [{ id: "live-plaid-invest", bucket: "brokerage", _plaidBalance: 99999 }],
        excludedInvestmentSourceIds: ["plaid:live-plaid-invest"],
        holdings: {
          roth: [{ id: "live-roth", symbol: "SPY", shares: 10 }],
          brokerage: [],
          k401: [],
          crypto: [],
          hsa: [],
        },
      },
      []
    );

    expect(payload.demoConfig.plaidInvestments).toEqual([]);
    expect(payload.demoConfig.excludedInvestmentSourceIds).toEqual([]);
    const holdingIds = Object.values(payload.demoConfig.holdings || {})
      .flat()
      .map((holding) => String(holding?.id || ""));
    expect(holdingIds.every((id) => id.startsWith("demo-"))).toBe(true);
    expect(payload.demoConfig.holdings.roth.some((holding) => String(holding.id || "").startsWith("live-"))).toBe(false);
  });
});
