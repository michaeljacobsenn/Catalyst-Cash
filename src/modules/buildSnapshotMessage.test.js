import { describe, it, expect, vi } from "vitest";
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

  for (const currencyCase of [
    {
      code: "MXN",
      checking: "MX$2500.00",
      savings: "MX$1000.00",
      debt: "MX$450.00",
      pending: "MX$75.00",
      recurring: "MX$15.99",
      surplus: "MX$1200.00",
    },
    {
      code: "CHF",
      checking: "CHF 2500.00",
      savings: "CHF 1000.00",
      debt: "CHF 450.00",
      pending: "CHF 75.00",
      recurring: "CHF 15.99",
      surplus: "CHF 1200.00",
    },
  ]) {
    it(`uses ${currencyCase.code} across the end-to-end audit snapshot without standalone USD markers`, () => {
      const params = baseParams();
      params.activeConfig.currencyCode = currencyCase.code;
      params.computedStrategy = {
        operationalSurplus: 1200,
        debtStrategy: { target: "Credit Card", amount: 450 },
        auditSignals: {
          debt: { total: 450 },
          emergencyFund: { current: 5000, target: 5000 },
        },
      };

      const msg = buildSnapshotMessage(params);

      expect(msg).toContain(`Checking: ${currencyCase.checking}`);
      expect(msg).toContain(`Savings: ${currencyCase.savings}`);
      expect(msg).toContain(`Chase Sapphire: ${currencyCase.debt}`);
      expect(msg).toContain(`Pending Charges: ${currencyCase.pending}`);
      expect(msg).toContain(`Netflix: ${currencyCase.recurring}`);
      expect(msg).toContain(`Capital Deployment Signal: ${currencyCase.surplus}`);
      expect(msg).not.toMatch(/(?:^|[\s(:+~-])\$\d/m);
    });
  }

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

    expect(msg).toContain("Stated Goals (ranked): 1. Get Out of Debt; 2. Build Savings");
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

  it("includes selected Vault investments without inventing contribution settings", () => {
    const params = baseParams();
    params.form.investments = [
      { id: "manual-holding:roth:vti", name: "VTI", amount: 1200, bucket: "roth", sourceType: "manual-holdings" },
      { id: "plaid:brokerage", name: "Taxable Brokerage", amount: 3600, bucket: "brokerage", sourceType: "plaid-account" },
      { id: "manual-holding:k401:target", name: "Target Fund", amount: 8400, bucket: "k401", sourceType: "manual-holdings" },
    ];
    params.activeConfig.trackRothContributions = false;
    params.activeConfig.trackBrokerage = false;
    params.activeConfig.track401k = false;

    const msg = buildSnapshotMessage(params);

    expect(msg).toContain("Roth IRA: $1200.00 (selected)");
    expect(msg).toContain("Brokerage: $3600.00 (selected)");
    expect(msg).toContain("401k Balance: $8400.00 (selected)");
    expect(msg).not.toContain("Roth YTD Contributed");
    expect(msg).not.toContain("Roth Annual Limit");
    expect(msg).not.toContain("401k YTD Contributed");
    expect(msg).not.toContain("401k Annual Limit");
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

});

// The snapshot day is the user's local calendar day. A UTC slice would roll over
// early for every timezone behind UTC and date the snapshot to tomorrow, which
// silently expires an obligation that is still due today.
describe("buildSnapshotMessage snapshot day", () => {
  // 23:30 on 17 May in Los Angeles is already 18 May in UTC. Pinning both the
  // zone and the instant makes the regression independent of where it runs.
  const LOCAL_EVENING_BEFORE_UTC_ROLLOVER = "2026-05-18T06:30:00.000Z";
  // Captured before any test mutates it, so the restore above can be asserted.
  const ORIGINAL_TZ = process.env.TZ;

  function messageWithoutFormDate(overrides = {}) {
    return buildSnapshotMessage({
      ...baseParams(),
      renewals: [{ name: "OneTimeFee", amount: 45, interval: 1, intervalUnit: "one-time", nextDue: "2026-05-17" }],
      ...overrides,
      form: { ...baseParams().form, date: undefined, time: "23:30", ...(overrides.form || {}) },
    });
  }

  it("uses the local calendar day, not the UTC date, when the form carries none", () => {
    const originalTimeZone = process.env.TZ;
    try {
      process.env.TZ = "America/Los_Angeles";
      vi.useFakeTimers();
      vi.setSystemTime(new Date(LOCAL_EVENING_BEFORE_UTC_ROLLOVER));

      // Due on the local day, so the one-time expense is still an obligation.
      expect(messageWithoutFormDate()).toContain("OneTimeFee: $45.00 via Unassigned next 2026-05-17");
    } finally {
      vi.useRealTimers();
      // TZ is normally unset. Assigning undefined back would store the literal
      // string "undefined", which Node resolves to GMT, silently moving every
      // later test in this worker into a different zone than the host.
      if (originalTimeZone === undefined) delete process.env.TZ;
      else process.env.TZ = originalTimeZone;
    }
  });

  it("leaves the process timezone as it found it", () => {
    expect(process.env.TZ).toBe(ORIGINAL_TZ);
  });

  it("would have expired that obligation had it taken the UTC date", () => {
    // The same message built explicitly against the UTC slice of that instant.
    // It drops the item, which is what the local-day assertion above is guarding
    // against; without this contrast that assertion could pass for any date.
    expect(messageWithoutFormDate({ form: { date: "2026-05-18" } }))
      .toContain("Tracked Obligations (Next 12 Months): none mapped");
  });
});
