import {
  analyzeServerChatInputRisk,
  analyzeServerChatTopicRisk,
  buildServerPromptInjectionRefusal,
  buildServerTopicRiskRefusal,
} from "../chatSafety.js";
import {
  FREE_MODEL_ID,
  canonicalizeModelId,
  getModelQuotaWindow,
  getAuditModelQuotaWindow,
} from "../lib/quota.js";
import { buildHeaders } from "../lib/http.js";
import {
  checkAiUsageAbuseGuard,
  commitRateLimitSet,
  isProductionRuntime,
  peekRateLimit,
  peekSecondaryAuditRateLimits,
  reserveRateLimitSet,
  sanitizeRateLimitKeyPart,
} from "../lib/aiQuota.js";
import {
  enforcePromptBudget,
  getAuditStructuredModel,
  getDefaultModelForTier,
  getProviderTimeoutMs,
  isModelAllowedForTier,
  logPromptProfile,
} from "../lib/aiRouting.js";
import {
  VALID_PROVIDERS,
  getProviderHandler,
  routeOpenAIChatAction,
} from "../lib/providerClients.js";
import { resolveEffectiveTier } from "../lib/revenueCat.js";
import { buildSubscriptionSavingsConfig } from "../lib/subscriptionSavingsFoundation.js";
import { getSafeClientError, redactForWorkerLogs, workerLog } from "../lib/observability.js";
import {
  enforceBlockedGateChatOutput,
  replaceUnsafeChatOutput,
} from "../lib/chatOutputGuardrails.js";
import {
  appendAuditSavingsSection,
  attachAuditSavingsSectionToChatContext,
  buildAuditSavingsSectionForContext,
  buildSubscriptionSavingsShadowSectionForContext,
  emitSubscriptionSavingsAskAiGuardrailTelemetry,
  emitSubscriptionSavingsMergeConflictTelemetry,
  emitSubscriptionSavingsShadowTelemetry,
  enforceSubscriptionSavingsAskAiOutput,
} from "../lib/subscriptionSavingsAi.js";
import {
  buildUsage,
  captureStreamAuditLog,
  countUsefulMonthlyAuditLogsByModel,
  generateAuditLogId,
  insertAuditLogRow,
  stripThoughtProcess,
  trackAiUsage,
} from "../lib/auditLogStore.js";
import { resolveAuthenticatedActor } from "../lib/identitySession.js";
import { buildStructuredAuditFallback } from "../lib/auditFallbacks.js";
import { isAuditIdentityRequired } from "../lib/runtimeConfig.js";
import { isUnlimitedActor, logUnlimitedActorBypass } from "../lib/unlimitedActor.js";
import {
  MAX_BODY_SIZE,
  buildBlockedChatResponse,
  buildChatSafetyReviewText,
  buildCriticalRetryPrompt,
  buildSystemPrompt,
  buildTextStreamResponse,
  canUseClientSystemPrompt,
  normalizeAuditContext,
  normalizeAuditRequestType,
} from "../lib/auditPrompting.js";
import { coerceStructuredJsonResult } from "../lib/auditStructuredJson.js";

function getRequestedStructuredAuditModel(model, tier) {
  const requestedModel = canonicalizeModelId(model || "");
  if (!requestedModel) return null;
  // All currently tier-allowlisted audit models use the OpenAI provider path,
  // which supports strict json_schema structured output. Keep this tied to the
  // central tier allowlist so a requested structured audit can only use a
  // model already approved for billing and quality.
  return isModelAllowedForTier(requestedModel, tier) ? requestedModel : null;
}

async function countUsefulAuditModelUsage(env, { userId, model }) {
  try {
    const count = await countUsefulMonthlyAuditLogsByModel(env.DB, { userId, model });
    return Number.isFinite(count) ? count : null;
  } catch (error) {
    workerLog(env, "warn", "audit-model-quota", "Failed to read useful audit model usage from audit log.", {
      model,
      error: redactForWorkerLogs(error),
    });
    return null;
  }
}

async function reserveDurableQuota(env, { key, periodKey, limit }) {
  if (!env.RATE_LIMITER) {
    return { allowed: true, count: 0, remaining: Number.MAX_SAFE_INTEGER };
  }
  const id = env.RATE_LIMITER.idFromName(key);
  const stub = env.RATE_LIMITER.get(id);
  const url = new URL("http://internal/");
  url.searchParams.set("periodKey", periodKey);
  url.searchParams.set("reserve", "true");
  url.searchParams.set("limit", String(limit));
  const response = await stub.fetch(url.toString());
  const payload = await response.json();
  const count = Number(payload?.count || 0);
  return {
    allowed: payload?.allowed !== false && count <= limit,
    count,
    remaining: Math.max(0, limit - count),
  };
}

