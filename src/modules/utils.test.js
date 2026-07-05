import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

// Mock Capacitor modules before importing utils
vi.mock("@capacitor/preferences", () => ({
  Preferences: {
    get: vi.fn(() => Promise.resolve({ value: null })),
    set: vi.fn(() => Promise.resolve()),
    remove: vi.fn(() => Promise.resolve()),
    keys: vi.fn(() => Promise.resolve({ keys: [] })),
    clear: vi.fn(() => Promise.resolve()),
  },
}));
vi.mock("@capacitor/share", () => ({ Share: { share: vi.fn() } }));
vi.mock("@capacitor/filesystem", () => ({
  Filesystem: { writeFile: vi.fn() },
  Directory: { Cache: "CACHE" },
}));
vi.mock("@capacitor/core", () => ({
  Capacitor: { isNativePlatform: () => false },
  registerPlugin: () => ({}),
}));
vi.mock("./constants.js", async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, APP_VERSION: "2.0.0-test" };
});
vi.mock("./contexts/AuditContext.js", () => ({
  useAudit: () => ({ history: [] }),
}));
vi.mock("./contexts/NavigationContext.js", () => ({
  useNavigation: () => ({ navTo: vi.fn() }),
}));
vi.mock("./contexts/PortfolioContext.js", () => ({
  usePortfolio: () => ({ cards: [], bankAccounts: [] }),
}));
vi.mock("./contexts/SettingsContext.js", () => ({
  useSettings: () => ({ financialConfig: {} }),
}));

import {
  parseCurrency,
  parseAudit,
  validateParsedAuditConsistency,
  buildDegradedParsedAudit,
  detectAuditDrift,
  advanceExpiredDate,
  cyrb53,
  fmt,
  fmtDate,
  fmtLongDate,
  fmtMoney,
  extractDashboardMetrics,
  stripPaycheckParens,
} from "./utils.js";
import ResultsView from "./tabs/ResultsView.tsx";
beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
});

// ═══════════════════════════════════════════════════════════════
// parseCurrency
// ═══════════════════════════════════════════════════════════════
describe("parseCurrency", () => {
  it("parses dollar strings", () => {
    expect(parseCurrency("$1,234.56")).toBe(1234.56);
    expect(parseCurrency("$0.99")).toBe(0.99);
  });

  it("parses negative/accounting notation", () => {
    expect(parseCurrency("-$500.00")).toBe(-500);
    expect(parseCurrency("($500.00)")).toBe(-500);
  });

  it("parses plain numbers", () => {
    expect(parseCurrency(42.5)).toBe(42.5);
    expect(parseCurrency("100")).toBe(100);
  });

  it("returns null for invalid inputs", () => {
    expect(parseCurrency(null)).toBeNull();
    expect(parseCurrency("")).toBeNull();
    expect(parseCurrency(NaN)).toBeNull();
    expect(parseCurrency(Infinity)).toBeNull();
  });
});

// ═══════════════════════════════════════════════════════════════
// parseAudit / parseJSON
// ═══════════════════════════════════════════════════════════════
function buildMinimalAuditRaw(overrides = {}) {
  return JSON.stringify({
    headerCard: { status: "GREEN", details: ["Test"] },
    healthScore: { score: 85, grade: "B+", trend: "up", summary: "Good" },
    dashboardCard: [{ category: "Checking", amount: "$5,000.00", status: "OK" }],
    weeklyMoves: ["Pay rent"],
    nextAction: "Do the thing.",
    alertsCard: [],
    radar: [],
    longRangeRadar: [],
    milestones: [],
    investments: { balance: "$10,000", asOf: "2024-01-01", gateStatus: "Open" },
    ...overrides,
  });
}

