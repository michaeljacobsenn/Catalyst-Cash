import { createHash } from "node:crypto";

export const AUDIT_EVAL_PRICING_AS_OF = "2026-08-12";

export const AUDIT_EVAL_MODEL_PRICING = Object.freeze({
  "gpt-5.4-nano": Object.freeze({
    inputPerMillion: 0.2,
    cachedInputPerMillion: 0.02,
    outputPerMillion: 1.25,
  }),
  "gpt-5.6-luna": Object.freeze({
    inputPerMillion: 1,
    cachedInputPerMillion: 0.1,
    outputPerMillion: 6,
  }),
  "gpt-5.4-mini": Object.freeze({
    inputPerMillion: 0.75,
    cachedInputPerMillion: 0.075,
    outputPerMillion: 4.5,
  }),
  "gpt-5.6-terra": Object.freeze({
    inputPerMillion: 2.5,
    cachedInputPerMillion: 0.25,
    outputPerMillion: 15,
  }),
});

const INCUMBENT_MODELS = Object.freeze([
  Object.freeze({
    configurationId: "free:gpt-5.4-nano:low",
    id: "gpt-5.4-nano",
    provider: "openai",
    label: "Catalyst AI incumbent",
    tier: "free",
    arm: "incumbent",
    reasoningEffort: "low",
  }),
  Object.freeze({
    configurationId: "pro:gpt-5.4-mini:low",
    id: "gpt-5.4-mini",
    provider: "openai",
    label: "Catalyst AI CFO incumbent",
    tier: "pro",
    arm: "incumbent",
    reasoningEffort: "low",
  }),
]);

const GPT56_TREATMENTS = Object.freeze([
  Object.freeze({
    configurationId: "free:gpt-5.6-luna:low",
    id: "gpt-5.6-luna",
    provider: "openai",
    label: "GPT-5.6 Luna treatment",
    tier: "free",
    arm: "candidate",
    reasoningEffort: "low",
  }),
  Object.freeze({
    configurationId: "free:gpt-5.6-luna:none",
    id: "gpt-5.6-luna",
    provider: "openai",
    label: "GPT-5.6 Luna lower-effort treatment",
    tier: "free",
    arm: "candidate",
    reasoningEffort: "none",
  }),
  Object.freeze({
    configurationId: "pro:gpt-5.6-terra:low",
    id: "gpt-5.6-terra",
    provider: "openai",
    label: "GPT-5.6 Terra treatment",
    tier: "pro",
    arm: "candidate",
    reasoningEffort: "low",
  }),
  Object.freeze({
    configurationId: "pro:gpt-5.6-terra:none",
    id: "gpt-5.6-terra",
    provider: "openai",
    label: "GPT-5.6 Terra lower-effort treatment",
    tier: "pro",
    arm: "candidate",
    reasoningEffort: "none",
  }),
]);

export function buildAuditEvalModelMatrix({
  includeGpt56 = false,
  includeSonnet = false,
  sonnetModel = "claude-sonnet-5",
} = {}) {
  return [
    ...INCUMBENT_MODELS.map((model) => ({ ...model })),
    ...(includeGpt56 ? GPT56_TREATMENTS.map((model) => ({ ...model })) : []),
    ...(includeSonnet
      ? [{
          configurationId: `pro:${sonnetModel}:gated`,
          id: sonnetModel,
          provider: "anthropic",
          label: "Claude Sonnet gated treatment",
          tier: "pro",
          arm: "gated-treatment",
          reasoningEffort: null,
          auditOnly: true,
        }]
      : []),
  ];
}

function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .filter((key) => value[key] !== undefined)
        .map((key) => [key, canonicalize(value[key])])
    );
  }
  return value;
}

export function stableStringify(value) {
  const jsonCompatible = JSON.parse(JSON.stringify(value));
  return JSON.stringify(canonicalize(jsonCompatible));
}

export function sha256Hex(value) {
  return createHash("sha256").update(String(value || ""), "utf8").digest("hex");
}

export function buildAuditEvalHashes({ systemPrompt, requestBody }) {
  const {
    model: _model,
    provider: _provider,
    reasoningEffort: _reasoningEffort,
    ...modelIndependentInput
  } = requestBody || {};
  return {
    promptHash: sha256Hex(systemPrompt),
    inputHash: sha256Hex(stableStringify(modelIndependentInput)),
  };
}

export function estimateAuditEvalCostUsd({
  modelId,
  promptTokens,
  completionTokens,
  cachedPromptTokens = 0,
}) {
  const pricing = AUDIT_EVAL_MODEL_PRICING[modelId];
  if (
    !pricing ||
    !Number.isFinite(promptTokens) ||
    !Number.isFinite(completionTokens) ||
    !Number.isFinite(cachedPromptTokens)
  ) {
    return null;
  }
  const safePromptTokens = Math.max(0, promptTokens);
  const safeCompletionTokens = Math.max(0, completionTokens);
  const safeCachedTokens = Math.min(safePromptTokens, Math.max(0, cachedPromptTokens));
  const uncachedPromptTokens = safePromptTokens - safeCachedTokens;
  const cost =
    (uncachedPromptTokens * pricing.inputPerMillion)
    + (safeCachedTokens * pricing.cachedInputPerMillion)
    + (safeCompletionTokens * pricing.outputPerMillion);
  return Number((cost / 1_000_000).toFixed(8));
}

export function assertControlledCandidateRun({
  models,
  scenarioCount,
  chatScenarioCount,
  promptsPerScenario,
  skipChat,
  runId,
  maxRequests,
  candidateRoutingReady,
  reasoningPassthroughReady,
}) {
  const selectedModels = Array.isArray(models) ? models : [];
  const candidateModels = selectedModels.filter((model) => model.arm === "candidate");
  const chatModels = selectedModels.filter((model) => !model.auditOnly);
  const plannedAuditRequests = Math.max(0, Number(scenarioCount) || 0) * selectedModels.length;
  const plannedChatRequests = skipChat
    ? 0
    : Math.max(0, Number(chatScenarioCount) || 0)
      * Math.max(0, Number(promptsPerScenario) || 0)
      * chatModels.length;
  const plannedRequests = plannedAuditRequests + plannedChatRequests;

  if (candidateModels.length === 0) {
    return { candidateRun: false, plannedAuditRequests, plannedChatRequests, plannedRequests };
  }
  if (!/^[a-zA-Z0-9._-]{6,80}$/.test(String(runId || ""))) {
    throw new Error("GPT-5.6 evals require an explicit AUDIT_EVAL_RUN_ID (6-80 safe characters).");
  }
  if (candidateRoutingReady !== true) {
    throw new Error("GPT-5.6 eval routing is not confirmed. Keep production allowlists unchanged and use an isolated eval transport.");
  }
  if (reasoningPassthroughReady !== true) {
    throw new Error("GPT-5.6 eval reasoning passthrough is not confirmed, so low-versus-none results would be invalid.");
  }
  const requestLimit = Number(maxRequests);
  if (!Number.isInteger(requestLimit) || requestLimit <= 0 || plannedRequests > requestLimit) {
    throw new Error(
      `GPT-5.6 eval plan requires ${plannedRequests} requests; set AUDIT_EVAL_MAX_REQUESTS to an explicit ceiling at or above that count.`
    );
  }

  return { candidateRun: true, plannedAuditRequests, plannedChatRequests, plannedRequests };
}
