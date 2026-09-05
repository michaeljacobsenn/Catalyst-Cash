import { estimatePromptTokens } from "../promptBuilders.js";
import { parseStoredJson } from "./json.js";
import { workerLog } from "./observability.js";
import { DEFAULTS } from "./providerClients.js";
import {
  FREE_MODEL_ID,
  PRO_PRIMARY_MODEL_ID,
  canonicalizeModelId,
} from "./quota.js";

export const DEFAULT_SONNET_TREATMENT_MODEL_ID = "claude-sonnet-5";

const MODEL_ALLOWLIST = {
  free: new Set([FREE_MODEL_ID]),
  pro: new Set([PRO_PRIMARY_MODEL_ID]),
};

export function logPromptProfile(env, type, provider, prompt) {
  const chars = String(prompt || "").length;
  const estimatedTokens = estimatePromptTokens(prompt);
  workerLog(
    env,
    "debug",
    "prompt-profile",
    `type=${type || "audit"} provider=${provider || "gemini"} chars=${chars} est_tokens=${estimatedTokens}`
  );
}

function extractHistoryText(entry) {
  if (!entry) return "";
  if (typeof entry.content === "string") return entry.content;
  if (Array.isArray(entry.parts)) {
    return entry.parts
      .map((part) => (typeof part?.text === "string" ? part.text : ""))
      .filter(Boolean)
      .join("\n");
  }
  return "";
}

function estimateHistoryTokens(history = []) {
  if (!Array.isArray(history) || history.length === 0) return 0;
  return history.reduce((sum, entry) => sum + estimatePromptTokens(extractHistoryText(entry)), 0);
}

function getPromptBudget(type) {
  if (type === "chat") {
    return {
      maxPromptTokens: 6200,
      maxSnapshotChars: 2400,
    };
  }

  return {
    maxPromptTokens: 7800,
    maxSnapshotChars: 7000,
  };
}

function getPositiveIntegerEnv(env, key) {
  const value = Number(String(env?.[key] || "").trim());
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : null;
}

export function getProviderTimeoutMs(env, resolvedType, responseFormat) {
  if (resolvedType === "chat") return 30_000;
  if ((responseFormat || "json") === "text") return 45_000;
  return getPositiveIntegerEnv(env, "AUDIT_STRUCTURED_PROVIDER_TIMEOUT_MS") || 90_000;
}

function clampSnapshot(snapshot, maxChars) {
  const raw = String(snapshot || "");
  if (raw.length <= maxChars) return raw;
  return `${raw.slice(0, Math.max(0, maxChars - 24)).trim()}\n[TRUNCATED FOR BUDGET]`;
}

export function enforcePromptBudget(type, systemPrompt, snapshot, history = []) {
  const budget = getPromptBudget(type);
  const trimmedHistory = Array.isArray(history) ? [...history] : [];
  let effectiveSnapshot = clampSnapshot(snapshot, budget.maxSnapshotChars);
  let estimatedTokens =
    estimatePromptTokens(systemPrompt) +
    estimatePromptTokens(effectiveSnapshot) +
    estimateHistoryTokens(trimmedHistory);

  while (trimmedHistory.length > 0 && estimatedTokens > budget.maxPromptTokens) {
    trimmedHistory.shift();
    estimatedTokens =
      estimatePromptTokens(systemPrompt) +
      estimatePromptTokens(effectiveSnapshot) +
      estimateHistoryTokens(trimmedHistory);
  }

  return {
    snapshot: effectiveSnapshot,
    history: trimmedHistory,
    estimatedTokens,
    historyTrimmed: Array.isArray(history) ? history.length - trimmedHistory.length : 0,
    snapshotTrimmed: String(snapshot || "").length > effectiveSnapshot.length,
    overBudget: estimatedTokens > budget.maxPromptTokens,
    budget,
  };
}

function getAiRoutingConfig(env) {
  const parsed = parseStoredJson(env?.AI_ROUTING_JSON, {});
  return parsed?.aiRouting && typeof parsed.aiRouting === "object" ? parsed.aiRouting : parsed;
}

function normalizeTreatmentRatio(value) {
  const ratio = Number(value);
  if (!Number.isFinite(ratio)) return 0.5;
  return Math.max(0, Math.min(1, ratio));
}

export function getSonnetExperimentConfig(env = {}) {
  const routing = getAiRoutingConfig(env);
  const experiment = routing?.sonnetExperiment && typeof routing.sonnetExperiment === "object"
    ? routing.sonnetExperiment
    : {};
  const treatmentModel = canonicalizeModelId(
    experiment.treatmentModel || experiment.model || env.SONNET_AB_MODEL || DEFAULT_SONNET_TREATMENT_MODEL_ID
  );
  return {
    treatmentModel,
    treatmentRatio: normalizeTreatmentRatio(
      experiment.treatmentRatio ?? env.SONNET_AB_TREATMENT_RATIO ?? 0.5
    ),
  };
}

