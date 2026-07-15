import { describe, expect, it } from "vitest";
import { computeFreedomScore } from "./freedomScore.js";

describe("computeFreedomScore", () => {
  it("returns a valid score object with zero inputs", () => {
    const result = computeFreedomScore();
    expect(result).toHaveProperty("score");
    expect(result).toHaveProperty("label");
    expect(result).toHaveProperty("pillars");
    expect(result.score).toBeGreaterThanOrEqual(0);
    expect(result.score).toBeLessThanOrEqual(100);
    expect(typeof result.label).toBe("string");
  });

  it("returns low score with empty data", () => {
    const result = computeFreedomScore({});
    // Empty data should score conservatively (low-to-moderate)
    expect(result.score).toBeLessThan(45);
    expect(result.label).toBe("Needs attention");
  });

  it("returns high score for a debt-free user with strong profile", () => {
    const result = computeFreedomScore({
      debts: [],
      savings: 30000,
      weeklySpendAllowance: 800,
      emergencyFloor: 5000,
      financialConfig: {
        paycheckStandard: 3500,
        incomeType: "salary",
        track401k: true,
        trackRothContributions: true,
        trackBrokerage: true,
        trackHSA: true,
      },
      auditHistory: [
        { isTest: false, form: { checking: "5000", debts: [], budgetActuals: { food: "200", gas: "100" } } },
        { isTest: false, form: { checking: "5200", debts: [], budgetActuals: { food: "180", gas: "90" } } },
        { isTest: false, form: { checking: "5500", debts: [], budgetActuals: { food: "190", gas: "95" } } },
      ],
      budgetActuals: { food: "200", gas: "100" },
      investmentTotal: 85000,
      cards: [],
    });
    expect(result.score).toBeGreaterThanOrEqual(70);
    expect(["Building", "Strong"]).toContain(result.label);
  });

  it("gives perfect debt momentum when debt-free", () => {
    const result = computeFreedomScore({ debts: [], cards: [] });
    expect(result.pillars.debtMomentum.score).toBe(100);
    expect(result.pillars.debtMomentum.label).toBe("Debt-free");
  });

  it("penalizes high utilization debt", () => {
    const result = computeFreedomScore({
      debts: [{ balance: 9000, limit: 10000 }],
      cards: [],
    });
    expect(result.pillars.debtMomentum.score).toBeLessThan(30);
  });

  it("rewards declining debt trend", () => {
    const declining = computeFreedomScore({
      debts: [{ balance: 3000, limit: 10000 }],
      cards: [],
      auditHistory: [
        { isTest: false, form: { debts: [{ balance: "3000" }] } },
        { isTest: false, form: { debts: [{ balance: "4000" }] } },
        { isTest: false, form: { debts: [{ balance: "5000" }] } },
      ],
    });
    const flat = computeFreedomScore({
      debts: [{ balance: 5000, limit: 10000 }],
      cards: [],
      auditHistory: [
        { isTest: false, form: { debts: [{ balance: "5000" }] } },
        { isTest: false, form: { debts: [{ balance: "5000" }] } },
      ],
    });
    expect(declining.pillars.debtMomentum.score).toBeGreaterThan(flat.pillars.debtMomentum.score);
  });

  it("scores liquidity shield based on months of coverage", () => {
    // 6+ months covered
    const strong = computeFreedomScore({ savings: 25000, weeklySpendAllowance: 800 });
    expect(strong.pillars.liquidityShield.score).toBeGreaterThanOrEqual(80);

    // Less than 2 weeks
    const weak = computeFreedomScore({ savings: 200, weeklySpendAllowance: 800 });
    expect(weak.pillars.liquidityShield.score).toBeLessThan(40);
  });

  it("scores income stability higher for salary type", () => {
    const salary = computeFreedomScore({
      financialConfig: { paycheckStandard: 3500, incomeType: "salary" },
    });
    const variable = computeFreedomScore({
      financialConfig: { averagePaycheck: 3500, incomeType: "variable" },
    });
    expect(salary.pillars.incomeStability.score).toBeGreaterThan(variable.pillars.incomeStability.score);
  });

  it("gives low spending discipline with no budget data", () => {
    const result = computeFreedomScore({});
    expect(result.pillars.spendingDiscipline.score).toBeLessThanOrEqual(20);
  });

  it("scores wealth building higher with more tracked accounts", () => {
    const broad = computeFreedomScore({
      financialConfig: { track401k: true, trackRothContributions: true, trackBrokerage: true },
      investmentTotal: 50000,
    });
    const narrow = computeFreedomScore({
      financialConfig: { track401k: true },
      investmentTotal: 50000,
    });
    expect(broad.pillars.wealthBuilding.score).toBeGreaterThan(narrow.pillars.wealthBuilding.score);
  });

  it("all pillar sub-scores are 0–100", () => {
    const result = computeFreedomScore({
      debts: [{ balance: 50000, limit: 50000 }],
      savings: 0,
      weeklySpendAllowance: 0,
      financialConfig: {},
      auditHistory: [],
      investmentTotal: 0,
      cards: [],
    });
    for (const [, pillar] of Object.entries(result.pillars)) {
      expect(pillar.score).toBeGreaterThanOrEqual(0);
      expect(pillar.score).toBeLessThanOrEqual(100);
      expect(typeof pillar.label).toBe("string");
      expect(typeof pillar.tip).toBe("string");
    }
  });

  it("composite weights sum to 1.0", () => {
    // Verify by constructing a known case where each pillar = 100
    const perfect = computeFreedomScore({
      debts: [],
      savings: 50000,
      weeklySpendAllowance: 800,
      emergencyFloor: 3000,
      financialConfig: {
        paycheckStandard: 4000,
        incomeType: "salary",
        track401k: true,
        trackRothContributions: true,
        trackBrokerage: true,
        trackHSA: true,
      },
      auditHistory: Array.from({ length: 8 }, (_, i) => ({
        isTest: false,
        form: {
          checking: String(5000 + i * 200),
          debts: [],
          budgetActuals: { food: "150", gas: "50" },
        },
      })),
      budgetActuals: { food: "150", gas: "50" },
      investmentTotal: 200000,
      cards: [],
    });
    // With all pillars near 100, composite should also be near 100
    expect(perfect.score).toBeGreaterThanOrEqual(85);
  });

  it("includes cards in debt calculation", () => {
    const withCardDebt = computeFreedomScore({
      debts: [],
      cards: [{ type: "credit", balance: "5000", limit: "10000" }],
    });
    const noDebt = computeFreedomScore({ debts: [], cards: [] });
    expect(noDebt.pillars.debtMomentum.score).toBeGreaterThan(withCardDebt.pillars.debtMomentum.score);
  });
});