function quotaExceededResponse({ cors, tierHeaders, error, retryAfter, extra = {} }) {
  return new Response(
    JSON.stringify({
      error,
      retryAfter,
      ...extra,
    }),
    {
      status: 429,
      headers: buildHeaders(cors, {
        "Content-Type": "application/json",
        "Retry-After": String(retryAfter),
        ...tierHeaders,
      }),
    }
  );
}

export async function handleAuditRoute({ request, url, env, ctx, cors }) {
    // Only accept POST for /audit
    if (request.method !== "POST") {
      return new Response(JSON.stringify({ error: "Method not allowed" }), {
        status: 405,
        headers: buildHeaders(cors, { "Content-Type": "application/json" }),
      });
    }


    if (url.pathname !== "/audit") return null;

    // ─── Parse Request Body ───────────────────────────────
    let body;
    try {
      const rawBody = await request.text();
      if (rawBody.length > MAX_BODY_SIZE) {
        return new Response(JSON.stringify({ error: "Request body too large (max 512KB)" }), {
          status: 413,
          headers: buildHeaders(cors, { "Content-Type": "application/json" }),
        });
      }
      body = JSON.parse(rawBody);
    } catch {
      return new Response(JSON.stringify({ error: "Invalid JSON body" }), {
        status: 400,
        headers: buildHeaders(cors, { "Content-Type": "application/json" }),
      });
    }

    const isChat = body.type === "chat" || body.responseFormat === "text";
    const requestActor = await resolveAuthenticatedActor(request, env.DB, env).catch(() => null);
    // Emergency-only escape hatch: disabling REQUIRE_AUDIT_IDENTITY lets
    // unauthenticated callers run audits/chats with device/IP quotas and free-tier
    // resolution. Keep enforced by default and restore immediately after identity recovery.
    if (isProductionRuntime(env) && isAuditIdentityRequired(env) && !requestActor?.actorId) {
      return new Response(
        JSON.stringify({
          error: "identity_session_required",
          message: "A protected Catalyst identity session is required before running an audit.",
        }),
        {
          status: 401,
          headers: buildHeaders(cors, { "Content-Type": "application/json" }),
        }
      );
    }
    const tierResolution = await resolveEffectiveTier(request, env, requestActor);
    const subscriptionTier = tierResolution.tier;
    const testingBypass = tierResolution.source === "testing";
    const unlimitedActorBypass = isUnlimitedActor(env, requestActor?.actorId);
    const quotaBypass = testingBypass || unlimitedActorBypass;
    const tierHeaders = {
      "X-Entitlement-Verified": String(tierResolution.verified),
      "X-Subscription-Source": tierResolution.source,
    };

    // ─── Rate Limit Check ─────────────────────────────────
    const rawClientDeviceId = request.headers.get("X-Device-ID") || request.headers.get("CF-Connecting-IP");
    const clientDeviceId = rawClientDeviceId || "unknown";
    const quotaIdentity = requestActor?.actorId
      ? `actor:${requestActor.actorId}`
      : clientDeviceId;
    const auditUserId = requestActor?.actorId || clientDeviceId;
    const auditModelUsageUserId = requestActor?.actorId || rawClientDeviceId || null;
    if (unlimitedActorBypass) {
      logUnlimitedActorBypass(workerLog, env, {
        actorId: requestActor.actorId,
        subsystem: "ai",
        limit: "ai-route-quota-stack",
        requestType: isChat ? "chat" : "audit",
        tier: subscriptionTier,
        quotaIdentity,
        bypassedLimits: [
          "primary-audit-chat-quota",
          "secondary-device-ip-rate-limits",
          "per-model-chat-cap",
          "per-model-audit-cap",
          "daily-ai-token-cap",
        ],
      });
    }

    const rateResult = quotaBypass
      ? {
          allowed: true,
          remaining: Number.MAX_SAFE_INTEGER,
          limit: Number.MAX_SAFE_INTEGER,
          retryAfter: 0,
          count: 0,
          key: `${testingBypass ? "testing" : "unlimited"}-${sanitizeRateLimitKeyPart(quotaIdentity)}-${isChat ? "chat" : "audit"}`,
          periodKey: testingBypass ? "testing" : "unlimited",
        }
      : await peekRateLimit(quotaIdentity, subscriptionTier, isChat, env);
    if (!quotaBypass && !rateResult.allowed) {
      const limitName = isChat ? "chats" : "audits";
      return new Response(
        JSON.stringify({
          error: `Rate limit exceeded. Maximum ${rateResult.limit} ${limitName} for your current plan window.`,
          retryAfter: rateResult.retryAfter,
        }),
        {
          status: 429,
          headers: buildHeaders(cors, {
            "Content-Type": "application/json",
            "X-RateLimit-Remaining": "0",
            "X-RateLimit-Limit": String(rateResult.limit),
            "Retry-After": String(rateResult.retryAfter),
            ...tierHeaders,
          }),
        }
      );
    }
    const secondaryRateResults = quotaBypass
      ? []
      : await peekSecondaryAuditRateLimits({
          request,
          clientDeviceId,
          tier: subscriptionTier,
          isChat,
          env,
        });
    const blockedSecondaryRate = secondaryRateResults.find((result) => !result.allowed);
    if (!quotaBypass && blockedSecondaryRate) {
      const limitName = isChat ? "chat requests" : "audit requests";
      return new Response(
        JSON.stringify({
          error: `Rate limit exceeded. Too many ${limitName} from this device or network.`,
          retryAfter: blockedSecondaryRate.retryAfter,
        }),
        {
          status: 429,
          headers: buildHeaders(cors, {
            "Content-Type": "application/json",
            "X-RateLimit-Remaining": "0",
            "X-RateLimit-Limit": String(blockedSecondaryRate.limit),
            "Retry-After": String(blockedSecondaryRate.retryAfter),
            ...tierHeaders,
          }),
        }
      );
    }

    const requestedProviderForQuota = body.provider || "openai";
    const isStructuredAuditForQuota = !isChat && (body.responseFormat || "json") !== "text";
    const configuredStructuredAuditModel =
      subscriptionTier === "pro" && isStructuredAuditForQuota
        ? getAuditStructuredModel(env, subscriptionTier)
        : null;
    const requestedStructuredAuditModel =
      subscriptionTier === "pro" && isStructuredAuditForQuota
        ? getRequestedStructuredAuditModel(body.model, subscriptionTier)
        : null;
    const selectedStructuredAuditModel = requestedStructuredAuditModel || configuredStructuredAuditModel;
    let requestedModelForQuota =
      subscriptionTier === "pro"
        ? (isStructuredAuditForQuota
            ? selectedStructuredAuditModel
            : canonicalizeModelId(body.model || getDefaultModelForTier(requestedProviderForQuota, subscriptionTier, env)))
        : FREE_MODEL_ID;

    // ─── Per-Model Rate Limit (Pro only) ──────────────────
    const modelQuota = !quotaBypass && isChat ? getModelQuotaWindow(subscriptionTier, requestedModelForQuota) : null;
    if (modelQuota) {
      const modelLimitName = `${subscriptionTier}-${sanitizeRateLimitKeyPart(quotaIdentity)}-chat-${modelQuota.modelId}`;
      const modelId = env.RATE_LIMITER?.idFromName(modelLimitName);
      if (modelId) {
        const modelStub = env.RATE_LIMITER.get(modelId);
        const modelRes = await modelStub.fetch(`http://internal/?periodKey=${encodeURIComponent(modelQuota.periodKey)}&commit=false`);
        const { count: modelCount } = await modelRes.json();
        if (modelCount >= modelQuota.limit) {
          const modelRetryAfter = Math.max(1, Math.ceil((modelQuota.resetAt.getTime() - Date.now()) / 1000));
          return new Response(
            JSON.stringify({
              error: `Daily ${modelQuota.modelId} limit reached (${modelQuota.limit}/day). Try a different AI model.`,
              modelCapReached: modelQuota.modelId,
              retryAfter: modelRetryAfter,
            }),
            {
              status: 429,
              headers: buildHeaders(cors, {
                "Content-Type": "application/json",
                "Retry-After": String(modelRetryAfter),
                ...tierHeaders,
              }),
            }
          );
        }
      }
    }

    // ─── Per-Model Audit Rate Limit (Pro only) ───────────────
    const auditModelQuota = !quotaBypass && !isChat ? getAuditModelQuotaWindow(subscriptionTier, requestedModelForQuota) : null;
    let auditModelCountForReservation = 0;
    if (auditModelQuota) {
      const auditModelCount = await countUsefulAuditModelUsage(env, {
        userId: auditModelUsageUserId,
        model: auditModelQuota.modelId,
      });
      if (!Number.isFinite(auditModelCount)) {
        const auditModelRetryAfter = 60;
        workerLog(env, "warn", "audit-model-quota", "Blocking capped audit model because usage could not be determined.", {
          model: auditModelQuota.modelId,
          hasAuditUsageUserId: Boolean(auditModelUsageUserId),
          hasDb: Boolean(env.DB),
        });
        return new Response(
          JSON.stringify({
            error: "audit_model_quota_unavailable",
            message: "Audit model usage could not be verified. Please retry shortly.",
            auditModelQuotaUnavailable: auditModelQuota.modelId,
            retryAfter: auditModelRetryAfter,
          }),
          {
            status: 503,
            headers: buildHeaders(cors, {
              "Content-Type": "application/json",
              "Retry-After": String(auditModelRetryAfter),
              ...tierHeaders,
            }),
          }
        );
      }
      auditModelCountForReservation = auditModelCount;
      if (auditModelCount >= auditModelQuota.limit) {
        const auditModelRetryAfter = Math.max(1, Math.ceil((auditModelQuota.resetAt.getTime() - Date.now()) / 1000));
        return new Response(
          JSON.stringify({
            error: `Monthly ${auditModelQuota.modelId} audit limit reached (${auditModelQuota.limit}/mo). Switch AI model or wait until next month.`,
            auditModelCapReached: auditModelQuota.modelId,
            retryAfter: auditModelRetryAfter,
          }),
          {
            status: 429,
            headers: buildHeaders(cors, {
              "Content-Type": "application/json",
              "Retry-After": String(auditModelRetryAfter),
              ...tierHeaders,
            }),
          }
        );
      }
    }

    const { snapshot, systemPrompt: rawSystemPrompt, context, type, history, model, stream, provider, responseFormat } = body;
    const resolvedType = normalizeAuditRequestType(type, isChat ? "chat" : "audit");

    if (!resolvedType) {
      return new Response(JSON.stringify({ error: "Invalid audit request type" }), {
        status: 400,
        headers: buildHeaders(cors, { "Content-Type": "application/json", ...tierHeaders }),
      });
    }

    const rawClientSystemPrompt = typeof rawSystemPrompt === "string" ? rawSystemPrompt : "";
    const usesClientSystemPrompt = Boolean(rawClientSystemPrompt);
    if (usesClientSystemPrompt && !canUseClientSystemPrompt(request, env)) {
      return new Response(
        JSON.stringify({
          error: "client_system_prompt_not_allowed",
          message: "System prompts are built server-side for audit requests.",
        }),
        {
          status: 400,
          headers: buildHeaders(cors, { "Content-Type": "application/json", ...tierHeaders }),
        }
      );
    }
    const clientSystemPrompt = usesClientSystemPrompt ? rawClientSystemPrompt : "";

    if (!snapshot || (!clientSystemPrompt && !context)) {
      return new Response(JSON.stringify({ error: "Missing required fields: snapshot, context" }), {
        status: 400,
        headers: buildHeaders(cors, { "Content-Type": "application/json", ...tierHeaders }),
      });
    }

    // ─── Resolve Provider ─────────────────────────────────
    const requestedProvider = provider || "openai";
    if (!VALID_PROVIDERS.includes(requestedProvider)) {
      return new Response(JSON.stringify({ error: "Invalid provider" }), {
        status: 400,
        headers: buildHeaders(cors, { "Content-Type": "application/json", ...tierHeaders }),
      });
    }
    const isStructuredAuditRequest = resolvedType !== "chat" && (responseFormat || "json") !== "text";
    let selectedProvider = requestedProvider;
    const explicitlyRequestedModel = model ? canonicalizeModelId(model) : null;
    if (subscriptionTier === "pro" && explicitlyRequestedModel && !isModelAllowedForTier(explicitlyRequestedModel, subscriptionTier)) {
      return new Response(
        JSON.stringify({
          error: `Model ${explicitlyRequestedModel} is not currently available.`,
        }),
        {
          status: 403,
          headers: buildHeaders(cors, {
            "Content-Type": "application/json",
            "X-RateLimit-Remaining": String(rateResult.remaining),
            "X-RateLimit-Limit": String(rateResult.limit),
            ...tierHeaders,
          }),
        }
      );
    }
    let resolvedModel = isStructuredAuditRequest
      ? (selectedStructuredAuditModel || getAuditStructuredModel(env, subscriptionTier))
      : canonicalizeModelId(model || getDefaultModelForTier(selectedProvider, subscriptionTier, env));
    if (resolvedModel.startsWith("gpt") || resolvedModel.startsWith("o")) {
      selectedProvider = "openai";
    }
    if (subscriptionTier !== "pro") {
      selectedProvider = "openai";
      resolvedModel = FREE_MODEL_ID;
    }
    if (!isModelAllowedForTier(resolvedModel, subscriptionTier)) {
      return new Response(
        JSON.stringify({
          error:
            subscriptionTier === "free"
              ? `Model ${resolvedModel} requires Catalyst Cash Pro.`
              : `Model ${resolvedModel} is not currently available.`,
        }),
        {
          status: 403,
          headers: buildHeaders(cors, {
            "Content-Type": "application/json",
            "X-RateLimit-Remaining": String(rateResult.remaining),
            "X-RateLimit-Limit": String(rateResult.limit),
            ...tierHeaders,
          }),
        }
      );
    }
    const { handler, keyName, keyNames = [keyName] } = getProviderHandler(selectedProvider);

    const apiKey = keyNames.map((candidate) => env[candidate]).find(Boolean);
    if (!apiKey) {
      return new Response(
        JSON.stringify({
          error: `Backend API key not configured for ${selectedProvider}`,
        }),
        {
          status: 503,
          headers: buildHeaders(cors, { "Content-Type": "application/json", ...tierHeaders }),
        }
      );
    }

    const normalizedContext = normalizeAuditContext(context || {}, resolvedType);
    if (!normalizedContext.ok) {
      return new Response(JSON.stringify({ error: normalizedContext.error }), {
        status: 400,
        headers: buildHeaders(cors, { "Content-Type": "application/json", ...tierHeaders }),
      });
    }

    let effectiveContext = normalizedContext.context;
    const subscriptionSavingsConfig = buildSubscriptionSavingsConfig(env);
    const subscriptionSavingsShadowSection = buildSubscriptionSavingsShadowSectionForContext(
      effectiveContext,
      subscriptionSavingsConfig
    );
    emitSubscriptionSavingsShadowTelemetry(ctx, env, request, subscriptionSavingsShadowSection);
    const auditSavingsSection =
      resolvedType === "chat"
        ? buildAuditSavingsSectionForContext(effectiveContext, subscriptionSavingsConfig, "chat")
        : buildAuditSavingsSectionForContext(effectiveContext, subscriptionSavingsConfig, "audit");
    emitSubscriptionSavingsMergeConflictTelemetry(ctx, env, request, auditSavingsSection);
    if (resolvedType === "chat" && auditSavingsSection) {
      effectiveContext = attachAuditSavingsSectionToChatContext(effectiveContext, auditSavingsSection);
    }
    if (!clientSystemPrompt && resolvedType === "chat" && typeof snapshot === "string") {
      const chatSafetyReviewText = buildChatSafetyReviewText(snapshot, effectiveContext);
      const serverInputRisk = analyzeServerChatInputRisk(chatSafetyReviewText);
      if (serverInputRisk.blocked) {
        const blockedRateResult = quotaBypass
          ? rateResult
          : await commitRateLimitSet(rateResult, secondaryRateResults, env);
        return buildBlockedChatResponse({
          cors,
          tierHeaders,
          rateResult: blockedRateResult,
          stream,
          responseFormat,
          message: buildServerPromptInjectionRefusal(),
        });
      }

      const serverTopicRisk = analyzeServerChatTopicRisk(chatSafetyReviewText);
      if (serverTopicRisk.blocked) {
        const blockedRateResult = quotaBypass
          ? rateResult
          : await commitRateLimitSet(rateResult, secondaryRateResults, env);
        return buildBlockedChatResponse({
          cors,
          tierHeaders,
          rateResult: blockedRateResult,
          stream,
          responseFormat,
          message: buildServerTopicRiskRefusal(serverTopicRisk, effectiveContext),
        });
      }
    }

    if (
      !clientSystemPrompt &&
      resolvedType === "chat" &&
      selectedProvider === "openai" &&
      effectiveContext?.financialBrief &&
      typeof snapshot === "string"
    ) {
      try {
        const nativeActionPacket = await routeOpenAIChatAction(apiKey, {
          snapshot,
          history,
          model: resolvedModel,
        });
        if (nativeActionPacket) {
          effectiveContext = {
            ...effectiveContext,
            nativeActionPacket,
          };
        }
      } catch (error) {
        workerLog(env, "warn", "openai-chat-router", "Provider-native chat action routing failed; using deterministic fallback.", {
          error: redactForWorkerLogs(error),
        });
      }
    }

    const resolvedSystemPrompt = clientSystemPrompt || buildSystemPrompt(resolvedType, effectiveContext, selectedProvider, snapshot);
    logPromptProfile(env, resolvedType, selectedProvider, resolvedSystemPrompt);
    const budgetedRequest = enforcePromptBudget(resolvedType, resolvedSystemPrompt, snapshot, history);
    if (budgetedRequest.historyTrimmed > 0 || budgetedRequest.snapshotTrimmed || budgetedRequest.overBudget) {
      workerLog(env, "warn", "prompt-budget", "Prompt payload required budget adjustments.", {
        type: resolvedType,
        provider: selectedProvider,
        estimatedTokens: budgetedRequest.estimatedTokens,
        maxPromptTokens: budgetedRequest.budget.maxPromptTokens,
        historyTrimmed: budgetedRequest.historyTrimmed,
        snapshotTrimmed: budgetedRequest.snapshotTrimmed,
        overBudget: budgetedRequest.overBudget,
      });
    }
    const effectiveSnapshot = budgetedRequest.snapshot;
    const effectiveHistory = budgetedRequest.history;

    const auditLogId = generateAuditLogId();
    try {
      const usageGuard = await checkAiUsageAbuseGuard(env, {
        userId: auditUserId,
        tier: subscriptionTier,
        projectedPromptTokens: budgetedRequest.estimatedTokens,
      });
      if (!quotaBypass && !usageGuard.allowed) {
        workerLog(env, "warn", "ai-usage-abuse-guard", "Daily AI token safety cap reached.", {
          tier: subscriptionTier,
          usedTokens: usageGuard.usedTokens,
          projectedTokens: usageGuard.projectedTokens,
          limit: usageGuard.limit,
          requestCount: usageGuard.requestCount,
        });
        return new Response(
          JSON.stringify({
            error: "Daily AI usage safety limit reached. Please try again tomorrow.",
            retryAfter: 24 * 60 * 60,
          }),
          {
            status: 429,
            headers: buildHeaders(cors, {
              "Content-Type": "application/json",
              "Retry-After": String(24 * 60 * 60),
              "X-AI-Usage-Limit": String(usageGuard.limit),
              "X-AI-Usage-Used": String(usageGuard.usedTokens),
              ...tierHeaders,
            }),
          }
        );
      }
    } catch (error) {
      workerLog(env, "warn", "ai-usage-abuse-guard", "Failed to read AI usage aggregate; allowing request.", {
        error: redactForWorkerLogs(error),
      });
    }

    const providerTimeoutMs = getProviderTimeoutMs(env, resolvedType, responseFormat);
    const requestStartedAt = Date.now();

    const committedRateResult = quotaBypass
      ? rateResult
      : await reserveRateLimitSet(rateResult, secondaryRateResults, env);
    if (!quotaBypass && !committedRateResult.allowed) {
      const limitName = isChat ? "chat requests" : "audit requests";
      return quotaExceededResponse({
        cors,
        tierHeaders,
        error: `Rate limit exceeded. Too many ${limitName} from this device or network.`,
        retryAfter: committedRateResult.retryAfter,
      });
    }

    if (modelQuota && env.RATE_LIMITER) {
      const modelLimitName = `${subscriptionTier}-${sanitizeRateLimitKeyPart(quotaIdentity)}-chat-${modelQuota.modelId}`;
      const modelReservation = await reserveDurableQuota(env, {
        key: modelLimitName,
        periodKey: modelQuota.periodKey,
        limit: modelQuota.limit,
      });
      if (!modelReservation.allowed) {
        const modelRetryAfter = Math.max(1, Math.ceil((modelQuota.resetAt.getTime() - Date.now()) / 1000));
        return quotaExceededResponse({
          cors,
          tierHeaders,
          error: `Daily ${modelQuota.modelId} limit reached (${modelQuota.limit}/day). Try a different AI model.`,
          retryAfter: modelRetryAfter,
          extra: { modelCapReached: modelQuota.modelId },
        });
      }
    }

    if (auditModelQuota && env.RATE_LIMITER) {
      const auditModelLimitName = `audit-model-reservation-${subscriptionTier}-${sanitizeRateLimitKeyPart(quotaIdentity)}-${auditModelQuota.modelId}`;
      const remainingAuditModelLimit = Math.max(0, auditModelQuota.limit - auditModelCountForReservation);
      const auditModelReservation = await reserveDurableQuota(env, {
        key: auditModelLimitName,
        periodKey: auditModelQuota.periodKey,
        limit: remainingAuditModelLimit,
      });
      if (!auditModelReservation.allowed) {
        const auditModelRetryAfter = Math.max(1, Math.ceil((auditModelQuota.resetAt.getTime() - Date.now()) / 1000));
        return quotaExceededResponse({
          cors,
          tierHeaders,
          error: `Monthly ${auditModelQuota.modelId} audit limit reached (${auditModelQuota.limit}/mo). Switch AI model or wait until next month.`,
          retryAfter: auditModelRetryAfter,
          extra: { auditModelCapReached: auditModelQuota.modelId },
        });
      }
    }

    // ─── Execute Provider Call ─────────────────────────────
    try {
      // Structured audits should not stream. The app parses them as strict JSON,
      // so a complete one-shot response is more reliable than partial SSE chunks.
      const shouldStream = stream !== false && responseFormat === "text";
      const providerShouldStream = shouldStream && resolvedType !== "chat";

      let result = await handler(apiKey, {
        snapshot: effectiveSnapshot,
        systemPrompt: resolvedSystemPrompt,
        history: effectiveHistory,
        model: resolvedModel,
        stream: providerShouldStream,
        responseFormat: responseFormat || "json",
        structuredOutputVariant: effectiveContext?.variant,
        timeoutMs: providerTimeoutMs,
      });

      // Streaming: pipe raw response through
      if (providerShouldStream && result instanceof Response) {
        await insertAuditLogRow(env.DB, {
          id: auditLogId,
          provider: selectedProvider,
          model: resolvedModel,
          userId: auditUserId,
          promptTokens: 0,
          completionTokens: 0,
          parseSucceeded: false,
          hitDegradedFallback: false,
          responsePreview: "",
          confidence: "medium",
          driftWarning: false,
          driftDetails: [],
        });
        ctx.waitUntil(captureStreamAuditLog(env.DB, auditLogId, selectedProvider, result.clone()));
        trackAiUsage(ctx, env, {
          userId: auditUserId,
          feature: resolvedType,
          provider: selectedProvider,
          model: resolvedModel,
          promptTokens: budgetedRequest.estimatedTokens,
          completionTokens: 0,
          success: true,
        });

        return new Response(result.body, {
          status: 200,
          headers: buildHeaders(cors, {
            "Content-Type": "text/event-stream",
            "Cache-Control": "no-cache",
            "X-Audit-Log-ID": auditLogId,
            "X-RateLimit-Remaining": String(committedRateResult.remaining),
            "X-RateLimit-Limit": String(committedRateResult.limit),
            ...tierHeaders,
          }),
        });
      }

      let resultText = stripThoughtProcess(typeof result === "string" ? result : result?.text || "");
      let hitDegradedFallback = false;
      if (resolvedType === "chat" && !resultText.trim()) {
        workerLog(env, "warn", "chat-empty", "Provider returned an empty chat response. Retrying once before returning to the app.", {
          provider: selectedProvider,
          model: resolvedModel,
        });
        const retryResult = await handler(apiKey, {
          snapshot: effectiveSnapshot,
          systemPrompt: resolvedSystemPrompt,
          history: effectiveHistory,
          model: resolvedModel,
          stream: false,
          responseFormat: "text",
          timeoutMs: Math.min(providerTimeoutMs, 18_000),
        });
        result = retryResult;
        resultText = stripThoughtProcess(typeof retryResult === "string" ? retryResult : retryResult?.text || "");
      }
      if ((responseFormat || "json") !== "text") {
        const structuredInputIdentifier =
          effectiveContext?.archetypeId ||
          effectiveContext?.inputIdentifier ||
          effectiveContext?.scenarioId ||
          effectiveContext?.formData?.id ||
          auditLogId;
        const firstStructuredOutputEmpty = !resultText.trim();
        if (firstStructuredOutputEmpty) {
          workerLog(env, "warn", "structured-json-empty", "Structured audit provider response was empty. Retrying once before fallback.", {
            provider: selectedProvider,
            model: resolvedModel,
            inputIdentifier: structuredInputIdentifier,
          });
        }
        const coercedStructuredJson = coerceStructuredJsonResult(resultText);
        if (coercedStructuredJson) {
          resultText = coercedStructuredJson;
        } else {
          workerLog(env, "warn", "structured-json", "Provider returned invalid structured JSON after repair attempts. Retrying on worker.", {
            provider: selectedProvider,
            model: resolvedModel,
            rawLength: resultText.length,
          });
          const structuredRepairBudgetMs = Math.max(providerTimeoutMs * 2, providerTimeoutMs + 45_000);
          const retryBudgetMs = Math.max(0, structuredRepairBudgetMs - (Date.now() - requestStartedAt));
          if (retryBudgetMs < 6_000) {
            workerLog(env, "warn", "structured-json", "Skipping critical retry because request budget is nearly exhausted. Emitting deterministic structured fallback.", {
              provider: selectedProvider,
              model: resolvedModel,
              retryBudgetMs,
            });
            resultText = buildStructuredAuditFallback(effectiveContext, effectiveSnapshot);
            hitDegradedFallback = true;
          } else {
          try {
            const retryResult = await handler(apiKey, {
              snapshot: effectiveSnapshot,
              systemPrompt: buildCriticalRetryPrompt({
                computedStrategy: effectiveContext?.computedStrategy || {},
                formData: effectiveContext?.formData || {},
              }),
              history: [],
              model: resolvedModel,
              stream: false,
              responseFormat: "json",
              timeoutMs: Math.min(retryBudgetMs, providerTimeoutMs),
            });
            result = retryResult;
            const retryText = stripThoughtProcess(typeof retryResult === "string" ? retryResult : retryResult?.text || "");
            if (firstStructuredOutputEmpty && !retryText.trim()) {
              workerLog(env, "warn", "structured-json-empty", "Structured audit provider response was empty twice. Emitting deterministic fallback.", {
                provider: selectedProvider,
                model: resolvedModel,
                inputIdentifier: structuredInputIdentifier,
              });
            }
            const coercedRetryJson = coerceStructuredJsonResult(retryText);
            if (coercedRetryJson) {
              resultText = coercedRetryJson;
            } else {
              workerLog(env, "warn", "structured-json", "Critical retry also returned invalid JSON. Emitting deterministic structured fallback.", {
                provider: selectedProvider,
                model: resolvedModel,
                rawLength: retryText.length,
              });
              resultText = buildStructuredAuditFallback(effectiveContext, effectiveSnapshot);
              hitDegradedFallback = true;
            }
          } catch (retryError) {
            workerLog(env, "warn", "structured-json", "Critical retry failed. Emitting deterministic structured fallback.", {
              provider: selectedProvider,
              model: resolvedModel,
              error: redactForWorkerLogs(retryError),
            });
            resultText = buildStructuredAuditFallback(effectiveContext, effectiveSnapshot);
            hitDegradedFallback = true;
          }
          }
        }
      }
      if ((responseFormat || "json") !== "text" && resolvedType !== "chat") {
        resultText = appendAuditSavingsSection(resultText, auditSavingsSection);
      }
      if (resolvedType === "chat") {
        resultText = replaceUnsafeChatOutput(env, selectedProvider, resolvedModel, resultText, effectiveContext);
        const blockedGateChatGuard = await enforceBlockedGateChatOutput({
          env,
          handler,
          apiKey,
          effectiveSnapshot,
          resolvedSystemPrompt,
          effectiveHistory,
          resolvedModel,
          providerTimeoutMs,
          selectedProvider,
          effectiveContext,
          result,
          resultText,
        });
        result = blockedGateChatGuard.result;
        resultText = blockedGateChatGuard.resultText;
        const subscriptionSavingsGuardrailResult = enforceSubscriptionSavingsAskAiOutput(resultText, auditSavingsSection, {
          latestUserMessage: effectiveSnapshot,
          actionPacket: effectiveContext?.nativeActionPacket || null,
        });
        resultText = subscriptionSavingsGuardrailResult.text;
        emitSubscriptionSavingsAskAiGuardrailTelemetry(
          ctx,
          env,
          request,
          auditSavingsSection,
          subscriptionSavingsGuardrailResult
        );
      }
      const usage = typeof result === "string" ? buildUsage() : buildUsage(result?.usage?.promptTokens, result?.usage?.completionTokens);
      trackAiUsage(ctx, env, {
        userId: auditUserId,
        feature: resolvedType,
        provider: selectedProvider,
        model: resolvedModel,
        promptTokens: usage.promptTokens,
        completionTokens: usage.completionTokens,
        success: !hitDegradedFallback,
      });
      await insertAuditLogRow(env.DB, {
        id: auditLogId,
        provider: selectedProvider,
        model: resolvedModel,
        userId: auditUserId,
        promptTokens: usage.promptTokens,
        completionTokens: usage.completionTokens,
        parseSucceeded: false,
        hitDegradedFallback,
        responsePreview: resultText,
        confidence: hitDegradedFallback ? "low" : "medium",
        driftWarning: false,
        driftDetails: [],
      });

      if (shouldStream) {
        return buildTextStreamResponse({
          cors,
          tierHeaders,
          rateResult: committedRateResult,
          message: resultText,
          auditLogId,
          degraded: hitDegradedFallback,
        });
      }

      // Non-streaming: wrap text in JSON
      return new Response(JSON.stringify({ result: resultText }), {
        status: 200,
        headers: buildHeaders(cors, {
          "Content-Type": "application/json",
          "X-Audit-Log-ID": auditLogId,
          "X-Catalyst-Degraded": hitDegradedFallback ? "1" : "0",
          "X-RateLimit-Remaining": String(committedRateResult.remaining),
          "X-RateLimit-Limit": String(committedRateResult.limit),
          ...tierHeaders,
        }),
      });
    } catch (err) {
      workerLog(env, "error", "ai-proxy", "Provider call failed", {
        error: err,
        provider: selectedProvider,
        type: resolvedType,
      });
      if (resolvedType !== "chat" && (responseFormat || "json") !== "text") {
        const fallback = appendAuditSavingsSection(
          buildStructuredAuditFallback(effectiveContext, effectiveSnapshot),
          auditSavingsSection
        );
        await insertAuditLogRow(env.DB, {
          id: auditLogId,
          provider: selectedProvider,
          model: resolvedModel,
          userId: auditUserId,
          promptTokens: 0,
          completionTokens: 0,
          parseSucceeded: false,
          hitDegradedFallback: true,
          responsePreview: fallback,
          confidence: "low",
          driftWarning: false,
          driftDetails: [],
        });
        trackAiUsage(ctx, env, {
          userId: auditUserId,
          feature: resolvedType,
          provider: selectedProvider,
          model: resolvedModel,
          promptTokens: 0,
          completionTokens: 0,
          success: false,
        });
        return new Response(JSON.stringify({ result: fallback }), {
          status: 200,
          headers: buildHeaders(cors, {
            "Content-Type": "application/json",
            "X-Audit-Log-ID": auditLogId,
            "X-Catalyst-Degraded": "1",
            ...tierHeaders,
          }),
        });
      }
      const message = err?.name === "AbortError"
        ? "Upstream provider timed out"
        : getSafeClientError(err, "Catalyst AI is temporarily unavailable. Please try again.");
      trackAiUsage(ctx, env, {
        userId: auditUserId,
        feature: resolvedType,
        provider: selectedProvider,
        model: resolvedModel,
        promptTokens: 0,
        completionTokens: 0,
        success: false,
      });
      return new Response(JSON.stringify({ error: message }), {
        status: 502,
        headers: buildHeaders(cors, { "Content-Type": "application/json", ...tierHeaders }),
      });
    }

}
