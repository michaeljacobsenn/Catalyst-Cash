  import { APP_VERSION } from "./constants.js";
  import { getBackendUrl } from "./backendUrl.js";
  import { fetchWithRetry } from "./fetchWithRetry.js";
  import { log } from "./logger.js";
  import { getBackendProvider } from "./providers.js";
  import { getRevenueCatAppUserId } from "./revenuecat.js";
  import { buildIdentityHeaders } from "./identitySession.js";
  import { getOrCreateDeviceId,isGatingEnforced,isPro } from "./subscription.js";
  import { db } from "./utils.js";

export { getBackendUrl } from "./backendUrl.js";

let _rateLimitCallback = null;
let _lastAuditLogId = null;
export function onRateLimitUpdate(cb) {
  _rateLimitCallback = cb;
}

export function consumeLastAuditLogId() {
  const logId = _lastAuditLogId;
  _lastAuditLogId = null;
  return logId;
}

function emitRateLimit(res, isChat) {
  if (!_rateLimitCallback) return;
  const remaining = res.headers.get("X-RateLimit-Remaining");
  const limit = res.headers.get("X-RateLimit-Limit");
  if (remaining != null) {
    _rateLimitCallback({
      remaining: parseInt(remaining, 10),
      limit: limit ? parseInt(limit, 10) : null,
      isChat,
    });
  }
}

function buildBackendError(message, status, provider) {
  const error = new Error(message || `Backend error: HTTP ${status}`);
  error.backendStatus = status;
  error.backendProvider = provider || "unknown";

  const normalizedMessage = String(message || "").toLowerCase();
  const providerTagged =
    normalizedMessage.includes("gemini error") ||
    normalizedMessage.includes("openai error") ||
    normalizedMessage.includes("claude error") ||
    normalizedMessage.includes("anthropic error");
  const quotaSignal =
    normalizedMessage.includes("quota") ||
    normalizedMessage.includes("resource exhausted");
  const rateSignal = normalizedMessage.includes("rate limit");
  const availabilitySignal =
    normalizedMessage.includes("temporarily unavailable") ||
    normalizedMessage.includes("currently unavailable") ||
    normalizedMessage.includes("overloaded") ||
    normalizedMessage.includes("capacity");

  if (providerTagged && (quotaSignal || rateSignal || availabilitySignal)) {
    error.providerAvailabilityFailure = true;
  }
  if (providerTagged && quotaSignal) {
    error.providerQuotaExceeded = true;
  }
  if (providerTagged && rateSignal) {
    error.providerRateLimited = true;
  }

  return error;
}

// ═══════════════════════════════════════════════════════════════
// BACKEND MODE — Cloudflare Worker Proxy
// ═══════════════════════════════════════════════════════════════

/**
 * Extract text from any provider's SSE chunk.
 * The production worker streams OpenAI chunks, while this parser remains
 * tolerant of legacy provider payloads from older builds.
 */
function extractSSEText(parsed) {
  if (parsed.type === "content_block_delta" && parsed.delta?.type === "text_delta") {
    return parsed.delta.text || "";
  }
  if (parsed.choices?.[0]?.delta?.content) {
    return parsed.choices[0].delta.content;
  }
  if (typeof parsed.text === "string") {
    return parsed.text;
  }
  if (typeof parsed.content === "string") {
    return parsed.content;
  }
  if (typeof parsed.delta === "string") {
    return parsed.delta;
  }
  if (parsed.candidates?.[0]?.content?.parts?.[0]?.text) {
    return parsed.candidates[0].content.parts[0].text;
  }
  return "";
}

async function buildBackendHeaders(deviceId) {
  const tier = !isGatingEnforced() || (await isPro()) ? "pro" : "free";
  const baseHeaders = {
    "Content-Type": "application/json",
    "X-Device-ID": deviceId || "unknown",
    "X-App-Version": APP_VERSION,
    "X-Subscription-Tier": tier,
  };
  const revenueCatAppUserId = await getRevenueCatAppUserId().catch(() => null);
  if (revenueCatAppUserId) {
    baseHeaders["X-RC-App-User-ID"] = revenueCatAppUserId;
  }
  if (!isGatingEnforced()) {
    baseHeaders["X-Catalyst-Testing"] = "1";
  }

  try {
    return await buildIdentityHeaders(baseHeaders);
  } catch (error) {
    log.warn("api", "Protected identity session unavailable for backend request", {
      message: error?.message || String(error),
    });
    return baseHeaders;
  }
}

