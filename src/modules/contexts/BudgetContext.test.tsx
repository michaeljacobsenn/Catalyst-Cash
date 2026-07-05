/* @vitest-environment jsdom */
import React, { act, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Renewal } from "../../types/index.js";
import { deriveDemoBudgetLines, BudgetProvider, useBudget, type BudgetLine } from "./BudgetContext.js";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const { dbStore, dbSet, settingsState, portfolioState } = vi.hoisted(() => ({
  dbStore: new Map<string, unknown>(),
  dbSet: vi.fn(async (key: string, value: unknown) => {
    dbStore.set(key, value);
  }),
  settingsState: {
    financialConfig: {} as Record<string, unknown>,
  },
  portfolioState: {
    renewals: [] as Array<Record<string, unknown>>,
  },
}));

vi.mock("../utils.js", () => ({
  db: {
    get: vi.fn(async (key: string) => (dbStore.has(key) ? dbStore.get(key) : null)),
    set: dbSet,
    del: vi.fn(async (key: string) => {
      dbStore.delete(key);
    }),
  },
}));

vi.mock("./SettingsContext.js", () => ({
  useSettings: vi.fn(() => ({
    financialConfig: settingsState.financialConfig,
  })),
}));

vi.mock("./PortfolioContext.js", () => ({
  usePortfolio: vi.fn(() => ({
    renewals: portfolioState.renewals,
  })),
}));

const mountedRoots: Array<{ root: Root; container: HTMLDivElement }> = [];

const phase1AuditCategories = {
  Groceries: { total: 154.2 * 4.333 },
  Dining: { total: 61.35 * 4.333 },
  Transport: { total: 44.7 * 4.333 },
  Shopping: { total: 58.25 * 4.333 },
  Entertainment: { total: 32.5 * 4.333 },
};

const phase4AuditCategories = {
  Groceries: { total: 132.7 * 4.333 },
  Dining: { total: 36.4 * 4.333 },
  Transport: { total: 35.8 * 4.333 },
  Shopping: { total: 24.2 * 4.333 },
  Entertainment: { total: 19.6 * 4.333 },
};

const demoRenewals: Renewal[] = [
  { id: "xfinity", name: "Xfinity Internet", amount: 72, interval: 1, intervalUnit: "months", category: "internet" },
  { id: "verizon", name: "Verizon Mobile", amount: 84, interval: 1, intervalUnit: "months", category: "phone" },
  { id: "geico", name: "GEICO Auto Insurance", amount: 138, interval: 1, intervalUnit: "months", category: "insurance" },
  { id: "netflix", name: "Netflix Standard", amount: 15.49, interval: 1, intervalUnit: "months", category: "streaming" },
  { id: "planet-fitness", name: "Planet Fitness", amount: 24.99, interval: 1, intervalUnit: "months", category: "health" },
];

const phase1SavingsGoals = [
  { name: "Emergency Fund", targetAmount: 13000, currentAmount: 1750, targetDate: "2026-12-16" },
  { name: "Home Down Payment", targetAmount: 12000, currentAmount: 450, targetDate: "2027-07-14" },
];

const phase4SavingsGoals = [
  { name: "Emergency Fund", targetAmount: 13000, currentAmount: 4300, targetDate: "2026-10-22" },
  { name: "Home Down Payment", targetAmount: 12000, currentAmount: 1500, targetDate: "2027-05-15" },
];

function renderInDom(element: React.ReactElement) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  mountedRoots.push({ root, container });
  act(() => {
    root.render(element);
  });
  return root;
}

async function waitForAssertion(assertion: () => void) {
  const deadline = Date.now() + 1500;
  let lastError: unknown = null;
  while (Date.now() < deadline) {
    try {
      assertion();
      return;
    } catch (error) {
      lastError = error;
      await act(async () => {
        await new Promise(resolve => setTimeout(resolve, 20));
      });
    }
  }
  throw lastError;
}

function snapshotLines(lines: BudgetLine[]) {
  return lines.map(line => ({
    name: line.name,
    amount: line.amount,
    bucket: line.bucket,
  }));
}

function getDemoInputs(scenarioId: string) {
  const isPhase4 = scenarioId === "wealth_builder";
  return {
    auditCategories: isPhase4 ? phase4AuditCategories : phase1AuditCategories,
    renewals: demoRenewals,
    savingsGoals: isPhase4 ? phase4SavingsGoals : phase1SavingsGoals,
    payFrequency: "bi-weekly" as const,
  };
}

function Probe({ onSnapshot }: { onSnapshot: (snapshot: ReturnType<typeof useBudget>) => void }) {
  const budget = useBudget();

  useEffect(() => {
    onSnapshot(budget);
  }, [budget, onSnapshot]);

  return null;
}

