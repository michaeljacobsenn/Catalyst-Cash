import { DEMO_SCENARIO_ORDER, getDefaultDemoScenarioId, getDemoScenarioMeta } from "./demoScenarioMeta.js";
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
  otherAssets: [{ id: "demo_honda_civic", name: "2018 Honda Civic", type: "vehicle", value: 8500, liquid: false }],
  excludedOtherAssetIds: ["other-asset:demo_honda_civic"],
  cards: [
    {
      institution: "Chase",
      name: "Freedom Unlimited",
      nickname: "Freedom Unlimited",
      mask: "4211",
      limit: 10000,
      apr: 26.99,
      paymentDueDay: 28,
      statementCloseDay: 24,
      network: "visa",
    },
    {
      institution: "Capital One",
      name: "SavorOne Cash Rewards",
      nickname: "SavorOne",
      mask: "1184",
      limit: 7000,
      apr: 28.99,
      paymentDueDay: 27,
      statementCloseDay: 20,
      network: "mastercard",
    },
    {
      institution: "Fidelity",
      name: "Fidelity Rewards Visa Signature",
      nickname: "Fidelity Visa",
      mask: "5512",
      limit: 8000,
      apr: 19.99,
      minPayment: 0,
      paymentDueDay: 12,
      statementCloseDay: 15,
      network: "visa",
    },
  ],
  renewals: [
    { name: "Xfinity Internet", amount: 72, category: "utilities", dueOffset: 26, chargedToType: "bank", chargedToAccountType: "checking" },
    { name: "Verizon Mobile", amount: 84, category: "utilities", dueOffset: 31, chargedToType: "bank", chargedToAccountType: "checking" },
    { name: "Netflix Standard", amount: 17.99, category: "subs", dueOffset: 35, chargedToType: "card", chargedToIndex: 0 },
    { name: "Planet Fitness", amount: 24.99, category: "health", dueOffset: 40, chargedToType: "card", chargedToIndex: 1 },
    { name: "GEICO Auto Insurance", amount: 138, category: "insurance", dueOffset: 47, chargedToType: "bank", chargedToAccountType: "checking" },
  ],
  budgetCategories: [
    { name: "Groceries", monthlyTarget: 560, icon: "groceries" },
    { name: "Dining", monthlyTarget: 220, icon: "dining" },
    { name: "Transport", monthlyTarget: 210, icon: "transport" },
    { name: "Shopping", monthlyTarget: 160, icon: "shopping" },
    { name: "Entertainment", monthlyTarget: 120, icon: "entertainment" },
  ],
};

const DEMO_EXTRA_RENEWALS = {
  disneyPlus: { name: "Disney+", amount: 13.99, category: "subs", dueOffset: 38, chargedToType: "card", chargedToIndex: 1 },
  appleMusic: { name: "Apple Music", amount: 10.99, category: "subs", dueOffset: 43, chargedToType: "card", chargedToIndex: 0 },
};

