import { DEMO_SCENARIO_ORDER, getDefaultDemoScenarioId, getDemoScenarioMeta } from "./demoScenarioMeta.js";
import { buildSignupBonusManualSpendEvidence } from "./signupBonusEvidence.js";
export {
  DEMO_FEATURE_OUTLINE,
  DEMO_SCENARIO_ORDER,
  getAllDemoScenarioMetas,
  getDefaultDemoScenarioId,
  getDemoFeatureOutline,
  getDemoScenarioMeta,
  getNextDemoScenarioId,
} from "./demoScenarioMeta.js";

function toIsoDate(value) {
  return new Date(value).toISOString().split("T")[0];
}

function addDays(baseDate, days) {
  const date = new Date(baseDate);
  date.setDate(date.getDate() + days);
  return toIsoDate(date);
}

function addMonthsClamped(baseDate, months) {
  const date = new Date(baseDate);
  const anchorDay = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
  date.setUTCDate(Math.min(anchorDay, lastDay));
  return date;
}

function addRenewalCycle(baseDate, renewal, direction = 1) {
  const interval = Math.max(1, Number(renewal?.interval) || 1);
  const unit = String(renewal?.intervalUnit || "months").toLowerCase();
  const date = new Date(baseDate);
  if (unit.startsWith("week")) {
    date.setUTCDate(date.getUTCDate() + (direction * interval * 7));
    return date;
  }
  if (unit.startsWith("year")) return addMonthsClamped(date, direction * interval * 12);
  if (unit.startsWith("quarter")) return addMonthsClamped(date, direction * interval * 3);
  return addMonthsClamped(date, direction * interval);
}

function resolveRenewalNextDue(canonicalReferenceDate, scenarioDate, renewal) {
  const anchorOffsetWeeks = Number.isFinite(renewal?.anchorOffsetWeeks)
    ? Number(renewal.anchorOffsetWeeks)
    : 0;
  let due = new Date(addDays(canonicalReferenceDate, (anchorOffsetWeeks * 7) + (Number(renewal?.dueOffset) || 30)));
  const snapshotDate = new Date(toIsoDate(scenarioDate));
  let previousDue = addRenewalCycle(due, renewal, -1);
  while (previousDue.getTime() >= snapshotDate.getTime()) {
    due = previousDue;
    previousDue = addRenewalCycle(due, renewal, -1);
  }
  while (due.getTime() < snapshotDate.getTime()) due = addRenewalCycle(due, renewal);
  return toIsoDate(due);
}

function buildHoldingValues(holdings = {}) {
  return Object.entries(holdings).reduce((totals, [bucket, items]) => {
    totals[bucket] = (Array.isArray(items) ? items : []).reduce((sum, holding) => {
      const manualValue = Number(holding?.manualValue ?? holding?.value);
      if (Number.isFinite(manualValue) && manualValue >= 0) return sum + manualValue;
      return sum + ((Number(holding?.shares) || 0) * (Number(holding?.lastKnownPrice) || 0));
    }, 0);
    return totals;
  }, { roth: 0, brokerage: 0, k401: 0, crypto: 0, hsa: 0 });
}

function buildHolding(bucket, index, scenarioId, holding = {}) {
  const seededValue = (Number(holding?.shares) || 0) * (Number(holding?.lastKnownPrice) || 0);
  return {
    id: `demo-${scenarioTag(scenarioId)}-${bucket}-${index + 1}`,
    manualValue: Number.isFinite(Number(holding?.manualValue)) ? Number(holding.manualValue) : seededValue,
    ...holding,
    // Demo holdings are deterministic fixtures: keep their seeded value stable
    // even if a live market feed is present, so every surface reconciles.
    priceLocked: true,
  };
}

const DEMO_PERSONA = {
  preferredName: "John Smith",
  incomeSource: "Product manager salary",
  checking: { bank: "Capital One", name: "360 Checking", accountType: "checking", mask: "2190" },
  emergencySavings: { bank: "Ally", name: "Emergency Fund", accountType: "savings", mask: "3301" },
  goalSavings: { bank: "Ally", name: "Home Down Payment", accountType: "savings", mask: "8402" },
  cards: [
    {
      institution: "Chase",
      issuer: "Chase",
      name: "Freedom Unlimited",
      nickname: "Freedom Unlimited",
      mask: "4211",
      limit: 10000,
      apr: 26.99,
      paymentDueDay: 28,
      statementCloseDay: 24,
      network: "visa",
      ownedSince: "2022-08-18",
    },
    {
      institution: "Capital One",
      issuer: "Capital One",
      name: "SavorOne Cash Rewards",
      nickname: "SavorOne",
      mask: "1184",
      limit: 7000,
      apr: 28.99,
      paymentDueDay: 27,
      statementCloseDay: 20,
      network: "mastercard",
      ownedSince: "2024-02-12",
    },
    {
      institution: "Fidelity",
      issuer: "Fidelity",
      name: "Fidelity Rewards Visa Signature",
      nickname: "Fidelity Visa",
      mask: "5512",
      limit: 8000,
      apr: 19.99,
      minPayment: 0,
      paymentDueDay: 12,
      statementCloseDay: 15,
      network: "visa",
      ownedSince: "2021-11-05",
    },
    {
      institution: "Discover",
      issuer: "Discover",
      name: "Discover it Cash Back",
      nickname: "Discover it",
      mask: "7708",
      limit: 6000,
      apr: 27.24,
      minPayment: 0,
      paymentDueDay: 8,
      statementCloseDay: 11,
      network: "discover",
      ownedSinceOffset: -210,
      activeRotatingCategories: ["groceries", "fitness"],
    },
  ],
  renewals: [
    { name: "Oak Street Rent", amount: 1450, category: "housing", dueOffset: 3, startedAtOffset: -1280, chargedToType: "bank", chargedToAccountType: "checking" },
    { name: "Xfinity Internet", amount: 72, category: "utilities", dueOffset: 6, startedAtOffset: -760, chargedToType: "bank", chargedToAccountType: "checking" },
    { name: "Verizon Mobile", amount: 84, category: "utilities", dueOffset: 9, startedAtOffset: -610, chargedToType: "bank", chargedToAccountType: "checking" },
    {
      name: "Netflix Standard",
      amount: 17.99,
      category: "subs",
      dueOffset: 12,
      startedAtOffset: -620,
      chargedToType: "card",
      chargedToIndex: 0,
      priceHistory: [
        { amount: 15.49, effectiveAtOffset: -400, source: "manual" },
        { amount: 17.99, effectiveAtOffset: -155, source: "detected" },
      ],
    },
    { name: "Planet Fitness", amount: 24.99, category: "medical", dueOffset: 15, startedAtOffset: -360, chargedToType: "card", chargedToIndex: 1 },
    { name: "GEICO Auto Insurance", amount: 138, category: "insurance", dueOffset: 19, startedAtOffset: -900, chargedToType: "bank", chargedToAccountType: "checking" },
    { name: "iCloud+", amount: 2.99, category: "subs", dueOffset: 21, startedAtOffset: -510, chargedToType: "card", chargedToIndex: 0, stackParentMerchant: "apple", stackParentName: "Apple" },
    {
      name: "Canva Pro",
      amount: 14.99,
      category: "subs",
      dueOffset: 25,
      startedAtOffset: -165,
      chargedToType: "card",
      chargedToIndex: 1,
      freeTrial: true,
      introPrice: 0,
      introEndsAtOffset: -152,
      priceHistory: [{ amount: 14.99, effectiveAtOffset: -152, source: "intro_step_up" }],
    },
    { name: "DMV Registration", amount: 120, category: "transport", dueOffset: 88, anchorOffsetWeeks: -21, startedAtOffset: -970, chargedToType: "bank", chargedToAccountType: "checking", interval: 1, intervalUnit: "years", frequency: "annual" },
    { name: "Adobe Creative Cloud", amount: 59.99, category: "subs", dueOffset: 24, startedAtOffset: -720, chargedToType: "card", chargedToIndex: 1, isCancelled: true, cancelledAtOffset: -190 },
  ],
  budgetCategories: [
    { name: "Groceries", monthlyTarget: 650, icon: "groceries" },
    { name: "Dining", monthlyTarget: 260, icon: "dining" },
    { name: "Transport", monthlyTarget: 240, icon: "transport" },
    { name: "Shopping", monthlyTarget: 180, icon: "shopping" },
    { name: "Entertainment", monthlyTarget: 140, icon: "entertainment" },
  ],
};

