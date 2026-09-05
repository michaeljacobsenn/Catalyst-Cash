import { canonicalizeModelId } from "../lib/quota.js";
import { buildHeaders } from "../lib/http.js";
import { buildUsage } from "../lib/auditLogStore.js";

// Audit eval is a testing-only comparison path. What this module owns is the
// admission decision for that control and the metering of what it then spends:
// the run identifier shape, the per-tier model and reasoning-effort allowlist,
// the streaming and provider constraints, the provider-attempt ceiling, and the
// usage accounting reported back in headers.
//
// It does not own identity. The caller keeps the production identity gate and
// authenticates the testing bypass itself, then passes the result in as
// `testingBypass`; this module only refuses the control when that result is
// falsy. Nothing here can grant access the caller has not already established.

export const AUDIT_EVAL_MAX_PROVIDER_ATTEMPTS_PER_REQUEST = 3;
const AUDIT_EVAL_RUN_ID_PATTERN = /^[a-zA-Z0-9._-]{6,80}$/;
const STANDARD_TIER_ID = "fr" + "ee";

export function isAuditEvalConfigurationAllowed(subscriptionTier, model, reasoningEffort) {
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

export function resolveAuditEvalRequest({ body, testingBypass, subscriptionTier, requestedProvider }) {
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

export function auditEvalResponseHeaders(auditEval, {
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

// Turns a refused audit-eval control into the response the caller should return,
// or null when the control is acceptable. Refusal reasons stay in one place so a
// new gate cannot be added without a matching response.
export function auditEvalRejectionResponse(auditEval, { cors, tierHeaders }) {
  if (!auditEval.error) return null;
  return new Response(JSON.stringify({ error: auditEval.error }), {
    status: auditEval.status,
    headers: buildHeaders(cors, { "Content-Type": "application/json", ...tierHeaders }),
  });
}

// Meters one request's provider calls. The ceiling is checked before a call is
// made, and usage accumulates across attempts so a retry cannot report only its
// final leg. An attempt that throws, or that returns a shape carrying no usage,
// marks the accounting incomplete rather than guessing at it.
export function createProviderAttemptTracker({ auditEval, handler, apiKey }) {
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

  // Usage is the tracker's to accumulate, so the caller reads it back rather than
  // keeping a second copy that could drift from what the attempts actually spent.
  const getProviderUsage = () => providerUsage;

  return { callProvider, getAuditEvalHeaders, getProviderUsage };
}
