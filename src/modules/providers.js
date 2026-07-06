// AI PROVIDER REGISTRY — Catalyst Cash
// OpenAI-only lineup, curated for launch reliability and margin discipline.

import {
  FREE_MODEL_ID,
  PRO_PRIMARY_MODEL_ID,
} from "./planCatalog.js";

export const DEFAULT_FREE_MODEL_ID = FREE_MODEL_ID;
export const DEFAULT_PRO_MODEL_ID = PRO_PRIMARY_MODEL_ID;

const MODEL_ALIASES = {
  "gpt-5-nano": FREE_MODEL_ID,
  "gpt-5-mini": PRO_PRIMARY_MODEL_ID,
  "gpt-5.1": PRO_PRIMARY_MODEL_ID,
  "gemini-2.5-flash": FREE_MODEL_ID,
  "gpt-4.1": PRO_PRIMARY_MODEL_ID,
  "o3": PRO_PRIMARY_MODEL_ID,
};

export const AI_PROVIDERS = [
  {
    id: "backend",
    name: "Catalyst AI",
    company: "Catalyst Cash",
    badge: "DEFAULT",
    models: [
      {
        id: FREE_MODEL_ID,
        name: "Catalyst AI",
        note: "Fast daily engine for free-tier guidance, categorization, and lightweight follow-up questions",
        tier: "free",
        badge: "FREE",
        provider: "openai",
      },
      {
        id: PRO_PRIMARY_MODEL_ID,
        name: "Catalyst AI CFO",
        note: "Default Pro engine for CFO-grade audits, high-context planning, and premium day-to-day guidance",
        tier: "pro",
        badge: "PRO",
        provider: "openai",
      },
    ],
    defaultModel: DEFAULT_PRO_MODEL_ID,
    supportsStreaming: true,
    note: "No API key required. Powered by our secure backend.",
    isBackend: true,
  },
];

export const DEFAULT_PROVIDER_ID = "backend";
export const DEFAULT_MODEL_ID = DEFAULT_FREE_MODEL_ID;

export function getProvider(id) {
  return AI_PROVIDERS.find(p => p.id === id) || AI_PROVIDERS[0];
}

export function isModelSelectable(model) {
  return Boolean(model) && !model.disabled && !model.comingSoon;
}

export function getModel(providerId, modelId) {
  const provider = getProvider(providerId);
  const canonicalModelId = normalizeModelId(modelId);
  return (
    provider.models.find(m => m.id === canonicalModelId && isModelSelectable(m)) ||
    provider.models.find(isModelSelectable) ||
    provider.models[0]
  );
}

export function getDefaultModelIdForTier(tierId) {
  return tierId === "pro" ? DEFAULT_PRO_MODEL_ID : DEFAULT_FREE_MODEL_ID;
}

/**
 * For backend provider, resolve which Worker provider to route to.
 * Legacy model IDs are aliased to the current OpenAI-backed Catalyst models.
 */
export function getBackendProvider(modelId) {
  const backend = getProvider("backend");
  const model = backend.models.find(m => m.id === normalizeModelId(modelId));
  return model?.provider || "openai";
}

export function getModelDisplayName(modelId) {
  const backend = getProvider("backend");
  const model = backend.models.find(m => m.id === normalizeModelId(modelId));
  return model?.name || String(modelId || "Catalyst AI");
}

export function normalizeModelId(modelId) {
  const normalized = String(modelId || "").trim();
  return MODEL_ALIASES[normalized] || normalized;
}

export function getOperationalFallbackModels(modelId) {
  const normalized = normalizeModelId(modelId);
  if (normalized === FREE_MODEL_ID) return [PRO_PRIMARY_MODEL_ID];
  if (normalized === PRO_PRIMARY_MODEL_ID) return [FREE_MODEL_ID];
  return [];
}

/**
 * Check if a model requires Pro subscription
 */
export function isProModel(modelId) {
  const backend = getProvider("backend");
  const model = backend.models.find(m => m.id === normalizeModelId(modelId));
  return model?.tier === "pro";
}