const DEMO_EXTRA_RENEWALS = {
  disneyPlus: { name: "Disney+", amount: 13.99, category: "subs", dueOffset: 17, anchorOffsetWeeks: -7, startedAtOffset: -55, chargedToType: "card", chargedToIndex: 1 },
  appleMusic: { name: "Apple Music", amount: 10.99, category: "subs", dueOffset: 23, anchorOffsetWeeks: 0, startedAtOffset: -35, chargedToType: "card", chargedToIndex: 0, stackParentMerchant: "apple", stackParentName: "Apple" },
  appleTv: { name: "Apple TV+", amount: 12.99, category: "subs", dueOffset: 16, anchorOffsetWeeks: 0, startedAtOffset: -30, chargedToType: "card", chargedToIndex: 0, stackParentMerchant: "apple", stackParentName: "Apple" },
  appleArcade: { name: "Apple Arcade", amount: 6.99, category: "subs", dueOffset: 27, anchorOffsetWeeks: 0, startedAtOffset: -20, chargedToType: "card", chargedToIndex: 0, stackParentMerchant: "apple", stackParentName: "Apple" },
};

function buildDemoTransactionTemplates(budgetActuals = {}, stageIndex = 1) {
  const common = [
    { id: "demo-ledger-payroll", daysAgo: 2, amount: 2600, description: "Product Manager Payroll", category: "income", isCredit: true, bankAccountType: "checking" },
    { id: "demo-ledger-rent", daysAgo: 3, amount: 1450, description: "Oak Street Rent", category: "housing", bankAccountType: "checking" },
    { id: "demo-ledger-netflix", daysAgo: 3, amount: 17.99, description: "Netflix Standard", category: "streaming", cardIndex: stageIndex >= 3 ? 1 : 0, merchantBrand: "netflix", merchantKey: "netflix" },
    { id: "demo-ledger-trader-joes", daysAgo: 5, amount: budgetActuals.Groceries || 0, description: "Trader Joe's", category: "Groceries", cardIndex: stageIndex === 1 ? 0 : 1, merchantBrand: "traderjoes", merchantKey: "traderjoes" },
    { id: "demo-ledger-verizon", daysAgo: 6, amount: 84, description: "Verizon Mobile", category: "utilities", bankAccountType: "checking", merchantBrand: "verizon", merchantKey: "verizon" },
    { id: "demo-ledger-dining", daysAgo: 7, amount: budgetActuals.Dining || 0, description: stageIndex <= 2 ? "Chipotle" : "Sweetgreen", category: "Dining", cardIndex: stageIndex >= 3 ? 0 : 1, merchantBrand: stageIndex <= 2 ? "chipotle" : "sweetgreen", merchantKey: stageIndex <= 2 ? "chipotle" : "sweetgreen" },
    { id: "demo-ledger-shell", daysAgo: 8, amount: budgetActuals.Transport || 0, description: "Shell", category: "Transport", cardIndex: 0, merchantBrand: "shell", merchantKey: "shell", merchantMcc: 5541 },
    { id: "demo-ledger-transfer-savings", daysAgo: 10, amount: stageIndex === 1 ? 125 : stageIndex === 2 ? 175 : stageIndex === 3 ? 250 : 325, description: "Transfer to Emergency Fund", category: "transfer", bankAccountName: "Emergency Fund" },
    { id: "demo-ledger-gym", daysAgo: 12, amount: 24.99, description: "Planet Fitness", category: "health and wellness", cardIndex: 1, merchantBrand: "planetfitness", merchantKey: "planetfitness" },
    { id: "demo-ledger-canva", daysAgo: 5, amount: 14.99, description: "Canva Pro", category: "software", cardIndex: 1, merchantBrand: "canva", merchantKey: "canva" },
    { id: "demo-ledger-microsoft-365", daysAgo: 20, amount: 9.99, description: "Microsoft 365 Personal", category: "software", cardIndex: 0, merchantBrand: "microsoft", merchantKey: "microsoft365" },
    { id: "demo-ledger-xfinity", daysAgo: 14, amount: 72, description: "Xfinity Internet", category: "utilities", bankAccountType: "checking", merchantBrand: "xfinity", merchantKey: "xfinity" },
    { id: "demo-ledger-target", daysAgo: 16, amount: budgetActuals.Shopping || 0, description: "Target", category: "Shopping", cardIndex: 0, merchantBrand: "target", merchantKey: "target" },
    { id: "demo-ledger-auto-insurance", daysAgo: 18, amount: 138, description: "GEICO Auto Insurance", category: "insurance", bankAccountType: "checking", merchantBrand: "geico", merchantKey: "geico" },
    { id: "demo-ledger-entertainment", daysAgo: 19, amount: budgetActuals.Entertainment || 0, description: stageIndex <= 2 ? "Netflix Movie Night" : "AMC Theatres", category: "Entertainment", cardIndex: stageIndex >= 3 ? 1 : 0, merchantBrand: stageIndex <= 2 ? "netflix" : "amc", merchantKey: stageIndex <= 2 ? "netflix" : "amc" },
    { id: "demo-ledger-home-goal", daysAgo: 23, amount: Math.max(50, Math.round((stageIndex === 1 ? 125 : stageIndex === 2 ? 175 : stageIndex === 3 ? 250 : 325) * 0.45)), description: "Transfer to Home Down Payment", category: "transfer", bankAccountName: "Home Down Payment" },
    { id: "demo-ledger-401k", daysAgo: 24, amount: 210 + stageIndex * 35, description: "401(k) Payroll Contribution", category: "investment", bankAccountName: "401(k)", institution: "Fidelity" },
  ];

  const stageSpecific = {
    1: [
      { id: "demo-ledger-grocery-miss", daysAgo: 11, amount: 89, description: "Whole Foods Market", category: "groceries", cardIndex: 0, merchantBrand: "wholefoods", merchantKey: "wholefoods" },
      { id: "demo-ledger-discover-match", daysAgo: 15, amount: 118, description: "Jewel-Osco", category: "groceries", cardIndex: 3, merchantBrand: "jewelosco", merchantKey: "jewelosco", merchantMcc: 5411 },
    ],
    2: [
      { id: "demo-ledger-costco-miss", daysAgo: 9, amount: 234, description: "Costco Wholesale", category: "wholesale_clubs", cardIndex: 1, merchantBrand: "costco", merchantKey: "costco" },
    ],
    3: [
      { id: "demo-ledger-apple-bonus-progress", daysAgo: 6, amount: 899, description: "Apple Store", category: "online_shopping", cardIndex: 0, merchantBrand: "apple", merchantKey: "apple" },
    ],
    4: [
      { id: "demo-ledger-apple-bonus-completion", daysAgo: 6, amount: 1299, description: "Apple Store MacBook", category: "online_shopping", cardIndex: 0, merchantBrand: "apple", merchantKey: "apple" },
      { id: "demo-ledger-roth-contribution", daysAgo: 4, amount: 500, description: "Roth IRA Contribution", category: "investment", bankAccountName: "Roth IRA", institution: "Fidelity" },
      { id: "demo-ledger-401k-contribution", daysAgo: 13, amount: 350, description: "401(k) Contribution", category: "investment", bankAccountName: "401(k)", institution: "Fidelity" },
    ],
  }[stageIndex] || [];

  if (stageIndex <= 3) {
    const paydown = stageIndex === 1 ? 422 : stageIndex === 2 ? 967 : 1621;
    stageSpecific.push({
      id: "demo-ledger-savorone-paydown",
      daysAgo: 4,
      amount: paydown,
      description: "Extra payment to SavorOne",
      category: "payments",
      cardIndex: 1,
    });
  }

  return [...common, ...stageSpecific].filter((transaction) => Number(transaction.amount) > 0);
}