describe("BudgetProvider demo-derived lines", () => {
  beforeEach(() => {
    dbStore.clear();
    dbSet.mockClear();
    settingsState.financialConfig = {};
    portfolioState.renewals = [];
  });

  afterEach(() => {
    while (mountedRoots.length > 0) {
      const mounted = mountedRoots.pop();
      if (!mounted) continue;
      act(() => {
        mounted.root.unmount();
      });
      mounted.container.remove();
    }
  });

  it("derives demo lines from audit categories, renewals, and savings goals", () => {
    const inputs = getDemoInputs("everyday_momentum");
    const lines = deriveDemoBudgetLines(inputs);

    expect(lines.map(line => line.name)).toEqual(expect.arrayContaining([
      "Groceries",
      "Dining",
      "Xfinity Internet",
      "Verizon Mobile",
      "Savings goals",
    ]));
  });

  it("produces phase-specific category targets", () => {
    const phase1 = deriveDemoBudgetLines(getDemoInputs("everyday_momentum"));
    const phase4 = deriveDemoBudgetLines(getDemoInputs("wealth_builder"));

    expect(phase1.find(line => line.name === "Groceries")?.amount).toBeCloseTo(308.38, 2);
    expect(phase4.find(line => line.name === "Groceries")?.amount).toBeCloseTo(265.38, 2);
  });

  it("derives a phase-specific savings goals target from remaining balance and target dates", () => {
    const phase1 = deriveDemoBudgetLines(getDemoInputs("everyday_momentum"));
    const phase4 = deriveDemoBudgetLines(getDemoInputs("wealth_builder"));

    expect(phase1.find(line => line.name === "Savings goals")?.amount).toBeGreaterThan(0);
    expect(phase4.find(line => line.name === "Savings goals")?.amount).toBeGreaterThan(0);
    expect(phase1.find(line => line.name === "Savings goals")?.amount).not.toBe(phase4.find(line => line.name === "Savings goals")?.amount);
  });

  it("maps derived category lines into budget buckets", () => {
    const lines = deriveDemoBudgetLines(getDemoInputs("everyday_momentum"));

    expect(lines.find(line => line.name === "Groceries")?.bucket).toBe("needs");
    expect(lines.find(line => line.name === "Transport")?.bucket).toBe("needs");
    expect(lines.find(line => line.name === "Entertainment")?.bucket).toBe("wants");
    expect(lines.find(line => line.name === "Savings goals")?.bucket).toBe("savings");
  });

  it("keeps renewal-derived lines alongside category-derived demo lines", () => {
    const lines = deriveDemoBudgetLines(getDemoInputs("everyday_momentum"));

    expect(lines.find(line => line.name === "GEICO Auto Insurance")?.bucket).toBe("bills");
    expect(lines.find(line => line.name === "Planet Fitness")?.bucket).toBe("needs");
    expect(lines.find(line => line.name === "Netflix Standard")?.bucket).toBe("wants");
  });

  it("returns demo-derived lines instead of persisted budget-lines-v2 in demo mode", async () => {
    const snapshots: Array<ReturnType<typeof useBudget>> = [];
    const inputs = getDemoInputs("everyday_momentum");
    dbStore.set("budget-lines-v2", [{ id: "persisted-rent", name: "Persisted Rent", amount: 900, bucket: "bills", icon: "🏠" }]);
    settingsState.financialConfig = { isDemoConfig: true, payFrequency: inputs.payFrequency, savingsGoals: inputs.savingsGoals };
    portfolioState.renewals = inputs.renewals;

    renderInDom(
      <BudgetProvider isDemoBudget currentAuditCategories={inputs.auditCategories}>
        <Probe onSnapshot={snapshot => snapshots.push(snapshot)} />
      </BudgetProvider>
    );

    await waitForAssertion(() => {
      expect(snapshotLines(snapshots.at(-1)?.lines || [])).toEqual(expect.arrayContaining([
        expect.objectContaining({ name: "Groceries" }),
        expect.objectContaining({ name: "Savings goals" }),
      ]));
      expect(snapshots.at(-1)?.lines.some(line => line.name === "Persisted Rent")).toBe(false);
    });
  });

  it("returns persisted budget-lines-v2 in non-demo mode", async () => {
    const snapshots: Array<ReturnType<typeof useBudget>> = [];
    dbStore.set("budget-lines-v2", [{ id: "persisted-rent", name: "Persisted Rent", amount: 900, bucket: "bills", icon: "🏠" }]);
    settingsState.financialConfig = { isDemoConfig: false, payFrequency: "monthly" };

    renderInDom(
      <BudgetProvider isDemoBudget={false}>
        <Probe onSnapshot={snapshot => snapshots.push(snapshot)} />
      </BudgetProvider>
    );

    await waitForAssertion(() => {
      expect(snapshotLines(snapshots.at(-1)?.lines || [])).toContainEqual({
        name: "Persisted Rent",
        amount: 900,
        bucket: "bills",
      });
    });
  });

  it("does not write budget-lines-v2 while rendering demo lines", async () => {
    const inputs = getDemoInputs("everyday_momentum");
    settingsState.financialConfig = { isDemoConfig: true, payFrequency: inputs.payFrequency, savingsGoals: inputs.savingsGoals };
    portfolioState.renewals = inputs.renewals;

    renderInDom(
      <BudgetProvider isDemoBudget currentAuditCategories={inputs.auditCategories}>
        <Probe onSnapshot={() => {}} />
      </BudgetProvider>
    );

    await waitForAssertion(() => {
      expect(dbSet).not.toHaveBeenCalledWith("budget-lines-v2", expect.anything());
    });
  });

  it("does not write budget-lines-v2 during demo phase switches", async () => {
    const snapshots: Array<ReturnType<typeof useBudget>> = [];
    const phase1 = getDemoInputs("everyday_momentum");
    const phase4 = getDemoInputs("wealth_builder");
    settingsState.financialConfig = { isDemoConfig: true, payFrequency: phase1.payFrequency, savingsGoals: phase1.savingsGoals };
    portfolioState.renewals = phase1.renewals;
    const root = renderInDom(
      <BudgetProvider isDemoBudget currentAuditCategories={phase1.auditCategories}>
        <Probe onSnapshot={snapshot => snapshots.push(snapshot)} />
      </BudgetProvider>
    );

    await waitForAssertion(() => {
      expect(snapshots.at(-1)?.lines.find(line => line.name === "Groceries")?.amount).toBeCloseTo(308.38, 2);
    });

    settingsState.financialConfig = { isDemoConfig: true, payFrequency: phase4.payFrequency, savingsGoals: phase4.savingsGoals };
    portfolioState.renewals = phase4.renewals;
    act(() => {
      root.render(
        <BudgetProvider isDemoBudget currentAuditCategories={phase4.auditCategories}>
          <Probe onSnapshot={snapshot => snapshots.push(snapshot)} />
        </BudgetProvider>
      );
    });

    await waitForAssertion(() => {
      expect(snapshots.at(-1)?.lines.find(line => line.name === "Groceries")?.amount).toBeCloseTo(265.38, 2);
      expect(dbSet).not.toHaveBeenCalledWith("budget-lines-v2", expect.anything());
    });
  });

  it("makes budget mutation actions no-ops in demo mode", async () => {
    const snapshots: Array<ReturnType<typeof useBudget>> = [];
    const inputs = getDemoInputs("everyday_momentum");
    settingsState.financialConfig = { isDemoConfig: true, payFrequency: inputs.payFrequency, savingsGoals: inputs.savingsGoals };
    portfolioState.renewals = inputs.renewals;

    renderInDom(
      <BudgetProvider isDemoBudget currentAuditCategories={inputs.auditCategories}>
        <Probe onSnapshot={snapshot => snapshots.push(snapshot)} />
      </BudgetProvider>
    );

    await waitForAssertion(() => {
      expect(snapshots.at(-1)?.lines.length).toBeGreaterThan(0);
    });
    await act(async () => {
      await snapshots.at(-1)?.addLine({ name: "Should Not Persist", amount: 10, bucket: "wants", icon: "💸" });
      await snapshots.at(-1)?.clearBudget();
      await snapshots.at(-1)?.syncFromCurrentExpenses(inputs.auditCategories, { renewals: inputs.renewals });
    });

    expect(dbSet).not.toHaveBeenCalledWith("budget-lines-v2", expect.anything());
    expect(snapshots.at(-1)?.lines.some(line => line.name === "Should Not Persist")).toBe(false);
  });

  it("returns to persisted lines after demo mode exits", async () => {
    const snapshots: Array<ReturnType<typeof useBudget>> = [];
    const inputs = getDemoInputs("everyday_momentum");
    dbStore.set("budget-lines-v2", [{ id: "persisted-rent", name: "Persisted Rent", amount: 900, bucket: "bills", icon: "🏠" }]);
    settingsState.financialConfig = { isDemoConfig: true, payFrequency: inputs.payFrequency, savingsGoals: inputs.savingsGoals };
    portfolioState.renewals = inputs.renewals;
    const root = renderInDom(
      <BudgetProvider isDemoBudget currentAuditCategories={inputs.auditCategories}>
        <Probe onSnapshot={snapshot => snapshots.push(snapshot)} />
      </BudgetProvider>
    );

    await waitForAssertion(() => {
      expect(snapshots.at(-1)?.lines.some(line => line.name === "Groceries")).toBe(true);
    });

    settingsState.financialConfig = { isDemoConfig: false, payFrequency: "monthly" };
    portfolioState.renewals = [];
    act(() => {
      root.render(
        <BudgetProvider isDemoBudget={false}>
          <Probe onSnapshot={snapshot => snapshots.push(snapshot)} />
        </BudgetProvider>
      );
    });

    await waitForAssertion(() => {
      expect(snapshots.at(-1)?.lines.some(line => line.name === "Groceries")).toBe(false);
      expect(snapshots.at(-1)?.lines.some(line => line.name === "Persisted Rent")).toBe(true);
    });
  });
});
