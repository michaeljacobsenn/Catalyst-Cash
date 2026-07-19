import { describe, expect, it } from "vitest";
import {
  buildPreviewFinancialConfig,
  createInitialIncomeState,
  createInitialSpendingState,
  parseSetupWizardDraft,
} from "./state.js";
import { buildWizardSavePayload } from "./saveRuntime.js";
import { SETUP_DEFAULT_REGISTRY } from "./defaultRegistry.js";
import { createInitialValueOrigins, markSetupDefaultUserChosen, sanitizeSetupValueOrigins } from "./setupDefaults.js";

function draft(selectedPlanActionId: unknown, intents = ["cut_subscriptions", "maximize_rewards"]) {
  return {
    step: 1,
    fastTrack: false,
    profile: {
      version: 1,
      intents,
      moneyFeeling: null,
      capturedAt: "2026-07-17T00:00:00.000Z",
      completedModules: [],
    },
    income: {},
    spending: {},
    selectedPlanActionId,
  };
}

describe("setup wizard draft", () => {
  it("restores a chosen first move that remains part of the user's goals", () => {
    expect(parseSetupWizardDraft(draft("maximize_rewards"))?.selectedPlanActionId).toBe("maximize_rewards");
  });

  it("drops stale, generic, or malformed first-move values", () => {
    expect(parseSetupWizardDraft(draft("escape_debt"))?.selectedPlanActionId).toBeNull();
    expect(parseSetupWizardDraft(draft("explore", ["explore"]))?.selectedPlanActionId).toBeNull();
    expect(parseSetupWizardDraft(draft({ id: "maximize_rewards" }))?.selectedPlanActionId).toBeNull();
  });

  it("restores by page id and keeps the onboarding exposure across reloads", () => {
    const restored = parseSetupWizardDraft({
      ...draft("maximize_rewards"),
      step: 0,
      pageId: "planPreview",
      exposureId: "exp_12345678abcd",
      trialDeferred: true,
    });

    expect(restored?.draftPageId).toBe("planPreview");
    expect(restored?.exposureId).toBe("exp_12345678abcd");
    expect(restored?.trialDeferred).toBe(true);
  });

  it("moves a legacy Wealth Targets draft to Cash Safety without deleting saved data", () => {
    const restored = parseSetupWizardDraft({
      ...draft(null, ["grow_wealth"]),
      pageId: "wealth",
      incomeSources: [{ id: "side-1", name: "Freelance", amount: 400, frequency: "monthly", type: "side" }],
      bigTicketItems: [{ name: "Car repair", cost: 1200, targetDate: "" }],
    });

    expect(restored?.draftPageId).toBe("safety");
    expect(restored?.candidate.incomeSources).toHaveLength(1);
    expect(restored?.candidate.bigTicketItems).toHaveLength(1);
  });

  it("rejects malformed exposure ids instead of persisting arbitrary text", () => {
    const restored = parseSetupWizardDraft({ ...draft(null), exposureId: "raw user text" });
    expect(restored?.exposureId).toBeNull();
  });

});

