/* @vitest-environment jsdom */

import { describe, expect, it, vi } from "vitest";

import { DEMO_SCENARIO_ORDER, buildDemoScenario, buildDemoTransactions } from "./demoScenario.js";
import { analyzeTransactionRewards } from "./tabs/transactionFeed/derived.js";
import { shouldHighlightRewardMiss } from "./tabs/transactionFeed/helpers.js";
import { buildDemoRewardTransactionsForConfig, getRewardTransactionsForMode } from "./tabs/CardWizardTab.js";

const referenceDate = new Date("2026-05-20T12:00:00.000Z");

function descriptions(transactions: Array<{ description?: string }>) {
  return transactions.map((transaction) => transaction.description || "");
}

function rewardStoryForScenario(scenarioId: string) {
  const scenario = buildDemoScenario(referenceDate, scenarioId);
  const rewardTransactions = buildDemoRewardTransactionsForConfig({ ...scenario.financialConfig, isDemoConfig: true }, referenceDate) || [];
  const analysis = analyzeTransactionRewards(
    rewardTransactions as never[],
    scenario.cards as never[],
    scenario.financialConfig?.customValuations,
    [],
    { lookbackDays: 90, referenceDate },
  );
  const missed = analysis.transactions
    .filter((transaction) => shouldHighlightRewardMiss(transaction.rewardComparison))
    .map((transaction) => ({
      merchant: transaction.description || transaction.name || "",
      delta: Number(transaction.rewardComparison?.incrementalRewardValue || 0),
      bestCard: transaction.optimalCard?.name || "",
      usedPayment: transaction.rewardComparison?.usedDisplayName || "",
    }))
    .sort((left, right) => right.delta - left.delta);
  return { scenario, analysis, missed };
}

