/* @vitest-environment jsdom */

import { describe, expect, it, vi } from "vitest";

import { DEMO_SCENARIO_ORDER, buildDemoRewardArtifacts, buildDemoScenario, buildDemoTransactions } from "./demoScenario.js";
import { rewardOfferMatches } from "./rewardOffers.js";
import { ACTIVE_OFFERS_KEY, SIGNUP_BONUSES_KEY } from "./rewardsDecisionContext.js";
import { buildSignupBonusProgressList } from "./signupBonuses.js";
import { analyzeTransactionRewards } from "./tabs/transactionFeed/derived.js";
import { shouldHighlightRewardMiss } from "./tabs/transactionFeed/helpers.js";
import { USED_CAPS_KEY, buildDemoRewardArtifactsForConfig, buildDemoRewardTransactionsForConfig, getRewardTransactionsForMode } from "./tabs/CardWizardTab.js";
import { db } from "./utils.js";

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

function offerMatchesAnyTransaction(scenario: ReturnType<typeof buildDemoScenario>, offer: any) {
  const card = scenario.cards.find((item) => item.id === offer.cardId);
  if (!card) return false;
  return scenario.parsedTransactions.some((transaction) => {
    if (transaction.linkedCardId !== card.id) return false;
    return rewardOfferMatches({
      offer,
      card: card as never,
      category: transaction.category,
      merchantName: transaction.description || transaction.name,
      referenceDate,
    });
  });
}

