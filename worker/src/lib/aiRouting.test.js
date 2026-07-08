import { describe, expect, it } from "vitest";

import {
  DEFAULT_SONNET_TREATMENT_MODEL_ID,
  enforcePromptBudget,
  getAuditStructuredModel,
  getDefaultModelForTier,
  getProviderTimeoutMs,
  getSonnetExperimentConfig,
  isModelAllowedForTier,
  isSonnetExperimentEnabled,
  resolveSonnetExperimentAssignment,
} from "./aiRouting.js";
import {
  FREE_MODEL_ID,
  PRO_PRIMARY_MODEL_ID,
} from "./quota.js";

describe("AI routing helpers", () => {
  it("uses allowlisted configured pro defaults and rejects retired models", () => {
    const env = {
      AI_ROUTING_JSON: JSON.stringify({
        aiRouting: {
          proDefaultModel: "gpt-4.1",
          structuredAuditModel: "o3",
        },
      }),
      PRO_MODEL_ID: "retired-model",
      AUDIT_MODEL: "retired-audit-model",
    };

    expect(getDefaultModelForTier("openai", "pro", env)).toBe(PRO_PRIMARY_MODEL_ID);
    expect(getAuditStructuredModel(env, "pro")).toBe(PRO_PRIMARY_MODEL_ID);
    expect(getDefaultModelForTier("openai", "free", env)).toBe(FREE_MODEL_ID);
    expect(isModelAllowedForTier(PRO_PRIMARY_MODEL_ID, "pro", env)).toBe(true);
    expect(isModelAllowedForTier("retired-model", "pro", env)).toBe(false);
  });

  it("falls back to safe models when routing config is malformed or disallowed", () => {
    expect(getDefaultModelForTier("openai", "pro", { AI_ROUTING_JSON: "{" })).toBe(PRO_PRIMARY_MODEL_ID);
    expect(getAuditStructuredModel({ AI_ROUTING_JSON: "{" }, "pro")).toBe(PRO_PRIMARY_MODEL_ID);
    expect(getAuditStructuredModel({ AUDIT_MODEL: "not-allowed" }, "pro")).toBe(PRO_PRIMARY_MODEL_ID);
    expect(getDefaultModelForTier("anthropic", "free", {})).toBe(FREE_MODEL_ID);
  });

  it("keeps the Sonnet model outside the allowlist until every gate input is present", () => {
    expect(isModelAllowedForTier(DEFAULT_SONNET_TREATMENT_MODEL_ID, "pro", {})).toBe(false);
    expect(isModelAllowedForTier(DEFAULT_SONNET_TREATMENT_MODEL_ID, "pro", {
      SONNET_AB_ENABLED: "true",
    })).toBe(false);
    expect(isModelAllowedForTier(DEFAULT_SONNET_TREATMENT_MODEL_ID, "pro", {
      ANTHROPIC_API_KEY: "test-anthropic-key",
    })).toBe(false);
    expect(isSonnetExperimentEnabled({
      SONNET_AB_ENABLED: "true",
      ANTHROPIC_API_KEY: "test-anthropic-key",
      SONNET_AB_MODEL: "gpt-5.4-mini",
    })).toBe(false);

    const enabledEnv = {
      SONNET_AB_ENABLED: "true",
      ANTHROPIC_API_KEY: "test-anthropic-key",
    };
    expect(isSonnetExperimentEnabled(enabledEnv)).toBe(true);
    expect(isModelAllowedForTier(DEFAULT_SONNET_TREATMENT_MODEL_ID, "pro", enabledEnv)).toBe(true);
    expect(isModelAllowedForTier(DEFAULT_SONNET_TREATMENT_MODEL_ID, "free", enabledEnv)).toBe(false);
  });

  it("accepts the Haiku treatment model but keeps other Anthropic families fail-closed", () => {
    const base = { SONNET_AB_ENABLED: "true", ANTHROPIC_API_KEY: "test-anthropic-key" };

    // Haiku is the documented lower-COGS alternative — it must actually enable.
    const haikuEnv = { ...base, SONNET_AB_MODEL: "claude-haiku-4-5" };
    expect(isSonnetExperimentEnabled(haikuEnv)).toBe(true);
    expect(isModelAllowedForTier("claude-haiku-4-5", "pro", haikuEnv)).toBe(true);

    // An unrecognized/out-of-scope model keeps the gate closed.
    expect(isSonnetExperimentEnabled({ ...base, SONNET_AB_MODEL: "claude-opus-4-8" })).toBe(false);
    expect(isModelAllowedForTier("claude-opus-4-8", "pro", { ...base, SONNET_AB_MODEL: "claude-opus-4-8" })).toBe(false);
  });

  it("reads the treatment model and clamped ratio from the nested routing block", () => {
    const env = {
      AI_ROUTING_JSON: JSON.stringify({
        aiRouting: {
          sonnetExperiment: {
            treatmentModel: "claude-sonnet-5",
            treatmentRatio: 1.5,
          },
        },
      }),
    };

    expect(getSonnetExperimentConfig(env)).toEqual({
      treatmentModel: DEFAULT_SONNET_TREATMENT_MODEL_ID,
      treatmentRatio: 1,
    });
  });

  it("assigns a stable treatment arm only for gated pro structured audits", () => {
    const env = {
      SONNET_AB_ENABLED: "true",
      ANTHROPIC_API_KEY: "test-anthropic-key",
      AI_ROUTING_JSON: JSON.stringify({ sonnetExperiment: { treatmentRatio: 1 } }),
    };
    const eligible = resolveSonnetExperimentAssignment({
      env,
      actorId: "actor-stable",
      tier: "pro",
      isStructuredAuditRequest: true,
    });
    const repeated = resolveSonnetExperimentAssignment({
      env,
      actorId: "actor-stable",
      tier: "pro",
      isStructuredAuditRequest: true,
    });

    expect(eligible.arm).toBe("treatment");
    expect(repeated.bucket).toBe(eligible.bucket);
    expect(resolveSonnetExperimentAssignment({
      env,
      actorId: "actor-stable",
      tier: "pro",
      isStructuredAuditRequest: false,
    })).toMatchObject({ eligible: false, arm: "control", bucket: null });
    expect(resolveSonnetExperimentAssignment({
      env,
      actorId: "actor-stable",
      tier: "free",
      isStructuredAuditRequest: true,
    })).toMatchObject({ eligible: false, arm: "control", bucket: null });
  });

  it("falls back to the RevenueCat app-user id without assigning when the gate is off", () => {
    const enabledEnv = {
      SONNET_AB_ENABLED: "true",
      ANTHROPIC_API_KEY: "test-anthropic-key",
      AI_ROUTING_JSON: JSON.stringify({ sonnetExperiment: { treatmentRatio: 1 } }),
    };
    expect(resolveSonnetExperimentAssignment({
      env: enabledEnv,
      revenueCatAppUserId: "rc-stable",
      tier: "pro",
      isStructuredAuditRequest: true,
    })).toMatchObject({ eligible: true, arm: "treatment" });
    expect(resolveSonnetExperimentAssignment({
      env: { ANTHROPIC_API_KEY: "test-anthropic-key" },
      revenueCatAppUserId: "rc-stable",
      tier: "pro",
      isStructuredAuditRequest: true,
    })).toMatchObject({ gateEnabled: false, eligible: false, arm: "control", bucket: null });
  });

  it("trims chat history and snapshot without changing prompt budget constants", () => {
    const history = Array.from({ length: 20 }, (_, index) => ({ content: `message ${index} ${"x".repeat(1400)}` }));
    const result = enforcePromptBudget("chat", "system", "snapshot".repeat(700), history);

    expect(result.budget).toEqual({ maxPromptTokens: 6200, maxSnapshotChars: 2400 });
    expect(result.snapshot.length).toBeLessThanOrEqual(2400);
    expect(result.history.length).toBeLessThan(history.length);
    expect(result.historyTrimmed).toBe(history.length - result.history.length);
  });

  it("keeps provider timeout defaults stable", () => {
    expect(getProviderTimeoutMs({}, "chat", "text")).toBe(30_000);
    expect(getProviderTimeoutMs({}, "audit", "text")).toBe(45_000);
    expect(getProviderTimeoutMs({ AUDIT_STRUCTURED_PROVIDER_TIMEOUT_MS: "61000" }, "audit", "json")).toBe(61_000);
    expect(getProviderTimeoutMs({ AUDIT_STRUCTURED_PROVIDER_TIMEOUT_MS: "bad" }, "audit", "json")).toBe(90_000);
  });
});
