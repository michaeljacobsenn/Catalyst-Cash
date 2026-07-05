import { describe, it, expect } from "vitest";
import { buildSnapshotMessage } from "./buildSnapshotMessage.js";
import { buildScrubber } from "./scrubber.js";

const baseParams = () => ({
  form: {
    date: "2026-03-05",
    time: "10:00",
    checking: "2500",
    savings: "1000",
    debts: [{ cardId: null, name: "Chase Sapphire", balance: "450" }],
    pendingCharges: [{ amount: "75.00", description: "Groceries", confirmed: true }],
    notes: "Paid rent already",
    autoPaycheckAdd: false,
    paycheckAddOverride: "",
    habitCount: 3,
    roth: "15000",
    brokerage: "",
    k401Balance: "",
  },
  activeConfig: {
    payFrequency: "bi-weekly",
    trackChecking: true,
    trackSavings: true,
    trackHabits: true,
    habitName: "Gym",
  },
  cards: [{ id: "c1", name: "Sapphire Preferred", institution: "Chase", limit: 10000 }],
  renewals: [
    { name: "Netflix", amount: 15.99, category: "subs", interval: 1, intervalUnit: "month", nextDue: "2026-03-15" },
  ],
  cardAnnualFees: [],
  parsedTransactions: [],
  budgetActuals: {},
  holdingValues: { roth: 0, k401: 0, brokerage: 0, crypto: 0, hsa: 0 },
  financialConfig: {},
  aiProvider: "gemini",
});