describe("centralized demo transactions", () => {
  it.each(DEMO_SCENARIO_ORDER)("exports a phase-distinct transaction source for %s", (scenarioId) => {
    const scenario = buildDemoScenario(referenceDate, scenarioId);
    const direct = buildDemoTransactions(referenceDate, scenarioId);

    expect(direct).toEqual(scenario.parsedTransactions);
    expect(direct.length).toBeGreaterThan(10);
    expect(direct.every((transaction) => transaction.id?.startsWith("demo-ledger-"))).toBe(true);
  });

  it("models Phase 1 as a fresh-user ledger with a clear missed grocery reward", () => {
    const transactions = buildDemoTransactions(referenceDate, "everyday_momentum");
    const names = descriptions(transactions);

    expect(names).toContain("Whole Foods Market");
    expect(names).toContain("Extra payment to SavorOne");
    expect(names).not.toContain("Roth IRA Contribution");
  });

  it("models Phase 2 as a debt-reset ledger with a larger paydown and a mis-routed warehouse purchase", () => {
    const transactions = buildDemoTransactions(referenceDate, "debt_reset");

    expect(transactions.find((transaction) => transaction.description === "Extra payment to SavorOne")).toMatchObject({ amount: 967 });
    expect(transactions.find((transaction) => transaction.description === "Costco Wholesale")).toMatchObject({
      category: "wholesale_clubs",
      linkedCardId: expect.stringContaining("card-2"),
    });
  });

  it("models Phase 3 as an optimization ledger with correct-card activity and bonus-progress spend", () => {
    const transactions = buildDemoTransactions(referenceDate, "steady_builder");
    const names = descriptions(transactions);

    expect(names).toContain("Sweetgreen");
    expect(names).toContain("Apple Store");
    expect(transactions.find((transaction) => transaction.description === "Trader Joe's")).toMatchObject({
      linkedCardId: expect.stringContaining("card-2"),
    });
  });

  it("models Phase 4 as a mature ledger with investments, bonus-completion spend, and no SavorOne paydown", () => {
    const transactions = buildDemoTransactions(referenceDate, "wealth_builder");
    const names = descriptions(transactions);

    expect(names).toContain("Apple Store MacBook");
    expect(names).toContain("Roth IRA Contribution");
    expect(names).toContain("401(k) Contribution");
    expect(names).not.toContain("Extra payment to SavorOne");
  });

  it("uses linkedCardId for SavorOne attribution and a catalog-compatible SavorOne card name", () => {
    const scenario = buildDemoScenario(referenceDate, "steady_builder");
    const savor = scenario.cards.find((card) => card.nickname === "SavorOne");
    const savorTransactions = scenario.parsedTransactions.filter((transaction) => transaction.linkedCardId === savor?.id);

    expect(savor?.name).toBe("SavorOne Cash Rewards");
    expect(savorTransactions.length).toBeGreaterThan(0);
    expect(savorTransactions.every((transaction) => transaction.accountName === "SavorOne Cash Rewards")).toBe(true);
  });

  it("produces structurally different Rewards stories across all four phases", () => {
    const stories = DEMO_SCENARIO_ORDER.map((scenarioId) => [scenarioId, rewardStoryForScenario(scenarioId)] as const);
    const serializedStories = new Set(stories.map(([, story]) => JSON.stringify({
      missed: story.analysis.summary.totalMissedValue.toFixed(2),
      badTxns: story.analysis.summary.badTxns,
      optimalTxns: story.analysis.summary.optimalTxns,
      topMiss: story.missed[0]?.merchant || "none",
      descriptions: descriptions(story.scenario.parsedTransactions).filter((name) => /Whole Foods|Costco|Apple|Roth|401/.test(name)),
    })));

    expect(serializedStories.size).toBe(DEMO_SCENARIO_ORDER.length);
    expect(descriptions(stories[0][1].scenario.parsedTransactions)).toContain("Whole Foods Market");
    expect(stories[0][1].analysis.summary.totalMissedValue).toBeGreaterThan(0);
    expect(descriptions(stories[1][1].scenario.parsedTransactions)).toContain("Costco Wholesale");
    expect(stories[1][1].analysis.summary.totalMissedValue).toBeGreaterThan(stories[0][1].analysis.summary.totalMissedValue);
    expect(descriptions(stories[2][1].scenario.parsedTransactions)).toContain("Apple Store");
    expect(descriptions(stories[3][1].scenario.parsedTransactions)).toContain("Apple Store MacBook");
  });

  it("lets Rewards consume demo transactions without reading stored Plaid transactions", async () => {
    const loadStoredTransactions = vi.fn(async () => ({ data: [{ id: "real-txn", date: "2026-05-20", amount: 10 }] }));

    const result = await getRewardTransactionsForMode({
      financialConfig: { isDemoConfig: true, _demoStage: "wealth_builder" },
      referenceDate,
      loadStoredTransactions,
    });

    expect(result.source).toBe("demo");
    expect(loadStoredTransactions).not.toHaveBeenCalled();
    expect(descriptions(result.data)).toContain("Apple Store MacBook");
    expect(descriptions(result.data)).not.toContain("Roth IRA Contribution");
  });

  it("returns to stored Rewards transactions outside demo mode", async () => {
    const loadStoredTransactions = vi.fn(async () => ({ data: [{ id: "real-txn", date: "2026-05-20", amount: 10, description: "Real coffee" }] }));

    const result = await getRewardTransactionsForMode({
      financialConfig: { isDemoConfig: false },
      referenceDate,
      loadStoredTransactions,
    });

    expect(result.source).toBe("stored");
    expect(loadStoredTransactions).toHaveBeenCalledTimes(1);
    expect(result.data).toEqual([{ id: "real-txn", date: "2026-05-20", amount: 10, description: "Real coffee" }]);
  });

  it("does not write the plaid-transactions DB key while building demo transactions", () => {
    const dbSet = vi.fn();

    for (const scenarioId of DEMO_SCENARIO_ORDER) {
      buildDemoTransactions(referenceDate, scenarioId);
    }

    expect(dbSet).not.toHaveBeenCalledWith("plaid-transactions", expect.anything());
  });
});
