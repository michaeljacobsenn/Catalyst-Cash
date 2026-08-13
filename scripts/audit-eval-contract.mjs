import { createHash } from "node:crypto";

export const AUDIT_EVAL_PRICING_AS_OF = "2026-08-13";
export const AUDIT_EVAL_MAX_PROVIDER_ATTEMPTS_PER_REQUEST = 3;

export const AUDIT_EVAL_MODEL_PRICING = Object.freeze({
  "gpt-5.4-nano": Object.freeze({
    inputPerMillion: 0.2,
    cachedInputPerMillion: 0.02,
    outputPerMillion: 1.25,
  }),
  "gpt-5.6-luna": Object.freeze({
    inputPerMillion: 0.2,
    cachedInputPerMillion: 0.02,
    outputPerMillion: 1.2,
  }),
  "gpt-5.4-mini": Object.freeze({
    inputPerMillion: 0.75,
    cachedInputPerMillion: 0.075,
    outputPerMillion: 4.5,
  }),
  "gpt-5.6-terra": Object.freeze({
    inputPerMillion: 2,
    cachedInputPerMillion: 0.2,
    outputPerMillion: 12,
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
    auditEval: _auditEval,
    ...modelIndependentInput
  } = requestBody || {};
  return {
    promptHash: sha256Hex(systemPrompt),
    inputHash: sha256Hex(stableStringify(modelIndependentInput)),
  };
}

function parseNonnegativeInteger(value) {
  if (value == null || value === "") return null;
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : null;
}

export function readAuditEvalTransportEvidence({
  headers,
  expectedRunId,
  model,
  maxProviderAttemptsPerRequest = AUDIT_EVAL_MAX_PROVIDER_ATTEMPTS_PER_REQUEST,
}) {
  const readHeader = (name) => (
    typeof headers?.get === "function" ? headers.get(name) || null : null
  );
  const requestedModelId = readHeader("X-Audit-Eval-Requested-Model");
  const providerModelId = readHeader("X-Audit-Eval-Provider-Model");
  const requestedReasoningEffort = readHeader(
    "X-Audit-Eval-Requested-Reasoning-Effort"
  );
  const appliedReasoningEffort = readHeader(
    "X-Audit-Eval-Applied-Reasoning-Effort"
  );
  const providerAttempts = parseNonnegativeInteger(
    readHeader("X-Audit-Eval-Provider-Attempts")
  );
  const maxProviderAttempts = parseNonnegativeInteger(
    readHeader("X-Audit-Eval-Max-Provider-Attempts")
  );
  const usageComplete = readHeader("X-Audit-Eval-Usage-Complete") === "1";
  const promptTokens = parseNonnegativeInteger(readHeader("X-Audit-Eval-Prompt-Tokens"));
  const completionTokens = parseNonnegativeInteger(
    readHeader("X-Audit-Eval-Completion-Tokens")
  );
  const cachedPromptTokens = parseNonnegativeInteger(
    readHeader("X-Audit-Eval-Cached-Prompt-Tokens")
  );
  const providerModelMatches = providerModelId === model?.id
    || providerModelId?.startsWith(`${model?.id}-`);
  const failures = [];

  if (readHeader("X-Audit-Eval-Run-ID") !== expectedRunId) failures.push("run_id_mismatch");
  if (requestedModelId !== model?.id) failures.push("requested_model_mismatch");
  if (!providerModelMatches) failures.push("provider_model_mismatch");
  if (requestedReasoningEffort !== model?.reasoningEffort) {
    failures.push("requested_reasoning_effort_mismatch");
  }
  if (appliedReasoningEffort !== model?.reasoningEffort) {
    failures.push("applied_reasoning_effort_mismatch");
  }
  if (
    providerAttempts == null
    || providerAttempts < 1
    || providerAttempts > maxProviderAttemptsPerRequest
  ) {
    failures.push("provider_attempt_count_invalid");
  }
  if (maxProviderAttempts !== maxProviderAttemptsPerRequest) {
    failures.push("provider_attempt_limit_mismatch");
  }
  if (!usageComplete) failures.push("provider_usage_incomplete");
  if (promptTokens == null || completionTokens == null || cachedPromptTokens == null) {
    failures.push("provider_usage_missing");
  } else if (cachedPromptTokens > promptTokens) {
    failures.push("cached_prompt_tokens_exceed_prompt_tokens");
  }

  const transportAttested = failures.length === 0;
  return {
    requestedModelId,
    providerModelId,
    requestedReasoningEffort,
    appliedReasoningEffort,
    providerAttempts,
    maxProviderAttempts,
    transportAttested,
    transportAttestationFailures: failures,
    usageComplete,
    metricSource: transportAttested
      ? "audit_eval_response_headers"
      : "audit_eval_response_headers_unattested",
    promptTokens: transportAttested ? promptTokens : null,
    completionTokens: transportAttested ? completionTokens : null,
    cachedPromptTokens: transportAttested ? cachedPromptTokens : null,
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
  maxProviderAttempts,
  maxProviderAttemptsPerRequest,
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
  const attemptsPerRequest = Number(maxProviderAttemptsPerRequest);
  const plannedProviderAttemptCeiling = Number.isSafeInteger(attemptsPerRequest) && attemptsPerRequest > 0
    ? plannedRequests * attemptsPerRequest
    : null;

  if (candidateModels.length === 0) {
    return {
      candidateRun: false,
      plannedAuditRequests,
      plannedChatRequests,
      plannedRequests,
      plannedProviderAttemptCeiling,
    };
  }
  if (!/^[a-zA-Z0-9._-]{6,80}$/.test(String(runId || ""))) {
    throw new Error("GPT-5.6 evals require an explicit AUDIT_EVAL_RUN_ID (6-80 safe characters).");
  }
  if (
    !Number.isSafeInteger(attemptsPerRequest) ||
    attemptsPerRequest < 1 ||
    attemptsPerRequest > AUDIT_EVAL_MAX_PROVIDER_ATTEMPTS_PER_REQUEST
  ) {
    throw new Error(
      `GPT-5.6 evals require maxProviderAttemptsPerRequest from 1 to ${AUDIT_EVAL_MAX_PROVIDER_ATTEMPTS_PER_REQUEST}.`
    );
  }
  const attemptLimit = Number(maxProviderAttempts);
  if (
    !Number.isSafeInteger(attemptLimit) ||
    attemptLimit <= 0 ||
    plannedProviderAttemptCeiling == null ||
    plannedProviderAttemptCeiling > attemptLimit
  ) {
    throw new Error(
      `GPT-5.6 eval plan can make up to ${plannedProviderAttemptCeiling} provider attempts; set AUDIT_EVAL_MAX_PROVIDER_ATTEMPTS to an explicit ceiling at or above that count.`
    );
  }

  return {
    candidateRun: true,
    plannedAuditRequests,
    plannedChatRequests,
    plannedRequests,
    maxProviderAttemptsPerRequest: attemptsPerRequest,
    plannedProviderAttemptCeiling,
    maxProviderAttempts: attemptLimit,
  };
}