describe("buildSnapshotMessage", () => {
  it("returns a non-empty string", () => {
    const msg = buildSnapshotMessage(baseParams());
    expect(typeof msg).toBe("string");
    expect(msg.length).toBeGreaterThan(100);
  });

  it("produces Gemini-specific header", () => {
    const msg = buildSnapshotMessage(baseParams());
    expect(msg).toContain("INPUT SNAPSHOT (GEMINI)");
  });

  it("produces OpenAI-specific header", () => {
    const params = baseParams();
    params.aiProvider = "openai";
    const msg = buildSnapshotMessage(params);
    expect(msg).toContain("WEEKLY SNAPSHOT (CHATGPT)");
    expect(msg).toContain("### Balances");
  });

  it("produces Claude-specific header", () => {
    const params = baseParams();
    params.aiProvider = "claude";
    const msg = buildSnapshotMessage(params);
    expect(msg).toContain("WEEKLY SNAPSHOT (CLAUDE)");
  });

  it("includes checking and savings balances", () => {
    const msg = buildSnapshotMessage(baseParams());
    expect(msg).toContain("Checking:");
    expect(msg).toContain("Savings: $1000");
  });

  it("includes filing status and dependents for tax and family-planning context", () => {
    const params = baseParams();
    params.activeConfig.filingStatus = "married_filing_jointly";
    params.activeConfig.dependents = 2;

    const msg = buildSnapshotMessage(params);

    expect(msg).toContain("Filing Status: married_filing_jointly");
    expect(msg).toContain("Dependents: 2");
  });

  it("includes stated onboarding goals and money feeling for audit context", () => {
    const params = baseParams();
    params.activeConfig.onboardingProfile = {
      version: 1,
      intents: ["escape_debt", "build_savings"],
      moneyFeeling: "stressed",
      capturedAt: "2026-07-05T00:00:00.000Z",
      completedModules: [],
    };

    const msg = buildSnapshotMessage(params);

    expect(msg).toContain("Stated Goals (ranked): 1. Get out of debt; 2. Build savings");
    expect(msg).toContain("Goal Context: User's stated top goal includes getting out of debt.");
    expect(msg).toContain("Goal Context: User wants to build savings or an emergency fund.");
    expect(msg).toContain("Money Feeling: Stressed");
  });

  it("includes debts section", () => {
    const msg = buildSnapshotMessage(baseParams());
    expect(msg).toContain("Snapshot Debt Overrides:");
    expect(msg).toContain("$450");
  });

  it("includes selected crypto and HSA investment sources in the weekly audit snapshot", () => {
    const params = baseParams();
    params.form.investments = [
      {
        id: "manual-holding:crypto:holding_btc",
        name: "BTC-USD",
        amount: 4125.55,
        bucket: "crypto",
        sourceType: "manual-holdings",
      },
      {
        id: "manual-holding:hsa:holding_vtsax",
        name: "VTSAX",
        amount: 900,
        bucket: "hsa",
        sourceType: "manual-holdings",
      },
    ];
    params.activeConfig.trackHSA = true;
    params.activeConfig.hsaContributedYTD = 500;
    params.activeConfig.hsaAnnualLimit = 4300;

    const msg = buildSnapshotMessage(params);

    expect(msg).toContain("Crypto Portfolio: $4125.55 (selected)");
    expect(msg).toContain("HSA Balance: $900.00 (selected)");
    expect(msg).toContain("HSA YTD Contributed: $500");
    expect(msg).toContain("HSA Annual Limit: $4300");
  });

  it("does not fall back to live investment balances when audit setup explicitly excludes all investments", () => {
    const params = baseParams();
    params.form.investmentSelectionMode = "audit-setup";
    params.form.investments = [];
    params.form.roth = "15000";
    params.form.brokerage = "7000";
    params.form.k401Balance = "22000";
    params.activeConfig.trackBrokerage = true;
    params.activeConfig.trackRothContributions = true;
    params.activeConfig.track401k = true;
    params.activeConfig.trackHSA = true;
    params.activeConfig.enableHoldings = true;
    params.activeConfig.overrideRothValue = false;
    params.activeConfig.overrideBrokerageValue = false;
    params.activeConfig.override401kValue = false;
    params.activeConfig.plaidInvestments = [
      { id: "pi_roth", bucket: "roth", institution: "Vanguard", name: "Roth IRA", _plaidBalance: 7077.21 },
      { id: "pi_brokerage", bucket: "brokerage", institution: "Vanguard", name: "Brokerage", _plaidBalance: 2400 },
    ];
    params.holdingValues = { roth: 7077.21, k401: 22000, brokerage: 2400, crypto: 900, hsa: 1200 };

    const msg = buildSnapshotMessage(params);

    expect(msg).not.toContain("Roth IRA:");
    expect(msg).not.toContain("Brokerage:");
    expect(msg).not.toContain("401k Balance:");
    expect(msg).not.toContain("HSA Balance:");
    expect(msg).not.toContain("Crypto Portfolio:");
  });

  it("includes pending charges", () => {
    const msg = buildSnapshotMessage(baseParams());
    expect(msg).toContain("Pending Charges:");
    expect(msg).toContain("$75.00");
    expect(msg).toContain("Groceries");
    expect(msg).toContain("(confirmed)");
  });

  it("includes the mapped obligations horizon instead of the legacy renewals block", () => {
    const msg = buildSnapshotMessage(baseParams());
    expect(msg).not.toContain("Renewals/Subscriptions");
    expect(msg).toContain("Tracked Obligations (Next 12 Months)");
    expect(msg).toContain("Netflix");
  });

  it("caps tracked obligation rows while preserving high-impact obligations and hidden summary totals", () => {
    const params = baseParams();
    const lowImpactSubscriptions = Array.from({ length: 17 }, (_, index) => ({
      name: `Subscription ${index + 1}`,
      amount: 10 + index,
      category: "subs",
      interval: 1,
      intervalUnit: "months",
      nextDue: `2026-06-${String(index + 1).padStart(2, "0")}`,
    }));
    params.renewals = [
      { name: "Rent", amount: 2100, category: "housing", interval: 1, intervalUnit: "months", nextDue: "2026-04-20" },
      { name: "Car Insurance", amount: 240, category: "insurance", interval: 1, intervalUnit: "months", nextDue: "2026-05-01" },
      { name: "Auto Minimum Payment", amount: 350, category: "minimum debt payments", interval: 1, intervalUnit: "months", nextDue: "2026-05-02" },
      ...lowImpactSubscriptions,
    ];

    const msg = buildSnapshotMessage(params);
    const obligationsBlock = msg.slice(
      msg.indexOf("Tracked Obligations (Next 12 Months)"),
      msg.indexOf("Funding Source Drain Summary")
    );
    const obligationRows = obligationsBlock
      .split("\n")
      .filter((line) => /^ {2}(?!Hidden obligations:).+: \$/.test(line));

    expect(obligationsBlock).toContain("Tracked Obligations (Next 12 Months): ~20 items | annualized ~$35952.00");
    expect(obligationRows).toHaveLength(16);
    expect(obligationsBlock).toContain("Hidden obligations: 4 | monthly ~$90.00 | high-impact hidden: no");
    expect(obligationsBlock).toContain("Rent: $2100.00 via Unassigned next 2026-04-20");
    expect(obligationsBlock).toContain("Car Insurance: $240.00 via Unassigned next 2026-05-01");
    expect(obligationsBlock).toContain("Auto Minimum Payment: $350.00 via Unassigned next 2026-05-02");
  });

  it("includes user notes", () => {
    const msg = buildSnapshotMessage(baseParams());
    expect(msg).toContain("Paid rent already");
  });

  it("redacts high-risk personal data from user notes", () => {
    const params = baseParams();
    params.form.notes = "Email me at person@example.com, SSN 123-45-6789, card 4111 1111 1111 1111.";
    const msg = buildSnapshotMessage(params);

    expect(msg).toContain("[email]");
    expect(msg).toContain("[ssn]");
    expect(msg).toContain("[card/account]");
    expect(msg).not.toContain("person@example.com");
    expect(msg).not.toContain("123-45-6789");
    expect(msg).not.toContain("4111 1111 1111 1111");
  });

  it("keeps useful merchant context while anonymizing linked cash account labels in audit prompts", () => {
    const params = baseParams();
    params.form.cashAccounts = [
      {
        accountType: "checking",
        bank: "Capital One",
        name: "Michael 360 Checking",
        amount: 1200,
      },
      {
        accountType: "savings",
        bank: "Ally",
        name: "Emergency Fund",
        amount: 5000,
      },
    ];
    params.parsedTransactions = [
      { date: "2026-03-04", amount: 14.25, description: "Local Pharmacy", category: "Health" },
    ];

    const msg = buildSnapshotMessage(params);

    expect(msg).toContain("Checking Account 1: $1200.00");
    expect(msg).toContain("Savings Account 1: $5000.00");
    expect(msg).toContain("Local Pharmacy [Health]");
    expect(msg).not.toContain("Capital One");
    expect(msg).not.toContain("Michael 360 Checking");
    expect(msg).not.toContain("Ally");
    expect(msg).not.toContain("Emergency Fund");
  });

  it("scrubs name-bearing snapshot fields before dispatch to the worker", () => {
    const params = baseParams();
    params.cards = [{ id: "card_1", name: "Sentinel Sapphire Reserve", institution: "Sentinel Bank", limit: 10000 }];
    params.form.debts = [{ cardId: "card_1", name: "Sentinel Debt Label", balance: "450" }];
    params.form.pendingCharges = [{ amount: "75.00", cardId: "card_1", description: "Groceries", confirmed: true }];
    params.renewals = [
      { name: "Sentinel Renewal Plan", amount: 15.99, chargedTo: "Sentinel Vault Account", category: "subs", interval: 1, intervalUnit: "month", nextDue: "2026-03-15" },
    ];
    params.activeConfig.budgetCategories = [{ name: "Sentinel Budget Category", monthlyTarget: 400 }];
    params.activeConfig.savingsGoals = [{ name: "Sentinel Savings Goal", currentAmount: 500, targetAmount: 1500 }];
    params.activeConfig.otherAssets = [{ name: "Sentinel Collectible Asset", value: 900, liquid: false }];
    params.activeConfig.plaidInvestments = [{ name: "Sentinel Investment Account", institution: "Sentinel Brokerage", bucket: "brokerage", _plaidBalance: 1200 }];
    params.budgetActuals = { "Sentinel Budget Category": 25 };

    const raw = buildSnapshotMessage(params);
    const scrubbed = buildScrubber(params.cards, params.renewals, params.activeConfig, params.form).scrub(raw);

    expect(raw).toContain("Sentinel Sapphire Reserve");
    expect(raw).toContain("Sentinel Savings Goal");
    expect(raw).toContain("Sentinel Collectible Asset");
    expect(raw).toContain("Sentinel Budget Category");
    for (const name of [
      "Sentinel Sapphire Reserve",
      "Sentinel Renewal Plan",
      "Sentinel Vault Account",
      "Sentinel Budget Category",
      "Sentinel Savings Goal",
      "Sentinel Collectible Asset",
      "Sentinel Investment Account",
      "Sentinel Brokerage",
    ]) {
      expect(scrubbed).not.toContain(name);
    }
  });

  it("includes habit count when tracked", () => {
    const msg = buildSnapshotMessage(baseParams());
    expect(msg).toContain("Gym Count: 3");
  });

  it("omits duplicated card portfolio data because cards are sent structurally", () => {
    const msg = buildSnapshotMessage(baseParams());
    expect(msg).not.toContain("Card Portfolio");
    expect(msg).not.toContain("Sapphire Preferred");
  });

  it('shows "none" when no debts are provided', () => {
    const params = baseParams();
    params.form.debts = [];
    const msg = buildSnapshotMessage(params);
    expect(msg).toContain("Snapshot Debt Overrides:\n  none");
  });

  it('shows "none" when no cards are provided', () => {
    const params = baseParams();
    params.cards = [];
    const msg = buildSnapshotMessage(params);
    expect(msg).toContain("none");
  });

  it("includes timezone label", () => {
    const msg = buildSnapshotMessage(baseParams());
    expect(msg).toMatch(/Timezone: UTC[+-]\d{2}:\d{2}/);
  });

  it("includes pay frequency", () => {
    const msg = buildSnapshotMessage(baseParams());
    expect(msg).toContain("Pay Frequency: bi-weekly");
  });

  it("includes budget actuals when categories exist", () => {
    const params = baseParams();
    params.activeConfig.budgetCategories = [{ name: "Food", monthlyTarget: 400 }];
    params.budgetActuals = { Food: 85.5 };
    const msg = buildSnapshotMessage(params);
    expect(msg).toContain("Budget Actuals");
    expect(msg).toContain("Food: $85.50");
  });

  it("adds a no-debt capital deployment signal when verified surplus is available", () => {
    const params = baseParams();
    params.form.debts = [];
    params.computedStrategy = {
      operationalSurplus: 1200,
      debtStrategy: { target: null, amount: 0 },
      auditSignals: {
        debt: { total: 0 },
        emergencyFund: { current: 10000, target: 8000 },
      },
    };

    const msg = buildSnapshotMessage(params);

    expect(msg).toContain("Capital Deployment Signal: $1200.00 verified surplus with no tracked debt");
    expect(msg).toContain("tax-advantaged or brokerage");
  });

  it("keeps reserve funding ahead of investing when a no-debt surplus has an emergency gap", () => {
    const params = baseParams();
    params.form.debts = [];
    params.computedStrategy = {
      operationalSurplus: 750,
      debtStrategy: { target: null, amount: 0 },
      auditSignals: {
        debt: { total: 0 },
        emergencyFund: { current: 2000, target: 5000 },
      },
    };

    const msg = buildSnapshotMessage(params);

    expect(msg).toContain("fill the $3000.00 reserve gap before optional investing");
  });

  it("omits non-card debts because they live in structured context", () => {
    const params = baseParams();
    params.activeConfig.nonCardDebts = [{ name: "Student Loan", type: "loan", balance: 25000, minimum: 250, apr: 5.5 }];
    const msg = buildSnapshotMessage(params);
    expect(msg).not.toContain("Non-Card Debts");
    expect(msg).not.toContain("Student Loan");
  });

  it("omits credit score because it is sent structurally", () => {
    const params = baseParams();
    params.activeConfig.creditScore = 750;
    params.activeConfig.creditScoreDate = "2026-02-15";
    const msg = buildSnapshotMessage(params);
    expect(msg).not.toContain("Credit Score: 750");
  });

  it("includes savings goals as context-only planning references", () => {
    const params = baseParams();
    params.bankAccounts = [{ id: "save_1", accountType: "savings", balance: 5000 }];
    params.activeConfig.savingsGoals = [
      { name: "Emergency Fund", mode: "linked", linkedAccountId: "save_1", currentAmount: 3000, targetAmount: 10000 },
      { name: "House Bucket", mode: "allocated", linkedAccountId: "save_1", currentAmount: 1500, targetAmount: 12000 },
    ];
    const msg = buildSnapshotMessage(params);
    expect(msg).toContain("Savings Goals (visual planning references");
    expect(msg).toContain("Emergency Fund");
    expect(msg).toContain("House Bucket");
    expect(msg).toContain("linked account balance from Savings Account 1");
    expect(msg).toContain("allocated slice from Savings Account 1");
    expect(msg).toContain("CONTEXT ONLY, do not add to liquid cash or net worth");
  });

  it("includes other assets and labels excluded assets as context only", () => {
    const params = baseParams();
    params.activeConfig.otherAssets = [
      { id: "asset_car", name: "2018 Honda Civic", value: 8500, liquid: false },
      { id: "asset_cash", name: "Tax Refund Receivable", value: 900, liquid: true },
    ];
    params.activeConfig.excludedOtherAssetIds = ["other-asset:asset_car"];
    const msg = buildSnapshotMessage(params);

    expect(msg).toContain("Other Assets:");
    expect(msg).toContain("2018 Honda Civic: $8500.00 (illiquid; excluded from Portfolio Snapshot; CONTEXT ONLY");
    expect(msg).toContain("Tax Refund Receivable: $900.00 (liquid; counted in Portfolio Snapshot");
  });

  it("uses live holding values when enabled and not overridden", () => {
    const params = baseParams();
    params.activeConfig.enableHoldings = true;
    params.activeConfig.holdings = { roth: ["VTI"] };
    params.activeConfig.overrideRothValue = false;
    params.holdingValues.roth = 18500.75;
    params.form.roth = "15000";
    const msg = buildSnapshotMessage(params);
    expect(msg).toContain("18500.75");
    expect(msg).toContain("(live)");
  });

  it("respects excluded investment sources when deriving live bucket balances", () => {
    const params = baseParams();
    params.activeConfig.trackBrokerage = true;
    params.activeConfig.enableHoldings = true;
    params.activeConfig.overrideBrokerageValue = false;
    params.activeConfig.excludedInvestmentSourceIds = ["manual-holdings:brokerage"];
    params.activeConfig.plaidInvestments = [
      { id: "pi_1", bucket: "brokerage", institution: "Fidelity", name: "Taxable Brokerage", _plaidBalance: 9600 },
    ];
    params.holdingValues.brokerage = 4200;
    const msg = buildSnapshotMessage(params);
    expect(msg).toContain("Brokerage: $9600.00 (live)");
    expect(msg).not.toContain("Brokerage: $4200.00");
  });

  it("respects individually excluded manual holdings when last known prices are available", () => {
    const params = baseParams();
    params.activeConfig.trackRothContributions = true;
    params.activeConfig.enableHoldings = true;
    params.activeConfig.overrideRothValue = false;
    params.activeConfig.holdings = {
      roth: [
        { id: "holding_vti", symbol: "VTI", shares: "10", lastKnownPrice: 100 },
        { id: "holding_vxus", symbol: "VXUS", shares: "5", lastKnownPrice: 50 },
      ],
    };
    params.activeConfig.excludedInvestmentSourceIds = ["manual-holding:roth:holding_vxus"];
    params.holdingValues.roth = 1250;
    const msg = buildSnapshotMessage(params);
    expect(msg).toContain("Roth IRA: $1000.00 (live)");
    expect(msg).not.toContain("Roth IRA: $1250.00");
  });

  it("uses manual holding current values before price-derived estimates", () => {
    const params = baseParams();
    params.activeConfig.trackBrokerage = true;
    params.activeConfig.enableHoldings = true;
    params.activeConfig.overrideBrokerageValue = false;
    params.activeConfig.holdings = {
      brokerage: [
        { id: "holding_private_fund", symbol: "PRIVATE", shares: "1", manualValue: 2500 },
        { id: "holding_vti", symbol: "VTI", shares: "2", lastKnownPrice: 300 },
      ],
    };
    params.holdingValues.brokerage = 0;
    const msg = buildSnapshotMessage(params);
    expect(msg).toContain("Brokerage: $3100.00 (live)");
  });
});