function resolveProvider(model, fallbackProvider) {
  const normalizedModel = String(model || "").toLowerCase();
  const normalizedFallback = String(fallbackProvider || "").toLowerCase();

  if (normalizedModel.includes("claude")) {
    return "anthropic";
  }
  if (
    normalizedModel.includes("gpt") ||
    normalizedModel.includes("o3") ||
    normalizedModel.includes("o1") ||
    normalizedModel.includes("o4")
  ) {
    return "openai";
  }
  return normalizedFallback || "openai";
}

async function* streamBackend(snapshot, model, context, history, deviceId, backendProvider, signal, responseFormat, requestType = "audit") {
  const resolvedProvider = resolveProvider(model, backendProvider);

  const res = await fetch(`${getBackendUrl()}/audit`, {
    method: "POST",
    headers: await buildBackendHeaders(deviceId),
    body: JSON.stringify({
      type: requestType,
      context,
      snapshot,
      history: history || [],
      model,
      stream: true,
      provider: resolvedProvider,
      responseFormat: responseFormat || "json",
    }),
    signal,
  });

  if (!res.ok) {
    const e = await res.json().catch(() => ({}));
    if (res.status === 429) {
      log.warn("audit", "Rate limit reached", { status: 429, modelCapReached: e.modelCapReached || null, auditModelCapReached: e.auditModelCapReached || null });
      emitRateLimit(res, responseFormat === "text");
      if (e.modelCapReached) {
        const err = new Error(e.error || `Daily ${e.modelCapReached} limit reached. Try a different AI model.`);
        err.modelCapReached = e.modelCapReached;
        throw err;
      }
      if (e.auditModelCapReached) {
        const err = new Error(e.error || `Monthly ${e.auditModelCapReached} audit limit reached. Switch AI model.`);
        err.auditModelCapReached = e.auditModelCapReached;
        throw err;
      }
      const retryAfter = res.headers.get("Retry-After");
      const msg = retryAfter
        ? `Audit limit reached. Try again in ${retryAfter} seconds.`
        : e.error || "Daily audit limit reached. Try again later!";
      throw new Error(msg);
    }
    log.error("audit", "Backend error", { status: res.status });
    throw buildBackendError(e.error || `Backend error: HTTP ${res.status}`, res.status, resolvedProvider);
  }

  _lastAuditLogId = res.headers.get("X-Audit-Log-ID") || null;
  emitRateLimit(res, responseFormat === "text");

  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = "";

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      const lines = buf.split("\n");
      buf = lines.pop() || "";
      for (const line of lines) {
        if (!line.startsWith("data: ")) continue;
        const d = line.slice(6).trim();
        if (!d || d === "[DONE]") continue;
        try {
          const parsed = JSON.parse(d);
          const text = extractSSEText(parsed);
          if (text) yield text;
        } catch {
          // Don't log chunk content — may contain partial financial data
          log.warn("api", "Backend SSE parse error — skipping malformed chunk");
        }
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}

async function callBackend(
  snapshot,
  model,
  context,
  history,
  deviceId,
  backendProvider,
  responseFormat,
  requestType = "audit",
  signal,
  retryOptions = {}
) {
  const resolvedProvider = resolveProvider(model, backendProvider);
  const requestInit = {
    method: "POST",
    headers: await buildBackendHeaders(deviceId),
    body: JSON.stringify({
      type: requestType,
      context,
      snapshot,
      history: history || [],
      model,
      stream: false,
      provider: resolvedProvider,
      responseFormat: responseFormat || "json",
    }),
    signal,
  };
  const res = retryOptions?.maxRetries === 0
    ? await fetch(`${getBackendUrl()}/audit`, requestInit)
    : await fetchWithRetry(`${getBackendUrl()}/audit`, requestInit, retryOptions);

  if (!res.ok) {
    const e = await res.json().catch(() => ({}));
    if (res.status === 429) {
      emitRateLimit(res, responseFormat === "text");
      const retryAfter = res.headers.get("Retry-After");
      const msg = retryAfter
        ? `Audit limit reached. Try again in ${retryAfter} seconds.`
        : e.error || "Daily audit limit reached. Try again later!";
      throw new Error(msg);
    }
    throw buildBackendError(e.error || `Backend error: HTTP ${res.status}`, res.status, resolvedProvider);
  }

  _lastAuditLogId = res.headers.get("X-Audit-Log-ID") || null;
  emitRateLimit(res, responseFormat === "text");
  const data = await res.json();
  return data.result || "";
}

export async function reportAuditLogOutcome(auditLogId, parseSucceeded, hitDegradedFallback, metadata = {}) {
  if (!auditLogId) return;
  const deviceId = await getOrCreateDeviceId().catch(() => "unknown");

  await fetchWithRetry(`${getBackendUrl()}/api/audit-log/outcome`, {
    method: "POST",
    headers: await buildBackendHeaders(deviceId),
    body: JSON.stringify({
      auditLogId,
      parseSucceeded: Boolean(parseSucceeded),
      hitDegradedFallback: Boolean(hitDegradedFallback),
      driftWarning: Boolean(metadata?.driftWarning),
      driftDetails: Array.isArray(metadata?.driftDetails) ? metadata.driftDetails : [],
      confidence: typeof metadata?.confidence === "string" ? metadata.confidence : "medium",
    }),
  }).catch(() => {});
}

// ═══════════════════════════════════════════════════════════════
// PUBLIC API — Backend-only router
// ═══════════════════════════════════════════════════════════════

/** Stream an audit or chat response through the backend proxy. */
export async function* streamAudit(
  apiKey,
  snapshot,
  _providerId = "backend",
  model,
  context,
  history = [],
  deviceId,
  signal,
  isChat = false
) {
  const responseFormat = isChat ? "text" : "json";
  log.info("audit", "Audit started", { provider: "backend", model, streaming: true, isChat });
  yield* streamBackend(
    snapshot,
    model,
    context,
    history,
    deviceId,
    getBackendProvider(model),
    signal,
    responseFormat,
    isChat ? "chat" : "audit"
  );
}

/** Call the backend proxy for a non-streaming audit or chat response. */
export async function callAudit(
  apiKey,
  snapshot,
  _providerId = "backend",
  model,
  context,
  history = [],
  deviceId,
  isChat = false,
  signal
) {
  const responseFormat = isChat ? "text" : "json";
  log.info("audit", "Audit started", { provider: "backend", model, streaming: false, isChat });
  return callBackend(
    snapshot,
    model,
    context,
    history,
    deviceId,
    getBackendProvider(model),
    responseFormat,
    isChat ? "chat" : "audit",
    signal,
    isChat ? { maxRetries: 1 } : { maxRetries: 0 }
  );
}

/**
 * Rapidly classify a merchant into a rewards category using the low-cost OpenAI lane.
 * This uses the standard /audit backend but passes a targeted categorization prompt.
 */
export async function classifyMerchant(merchantName) {
  try {
    const aiConsent = await db.get("ai-consent-accepted");
    if (!aiConsent) return "catch-all";
    const deviceId = await getOrCreateDeviceId();
    
    // We intentionally force GPT-5 nano for low-cost rapid classification.
    const rawJSON = await callBackend(
      merchantName, // "snapshot" becomes the user query
      "gpt-5-nano",
      { variant: "location-categorization" },
      [], // no history needed
      deviceId,
      "openai",
      "json",
      "chat"
    );
    
    // Attempt to parse out the category, falling back to catch-all
    let parsed = null;
    if (typeof rawJSON === "string") {
      try {
        const cleaned = rawJSON.replace(/```json/g, "").replace(/```/g, "").trim();
        parsed = JSON.parse(cleaned);
      } catch {
        // Don't log rawJSON — could contain unexpected content from AI response
        log.warn("wizard", "Failed to parse JSON string from classification response");
      }
    } else {
      parsed = rawJSON;
    }
    
    if (parsed && typeof parsed.category === "string") {
      const c = parsed.category.toLowerCase().trim();
      if (["dining", "groceries", "gas", "travel", "transit", "online_shopping", "wholesale_clubs", "streaming", "drugstores", "catch-all"].includes(c)) {
        return c;
      }
    }
    return "catch-all";
  } catch (error) {
    log.error("wizard", "Classification failed", { error: error.message });
    throw error; // Let UI handle with error state + manual category selector
  }
}

/**
 * Batch classify multiple unknown merchant strings at once using the low-cost OpenAI lane.
 * @param {Array<string>} merchantNames - Array of raw merchant string descriptions.
 * @returns {Record<string, string>} Mapping of merchantName -> Category
 */
export async function batchCategorizeTransactions(merchantNames) {
  if (!merchantNames || merchantNames.length === 0) return {};
  try {
    const aiConsent = await db.get("ai-consent-accepted");
    if (!aiConsent) return {};
    const deviceId = await getOrCreateDeviceId();
    
    // We intentionally force GPT-5 nano for low-cost rapid classification.
    const rawJSON = await callBackend(
      JSON.stringify(merchantNames), // User query is the array of strings
      "gpt-5-nano",
      { variant: "batch-categorization" },
      [], // no history needed
      deviceId,
      "openai",
      "json",
      "chat"
    );
    
    let parsed = null;
    if (typeof rawJSON === "string") {
      try {
        const cleaned = rawJSON.replace(/```json/g, "").replace(/```/g, "").trim();
        parsed = JSON.parse(cleaned);
      } catch {
        log.warn("categorization", "Failed to parse JSON string from batch categorization response");
        return {};
      }
    } else {
      parsed = rawJSON;
    }
    
    return parsed || {};
  } catch (error) {
    log.error("categorization", "Batch classification failed", { error: error.message });
    return {}; // Graceful degrade — everything stays 'Other'
  }
}

// ═══════════════════════════════════════════════════════════════
// REMOTE GATING CONFIG — Anti-downgrade protection
// Fetches server-side gating mode + minimum app version.
// When we flip to "live", ALL app versions get the memo instantly.
// Old versions below minVersion are force-blocked server-side.
// ═══════════════════════════════════════════════════════════════
let _cachedConfig = null;
let _configFetchedAt = 0;
let _cachedConfigMetadata = null;
const CONFIG_TTL = 15 * 60 * 1000; // 15 minutes
const CONFIG_METADATA_STRING_FIELDS = ["configVersion", "policyVersion", "catalogVersion", "copyVersion"];
const DEFAULT_CONFIG_DISPLAY_COPY = Object.freeze({
  aiLimits: Object.freeze({
    rateLimitExceeded: "Rate limit exceeded. Maximum {limit} {limitName} for your current plan window.",
    auditRetryAfter: "Audit limit reached. Try again in {retryAfter} seconds.",
    auditLimitFallback: "Daily audit limit reached. Try again later.",
    modelDailyLimitReached: "Daily {modelId} limit reached ({limit}/day). Try a different AI model.",
    auditModelMonthlyLimitReached: "Monthly {modelId} audit limit reached ({limit}/mo). Switch AI model or wait until next month.",
    aiUsageSafetyLimitReached: "Daily AI usage safety limit reached. Please try again tomorrow.",
    chatRemainingToday: "{remaining} {modelName} AskAI chat{plural} remaining today",
    modelSwitchAvailable: "Switch to {alternateModelName}. {alternateRemaining} chats remaining today.",
    auditRemaining: "{remaining} of {limit} audits remaining",
  }),
  plaidStatus: Object.freeze({
    offlineSync: "You're offline. Connect to the internet to sync.",
    noBankConnections: "No bank connections. Connect via Settings > Bank Connections.",
    reconnectRequired: "Your linked banks need to be reconnected in Settings > Bank Connections before balances can sync.",
    reconnectBeforeLiveBalances: "Reconnect is required in Settings before live balances can update.",
    reconnectBeforeLiveBalancesVerify: "Reconnect is required in Settings before live balances can update. Verify balances before acting.",
    cachedBalancesLoaded: "Catalyst loaded your last cached bank data, but live sync did not complete.",
    liveSyncIncompleteCached: "Live sync did not complete, but Catalyst kept showing your most recent saved bank data.",
    processingRefresh: "Plaid is still processing this refresh. Fresh balances should appear on the next live sync.",
    cachedWaitingForLiveSync: "Cached balances are waiting for the next live sync.",
    cachedWaitingForLiveSyncVerify: "Cached balances are waiting for the next live sync. Verify balances before acting.",
    cachedWaitingForRefreshWindow: "Cached balances are waiting for the next Plaid refresh window.",
    cachedWaitingForRefreshWindowVerify: "Cached balances are waiting for the next Plaid refresh window. Verify balances before acting.",
    linkedInstitutionsNeedAttention: "{count} linked institutions still need attention.",
  }),
});
const CONFIG_DISPLAY_COPY_SECTIONS = {
  aiLimits: new Set(Object.keys(DEFAULT_CONFIG_DISPLAY_COPY.aiLimits)),
  plaidStatus: new Set(Object.keys(DEFAULT_CONFIG_DISPLAY_COPY.plaidStatus)),
};

function isPlainConfigObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function normalizeOptionalConfigMetadata(data) {
  if (!isPlainConfigObject(data)) return null;

  const metadata = {};
  if (Number.isInteger(data.schemaVersion) && data.schemaVersion > 0) {
    metadata.schemaVersion = data.schemaVersion;
  }
  for (const field of CONFIG_METADATA_STRING_FIELDS) {
    if (typeof data[field] === "string" && data[field].trim()) {
      metadata[field] = data[field];
    }
  }
  if (typeof data.generatedAt === "string" && !Number.isNaN(Date.parse(data.generatedAt))) {
    metadata.generatedAt = data.generatedAt;
  }
  if (Number.isFinite(data.ttlSeconds) && data.ttlSeconds > 0) {
    metadata.ttlSeconds = data.ttlSeconds;
  }
  if (isPlainConfigObject(data.capabilities)) {
    metadata.capabilities = Object.fromEntries(
      Object.entries(data.capabilities).filter(([, value]) => typeof value === "boolean")
    );
  }
  const displayCopy = normalizeConfigDisplayCopy(data.displayCopy);
  if (displayCopy) {
    metadata.displayCopy = displayCopy;
  }
  return metadata;
}

function normalizeConfigDisplayCopySection(sectionName, value) {
  if (!isPlainConfigObject(value)) return null;
  const allowedKeys = CONFIG_DISPLAY_COPY_SECTIONS[sectionName];
  if (!allowedKeys) return null;
  const section = Object.fromEntries(
    Object.entries(value).filter(([key, copy]) =>
      allowedKeys.has(key) &&
      typeof copy === "string" &&
      copy.trim().length > 0 &&
      copy.length <= 240 &&
      !/[<>]/.test(copy) &&
      !hasControlCharacters(copy)
    )
  );
  return Object.keys(section).length > 0 ? section : null;
}

function hasControlCharacters(value) {
  return Array.from(value).some((char) => {
    const code = char.charCodeAt(0);
    return code <= 31 || code === 127;
  });
}

function normalizeConfigDisplayCopy(value) {
  if (!isPlainConfigObject(value)) return null;
  const aiLimits = normalizeConfigDisplayCopySection("aiLimits", value.aiLimits);
  const plaidStatus = normalizeConfigDisplayCopySection("plaidStatus", value.plaidStatus);
  if (!aiLimits && !plaidStatus) return null;
  return {
    ...(aiLimits ? { aiLimits } : {}),
    ...(plaidStatus ? { plaidStatus } : {}),
  };
}

function getConfigCacheTtlMs() {
  return Number.isFinite(_cachedConfigMetadata?.ttlSeconds) && _cachedConfigMetadata.ttlSeconds > 0
    ? _cachedConfigMetadata.ttlSeconds * 1000
    : CONFIG_TTL;
}

export function getLastConfigMetadata() {
  if (!_cachedConfigMetadata) return null;
  return Object.freeze({
    ..._cachedConfigMetadata,
    ...(_cachedConfigMetadata.capabilities
      ? { capabilities: Object.freeze({ ..._cachedConfigMetadata.capabilities }) }
      : {}),
    ...(_cachedConfigMetadata.displayCopy
      ? {
          displayCopy: Object.freeze({
            ..._cachedConfigMetadata.displayCopy,
            ...(_cachedConfigMetadata.displayCopy.aiLimits
              ? { aiLimits: Object.freeze({ ..._cachedConfigMetadata.displayCopy.aiLimits }) }
              : {}),
            ...(_cachedConfigMetadata.displayCopy.plaidStatus
              ? { plaidStatus: Object.freeze({ ..._cachedConfigMetadata.displayCopy.plaidStatus }) }
              : {}),
          }),
        }
      : {}),
  });
}

function isConfigMetadataFresh() {
  return Boolean(_cachedConfigMetadata) && Date.now() - _configFetchedAt < getConfigCacheTtlMs();
}

export function getConfigDisplayCopy() {
  if (!isConfigMetadataFresh()) {
    return DEFAULT_CONFIG_DISPLAY_COPY;
  }
  return Object.freeze({
    aiLimits: Object.freeze({
      ...DEFAULT_CONFIG_DISPLAY_COPY.aiLimits,
      ...(_cachedConfigMetadata.displayCopy?.aiLimits || {}),
    }),
    plaidStatus: Object.freeze({
      ...DEFAULT_CONFIG_DISPLAY_COPY.plaidStatus,
      ...(_cachedConfigMetadata.displayCopy?.plaidStatus || {}),
    }),
  });
}

/**
 * Fetch remote gating config from backend.
 * Returns { gatingMode, minVersion } or null if unreachable.
 * Caches for 15 minutes to avoid hammering.
 */
export async function fetchGatingConfig(options = {}) {
  const forceRefresh = options?.forceRefresh === true;
  if (!forceRefresh && _cachedConfig && Date.now() - _configFetchedAt < getConfigCacheTtlMs()) {
    return _cachedConfig;
  }
  try {
    const res = await fetch(`${getBackendUrl()}/config`, {
      method: "GET",
      headers: {
        "X-App-Version": APP_VERSION,
      },
    });
    if (!res.ok) return _cachedConfig;
    const data = await res.json();
    _cachedConfigMetadata = normalizeOptionalConfigMetadata(data);
    _cachedConfig = {
      gatingMode: data.gatingMode || "soft",
      minVersion: data.minVersion || "1.0.0",
    };
    if (data.rotatingCategories) {
      db.set("ota_rotating_categories", data.rotatingCategories);
    }
    _configFetchedAt = Date.now();
    log.info("config", "Remote gating config fetched", _cachedConfig);
    return _cachedConfig;
  } catch {
    return _cachedConfig; // Return stale cache on network error
  }
}

/**
 * Generic JSON helper for worker-backed endpoints that still need Catalyst
 * headers, RevenueCat identity forwarding, and retry behavior.
 */
export async function fetchJson(path, options = {}) {
  const deviceId = await getOrCreateDeviceId().catch(() => null);
  const url = path.startsWith("http") ? path : `${getBackendUrl()}${path}`;
  const isFormData = options?.body instanceof FormData;

  const response = await fetchWithRetry(url, {
    ...options,
    headers: {
      ...(await buildBackendHeaders(deviceId || "unknown")),
      ...(isFormData ? {} : { "Content-Type": "application/json" }),
      ...(options?.headers || {}),
    },
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data?.error || `Backend error: HTTP ${response.status}`);
  }
  return data;
}
