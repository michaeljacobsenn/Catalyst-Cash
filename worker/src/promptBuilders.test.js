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

  it("renders collection-account context (status, original creditor, collector) in the audit prompt", () => {
    const prompt = getSystemPromptCore(
      { currencyCode: "USD",
        nonCardDebts: [
          {
            name: "Old Utility Collection",
            type: "collections",
            balance: 760,
            minimum: 0,
            apr: 0,
            collectionStatus: "active",
            originalCreditor: "Metro Utilities",
            collectionAgency: "Northstar Recovery",
          },
        ],
      },
      [],
      [],
      "",
      null,
      {}
    );

    expect(prompt).toContain("Collection account");
    expect(prompt).toContain("status active");
    expect(prompt).toContain("original creditor Metro Utilities");
    expect(prompt).toContain("collector Northstar Recovery");
  });

  it("does not append collection context to a non-collection debt", () => {
    const prompt = getSystemPromptCore(
      { currencyCode: "USD",
        nonCardDebts: [{ name: "Student Loan", type: "student", balance: 14000, minimum: 180, apr: 5.8 }],
      },
      [],
      [],
      "",
      null,
      {}
    );

    expect(prompt).toContain("Student Loan");
    expect(prompt).not.toContain("Collection account");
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

  it("treats completed and expired welcome bonuses as cleanup instead of active reward value", () => {
    const prompt = getSystemPromptCore(
      { currencyCode: "USD" },
      [],
      [],
      "",
      null,
      {
        rewardDecisionContext: {
          activeWelcomeBonusCount: 1,
          retiredWelcomeBonusCount: 2,
          welcomeBonuses: [
            {
              cardName: "Freedom Unlimited",
              reward: "200 CASH",
              rewardValue: 200,
              remainingSpend: 150,
              status: "on-track",
            },
          ],
          retiredWelcomeBonuses: [
            {
              cardName: "SavorOne",
              reward: "200 CASH",
              rewardValue: 200,
              status: "completed",
              deadline: "2026-07-01",
            },
            {
              cardName: "Venture",
              reward: "75,000 CAPITAL_ONE",
              rewardValue: 750,
              status: "expired",
              deadline: "2026-05-01",
            },
          ],
        },
      }
    );

    expect(prompt).toContain("Welcome bonus follow-up queue: 2");
    expect(prompt).toContain("confirm issuer posted reward, then archive");
    expect(prompt).toContain("archive expired tracker unless issuer renewed terms");
    expect(prompt).toContain("Completed bonuses should be verification/archive tasks");
    expect(prompt).toContain("expired offers or bonuses should not count as active opportunity value");
  });
});
