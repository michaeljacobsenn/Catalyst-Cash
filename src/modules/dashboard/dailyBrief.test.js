import { describe, expect, it } from "vitest";

import {
  DAILY_CHECK_IN_OPTIONS,
  buildDailyBriefModel,
  buildSpendCheckPresets,
  evaluateBeforeSpend,
  normalizeDailySignal,
} from "./dailyBrief.js";

describe("daily brief model", () => {
  it("derives today room and the next near-term bill from current household data", () => {
    const brief = buildDailyBriefModel({
      safetySnapshot: {
        level: "safe",
        safeToSpend: 700,
        protectedNeed: 300,
        pendingCharges: 20,
      },
      financialConfig: {
        payday: "Friday",
        weeklySpendAllowance: 350,
      },
      renewals: [
        { id: "rent", name: "Rent", amount: 2100, nextDue: "2026-05-01" },
        { id: "netflix", name: "Netflix", amount: 18, nextDue: "2026-04-22" },
      ],
      asOfDate: "2026-04-20",
    });

    expect(brief.daysToPayday).toBe(4);
    expect(brief.todayRoom).toBe(175);
    expect(brief.nextBill?.name).toBe("Netflix");
    expect(brief.nextBill?.daysUntilDue).toBe(2);
    expect(brief.action).toBe("Keep Netflix covered inside this payday plan.");
  });

  it("ignores invalid, cancelled, archived, and past-due renewals while choosing the next actionable bill", () => {
    const brief = buildDailyBriefModel({
      safetySnapshot: { level: "safe", safeToSpend: 900 },
      financialConfig: { payday: "Friday", weeklySpendAllowance: 300 },
      renewals: [
        { id: "bad-date", name: "Bad Date", amount: 50, nextDue: "soon" },
        { id: "cancelled", name: "Cancelled", amount: 50, nextDue: "2026-04-21", isCancelled: true },
        { id: "archived", name: "Archived", amount: 50, nextDue: "2026-04-21", archivedAt: "2026-04-01" },
        { id: "later", name: "Later", amount: 75, nextDue: "2026-04-25" },
        { id: "sooner", name: "Sooner", amount: 20, nextDue: "2026-04-22" },
      ],
      asOfDate: "2026-04-20",
    });

    expect(brief.nextBill?.name).toBe("Sooner");
    expect(brief.nextBill?.daysUntilDue).toBe(2);
  });

  it("rolls stale recurring due dates before choosing the next actionable bill", () => {
    const brief = buildDailyBriefModel({
      safetySnapshot: { level: "safe", safeToSpend: 900 },
      financialConfig: { payday: "Friday", weeklySpendAllowance: 300 },
      renewals: [
        { id: "weekly", name: "Weekly Membership", amount: 25, interval: 1, intervalUnit: "weeks", nextDue: "2026-04-24" },
        { id: "one-time", name: "Old One-Time", amount: 500, interval: 1, intervalUnit: "one-time", nextDue: "2026-04-24" },
      ],
      asOfDate: "2026-04-25",
    });

    expect(brief.nextBill?.name).toBe("Weekly Membership");
    expect(brief.nextBill?.due).toBe("2026-05-01");
    expect(brief.nextBill?.daysUntilDue).toBe(6);
  });

  it("flags spend pace when recent outflows exceed the weekly allowance", () => {
    const brief = buildDailyBriefModel({
      safetySnapshot: { level: "safe", safeToSpend: 500 },
      financialConfig: {
        payday: "Friday",
        weeklySpendAllowance: 300,
      },
      bankAccounts: [
        {
          _plaidTransactions: [
            { name: "Groceries", amount: 180, date: "2026-04-20", personal_finance_category: { primary: "FOOD_AND_DRINK" } },
            { name: "Restaurant", amount: 160, date: "2026-04-19", personal_finance_category: { primary: "FOOD_AND_DRINK" } },
            { name: "Payroll deposit", amount: 2200, date: "2026-04-18", personal_finance_category: { primary: "INCOME" } },
          ],
        },
      ],
      asOfDate: "2026-04-20",
    });

    expect(brief.spendPace.spent7d).toBe(340);
    expect(brief.spendPace.percent).toBe(113);
    expect(brief.spendPace.level).toBe("hot");
    expect(brief.action).toBe("Spending is running high, so keep the payday plan tight.");
    expect(brief.todayMove.title).toBe("This week is running hot");
  });

  it("classifies before-spend decisions against today room and protected cash", () => {
    const dailyBrief = {
      safeToSpend: 250,
      todayRoom: 75,
      spendPace: { allowance: 300, level: "calm" },
    };

    expect(evaluateBeforeSpend(50, dailyBrief).level).toBe("clear");
    expect(evaluateBeforeSpend(125, dailyBrief).level).toBe("caution");
    expect(evaluateBeforeSpend(300, dailyBrief).level).toBe("blocked");
  });

  it("builds adaptive spend check presets with customer-friendly rounded values", () => {
    expect(buildSpendCheckPresets(659)).toEqual([25, 150, 300]);
    expect(buildSpendCheckPresets(292)).toEqual([25, 50, 100]);
    expect(buildSpendCheckPresets(75)).toEqual([25, 50, 75]);
    expect(buildSpendCheckPresets(0)).toEqual([25, 50, 100]);
  });

  it("blocks optional spending when protected cash is already breached", () => {
    const decision = evaluateBeforeSpend(25, {
      rawSafeToSpend: -50,
      safeToSpend: 0,
      todayRoom: 0,
      level: "urgent",
      spendPace: { allowance: 300, level: "calm" },
    });

    expect(decision.level).toBe("blocked");
    expect(decision.message).toContain("Protected cash is not fully covered");
  });

  it("downgrades affordable purchases when spending pace or near bills add risk", () => {
    const hotPaceDecision = evaluateBeforeSpend(40, {
      safeToSpend: 600,
      todayRoom: 150,
      spendPace: { allowance: 300, level: "hot" },
    });
    const nearBillDecision = evaluateBeforeSpend(40, {
      safeToSpend: 600,
      todayRoom: 150,
      spendPace: { allowance: 300, level: "calm" },
      nextBill: { name: "Rent", amount: 1200, daysUntilDue: 1 },
    });

    expect(hotPaceDecision.level).toBe("caution");
    expect(hotPaceDecision.message).toContain("ahead of your weekly pace");
    expect(nearBillDecision.level).toBe("caution");
    expect(nearBillDecision.message).toContain("Rent is due soon");
  });

  it("limits confidence when pending charges or missing allowance make the answer uncertain", () => {
    const pendingDecision = evaluateBeforeSpend(80, {
      safeToSpend: 600,
      todayRoom: 100,
      pendingCharges: 225,
      spendPace: { allowance: 300, level: "calm" },
    });
    const missingAllowanceDecision = evaluateBeforeSpend(20, {
      safeToSpend: 600,
      todayRoom: 100,
      spendPace: { allowance: 0, level: "unknown" },
    });

    expect(pendingDecision.level).toBe("caution");
    expect(pendingDecision.message).toContain("pending charges");
    expect(missingAllowanceDecision.level).toBe("caution");
    expect(missingAllowanceDecision.message).toContain("allowance is not set");
  });

  it("turns a user daily check-in into stricter spend guidance", () => {
    const decision = evaluateBeforeSpend(20, {
      safeToSpend: 600,
      todayRoom: 100,
      dailySignal: "unexpected_expense",
      spendPace: { allowance: 300, level: "calm" },
    });

    expect(decision.level).toBe("caution");
    expect(decision.message).toContain("unusual spending");
  });

  it("normalizes daily check-ins and ignores unknown signals", () => {
    expect(DAILY_CHECK_IN_OPTIONS.map((option) => option.id)).toEqual([
      "no_change",
      "bill_paid",
      "payday",
      "big_purchase",
      "unexpected_expense",
    ]);
    expect(normalizeDailySignal("payday")).toBe("payday");
    expect(normalizeDailySignal("not-a-real-signal")).toBe("");
    expect(normalizeDailySignal(null)).toBe("");
  });

  it("labels whether daily check-ins affect purchase-check caution", () => {
    expect(DAILY_CHECK_IN_OPTIONS.find((option) => option.id === "payday")?.impact).toContain("without counting future income early");
    expect(DAILY_CHECK_IN_OPTIONS.find((option) => option.id === "big_purchase")?.impact).toContain("Adds caution");
    expect(DAILY_CHECK_IN_OPTIONS.find((option) => option.id === "unexpected_expense")?.impact).toContain("Adds caution");
  });

  it("does not inflate spend safety for payday, bill-paid, no-change, or unknown check-ins", () => {
    const base = {
      safeToSpend: 100,
      todayRoom: 75,
      spendPace: { allowance: 300, level: "calm" },
    };

    expect(evaluateBeforeSpend(50, { ...base, dailySignal: "payday" }).level).toBe("clear");
    expect(evaluateBeforeSpend(50, { ...base, dailySignal: "bill_paid" }).level).toBe("clear");
    expect(evaluateBeforeSpend(50, { ...base, dailySignal: "no_change" }).level).toBe("clear");
    expect(evaluateBeforeSpend(50, { ...base, dailySignal: "invalid" }).level).toBe("clear");
    expect(evaluateBeforeSpend(125, { ...base, dailySignal: "payday" }).level).toBe("blocked");
  });

  it("chooses safe daily context guidance for zero room, missing allowance, near payday, and urgent cash states", () => {
    expect(
      buildDailyBriefModel({
        safetySnapshot: { level: "safe", safeToSpend: 0 },
        financialConfig: { payday: "Friday", weeklySpendAllowance: 300 },
        asOfDate: "2026-04-20",
      }).todayMove.title
    ).toBe("No extra spending room before payday");

    expect(
      buildDailyBriefModel({
        safetySnapshot: { level: "safe", safeToSpend: 500 },
        financialConfig: { payday: "Friday", weeklySpendAllowance: 0 },
        asOfDate: "2026-04-20",
      }).todayMove.title
    ).toBe("Weekly target missing");

    expect(
      buildDailyBriefModel({
        safetySnapshot: { level: "urgent", safeToSpend: -1 },
        financialConfig: { payday: "Friday", weeklySpendAllowance: 300 },
        asOfDate: "2026-04-20",
      }).todayMove.title
    ).toBe("Cover essentials first");

    expect(
      buildDailyBriefModel({
        safetySnapshot: { level: "safe", safeToSpend: 500 },
        financialConfig: { payday: "Tuesday", weeklySpendAllowance: 300 },
        asOfDate: "2026-04-20",
      }).todayMove.title
    ).toBe("Payday is close");
  });

  it("explains pending charges in purchase-check terms", () => {
    const brief = buildDailyBriefModel({
      safetySnapshot: { level: "safe", safeToSpend: 500, pendingCharges: 60.95 },
      financialConfig: { payday: "Friday", weeklySpendAllowance: 300 },
      asOfDate: "2026-04-20",
    });

    expect(brief.todayMove.title).toBe("Pending charges still count");
    expect(brief.todayMove.detail).toContain("payday plan stays conservative");
  });

  it("builds context-aware daily AI prompts", () => {
    const pendingBrief = buildDailyBriefModel({
      safetySnapshot: { level: "safe", safeToSpend: 500, pendingCharges: 60.95 },
      financialConfig: { payday: "Friday", weeklySpendAllowance: 300 },
      asOfDate: "2026-04-20",
    });
    const nearBillBrief = buildDailyBriefModel({
      safetySnapshot: { level: "safe", safeToSpend: 700 },
      financialConfig: { payday: "Friday", weeklySpendAllowance: 300 },
      renewals: [{ name: "Internet", amount: 68, nextDue: "2026-04-22" }],
      asOfDate: "2026-04-20",
    });

    expect(pendingBrief.quickPrompts).toContain("What should wait until $60.95 pending clears?");
    expect(nearBillBrief.quickPrompts).toContain("What should I avoid before Internet?");
  });
});