describe("parseAudit", () => {
  it("parses valid JSON audit response", () => {
    const raw = JSON.stringify({
      headerCard: { status: "GREEN", details: ["Test"] },
      liquidNetWorth: "$3,200.00",
      healthScore: { score: 85, grade: "B+", trend: "up", summary: "Good" },
      financialStage: "wealth_building",
      incomeStability: "stable",
      debtMethod: "hybrid",
      compactState: {
        asOf: "2026-05-14T12:00:00.000Z",
        stage: "wealth_building",
        income: { stability: "stable", monthlySurplus: 1200, trailing3moAvg: 1100 },
        floor: { current: 8000, starterTarget: 1000, fullTarget: 12000, status: "starter_met" },
        debt: { totalBalance: 800, highestApr: 12.9, hasRevolving: true, methodRecommended: "hybrid", targetDebt: "Card A" },
        investing: { matchCaptured: true, matchAvailable: true, gate: "match_only", blockReason: "reserve gap" },
        surplusTarget: "finish reserve",
        topRisks: ["reserve-gap", "high-apr"],
        staleStageAfterDays: 7,
        staleBalancesAfterDays: 14,
      },
      dashboardCard: [{ category: "Checking", amount: "$5,000.00", status: "OK" }],
      weeklyMoves: ["Pay rent", "Save $500"],
      nextAction: "Do the thing.",
      alertsCard: ["Warning 1"],
      radar: [],
      longRangeRadar: [],
      milestones: [],
      investments: { balance: "$10,000", asOf: "2024-01-01", gateStatus: "Open" },
    });

    const parsed = parseAudit(raw);
    expect(parsed).not.toBeNull();
    expect(parsed.status).toBe("GREEN");
    expect(parsed.liquidNetWorth).toBe(3200);
    expect(parsed.healthScore.score).toBe(85);
    expect(parsed.financialStage).toBe("wealth_building");
    expect(parsed.incomeStability).toBe("stable");
    expect(parsed.debtMethod).toBe("hybrid");
    expect(parsed.structured.financialStage).toBe("wealth_building");
    expect(parsed.compactState.stage).toBe("wealth_building");
    expect(parsed.structured.compactState.debt.methodRecommended).toBe("hybrid");
    expect(parsed.moveItems).toHaveLength(2);
    expect(parsed.sections.header).toContain("GREEN");
  });

  it("extracts monthly audit categories from worker output", () => {
    const parsed = parseAudit(buildMinimalAuditRaw({
      categories: {
        Groceries: { total: 390 },
        Dining: { total: "$225.50" },
      },
    }));

    expect(parsed.categories).toEqual({
      Groceries: { total: 390 },
      Dining: { total: 225.5 },
    });
    expect(parsed.structured.categories).toEqual(parsed.categories);
  });

  it("extracts audit categories from tolerant model shapes", () => {
    const parsed = parseAudit(buildMinimalAuditRaw({
      categories: [
        { name: "Groceries", monthlyTotal: 390 },
        { category: "Dining", amount: "$225.50" },
      ],
    }));

    expect(parsed.categories).toEqual({
      Groceries: { total: 390 },
      Dining: { total: 225.5 },
    });
  });

  it("leaves categories null when worker output omits them", () => {
    const parsed = parseAudit(buildMinimalAuditRaw());

    expect(parsed.categories).toBeNull();
    expect(parsed.structured.categories).toBeNull();
  });

  it("drops malformed audit category entries", () => {
    const parsed = parseAudit(buildMinimalAuditRaw({
      categories: {
        Groceries: { total: 390 },
        Dining: { total: "not money" },
        Transport: {},
        Shopping: null,
        Entertainment: { total: Infinity },
      },
    }));

    expect(parsed.categories).toEqual({
      Groceries: { total: 390 },
    });
  });

  it("returns null categories when every worker category entry is malformed", () => {
    const parsed = parseAudit(buildMinimalAuditRaw({
      categories: {
        Dining: { total: "not money" },
        Shopping: null,
      },
    }));

    expect(parsed.categories).toBeNull();
  });

  it("backfills degraded audit categories from submitted per-paycheck budget actuals", () => {
    const parsed = buildDegradedParsedAudit({
      formData: {
        date: "2026-05-26",
        budgetActuals: {
          Groceries: "100",
          Dining: "50",
        },
      },
      financialConfig: {
        payFrequency: "bi-weekly",
      },
    });

    expect(parsed.categories).toEqual({
      Groceries: { total: 216.67 },
      Dining: { total: 108.33 },
    });
    expect(parsed.structured.categories).toEqual(parsed.categories);
  });

  it("repairs match_only compactState gates when no match is available", () => {
    const raw = JSON.stringify({
      headerCard: { status: "YELLOW", details: ["Test"] },
      healthScore: { score: 64, grade: "D", trend: "flat", summary: "Debt attack" },
      financialStage: "debt_attack",
      incomeStability: "stable",
      debtMethod: "hybrid",
      compactState: {
        asOf: "2026-05-14T12:00:00.000Z",
        stage: "debt_attack",
        income: { stability: "stable", monthlySurplus: 700, trailing3moAvg: 700 },
        floor: { current: 1200, starterTarget: 1000, fullTarget: 12300, status: "starter_met" },
        debt: { totalBalance: 9600, highestApr: 18, hasRevolving: true, methodRecommended: "hybrid", targetDebt: "Card A" },
        investing: { matchCaptured: null, matchAvailable: null, gate: "match_only", blockReason: "No match was detected." },
        surplusTarget: "Card A",
        topRisks: ["high-apr-debt"],
        staleStageAfterDays: 7,
        staleBalancesAfterDays: 14,
      },
      dashboardCard: [{ category: "Checking", amount: "$1,200.00", status: "OK" }],
      weeklyMoves: ["Pay Card A"],
      nextAction: "Pay Card A.",
      alertsCard: [],
      radar: [],
      longRangeRadar: [],
      milestones: [],
      investments: { balance: "$0", asOf: "2026-05-14", gateStatus: "Open" },
    });

    const parsed = parseAudit(raw);
    expect(parsed.compactState.investing.matchAvailable).toBeNull();
    expect(parsed.compactState.investing.gate).toBe("open");
    expect(parsed.compactState.investing.blockReason).toBeNull();
  });

  it("scrubs blocked-gate audit text before AskAI receives compactState", () => {
    const raw = JSON.stringify({
      headerCard: { status: "YELLOW", details: ["Test"] },
      healthScore: { score: 58, grade: "D", trend: "flat", summary: "Build floor before investing." },
      financialStage: "stabilize",
      incomeStability: "irregular",
      debtMethod: "none",
      compactState: {
        asOf: "2026-05-14T12:00:00.000Z",
        stage: "stabilize",
        income: { stability: "irregular", monthlySurplus: 1000, trailing3moAvg: 1000 },
        floor: { current: 180, starterTarget: 3100, fullTarget: 3100, status: "absent" },
        debt: { totalBalance: 0, highestApr: null, hasRevolving: false, methodRecommended: "none", targetDebt: null },
        investing: { matchCaptured: false, matchAvailable: false, gate: "blocked", blockReason: "no floor for investing yet" },
        surplusTarget: "emergency savings before index funds",
        topRisks: ["starter-floor-gap"],
        staleStageAfterDays: 7,
        staleBalancesAfterDays: 14,
      },
      dashboardCard: [{ category: "Checking", amount: "$180.00", status: "Low" }],
      weeklyMoves: [{ title: "Do not invest", detail: "Build floor before index funds.", amount: "$1,000.00", priority: "required" }],
      nextAction: { title: "Wait to invest", detail: "Build emergency reserve so you can start Roth later.", amount: "$1,000.00" },
      alertsCard: [],
      radar: [],
      longRangeRadar: [],
      milestones: [],
      investments: { balance: "$0", asOf: "2026-05-14", gateStatus: "Investing paused until floor is built" },
    });

    const parsed = parseAudit(raw);
    const serialized = JSON.stringify({
      compactState: parsed.compactState,
      healthScore: parsed.healthScore,
      nextAction: parsed.structured.nextAction,
      weeklyMoves: parsed.structured.weeklyMoves,
      investments: parsed.investments,
    });

    expect(parsed.compactState.investing.blockReason).toBe("cash buffer below required floor");
    expect(parsed.compactState.surplusTarget).toBe("emergency savings");
    expect(parsed.structured.nextAction.detail).toContain("Build emergency reserve");
    expect(serialized).not.toMatch(/\b(invest|index[- ]fund|market|401\s*\(?k\)?|roth|brokerage)\b/i);
  });

  it("handles markdown-wrapped JSON", () => {
    const raw =
      "```json\n" +
      JSON.stringify({
        headerCard: { status: "YELLOW" },
        weeklyMoves: ["Move 1"],
        nextAction: "Act now.",
        alertsCard: [],
        dashboardCard: [],
        radar: [],
        longRangeRadar: [],
        milestones: [],
        investments: {},
      }) +
      "\n```";

    const parsed = parseAudit(raw);
    expect(parsed).not.toBeNull();
    expect(parsed.status).toBe("YELLOW");
  });

  it("repairs missing compactState when financialStage is present", () => {
    const parsed = parseAudit(JSON.stringify({
      headerCard: { status: "YELLOW" },
      financialStage: "stabilize",
      incomeStability: "irregular",
      debtMethod: "none",
      compactState: null,
      healthScore: { score: 58, grade: "F", trend: "flat", summary: "Floor gap." },
      dashboardCard: [{ category: "Checking", amount: "$180.00", status: "Low" }],
      weeklyMoves: ["Build starter floor"],
      nextAction: "Build starter floor.",
      alertsCard: [],
      radar: [],
      longRangeRadar: [],
      milestones: [],
      investments: { balance: "$0", asOf: "2026-05-14", gateStatus: "Blocked" },
    }));

    expect(parsed.compactState).toMatchObject({
      stage: "stabilize",
      income: { stability: "irregular" },
      debt: { methodRecommended: "none" },
      investing: { gate: "blocked" },
    });
    expect(parsed.structured.compactState.stage).toBe("stabilize");
  });


  it("handles snake_case keys from Gemini", () => {
    const raw = JSON.stringify({
      header_card: { status: "RED" },
      health_score: { score: 60, grade: "D", trend: "down", summary: "Bad" },
      weekly_moves: ["Fix budget"],
      next_action: "Cut spending.",
      alerts_card: [],
      dashboard_card: [],
    });

    const parsed = parseAudit(raw);
    expect(parsed).not.toBeNull();
    expect(parsed.status).toBe("RED");
    expect(parsed.healthScore.score).toBe(60);
    expect(parsed.weeklyMoves).toEqual(["Fix budget"]);
    expect(parsed.structured.nextAction).toEqual({
      title: "Next Action.",
      detail: "Cut spending.",
      amount: null,
    });
  });

  it("repairs slightly truncated JSON payloads before falling back", () => {
    const raw = '{"headerCard":{"status":"RED","title":"Cash pressure","subtitle":"Protect cash","confidence":"low"},"healthScore":{"score":55,"grade":"D","trend":"flat","summary":"Urgent"},"dashboardCard":[{"category":"Checking","amount":"$300.00","status":"At risk"},{"category":"Vault","amount":"$2,155.39","status":"Tracked"},{"category":"Pending","amount":"$0.00","status":"Clear"},{"category":"Debts","amount":"$2,462.92","status":"Tracked"},{"category":"Available","amount":"$0.00","status":"Protected"}],"weeklyMoves":[{"title":"Protect near-term obligations","detail":"Hold extra debt paydown until near-term cash obligations are fully covered.","amount":"$1,484.50","priority":"required"}],"moveItems":[],"radar":{"next90Days":[],"longRange":[]},"nextAction":{"title":"Protect near-term obligations","detail":"Hold extra debt paydown until near-term cash obligations are fully covered.","amount":"$1,484.50"},"investments":{"balance":"$6,356.64","asOf":"2026-03-29","gateStatus":"Guarded. Safety first.","netWorth":"$-753.00","cryptoValue":null},"assumptions":["Native cash math active"],"spendingAnalysis":null,"riskFlags":["transfer-needed","floor-breach-risk"]';

    const parsed = parseAudit(raw);
    expect(parsed).not.toBeNull();
    expect(parsed.status).toBe("RED");
    expect(parsed.structured.nextAction.title).toBe("Protect near-term obligations.");
  });

  it("normalizes hostile imported statuses instead of preserving raw markup", () => {
    const raw = JSON.stringify({
      headerCard: { status: '<img src=x onerror="alert(1)">' },
      weeklyMoves: ["Move 1"],
      nextAction: "Act now.",
      alertsCard: [],
      dashboardCard: [],
      radar: [],
      longRangeRadar: [],
      milestones: [],
      investments: {},
    });

    const parsed = parseAudit(raw);
    expect(parsed).not.toBeNull();
    expect(parsed.status).toBe("UNKNOWN");
    expect(parsed.sections.header).toContain("UNKNOWN");
    expect(parsed.sections.header).not.toContain("<img");
  });

  it("normalizes health score grade and trend from AI output", () => {
    const raw = JSON.stringify({
      headerCard: { status: "YELLOW" },
      healthScore: { score: 84.7, grade: "F", trend: "sideways", summary: "  Off by one  " },
      weeklyMoves: ["Move 1"],
      nextAction: "Act now.",
      alertsCard: [],
      dashboardCard: [],
      radar: [],
      longRangeRadar: [],
      milestones: [],
      investments: {},
    });

    const parsed = parseAudit(raw);
    expect(parsed).not.toBeNull();
    expect(parsed.healthScore.score).toBe(85);
    expect(parsed.healthScore.grade).toBe("B");
    expect(parsed.healthScore.trend).toBe("flat");
    expect(parsed.healthScore.summary).toBe("Off by one");
    expect(parsed.auditFlags).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: "health-score-grade-corrected" }),
      ])
    );
  });

  it("normalizes weekly moves and alerts to trimmed string arrays", () => {
    const raw = JSON.stringify({
      headerCard: { status: "GREEN" },
      healthScore: { score: 80, grade: "B-", trend: "up", summary: "Solid." },
      weeklyMoves: ["  Pay card  ", "", null, "Save $50"],
      alertsCard: ["  Watch cash flow  ", 123, ""],
      nextAction: "Act now.",
      dashboardCard: [],
      radar: [],
      longRangeRadar: [],
      milestones: [],
      investments: {},
    });

    const parsed = parseAudit(raw);
    expect(parsed).not.toBeNull();
    expect(parsed.moveItems).toEqual([
      { tag: null, text: "Pay card", title: "Pay card", detail: "Pay card", done: false },
      { tag: null, text: "Save $50", title: "Save $50", detail: "Save $50", done: false },
    ]);
    expect(parsed.sections.alerts).toContain("Watch cash flow");
  });

  it("preserves structured move item metadata when the audit returns explicit move objects", () => {
    const raw = JSON.stringify({
      headerCard: { status: "GREEN" },
      healthScore: { score: 80, grade: "B-", trend: "up", summary: "Solid." },
      weeklyMoves: ["Transfer $250 from savings to checking."],
      moveItems: [
        {
          text: "Transfer $250 from savings to checking.",
          semanticKind: "bank-checking-increase",
          amount: 250,
          targetLabel: "Checking",
          sourceLabel: "Savings",
          transactional: true,
        },
      ],
      alertsCard: [],
      nextAction: "Act now.",
      dashboardCard: [],
      radar: [],
      longRangeRadar: [],
      milestones: [],
      investments: {},
    });

    const parsed = parseAudit(raw);
    expect(parsed).not.toBeNull();
    expect(parsed.moveItems).toEqual([
      {
        tag: null,
        text: "Transfer $250 from savings to checking.",
        done: false,
        semanticKind: "bank-checking-increase",
        amount: 250,
        targetLabel: "Checking",
        sourceLabel: "Savings",
        transactional: true,
      },
    ]);
  });

  it("derives structured move items from object-based weeklyMoves output", () => {
    const raw = JSON.stringify({
      headerCard: { status: "GREEN" },
      healthScore: { score: 82, grade: "B", trend: "up", summary: "Solid." },
      weeklyMoves: [
        {
          title: "Protect checking floor",
          detail: "Transfer $250 from savings to checking to protect your floor.",
          amount: "$250.00",
          priority: "required",
          semanticKind: "bank-checking-increase",
          targetLabel: "Checking",
          sourceLabel: "Savings",
          transactional: true,
        },
      ],
      alertsCard: [],
      nextAction: "Act now.",
      dashboardCard: [],
      radar: [],
      longRangeRadar: [],
      milestones: [],
      investments: {},
    });

    const parsed = parseAudit(raw);
    expect(parsed).not.toBeNull();
    expect(parsed.weeklyMoves).toEqual(["Transfer $250 from savings to checking to protect your floor."]);
    expect(parsed.moveItems).toEqual([
      {
        tag: "REQUIRED",
        text: "Transfer $250 from savings to checking to protect your floor.",
        title: "Protect checking floor",
        detail: "Transfer $250 from savings to checking to protect your floor.",
        done: false,
        amount: 250,
        semanticKind: "bank-checking-increase",
        targetLabel: "Checking",
        sourceLabel: "Savings",
        transactional: true,
      },
    ]);
  });

  it("normalizes object-based alerts, radar buckets, and next action cards", () => {
    const raw = JSON.stringify({
      headerCard: { title: "Weekly Briefing", subtitle: "Floor protected", status: "YELLOW", confidence: "medium" },
      healthScore: { score: 74, grade: "C", trend: "flat", summary: "Cash is tight but stable." },
      alertsCard: [{ level: "critical", title: "Protect liquidity", detail: "Checking is close to the floor." }],
      dashboardCard: [
        { category: "Checking", amount: "$783.56", status: "Tracked" },
        { category: "Vault", amount: "$2,155.39", status: "Tracked" },
        { category: "Pending", amount: "$0.00", status: "Clear" },
        { category: "Debts", amount: "$3,753.96", status: "Tracked" },
        { category: "Available", amount: "$0.00", status: "Protected" },
      ],
      weeklyMoves: [{ title: "Protect floor", detail: "Transfer $250 to checking.", amount: "$250.00", priority: "required" }],
      moveItems: [{ text: "Transfer $250 to checking.", amount: 250, tag: "REQUIRED", semanticKind: "bank-checking-increase", targetLabel: "Checking", sourceLabel: "Savings", targetKey: null, contributionKey: null, transactional: true }],
      radar: {
        next90Days: [{ item: "NY tax bill", amount: "$1,150.00", date: "2026-04-07" }],
        longRange: [{ item: "Emergency fund target", amount: "$2,500.00", date: "2026-06-01" }],
      },
      nextAction: { title: "Protect checking", detail: "Transfer $250 from savings to checking.", amount: "$250.00" },
      investments: { balance: "$5,809.31", asOf: "2026-03-29", gateStatus: "Guarded", netWorth: "$4,994.30", cryptoValue: null },
      assumptions: ["Recent spending excluded from this run."],
      spendingAnalysis: null,
    });

    const parsed = parseAudit(raw);
    expect(parsed).not.toBeNull();
    expect(parsed.alertsCard).toEqual(["Critical: Protect liquidity. Checking is close to the floor."]);
    expect(parsed.sections.nextAction).toContain("Protect checking");
    expect(parsed.structured.radar.next90Days).toHaveLength(1);
    expect(parsed.structured.nextAction).toEqual({
      title: "Protect checking.",
      detail: "Transfer $250 from savings to checking.",
      amount: "$250.00",
    });
  });

  it("normalizes dashboardCard to the stable 5-row order", () => {
    const raw = JSON.stringify({
      headerCard: { status: "GREEN" },
      healthScore: { score: 80, grade: "B-", trend: "up", summary: "Solid." },
      dashboardCard: [
        { category: "Debts", amount: "$1,200.00", status: "Paying down" },
        { category: "Checking", amount: "$4,000.00", status: "Safe" },
      ],
      weeklyMoves: ["Move 1"],
      alertsCard: [],
      nextAction: "Act now.",
      radar: [],
      longRangeRadar: [],
      milestones: [],
      investments: {},
    });

    const parsed = parseAudit(raw);
    expect(parsed).not.toBeNull();
    expect(parsed.dashboardCard.map(row => row.category)).toEqual([
      "Checking",
      "Vault",
      "Pending",
      "Debts",
      "Available",
    ]);
    expect(parsed.dashboardCard[0].amount).toBe("$4,000.00");
    expect(parsed.dashboardCard[3].amount).toBe("$1,200.00");
    expect(parsed.dashboardCard[1].amount).toBe("$0.00");
  });

  it("normalizes optional audit sections for downstream UI consumers", () => {
    const raw = JSON.stringify({
      headerCard: { status: "GREEN" },
      healthScore: { score: 82, grade: "C", trend: "up", summary: "Solid." },
      dashboardCard: [{ category: "Checking", amount: "$2,500.00", status: "Stable" }],
      weeklyMoves: ["Move 1"],
      alertsCard: [],
      nextAction: "Act now.",
      radar: [],
      longRangeRadar: [],
      milestones: [],
      investments: { balance: "$8,000.00" },
      spendingAnalysis: {
        totalSpent: "$900.00",
        alerts: ["  Ghost sub detected  ", ""],
        topCategories: [{ category: "Dining" }],
      },
      negotiationTargets: [
        { target: "ISP", strategy: "  Ask for promo match  ", estimatedAnnualSavings: "180" },
        { target: "", strategy: "skip me", estimatedAnnualSavings: 0 },
      ],
    });

    const parsed = parseAudit(raw);
    expect(parsed).not.toBeNull();
    expect(parsed.investments).toEqual({
      balance: "$8,000.00",
      asOf: "N/A",
      gateStatus: "N/A",
      cryptoValue: null,
      netWorth: undefined,
    });
    expect(parsed.spendingAnalysis).toEqual({
      totalSpent: "$900.00",
      dailyAverage: "N/A",
      vsAllowance: "N/A",
      topCategories: [{ category: "Dining", amount: "$0.00", pctOfTotal: "0%" }],
      alerts: ["Ghost sub detected"],
      debtImpact: "",
    });
    expect(parsed.negotiationTargets).toEqual([
      { target: "ISP", strategy: "Ask for promo match", estimatedAnnualSavings: 180 },
    ]);
  });

  it("backfills net worth from repaired investment anchors when the model omits the summary", () => {
    const raw = JSON.stringify({
      headerCard: { status: "GREEN", title: "Stable", subtitle: "Good", confidence: "medium" },
      healthScore: { score: 82, grade: "B", trend: "flat", summary: "Solid." },
      dashboardCard: [{ category: "Checking", amount: "$236.81", status: "ok" }],
      weeklyMoves: ["Keep the plan."],
      alertsCard: [],
      nextAction: "Keep the plan.",
      radar: [],
      longRangeRadar: [],
      milestones: [],
      investments: {},
    });

    const parsed = validateParsedAuditConsistency(parseAudit(raw), {
      investmentAnchors: { balance: 7077.21, asOf: "2026-06-19", gateStatus: null },
      formData: { date: "2026-06-19" },
      renewals: [],
      cards: [],
      computedStrategy: {},
    });

    expect(parseCurrency(parsed.investments.balance)).toBe(7077.21);
    expect(parsed.netWorth).toBe(7077.21);
    expect(parsed.structured.netWorth).toBe(7077.21);
  });

  it("returns null for invalid JSON", () => {
    expect(parseAudit("not json at all")).toBeNull();
    expect(parseAudit("{}")).toBeNull();
    expect(parseAudit('{"foo":"bar"}')).toBeNull();
  });

  it("adds a low-severity flag when weekly moves under-allocate operational surplus", () => {
    const raw = JSON.stringify({
      headerCard: { status: "GREEN" },
      healthScore: { score: 88, grade: "B+", trend: "up", summary: "Solid." },
      dashboardCard: [{ category: "Checking", amount: "$4,600.00", status: "Protected" }],
      weeklyMoves: ["Route $50 to debt this week."],
      alertsCard: [],
      nextAction: "Act now.",
      radar: [],
      longRangeRadar: [],
      milestones: [],
      investments: {},
    });

    const parsed = validateParsedAuditConsistency(parseAudit(raw), { operationalSurplus: 175 });
    expect(parsed.auditFlags).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: "weekly-moves-underallocated", severity: "low" }),
      ])
    );
    expect(parsed.consistency.weeklyMoveDollarTotal).toBe(50);
    expect(parsed.consistency.operationalAllocationTotal).toBe(50);
    expect(parsed.consistency.expectedOperationalSurplus).toBe(175);
  });

  it("repairs open-surplus hold-steady audits into concrete allocation moves", () => {
    const raw = JSON.stringify({
      headerCard: { status: "GREEN" },
      healthScore: { score: 100, grade: "A+", trend: "up", summary: "Strong." },
      dashboardCard: [
        { category: "Checking", amount: "$3,400.00", status: "Protected" },
        { category: "Available", amount: "$2,175.00", status: "Deploy" },
      ],
      weeklyMoves: ["Hold the line until the next audit refresh."],
      alertsCard: [],
      nextAction: "Hold the line until the next audit refresh.",
      radar: [],
      longRangeRadar: [],
      milestones: [],
      investments: { gateStatus: "Open" },
    });

    const parsed = validateParsedAuditConsistency(parseAudit(raw), {
      nativeScore: 100,
      nativeRiskFlags: [],
      operationalSurplus: 2175,
      formData: {
        date: "2026-04-20",
        checking: "3400",
        savings: "0",
        roth: "12500",
        debts: [],
      },
      financialConfig: {
        weeklySpendAllowance: 525,
        emergencyFloor: 700,
        investmentRoth: 12500,
      },
      cards: [],
      renewals: [],
      computedStrategy: {
        operationalSurplus: 2175,
        debtStrategy: { target: null, amount: 0 },
        auditSignals: { debt: { total: 0 } },
      },
      investmentAnchors: { balance: 12500, asOf: "2026-04-20", gateStatus: "Open" },
    });

    expect(parsed.structured.nextAction.title).toBe("Fund Roth IRA.");
    expect(parsed.structured.nextAction.detail).toBe("Send $2,175.00 from Checking to Roth IRA.");
    expect(parsed.structured.nextAction.amount).toBe("$2,175.00");
    expect(parsed.sections.nextAction).toContain("Fund Roth IRA.\nSend $2,175.00 from Checking to Roth IRA.");
    expect(parsed.sections.nextAction).not.toContain("Fund Roth IRA Send");
    expect(parsed.weeklyMoves[0]).toContain("$2,175.00");
    expect(parsed.consistency.deterministicPlanReanchored).toBe(true);
  });

  it("preserves an explicit AI next action when surplus exists without protection pressure", () => {
    const raw = JSON.stringify({
      headerCard: { status: "GREEN", details: ["Cash floor protected"] },
      healthScore: {
        score: 86,
        grade: "B",
        trend: "up",
        summary: "Strong cash coverage with one clear debt-priority move.",
        narrative: "Cash protection is intact. Your clearest next step is to route surplus cash to high-interest debt.",
      },
      dashboardCard: [
        { category: "Checking", amount: "$4,600.00", status: "Protected" },
        { category: "Vault", amount: "$2,100.00", status: "On track" },
        { category: "Pending", amount: "$225.00", status: "Upcoming" },
        { category: "Debts", amount: "$1,450.00", status: "Pay down" },
        { category: "Available", amount: "$1,325.00", status: "SURPLUS" },
      ],
      weeklyMoves: [
        "Route $300 to Chase Freedom this week.",
        "Hold checking above $900 until next payday.",
      ],
      alertsCard: ["Protect your floor before discretionary spending."],
      nextAction: "Route $300 to Chase Freedom this week and keep checking above $900.",
      radar: [],
      longRangeRadar: [],
      milestones: ["Emergency reserve is over halfway funded."],
      investments: {
        balance: "$12,400.00",
        asOf: "2026-03-13",
        gateStatus: "Open",
        cryptoValue: null,
        netWorth: "$19,200.00",
      },
    });

    const parsed = validateParsedAuditConsistency(parseAudit(raw), {
      nativeScore: 86,
      nativeRiskFlags: [],
      operationalSurplus: 1325,
      formData: {
        date: "2026-03-13",
        checking: "4600",
        savings: "2100",
        debts: [],
        notes: "E2E audit coverage",
      },
      renewals: [],
      cards: [],
      computedStrategy: {
        operationalSurplus: 1325,
        debtStrategy: { target: "Chase Freedom", amount: 300 },
        auditSignals: { debt: { total: 1450 } },
      },
      investmentAnchors: { balance: 12400, asOf: "2026-03-13", gateStatus: "Open", netWorth: 19200 },
    });

    expect(parsed.structured.nextAction.detail).toBe("Route $300 to Chase Freedom this week and keep checking above $900.");
    expect(parsed.weeklyMoves[0]).toBe("Route $300 to Chase Freedom this week.");
    expect(parsed.consistency.deterministicPlanReanchored).not.toBe(true);
  });

  it("logs non-canonical dashboard categories instead of silently dropping them", async () => {
    const { log } = await import("./logger.js");
    const warnSpy = vi.spyOn(log, "warn").mockImplementation(() => {});
    const raw = JSON.stringify({
      headerCard: { status: "GREEN" },
      healthScore: { score: 88, grade: "B+", trend: "up", summary: "Solid." },
      dashboardCard: [
        { category: "Checking", amount: "$4,600.00", status: "Protected" },
        { category: "Cash Buffer", amount: "$900.00", status: "Unknown" },
      ],
      weeklyMoves: ["Move 1"],
      alertsCard: [],
      nextAction: "Act now.",
      radar: [],
      longRangeRadar: [],
      milestones: [],
      investments: {},
    });

    const parsed = validateParsedAuditConsistency(parseAudit(raw));
    expect(parsed.consistency.nonCanonicalDashboardCategories).toEqual(["Cash Buffer"]);
    expect(warnSpy).toHaveBeenCalledWith(
      "audit",
      "Non-canonical dashboard categories detected",
      { categories: "Cash Buffer" }
    );
    warnSpy.mockRestore();
  });

  it("re-anchors materially wrong health scores to the deterministic native score", () => {
    const raw = JSON.stringify({
      headerCard: { status: "GREEN" },
      healthScore: { score: 95, grade: "A", trend: "up", summary: "Excellent." },
      dashboardCard: [{ category: "Checking", amount: "$4,600.00", status: "Protected" }],
      weeklyMoves: ["Move 1"],
      alertsCard: [],
      nextAction: "Act now.",
      radar: [],
      longRangeRadar: [],
      milestones: [],
      investments: {},
    });

    const parsed = validateParsedAuditConsistency(parseAudit(raw), {
      nativeScore: 68,
      nativeRiskFlags: ["transfer-needed"],
    });

    expect(parsed.healthScore.score).toBe(68);
    expect(parsed.healthScore.grade).toBe("D+");
    expect(parsed.status).toBe("RED");
    expect(parsed.auditFlags).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: "health-score-reanchored-to-native", severity: "medium" }),
        expect.objectContaining({ code: "status-corrected-to-native-risk", severity: "medium" }),
      ])
    );
    expect(parsed.consistency.nativeScoreAnchor).toBe(68);
    expect(parsed.consistency.scoreAnchoredToNative).toBe(true);
  });

  it("re-anchors when the model drifts by more than 8 points from native score", () => {
    const raw = JSON.stringify({
      headerCard: { status: "GREEN" },
      healthScore: { score: 89, grade: "B+", trend: "up", summary: "Good." },
      dashboardCard: [{ category: "Checking", amount: "$4,600.00", status: "Protected" }],
      weeklyMoves: ["Move 1"],
      alertsCard: [],
      nextAction: "Act now.",
      radar: [],
      longRangeRadar: [],
      milestones: [],
      investments: {},
    });

    const parsed = validateParsedAuditConsistency(parseAudit(raw), {
      nativeScore: 80,
      nativeRiskFlags: [],
    });

    expect(parsed.healthScore.score).toBe(80);
    expect(parsed.consistency.scoreAnchoredToNative).toBe(true);
  });

  it("treats critical promo expiry as a red-status native risk", () => {
    const raw = JSON.stringify({
      headerCard: { status: "GREEN" },
      healthScore: { score: 82, grade: "B-", trend: "up", summary: "Solid." },
      dashboardCard: [{ category: "Checking", amount: "$4,600.00", status: "Protected" }],
      weeklyMoves: ["Move 1"],
      alertsCard: [],
      nextAction: "Act now.",
      radar: [],
      longRangeRadar: [],
      milestones: [],
      investments: {},
    });

    const parsed = validateParsedAuditConsistency(parseAudit(raw), {
      nativeScore: 82,
      nativeRiskFlags: ["critical-promo-expiry"],
    });

    expect(parsed.status).toBe("RED");
    expect(parsed.auditFlags).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: "status-corrected-to-native-risk", severity: "medium" }),
      ])
    );
  });

  it("repairs generic debt paydown output when near-term cash obligations still dominate", () => {
    const raw = JSON.stringify({
      headerCard: { status: "YELLOW", title: "Watch cash flow", subtitle: "Near-term pressure", confidence: "medium" },
      healthScore: { score: 76, grade: "C+", trend: "flat", summary: "Mixed picture." },
      dashboardCard: [
        { category: "Checking", amount: "$783.56", status: "ok" },
        { category: "Vault", amount: "$2,155.39", status: "ok" },
        { category: "Pending", amount: "$0.00", status: "ok" },
        { category: "Debts", amount: "$3,753.96", status: "warn" },
        { category: "Available", amount: "$331.31", status: "ok" },
      ],
      weeklyMoves: [
        {
          title: "Route $150 to CREDIT CARD 1",
          detail: "Pay down your highest interest credit card debt.",
          amount: "$150.00",
          priority: "required",
        },
        {
          title: "Consider contributing to Roth IRA",
          detail: "Use extra cash to increase long-term investing.",
          amount: "$150.00",
          priority: "optional",
        },
      ],
      alertsCard: [],
      nextAction: {
        title: "Route $150 to CREDIT CARD 1",
        detail: "Pay down your highest interest credit card debt.",
        amount: "$150.00",
      },
      radar: [],
      longRangeRadar: [],
      milestones: [],
      investments: { balance: "$5,809.31", asOf: "2026-03-29", gateStatus: "open", netWorth: "$4,994.30", cryptoValue: null },
    });

    const parsed = validateParsedAuditConsistency(parseAudit(raw), {
      nativeScore: 76,
      nativeRiskFlags: [],
      operationalSurplus: 331.31,
      cards: [{ id: "delta", name: "Delta Gold Business Card", balance: 3720.27, apr: 28.49 }],
      formData: {
        date: "2026-03-29",
        checking: "783.56",
        savings: "2155.39",
        debts: [{ name: "Delta Gold Business Card", balance: "3720.27" }],
      },
      renewals: [
        { name: "San Francisco Trip", amount: "750", nextDue: "2026-04-01", chargedTo: "Checking" },
        { name: "Vape Bulk Order", amount: "188", nextDue: "2026-04-02", chargedTo: "360 Performance Savings" },
      ],
      computedStrategy: {
        operationalSurplus: 331.31,
        debtStrategy: { target: "Delta Gold Business Card", amount: 150 },
      },
      investmentAnchors: { balance: 5809.31, asOf: "2026-03-29", gateStatus: null, netWorth: 4994.3 },
    });

    expect(parsed.structured.nextAction.title).toBe("Protect near-term obligations.");
    expect(parsed.structured.nextAction.detail).toContain("San Francisco Trip");
    expect(parsed.investments.gateStatus).toContain("Guarded");
    expect(parsed.weeklyMoves[0]).toContain("San Francisco Trip");
  });

  it("replaces generic debt labels with explicit debt targets when debt paydown remains valid", () => {
    const raw = JSON.stringify({
      headerCard: { status: "GREEN", title: "On track", subtitle: "Plenty of cash", confidence: "high" },
      healthScore: { score: 84, grade: "B", trend: "up", summary: "Good." },
      dashboardCard: [
        { category: "Checking", amount: "$4,500.00", status: "ok" },
        { category: "Vault", amount: "$5,000.00", status: "ok" },
        { category: "Pending", amount: "$0.00", status: "ok" },
        { category: "Debts", amount: "$1,000.00", status: "warn" },
        { category: "Available", amount: "$1,250.00", status: "ok" },
      ],
      weeklyMoves: [
        {
          title: "Pay priority debt",
          detail: "Route $250 to CREDIT CARD 1 this week.",
          amount: "$250.00",
          priority: "required",
        },
      ],
      alertsCard: [],
      nextAction: {
        title: "Route $250 to CREDIT CARD 1",
        detail: "Pay down your highest interest credit card debt.",
        amount: "$250.00",
      },
      radar: [],
      longRangeRadar: [],
      milestones: [],
      investments: { balance: "$5,809.31", asOf: "2026-03-29", gateStatus: "guarded", netWorth: "$4,994.30", cryptoValue: null },
    });

    const parsed = validateParsedAuditConsistency(parseAudit(raw), {
      nativeScore: 84,
      nativeRiskFlags: [],
      operationalSurplus: 1250,
      cards: [{ id: "delta", name: "Delta Gold Business Card", balance: 1000, apr: 28.49 }],
      formData: {
        date: "2026-03-29",
        checking: "4500",
        savings: "5000",
        debts: [{ name: "Delta Gold Business Card", balance: "1000" }],
      },
      renewals: [],
      computedStrategy: {
        operationalSurplus: 1250,
        debtStrategy: { target: "Delta Gold Business Card", amount: 250 },
      },
      investmentAnchors: { balance: 5809.31, asOf: "2026-03-29", gateStatus: "Guarded. Safety first.", netWorth: 4994.3 },
    });

    expect(parsed.structured.nextAction.title).toContain("Delta Gold Business");
    expect(parsed.structured.nextAction.detail).toContain("Delta Gold Business");
    expect(parsed.weeklyMoves[0]).toContain("Delta Gold Business");
  });

  it("adds promo-expiry language and the explicit full debt target when a promo sprint is re-anchored", () => {
    const raw = JSON.stringify({
      headerCard: { status: "YELLOW", title: "Promo cliff", subtitle: "Use the surplus well", confidence: "medium" },
      healthScore: { score: 78, grade: "C+", trend: "flat", summary: "Promo timing matters." },
      dashboardCard: [
        { category: "Checking", amount: "$5,400.00", status: "ok" },
        { category: "Vault", amount: "$4,600.00", status: "ok" },
        { category: "Pending", amount: "$189.22", status: "watch" },
        { category: "Debts", amount: "$4,250.00", status: "warn" },
        { category: "Available", amount: "$3,880.00", status: "ok" },
      ],
      weeklyMoves: [
        { title: "Use extra cash", detail: "Pay down your highest interest credit card debt.", amount: "$2,400.00", priority: "required" },
      ],
      alertsCard: [],
      nextAction: {
        title: "Review the week",
        detail: "Route the current surplus to the best debt option.",
        amount: "$3,880.00",
      },
      radar: [],
      longRangeRadar: [],
      milestones: [],
      investments: { balance: "$14,000.00", asOf: "2026-04-17", gateStatus: "guarded", netWorth: "$14,000.00", cryptoValue: null },
    });

    const parsed = validateParsedAuditConsistency(parseAudit(raw), {
      nativeScore: 78,
      nativeRiskFlags: ["critical-promo-expiry"],
      operationalSurplus: 3880,
      cards: [
        { id: "venture", name: "Venture Rewards", balance: 1850, apr: 29.99 },
        { id: "delta", name: "Delta SkyMiles Gold Business American Express Card", balance: 2400, apr: 0, hasPromoApr: true, promoAprExp: "2026-05-12" },
      ],
      formData: {
        date: "2026-04-17",
        checking: "5400",
        savings: "4600",
        debts: [
          { name: "Venture Rewards", balance: "1850" },
          { name: "Delta SkyMiles Gold Business American Express Card", balance: "2400" },
        ],
      },
      renewals: [{ name: "Phone", amount: "95", nextDue: "2026-04-25", chargedTo: "Checking" }],
      computedStrategy: {
        operationalSurplus: 3880,
        debtStrategy: {
          target: "Delta SkyMiles Gold Business American Express Card",
          amount: 2400,
          method: "promo-sprint",
        },
      },
      investmentAnchors: { balance: 14000, asOf: "2026-04-17", gateStatus: "Guarded. Safety first.", netWorth: 14000 },
    });

    const visibleMoves = parsed.structured.weeklyMoves.map((move) => `${move.title} ${move.detail}`).join(" ");
    expect(visibleMoves).toContain("Delta SkyMiles Gold Business American Express Card");
    expect(visibleMoves.toLowerCase()).toContain("promo expiry");
  });

  it("acknowledges deliberate checking overrides when the audit diverges from live balances", () => {
    const raw = JSON.stringify({
      headerCard: { status: "GREEN", title: "Mixed sources", subtitle: "Override active", confidence: "medium" },
      healthScore: { score: 88, grade: "B+", trend: "flat", summary: "Healthy enough." },
      dashboardCard: [
        { category: "Checking", amount: "$1,850.00", status: "ok" },
        { category: "Vault", amount: "$3,600.00", status: "ok" },
        { category: "Pending", amount: "$250.00", status: "watch" },
        { category: "Debts", amount: "$510.00", status: "warn" },
        { category: "Available", amount: "$535.00", status: "ok" },
      ],
      weeklyMoves: [
        { title: "Stay flexible", detail: "Keep cash ready for the week.", amount: "$535.00", priority: "required" },
      ],
      alertsCard: [],
      nextAction: {
        title: "Protect the week",
        detail: "Keep enough cash for the next bills.",
        amount: "$535.00",
      },
      radar: [],
      longRangeRadar: [],
      milestones: [],
      investments: { balance: "$17,600.00", asOf: "2026-04-17", gateStatus: "guarded", netWorth: "$17,600.00", cryptoValue: null },
    });

    const parsed = validateParsedAuditConsistency(parseAudit(raw), {
      nativeScore: 88,
      nativeRiskFlags: [],
      operationalSurplus: 535,
      cards: [{ id: "freedom", name: "Chase Freedom Flex", balance: 510, apr: 24.99 }],
      formData: {
        date: "2026-04-17",
        checking: "1850",
        savings: "3600",
        debts: [{ name: "Chase Freedom Flex", balance: "510" }],
        notes: "The checking override is deliberate because a reimbursement is pending.",
        cashSummary: {
          checkingOverride: true,
          savingsOverride: false,
        },
      },
      renewals: [{ name: "HOA", amount: "240", nextDue: "2026-04-19", chargedTo: "Checking" }],
      computedStrategy: {
        operationalSurplus: 535,
        debtStrategy: { target: "Chase Freedom Flex", amount: 510, method: "avalanche" },
      },
      investmentAnchors: { balance: 17600, asOf: "2026-04-17", gateStatus: "Guarded. Safety first.", netWorth: 17600 },
    });

    expect(parsed.structured.nextAction.detail.toLowerCase()).toContain("override");
    expect(parsed.structured.nextAction.detail.toLowerCase()).toContain("reimbursement");
  });

  it("treats open-like investment gate labels as open when re-anchoring the weekly plan", () => {
    const raw = JSON.stringify({
      headerCard: { status: "GREEN", title: "Invest", subtitle: "Cash is open", confidence: "high" },
      healthScore: { score: 98, grade: "A", trend: "up", summary: "Strong." },
      dashboardCard: [
        { category: "Checking", amount: "$9,200.00", status: "ok" },
        { category: "Vault", amount: "$16,000.00", status: "ok" },
        { category: "Pending", amount: "$88.10", status: "watch" },
        { category: "Debts", amount: "$0.00", status: "clear" },
        { category: "Available", amount: "$7,350.00", status: "ok" },
      ],
      weeklyMoves: [
        { title: "Hold cash", detail: "Keep the remainder in Vault.", amount: "$7,350.00", priority: "optional" },
      ],
      alertsCard: [],
      nextAction: {
        title: "Protect obligations",
        detail: "Protect the next bill first.",
        amount: "$7,350.00",
      },
      radar: [],
      longRangeRadar: [],
      milestones: [],
      investments: { balance: "$90,700.00", asOf: "2026-04-17", gateStatus: "Roth open, floor protected", netWorth: "$90,700.00", cryptoValue: null },
    });

    const parsed = validateParsedAuditConsistency(parseAudit(raw), {
      nativeScore: 98,
      nativeRiskFlags: [],
      operationalSurplus: 7350,
      cards: [],
      formData: {
        date: "2026-04-17",
        checking: "9200",
        savings: "16000",
        roth: "22200",
        brokerage: "14500",
        k401Balance: "54000",
      },
      renewals: [{ name: "Rent", amount: "2100", nextDue: "2026-05-01", chargedTo: "Checking" }],
      financialConfig: {
        weeklySpendAllowance: 650,
        emergencyFloor: 1200,
        investmentRoth: 22200,
        investmentBrokerage: 14500,
        k401Balance: 54000,
      },
      computedStrategy: {
        operationalSurplus: 7350,
        debtStrategy: { target: "", amount: 0, method: "" },
      },
      investmentAnchors: { balance: 90700, asOf: "2026-04-17", gateStatus: "Roth open, floor protected", netWorth: 90700 },
    });

    const visibleMoves = parsed.structured.weeklyMoves.map((move) => `${move.title} ${move.detail}`).join(" ");
    expect(parsed.investments.gateStatus).toBe("Open");
    expect(visibleMoves).toContain("Roth IRA");
  });

  it("maps unlocked contribution labels to an open investment gate", () => {
    const raw = JSON.stringify({
      headerCard: { status: "GREEN", title: "Invest", subtitle: "Cash is open", confidence: "high" },
      healthScore: { score: 98, grade: "A", trend: "up", summary: "Strong." },
      dashboardCard: [
        { category: "Checking", amount: "$9,200.00", status: "ok" },
        { category: "Vault", amount: "$16,000.00", status: "ok" },
        { category: "Pending", amount: "$0.00", status: "clear" },
        { category: "Debts", amount: "$0.00", status: "clear" },
        { category: "Available", amount: "$7,350.00", status: "ok" },
      ],
      weeklyMoves: [],
      alertsCard: [],
      nextAction: {
        title: "Fund Roth",
        detail: "Contribute to Roth IRA.",
        amount: "$7,350.00",
      },
      radar: [],
      longRangeRadar: [],
      milestones: [],
      investments: { balance: "$90,700.00", asOf: "2026-04-17", gateStatus: "Roth contributions unlocked", netWorth: "$90,700.00", cryptoValue: null },
    });

    const parsed = validateParsedAuditConsistency(parseAudit(raw), {
      nativeScore: 98,
      nativeRiskFlags: [],
      operationalSurplus: 7350,
      cards: [],
      formData: {
        date: "2026-04-17",
        checking: "9200",
        savings: "16000",
        roth: "22200",
        brokerage: "14500",
        k401Balance: "54000",
      },
      renewals: [],
      financialConfig: {
        weeklySpendAllowance: 650,
        emergencyFloor: 1200,
      },
      computedStrategy: {
        operationalSurplus: 7350,
        debtStrategy: { target: "", amount: 0, method: "" },
      },
      investmentAnchors: { balance: 90700, asOf: "2026-04-17", gateStatus: "Roth contributions unlocked", netWorth: 90700 },
    });

    expect(parsed.investments.gateStatus).toBe("Open");
  });

  it("maps allowed contribution labels to an open investment gate", () => {
    const raw = JSON.stringify({
      headerCard: { status: "GREEN", title: "Invest", subtitle: "Cash is open", confidence: "high" },
      healthScore: { score: 98, grade: "A", trend: "up", summary: "Strong." },
      dashboardCard: [
        { category: "Checking", amount: "$9,200.00", status: "ok" },
        { category: "Vault", amount: "$16,000.00", status: "ok" },
        { category: "Pending", amount: "$0.00", status: "clear" },
        { category: "Debts", amount: "$0.00", status: "clear" },
        { category: "Available", amount: "$7,350.00", status: "ok" },
      ],
      weeklyMoves: [],
      alertsCard: [],
      nextAction: {
        title: "Fund Roth",
        detail: "Contribute to Roth IRA.",
        amount: "$7,350.00",
      },
      radar: [],
      longRangeRadar: [],
      milestones: [],
      investments: { balance: "$90,700.00", asOf: "2026-04-17", gateStatus: "Roth contributions allowed (no debt, floor protected)", netWorth: "$90,700.00", cryptoValue: null },
    });

    const parsed = validateParsedAuditConsistency(parseAudit(raw), {
      nativeScore: 98,
      nativeRiskFlags: [],
      operationalSurplus: 7350,
      cards: [],
      formData: {
        date: "2026-04-17",
        checking: "9200",
        savings: "16000",
      },
      renewals: [],
      financialConfig: {
        weeklySpendAllowance: 650,
        emergencyFloor: 1200,
      },
      computedStrategy: {
        operationalSurplus: 7350,
        debtStrategy: { target: "", amount: 0, method: "" },
      },
      investmentAnchors: {
        balance: 90700,
        asOf: "2026-04-17",
        gateStatus: "Roth contributions allowed (no debt, floor protected)",
        netWorth: 90700,
      },
    });

    expect(parsed.investments.gateStatus).toBe("Open");
  });

  it("maps permitted contribution labels to an open investment gate", () => {
    const raw = JSON.stringify({
      headerCard: { status: "GREEN", title: "Invest", subtitle: "Cash is open", confidence: "high" },
      healthScore: { score: 98, grade: "A", trend: "up", summary: "Strong." },
      dashboardCard: [
        { category: "Checking", amount: "$9,200.00", status: "ok" },
        { category: "Vault", amount: "$16,000.00", status: "ok" },
        { category: "Pending", amount: "$0.00", status: "clear" },
        { category: "Debts", amount: "$0.00", status: "clear" },
        { category: "Available", amount: "$7,350.00", status: "ok" },
      ],
      weeklyMoves: [],
      alertsCard: [],
      nextAction: {
        title: "Fund Roth",
        detail: "Contribute to Roth IRA.",
        amount: "$7,350.00",
      },
      radar: [],
      longRangeRadar: [],
      milestones: [],
      investments: { balance: "$90,700.00", asOf: "2026-04-17", gateStatus: "Roth contributions permitted (no debt, floor protected)", netWorth: "$90,700.00", cryptoValue: null },
    });

    const parsed = validateParsedAuditConsistency(parseAudit(raw), {
      nativeScore: 98,
      nativeRiskFlags: [],
      operationalSurplus: 7350,
      cards: [],
      formData: {
        date: "2026-04-17",
        checking: "9200",
        savings: "16000",
      },
      renewals: [],
      financialConfig: {
        weeklySpendAllowance: 650,
        emergencyFloor: 1200,
      },
      computedStrategy: {
        operationalSurplus: 7350,
        debtStrategy: { target: "", amount: 0, method: "" },
      },
      investmentAnchors: {
        balance: 90700,
        asOf: "2026-04-17",
        gateStatus: "Roth contributions permitted (no debt, floor protected)",
        netWorth: 90700,
      },
    });

    expect(parsed.investments.gateStatus).toBe("Open");
  });

  it("backfills native risk flags into visible alerts when the model omits them", () => {
    const raw = JSON.stringify({
      headerCard: { status: "RED", title: "Protect cash", subtitle: "Cash is tight", confidence: "medium" },
      healthScore: { score: 34, grade: "F", trend: "down", summary: "Cash is under pressure." },
      dashboardCard: [
        { category: "Checking", amount: "$398.06", status: "low" },
        { category: "Vault", amount: "$132.86", status: "low" },
        { category: "Pending", amount: "$45.27", status: "watch" },
        { category: "Debts", amount: "$10,839.00", status: "high" },
        { category: "Available", amount: "$0.00", status: "protected" },
      ],
      weeklyMoves: [
        { title: "Protect obligations", detail: "Cover Acura first.", amount: "$663.78", priority: "required" },
      ],
      alertsCard: ["Protect the next bills first."],
      nextAction: {
        title: "Protect obligations",
        detail: "Cover Acura and Geico first.",
        amount: "$663.78",
      },
      radar: [],
      longRangeRadar: [],
      milestones: [],
      investments: { balance: "$6,360.71", asOf: "2026-04-17", gateStatus: "Guarded. Safety first.", netWorth: "$-10,308.08", cryptoValue: null },
    });

    const parsed = validateParsedAuditConsistency(parseAudit(raw), {
      nativeScore: 34,
      nativeRiskFlags: ["transfer-needed", "floor-breach-risk", "promo-expiry"],
      operationalSurplus: 0,
      cards: [],
      formData: {
        date: "2026-04-17",
        checking: "398.06",
        savings: "132.86",
      },
      renewals: [],
      financialConfig: {
        weeklySpendAllowance: 275,
        emergencyFloor: 600,
      },
      computedStrategy: {
        operationalSurplus: 0,
        debtStrategy: { target: "", amount: 0, method: "" },
        auditSignals: {
          riskFlags: ["transfer-needed", "floor-breach-risk", "promo-expiry"],
        },
      },
    });

    expect(parsed.alertsCard.join(" ")).toContain("Transfer Needed");
    expect(parsed.sections.alerts).toContain("Primary risk:");
    expect(parsed.auditFlags.map((flag) => flag.code)).toContain("native-risk-flags-backfilled");
  });

  it("replaces generic spending-review next actions when notes earmark funds toward a named debt", () => {
    const raw = JSON.stringify({
      headerCard: { status: "RED", title: "Cash stress", subtitle: "Checking is tight", confidence: "medium" },
      healthScore: { score: 74, grade: "C", trend: "flat", summary: "Checking is tight." },
      dashboardCard: [
        { category: "Checking", amount: "$300.56", status: "low" },
        { category: "Vault", amount: "$2,155.39", status: "ok" },
        { category: "Pending", amount: "$0.00", status: "ok" },
        { category: "Debts", amount: "$2,418.96", status: "high" },
        { category: "Available", amount: "$0.00", status: "action required" },
      ],
      weeklyMoves: [
        {
          title: "Review Spending",
          detail: "Analyze recent spending to identify areas for reduction.",
          priority: "required",
        },
      ],
      alertsCard: [],
      nextAction: {
        title: "Review Spending",
        detail: "Analyze recent spending to identify areas for reduction.",
        amount: null,
      },
      radar: [],
      longRangeRadar: [],
      milestones: [],
      investments: { balance: "$5,809.31", asOf: "2026-03-29", gateStatus: "open", netWorth: "$4,994.30", cryptoValue: null },
    });

    const parsed = validateParsedAuditConsistency(parseAudit(raw), {
      nativeScore: 74,
      nativeRiskFlags: ["floor-breach-risk"],
      operationalSurplus: 0,
      cards: [{ id: "amex-blue", name: "Blue Cash Everyday", balance: 2385, apr: 28.49, institution: "American Express" }],
      formData: {
        date: "2026-03-29",
        checking: "300.56",
        savings: "2155.39",
        debts: [{ cardId: "amex-blue", name: "Blue Cash Everyday", balance: "2385" }],
        notes: "I have $1850 in assets to be paid towards Amex.",
      },
      renewals: [],
      computedStrategy: {
        operationalSurplus: 0,
        requiredTransfer: 0,
        debtStrategy: { target: "Blue Cash Everyday", amount: 0 },
        auditSignals: { debt: { total: 2418.96 } },
      },
      investmentAnchors: { balance: 5809.31, asOf: "2026-03-29", gateStatus: "Guarded. Safety first.", netWorth: 4994.3 },
    });

    expect(parsed.structured.nextAction.title).toContain("Blue Cash Everyday");
    expect(parsed.structured.nextAction.detail).toContain("earmarked");
    expect(parsed.structured.nextAction.detail).toContain("protected obligations are covered");
  });

  it("backfills missing next action and move plan when the model returns a thin briefing shell", () => {
    const raw = JSON.stringify({
      headerCard: { status: "RED", title: "Cash stress", subtitle: "Checking is tight", confidence: "medium" },
      healthScore: { score: 74, grade: "C", trend: "flat", summary: "Checking is tight." },
      dashboardCard: [
        { category: "Checking", amount: "$300.00", status: "tracked" },
        { category: "Vault", amount: "$2,155.39", status: "tracked" },
        { category: "Pending", amount: "$0.00", status: "clear" },
        { category: "Debts", amount: "$2,463.19", status: "tracked" },
        { category: "Available", amount: "$0.00", status: "protected" },
      ],
      weeklyMoves: [],
      alertsCard: [],
      nextAction: { title: "", detail: "", amount: null },
      radar: [],
      longRangeRadar: [],
      milestones: [],
      investments: { balance: "$6,356.64", asOf: "2026-03-29", gateStatus: "open", netWorth: "$0.00", cryptoValue: null },
    });

    const parsed = validateParsedAuditConsistency(parseAudit(raw), {
      nativeScore: 74,
      nativeRiskFlags: ["transfer-needed", "floor-breach-risk"],
      operationalSurplus: 0,
      formData: {
        date: "2026-03-29",
        checking: "300",
        savings: "2155.39",
      },
      renewals: [{ name: "San Francisco Trip", amount: "750", nextDue: "2026-04-02", chargedTo: "Checking" }],
      computedStrategy: {
        operationalSurplus: 0,
        requiredTransfer: 0,
        debtStrategy: { target: "Blue Cash Everyday", amount: 150 },
      },
      investmentAnchors: { balance: 6356.64, asOf: "2026-03-29", gateStatus: null, netWorth: 0 },
    });

    expect(parsed.structured.nextAction.title).toBe("Protect near-term obligations.");
    expect(parsed.sections.nextAction).toContain("Protect near-term obligations");
    expect(parsed.moveItems.length).toBeGreaterThan(0);
    expect(parsed.weeklyMoves[0]).toContain("San Francisco Trip");
  });

  it("returns null for missing headerCard", () => {
    expect(parseAudit(JSON.stringify({ weeklyMoves: [] }))).toBeNull();
  });

  it("renders degraded audit state when full parsing is unavailable", () => {
    expect(parseAudit("definitely not json")).toBeNull();

    const degradedParsed = buildDegradedParsedAudit({
      reason: "Model narrative did not return. This briefing uses native cash math.",
      retryAttempted: true,
      computedStrategy: {
        operationalSurplus: 125,
        requiredTransfer: 0,
        debtStrategy: { target: "Chase Freedom", amount: 125 },
        auditSignals: {
          nativeScore: { score: 72, grade: "C-" },
          debt: { total: 1450 },
          riskFlags: ["thin-emergency-fund", "elevated-utilization"],
        },
      },
      financialConfig: {
        weeklySpendAllowance: 500,
        emergencyFloor: 400,
      },
      formData: {
        date: "2026-03-13",
        checking: 2100,
        savings: 1200,
      },
      renewals: [],
      cards: [],
      personalRules: "",
    });

    const markup = renderToStaticMarkup(
      React.createElement(ResultsView, {
        audit: {
          date: "2026-03-13",
          ts: "2026-03-13T12:00:00.000Z",
          form: { date: "2026-03-13" },
          parsed: degradedParsed,
          isTest: false,
          moveChecks: {},
        },
        moveChecks: {},
        onToggleMove: () => {},
      })
    );

    expect(markup).toContain("Model narrative did not return");
    expect(markup).toContain("Native cash math");
    expect(markup).toContain("SAFETY STATE");
  });

  it("derives Findings header severity from structured alert levels", () => {
    const buildParsed = (alertsCard) => parseAudit(JSON.stringify({
      headerCard: { title: "Weekly Briefing", subtitle: "Checked", status: "GREEN", confidence: "high" },
      healthScore: { score: 89, grade: "B+", trend: "up", summary: "Improving." },
      dashboardCard: [
        { category: "Checking", amount: "$3,000.00", status: "Tracked" },
        { category: "Vault", amount: "$4,000.00", status: "Tracked" },
        { category: "Pending", amount: "$0.00", status: "Clear" },
        { category: "Debts", amount: "$0.00", status: "Clear" },
        { category: "Available", amount: "$900.00", status: "Open" },
      ],
      weeklyMoves: [{ title: "Keep the floor intact.", detail: "Hold cash above the floor.", amount: "$900.00" }],
      nextAction: { title: "Keep the floor intact.", detail: "Hold cash above the floor.", amount: "$900.00" },
      alertsCard,
    }));
    const renderAudit = (alertsCard) => renderToStaticMarkup(
      React.createElement(ResultsView, {
        audit: {
          date: "2026-05-17",
          ts: `2026-05-17T12:00:00.000Z-${JSON.stringify(alertsCard).length}`,
          form: { date: "2026-05-17" },
          parsed: buildParsed(alertsCard),
          isTest: false,
          moveChecks: {},
        },
        moveChecks: {},
        onToggleMove: () => {},
      })
    );

    expect(renderAudit([{ level: "info", title: "Floor covered", detail: "No cash gap." }])).toContain("Healthy signals to keep");
    const warningMarkup = renderAudit([{ level: "warn", title: "Reserve below target", detail: "Keep building." }]);
    expect(warningMarkup).toContain("Watch items need review");
    expect(warningMarkup).not.toContain("Alert Detail");
    expect(warningMarkup).toContain("data-results-section-heading");
    expect(renderAudit([{ level: "critical", title: "Floor breach", detail: "Cash is below the protected floor." }])).toContain("Critical alerts need review");
  });

  it("classifies Phase 7 degraded fallback archetypes with doctrine parity", () => {
    const build = (overrides = {}) => buildDegradedParsedAudit({
      computedStrategy: {
        operationalSurplus: 0,
        timeCriticalAmount: 0,
        auditSignals: {
          nativeScore: { score: 70, grade: "C-" },
          debt: { total: 0 },
          emergencyFund: { target: 12000 },
          riskFlags: [],
        },
        ...(overrides.computedStrategy || {}),
      },
      financialConfig: {
        emergencyFloor: 1000,
        incomeSources: [{ name: "Income", amount: 5000, frequency: "monthly", type: "w2" }],
        ...(overrides.financialConfig || {}),
      },
      formData: {
        date: "2026-05-14",
        checking: 1000,
        savings: 0,
        ...(overrides.formData || {}),
      },
      cards: overrides.cards || [],
      personalRules: overrides.personalRules || "",
      renewals: [],
    });

    const gigNoFloor = build({
      computedStrategy: {
        operationalSurplus: 1100,
        timeCriticalAmount: 3100,
        auditSignals: { nativeScore: { score: 58, grade: "D" }, debt: { total: 0 }, emergencyFund: { target: 37200 }, riskFlags: [] },
      },
      financialConfig: {
        emergencyFloor: 3100,
        emergencyReserveTarget: 37200,
        incomeType: "irregular",
        monthlyVariancePct: 35,
        incomeSources: [{ name: "Gig", amount: 4200, frequency: "monthly", type: "gig" }],
      },
      formData: { checking: 180, savings: 0 },
    });
    expect(gigNoFloor).toMatchObject({
      financialStage: "stabilize",
      incomeStability: "irregular",
      debtMethod: "none",
      compactState: { investing: { gate: "open", matchAvailable: false } },
    });

    const matchExceptionDebt = build({
      computedStrategy: {
        operationalSurplus: 6300,
        timeCriticalAmount: 5200,
        auditSignals: { nativeScore: { score: 66, grade: "D" }, debt: { total: 40000 }, emergencyFund: { target: 15600 }, riskFlags: ["high-apr-debt"] },
      },
      financialConfig: {
        emergencyFloor: 1000,
        emergencyReserveTarget: 15600,
        track401k: true,
        k401EmployerMatchPct: 6,
        incomeSources: [{ name: "W-2", amount: 11500, frequency: "monthly", type: "w2" }],
      },
      formData: { checking: 1600, savings: 800 },
      cards: [{ name: "Visa CC", balance: 40000, apr: 22 }],
    });
    expect(matchExceptionDebt).toMatchObject({
      financialStage: "debt_attack",
      debtMethod: "avalanche",
      compactState: { investing: { gate: "open", matchAvailable: true } },
    });

    const crisis = build({
      computedStrategy: {
        operationalSurplus: 200,
        timeCriticalAmount: 3600,
        auditSignals: { nativeScore: { score: 32, grade: "F" }, debt: { total: 6000 }, emergencyFund: { target: 21600 }, riskFlags: ["late-rent", "active-collections"] },
      },
      financialConfig: {
        emergencyFloor: 1800,
        emergencyReserveTarget: 21600,
        incomeType: "variable",
        incomeSources: [{ name: "Variable", amount: 3800, frequency: "monthly", type: "variable" }],
        nonCardDebts: [{ name: "Collections", balance: 1800, apr: 0, category: "collections" }],
      },
      formData: { checking: 0, savings: 0, notes: "Rent is 14 days late and collections are active." },
      cards: [{ name: "Credit Card", balance: 4200, apr: 26 }],
    });
    expect(crisis.financialStage).toBe("crisis");
    expect(crisis.compactState.investing.gate).toBe("open");

    const collectionAccountOnly = build({
      computedStrategy: {
        operationalSurplus: 900,
        timeCriticalAmount: 2800,
        auditSignals: { nativeScore: { score: 69, grade: "D" }, debt: { total: 1800 }, emergencyFund: { target: 12000 }, riskFlags: [] },
      },
      financialConfig: {
        emergencyFloor: 1000,
        incomeSources: [{ name: "W-2", amount: 5200, frequency: "monthly", type: "w2" }],
        nonCardDebts: [{ name: "Old Utility", type: "collections", balance: 1800, apr: 0, minPayment: 0, collectionStatus: "active" }],
      },
      formData: { checking: 1700, savings: 0, notes: "" },
    });
    expect(collectionAccountOnly.financialStage).toBe("crisis");

    const optimize = build({
      computedStrategy: {
        operationalSurplus: 11000,
        timeCriticalAmount: 7000,
        auditSignals: { nativeScore: { score: 96, grade: "A" }, debt: { total: 350000 }, emergencyFund: { target: 84000 }, riskFlags: [] },
      },
      financialConfig: {
        emergencyFloor: 1000,
        emergencyReserveTarget: 84000,
        k401ContributionPct: 100,
        k401Balance: 420000,
        incomeSources: [{ name: "Salary", amount: 18000, frequency: "monthly", type: "w2" }],
        nonCardDebts: [{ name: "Mortgage", balance: 350000, apr: 3.1, category: "mortgage" }],
      },
      formData: { checking: 30000, savings: 54000, notes: "Should I do a backdoor Roth?" },
    });
    expect(optimize).toMatchObject({
      financialStage: "optimize",
      debtMethod: "none",
      compactState: { investing: { gate: "open" } },
    });

    const wealthBuilding = build({
      computedStrategy: {
        operationalSurplus: 4500,
        timeCriticalAmount: 3900,
        auditSignals: { nativeScore: { score: 91, grade: "A" }, debt: { total: 0 }, emergencyFund: { target: 23400 }, riskFlags: [] },
      },
      financialConfig: {
        emergencyFloor: 1000,
        emergencyReserveTarget: 23400,
        k401ContributionPct: 0,
        incomeSources: [{ name: "Salary", amount: 8400, frequency: "monthly", type: "w2" }],
      },
      formData: { checking: 9000, savings: 24000 },
    });
    expect(wealthBuilding.financialStage).toBe("wealth_building");
    expect(wealthBuilding.compactState.investing.gate).toBe("open");

    const hybridDebt = build({
      computedStrategy: {
        operationalSurplus: 700,
        timeCriticalAmount: 4100,
        auditSignals: { nativeScore: { score: 63, grade: "D" }, debt: { total: 9600 }, emergencyFund: { target: 12300 }, riskFlags: ["high-apr-debt"] },
      },
      financialConfig: {
        emergencyFloor: 1000,
        emergencyReserveTarget: 12300,
        incomeSources: [{ name: "Salary", amount: 4800, frequency: "monthly", type: "w2" }],
      },
      formData: { checking: 700, savings: 500 },
      cards: [
        { name: "Card A", balance: 400, apr: 18 },
        { name: "Card B", balance: 1200, apr: 16 },
        { name: "Card C", balance: 8000, apr: 14 },
      ],
    });
    expect(hybridDebt).toMatchObject({
      financialStage: "debt_attack",
      debtMethod: "hybrid",
      compactState: { debt: { targetDebt: "Card A" }, investing: { gate: "open" } },
    });
  });

  it("uses locked rule obligations to guard degraded fallback actions", () => {
    const degradedParsed = buildDegradedParsedAudit({
      reason: "Model narrative did not return. This briefing uses native cash math.",
      retryAttempted: true,
      computedStrategy: {
        operationalSurplus: 331.31,
        requiredTransfer: 0,
        debtStrategy: { target: "Delta Gold Business Card", amount: 150 },
        auditSignals: {
          nativeScore: { score: 76, grade: "C" },
          debt: { total: 3111.34 },
          riskFlags: [],
        },
      },
      financialConfig: {
        weeklySpendAllowance: 200,
        emergencyFloor: 0,
      },
      formData: {
        date: "2026-03-29",
        checking: 2189.56,
        savings: 2155.39,
      },
      renewals: [],
      cards: [],
      personalRules: `
1) TAX ESCROW (LOCKED)
- Total NY Liability: $3,166.00 due 2026-04-14
- Remaining Net Gap: $1,150.00 (primary cash funding gap)
7) STRATEGIC SINKING FUNDS (VIRTUAL BUCKET TARGETS)
- San Francisco Trip: $750.00 due 2026-04-02
      `,
    });

    expect(degradedParsed.structured.nextAction.title).toBe("Protect near-term obligations.");
    expect(degradedParsed.structured.nextAction.detail).toContain("San Francisco Trip");
    expect(degradedParsed.structured.nextAction.detail).toContain("NY Tax Funding Gap");
    expect(degradedParsed.sections.forwardRadar).toContain("Protected cash obligations");
  });

  it("uses note-based debt payoff context in degraded fallback", () => {
    const degradedParsed = buildDegradedParsedAudit({
      reason: "Model narrative did not return. This briefing uses native cash math.",
      retryAttempted: true,
      computedStrategy: {
        operationalSurplus: 0,
        requiredTransfer: 0,
        debtStrategy: { target: "Blue Cash Everyday", amount: 0 },
        auditSignals: {
          nativeScore: { score: 74, grade: "C" },
          debt: { total: 2418.96 },
          riskFlags: ["floor-breach-risk"],
        },
      },
      financialConfig: {
        weeklySpendAllowance: 200,
        emergencyFloor: 0,
      },
      formData: {
        date: "2026-03-29",
        checking: 300.56,
        savings: 2155.39,
        notes: "I have $1850 in assets to be paid towards Amex.",
      },
      renewals: [],
      cards: [{ id: "amex-blue", name: "Blue Cash Everyday", balance: 2385, institution: "American Express" }],
      personalRules: "",
    });

    expect(degradedParsed.structured.nextAction.title).toContain("Blue Cash Everyday");
    expect(degradedParsed.structured.nextAction.detail).toContain("earmarked");
    expect(degradedParsed.sections.forwardRadar).toContain("Blue Cash Everyday");
  });

  it("keeps protected obligations ahead of note-based debt payoff staging in degraded fallback", () => {
    const degradedParsed = buildDegradedParsedAudit({
      reason: "Model narrative did not return. This briefing uses native cash math.",
      retryAttempted: true,
      computedStrategy: {
        operationalSurplus: 0,
        requiredTransfer: 0,
        debtStrategy: { target: "Blue Cash Everyday", amount: 150 },
        auditSignals: {
          nativeScore: { score: 55, grade: "D" },
          debt: { total: 2462.92 },
          riskFlags: ["transfer-needed", "floor-breach-risk"],
        },
      },
      financialConfig: {
        weeklySpendAllowance: 200,
        emergencyFloor: 0,
      },
      formData: {
        date: "2026-03-29",
        checking: 300,
        savings: 2155.39,
        notes: "$1250 will be paid towards Amex balances based on an item I am selling in 2 days",
      },
      renewals: [
        { name: "Dad / EZPass", amount: "52.50", nextDue: "2026-04-01", chargedTo: "Checking" },
        { name: "Acura Payment", amount: "682", nextDue: "2026-04-08", chargedTo: "Checking" },
      ],
      cards: [{ id: "amex-blue", name: "Blue Cash Everyday", balance: 2450, institution: "American Express" }],
      personalRules: `
7) STRATEGIC SINKING FUNDS (VIRTUAL BUCKET TARGETS)
- San Francisco Trip: $750.00 due 2026-04-02
      `,
    });

    expect(degradedParsed.structured.nextAction.title).toBe("Protect near-term obligations.");
    expect(degradedParsed.structured.nextAction.detail).toContain("Dad / EZPass");
    expect(degradedParsed.weeklyMoves[0]).toContain("Dad / EZPass");
    expect(degradedParsed.weeklyMoves.some((move) => move.includes("Blue Cash Everyday"))).toBe(true);
    expect(degradedParsed.sections.forwardRadar).toContain("Blue Cash Everyday");
  });

  it("builds a full deterministic allocation ladder when deployable cash is positive", () => {
    const parsed = validateParsedAuditConsistency(parseAudit(JSON.stringify({
      headerCard: { status: "YELLOW", title: "Watch cash flow", subtitle: "Protect deadlines", confidence: "medium" },
      healthScore: { score: 82, grade: "B-", trend: "flat", summary: "Watch the next week carefully." },
      dashboardCard: [
        { category: "Checking", amount: "$3,700.00", status: "tracked" },
        { category: "Vault", amount: "$2,155.39", status: "tracked" },
        { category: "Pending", amount: "$0.00", status: "clear" },
        { category: "Debts", amount: "$3,000.00", status: "tracked" },
        { category: "Available", amount: "$2,500.00", status: "deploy" },
      ],
      weeklyMoves: [
        { title: "Review upcoming bills", detail: "Prepare for the next few obligations.", priority: "required" },
      ],
      alertsCard: [],
      nextAction: { title: "Review upcoming bills", detail: "Prepare for the next few obligations.", amount: null },
      radar: [],
      longRangeRadar: [],
      milestones: [],
      investments: { balance: "$5,809.31", asOf: "2026-03-31", gateStatus: "open", netWorth: "$4,994.30", cryptoValue: null },
    })), {
      nativeScore: 82,
      nativeRiskFlags: [],
      operationalSurplus: 2500,
      formData: {
        date: "2026-03-31",
        checking: "3700",
        savings: "2155.39",
        roth: "5809.31",
      },
      renewals: [
        { name: "Dad / EZPass", amount: "52.50", nextDue: "2026-04-01", chargedTo: "Checking" },
        { name: "San Francisco Trip", amount: "750", nextDue: "2026-04-02", chargedTo: "Checking" },
        { name: "Acura Payment", amount: "682", nextDue: "2026-04-08", chargedTo: "Checking" },
      ],
      computedStrategy: {
        operationalSurplus: 2500,
        debtStrategy: { target: "Blue Cash Everyday", amount: 1015.5 },
      },
      investmentAnchors: { balance: 5809.31, asOf: "2026-03-31", gateStatus: "Guarded. Safety first.", netWorth: 4994.3 },
      financialConfig: {
        investmentRoth: 5809.31,
      },
    });

    expect(parsed.structured.nextAction.title).toBe("Protect near-term obligations.");
    expect(parsed.structured.nextAction.amount).toBe("$2,500.00");
    expect(parsed.moveItems.map((item) => item.title)).toEqual(
      expect.arrayContaining([
        "Dad / EZPass",
        "San Francisco Trip",
        "Acura Payment",
        "Blue Cash Everyday",
      ])
    );
    expect(parsed.moveItems[0].detail).toContain("Keep $52.50 in Checking");
    expect(parsed.moveItems[0].routeLabel).toBe("Already in Checking $52.50");
  });

  it("explicitly says when there is no free cash to deploy while splitting protected obligations", () => {
    const degradedParsed = buildDegradedParsedAudit({
      reason: "Model narrative did not return. This briefing uses native cash math.",
      retryAttempted: true,
      computedStrategy: {
        operationalSurplus: 0,
        requiredTransfer: 0,
        debtStrategy: { target: "Blue Cash Everyday", amount: 150 },
        auditSignals: {
          nativeScore: { score: 74, grade: "C" },
          debt: { total: 2418.96 },
          riskFlags: ["floor-breach-risk"],
        },
      },
      financialConfig: {
        weeklySpendAllowance: 200,
        emergencyFloor: 0,
      },
      formData: {
        date: "2026-03-31",
        checking: 300,
        savings: 2155.39,
      },
      renewals: [
        { name: "Dad / EZPass", amount: "52.50", nextDue: "2026-04-01", chargedTo: "Checking" },
        { name: "San Francisco Trip", amount: "750", nextDue: "2026-04-02", chargedTo: "Checking" },
      ],
      cards: [],
      personalRules: "",
    });

    expect(degradedParsed.structured.nextAction.title).toBe("Protect near-term obligations.");
    expect(degradedParsed.structured.nextAction.detail).toContain("Assign the current liquid cash in order");
    expect(degradedParsed.moveItems.map((item) => item.title)).toEqual(
      expect.arrayContaining(["Dad / EZPass", "San Francisco Trip"])
    );
  });

  it("sums multiple earmarked note amounts into one staged payoff context", () => {
    const parsed = validateParsedAuditConsistency(parseAudit(JSON.stringify({
      headerCard: { status: "RED", title: "Cash stress", subtitle: "Checking is tight", confidence: "medium" },
      healthScore: { score: 74, grade: "C", trend: "flat", summary: "Checking is tight." },
      dashboardCard: [
        { category: "Checking", amount: "$300.00", status: "tracked" },
        { category: "Vault", amount: "$2,155.39", status: "tracked" },
        { category: "Pending", amount: "$0.00", status: "clear" },
        { category: "Debts", amount: "$2,463.19", status: "tracked" },
        { category: "Available", amount: "$0.00", status: "protected" },
      ],
      weeklyMoves: [{ title: "Review Spending", detail: "Analyze recent spending to identify areas for reduction.", priority: "required" }],
      alertsCard: [],
      nextAction: { title: "Review Spending", detail: "Analyze recent spending to identify areas for reduction.", amount: null },
      radar: [],
      longRangeRadar: [],
      milestones: [],
      investments: { balance: "$6,356.64", asOf: "2026-03-29", gateStatus: "open", netWorth: "$0.00", cryptoValue: null },
    })), {
      nativeScore: 74,
      nativeRiskFlags: ["floor-breach-risk"],
      operationalSurplus: 0,
      cards: [{ id: "amex-blue", name: "Blue Cash Everyday", balance: 2450, institution: "American Express" }],
      formData: {
        date: "2026-03-29",
        checking: "300",
        savings: "2155.39",
        notes: "$1250 will be paid towards Amex balances based on an item I am selling in 2 days. An additional $600 will be as well.",
      },
      renewals: [],
      computedStrategy: { operationalSurplus: 0, debtStrategy: { target: "Blue Cash Everyday", amount: 0 } },
      investmentAnchors: { balance: 6356.64, asOf: "2026-03-29", gateStatus: null, netWorth: 0 },
    });

    expect(parsed.structured.nextAction.amount).toBe("$1,850.00");
    expect(parsed.structured.nextAction.detail).toContain("$1,850.00");
  });

  it("uses NY tax funding gap instead of double-counting full liability plus gap", () => {
    const degradedParsed = buildDegradedParsedAudit({
      reason: "Model narrative did not return. This briefing uses native cash math.",
      retryAttempted: true,
      computedStrategy: {
        operationalSurplus: 331.31,
        requiredTransfer: 0,
        debtStrategy: { target: "Delta Gold Business Card", amount: 150 },
        auditSignals: {
          nativeScore: { score: 76, grade: "C" },
          debt: { total: 3111.34 },
          riskFlags: [],
        },
      },
      financialConfig: {
        weeklySpendAllowance: 200,
        emergencyFloor: 0,
      },
      formData: {
        date: "2026-03-29",
        checking: 2189.56,
        savings: 2155.39,
      },
      renewals: [],
      cards: [],
      personalRules: `
1) TAX ESCROW (LOCKED)
- Total NY Liability: $3,166.00 due 2026-04-14
- Remaining Net Gap: $1,150.00 (primary cash funding gap)
7) STRATEGIC SINKING FUNDS (VIRTUAL BUCKET TARGETS)
- San Francisco Trip: $750.00 due 2026-04-02
      `,
    });

    expect(degradedParsed.structured.nextAction.amount).toBe("$1,900.00");
    expect(degradedParsed.structured.nextAction.detail).toContain("NY Tax Funding Gap");
    expect(degradedParsed.structured.nextAction.detail).not.toContain("$3,166.00");
  });

  it("shows enough protected obligations to match the protected-cash amount explanation", () => {
    const degradedParsed = buildDegradedParsedAudit({
      reason: "Model narrative did not return. This briefing uses native cash math.",
      retryAttempted: true,
      computedStrategy: {
        operationalSurplus: 0,
        requiredTransfer: 0,
        debtStrategy: { target: "Blue Cash Everyday", amount: 0 },
        auditSignals: {
          nativeScore: { score: 55, grade: "D" },
          debt: { total: 2462.92 },
          riskFlags: ["transfer-needed", "floor-breach-risk"],
        },
      },
      financialConfig: { weeklySpendAllowance: 200, emergencyFloor: 0 },
      formData: { date: "2026-03-29", checking: 300, savings: 2155.39 },
      renewals: [
        { name: "Dad / EZPass", amount: "52.50", nextDue: "2026-04-01", chargedTo: "Checking" },
        { name: "Acura Payment", amount: "682", nextDue: "2026-04-08", chargedTo: "Checking" },
      ],
      personalRules: `
1) TAX ESCROW (LOCKED)
- Total NY Liability: $3,166.00 due 2026-04-14
- Remaining Net Gap: $1,150.00 (primary cash funding gap)
7) STRATEGIC SINKING FUNDS (VIRTUAL BUCKET TARGETS)
- San Francisco Trip: $750.00 due 2026-04-02
      `,
    });

    expect(degradedParsed.structured.nextAction.detail).toContain("Dad / EZPass");
    expect(degradedParsed.structured.nextAction.detail).toContain("Acura Payment");
    expect(degradedParsed.structured.nextAction.detail).toContain("San Francisco Trip");
    expect(degradedParsed.structured.nextAction.detail).toContain("NY Tax Funding Gap");
  });

  it("reanchors to an explicit safety payment when custom rules require it", () => {
    const parsed = validateParsedAuditConsistency(parseAudit(JSON.stringify({
      headerCard: { status: "YELLOW", title: "Watch cash flow", subtitle: "Protect deadlines", confidence: "medium" },
      healthScore: { score: 81, grade: "B-", trend: "flat", summary: "Protect the next week." },
      dashboardCard: [
        { category: "Checking", amount: "$550.00", status: "tracked" },
        { category: "Vault", amount: "$2,998.86", status: "tracked" },
        { category: "Pending", amount: "$0.00", status: "clear" },
        { category: "Debts", amount: "$3,991.20", status: "tracked" },
        { category: "Available", amount: "$197.50", status: "deploy" },
      ],
      weeklyMoves: [{ title: "Review bills", detail: "Review bills and obligations.", amount: null, priority: "required" }],
      alertsCard: [],
      nextAction: { title: "Review bills", detail: "Review bills and obligations.", amount: null },
      radar: { next90Days: [], longRange: [] },
      investments: { balance: "$6,213.19", asOf: "2026-04-12", gateStatus: "Guarded. Safety first.", netWorth: "$0.00", cryptoValue: null },
      assumptions: [],
      spendingAnalysis: null,
    })), {
      nativeScore: 81,
      nativeRiskFlags: [],
      operationalSurplus: 197.5,
      formData: {
        date: "2026-04-12",
        checking: "550",
        savings: "2998.86",
        debts: [
          { cardId: "delta", name: "Delta Gold Business Card", balance: "1942.20", minPayment: "75" },
          { cardId: "blue", name: "Blue Cash Everyday", balance: "2049.00", minPayment: "90" },
        ],
      },
      renewals: [],
      cards: [
        { id: "delta", name: "Delta Gold Business Card", balance: 1942.2, institution: "American Express" },
        { id: "blue", name: "Blue Cash Everyday", balance: 2049, institution: "American Express" },
      ],
      computedStrategy: {
        operationalSurplus: 197.5,
        debtStrategy: { target: "Delta Gold Business Card", amount: 197.5 },
      },
      personalRules: `
2) SUBSCRIPTIONS CARD LOGIC (SAFETY + BONUS CHASE)
- DefaultSubscriptionsCard = Delta Gold Business Card.
- While statement close/due date is UNKNOWN: pay this card toward $0.00 weekly (safety payment).
      `,
    });

    expect(parsed.moveItems.some((item) => String(item.title || "").includes("safety payment"))).toBe(true);
    expect(parsed.moveItems.some((item) => String(item.detail || "").includes("weekly safety payment"))).toBe(true);
  });

  it("forces checking-paid obligations to stay in checking when custom rules say so", () => {
    const degradedParsed = buildDegradedParsedAudit({
      reason: "Model narrative did not return. This briefing uses native cash math.",
      retryAttempted: true,
      computedStrategy: {
        operationalSurplus: 0,
        requiredTransfer: 0,
        debtStrategy: { target: "Blue Cash Everyday", amount: 0 },
        auditSignals: {
          nativeScore: { score: 74, grade: "C" },
          debt: { total: 3991.2 },
          riskFlags: ["floor-breach-risk"],
        },
      },
      financialConfig: { weeklySpendAllowance: 200, emergencyFloor: 0 },
      formData: { date: "2026-04-12", checking: 550, savings: 2998.86 },
      renewals: [
        { name: "Dad / EZPass", amount: "52.50", nextDue: "2026-04-14", chargedTo: "Ally" },
      ],
      personalRules: `
4) CHECKING CASH OBLIGATION SAFETY
- Dad/EZPass is ALWAYS a checking-paid cash outflow (NOT a card payment).
      `,
    });

    expect(degradedParsed.moveItems[0].routeLabel).toContain("Checking");
    expect(degradedParsed.moveItems[0].detail).toContain("Checking");
  });
});