function buildStageCards({ freedomBalance = 0, savorBalance = 0, fidelityBalance = 0, discoverBalance = 0 }) {
  const balances = [freedomBalance, savorBalance, fidelityBalance, discoverBalance];
  return DEMO_PERSONA.cards.map((card, index) => ({
    ...card,
    balance: balances[index] || 0,
    minPayment: balances[index] > 0 ? Math.max(25, Math.round(balances[index] * 0.03)) : 0,
  }));
}

function buildStageBankAccounts({ checking, emergency, goal }) {
  return [
    { ...DEMO_PERSONA.checking, balance: checking },
    { ...DEMO_PERSONA.emergencySavings, balance: emergency },
    { ...DEMO_PERSONA.goalSavings, balance: goal },
  ];
}

function buildStagePreset({
  id,
  name,
  description,
  stageIndex,
  currentOffsetWeeks,
  checking,
  emergency,
  goal,
  freedomBalance,
  savorBalance,
  fidelityBalance = 0,
  discoverBalance = 0,
  holdings,
  budgetActuals,
  rothContributedYTD,
  k401ContributedYTD,
  nextRothContribution,
  savingsGoals,
  nonCardDebts = [],
  extraRenewals = [],
  formNotes,
  personalRules,
  creditScore,
  otherAssets = [],
}) {
  const primaryIntent = stageIndex <= 3 ? "escape_debt" : "grow_wealth";
  const secondaryIntent = stageIndex <= 2 ? "build_savings" : "maximize_rewards";
  return {
    id,
    name,
    description,
    preferredName: DEMO_PERSONA.preferredName,
    stageIndex,
    currentOffsetWeeks,
    nextRothContribution,
    holdings: {
      k401: holdings.k401,
      roth: holdings.roth,
      brokerage: holdings.brokerage,
      crypto: holdings.crypto,
      hsa: holdings.hsa,
    },
    cards: buildStageCards({ freedomBalance, savorBalance, fidelityBalance, discoverBalance }),
    bankAccounts: buildStageBankAccounts({ checking, emergency, goal }),
    renewals: [...DEMO_PERSONA.renewals, ...extraRenewals],
    budgetActuals,
    transactionTemplates: buildDemoTransactionTemplates(budgetActuals, stageIndex),
    pendingCharges: [
      { amount: "46.20", description: "Electric utility authorization", confirmed: true },
      { amount: "28.40", description: "Grocery card hold", confirmed: false },
    ],
    otherAssets,
    savingsGoals,
    financialConfig: {
      paycheckStandard: 2600,
      payFrequency: "bi-weekly",
      payday: "Friday",
      paycheckUsableTime: "09:00",
      emergencyFloor: 1050,
      weeklySpendAllowance: 475,
      greenStatusTarget: 3600,
      emergencyReserveTarget: 13000,
      vaultTarget: 5000,
      defaultAPR: 27.99,
      incomeType: "salary",
      incomeSources: [{ name: DEMO_PERSONA.incomeSource, amount: 2600, frequency: "bi-weekly" }],
      budgetCategories: DEMO_PERSONA.budgetCategories,
      nonCardDebts,
      excludedOtherAssetIds: [],
      rothContributedYTD,
      rothAnnualLimit: 7000,
      k401ContributedYTD,
      k401AnnualLimit: 23000,
      taxBracketPercent: 22,
      taxWithholdingPercent: 22,
      state: "IL",
      currency: "USD",
      birthYear: 1991,
      dependents: 0,
      filingStatus: "single",
      housingType: "rent",
      monthlyHousingCost: 1450,
      annualIncome: 67600,
      creditScore,
      insuranceDeductible: 1000,
      nextBigTicketItem: "Laptop and fall travel",
      nextBigTicketAmount: 2400,
      employer401kMatchPercent: 4,
      employer401kMatchLimitPercent: 6,
      employer401kVestedPercent: stageIndex <= 2 ? 75 : 100,
      fireAnnualSpend: 42000,
      fireWithdrawalRate: 4,
      customPointValuations: {
        HYATT_POINTS: 1.7,
        DELTA_SKYMILES: 1.2,
        MARRIOTT_BONVOY: 0.8,
      },
      allModulesEnabled: true,
      onboardingProfile: {
        version: 1,
        intents: [primaryIntent, secondaryIntent],
        moneyFeeling: stageIndex <= 1 ? "stressed" : stageIndex <= 3 ? "treading_water" : "stable",
        capturedAt: "2026-01-01T00:00:00.000Z",
        completedModules: ["income", "budget", "debts", "cards", "safety", "wealth", "rewards"],
      },
      _demoStage: id,
      notes:
        "John Smith is using Catalyst to move from high-interest card debt toward a healthier cash buffer and steady long-term investing.",
    },
    formNotes,
    personalRules,
  };
}

