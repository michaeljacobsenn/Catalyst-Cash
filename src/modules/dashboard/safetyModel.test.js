import { describe, expect, it } from "vitest";
import { localIsoDate } from "../dateHelpers.js";
import { buildDashboardSafetyModel } from "./safetyModel.js";

describe("buildDashboardSafetyModel", () => {
  it("uses the local calendar day when callers omit todayStr", () => {
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);

    const snapshot = buildDashboardSafetyModel({
      spendableCash: 500,
      renewals: [{ name: "Internet", amount: 80, nextDue: localIsoDate(tomorrow) }],
      cards: [],
    });

    expect(snapshot.upcomingBills30d).toBe(80);
    expect(snapshot.safeToSpend).toBe(420);
  });

  it("marks a healthy buffer as stable", () => {
    const snapshot = buildDashboardSafetyModel({
      spendableCash: 3000,
      pendingCharges: 200,
      savingsCash: 1500,
      floor: 700,
      weeklySpendAllowance: 250,
      renewals: [{ name: "Internet", amount: 80, nextDue: "2026-03-20" }],
      cards: [{ type: "credit", balance: 1200, minPayment: 40 }],
      healthScore: 84,
      auditStatus: "GREEN",
      todayStr: "2026-03-13",
    });

    expect(snapshot.level).toBe("stable");
    expect(snapshot.safeToSpend).toBe(1980);
    expect(snapshot.protectedNeed).toBe(1020);
    expect(snapshot.primaryRisk).toBe("pending");
    expect(snapshot.runwayWeeks).toBe(10.7);
  });

  it("marks a tight but covered position as caution", () => {
    const snapshot = buildDashboardSafetyModel({
      spendableCash: 1400,
      pendingCharges: 250,
      floor: 800,
      weeklySpendAllowance: 300,
      renewals: [{ name: "Phone", amount: 75, nextDue: "2026-03-18" }],
      cards: [{ type: "credit", balance: 1800, minPayment: 45 }],
      healthScore: 68,
      auditStatus: "YELLOW",
      todayStr: "2026-03-13",
    });

    expect(snapshot.level).toBe("caution");
    expect(snapshot.safeToSpend).toBe(230);
    expect(snapshot.primaryRisk).toBe("pending");
    expect(snapshot.runwayWeeks).toBe(3.4);
  });

  it("marks uncovered cash needs as urgent", () => {
    const snapshot = buildDashboardSafetyModel({
      spendableCash: 600,
      pendingCharges: 250,
      floor: 700,
      weeklySpendAllowance: 250,
      renewals: [{ name: "Rent", amount: 900, nextDue: "2026-03-15" }],
      cards: [{ type: "credit", balance: 2500 }],
      healthScore: 52,
      auditStatus: "RED",
      todayStr: "2026-03-13",
    });

    expect(snapshot.level).toBe("urgent");
    expect(snapshot.cardMinimums).toBe(25);
    expect(snapshot.protectedNeed).toBe(1875);
    expect(snapshot.safeToSpend).toBe(-1275);
    expect(snapshot.primaryRisk).toBe("floor-gap");
  });

  it("rolls recurring renewals and ignores expired one-time expenses in protected cash", () => {
    const snapshot = buildDashboardSafetyModel({
      spendableCash: 1000,
      pendingCharges: 0,
      floor: 0,
      weeklySpendAllowance: 0,
      renewals: [
        { name: "Weekly Membership", amount: 25, interval: 1, intervalUnit: "weeks", nextDue: "2026-04-24" },
        { name: "Old One-Time", amount: 500, interval: 1, intervalUnit: "one-time", nextDue: "2026-04-24" },
      ],
      cards: [],
      todayStr: "2026-04-25",
    });

    expect(snapshot.upcomingBills30d).toBe(25);
    expect(snapshot.protectedNeed).toBe(25);
  });
});