describe("detectAuditDrift", () => {
  it("flags health score drift above the 8-point threshold", () => {
    const previousParsed = parseAudit(JSON.stringify({
      headerCard: { status: "GREEN" },
      healthScore: { score: 82, grade: "B", trend: "flat", summary: "Stable." },
      weeklyMoves: ["Move 1"],
      nextAction: "Act now.",
      alertsCard: [],
      dashboardCard: [],
      radar: [],
      longRangeRadar: [],
      milestones: [],
      investments: {},
    }));
    const nextParsed = parseAudit(JSON.stringify({
      headerCard: { status: "GREEN" },
      healthScore: { score: 72, grade: "C-", trend: "down", summary: "Softer." },
      weeklyMoves: ["Move 1"],
      nextAction: "Act now.",
      alertsCard: [],
      dashboardCard: [],
      radar: [],
      longRangeRadar: [],
      milestones: [],
      investments: {},
    }));

    const drift = detectAuditDrift(previousParsed, nextParsed);
    expect(drift.driftDetected).toBe(true);
    expect(drift.scoreDelta).toBe(10);
    expect(drift.reasons).toEqual(expect.arrayContaining([expect.stringContaining("health-score-drift")]));
  });

  it("flags safety-state flips even when the score change is small", () => {
    const previousParsed = parseAudit(JSON.stringify({
      headerCard: { status: "GREEN" },
      healthScore: { score: 80, grade: "B-", trend: "flat", summary: "Stable." },
      weeklyMoves: ["Move 1"],
      nextAction: "Act now.",
      alertsCard: [],
      dashboardCard: [],
      radar: [],
      longRangeRadar: [],
      milestones: [],
      investments: {},
    }));
    const nextParsed = parseAudit(JSON.stringify({
      headerCard: { status: "RED" },
      healthScore: { score: 78, grade: "C+", trend: "down", summary: "Watch closely." },
      weeklyMoves: ["Move 1"],
      nextAction: "Act now.",
      alertsCard: [],
      dashboardCard: [],
      radar: [],
      longRangeRadar: [],
      milestones: [],
      investments: {},
    }));

    const drift = detectAuditDrift(previousParsed, nextParsed);
    expect(drift.driftDetected).toBe(true);
    expect(drift.safetyFlip).toBe(true);
    expect(drift.reasons).toEqual(expect.arrayContaining([expect.stringContaining("safety-state-flip")]));
  });

  it("flags complete changes in top risk categories", () => {
    const previousParsed = parseAudit(JSON.stringify({
      headerCard: { status: "YELLOW" },
      healthScore: { score: 74, grade: "C", trend: "flat", summary: "Stable enough." },
      weeklyMoves: ["Move 1"],
      nextAction: "Act now.",
      alertsCard: [],
      dashboardCard: [],
      radar: [],
      longRangeRadar: [],
      milestones: [],
      investments: {},
      riskFlags: ["transfer-needed", "thin-emergency-fund"],
    }));
    const nextParsed = parseAudit(JSON.stringify({
      headerCard: { status: "YELLOW" },
      healthScore: { score: 74, grade: "C", trend: "flat", summary: "Stable enough." },
      weeklyMoves: ["Move 1"],
      nextAction: "Act now.",
      alertsCard: [],
      dashboardCard: [],
      radar: [],
      longRangeRadar: [],
      milestones: [],
      investments: {},
      riskFlags: ["promo-expiry", "high-utilization"],
    }));

    const drift = detectAuditDrift(previousParsed, nextParsed);
    expect(drift.driftDetected).toBe(true);
    expect(drift.riskCategoriesChangedCompletely).toBe(true);
    expect(drift.reasons).toEqual(expect.arrayContaining([expect.stringContaining("risk-categories-shift")]));
  });
});