function buildDemoTransactionTemplates(budgetActuals = {}, stageIndex = 1) {
  const common = [
    { id: "demo-ledger-payroll", daysAgo: 2, amount: 2600, description: "Product Manager Payroll", category: "income", isCredit: true, bankAccountType: "checking" },
    { id: "demo-ledger-netflix", daysAgo: 3, amount: 17.99, description: "Netflix Standard", category: "streaming", cardIndex: stageIndex >= 3 ? 1 : 0, merchantBrand: "netflix", merchantKey: "netflix" },
    { id: "demo-ledger-trader-joes", daysAgo: 5, amount: budgetActuals.Groceries || 0, description: "Trader Joe's", category: "Groceries", cardIndex: stageIndex === 1 ? 0 : 1, merchantBrand: "traderjoes", merchantKey: "traderjoes" },
    { id: "demo-ledger-verizon", daysAgo: 6, amount: 84, description: "Verizon Mobile", category: "utilities", bankAccountType: "checking", merchantBrand: "verizon", merchantKey: "verizon" },
    { id: "demo-ledger-dining", daysAgo: 7, amount: budgetActuals.Dining || 0, description: stageIndex <= 2 ? "Chipotle" : "Sweetgreen", category: "Dining", cardIndex: stageIndex >= 3 ? 0 : 1, merchantBrand: stageIndex <= 2 ? "chipotle" : "sweetgreen", merchantKey: stageIndex <= 2 ? "chipotle" : "sweetgreen" },
    { id: "demo-ledger-shell", daysAgo: 8, amount: budgetActuals.Transport || 0, description: "Shell", category: "Transport", cardIndex: 0, merchantBrand: "shell", merchantKey: "shell", merchantMcc: 5541 },
    { id: "demo-ledger-transfer-savings", daysAgo: 10, amount: stageIndex === 1 ? 125 : stageIndex === 2 ? 175 : stageIndex === 3 ? 250 : 325, description: "Transfer to Emergency Fund", category: "transfer", bankAccountName: "Emergency Fund" },
    { id: "demo-ledger-gym", daysAgo: 12, amount: 24.99, description: "Planet Fitness", category: "health and wellness", cardIndex: 1, merchantBrand: "planetfitness", merchantKey: "planetfitness" },
    { id: "demo-ledger-xfinity", daysAgo: 14, amount: 72, description: "Xfinity Internet", category: "utilities", bankAccountType: "checking", merchantBrand: "xfinity", merchantKey: "xfinity" },
    { id: "demo-ledger-target", daysAgo: 16, amount: budgetActuals.Shopping || 0, description: "Target", category: "Shopping", cardIndex: 0, merchantBrand: "target", merchantKey: "target" },
    { id: "demo-ledger-auto-insurance", daysAgo: 18, amount: 138, description: "GEICO Auto Insurance", category: "insurance", bankAccountType: "checking", merchantBrand: "geico", merchantKey: "geico" },
    { id: "demo-ledger-entertainment", daysAgo: 19, amount: budgetActuals.Entertainment || 0, description: stageIndex <= 2 ? "Netflix Movie Night" : "AMC Theatres", category: "Entertainment", cardIndex: stageIndex >= 3 ? 1 : 0, merchantBrand: stageIndex <= 2 ? "netflix" : "amc", merchantKey: stageIndex <= 2 ? "netflix" : "amc" },
    { id: "demo-ledger-home-goal", daysAgo: 23, amount: Math.max(50, Math.round((stageIndex === 1 ? 125 : stageIndex === 2 ? 175 : stageIndex === 3 ? 250 : 325) * 0.45)), description: "Transfer to Home Down Payment", category: "transfer", bankAccountName: "Home Down Payment" },
  ];

  const stageSpecific = {
    1: [
      { id: "demo-ledger-grocery-miss", daysAgo: 11, amount: 89, description: "Whole Foods Market", category: "groceries", cardIndex: 0, merchantBrand: "wholefoods", merchantKey: "wholefoods" },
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

function buildStageCards({ freedomBalance = 0, savorBalance = 0, fidelityBalance = 0 }) {
  const balances = [freedomBalance, savorBalance, fidelityBalance];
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
      crypto: [],
      hsa: [],
    },
    cards: buildStageCards({ freedomBalance, savorBalance, fidelityBalance }),
    bankAccounts: buildStageBankAccounts({ checking, emergency, goal }),
    renewals: [...DEMO_PERSONA.renewals, ...extraRenewals],
    budgetActuals,
    transactionTemplates: buildDemoTransactionTemplates(budgetActuals, stageIndex),
    pendingCharges: [
      { amount: "46.20", description: "Electric utility authorization", confirmed: true },
      { amount: "28.40", description: "Grocery card hold", confirmed: false },
    ],
    otherAssets: DEMO_PERSONA.otherAssets,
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
      excludedOtherAssetIds: DEMO_PERSONA.excludedOtherAssetIds,
      rothContributedYTD,
      rothAnnualLimit: 7000,
      k401ContributedYTD,
      k401AnnualLimit: 23000,
      taxBracketPercent: 22,
      onboardingProfile: {
        version: 1,
        intents: [primaryIntent, secondaryIntent],
        moneyFeeling: stageIndex <= 1 ? "stressed" : stageIndex <= 3 ? "treading_water" : "stable",
        capturedAt: "2026-07-05T00:00:00.000Z",
        completedModules: stageIndex <= 2 ? ["debts", "safety"] : ["debts", "cards", "safety", "wealth"],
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
    description: "Starting point: high card debt, thin liquidity, no active investing, and one clear payoff priority.",
    stageIndex: 1,
    currentOffsetWeeks: -21,
    checking: 2100,
    emergency: 1750,
    goal: 450,
    freedomBalance: 0,
    savorBalance: 5100,
    holdings: {
      k401: [],
      roth: [],
      brokerage: [],
    },
    budgetActuals: {
      Groceries: 154.2,
      Dining: 61.35,
      Transport: 44.7,
      Shopping: 58.25,
      Entertainment: 32.5,
    },
    rothContributedYTD: 0,
    k401ContributedYTD: 0,
    nextRothContribution: 0,
    savingsGoals: [
      { name: "Emergency Fund", targetAmount: 13000, currentAmount: 1750, targetDateOffset: 210 },
      { name: "Home Down Payment", targetAmount: 12000, currentAmount: 450, targetDateOffset: 420 },
    ],
    nonCardDebts: [
      {
        id: "demo-everyday-utility-collection",
        name: "Old Utility Collection",
        type: "collections",
        balance: 760,
        apr: 0,
        minPayment: 0,
        originalCreditor: "Metro Utilities",
        collectionAgency: "Northstar Recovery",
        collectionStatus: "active",
      },
    ],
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
    emergency: 2350,
    goal: 650,
    freedomBalance: 0,
    savorBalance: 3600,
    holdings: {
      k401: [],
      roth: [{ symbol: "VTI", shares: "1", lastKnownPrice: 250 }],
      brokerage: [],
    },
    budgetActuals: {
      Groceries: 142.4,
      Dining: 48.1,
      Transport: 41.9,
      Shopping: 36.25,
      Entertainment: 24.6,
    },
    rothContributedYTD: 250,
    k401ContributedYTD: 0,
    nextRothContribution: 0,
    savingsGoals: [
      { name: "Emergency Fund", targetAmount: 13000, currentAmount: 2350, targetDateOffset: 190 },
      { name: "Home Down Payment", targetAmount: 12000, currentAmount: 650, targetDateOffset: 400 },
    ],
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
    checking: 3200,
    emergency: 3300,
    goal: 1000,
    freedomBalance: 0,
    savorBalance: 1800,
    holdings: {
      k401: [],
      roth: [{ symbol: "VTI", shares: "1", lastKnownPrice: 250 }],
      brokerage: [],
    },
    budgetActuals: {
      Groceries: 136.85,
      Dining: 41.2,
      Transport: 38.1,
      Shopping: 29.75,
      Entertainment: 21.4,
    },
    rothContributedYTD: 250,
    k401ContributedYTD: 0,
    nextRothContribution: 250,
    extraRenewals: [DEMO_EXTRA_RENEWALS.disneyPlus],
    savingsGoals: [
      { name: "Emergency Fund", targetAmount: 13000, currentAmount: 3300, targetDateOffset: 170 },
      { name: "Home Down Payment", targetAmount: 12000, currentAmount: 1000, targetDateOffset: 380 },
    ],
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
    checking: 3650,
    emergency: 4300,
    goal: 1500,
    freedomBalance: 0,
    savorBalance: 0,
    holdings: {
      k401: [{ symbol: "FXAIX", shares: "12", lastKnownPrice: 210 }],
      roth: [{ symbol: "VTI", shares: "5", lastKnownPrice: 275 }],
      brokerage: [{ symbol: "SCHD", shares: "4", lastKnownPrice: 78 }],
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
    extraRenewals: [DEMO_EXTRA_RENEWALS.disneyPlus, DEMO_EXTRA_RENEWALS.appleMusic],
    savingsGoals: [
      { name: "Emergency Fund", targetAmount: 13000, currentAmount: 4300, targetDateOffset: 155 },
      { name: "Home Down Payment", targetAmount: 12000, currentAmount: 1500, targetDateOffset: 360 },
    ],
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

function buildCards(cards = [], scenarioId, today) {
  return cards.map((card, index) => ({
    id: `demo-${scenarioTag(scenarioId)}-card-${index + 1}`,
    institution: card.institution,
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

function buildRenewals(renewals = [], scenarioId, today, cards, bankAccounts) {
  return renewals.map((renewal, index) => {
    const linkedCard = renewal.chargedToType === "card" ? cards[renewal.chargedToIndex || 0] : null;
    const linkedBank = renewal.chargedToType === "bank"
      ? bankAccounts.find((account) => account.accountType === renewal.chargedToAccountType) || bankAccounts[0]
      : null;
    return {
      id: `demo-${scenarioTag(scenarioId)}-ren-${index + 1}`,
      name: renewal.name,
      amount: renewal.amount,
      interval: 1,
      intervalUnit: "months",
      nextDue: addDays(today, renewal.dueOffset || 30),
      category: renewal.category,
      chargedTo: linkedCard?.name || linkedBank?.name || "Checking",
      chargedToId: linkedCard?.id || linkedBank?.id || "",
      chargedToType: renewal.chargedToType,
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
  const offerDate = (days) => addDays(referenceDate, days);
  const bonusId = (suffix) => `demo-${scenarioTag(scenarioId)}-bonus-${suffix}`;
  const offerId = (suffix) => `demo-${scenarioTag(scenarioId)}-offer-${suffix}`;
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

  if (stageIndex === 1) {
    return { signupBonuses: [], activeOffers: [], usedCaps: {}, loyaltyPrograms };
  }

  if (stageIndex === 2) {
    return {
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
    };
  }

  if (stageIndex === 3) {
    return {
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
    };
  }

  return {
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
  };
}

function buildGoals(goals = [], today) {
  return goals.map((goal) => ({
    name: goal.name,
    targetAmount: goal.targetAmount,
    currentAmount: goal.currentAmount,
    targetDate: addDays(today, goal.targetDateOffset || 120),
  }));
}

export function buildDemoTransactions(referenceDate = new Date(), scenarioId = getDefaultDemoScenarioId()) {
  const preset = getScenarioPreset(scenarioId);
  const today = new Date(referenceDate);
  const cards = buildCards(preset.cards, preset.id, today);
  const bankAccounts = buildBankAccounts(preset.bankAccounts, preset.id, today);
  return buildTransactions(preset.transactionTemplates, today, preset.id, cards, bankAccounts);
}

export function buildDemoRewardArtifacts(referenceDate = new Date(), scenarioId = getDefaultDemoScenarioId()) {
  const preset = getScenarioPreset(scenarioId);
  const today = new Date(referenceDate);
  const cards = buildCards(preset.cards, preset.id, today);
  return buildDemoRewardArtifactsForStage(preset.stageIndex, cards, today, preset.id);
}

export function buildDemoScenario(referenceDate = new Date(), scenarioId = getDefaultDemoScenarioId()) {
  const preset = getScenarioPreset(scenarioId);
  const today = new Date(referenceDate);
  today.setDate(today.getDate() + ((Number(preset.currentOffsetWeeks) || 0) * 7));
  const todayStr = toIsoDate(today);
  const cards = buildCards(preset.cards, preset.id, today);
  const bankAccounts = buildBankAccounts(preset.bankAccounts, preset.id, today);
  const renewals = buildRenewals(preset.renewals, preset.id, today, cards, bankAccounts);
  const parsedTransactions = buildTransactions(preset.transactionTemplates, new Date(referenceDate), preset.id, cards, bankAccounts);
  const rewardArtifacts = buildDemoRewardArtifactsForStage(preset.stageIndex, cards, new Date(referenceDate), preset.id);
  const budgetActuals = { ...preset.budgetActuals };
  const pendingCharges = (preset.pendingCharges || []).map((charge) => ({ ...charge }));
  const otherAssets = (preset.otherAssets || []).map((asset) => ({ ...asset }));
  const savingsGoals = buildGoals(preset.savingsGoals, today);
  const holdings = {
    k401: (preset.holdings?.k401 || []).map((holding, index) => buildHolding("k401", index, preset.id, holding)),
    roth: (preset.holdings?.roth || []).map((holding, index) => buildHolding("roth", index, preset.id, holding)),
    brokerage: (preset.holdings?.brokerage || []).map((holding, index) => buildHolding("brokerage", index, preset.id, holding)),
    crypto: [],
    hsa: [],
  };
  const holdingValues = buildHoldingValues(holdings);
  const investmentTotal = holdingValues.k401 + holdingValues.roth + holdingValues.brokerage;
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
    trackCrypto: false,
    trackHSA: false,
    enableHoldings: true,
    holdings,
    lastCheckingBalance: checkingBalance,
    investmentBrokerage: holdingValues.brokerage,
    investmentRoth: holdingValues.roth,
    k401Balance: holdingValues.k401,
    otherAssets,
    savingsGoals,
    ...preset.financialConfig,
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
    investments: [
      { id: `demo-${scenarioTag(preset.id)}-invest-roth`, bucket: "roth", amount: holdingValues.roth },
      { id: `demo-${scenarioTag(preset.id)}-invest-brokerage`, bucket: "brokerage", amount: holdingValues.brokerage },
      { id: `demo-${scenarioTag(preset.id)}-invest-k401`, bucket: "k401", amount: holdingValues.k401 },
    ],
    includedInvestmentKeys: ["roth", "brokerage", "k401"],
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
  };
}
