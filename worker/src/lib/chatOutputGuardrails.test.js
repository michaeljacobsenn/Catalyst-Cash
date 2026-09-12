import { describe, expect, it } from "vitest";

import { enforceBlockedGateChatOutput, replaceUnsafeChatOutput } from "./chatOutputGuardrails.js";
import { shouldBlockRewardsComparison } from "./rewardsComparisonGuardrail.js";

function blockedGateContext(overrides = {}) {
  return {
    financialBrief: {
      compactState: {
        investing: { gate: "blocked" },
        floor: { current: 500, starterTarget: 1500 },
        income: { monthlySurplus: 250 },
        surplusTarget: "emergency savings",
      },
    },
    ...overrides,
  };
}

describe("chat output guardrails", () => {
  it("sanitizes unsafe certainty language while preserving allowed chat output", () => {
    const result = replaceUnsafeChatOutput(
      {},
      "openai",
      "model",
      "No, invest this week is a guaranteed net win.",
      {}
    );

    expect(result).toBe("No, do not invest this week is the stronger math move.");
  });

  it("returns original blocked-gate chat output when no gated topic leaks", async () => {
    const result = await enforceBlockedGateChatOutput({
      env: {},
      handler: async () => "should not run",
      apiKey: "key",
      effectiveSnapshot: "Can I do this?",
      resolvedSystemPrompt: "system",
      effectiveHistory: [],
      resolvedModel: "model",
      providerTimeoutMs: 30_000,
      selectedProvider: "openai",
      effectiveContext: blockedGateContext(),
      result: { usage: { promptTokens: 1, completionTokens: 1 } },
      resultText: "Build the emergency cushion first.",
    });

    expect(result.gateGuardStatus).toBe("original_clean");
    expect(result.resultText).toBe("Build the emergency cushion first.");
  });

  it("uses the deterministic hard fallback when blocked-gate regeneration still leaks", async () => {
    const result = await enforceBlockedGateChatOutput({
      env: {},
      handler: async () => ({ text: "You should invest in index funds.", usage: { promptTokens: 2, completionTokens: 3 } }),
      apiKey: "key",
      effectiveSnapshot: "Should I invest?",
      resolvedSystemPrompt: "system",
      effectiveHistory: [],
      resolvedModel: "model",
      providerTimeoutMs: 30_000,
      selectedProvider: "openai",
      effectiveContext: blockedGateContext(),
      result: { usage: { promptTokens: 5, completionTokens: 7 } },
      resultText: "You should invest now.",
    });

    expect(result.gateGuardStatus).toBe("hard_fallback");
    expect(result.resultText).toContain("Your $250/month surplus has one job right now");
    expect(result.resultText).toContain("getting your emergency cushion to $1,500");
    expect(result.resultText).toContain("Educational only — not professional financial, tax, or legal advice.");
    expect(result.result.usage).toEqual({ promptTokens: 7, completionTokens: 10, cachedPromptTokens: 0 });
  });

  it("replaces comparative rewards guidance when the declared wallet is incomplete", async () => {
    let handlerCalled = false;
    const result = await enforceBlockedGateChatOutput({
      env: {},
      handler: async () => {
        handlerCalled = true;
        return "should not run";
      },
      apiKey: "key",
      effectiveSnapshot: "Which card should I use for groceries?",
      resolvedSystemPrompt: "system",
      effectiveHistory: [],
      resolvedModel: "model",
      providerTimeoutMs: 30_000,
      selectedProvider: "openai",
      effectiveContext: {
        financialBrief: {
          rewardsComparison: {
            comparisonEligible: false,
            eligibleCardCount: 1,
            walletCardCount: 2,
            globalEligibleRecordCount: 4,
            globalRecordCount: 339,
          },
        },
      },
      result: { usage: { promptTokens: 1, completionTokens: 1 } },
      resultText: "Verified Card is the best card for groceries.",
    });

    expect(handlerCalled).toBe(false);
    expect(result.gateGuardStatus).toBe("rewards-comparison-closed");
    expect(result.resultText).toContain("only 1 of 2 wallet cards");
    expect(result.resultText).toContain("remain unavailable");
    expect(result.resultText).not.toContain("Verified Card");
  });

  it("preserves a noncomparative exact-card fact while rewards comparison is closed", async () => {
    const result = await enforceBlockedGateChatOutput({
      env: {},
      handler: async () => "should not run",
      apiKey: "key",
      effectiveSnapshot: "What does my Quicksilver earn?",
      resolvedSystemPrompt: "system",
      effectiveHistory: [],
      resolvedModel: "model",
      providerTimeoutMs: 30_000,
      selectedProvider: "openai",
      effectiveContext: {
        financialBrief: {
          cards: [{ name: "Quicksilver Cash Rewards" }, { name: "Unavailable Card" }],
          rewardsComparison: {
            comparisonEligible: false,
            eligibleCardCount: 1,
            walletCardCount: 2,
            globalEligibleRecordCount: 4,
            globalRecordCount: 339,
          },
        },
      },
      result: { usage: { promptTokens: 1, completionTokens: 1 } },
      resultText: "Quicksilver earns 1.5% on this purchase.",
    });

    expect(result.gateGuardStatus).toBe("not-applicable");
    expect(result.resultText).toBe("Quicksilver earns 1.5% on this purchase.");
  });

  it("blocks rewards-choice paraphrases that omit card and rewards terminology", async () => {
    const financialBrief = {
      cards: [{ name: "Quicksilver Cash Rewards" }, { name: "Unavailable Card" }],
      rewardsComparison: {
        comparisonEligible: false,
        eligibleCardCount: 1,
        walletCardCount: 2,
        globalEligibleRecordCount: 4,
        globalRecordCount: 339,
      },
    };
    const result = await enforceBlockedGateChatOutput({
      env: {},
      handler: async () => "should not run",
      apiKey: "key",
      effectiveSnapshot: "Which should I use for groceries?",
      resolvedSystemPrompt: "system",
      effectiveHistory: [],
      resolvedModel: "model",
      providerTimeoutMs: 30_000,
      selectedProvider: "openai",
      effectiveContext: { financialBrief },
      result: { usage: { promptTokens: 1, completionTokens: 1 } },
      resultText: "Choose Quicksilver; it earns more.",
    });

    expect(result.gateGuardStatus).toBe("rewards-comparison-closed");
    expect(result.resultText).not.toContain("Quicksilver");
    expect(result.resultText).toContain("only 1 of 2 wallet cards");
    expect(shouldBlockRewardsComparison(financialBrief,
      "What should I pay with?", "Quicksilver.")).toBe(true);
    expect(shouldBlockRewardsComparison(financialBrief,
      "Help me maximize grocery earnings.", "Quicksilver.")).toBe(true);
  });
});