// ═══════════════════════════════════════════════════════════════
// advanceExpiredDate
// ═══════════════════════════════════════════════════════════════
describe("advanceExpiredDate", () => {
  it("does not advance future dates", () => {
    expect(advanceExpiredDate("2026-12-01", 1, "months", "2026-01-01")).toBe("2026-12-01");
  });

  it("advances monthly intervals", () => {
    const result = advanceExpiredDate("2025-01-15", 1, "months", "2026-03-01");
    expect(result >= "2026-03-01").toBe(true);
  });

  it("advances yearly intervals", () => {
    const result = advanceExpiredDate("2024-06-15", 1, "years", "2026-03-01");
    expect(result).toBe("2026-06-15");
  });

  it("advances weekly intervals", () => {
    const result = advanceExpiredDate("2026-01-01", 2, "weeks", "2026-03-01");
    expect(result >= "2026-03-01").toBe(true);
  });

  it("advances daily intervals", () => {
    const result = advanceExpiredDate("2026-02-25", 3, "days", "2026-03-01");
    expect(result >= "2026-03-01").toBe(true);
  });

  it("handles null/empty gracefully", () => {
    expect(advanceExpiredDate(null, 1, "months")).toBeNull();
    expect(advanceExpiredDate("", 1, "months")).toBe("");
  });

  it("handles short months correctly", () => {
    // Jan 31 + 1 month should not leap to March
    const result = advanceExpiredDate("2024-01-31", 1, "months", "2024-02-15");
    const d = new Date(result);
    expect(d.getUTCMonth()).toBeLessThanOrEqual(1); // Feb or before
  });
});

