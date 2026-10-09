import { describe, expect, it } from "vitest";

import { enforceBlockedGateChatOutput, replaceUnsafeChatOutput } from "./chatOutputGuardrails.js";
import {
  buildClosedSingleCardFactResponse,
  shouldBlockRewardsComparison,
} from "./rewardsComparisonGuardrail.js";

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
            walletCardNames: ["Verified Card"],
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
          cards: [{
            name: "Quicksilver Cash Rewards",
            canonicalProductName: "Quicksilver Cash Rewards",
            earn: { catchAllMultiplier: 1.5, bonusRates: [], rotatingCategories: [] },
          }, { name: "Unavailable Card" }],
          rewardsComparison: {
            comparisonEligible: false,
            walletCardNames: ["Quicksilver Cash Rewards", "Unavailable Card"],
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

    expect(result.gateGuardStatus).toBe("rewards-single-card-fact");
    expect(result.resultText).toBe(
      "Quicksilver Cash Rewards' current authorized rewards facts are: base 1.5x.",
    );
  });

  it("blocks rewards-choice paraphrases that omit card and rewards terminology", async () => {
    const financialBrief = {
      cards: [{ name: "Quicksilver Cash Rewards" }, { name: "Unavailable Card" }],
      rewardsComparison: {
        comparisonEligible: false,
        walletCardNames: ["Quicksilver Cash Rewards", "Unavailable Card"],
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
    expect(shouldBlockRewardsComparison(financialBrief,
      "Which one is good for groceries?", "Quicksilver makes the most sense.")).toBe(true);
    expect(shouldBlockRewardsComparison(financialBrief,
      "For groceries?", "Go with Quicksilver.")).toBe(true);
    expect(shouldBlockRewardsComparison(financialBrief,
      "Is Quicksilver good for groceries?", "Quicksilver is the right choice.")).toBe(true);
    expect(shouldBlockRewardsComparison(financialBrief,
      "Which one is preferable?", "Quicksilver is preferable.")).toBe(true);
    expect(shouldBlockRewardsComparison(financialBrief,
      "How much can I afford to spend on groceries?", "Your budget supports $80.")).toBe(false);
    const annualFeeFact = buildClosedSingleCardFactResponse(
      financialBrief,
      "What is Quicksilver's annual fee?",
    );
    expect(shouldBlockRewardsComparison(financialBrief,
      "What is Quicksilver's annual fee?", annualFeeFact)).toBe(false);
  });

  it("blocks a named wallet recommendation after a pronoun-only follow-up", async () => {
    const financialBrief = {
      rewardsComparison: {
        comparisonEligible: false,
        walletCardNames: ["Quicksilver Cash Rewards", "Unavailable Card"],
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
      effectiveSnapshot: "Which one is preferable?",
      resolvedSystemPrompt: "system",
      effectiveHistory: [{ role: "user", content: "Compare my cards." }],
      resolvedModel: "model",
      providerTimeoutMs: 30_000,
      selectedProvider: "openai",
      effectiveContext: { financialBrief },
      result: { usage: { promptTokens: 1, completionTokens: 1 } },
      resultText: "Quicksilver is preferable.",
    });

    expect(result.gateGuardStatus).toBe("rewards-comparison-closed");
    expect(result.resultText).not.toContain("Quicksilver");
    expect(result.resultText).toContain("only 1 of 2 wallet cards");
  });

  it.each([
    ["What does Quicksilver earn?", "Quicksilver is preferable."],
    ["What is Quicksilver's annual fee?", "Quicksilver is the superior option."],
    ["What are Quicksilver's categories?", "Quicksilver is ideal for groceries."],
    ["What does Quicksilver earn?", "Quicksilver gives you the most value."],
  ])("replaces model prose with authorized facts for %s", async (request, unsafeOutput) => {
    const financialBrief = {
      currencyCode: "USD",
      cards: [{
        name: "Quicksilver Cash Rewards",
        canonicalProductName: "Quicksilver Cash Rewards",
        annualFee: 0,
        annualFeeSource: "record_bound",
        earn: { catchAllMultiplier: 1.5, bonusRates: [], rotatingCategories: [] },
      }],
      rewardsComparison: {
        comparisonEligible: false,
        walletCardNames: ["Quicksilver Cash Rewards", "Unavailable Card"],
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
      effectiveSnapshot: request,
      resolvedSystemPrompt: "system",
      effectiveHistory: [],
      resolvedModel: "model",
      providerTimeoutMs: 30_000,
      selectedProvider: "openai",
      effectiveContext: { financialBrief },
      result: { usage: { promptTokens: 1, completionTokens: 1 } },
      resultText: unsafeOutput,
    });

    expect(result.gateGuardStatus).toBe("rewards-single-card-fact");
    expect(result.resultText).not.toBe(unsafeOutput);
    expect(result.resultText).toContain("current authorized");
    expect(shouldBlockRewardsComparison(financialBrief, request, unsafeOutput)).toBe(true);
  });

  it("joins deterministic facts by exact canonical product identity", async () => {
    const financialBrief = {
      currencyCode: "USD",
      cards: [
        {
          name: "Capital One Venture X",
          canonicalProductName: "Capital One Venture X",
          annualFee: 395,
          annualFeeSource: "record_bound",
          earn: {
            catchAllMultiplier: 2,
            bonusRates: [{ multiplier: 10, category: "travel" }],
            rotatingCategories: [],
          },
        },
        {
          name: "Capital One Savor",
          canonicalProductName: "Capital One Savor",
          annualFee: 0,
          annualFeeSource: "record_bound",
          earn: { catchAllMultiplier: 1, bonusRates: [], rotatingCategories: [] },
        },
      ],
      rewardsComparison: {
        comparisonEligible: false,
        walletCardNames: ["Capital One Savor", "Capital One Venture X"],
        eligibleCardCount: 2,
        walletCardCount: 2,
        globalEligibleRecordCount: 4,
        globalRecordCount: 339,
      },
    };
    const run = (effectiveSnapshot, brief = financialBrief) => enforceBlockedGateChatOutput({
      env: {},
      handler: async () => "should not run",
      apiKey: "key",
      effectiveSnapshot,
      resolvedSystemPrompt: "system",
      effectiveHistory: [],
      resolvedModel: "model",
      providerTimeoutMs: 30_000,
      selectedProvider: "openai",
      effectiveContext: { financialBrief: brief },
      result: { usage: { promptTokens: 1, completionTokens: 1 } },
      resultText: "Capital One Venture X facts.",
    });

    const rewards = await run("What does Savor earn?");
    expect(rewards.resultText).toContain("Capital One Savor's");
    expect(rewards.resultText).toContain("base 1x");
    expect(rewards.resultText).not.toContain("10x");
    const fee = await run("What is Savor's annual fee?");
    expect(fee.resultText).toContain("Capital One Savor's current authorized annual fee is 0 USD.");
    expect(fee.resultText).not.toContain("395");

    const missingJoinBrief = {
      ...financialBrief,
      cards: financialBrief.cards.map((card) => (
        card.canonicalProductName === "Capital One Savor"
          ? { ...card, canonicalProductName: null }
          : card
      )),
    };
    const missingJoin = await run("What does Savor earn?", missingJoinBrief);
    expect(missingJoin.resultText).toContain("rewards facts are unavailable");
    expect(missingJoin.resultText).not.toContain("base 1x");

    const duplicateJoinBrief = {
      ...financialBrief,
      cards: [...financialBrief.cards, { ...financialBrief.cards[1] }],
    };
    const duplicateJoin = await run("What does Savor earn?", duplicateJoinBrief);
    expect(duplicateJoin.resultText).toContain("rewards facts are unavailable");
    expect(duplicateJoin.resultText).not.toContain("base 1x");
  });
});
