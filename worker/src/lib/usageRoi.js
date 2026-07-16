const DEFAULT_AI_PRICING = Object.freeze({
  "gpt-5.4-nano": { inputPerMillion: 0.2, outputPerMillion: 1.25 },
  "gpt-5.4-mini": { inputPerMillion: 0.75, outputPerMillion: 4.5 },
  "claude-sonnet-5": { inputPerMillion: 2, outputPerMillion: 10 },
  "claude-haiku-4-5": { inputPerMillion: 1, outputPerMillion: 5 },
  "claude-haiku-4-5-20251001": { inputPerMillion: 1, outputPerMillion: 5 },
});

function toIsoDayKey(value = new Date()) {
  return value.toISOString().slice(0, 10);
}

function readRate(env, key, fallback) {
  const parsed = Number(env?.[key]);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

function roundCurrency(value) {
  return Math.round((Number(value) || 0) * 10000) / 10000;
}

function normalizeKey(value, fallback) {
  return String(value || fallback).trim().toLowerCase() || fallback;
}

function envKeyForModel(model, suffix) {
  return `AI_PRICE_${String(model || "")
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "_")}_${suffix}_PER_1M`;
}

function getModelPricing(env, model) {
  const normalized = normalizeKey(model, "unknown");
  const fallback = DEFAULT_AI_PRICING[normalized] || { inputPerMillion: 0, outputPerMillion: 0 };
  return {
    inputPerMillion: readRate(env, envKeyForModel(normalized, "INPUT"), fallback.inputPerMillion),
    outputPerMillion: readRate(env, envKeyForModel(normalized, "OUTPUT"), fallback.outputPerMillion),
  };
}

function isMissingCachedPromptTokensColumn(error) {
  const message = String(error?.message || "").toLowerCase();
  return message.includes("cached_prompt_tokens") && (
    message.includes("no such column") ||
    message.includes("has no column named") ||
    message.includes("column not found")
  );
}

function privateUserKey(userId) {
  const value = String(userId || "");
  let hash = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `u_${(hash >>> 0).toString(16).padStart(8, "0")}`;
}

export function getAiUsagePricing(env = {}) {
  return Object.fromEntries(
    Object.keys(DEFAULT_AI_PRICING).map((model) => [model, getModelPricing(env, model)])
  );
}

export async function recordAiUsageDaily(
  db,
  {
    userId,
    feature,
    provider = "openai",
    model,
    promptTokens = 0,
    completionTokens = 0,
    cachedPromptTokens = 0,
    success = true,
    at = new Date(),
  } = {}
) {
  if (!db || !userId || !feature || !model) return;
  const numericPromptTokens = Number(promptTokens);
  const numericCompletionTokens = Number(completionTokens);
  const numericCachedPromptTokens = Number(cachedPromptTokens);
  const safePromptTokens = Number.isFinite(numericPromptTokens) ? Math.max(0, Math.round(numericPromptTokens)) : 0;
  const safeCompletionTokens = Number.isFinite(numericCompletionTokens) ? Math.max(0, Math.round(numericCompletionTokens)) : 0;
  const safeCachedPromptTokens = Number.isFinite(numericCachedPromptTokens)
    ? Math.min(safePromptTokens, Math.max(0, Math.round(numericCachedPromptTokens)))
    : 0;
  const successCount = success ? 1 : 0;
  const errorCount = success ? 0 : 1;

  const dimensions = [
    toIsoDayKey(at),
    userId,
    normalizeKey(feature, "unknown"),
    normalizeKey(provider, "openai"),
    normalizeKey(model, "unknown"),
  ];

  try {
    await db.prepare(
      `INSERT INTO ai_usage_daily (
         day_key,
         user_id,
         feature,
         provider,
         model,
         request_count,
         prompt_tokens,
         completion_tokens,
         cached_prompt_tokens,
         success_count,
         error_count
       ) VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?)
       ON CONFLICT(day_key, user_id, feature, provider, model) DO UPDATE SET
         request_count = ai_usage_daily.request_count + 1,
         prompt_tokens = ai_usage_daily.prompt_tokens + excluded.prompt_tokens,
         completion_tokens = ai_usage_daily.completion_tokens + excluded.completion_tokens,
         cached_prompt_tokens = ai_usage_daily.cached_prompt_tokens + excluded.cached_prompt_tokens,
         success_count = ai_usage_daily.success_count + excluded.success_count,
         error_count = ai_usage_daily.error_count + excluded.error_count,
         updated_at = CURRENT_TIMESTAMP`
    ).bind(
      ...dimensions,
      safePromptTokens,
      safeCompletionTokens,
      safeCachedPromptTokens,
      successCount,
      errorCount
    ).run();
  } catch (error) {
    if (!isMissingCachedPromptTokensColumn(error)) throw error;
    await db.prepare(
      `INSERT INTO ai_usage_daily (
         day_key,
         user_id,
         feature,
         provider,
         model,
         request_count,
         prompt_tokens,
         completion_tokens,
         success_count,
         error_count
       ) VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, ?)
       ON CONFLICT(day_key, user_id, feature, provider, model) DO UPDATE SET
         request_count = ai_usage_daily.request_count + 1,
         prompt_tokens = ai_usage_daily.prompt_tokens + excluded.prompt_tokens,
         completion_tokens = ai_usage_daily.completion_tokens + excluded.completion_tokens,
         success_count = ai_usage_daily.success_count + excluded.success_count,
         error_count = ai_usage_daily.error_count + excluded.error_count,
         updated_at = CURRENT_TIMESTAMP`
    ).bind(...dimensions, safePromptTokens, safeCompletionTokens, successCount, errorCount).run();
  }
}

export async function loadAiUsageDailyTotalsForUser(db, userId, { at = new Date() } = {}) {
  if (!db || !userId) return { requestCount: 0, totalTokens: 0 };
  const row = await db.prepare(
    `SELECT COALESCE(SUM(request_count), 0) AS request_count,
            COALESCE(SUM(prompt_tokens + completion_tokens), 0) AS total_tokens
       FROM ai_usage_daily
      WHERE day_key = ? AND user_id = ?`
  ).bind(toIsoDayKey(at), userId).first();

  return {
    requestCount: Math.max(0, Number(row?.request_count || 0)),
    totalTokens: Math.max(0, Number(row?.total_tokens || 0)),
  };
}

export function summarizeAiUsageRoi({ env = {}, usageRows = [], days = 30 } = {}) {
  const totals = {
    requests: 0,
    promptTokens: 0,
    completionTokens: 0,
    successCount: 0,
    errorCount: 0,
    estimatedCost: 0,
  };
  const featureTotals = new Map();
  const modelTotals = new Map();
  const userTotals = new Map();

  for (const row of usageRows || []) {
    const feature = normalizeKey(row?.feature, "unknown");
    const model = normalizeKey(row?.model, "unknown");
    const provider = normalizeKey(row?.provider, "openai");
    const requestCount = Number(row?.request_count || 0);
    const promptTokens = Number(row?.prompt_tokens || 0);
    const completionTokens = Number(row?.completion_tokens || 0);
    const cachedPromptTokens = Math.min(promptTokens, Math.max(0, Number(row?.cached_prompt_tokens || 0)));
    const successCount = Number(row?.success_count || 0);
    const errorCount = Number(row?.error_count || 0);
    const pricing = getModelPricing(env, model);
    const estimatedCost = roundCurrency(
      (promptTokens / 1_000_000) * pricing.inputPerMillion +
        (completionTokens / 1_000_000) * pricing.outputPerMillion
    );
    const estimatedCacheSavings = roundCurrency(
      (cachedPromptTokens / 1_000_000) * pricing.inputPerMillion * 0.9
    );

    totals.requests += requestCount;
    totals.promptTokens += promptTokens;
    totals.completionTokens += completionTokens;
    totals.successCount += successCount;
    totals.errorCount += errorCount;
    totals.estimatedCost = roundCurrency(totals.estimatedCost + estimatedCost);

    const featureEntry = featureTotals.get(feature) || { feature, requests: 0, promptTokens: 0, completionTokens: 0, estimatedCost: 0 };
    featureEntry.requests += requestCount;
    featureEntry.promptTokens += promptTokens;
    featureEntry.completionTokens += completionTokens;
    featureEntry.estimatedCost = roundCurrency(featureEntry.estimatedCost + estimatedCost);
    featureTotals.set(feature, featureEntry);

    const modelKey = `${provider}:${model}`;
    const modelEntry = modelTotals.get(modelKey) || {
      provider,
      model,
      requests: 0,
      promptTokens: 0,
      completionTokens: 0,
      cachedPromptTokens: 0,
      successCount: 0,
      errorCount: 0,
      estimatedCost: 0,
      estimatedCacheSavings: 0,
    };
    modelEntry.requests += requestCount;
    modelEntry.promptTokens += promptTokens;
    modelEntry.completionTokens += completionTokens;
    modelEntry.cachedPromptTokens += cachedPromptTokens;
    modelEntry.successCount += successCount;
    modelEntry.errorCount += errorCount;
    modelEntry.estimatedCost = roundCurrency(modelEntry.estimatedCost + estimatedCost);
    modelEntry.estimatedCacheSavings = roundCurrency(
      modelEntry.estimatedCacheSavings + estimatedCacheSavings
    );
    modelTotals.set(modelKey, modelEntry);

    const userKey = privateUserKey(row?.user_id);
    const userEntry = userTotals.get(userKey) || { userKey, requests: 0, promptTokens: 0, completionTokens: 0, estimatedCost: 0 };
    userEntry.requests += requestCount;
    userEntry.promptTokens += promptTokens;
    userEntry.completionTokens += completionTokens;
    userEntry.estimatedCost = roundCurrency(userEntry.estimatedCost + estimatedCost);
    userTotals.set(userKey, userEntry);
  }

  return {
    days,
    activeUsers: userTotals.size,
    privacy: {
      storesPrompts: false,
      storesResponses: false,
      userKeys: "admin summaries use pseudonymous aliases; raw user IDs remain internal to the database",
    },
    usageWindow: totals,
    byFeature: [...featureTotals.values()].sort((a, b) => a.feature.localeCompare(b.feature)),
    byModel: [...modelTotals.values()]
      .map((entry) => ({
        ...entry,
        successRate: entry.successCount + entry.errorCount > 0
          ? Math.round((entry.successCount / (entry.successCount + entry.errorCount)) * 10000) / 10000
          : null,
      }))
      .sort((a, b) => `${a.provider}:${a.model}`.localeCompare(`${b.provider}:${b.model}`)),
    topUsers: [...userTotals.values()]
      .sort((a, b) => b.estimatedCost - a.estimatedCost || b.requests - a.requests)
      .slice(0, 25),
    pricing: getAiUsagePricing(env),
  };
}

export async function loadAiUsageRoiSummary(db, env, { days = 30 } = {}) {
  if (!db) {
    return summarizeAiUsageRoi({ env, usageRows: [], days });
  }

  const safeDays = Math.max(1, Math.min(90, Number(days) || 30));
  const since = new Date();
  since.setUTCDate(since.getUTCDate() - (safeDays - 1));
  const sinceDayKey = toIsoDayKey(since);

  let usageResult;
  try {
    usageResult = await db.prepare(
      `SELECT day_key, user_id, feature, provider, model, request_count, prompt_tokens,
              completion_tokens, cached_prompt_tokens, success_count, error_count
         FROM ai_usage_daily
        WHERE day_key >= ?
        ORDER BY day_key DESC, user_id ASC, feature ASC, provider ASC, model ASC`
    ).bind(sinceDayKey).all();
  } catch (error) {
    if (!isMissingCachedPromptTokensColumn(error)) throw error;
    usageResult = await db.prepare(
      `SELECT day_key, user_id, feature, provider, model, request_count, prompt_tokens,
              completion_tokens, 0 AS cached_prompt_tokens, success_count, error_count
         FROM ai_usage_daily
        WHERE day_key >= ?
        ORDER BY day_key DESC, user_id ASC, feature ASC, provider ASC, model ASC`
    ).bind(sinceDayKey).all();
  }

  return summarizeAiUsageRoi({ env, usageRows: usageResult?.results || [], days: safeDays });
}