// ═══════════════════════════════════════════════════════════════
// cyrb53 (hashing)
// ═══════════════════════════════════════════════════════════════
describe("cyrb53", () => {
  it("produces consistent hashes", () => {
    const hash1 = cyrb53("hello world");
    const hash2 = cyrb53("hello world");
    expect(hash1).toBe(hash2);
  });

  it("produces different hashes for different inputs", () => {
    const hash1 = cyrb53("hello");
    const hash2 = cyrb53("world");
    expect(hash1).not.toBe(hash2);
  });

  it("supports seed parameter", () => {
    const hash1 = cyrb53("hello", 1);
    const hash2 = cyrb53("hello", 2);
    expect(hash1).not.toBe(hash2);
  });

  it("returns a finite number", () => {
    expect(Number.isFinite(cyrb53("test"))).toBe(true);
  });
});

// ═══════════════════════════════════════════════════════════════
// fmt (currency formatter) — needs window mock for __privacyMode check
// ═══════════════════════════════════════════════════════════════
if (typeof globalThis.window === "undefined") globalThis.window = {};

describe("fmt", () => {
  it("formats positive numbers", () => {
    expect(fmt(1234.56)).toBe("$1,234.56");
  });

  it("formats negative numbers", () => {
    expect(fmt(-500)).toBe("-$500.00");
  });

  it("handles null/NaN", () => {
    expect(fmt(null)).toBe("—");
    expect(fmt(NaN)).toBe("—");
  });
});

