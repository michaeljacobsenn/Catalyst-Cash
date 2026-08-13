import {
  analyzeServerChatInputRisk,
  analyzeServerChatTopicRisk,
  buildServerPromptInjectionRefusal,
  buildServerTopicRiskRefusal,
} from "../chatSafety.js";
import {
  FREE_MODEL_ID,
  canonicalizeModelId,
} from "../lib/quota.js";
import { buildHeaders } from "../lib/http.js";
import {
  checkAiUsageAbuseGuard,
  commitRateLimitSet,
  isProductionRuntime,
  peekRateLimit,
  peekSecondaryAuditRateLimits,
  peekUtilityRateLimit,
  reserveRateLimitSet,
  sanitizeRateLimitKeyPart,
} from "../lib/aiQuota.js";
import {
  enforcePromptBudget,
  getAuditStructuredModel,
  getDefaultModelForTier,
  getProviderTimeoutMs,
  isModelAllowedForTier,
  isSonnetTreatmentModel,
  logPromptProfile,
  resolveSonnetExperimentAssignment,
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
import { forwardToAmplitude } from "../lib/amplitude.js";

function getRequestedStructuredAuditModel(model, tier, env) {
  const requestedModel = canonicalizeModelId(model || "");
  if (!requestedModel) return null;
  // Keep explicit structured-audit models tied to the central tier allowlist
  // so only models approved for billing and quality can reach a provider.
  return isModelAllowedForTier(requestedModel, tier, env) ? requestedModel : null;
}

const AUDIT_EVAL_MAX_PROVIDER_ATTEMPTS_PER_REQUEST = 3;
const AUDIT_EVAL_RUN_ID_PATTERN = /^[a-zA-Z0-9._-]{6,80}$/;
const STANDARD_TIER_ID = "fr" + "ee";

function isAuditEvalConfigurationAllowed(subscriptionTier, model, reasoningEffort) {
  if (subscriptionTier === STANDARD_TIER_ID) {
    return (
      model === "gpt-5.4-nano" && reasoningEffort === "low"
      || model === "gpt-5.6-luna" && (reasoningEffort === "low" || reasoningEffort === "none")
    );
  }
  if (subscriptionTier === "pro") {
    return (
      model === "gpt-5.4-mini" && reasoningEffort === "low"
      || model === "gpt-5.6-terra" && (reasoningEffort === "low" || reasoningEffort === "none")
    );
  }
  return false;
}

function resolveAuditEvalRequest({ body, testingBypass, subscriptionTier, requestedProvider }) {
  if (body?.auditEval == null) return { active: false };
  if (!body.auditEval || typeof body.auditEval !== "object" || Array.isArray(body.auditEval)) {
    return { active: false, status: 400, error: "Invalid audit eval control." };
  }
  if (!testingBypass) {
    return { active: false, status: 403, error: "Authenticated testing bypass missing for audit eval." };
  }
  if (requestedProvider !== "openai") {
    return { active: false, status: 400, error: "Invalid audit eval provider." };
  }
  const runId = String(body.auditEval.runId || "").trim();
  if (!AUDIT_EVAL_RUN_ID_PATTERN.test(runId)) {
    return { active: false, status: 400, error: "Audit eval run ID must contain 6-80 safe characters." };
  }
  const model = canonicalizeModelId(body.model || "");
  const reasoningEffort = String(body.reasoningEffort || "").trim().toLowerCase();
  if (!isAuditEvalConfigurationAllowed(subscriptionTier, model, reasoningEffort)) {
    return { active: false, status: 400, error: "Invalid audit eval comparison configuration." };
  }
  const maxProviderAttempts = Number(body.auditEval.maxProviderAttempts);
  if (
    !Number.isInteger(maxProviderAttempts) ||
    maxProviderAttempts < 1 ||
    maxProviderAttempts > AUDIT_EVAL_MAX_PROVIDER_ATTEMPTS_PER_REQUEST
  ) {
    return {
      active: false,
      status: 400,
      error: `Audit eval maxProviderAttempts must be an integer from 1 to ${AUDIT_EVAL_MAX_PROVIDER_ATTEMPTS_PER_REQUEST}.`,
    };
  }
  if (body.stream !== false) {
    return { active: false, status: 400, error: "Invalid streaming mode for audit eval." };
  }
  return {
    active: true,
    runId,
    model,
    reasoningEffort,
    maxProviderAttempts,
  };
}

function auditEvalResponseHeaders(auditEval, {
  providerAttempts,
  usage,
  usageComplete,
  transport,
}) {
  if (!auditEval.active) return {};
  const headers = {
    "X-Audit-Eval-Run-ID": auditEval.runId,
    "X-Audit-Eval-Requested-Model": auditEval.model,
    "X-Audit-Eval-Requested-Reasoning-Effort": auditEval.reasoningEffort,
    "X-Audit-Eval-Provider-Attempts": String(providerAttempts),
    "X-Audit-Eval-Max-Provider-Attempts": String(auditEval.maxProviderAttempts),
    "X-Audit-Eval-Usage-Complete": usageComplete ? "1" : "0",
  };
  if (transport?.providerModel) headers["X-Audit-Eval-Provider-Model"] = String(transport.providerModel);
  if (transport?.reasoningEffort) {
    headers["X-Audit-Eval-Applied-Reasoning-Effort"] = String(transport.reasoningEffort);
  }
  if (usageComplete) {
    headers["X-Audit-Eval-Prompt-Tokens"] = String(usage.promptTokens);
    headers["X-Audit-Eval-Completion-Tokens"] = String(usage.completionTokens);
    headers["X-Audit-Eval-Cached-Prompt-Tokens"] = String(usage.cachedPromptTokens);
  }
  return headers;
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

const UTILITY_CATEGORIZATION_VARIANTS = new Set(["location-categorization", "batch-categorization"]);

function isUtilityCategorizationContext(context = {}, resolvedType = "") {
  return resolvedType === "chat" && UTILITY_CATEGORIZATION_VARIANTS.has(String(context?.variant || ""));
}

function emitAiUsageTelemetry({
  env,
  ctx,
  request,
  event,
  tier,
  provider,
  model,
  variant,
  structured,
  experimentArm,
  degraded,
}) {
  const context = {
    tier,
    environment: isProductionRuntime(env) ? "production" : "development",
    is_internal: !isProductionRuntime(env),
  };
  if (provider) context.provider = provider;
  if (model) context.model = model;
  if (variant) context.variant = variant;
  if (structured !== undefined) context.structured = Boolean(structured);
  if (experimentArm) context.sonnet_experiment_arm = experimentArm;
  if (degraded !== undefined) context.degraded = Boolean(degraded);

  forwardToAmplitude(
    env,
    ctx,
    {
      event,
      type: "funnel",
      deviceId: String(request.headers.get("X-Device-ID") || "unknown").slice(0, 100),
      timestamp: new Date().toISOString(),
      context,
    },
    workerLog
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
          "daily-ai-token-cap",
        ],
      });
    }

    const { snapshot, systemPrompt: rawSystemPrompt, context, type, history, model, stream, provider, responseFormat } = body;
    const resolvedType = normalizeAuditRequestType(type, isChat ? "chat" : "audit");
    const promptCacheKey = requestActor?.actorId ? `${resolvedType}:${auditUserId}` : undefined;

    if (!resolvedType) {
      return new Response(JSON.stringify({ error: "Invalid audit request type" }), {
        status: 400,
        headers: buildHeaders(cors, { "Content-Type": "application/json", ...tierHeaders }),
      });
    }

    const normalizedContext = normalizeAuditContext(context || {}, resolvedType);
    if (!normalizedContext.ok) {
      return new Response(JSON.stringify({ error: normalizedContext.error }), {
        status: 400,
        headers: buildHeaders(cors, { "Content-Type": "application/json", ...tierHeaders }),
      });
    }
    const isUtilityCategorization = isUtilityCategorizationContext(normalizedContext.context, resolvedType);

    const rateResult = quotaBypass
      ? {
          allowed: true,
          remaining: Number.MAX_SAFE_INTEGER,
          limit: Number.MAX_SAFE_INTEGER,
          retryAfter: 0,
          count: 0,
          key: `${testingBypass ? "testing" : "unlimited"}-${sanitizeRateLimitKeyPart(quotaIdentity)}-${isUtilityCategorization ? "utility" : isChat ? "chat" : "audit"}`,
          periodKey: testingBypass ? "testing" : "unlimited",
        }
      : isUtilityCategorization
        ? await peekUtilityRateLimit(quotaIdentity, subscriptionTier, env)
        : await peekRateLimit(quotaIdentity, subscriptionTier, isChat, env);
    if (!quotaBypass && !rateResult.allowed) {
      const limitName = isUtilityCategorization ? "utility categorization requests" : isChat ? "chats" : "audits";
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
          isUtility: isUtilityCategorization,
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
    const auditEval = resolveAuditEvalRequest({
      body,
      testingBypass,
      subscriptionTier,
      requestedProvider,
    });
    if (auditEval.error) {
      return new Response(JSON.stringify({ error: auditEval.error }), {
        status: auditEval.status,
        headers: buildHeaders(cors, { "Content-Type": "application/json", ...tierHeaders }),
      });
    }
    const isStructuredAuditRequest = resolvedType !== "chat" && (responseFormat || "json") !== "text";
    const sonnetExperiment = resolveSonnetExperimentAssignment({
      env,
      actorId: requestActor?.actorId,
      revenueCatAppUserId: requestActor?.revenueCatAppUserId || request.headers.get("X-RC-App-User-ID"),
      tier: subscriptionTier,
      isStructuredAuditRequest,
      isUtilityCategorization,
    });
    const configuredStructuredAuditModel =
      subscriptionTier === "pro" && isStructuredAuditRequest
        ? getAuditStructuredModel(env, subscriptionTier)
        : null;
    const requestedStructuredAuditModel =
      subscriptionTier === "pro" && isStructuredAuditRequest
        ? getRequestedStructuredAuditModel(model, subscriptionTier, env)
        : null;
    const selectedStructuredAuditModel = requestedStructuredAuditModel || configuredStructuredAuditModel;
    let selectedProvider = requestedProvider;
    const explicitlyRequestedModel = model ? canonicalizeModelId(model) : null;
    const explicitlyRequestedSonnetModel =
      explicitlyRequestedModel && isSonnetTreatmentModel(explicitlyRequestedModel, env);
    const explicitModelAllowedForPath =
      !explicitlyRequestedSonnetModel || sonnetExperiment.eligible;
    if (
      !auditEval.active &&
      !isUtilityCategorization &&
      subscriptionTier === "pro" &&
      explicitlyRequestedModel &&
      (!isModelAllowedForTier(explicitlyRequestedModel, subscriptionTier, env) || !explicitModelAllowedForPath)
    ) {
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
    let resolvedModel = auditEval.active
      ? auditEval.model
      : isUtilityCategorization
        ? FREE_MODEL_ID
        : isStructuredAuditRequest
          ? (selectedStructuredAuditModel || getAuditStructuredModel(env, subscriptionTier))
          : canonicalizeModelId(model || getDefaultModelForTier(selectedProvider, subscriptionTier, env));
    if (!auditEval.active && !explicitlyRequestedModel && sonnetExperiment.arm === "treatment") {
      selectedProvider = "anthropic";
      resolvedModel = sonnetExperiment.treatmentModel;
    } else if (isSonnetTreatmentModel(resolvedModel, env) && sonnetExperiment.eligible) {
      selectedProvider = "anthropic";
    }
    if (auditEval.active || isUtilityCategorization || resolvedModel.startsWith("gpt") || resolvedModel.startsWith("o")) {
      selectedProvider = "openai";
    }
    if (!auditEval.active && subscriptionTier !== "pro") {
      selectedProvider = "openai";
      resolvedModel = FREE_MODEL_ID;
    }
    if (!auditEval.active && !isUtilityCategorization && !isModelAllowedForTier(resolvedModel, subscriptionTier, env)) {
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
    const sonnetExperimentArm = sonnetExperiment.eligible
      ? isSonnetTreatmentModel(resolvedModel, env)
        ? "treatment"
        : "control"
      : null;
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
      !auditEval.active &&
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

    // ─── Execute Provider Call ─────────────────────────────
    let providerAttempts = 0;
    let providerUsage = buildUsage();
    let providerUsageComplete = true;
    let providerTransport = null;
    const callProvider = async (args) => {
      if (auditEval.active && providerAttempts >= auditEval.maxProviderAttempts) {
        const error = new Error("Audit eval provider-attempt ceiling reached.");
        error.code = "AUDIT_EVAL_PROVIDER_ATTEMPT_LIMIT";
        throw error;
      }
      providerAttempts += 1;
      try {
        const attemptResult = await handler(apiKey, {
          ...args,
          ...(auditEval.active ? { reasoningEffort: auditEval.reasoningEffort } : {}),
        });
        if (
          attemptResult instanceof Response ||
          typeof attemptResult === "string" ||
          !attemptResult?.usage
        ) {
          providerUsageComplete = false;
        } else {
          providerUsage = buildUsage(
            providerUsage.promptTokens + Number(attemptResult.usage.promptTokens || 0),
            providerUsage.completionTokens + Number(attemptResult.usage.completionTokens || 0),
            providerUsage.cachedPromptTokens + Number(attemptResult.usage.cachedPromptTokens || 0)
          );
        }
        if (attemptResult?.transport) providerTransport = attemptResult.transport;
        return attemptResult;
      } catch (error) {
        providerUsageComplete = false;
        throw error;
      }
    };
    const getAuditEvalHeaders = () => auditEvalResponseHeaders(auditEval, {
      providerAttempts,
      usage: providerUsage,
      usageComplete: providerUsageComplete,
      transport: providerTransport,
    });

    try {
      // Structured audits should not stream. The app parses them as strict JSON,
      // so a complete one-shot response is more reliable than partial SSE chunks.
      const shouldStream = stream !== false && responseFormat === "text";
      const providerShouldStream = shouldStream && resolvedType !== "chat";

      let result = await callProvider({
        snapshot: effectiveSnapshot,
        systemPrompt: resolvedSystemPrompt,
        history: effectiveHistory,
        model: resolvedModel,
        stream: providerShouldStream,
        responseFormat: responseFormat || "json",
        structuredOutputVariant: effectiveContext?.variant,
        promptCacheKey,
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
        ctx.waitUntil(
          captureStreamAuditLog(env.DB, auditLogId, selectedProvider, result.clone()).then((usage) =>
            trackAiUsage(null, env, {
              userId: auditUserId,
              feature: resolvedType,
              provider: selectedProvider,
              model: resolvedModel,
              promptTokens: usage.promptTokens || budgetedRequest.estimatedTokens,
              completionTokens: usage.completionTokens,
              cachedPromptTokens: usage.cachedPromptTokens,
              success: true,
            })
          )
        );
        emitAiUsageTelemetry({
          env,
          ctx,
          request,
          event: isUtilityCategorization ? "utility_categorization_used" : resolvedType === "chat" ? "chat_sent" : "audit_run",
          tier: subscriptionTier,
          provider: selectedProvider,
          model: isUtilityCategorization ? null : resolvedModel,
          variant: resolvedType === "chat" ? effectiveContext?.variant || "default" : undefined,
          structured: resolvedType === "chat" ? undefined : isStructuredAuditRequest,
          experimentArm: sonnetExperimentArm,
          degraded: false,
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
        const retryResult = await callProvider({
          snapshot: effectiveSnapshot,
          systemPrompt: resolvedSystemPrompt,
          history: effectiveHistory,
          model: resolvedModel,
          stream: false,
          responseFormat: "text",
          promptCacheKey,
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
            const retryResult = await callProvider({
              snapshot: effectiveSnapshot,
              systemPrompt: buildCriticalRetryPrompt({
                computedStrategy: effectiveContext?.computedStrategy || {},
                formData: effectiveContext?.formData || {},
              }),
              history: [],
              model: resolvedModel,
              stream: false,
              responseFormat: "json",
              promptCacheKey,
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
          handler: (_ignoredApiKey, args) => callProvider(args),
          apiKey,
          effectiveSnapshot,
          resolvedSystemPrompt,
          effectiveHistory,
          resolvedModel,
          providerTimeoutMs,
          selectedProvider,
          promptCacheKey,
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
      const usage = providerUsage;
      trackAiUsage(ctx, env, {
        userId: auditUserId,
        feature: resolvedType,
        provider: selectedProvider,
        model: resolvedModel,
        promptTokens: usage.promptTokens,
        completionTokens: usage.completionTokens,
        cachedPromptTokens: usage.cachedPromptTokens,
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
      emitAiUsageTelemetry({
        env,
        ctx,
        request,
        event: isUtilityCategorization ? "utility_categorization_used" : resolvedType === "chat" ? "chat_sent" : "audit_run",
        tier: subscriptionTier,
        provider: selectedProvider,
        model: isUtilityCategorization ? null : resolvedModel,
        variant: resolvedType === "chat" ? effectiveContext?.variant || "default" : undefined,
        structured: resolvedType === "chat" ? undefined : isStructuredAuditRequest,
        experimentArm: sonnetExperimentArm,
        degraded: hitDegradedFallback,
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
          ...getAuditEvalHeaders(),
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
          cachedPromptTokens: 0,
          success: false,
        });
        return new Response(JSON.stringify({ result: fallback }), {
          status: 200,
          headers: buildHeaders(cors, {
            "Content-Type": "application/json",
            "X-Audit-Log-ID": auditLogId,
            "X-Catalyst-Degraded": "1",
            ...getAuditEvalHeaders(),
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
        cachedPromptTokens: 0,
        success: false,
      });
      return new Response(JSON.stringify({ error: message }), {
        status: 502,
        headers: buildHeaders(cors, {
          "Content-Type": "application/json",
          ...getAuditEvalHeaders(),
          ...tierHeaders,
        }),
      });
    }

}