const DEMO_SCENARIO_PRESETS = {
  everyday_momentum: buildStagePreset({
    id: "everyday_momentum",
    name: "John Smith - Month 1",
    description: "Starting point: high-interest debt, thin liquidity, starter retirement balances, and one clear payoff priority.",
    stageIndex: 1,
    currentOffsetWeeks: -21,
    checking: 2100,
    emergency: 1750,
    goal: 450,
    freedomBalance: 850,
    savorBalance: 5100,
    discoverBalance: 625,
    holdings: {
      k401: [{ symbol: "FXAIX", shares: "20", lastKnownPrice: 210, manualValue: 4200 }],
      roth: [{ symbol: "VTI", shares: "2", lastKnownPrice: 275, manualValue: 550 }],
      brokerage: [{ symbol: "SCHD", shares: "4", lastKnownPrice: 78, manualValue: 312 }],
      crypto: [{ symbol: "BTC", shares: "0.004", lastKnownPrice: 75000, manualValue: 300 }],
      hsa: [{ symbol: "FDRXX", shares: "750", lastKnownPrice: 1, manualValue: 750 }],
    },
    budgetActuals: {
      Groceries: 154.2,
      Dining: 61.35,
      Transport: 44.7,
      Shopping: 58.25,
      Entertainment: 32.5,
    },
    rothContributedYTD: 0,
    k401ContributedYTD: 490,
    nextRothContribution: 0,
    savingsGoals: [
      { name: "Emergency Fund", targetAmount: 13000, currentAmount: 1750, targetDateOffset: 155 },
      { name: "Home Down Payment", targetAmount: 12000, currentAmount: 450, targetDateOffset: 360 },
    ],
    nonCardDebts: [
      {
        id: "demo-utility-collection",
        name: "Old Utility Collection",
        type: "collections",
        balance: 760,
        apr: 0,
        minPayment: 0,
        originalCreditor: "Metro Utilities",
        collectionAgency: "Northstar Recovery",
        collectionStatus: "active",
      },
      { id: "demo-auto-loan", name: "Honda Civic Auto Loan", type: "auto", balance: 6200, apr: 6.2, minPayment: 310, dueDay: 18 },
    ],
    otherAssets: [{ id: "demo-honda-civic", name: "2018 Honda Civic", category: "vehicle", value: 8500, linkedDebtId: "demo-auto-loan" }],
    creditScore: 684,
    formNotes:
      "John is current on bills but carrying high-interest card debt plus an active utility collection. Protect the checking floor, verify the collection account, then send true surplus to the SavorOne balance first.",
    personalRules:
      "Keep the advice practical and nonjudgmental. Protect the floor, avoid draining savings, verify collection details before payment, and focus true surplus on the highest-APR card.",
  }),
  debt_reset: buildStagePreset({
    id: "debt_reset",
    name: "John Smith - Month 3",
    description: "Debt reset: card balances are down and the emergency fund is starting to recover.",
    stageIndex: 2,
    currentOffsetWeeks: -14,
    checking: 2600,
    emergency: 2550,
    goal: 750,
    freedomBalance: 0,
    savorBalance: 3450,
    discoverBalance: 325,
    holdings: {
      k401: [{ symbol: "FXAIX", shares: "22.5", lastKnownPrice: 210, manualValue: 4725 }],
      roth: [{ symbol: "VTI", shares: "3", lastKnownPrice: 275, manualValue: 825 }],
      brokerage: [{ symbol: "SCHD", shares: "5", lastKnownPrice: 78, manualValue: 390 }],
      crypto: [{ symbol: "BTC", shares: "0.0044", lastKnownPrice: 75000, manualValue: 330 }],
      hsa: [{ symbol: "FDRXX", shares: "900", lastKnownPrice: 1, manualValue: 900 }],
    },
    budgetActuals: {
      Groceries: 142.4,
      Dining: 48.1,
      Transport: 41.9,
      Shopping: 36.25,
      Entertainment: 24.6,
    },
    rothContributedYTD: 250,
    k401ContributedYTD: 980,
    nextRothContribution: 0,
    savingsGoals: [
      { name: "Emergency Fund", targetAmount: 13000, currentAmount: 2550, targetDateOffset: 155 },
      { name: "Home Down Payment", targetAmount: 12000, currentAmount: 750, targetDateOffset: 360 },
    ],
    nonCardDebts: [{ id: "demo-auto-loan", name: "Honda Civic Auto Loan", type: "auto", balance: 4500, apr: 6.2, minPayment: 310, dueDay: 18 }],
    otherAssets: [{ id: "demo-honda-civic", name: "2018 Honda Civic", category: "vehicle", value: 8200, linkedDebtId: "demo-auto-loan" }],
    creditScore: 701,
    formNotes:
      "John has reduced the balances but the payoff plan still matters. Keep the floor intact and route this week's surplus to SavorOne before adding new investing.",
    personalRules:
      "Celebrate progress without overstating it. Keep paying down high-APR debt while rebuilding the cash buffer.",
  }),
  steady_builder: buildStagePreset({
    id: "steady_builder",
    name: "John Smith - Month 5",
    description: "Steady builder: liquidity is improving, investments are still minimal, and card debt is low enough to see the finish line.",
    stageIndex: 3,
    currentOffsetWeeks: -7,
    checking: 3150,
    emergency: 3600,
    goal: 1200,
    freedomBalance: 0,
    savorBalance: 1450,
    holdings: {
      k401: [{ symbol: "FXAIX", shares: "26", lastKnownPrice: 210, manualValue: 5460 }],
      roth: [{ symbol: "VTI", shares: "4", lastKnownPrice: 275, manualValue: 1100 }],
      brokerage: [{ symbol: "SCHD", shares: "7", lastKnownPrice: 78, manualValue: 546 }],
      crypto: [{ symbol: "BTC", shares: "0.0052", lastKnownPrice: 75000, manualValue: 390 }],
      hsa: [{ symbol: "FDRXX", shares: "1150", lastKnownPrice: 1, manualValue: 1150 }],
    },
    budgetActuals: {
      Groceries: 136.85,
      Dining: 41.2,
      Transport: 38.1,
      Shopping: 29.75,
      Entertainment: 21.4,
    },
    rothContributedYTD: 250,
    k401ContributedYTD: 1715,
    nextRothContribution: 250,
    extraRenewals: [DEMO_EXTRA_RENEWALS.disneyPlus],
    savingsGoals: [
      { name: "Emergency Fund", targetAmount: 13000, currentAmount: 3600, targetDateOffset: 155 },
      { name: "Home Down Payment", targetAmount: 12000, currentAmount: 1200, targetDateOffset: 360 },
    ],
    nonCardDebts: [{ id: "demo-auto-loan", name: "Honda Civic Auto Loan", type: "auto", balance: 2200, apr: 6.2, minPayment: 310, dueDay: 18 }],
    otherAssets: [{ id: "demo-honda-civic", name: "2018 Honda Civic", category: "vehicle", value: 8000, linkedDebtId: "demo-auto-loan" }],
    creditScore: 719,
    formNotes:
      "John's buffer is growing and the remaining balances are manageable. Finish the high-APR payoff before increasing Roth contributions.",
    personalRules:
      "The tone should feel constructive: low card debt, better liquidity, and one more payoff push before investing ramps.",
  }),
  wealth_builder: buildStagePreset({
    id: "wealth_builder",
    name: "John Smith - Month 6",
    description: "Wealth builder: revolving debt is cleared, liquidity is healthy, and the next step is Roth investing.",
    stageIndex: 4,
    currentOffsetWeeks: 0,
    checking: 3800,
    emergency: 4800,
    goal: 1800,
    freedomBalance: 0,
    savorBalance: 0,
    holdings: {
      k401: [{ symbol: "FXAIX", shares: "30", lastKnownPrice: 210, manualValue: 6300 }],
      roth: [{ symbol: "VTI", shares: "6", lastKnownPrice: 275, manualValue: 1650 }],
      brokerage: [{ symbol: "SCHD", shares: "10", lastKnownPrice: 78, manualValue: 780 }],
      crypto: [{ symbol: "BTC", shares: "0.006", lastKnownPrice: 75000, manualValue: 450 }],
      hsa: [{ symbol: "FDRXX", shares: "1500", lastKnownPrice: 1, manualValue: 1500 }],
    },
    budgetActuals: {
      Groceries: 132.7,
      Dining: 36.4,
      Transport: 35.8,
      Shopping: 24.2,
      Entertainment: 19.6,
    },
    rothContributedYTD: 1375,
    k401ContributedYTD: 2520,
    nextRothContribution: 500,
    extraRenewals: [
      DEMO_EXTRA_RENEWALS.disneyPlus,
      DEMO_EXTRA_RENEWALS.appleMusic,
      DEMO_EXTRA_RENEWALS.appleTv,
      DEMO_EXTRA_RENEWALS.appleArcade,
    ],
    savingsGoals: [
      { name: "Emergency Fund", targetAmount: 13000, currentAmount: 4800, targetDateOffset: 155 },
      { name: "Home Down Payment", targetAmount: 12000, currentAmount: 1800, targetDateOffset: 360 },
    ],
    otherAssets: [{ id: "demo-honda-civic", name: "2018 Honda Civic", category: "vehicle", value: 7800, linkedDebtId: "demo-auto-loan" }],
    creditScore: 735,
    formNotes:
      "John has cleared revolving debt and protected the operating floor. Use this week's true surplus to restart Roth progress while the emergency fund continues building.",
    personalRules:
      "Do not call this perfect. The debt is handled, liquidity is healthy, and the smart next move is a measured Roth contribution plus continued reserve building.",
  }),
};

