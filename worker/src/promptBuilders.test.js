import { describe, expect, it } from "vitest";

import { getSystemPromptCore } from "./promptBuilders.js";
import {
  CASH_PRIORITY_DOCTRINE,
  COACHING_VOICE,
  DEBT_METHOD,
  GATE_ENFORCEMENT,
  INCOME_STABILITY,
  INVESTING_READINESS,
  MINIMUM_PAYMENT_DOCTRINE,
  OPTIMIZE_STAGE_DOCTRINE,
  SAFETY_DOCTRINE,
  STAGE_CLASSIFIER,
  SURPLUS_ALLOCATION,
  WEALTH_LADDER_DOCTRINE,
} from "./prompts/financialDoctrine.js";

describe("promptBuilders", () => {
  it("includes the executive quality standard in the audit prompt", () => {
    const prompt = getSystemPromptCore({ currencyCode: "USD" }, [], [], "", null, {});

    expect(prompt).toContain("A+) EXECUTIVE QUALITY STANDARD (HARD)");
    expect(prompt).toContain("Write like a CFO / operator reviewing weekly cash position");
    expect(prompt).toContain("Distinguish facts, assumptions, and contradictions explicitly.");
    expect(prompt).toContain("Avoid generic education, filler, or broad checklists");
  });

  it("injects shared financial doctrine into the audit prompt", () => {
    const prompt = getSystemPromptCore({ currencyCode: "USD" }, [], [], "", null, {});

    expect(prompt).toContain(SAFETY_DOCTRINE);
    expect(prompt).toContain(CASH_PRIORITY_DOCTRINE);
    expect(prompt).toContain(MINIMUM_PAYMENT_DOCTRINE);
    expect(prompt).toContain(WEALTH_LADDER_DOCTRINE);
    expect(prompt).toContain(STAGE_CLASSIFIER);
    expect(prompt).toContain(INCOME_STABILITY);
    expect(prompt).toContain(INVESTING_READINESS);
    expect(prompt).toContain(GATE_ENFORCEMENT);
    expect(prompt).toContain(DEBT_METHOD);
    expect(prompt).toContain(SURPLUS_ALLOCATION);
    expect(prompt).toContain(COACHING_VOICE);
    expect(prompt).toContain("starter floor met + APR <20% + essentials covered = open");
    expect(prompt).toContain("the gated topic is invisible");
    expect(prompt).toContain("Known-data rule");
  });

  it("injects optimize doctrine only for optimize-stage audit context", () => {
    const defaultPrompt = getSystemPromptCore({ currencyCode: "USD" }, [], [], "", null, {});
    const optimizePrompt = getSystemPromptCore(
      { currencyCode: "USD" },
      [],
      [],
      "",
      null,
      { compactState: { stage: "optimize" } }
    );

    expect(defaultPrompt).not.toContain(OPTIMIZE_STAGE_DOCTRINE);
    expect(optimizePrompt).toContain(OPTIMIZE_STAGE_DOCTRINE);
  });

  it("instructs audit categories to use monthly display-name keyed totals", () => {
    const prompt = getSystemPromptCore(
      { currencyCode: "USD" },
      [],
      [],
      "",
      null,
      {
        budgetContext: {
          paychecksPerMonth: 2.17,
          lines: [{ name: "Groceries", bucket: "needs", perCycleTarget: 225 }],
        },
      }
    );

    expect(prompt).toContain("values shaped as { total: monthlyDollarNumber }");
    expect(prompt).toContain("MONTHLY dollars spent, not weekly or cycle-based");
  });
});