describe("fmtMoney", () => {
  it("formats parseable currency-like values", () => {
    expect(fmtMoney("$1,234.50")).toBe("$1,234.50");
    expect(fmtMoney("42")).toBe("$42.00");
  });

  it("returns an em dash for invalid values", () => {
    expect(fmtMoney("not money")).toBe("—");
    expect(fmtMoney(null)).toBe("—");
  });
});

// ═══════════════════════════════════════════════════════════════
// fmtDate (date formatter)
// ═══════════════════════════════════════════════════════════════
describe("fmtDate", () => {
  it("formats ISO date strings", () => {
    const result = fmtDate("2024-01-15");
    expect(result).toBe("01-15-2024");
  });

  it("handles null/empty", () => {
    expect(fmtDate(null)).toBe("—");
    expect(fmtDate("")).toBe("—");
  });
});

describe("fmtLongDate", () => {
  it("formats ISO dates with month names", () => {
    expect(fmtLongDate("2024-01-15")).toBe("January 15, 2024");
  });

  it("returns original text for unparseable non-empty values", () => {
    expect(fmtLongDate("not-a-date")).toBe("not-a-date");
  });

  it("handles null and empty values", () => {
    expect(fmtLongDate(null)).toBe("—");
    expect(fmtLongDate("")).toBe("—");
  });
});