function getScenarioPreset(scenarioId) {
  return DEMO_SCENARIO_PRESETS[scenarioId] || DEMO_SCENARIO_PRESETS[DEMO_SCENARIO_ORDER[0]];
}

function scenarioTag(scenarioId) {
  return String(scenarioId || "demo").replace(/[^a-z0-9]+/gi, "-").toLowerCase();
}

function buildCards(cards = [], scenarioId, today, canonicalReferenceDate = today) {
  return cards.map((card, index) => ({
    id: `demo-${scenarioTag(scenarioId)}-card-${index + 1}`,
    institution: card.institution,
    issuer: card.issuer,
    name: card.name,
    nickname: card.nickname,
    mask: card.mask,
    balance: Number(card.balance) || 0,
    type: "credit",
    limit: card.limit,
    apr: card.apr,
    minPayment: Number(card.minPayment) || 0,
    paymentDueDay: card.paymentDueDay,
    statementCloseDay: card.statementCloseDay,
    lastPaymentDate: today.toISOString(),
    network: card.network,
    ownedSince: Number.isFinite(card.ownedSinceOffset) ? addDays(canonicalReferenceDate, card.ownedSinceOffset) : card.ownedSince,
    activeRotatingCategories: card.activeRotatingCategories,
    ...(Number.isFinite(card.annualFee) ? { annualFee: card.annualFee, annualFeeDue: addDays(today, card.annualFeeDueOffset || 120) } : {}),
  }));
}

function buildBankAccounts(bankAccounts = [], scenarioId, today) {
  return bankAccounts.map((account, index) => ({
    id: `demo-${scenarioTag(scenarioId)}-${account.accountType}-${index + 1}`,
    bank: account.bank,
    name: account.name,
    accountType: account.accountType,
    mask: account.mask,
    balance: account.balance,
    _plaidBalance: account.balance,
    _plaidAvailable: account.balance,
    type: "depository",
    subtype: account.accountType,
    date: today.toISOString(),
  }));
}

function buildRenewals(renewals = [], scenarioId, today, cards, bankAccounts, canonicalReferenceDate = today) {
  return renewals.map((renewal, index) => {
    const linkedCard = renewal.chargedToType === "card" ? cards[renewal.chargedToIndex || 0] : null;
    const linkedBank = renewal.chargedToType === "bank"
      ? bankAccounts.find((account) => account.accountType === renewal.chargedToAccountType) || bankAccounts[0]
      : null;
    return {
      id: `demo-${scenarioTag(scenarioId)}-ren-${index + 1}`,
      name: renewal.name,
      amount: renewal.amount,
      interval: renewal.interval || 1,
      intervalUnit: renewal.intervalUnit || "months",
      frequency: renewal.frequency || (renewal.intervalUnit === "years" ? "annual" : "monthly"),
      nextDue: resolveRenewalNextDue(canonicalReferenceDate, today, renewal),
      category: renewal.category,
      chargedTo: linkedCard?.name || linkedBank?.name || "Checking",
      chargedToId: linkedCard?.id || linkedBank?.id || "",
      chargedToType: renewal.chargedToType,
      stackParentMerchant: renewal.stackParentMerchant,
      stackParentName: renewal.stackParentName,
      ...(Number.isFinite(renewal.startedAtOffset) ? { startedAt: addDays(canonicalReferenceDate, renewal.startedAtOffset) } : {}),
      ...(renewal.freeTrial ? { freeTrial: true } : {}),
      ...(Number.isFinite(renewal.introPrice) ? { introPrice: renewal.introPrice } : {}),
      ...(Number.isFinite(renewal.introEndsAtOffset) ? { introEndsAt: addDays(canonicalReferenceDate, renewal.introEndsAtOffset) } : {}),
      ...(Array.isArray(renewal.priceHistory) ? {
        priceHistory: renewal.priceHistory.map((point) => ({
          amount: point.amount,
          effectiveAt: Number.isFinite(point.effectiveAtOffset)
            ? addDays(canonicalReferenceDate, point.effectiveAtOffset)
            : point.effectiveAt,
          source: point.source,
        })),
      } : {}),
      isCancelled: Boolean(renewal.isCancelled),
      status: renewal.isCancelled ? "inactive" : "active",
      ...(renewal.isCancelled ? { cancelledAt: addDays(canonicalReferenceDate, renewal.cancelledAtOffset || -30) } : {}),
    };
  });
}

function resolveDemoTransactionAccount(transaction, cards = [], bankAccounts = []) {
  const card = Number.isInteger(transaction.cardIndex) ? cards[transaction.cardIndex] : null;
  if (card) {
    return {
      institution: card.institution,
      accountName: card.name || card.nickname || card.institution,
      linkedCardId: card.id,
    };
  }

  const bankAccount = transaction.bankAccountName
    ? bankAccounts.find((account) => account.name === transaction.bankAccountName)
    : bankAccounts.find((account) => account.accountType === transaction.bankAccountType);
  if (bankAccount) {
    return {
      institution: bankAccount.bank,
      accountName: bankAccount.name,
      linkedBankAccountId: bankAccount.id,
    };
  }

  if (transaction.institution || transaction.bankAccountName) {
    return {
      institution: transaction.institution || "",
      accountName: transaction.bankAccountName || "",
    };
  }

  return {};
}

function buildTransactions(transactions = [], today, scenarioId, cards = [], bankAccounts = []) {
  return transactions.map((transaction) => {
    const account = resolveDemoTransactionAccount(transaction, cards, bankAccounts);
    return {
      id: transaction.id,
      date: addDays(today, -(transaction.daysAgo || 0)),
      amount: transaction.amount,
      description: transaction.description,
      name: transaction.description,
      category: transaction.category,
      isCredit: Boolean(transaction.isCredit),
      merchantBrand: transaction.merchantBrand,
      merchantKey: transaction.merchantKey,
      merchantMcc: transaction.merchantMcc,
      merchantConfidence: transaction.merchantBrand ? "curated_demo" : undefined,
      ...account,
    };
  });
}

function resolveDemoCard(cards = [], nickname) {
  const normalized = String(nickname || "").toLowerCase();
  return cards.find((card) => String(card.nickname || card.name || "").toLowerCase().includes(normalized)) || null;
}

