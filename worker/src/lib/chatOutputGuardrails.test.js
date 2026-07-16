import { describe, expect, it } from "vitest";

import { enforceBlockedGateChatOutput, replaceUnsafeChatOutput } from "./chatOutputGuardrails.js";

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
});