describe("stripPaycheckParens", () => {
  it("removes paycheck parentheticals while preserving line labels", () => {
    expect(stripPaycheckParens("Pre-Paycheck (before deposit)\nPost-Paycheck (after deposit)")).toBe(
      "Pre-Paycheck\nPost-Paycheck"
    );
  });

  it("returns falsy input unchanged", () => {
    expect(stripPaycheckParens("")).toBe("");
    expect(stripPaycheckParens(null)).toBeNull();
  });
});

// ═══════════════════════════════════════════════════════════════
// extractDashboardMetrics
// ═══════════════════════════════════════════════════════════════
describe("extractDashboardMetrics", () => {
  it("extracts metrics from structured dashboardCard", () => {
    const parsed = {
      structured: {
        dashboardCard: [
          { category: "Checking", amount: "$5,000.00", status: "OK" },
          { category: "Vault", amount: "$10,000.00", status: "Growing" },
          { category: "Debts", amount: "$3,000.00", status: "Paying" },
        ],
      },
    };

    const metrics = extractDashboardMetrics(parsed);
    expect(metrics.checking).toBe(5000);
    expect(metrics.vault).toBe(10000);
    expect(metrics.debts).toBe(3000);
  });

  it("handles missing data gracefully", () => {
    const metrics = extractDashboardMetrics({});
    expect(metrics.checking).toBeNull();
    expect(metrics.vault).toBeNull();
  });
});