function buildDemoRewardArtifactsForStage(stageIndex, cards = [], referenceDate = new Date(), scenarioId = "demo") {
  const chase = resolveDemoCard(cards, "freedom");
  const savorOne = resolveDemoCard(cards, "savorone");
  const fidelity = resolveDemoCard(cards, "fidelity");
  const discover = resolveDemoCard(cards, "discover");
  const offerDate = (days) => addDays(referenceDate, days);
  const bonusId = (suffix) => `demo-${scenarioTag(scenarioId)}-bonus-${suffix}`;
  const offerId = (suffix) => `demo-${scenarioTag(scenarioId)}-offer-${suffix}`;
  const manualSpendEvidence = (card, amount) => buildSignupBonusManualSpendEvidence({
    cardId: card?.id || "",
    amount,
    transactionDate: offerDate(0),
    merchant: "Verified demo welcome spend",
    recordedAt: offerDate(0),
  });
  const loyaltyPrograms = [
    {
      id: `demo-${scenarioTag(scenarioId)}-loyalty-hyatt`,
      catalogId: "world-of-hyatt",
      name: "World of Hyatt",
      type: "hotel",
      balance: 18000 + stageIndex * 1500,
      rewardCurrency: "HYATT_POINTS",
      eliteTier: stageIndex >= 3 ? "Discoverist" : null,
      expirationMode: "fixed",
      expiresAt: offerDate(stageIndex >= 4 ? 18 : 72),
      status: "active",
      notes: "Demo loyalty balance with a manually tracked expiration date.",
    },
    {
      id: `demo-${scenarioTag(scenarioId)}-loyalty-delta`,
      catalogId: "delta-skymiles",
      name: "Delta SkyMiles",
      type: "airline",
      balance: 32000 + stageIndex * 2000,
      rewardCurrency: "DELTA_SKYMILES",
      eliteTier: null,
      expirationMode: "none",
      expiresAt: null,
      status: "active",
      notes: "Demo airline balance maintained manually without credentials.",
    },
    ...(stageIndex >= 2 ? [{
      id: `demo-${scenarioTag(scenarioId)}-loyalty-marriott`,
      catalogId: "marriott-bonvoy",
      name: "Marriott Bonvoy",
      type: "hotel",
      balance: 44000 + stageIndex * 1000,
      rewardCurrency: "MARRIOTT_BONVOY",
      eliteTier: "Silver Elite",
      expirationMode: "inactivity",
      inactivityMonths: 24,
      lastActivityDate: offerDate(-690),
      status: "active",
      notes: "Demo Pro inactivity reminder based on the last manually entered activity date.",
    }] : []),
  ];
  const cardIncentives = discover ? [{
    id: `demo-${scenarioTag(scenarioId)}-incentive-discover-match`,
    definitionId: "incentive:discover-it-cash-back-cashback-match",
    kind: "earnings_match",
    cardId: discover.id,
    cardName: discover.name,
    issuer: "Discover",
    status: stageIndex >= 4 ? "received" : "tracking",
    createdAt: new Date(`${offerDate(-Math.max(30, stageIndex * 28))}T12:00:00.000Z`).toISOString(),
    updatedAt: new Date(`${offerDate(0)}T12:00:00.000Z`).toISOString(),
    accountOpenedAt: discover.ownedSince,
    matchEndsAt: addDays(discover.ownedSince, 365),
    eligibilityConfirmedAt: new Date(`${offerDate(-Math.max(28, stageIndex * 21))}T12:00:00.000Z`).toISOString(),
    ...(stageIndex >= 4
      ? { confirmedPayout: { valueUsd: 186, postedAt: offerDate(-4), confirmedAt: new Date(`${offerDate(-3)}T12:00:00.000Z`).toISOString(), confirmationSource: "user" } }
      : { projection: { estimatedValueUsd: 42 + stageIndex * 28, calculatedAt: new Date(`${offerDate(0)}T12:00:00.000Z`).toISOString(), label: "estimate" } }),
  }] : [];
  const withCardIncentives = (artifacts) => ({ ...artifacts, cardIncentives });

  if (stageIndex === 1) {
    return withCardIncentives({
      signupBonuses: [{
        id: bonusId("discover-match"),
        cardId: discover?.id || "",
        cardName: discover?.name || "Discover it Cash Back",
        rewardAmount: 150,
        rewardCurrency: "CASH",
        spendRequired: 1000,
        startDate: offerDate(-30),
        endDate: offerDate(150),
        manualSpent: 118,
        manualSpendEvidence: manualSpendEvidence(discover, 118),
        notes: "Demo Phase 1: a newly opened card incentive and welcome goal are both being tracked.",
      }],
      activeOffers: [{
        id: offerId("netflix"),
        cardId: chase?.id || "",
        cardName: chase?.name || "Freedom Unlimited",
        merchantName: "Netflix Standard",
        startsAt: offerDate(-12),
        percentBack: 10,
        maxReward: 5,
        expiresAt: offerDate(21),
        notes: "A small active offer makes the first rewards review useful immediately.",
      }],
      usedCaps: discover?.id ? { [discover.id]: 118 } : {},
      loyaltyPrograms,
    });
  }

  if (stageIndex === 2) {
    return withCardIncentives({
      signupBonuses: [
        {
          id: bonusId("freedom-starter"),
          cardId: chase?.id || "",
          cardName: chase?.name || "Freedom Unlimited",
          rewardAmount: 200,
          rewardCurrency: "CASH",
          spendRequired: 500,
          startDate: offerDate(0),
          endDate: offerDate(80),
          manualSpent: 120,
          manualSpendEvidence: manualSpendEvidence(chase, 120),
          notes: "Demo Phase 2: first tracked welcome offer at roughly one-quarter progress.",
        },
      ],
      activeOffers: [
        {
          id: offerId("costco"),
          cardId: savorOne?.id || "",
          cardName: savorOne?.name || "SavorOne Cash Rewards",
          merchantName: "Costco Wholesale",
          startsAt: offerDate(-10),
          fixedValue: 10,
          minSpend: 200,
          expiresAt: offerDate(32),
          notes: "Activated warehouse offer matched to the Phase 2 Costco transaction.",
        },
        {
          id: offerId("chipotle"),
          cardId: savorOne?.id || "",
          cardName: savorOne?.name || "SavorOne Cash Rewards",
          merchantName: "Chipotle",
          startsAt: offerDate(-10),
          percentBack: 5,
          maxReward: 8,
          expiresAt: offerDate(45),
          notes: "Dining boost matched to the Phase 2 Chipotle transaction.",
        },
      ],
      usedCaps: chase?.id ? { [chase.id]: 120 } : {},
      loyaltyPrograms,
    });
  }

  if (stageIndex === 3) {
    return withCardIncentives({
      signupBonuses: [
        {
          id: bonusId("fidelity-builder"),
          cardId: fidelity?.id || "",
          cardName: fidelity?.name || "Fidelity Rewards Visa Signature",
          rewardAmount: 150,
          rewardCurrency: "CASH",
          spendRequired: 1000,
          startDate: offerDate(0),
          endDate: offerDate(72),
          manualSpent: 750,
          manualSpendEvidence: manualSpendEvidence(fidelity, 750),
          notes: "Demo Phase 3: active welcome offer at roughly three-quarter progress.",
        },
      ],
      activeOffers: [
        {
          id: offerId("sweetgreen"),
          cardId: chase?.id || "",
          cardName: chase?.name || "Freedom Unlimited",
          merchantName: "Sweetgreen",
          startsAt: offerDate(-20),
          percentBack: 6,
          maxReward: 10,
          expiresAt: offerDate(20),
          notes: "Matched to the Phase 3 Sweetgreen transaction.",
        },
        {
          id: offerId("shell"),
          cardId: chase?.id || "",
          cardName: chase?.name || "Freedom Unlimited",
          merchantName: "Shell",
          startsAt: offerDate(-20),
          percentBack: 5,
          maxReward: 12,
          expiresAt: offerDate(34),
          notes: "Matched to the Phase 3 Shell transaction.",
        },
        {
          id: offerId("target"),
          cardId: chase?.id || "",
          cardName: chase?.name || "Freedom Unlimited",
          merchantName: "Target",
          startsAt: offerDate(-20),
          fixedValue: 5,
          minSpend: 25,
          expiresAt: offerDate(52),
          notes: "Matched to the Phase 3 Target transaction.",
        },
      ],
      usedCaps: chase?.id ? { [chase.id]: 975 } : {},
      loyaltyPrograms,
    });
  }

  return withCardIncentives({
    signupBonuses: [
      {
        id: bonusId("freedom-near-complete"),
        cardId: chase?.id || "",
        cardName: chase?.name || "Freedom Unlimited",
        rewardAmount: 200,
        rewardCurrency: "CASH",
        spendRequired: 500,
        startDate: offerDate(0),
        endDate: offerDate(9),
        manualSpent: 475,
        manualSpendEvidence: manualSpendEvidence(chase, 475),
        notes: "Demo Phase 4: welcome offer close to completion.",
      },
    ],
    activeOffers: [
      {
        id: offerId("apple-store"),
        cardId: chase?.id || "",
        cardName: chase?.name || "Freedom Unlimited",
        merchantName: "Apple Store",
        startsAt: offerDate(-20),
        fixedValue: 25,
        minSpend: 250,
        expiresAt: offerDate(7),
        notes: "Expiring soon and matched to the Phase 4 Apple Store MacBook transaction.",
      },
      {
        id: offerId("amc"),
        cardId: savorOne?.id || "",
        cardName: savorOne?.name || "SavorOne Cash Rewards",
        merchantName: "AMC Theatres",
        startsAt: offerDate(-20),
        fixedValue: 8,
        minSpend: 20,
        expiresAt: offerDate(14),
        notes: "Matched to the Phase 4 AMC transaction.",
      },
      {
        id: offerId("sweetgreen"),
        cardId: chase?.id || "",
        cardName: chase?.name || "Freedom Unlimited",
        merchantName: "Sweetgreen",
        startsAt: offerDate(-20),
        percentBack: 6,
        maxReward: 10,
        expiresAt: offerDate(30),
        notes: "Matched to the Phase 4 Sweetgreen transaction.",
      },
      {
        id: offerId("shell"),
        cardId: chase?.id || "",
        cardName: chase?.name || "Freedom Unlimited",
        merchantName: "Shell",
        startsAt: offerDate(-20),
        percentBack: 5,
        maxReward: 12,
        expiresAt: offerDate(45),
        notes: "Matched to the Phase 4 Shell transaction.",
      },
    ],
    usedCaps: chase?.id ? { [chase.id]: 1475 } : {},
    loyaltyPrograms,
  });
}