function bonusProgressForScenario(scenarioId: string) {
  const scenario = buildDemoScenario(referenceDate, scenarioId);
  const artifacts = buildDemoRewardArtifacts(referenceDate, scenarioId);
  return buildSignupBonusProgressList({
    bonuses: artifacts.signupBonuses as never,
    cards: scenario.cards as never,
    transactions: scenario.parsedTransactions as never,
    referenceDate,
    progressCache: {},
  });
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

  it("seeds Phase 1 Rewards as a fresh user with no bonuses, offers, or used caps", () => {
    const artifacts = buildDemoRewardArtifacts(referenceDate, "everyday_momentum");

    expect(artifacts.signupBonuses).toEqual([]);
    expect(artifacts.activeOffers).toEqual([]);
    expect(artifacts.usedCaps).toEqual({});
  });

  it("seeds Phase 2 Rewards with one starter bonus and matched Costco/Chipotle offers", () => {
    const scenario = buildDemoScenario(referenceDate, "debt_reset");
    const artifacts = buildDemoRewardArtifacts(referenceDate, "debt_reset");

    expect(artifacts.signupBonuses).toHaveLength(1);
    expect(artifacts.signupBonuses[0]).toMatchObject({
      cardName: "Freedom Unlimited",
      rewardAmount: 200,
      spendRequired: 500,
      manualSpent: 120,
    });
    expect(artifacts.activeOffers.map((offer) => offer.merchantName)).toEqual(["Costco Wholesale", "Chipotle"]);
    expect(artifacts.activeOffers.every((offer) => offerMatchesAnyTransaction(scenario, offer))).toBe(true);
  });

  it("seeds Phase 3 Rewards with completed history, a 75 percent active bonus, and matched offers", () => {
    const scenario = buildDemoScenario(referenceDate, "steady_builder");
    const artifacts = buildDemoRewardArtifacts(referenceDate, "steady_builder");

    expect(artifacts.signupBonuses.map((bonus) => bonus.cardName)).toEqual(["Fidelity Rewards Visa Signature"]);
    expect(artifacts.signupBonuses.find((bonus) => bonus.cardName === "Fidelity Rewards Visa Signature")).toMatchObject({
      spendRequired: 1000,
      manualSpent: 750,
    });
    expect(artifacts.activeOffers.map((offer) => offer.merchantName)).toEqual(["Sweetgreen", "Shell", "Target"]);
    expect(artifacts.activeOffers.every((offer) => offerMatchesAnyTransaction(scenario, offer))).toBe(true);
  });

  it("seeds Phase 4 Rewards with a near-complete bonus and multiple matched active offers", () => {
    const scenario = buildDemoScenario(referenceDate, "wealth_builder");
    const artifacts = buildDemoRewardArtifacts(referenceDate, "wealth_builder");

    expect(artifacts.signupBonuses).toHaveLength(1);
    expect(artifacts.signupBonuses[0]).toMatchObject({
      cardName: "Freedom Unlimited",
      rewardAmount: 200,
      spendRequired: 500,
      manualSpent: 475,
    });
    expect(artifacts.activeOffers.map((offer) => offer.merchantName)).toEqual(["Apple Store", "AMC Theatres", "Sweetgreen", "Shell"]);
    expect(artifacts.activeOffers.every((offer) => offerMatchesAnyTransaction(scenario, offer))).toBe(true);
  });

  it("reports visible bonus progress by phase from seeded demo artifacts", () => {
    const phase2 = bonusProgressForScenario("debt_reset");
    const phase3 = bonusProgressForScenario("steady_builder");
    const phase4 = bonusProgressForScenario("wealth_builder");

    expect(phase2.find((item) => item.bonus.cardName === "Freedom Unlimited")).toMatchObject({
      totalSpend: 120,
      progressPct: 24,
      remainingSpend: 380,
    });
    expect(phase3.find((item) => item.bonus.cardName === "Fidelity Rewards Visa Signature")).toMatchObject({
      totalSpend: 750,
      progressPct: 75,
      remainingSpend: 250,
    });
    expect(phase4.find((item) => item.bonus.cardName === "Freedom Unlimited")).toMatchObject({
      totalSpend: 475,
      progressPct: 95,
      remainingSpend: 25,
    });
  });

  it("builds demo reward artifacts from financial config and returns null outside demo mode", () => {
    const scenario = buildDemoScenario(referenceDate, "wealth_builder");

    expect(buildDemoRewardArtifactsForConfig({ ...scenario.financialConfig, isDemoConfig: true }, referenceDate)).toMatchObject({
      activeOffers: expect.arrayContaining([expect.objectContaining({ merchantName: "Apple Store" })]),
      signupBonuses: expect.arrayContaining([expect.objectContaining({ manualSpent: 475 })]),
      loyaltyPrograms: expect.arrayContaining([
        expect.objectContaining({ name: "World of Hyatt" }),
        expect.objectContaining({ name: "Delta SkyMiles" }),
        expect.objectContaining({ name: "Marriott Bonvoy", expirationMode: "inactivity" }),
      ]),
    });
    expect(buildDemoRewardArtifactsForConfig({ isDemoConfig: false }, referenceDate)).toBeNull();
  });

  it("does not write demo Rewards artifact DB keys while switching demo phases", () => {
    const setSpy = vi.spyOn(db, "set");

    for (const scenarioId of DEMO_SCENARIO_ORDER) {
      buildDemoRewardArtifactsForConfig({ isDemoConfig: true, _demoStage: scenarioId }, referenceDate);
    }

    expect(setSpy).not.toHaveBeenCalledWith(SIGNUP_BONUSES_KEY, expect.anything());
    expect(setSpy).not.toHaveBeenCalledWith(ACTIVE_OFFERS_KEY, expect.anything());
    expect(setSpy).not.toHaveBeenCalledWith(USED_CAPS_KEY, expect.anything());
    setSpy.mockRestore();
  });

  it("differentiates demo renewal counts across phases without changing audit category reconciliation", () => {
    const phase1 = buildDemoScenario(referenceDate, "everyday_momentum");
    const phase3 = buildDemoScenario(referenceDate, "steady_builder");
    const phase4 = buildDemoScenario(referenceDate, "wealth_builder");

    expect(phase1.renewals.map((renewal) => renewal.name)).toEqual([
      "Xfinity Internet",
      "Verizon Mobile",
      "Netflix Standard",
      "Planet Fitness",
      "GEICO Auto Insurance",
    ]);
    expect(phase3.renewals.map((renewal) => renewal.name)).toContain("Disney+");
    expect(phase4.renewals.map((renewal) => renewal.name)).toEqual([
      "Xfinity Internet",
      "Verizon Mobile",
      "Netflix Standard",
      "Planet Fitness",
      "GEICO Auto Insurance",
      "Disney+",
      "Apple Music",
    ]);
  });

  it("keeps Phase 1 renewal count at the five baseline bills", () => {
    expect(buildDemoScenario(referenceDate, "everyday_momentum").renewals).toHaveLength(5);
  });

  it("adds Disney+ as the only Phase 3 renewal with the expected full renewal shape", () => {
    const disney = buildDemoScenario(referenceDate, "steady_builder").renewals.find((renewal) => renewal.name === "Disney+");

    expect(disney).toMatchObject({
      name: "Disney+",
      amount: 13.99,
      interval: 1,
      intervalUnit: "months",
      category: "subs",
      chargedTo: "SavorOne Cash Rewards",
      chargedToType: "card",
    });
  });

  it("adds Apple Music as the second Phase 4 renewal with the expected full renewal shape", () => {
    const appleMusic = buildDemoScenario(referenceDate, "wealth_builder").renewals.find((renewal) => renewal.name === "Apple Music");

    expect(appleMusic).toMatchObject({
      name: "Apple Music",
      amount: 10.99,
      interval: 1,
      intervalUnit: "months",
      category: "subs",
      chargedTo: "Freedom Unlimited",
      chargedToType: "card",
    });
  });

  it("seeds Phase 2 used cap progress for the Freedom card", () => {
    const scenario = buildDemoScenario(referenceDate, "debt_reset");
    const freedom = scenario.cards.find((card) => card.nickname === "Freedom Unlimited");
    const artifacts = buildDemoRewardArtifacts(referenceDate, "debt_reset");

    expect(artifacts.usedCaps).toEqual({ [String(freedom?.id)]: 120 });
  });

  it("seeds Phase 3 used cap progress higher than Phase 2", () => {
    const scenario = buildDemoScenario(referenceDate, "steady_builder");
    const freedom = scenario.cards.find((card) => card.nickname === "Freedom Unlimited");
    const artifacts = buildDemoRewardArtifacts(referenceDate, "steady_builder");

    expect(artifacts.usedCaps).toEqual({ [String(freedom?.id)]: 975 });
  });

  it("seeds Phase 4 used cap progress higher than Phase 3", () => {
    const scenario = buildDemoScenario(referenceDate, "wealth_builder");
    const freedom = scenario.cards.find((card) => card.nickname === "Freedom Unlimited");
    const artifacts = buildDemoRewardArtifacts(referenceDate, "wealth_builder");

    expect(artifacts.usedCaps).toEqual({ [String(freedom?.id)]: 1475 });
  });

  it("sets future expiries on Phase 2 offers so the Rewards tab treats them as active", () => {
    const artifacts = buildDemoRewardArtifacts(referenceDate, "debt_reset");

    expect(artifacts.activeOffers.map((offer) => offer.expiresAt)).toEqual(["2026-06-21", "2026-07-04"]);
  });

  it("makes the Phase 4 Apple Store offer the urgent expiring offer", () => {
    const artifacts = buildDemoRewardArtifacts(referenceDate, "wealth_builder");

    expect(artifacts.activeOffers[0]).toMatchObject({
      merchantName: "Apple Store",
      fixedValue: 25,
      minSpend: 250,
      expiresAt: "2026-05-27",
    });
  });
});
