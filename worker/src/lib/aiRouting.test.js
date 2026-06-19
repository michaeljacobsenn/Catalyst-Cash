import { describe, expect, it } from "vitest";

import {
  enforcePromptBudget,
  getAuditStructuredModel,
  getDefaultModelForTier,
  getProviderTimeoutMs,
  isModelAllowedForTier,
} from "./aiRouting.js";
import {
  FREE_MODEL_ID,
  PRO_BOARDROOM_MODEL_ID,
  PRO_PRIMARY_MODEL_ID,
  PRO_VOLUME_MODEL_ID,
} from "./quota.js";

describe("AI routing helpers", () => {
  it("uses allowlisted configured pro defaults and rejects retired models", () => {
    const env = {
      AI_ROUTING_JSON: JSON.stringify({
        aiRouting: {
          proDefaultModel: PRO_VOLUME_MODEL_ID,
          structuredAuditModel: PRO_BOARDROOM_MODEL_ID,
        },
      }),
      PRO_MODEL_ID: "retired-model",
      AUDIT_MODEL: "retired-audit-model",
    };

    expect(getDefaultModelForTier("openai", "pro", env)).toBe(PRO_VOLUME_MODEL_ID);
    expect(getAuditStructuredModel(env, "pro")).toBe(PRO_BOARDROOM_MODEL_ID);
    expect(getDefaultModelForTier("openai", "free", env)).toBe(FREE_MODEL_ID);
    expect(isModelAllowedForTier(PRO_PRIMARY_MODEL_ID, "pro")).toBe(true);
    expect(isModelAllowedForTier("retired-model", "pro")).toBe(false);
  });

  it("falls back to safe models when routing config is malformed or disallowed", () => {
    expect(getDefaultModelForTier("openai", "pro", { AI_ROUTING_JSON: "{" })).toBe(PRO_PRIMARY_MODEL_ID);
    expect(getAuditStructuredModel({ AI_ROUTING_JSON: "{" }, "pro")).toBe(PRO_PRIMARY_MODEL_ID);
    expect(getAuditStructuredModel({ AUDIT_MODEL: "not-allowed" }, "pro")).toBe(PRO_PRIMARY_MODEL_ID);
    expect(getDefaultModelForTier("anthropic", "free", {})).toBe(FREE_MODEL_ID);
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