function buildGoals(goals = [], canonicalReferenceDate, bankAccounts = []) {
  return goals.map((goal, index) => ({
    id: `demo-goal-${index + 1}`,
    name: goal.name,
    targetAmount: goal.targetAmount,
    currentAmount: goal.currentAmount,
    targetDate: addDays(canonicalReferenceDate, goal.targetDateOffset || 120),
    linkedAccountId: bankAccounts.find((account) => account.name === goal.name)?.id || "",
  }));
}

function resolveScenarioDate(referenceDate, preset) {
  const date = new Date(referenceDate);
  date.setDate(date.getDate() + ((Number(preset?.currentOffsetWeeks) || 0) * 7));
  return date;
}

function buildDemoSavingsSignals(canonicalReferenceDate, preset, renewals = []) {
  const tag = scenarioTag(preset.id);
  const isFirstPhase = preset.stageIndex === 1;
  const appleBundleServices = preset.stageIndex === 4
    ? renewals.filter((renewal) => ["Apple Music", "Apple TV+", "Apple Arcade"].includes(renewal.name))
    : [];
  const currentAppleMonthly = Math.round(
    appleBundleServices.reduce((sum, renewal) => sum + (Number(renewal.amount) || 0), 0) * 100
  ) / 100;
  const appleOneMonthly = 19.95;
  const appleMonthlySavings = Math.round(Math.max(0, currentAppleMonthly - appleOneMonthly) * 100) / 100;
  return {
    signals: {
      priceHikes: isFirstPhase ? [{
        id: `demo-${tag}-price-netflix`,
        providerName: "Netflix Standard",
        canonicalMerchantKey: "netflix",
        currentAmount: 17.99,
        previousMedianAmount: 15.49,
        pctIncrease: 0.1614,
        confidence: "high",
        detectedAt: addDays(canonicalReferenceDate, -155),
        evidence: { source: "renewal_price_history" },
      }] : [],
      // Billing history cannot establish whether John attended a gym or used
      // a service. Demo mode intentionally has no provider-activity feed.
      zombieCandidates: [],
      trialConversions: isFirstPhase ? [{
        id: `demo-${tag}-trial-canva`,
        providerName: "Canva Pro",
        canonicalMerchantKey: "canva",
        trialAmount: 0,
        paidAmount: 14.99,
        daysSinceConversion: 5,
        conversionDate: addDays(canonicalReferenceDate, -152),
        confidence: "high",
        evidence: { source: "renewal_intro_history" },
      }] : [],
      bundleOpportunities: appleBundleServices.length === 3 && appleMonthlySavings > 0 ? [{
        id: `demo-${tag}-bundle-apple-one`,
        providerName: "Apple",
        canonicalMerchantKey: "apple",
        bundleName: "Apple One Individual",
        serviceCount: appleBundleServices.length,
        services: appleBundleServices.map((renewal) => renewal.name),
        currentMonthlyAmount: currentAppleMonthly,
        bundleMonthlyAmount: appleOneMonthly,
        savingsMonthlyAmount: appleMonthlySavings,
        confidence: "high",
        detectedAt: toIsoDate(canonicalReferenceDate),
        priceVerifiedAt: "2026-07-14",
        sourceUrl: "https://www.apple.com/apple-one/",
      }] : [],
    },
  };
}

function buildDemoAchievements(stageIndex, canonicalReferenceDate) {
  const unlocksByPhase = [
    ["first_audit", "profile_complete", "savings_1k", "investor", "net_worth_positive"],
    ["streak_4", "score_80"],
    ["streak_8", "debt_halved", "challenge_complete"],
    ["score_90", "debt_destroyer", "budget_boss", "challenge_streak_4"],
  ];
  const unlocked = [];
  for (let phaseIndex = 0; phaseIndex < Math.min(stageIndex, unlocksByPhase.length); phaseIndex += 1) {
    const scenarioId = DEMO_SCENARIO_ORDER[phaseIndex];
    const phaseDate = resolveScenarioDate(canonicalReferenceDate, getScenarioPreset(scenarioId));
    unlocksByPhase[phaseIndex].forEach((id, badgeIndex) => {
      unlocked.push([id, new Date(`${addDays(phaseDate, -badgeIndex)}T12:00:00.000Z`).getTime()]);
    });
  }
  return Object.fromEntries(unlocked);
}

function buildDemoWeeklyChallenge(stageIndex, today) {
  const week = `demo-${toIsoDate(today)}`;
  const completedBefore = Math.max(0, stageIndex - 1) * 2;
  return {
    challenge: {
      id: stageIndex <= 2 ? "debt_boost" : stageIndex === 3 ? "no_sub" : "save_extra",
      emoji: stageIndex <= 2 ? "💳" : stageIndex === 3 ? "📵" : "💰",
      title: stageIndex <= 2 ? "Debt Killer Boost" : stageIndex === 3 ? "Subscription Audit" : "Save $50 Extra",
      desc: stageIndex <= 2
        ? "Make an extra $25 payment toward your highest-APR card"
        : stageIndex === 3
          ? "Cancel or pause one subscription you haven't used in 30 days"
          : "Transfer an extra $50 to your savings vault this week",
      difficulty: stageIndex === 3 ? "easy" : "medium",
      points: stageIndex === 3 ? 30 : 50,
      week,
      completed: stageIndex >= 4,
    },
    stats: {
      totalCompleted: completedBefore,
      streak: Math.min(4, completedBefore),
      totalPoints: completedBefore * 50,
      lastWeek: week,
    },
  };
}

export function buildDemoTransactions(referenceDate = new Date(), scenarioId = getDefaultDemoScenarioId()) {
  const preset = getScenarioPreset(scenarioId);
  const today = resolveScenarioDate(referenceDate, preset);
  const cards = buildCards(preset.cards, preset.id, today, new Date(referenceDate));
  const bankAccounts = buildBankAccounts(preset.bankAccounts, preset.id, today);
  return buildTransactions(preset.transactionTemplates, today, preset.id, cards, bankAccounts);
}

