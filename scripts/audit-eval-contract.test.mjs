import { describe, expect, it } from "vitest";

import {
  AUDIT_EVAL_MODEL_PRICING,
  AUDIT_EVAL_PRICING_AS_OF,
  assertControlledCandidateRun,
  buildAuditEvalHashes,
  buildAuditEvalModelMatrix,
  estimateAuditEvalCostUsd,
  stableStringify,
} from "./audit-eval-contract.mjs";

describe("audit eval model contract", () => {
  it("keeps the ordinary workflow on the two incumbent models", () => {
    expect(buildAuditEvalModelMatrix()).toEqual([
      expect.objectContaining({
        configurationId: "free:gpt-5.4-nano:low",
        id: "gpt-5.4-nano",
        tier: "free",
        arm: "incumbent",
        reasoningEffort: "low",
      }),
      expect.objectContaining({
        configurationId: "pro:gpt-5.4-mini:low",
        id: "gpt-5.4-mini",
        tier: "pro",
        arm: "incumbent",
        reasoningEffort: "low",
      }),
    ]);
  });

  it("adds each GPT-5.6 candidate at the incumbent effort and one level lower", () => {
    const candidates = buildAuditEvalModelMatrix({ includeGpt56: true })
      .filter((model) => model.arm === "candidate");

    expect(candidates.map((model) => [model.id, model.tier, model.reasoningEffort])).toEqual([
      ["gpt-5.6-luna", "free", "low"],
      ["gpt-5.6-luna", "free", "none"],
      ["gpt-5.6-terra", "pro", "low"],
      ["gpt-5.6-terra", "pro", "none"],
    ]);
  });

  it("preserves the existing gated Sonnet audit treatment", () => {
    expect(buildAuditEvalModelMatrix({
      includeSonnet: true,
      sonnetModel: "claude-sonnet-5",
    }).at(-1)).toMatchObject({
      configurationId: "pro:claude-sonnet-5:gated",
      provider: "anthropic",
      arm: "gated-treatment",
      auditOnly: true,
    });
  });

  it("hashes canonical inputs independently of model selection and object key order", () => {
    const first = buildAuditEvalHashes({
      systemPrompt: "fixed audit doctrine",
      requestBody: {
        model: "gpt-5.4-nano",
        provider: "openai",
        reasoningEffort: "low",
        snapshot: "same snapshot",
        context: { beta: 2, alpha: 1 },
      },
    });
    const second = buildAuditEvalHashes({
      systemPrompt: "fixed audit doctrine",
      requestBody: {
        context: { alpha: 1, beta: 2 },
        snapshot: "same snapshot",
        reasoningEffort: "none",
        provider: "openai",
        model: "gpt-5.6-luna",
      },
    });

    expect(first).toEqual(second);
    expect(first.promptHash).toMatch(/^[a-f0-9]{64}$/);
    expect(first.inputHash).toMatch(/^[a-f0-9]{64}$/);
    expect(buildAuditEvalHashes({
      systemPrompt: "changed audit doctrine",
      requestBody: { snapshot: "same snapshot", context: { alpha: 1, beta: 2 } },
    }).promptHash).not.toBe(first.promptHash);
    expect(stableStringify({ beta: 2, alpha: 1 })).toBe('{"alpha":1,"beta":2}');
  });

  it("locks the dated official comparison prices", () => {
    expect(AUDIT_EVAL_PRICING_AS_OF).toBe("2026-08-12");
    expect(AUDIT_EVAL_MODEL_PRICING["gpt-5.6-luna"]).toEqual({
      inputPerMillion: 1,
      cachedInputPerMillion: 0.1,
      outputPerMillion: 6,
    });
    expect(AUDIT_EVAL_MODEL_PRICING["gpt-5.6-terra"]).toEqual({
      inputPerMillion: 2.5,
      cachedInputPerMillion: 0.25,
      outputPerMillion: 15,
    });
  });

  it("calculates token cost with cached-input pricing and reports unknown models honestly", () => {
    expect(estimateAuditEvalCostUsd({
      modelId: "gpt-5.6-luna",
      promptTokens: 1_000,
      cachedPromptTokens: 200,
      completionTokens: 500,
    })).toBe(0.00382);
    expect(estimateAuditEvalCostUsd({
      modelId: "claude-sonnet-5",
      promptTokens: 1_000,
      completionTokens: 500,
    })).toBeNull();

    expect(AUDIT_EVAL_MODEL_PRICING["gpt-5.6-luna"].inputPerMillion)
      .toBeGreaterThan(AUDIT_EVAL_MODEL_PRICING["gpt-5.4-nano"].inputPerMillion);
    expect(AUDIT_EVAL_MODEL_PRICING["gpt-5.6-terra"].inputPerMillion)
      .toBeGreaterThan(AUDIT_EVAL_MODEL_PRICING["gpt-5.4-mini"].inputPerMillion);
  });

  it("requires an identified, transport-ready, explicitly capped candidate run", () => {
    const models = buildAuditEvalModelMatrix({ includeGpt56: true });
    const base = {
      models,
      scenarioCount: 2,
      chatScenarioCount: 1,
      promptsPerScenario: 4,
      skipChat: false,
      maxRequests: 36,
      candidateRoutingReady: true,
      reasoningPassthroughReady: true,
    };

    expect(() => assertControlledCandidateRun(base)).toThrow(/AUDIT_EVAL_RUN_ID/);
    expect(() => assertControlledCandidateRun({
      ...base,
      runId: "gpt56-eval-001",
      candidateRoutingReady: false,
    })).toThrow(/routing is not confirmed/);
    expect(() => assertControlledCandidateRun({
      ...base,
      runId: "gpt56-eval-001",
      reasoningPassthroughReady: false,
    })).toThrow(/reasoning passthrough/);
    expect(() => assertControlledCandidateRun({
      ...base,
      runId: "gpt56-eval-001",
      maxRequests: 35,
    })).toThrow(/requires 36 requests/);

    expect(assertControlledCandidateRun({
      ...base,
      runId: "gpt56-eval-001",
    })).toEqual({
      candidateRun: true,
      plannedAuditRequests: 12,
      plannedChatRequests: 24,
      plannedRequests: 36,
    });
  });
});