describe("setup default provenance", () => {
  it("keeps value, provenance, safety, explanation, and persistence in one registry", () => {
    for (const definition of Object.values(SETUP_DEFAULT_REGISTRY)) {
      expect(definition).toEqual(expect.objectContaining({
        value: expect.anything(),
        provenance: expect.stringMatching(/^(device|contextual|recommended)$/),
        safetyClass: expect.stringMatching(/^(safe-device-context|workflow-assumption|financial-assumption|sensitive-choice|consent-required)$/),
        explanation: expect.any(String),
        persistence: expect.stringMatching(/^(draft-and-profile|device-setting)$/),
      }));
      expect(definition.explanation.length).toBeGreaterThan(20);
    }
  });

  it("marks edited defaults as user choices and drops malformed persisted origins", () => {
    const initial = createInitialValueOrigins();
    expect(initial.currencyCode).toBe("device");
    expect(initial.defaultAPR).toBe("recommended");
    expect(markSetupDefaultUserChosen(initial, "defaultAPR").defaultAPR).toBe("user");
    expect(markSetupDefaultUserChosen(initial, "weeklySpendAllowance")).toBe(initial);
    expect(sanitizeSetupValueOrigins({ currencyCode: "restored", defaultAPR: "unsafe" })).toEqual({ currencyCode: "restored" });
  });

  it("does not infer household tax facts the user never supplied", () => {
    const income = createInitialIncomeState();
    const spending = createInitialSpendingState();
    const payload = buildWizardSavePayload(
      {
        income,
        spending,
        nonCardDebts: [],
        savingsGoal: null,
        incomeSources: [],
        bigTicketItems: [],
        creditScore: "",
        profile: null,
      },
      {}
    );

    expect(income.filingStatus).toBe("");
    expect(income.dependents).toBe("");
    expect(payload).not.toHaveProperty("filingStatus");
    expect(payload).not.toHaveProperty("dependents");
  });

  it("preserves hidden legacy credit and cash fields without rewriting them", () => {
    const income = createInitialIncomeState();
    const spending = createInitialSpendingState();
    const existing = {
      creditUtilization: 27,
      checkingBuffer: 450,
      greenStatusTarget: 1800,
      emergencyReserveTarget: 6000,
    };
    const payload = buildWizardSavePayload(
      {
        income,
        spending,
        nonCardDebts: [],
        savingsGoal: null,
        incomeSources: [],
        bigTicketItems: [],
        creditScore: "",
        profile: null,
      },
      existing
    );

    expect(payload).not.toHaveProperty("creditUtilization");
    expect(payload).not.toHaveProperty("checkingBuffer");
    expect(payload).not.toHaveProperty("greenStatusTarget");
    expect(payload).not.toHaveProperty("emergencyReserveTarget");
    expect({ ...existing, ...payload }).toMatchObject(existing);
  });

  it("updates credit-score entry date only when a valid score changes", () => {
    const baseInput = {
      income: createInitialIncomeState(),
      spending: createInitialSpendingState(),
      nonCardDebts: [],
      savingsGoal: null,
      incomeSources: [],
      bigTicketItems: [],
      profile: null,
    };
    const existing = { creditScore: 720, creditScoreDate: "2025-04-15" };

    expect(buildWizardSavePayload({ ...baseInput, creditScore: "720" }, existing).creditScoreDate).toBe("2025-04-15");
    expect(buildWizardSavePayload({ ...baseInput, creditScore: "999" }, existing)).toMatchObject(existing);
    expect(buildWizardSavePayload({ ...baseInput, creditScore: "740" }, existing)).toMatchObject({
      creditScore: 740,
      creditScoreDate: new Date().toISOString().slice(0, 10),
    });
  });
});

describe("preview financial config", () => {
  it("carries advanced income, currency, and wealth inputs into the personal preview", () => {
    const config = buildPreviewFinancialConfig({
      income: {
        ...createInitialIncomeState(),
        incomeType: "hourly",
        hourlyRateNet: "25.50",
        typicalHours: "80",
        paycheckStandard: "9000",
        paycheckDepositAccount: "savings",
        currencyCode: "EUR",
      },
      spending: {
        ...createInitialSpendingState(),
        track401k: true,
        k401AnnualLimit: "23500",
        trackHSA: true,
      },
      nonCardDebts: [],
      savingsGoal: null,
      incomeSources: [],
      bigTicketItems: [],
      creditScore: "",
      profile: null,
    });

    expect(config).toMatchObject({
      incomeType: "hourly",
      hourlyRateNet: 25.5,
      typicalHours: 80,
      paycheckStandard: 9000,
      paycheckDepositAccount: "savings",
      currencyCode: "EUR",
      track401k: true,
      k401AnnualLimit: 23500,
      trackHSA: true,
    });
  });
});