export function buildDemoRewardArtifacts(referenceDate = new Date(), scenarioId = getDefaultDemoScenarioId()) {
  const preset = getScenarioPreset(scenarioId);
  const today = resolveScenarioDate(referenceDate, preset);
  const cards = buildCards(preset.cards, preset.id, today, new Date(referenceDate));
  return buildDemoRewardArtifactsForStage(preset.stageIndex, cards, today, preset.id);
}

export function buildDemoRecurringDetectionTransactions(referenceDate = new Date(), scenarioId = getDefaultDemoScenarioId()) {
  const preset = getScenarioPreset(scenarioId);
  const today = resolveScenarioDate(referenceDate, preset);
  return [0, 1, 2, 3].map((monthIndex) => ({
    id: `demo-${scenarioTag(preset.id)}-detected-microsoft-365-${monthIndex + 1}`,
    date: addDays(today, -(20 + monthIndex * 30)),
    amount: 9.99,
    description: "Microsoft 365 Personal",
    name: "Microsoft 365 Personal",
    category: "software",
    merchantBrand: "microsoft",
    merchantKey: "microsoft365",
    merchantConfidence: "curated_demo",
  }));
}

export function buildDemoScenario(referenceDate = new Date(), scenarioId = getDefaultDemoScenarioId()) {
  const preset = getScenarioPreset(scenarioId);
  const canonicalReferenceDate = new Date(referenceDate);
  const today = resolveScenarioDate(referenceDate, preset);
  const todayStr = toIsoDate(today);
  const cards = buildCards(preset.cards, preset.id, today, new Date(referenceDate));
  const bankAccounts = buildBankAccounts(preset.bankAccounts, preset.id, today);
  const renewals = buildRenewals(preset.renewals, preset.id, today, cards, bankAccounts, canonicalReferenceDate);
  const parsedTransactions = buildTransactions(preset.transactionTemplates, today, preset.id, cards, bankAccounts);
  const rewardArtifacts = buildDemoRewardArtifactsForStage(preset.stageIndex, cards, today, preset.id);
  const budgetActuals = { ...preset.budgetActuals };
  const pendingCharges = (preset.pendingCharges || []).map((charge) => ({ ...charge }));
  const otherAssets = (preset.otherAssets || []).map((asset) => ({ ...asset }));
  const savingsGoals = buildGoals(preset.savingsGoals, canonicalReferenceDate, bankAccounts);
  const holdings = {
    k401: (preset.holdings?.k401 || []).map((holding, index) => buildHolding("k401", index, preset.id, holding)),
    roth: (preset.holdings?.roth || []).map((holding, index) => buildHolding("roth", index, preset.id, holding)),
    brokerage: (preset.holdings?.brokerage || []).map((holding, index) => buildHolding("brokerage", index, preset.id, holding)),
    crypto: (preset.holdings?.crypto || []).map((holding, index) => buildHolding("crypto", index, preset.id, holding)),
    hsa: (preset.holdings?.hsa || []).map((holding, index) => buildHolding("hsa", index, preset.id, holding)),
  };
  const holdingValues = buildHoldingValues(holdings);
  const investmentTotal = holdingValues.k401 + holdingValues.roth + holdingValues.brokerage + holdingValues.crypto + holdingValues.hsa;
  const totalSavings = bankAccounts
    .filter((account) => account.accountType === "savings")
    .reduce((sum, account) => sum + (Number(account.balance) || 0), 0);
  const checkingBalance = bankAccounts
    .filter((account) => account.accountType !== "savings")
    .reduce((sum, account) => sum + (Number(account.balance) || 0), 0);
  const otherAssetsTotal = otherAssets.reduce((sum, asset) => sum + (Number(asset?.value) || 0), 0);
  const nonCardDebtTotal = (preset.financialConfig?.nonCardDebts || []).reduce((sum, debt) => sum + (Number(debt?.balance) || 0), 0);
  const pendingTotal = pendingCharges.reduce((sum, charge) => sum + (Number(charge?.amount) || 0), 0);
  const debtTotal = cards.reduce((sum, card) => sum + (Number(card?.balance) || 0), 0) + nonCardDebtTotal;
  const netWorth = checkingBalance + totalSavings + investmentTotal + otherAssetsTotal - debtTotal;

  const financialConfig = {
    preferredName: preset.preferredName,
    trackChecking: true,
    trackSavings: true,
    trackBrokerage: true,
    trackRoth: true,
    trackRothContributions: true,
    track401k: true,
    trackCrypto: true,
    trackHSA: true,
    enableHoldings: true,
    holdings,
    lastCheckingBalance: checkingBalance,
    investmentBrokerage: holdingValues.brokerage,
    investmentRoth: holdingValues.roth,
    k401Balance: holdingValues.k401,
    cryptoValue: holdingValues.crypto,
    hsaBalance: holdingValues.hsa,
    otherAssets,
    savingsGoals,
    ...preset.financialConfig,
    onboardingProfile: {
      ...preset.financialConfig.onboardingProfile,
      capturedAt: new Date(`${addDays(canonicalReferenceDate, -180)}T12:00:00.000Z`).toISOString(),
    },
  };

  const form = {
    date: todayStr,
    time: "08:30",
    checking: String(checkingBalance),
    savings: "",
    ally: String(totalSavings),
    debts: cards
      .filter((card) => Number(card.balance) > 0)
      .map((card) => ({
        cardId: card.id,
        name: card.nickname || card.name,
        balance: String(card.balance),
        apr: String(card.apr || 0),
        minPayment: String(card.minPayment || 0),
        limit: String(card.limit || 0),
      })),
    pendingCharges,
    notes: preset.formNotes,
    autoPaycheckAdd: false,
    paycheckAddOverride: "",
    habitCount: 0,
    roth: String(holdingValues.roth),
    brokerage: String(holdingValues.brokerage),
    k401Balance: String(holdingValues.k401),
    cryptoValue: String(holdingValues.crypto),
    hsaBalance: String(holdingValues.hsa),
    investments: [
      { id: `demo-${scenarioTag(preset.id)}-invest-roth`, bucket: "roth", amount: holdingValues.roth },
      { id: `demo-${scenarioTag(preset.id)}-invest-brokerage`, bucket: "brokerage", amount: holdingValues.brokerage },
      { id: `demo-${scenarioTag(preset.id)}-invest-k401`, bucket: "k401", amount: holdingValues.k401 },
      { id: `demo-${scenarioTag(preset.id)}-invest-crypto`, bucket: "crypto", amount: holdingValues.crypto },
      { id: `demo-${scenarioTag(preset.id)}-invest-hsa`, bucket: "hsa", amount: holdingValues.hsa },
    ],
    includedInvestmentKeys: ["roth", "brokerage", "k401", "crypto", "hsa"],
    budgetActuals,
  };

  return {
    scenarioId: preset.id,
    scenarioMeta: getDemoScenarioMeta(preset.id),
    today,
    todayStr,
    cards,
    bankAccounts,
    renewals,
    parsedTransactions,
    rewardArtifacts,
    budgetActuals,
    holdingValues,
    investmentTotal,
    otherAssetsTotal,
    debtTotal,
    pendingTotal,
    netWorth,
    financialConfig,
    form,
    nextRothContribution: preset.nextRothContribution,
    personalRules: preset.personalRules,
    auditSavingsSection: buildDemoSavingsSignals(canonicalReferenceDate, preset, renewals),
    achievements: buildDemoAchievements(preset.stageIndex, canonicalReferenceDate),
    weeklyChallenge: buildDemoWeeklyChallenge(preset.stageIndex, today),
  };
}
