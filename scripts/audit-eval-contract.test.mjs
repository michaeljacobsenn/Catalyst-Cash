import { describe, expect, it } from "vitest";

import {
  AUDIT_EVAL_MAX_PROVIDER_ATTEMPTS_PER_REQUEST,
  AUDIT_EVAL_MODEL_PRICING,
  AUDIT_EVAL_PRICING_AS_OF,
  assertControlledCandidateRun,
  buildAuditEvalHashes,
  buildAuditEvalModelMatrix,
  estimateAuditEvalCostUsd,
  readAuditEvalTransportEvidence,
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
        auditEval: { runId: "first-run", maxProviderAttempts: 3 },
        snapshot: "same snapshot",
        context: { beta: 2, alpha: 1 },
      },
    });
    const second = buildAuditEvalHashes({
      systemPrompt: "fixed audit doctrine",
      requestBody: {
        context: { alpha: 1, beta: 2 },
        snapshot: "same snapshot",
        auditEval: { runId: "second-run", maxProviderAttempts: 1 },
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

  it("attests exact model, reasoning effort, retry count, and aggregated usage", () => {
    const evidence = readAuditEvalTransportEvidence({
      expectedRunId: "gpt56-eval-001",
      model: { id: "gpt-5.6-luna", reasoningEffort: "none" },
      headers: new Headers({
        "X-Audit-Eval-Run-ID": "gpt56-eval-001",
        "X-Audit-Eval-Requested-Model": "gpt-5.6-luna",
        "X-Audit-Eval-Provider-Model": "gpt-5.6-luna-2026-08-01",
        "X-Audit-Eval-Requested-Reasoning-Effort": "none",
        "X-Audit-Eval-Applied-Reasoning-Effort": "none",
        "X-Audit-Eval-Provider-Attempts": "2",
        "X-Audit-Eval-Max-Provider-Attempts": "3",
        "X-Audit-Eval-Usage-Complete": "1",
        "X-Audit-Eval-Prompt-Tokens": "61",
        "X-Audit-Eval-Completion-Tokens": "13",
        "X-Audit-Eval-Cached-Prompt-Tokens": "9",
      }),
    });

    expect(evidence).toMatchObject({
      transportAttested: true,
      providerModelId: "gpt-5.6-luna-2026-08-01",
      appliedReasoningEffort: "none",
      providerAttempts: 2,
      promptTokens: 61,
      completionTokens: 13,
      cachedPromptTokens: 9,
    });
  });

  it("fails closed when provider evidence differs or usage is incomplete", () => {
    const evidence = readAuditEvalTransportEvidence({
      expectedRunId: "gpt56-eval-001",
      model: { id: "gpt-5.6-terra", reasoningEffort: "low" },
      headers: new Headers({
        "X-Audit-Eval-Run-ID": "wrong-run",
        "X-Audit-Eval-Requested-Model": "gpt-5.6-terra",
        "X-Audit-Eval-Provider-Model": "gpt-5.6-luna",
        "X-Audit-Eval-Requested-Reasoning-Effort": "low",
        "X-Audit-Eval-Applied-Reasoning-Effort": "none",
        "X-Audit-Eval-Provider-Attempts": "4",
        "X-Audit-Eval-Max-Provider-Attempts": "3",
        "X-Audit-Eval-Usage-Complete": "0",
      }),
    });

    expect(evidence.transportAttested).toBe(false);
    expect(evidence.transportAttestationFailures).toEqual(expect.arrayContaining([
      "run_id_mismatch",
      "provider_model_mismatch",
      "applied_reasoning_effort_mismatch",
      "provider_attempt_count_invalid",
      "provider_usage_incomplete",
      "provider_usage_missing",
    ]));
    expect(evidence.promptTokens).toBeNull();
  });

  it("locks the dated official comparison prices", () => {
    expect(AUDIT_EVAL_PRICING_AS_OF).toBe("2026-08-13");
    expect(AUDIT_EVAL_MAX_PROVIDER_ATTEMPTS_PER_REQUEST).toBe(3);
    expect(AUDIT_EVAL_MODEL_PRICING["gpt-5.6-luna"]).toEqual({
      inputPerMillion: 0.2,
      cachedInputPerMillion: 0.02,
      outputPerMillion: 1.2,
    });
    expect(AUDIT_EVAL_MODEL_PRICING["gpt-5.6-terra"]).toEqual({
      inputPerMillion: 2,
      cachedInputPerMillion: 0.2,
      outputPerMillion: 12,
    });
  });

  it("calculates token cost with cached-input pricing and reports unknown models honestly", () => {
    expect(estimateAuditEvalCostUsd({
      modelId: "gpt-5.6-luna",
      promptTokens: 1_000,
      cachedPromptTokens: 200,
      completionTokens: 500,
    })).toBe(0.000764);
    expect(estimateAuditEvalCostUsd({
      modelId: "claude-sonnet-5",
      promptTokens: 1_000,
      completionTokens: 500,
    })).toBeNull();

    expect(AUDIT_EVAL_MODEL_PRICING["gpt-5.6-luna"].inputPerMillion)
      .toBeLessThanOrEqual(AUDIT_EVAL_MODEL_PRICING["gpt-5.4-nano"].inputPerMillion);
    expect(AUDIT_EVAL_MODEL_PRICING["gpt-5.6-luna"].outputPerMillion)
      .toBeLessThan(AUDIT_EVAL_MODEL_PRICING["gpt-5.4-nano"].outputPerMillion);
    expect(AUDIT_EVAL_MODEL_PRICING["gpt-5.6-terra"].inputPerMillion)
      .toBeGreaterThan(AUDIT_EVAL_MODEL_PRICING["gpt-5.4-mini"].inputPerMillion);
  });

  it("requires an identified, explicitly capped candidate run", () => {
    const models = buildAuditEvalModelMatrix({ includeGpt56: true });
    const base = {
      models,
      scenarioCount: 2,
      chatScenarioCount: 1,
      promptsPerScenario: 4,
      skipChat: false,
      maxProviderAttempts: 108,
      maxProviderAttemptsPerRequest: 3,
    };

    expect(() => assertControlledCandidateRun(base)).toThrow(/AUDIT_EVAL_RUN_ID/);
    expect(() => assertControlledCandidateRun({
      ...base,
      runId: "gpt56-eval-001",
      maxProviderAttempts: 107,
    })).toThrow(/up to 108 provider attempts/);
    expect(() => assertControlledCandidateRun({
      ...base,
      runId: "gpt56-eval-001",
      maxProviderAttempts: Number.MAX_SAFE_INTEGER + 1,
    })).toThrow(/explicit ceiling/);

    expect(assertControlledCandidateRun({
      ...base,
      runId: "gpt56-eval-001",
    })).toEqual({
      candidateRun: true,
      plannedAuditRequests: 12,
      plannedChatRequests: 24,
      plannedRequests: 36,
      maxProviderAttemptsPerRequest: 3,
      plannedProviderAttemptCeiling: 108,
      maxProviderAttempts: 108,
    });
  });
});