// The experiment may route the pro audit to an approved Anthropic model — Sonnet
// (the default) or the lower-COGS Haiku alternative. Restrict to these known
// families so an unrecognized or misconfigured treatment model id keeps the gate
// closed (fail-closed).
function isResolvedExperimentModel(model) {
  return /^claude-(?:sonnet|haiku)-[a-z0-9.-]+$/i.test(String(model || "").trim());
}

export function isSonnetExperimentEnabled(env = {}) {
  const config = getSonnetExperimentConfig(env);
  return String(env?.SONNET_AB_ENABLED || "").trim().toLowerCase() === "true" &&
    Boolean(String(env?.ANTHROPIC_API_KEY || "").trim()) &&
    isResolvedExperimentModel(config.treatmentModel);
}

export function isSonnetTreatmentModel(model, env = {}) {
  const canonicalModel = canonicalizeModelId(model);
  return Boolean(canonicalModel) && canonicalModel === getSonnetExperimentConfig(env).treatmentModel;
}

export function getStableExperimentBucket(value) {
  const input = String(value || "");
  let hash = 2166136261;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) / 0x100000000;
}

export function resolveSonnetExperimentAssignment({
  env = {},
  actorId = "",
  revenueCatAppUserId = "",
  tier = "free",
  isStructuredAuditRequest = false,
  isUtilityCategorization = false,
} = {}) {
  const config = getSonnetExperimentConfig(env);
  const gateEnabled = isSonnetExperimentEnabled(env);
  const eligible = gateEnabled && tier === "pro" && isStructuredAuditRequest && !isUtilityCategorization;
  const stableId = String(actorId || revenueCatAppUserId || "").trim();
  if (!eligible || !stableId) {
    return {
      ...config,
      gateEnabled,
      eligible,
      arm: "control",
      bucket: null,
    };
  }

  const bucket = getStableExperimentBucket(stableId);
  return {
    ...config,
    gateEnabled,
    eligible,
    arm: bucket < config.treatmentRatio ? "treatment" : "control",
    bucket,
  };
}

function isBaselineModelAllowedForTier(model, tier) {
  return MODEL_ALLOWLIST[tier]?.has(canonicalizeModelId(model));
}

function getAllowedConfiguredModel({ env, keys = [], fallback, tier = "pro" }) {
  const routing = getAiRoutingConfig(env);
  for (const key of keys) {
    const model = canonicalizeModelId(routing?.[key] || env?.[key]);
    if (isBaselineModelAllowedForTier(model, tier)) return model;
  }
  const fallbackModel = canonicalizeModelId(fallback);
  return isBaselineModelAllowedForTier(fallbackModel, tier) ? fallbackModel : FREE_MODEL_ID;
}

export function getDefaultModelForTier(provider, tier, env = {}) {
  if (provider === "openai") {
    return tier === "pro"
      ? getAllowedConfiguredModel({
          env,
          keys: ["proDefaultModel", "proModel", "PRO_DEFAULT_MODEL_ID", "PRO_MODEL_ID"],
          fallback: PRO_PRIMARY_MODEL_ID,
          tier,
        })
      : FREE_MODEL_ID;
  }
  if (provider === "gemini") return FREE_MODEL_ID;
  if (provider === "anthropic" || provider === "claude") return tier === "pro" ? "claude-haiku-4-5" : FREE_MODEL_ID;
  return DEFAULTS[provider] || FREE_MODEL_ID;
}

export function getAuditStructuredModel(env, tier) {
  if (tier !== "pro") return FREE_MODEL_ID;
  return getAllowedConfiguredModel({
    env,
    keys: ["structuredAuditModel", "auditModel", "AUDIT_MODEL"],
    fallback: PRO_PRIMARY_MODEL_ID,
    tier,
  });
}

export function isModelAllowedForTier(model, tier, env = {}) {
  const canonicalModel = canonicalizeModelId(model);
  if (isBaselineModelAllowedForTier(canonicalModel, tier)) return true;
  return tier === "pro" && isSonnetExperimentEnabled(env) && isSonnetTreatmentModel(canonicalModel, env);
}

// A caller may name the structured-audit model explicitly. Routing decides
// whether that name is usable: it lives here beside the tier allowlist it
// consults, so only models approved for billing and quality reach a provider.
export function getRequestedStructuredAuditModel(model, tier, env) {
  const requestedModel = canonicalizeModelId(model || "");
  if (!requestedModel) return null;
  return isModelAllowedForTier(requestedModel, tier, env) ? requestedModel : null;
}
