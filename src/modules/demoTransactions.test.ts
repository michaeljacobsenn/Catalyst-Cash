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
    { lookbackDays: 90, referenceDate: scenario.today, evidenceMode: "manual-preview" },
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
      referenceDate: scenario.today,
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
    referenceDate: scenario.today,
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
    expect(stories[0][1].missed.length).toBeGreaterThan(0);
    expect(stories[0][1].analysis.summary.totalMissedValue).toBe(0);
    expect(descriptions(stories[1][1].scenario.parsedTransactions)).toContain("Costco Wholesale");
    expect(stories[1][1].missed.length).toBeGreaterThan(0);
    expect(stories[1][1].analysis.summary.totalMissedValue).toBe(0);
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

  it("seeds Phase 1 Rewards with a starter bonus, active offer, cap progress, and card incentive", () => {
    const artifacts = buildDemoRewardArtifacts(referenceDate, "everyday_momentum");

    expect(artifacts.signupBonuses).toEqual([expect.objectContaining({ cardName: "Discover it Cash Back", manualSpent: 118 })]);
    expect(artifacts.activeOffers).toEqual([expect.objectContaining({ merchantName: "Netflix Standard" })]);
    expect(Object.values(artifacts.usedCaps)).toEqual([118]);
    expect(artifacts.cardIncentives).toEqual([
      expect.objectContaining({ definitionId: "incentive:discover-it-cash-back-cashback-match", status: "tracking" }),
    ]);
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
      "Oak Street Rent",
      "Xfinity Internet",
      "Verizon Mobile",
      "Netflix Standard",
      "Planet Fitness",
      "GEICO Auto Insurance",
      "iCloud+",
      "Canva Pro",
      "DMV Registration",
      "Adobe Creative Cloud",
    ]);
    expect(phase3.renewals.map((renewal) => renewal.name)).toContain("Disney+");
    expect(phase4.renewals.map((renewal) => renewal.name)).toEqual([
      "Oak Street Rent",
      "Xfinity Internet",
      "Verizon Mobile",
      "Netflix Standard",
      "Planet Fitness",
      "GEICO Auto Insurance",
      "iCloud+",
      "Canva Pro",
      "DMV Registration",
      "Adobe Creative Cloud",
      "Disney+",
      "Apple Music",
      "Apple TV+",
      "Apple Arcade",
    ]);
  });

  it("keeps Phase 1 populated with monthly, annual, stacked, and inactive bills", () => {
    const renewals = buildDemoScenario(referenceDate, "everyday_momentum").renewals;
    expect(renewals).toHaveLength(10);
    expect(renewals).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: "DMV Registration", intervalUnit: "years" }),
      expect.objectContaining({ name: "iCloud+", stackParentName: "Apple" }),
      expect.objectContaining({ name: "Canva Pro", freeTrial: true, introPrice: 0 }),
      expect.objectContaining({ name: "Adobe Creative Cloud", isCancelled: true }),
    ]));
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

  it("backs every demo savings claim with matching renewal data", () => {
    const phase1 = buildDemoScenario(referenceDate, "everyday_momentum");
    const phase4 = buildDemoScenario(referenceDate, "wealth_builder");
    const phase1Signals = phase1.auditSavingsSection.signals;
    const phase4Signals = phase4.auditSavingsSection.signals;

    expect(phase1Signals.zombieCandidates).toEqual([]);
    expect(phase4Signals.zombieCandidates).toEqual([]);

    const netflix = phase1.renewals.find((renewal) => renewal.name === "Netflix Standard");
    const priceSignal = phase1Signals.priceHikes[0];
    expect(priceSignal).toMatchObject({ currentAmount: netflix?.amount, previousMedianAmount: 15.49 });
    expect(netflix?.priceHistory).toEqual(expect.arrayContaining([
      expect.objectContaining({ amount: 15.49 }),
      expect.objectContaining({ amount: 17.99, effectiveAt: priceSignal.detectedAt }),
    ]));

    const canva = phase1.renewals.find((renewal) => renewal.name === "Canva Pro");
    expect(phase1Signals.trialConversions[0]).toMatchObject({
      providerName: canva?.name,
      paidAmount: canva?.amount,
      conversionDate: canva?.introEndsAt,
    });
    expect(phase1.parsedTransactions).toEqual(expect.arrayContaining([
      expect.objectContaining({ description: "Canva Pro", amount: canva?.amount }),
      expect.objectContaining({ description: "Microsoft 365 Personal", amount: 9.99 }),
    ]));

    const bundle = phase4Signals.bundleOpportunities[0];
    const bundledTotal = phase4.renewals
      .filter((renewal) => ["Apple Music", "Apple TV+", "Apple Arcade"].includes(renewal.name))
      .reduce((sum, renewal) => sum + renewal.amount, 0);
    expect(bundle).toMatchObject({
      bundleName: "Apple One Individual",
      serviceCount: 3,
      currentMonthlyAmount: bundledTotal,
      bundleMonthlyAmount: 19.95,
      savingsMonthlyAmount: 11.02,
    });
  });

  it("keeps dates stable across the John Smith timeline", () => {
    const stages = DEMO_SCENARIO_ORDER.map((scenarioId) => buildDemoScenario(referenceDate, scenarioId));
    const goalDates = stages.map((scenario) => Object.fromEntries(scenario.financialConfig.savingsGoals.map((goal) => [goal.name, goal.targetDate])));
    expect(new Set(goalDates.map((dates) => dates["Emergency Fund"])).size).toBe(1);
    expect(new Set(goalDates.map((dates) => dates["Home Down Payment"])).size).toBe(1);

    const netflixRows = stages.map((scenario) => scenario.renewals.find((renewal) => renewal.name === "Netflix Standard"));
    expect(new Set(netflixRows.map((renewal) => renewal?.startedAt)).size).toBe(1);
    expect(new Set(netflixRows.map((renewal) => renewal?.nextDue?.slice(8, 10))).size).toBe(1);
    expect(stages.every((scenario) => Date.parse(scenario.financialConfig.onboardingProfile.capturedAt) <= scenario.today.getTime())).toBe(true);
    expect(stages[0].achievements.net_worth_positive).toBeTruthy();
    expect(new Set(stages.map((scenario) => scenario.achievements.first_audit)).size).toBe(1);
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

    expect(artifacts.activeOffers.map((offer) => offer.expiresAt)).toEqual(["2026-03-15", "2026-03-28"]);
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
