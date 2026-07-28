import {
  getBatchCategorizationPrompt,
  getLocationCategorizationPrompt,
  getSystemPrompt,
} from "../promptBuilders.js";
import { getChatSystemPrompt } from "../chatPromptBuilders.js";
import { buildHeaders } from "./http.js";
import { sanitizeUntrustedFinancialData, sanitizeUntrustedFinancialText } from "../../../shared/untrustedFinancialData.js";
import { sanitizeAnnualFeePromptContext } from "./cardAnnualFeeSafety.js";

export const MAX_BODY_SIZE = 512_000; // 512KB max request body (rich audit prompt is now ~60KB before snapshot/history)
function buildPersonaProfile(persona) {
  if (persona === "coach") {
    return {
      name: "Coach Catalyst",
      style:
        "You are a tough-love financial coach. Be direct, no-nonsense, and strict about discipline. Don't sugarcoat bad habits. Push the user to be better.",
    };
  }
  if (persona === "nerd") {
    return {
      name: "Catalyst AI",
      style:
        "You are an absolute data nerd. Focus heavily on stats, percentages, compounding math, and optimization strategies. Explain the math clearly.",
    };
  }
  return null;
}

export function buildCriticalRetryPrompt(context = {}) {
  const computedStrategy = context.computedStrategy || null;
  const formData = context.formData || {};
  const nativeScore = computedStrategy?.auditSignals?.nativeScore?.score ?? "N/A";
  const nativeGrade = computedStrategy?.auditSignals?.nativeScore?.grade ?? "N/A";
  const rawOperationalSurplus = computedStrategy?.operationalSurplus;
  const numericOperationalSurplus = rawOperationalSurplus == null || String(rawOperationalSurplus).trim() === ""
    ? null
    : Number(rawOperationalSurplus);
  const operationalSurplus = Number.isFinite(numericOperationalSurplus)
    ? `$${numericOperationalSurplus.toFixed(2)}`
    : "unknown";
  const riskFlags = Array.isArray(computedStrategy?.auditSignals?.riskFlags)
    ? computedStrategy.auditSignals.riskFlags.join(", ")
    : "none";

  return `Return STRICT JSON ONLY. No markdown, no prose.

Required top-level keys only:
- headerCard
- healthScore
- weeklyMoves
- riskFlags

Constraints:
- headerCard.status must be GREEN, YELLOW, or RED.
- healthScore.score must be a number from 0-100.
- healthScore.grade must match the score exactly.
- weeklyMoves must be 1-3 concrete actions. If operational surplus is positive, at least one weekly move must assign dollars.
- If operational surplus is positive, the weekly moves should allocate that full amount across named destinations instead of leaving it generic.
- riskFlags must be an array of short kebab-case strings.

Native anchors:
- Native score anchor: ${nativeScore}/100 (${nativeGrade})
- Operational surplus anchor: ${operationalSurplus}
- Native risk flags: ${riskFlags}
- Snapshot date: ${formData.date || "unknown"}

Return this exact JSON shape:
{
  "headerCard": { "status": "YELLOW", "details": ["short summary"] },
  "healthScore": { "score": 72, "grade": "C-", "trend": "flat", "summary": "one sentence" },
  "weeklyMoves": ["Route $150 to the highest-priority target."],
  "riskFlags": ["example-flag"]
}`;
}

function buildNegotiationPrompt(context = {}) {
  const merchant = context.merchant || "the provider";
  const amount = context.amount || 0;
  const tactic = context.tactic || "ask for a retention or loyalty discount";
  return `You are a practical consumer advocate who writes calm, high-probability retention and billing negotiation scripts.

The user wants to negotiate their $${amount}/month bill with ${merchant}.
The proven winning tactic for ${merchant} is: "${tactic}"

Generate a concise phone/chat script in markdown with these exact sections:

## 📞 Before You Call
- The exact phone number or chat URL (if widely known) for ${merchant}.
- A likely menu path to reach billing, loyalty, or retention if widely known. If not known, say so plainly.
- Have a competitor's current rate ready as your anchor when relevant. If a realistic competitor is unclear, say to reference a lower market rate instead of inventing one.

## 🗣️ Opening Line
Give them a natural opening line for the first 15 seconds. It should usually establish: (1) loyalty or tenure if helpful, (2) price pressure or a competing offer if relevant, and (3) that they are considering cancellation unless the price improves.

## 💰 The Ask
State a realistic target price or discount range to ask for. Use the competitor rate as anchor when known. Example: "I'd like to stay, but I need my bill closer to $X/month to justify keeping the service."

## 🛡️ If They Say No
Provide 3 escalation responses:
1. A firmness response ("I understand, but I'll need to proceed with cancellation then.")
2. A supervisor request ("Can you connect me to someone authorized to offer loyalty pricing?")
3. A callback play ("I'll call back tomorrow — please note my cancellation request on my account.")

## ⚡ Pro Tips
- Best times to call (Tue-Thu morning = shorter hold, better offers).
- If the first offer is weak, counter once with a specific lower target.
- If offered a "temporary" discount, ask for the duration in writing/confirmation number.

RULES: Be practical, confident, and accurate. Give usable words to say, but do not fabricate phone trees, market pricing, or company policies. Do NOT discuss budgeting, tracking, or financial planning — ONLY the negotiation script. Format with clear headers and bold key phrases.`;
}

export function buildSystemPrompt(type, context = {}, resolvedProvider = "gemini", latestUserMessage = "") {
  const variant = context?.variant || "default";

  if (variant === "location-categorization") {
    return getLocationCategorizationPrompt();
  }
  if (variant === "batch-categorization") {
    return getBatchCategorizationPrompt();
  }
  if (type === "audit" && variant === "critical-retry") {
    return buildCriticalRetryPrompt(context);
  }
  if (type === "chat" && variant === "negotiation-script") {
    return buildNegotiationPrompt(context);
  }
  if (type === "chat") {
    return getChatSystemPrompt(
      context.current || null,
      context.financialConfig || {},
      context.cards || [],
      context.renewals || [],
      context.history || [],
      buildPersonaProfile(context.persona),
      context.personalRules || "",
      context.computedStrategy || null,
      context.trendContext || null,
      context.providerId || resolvedProvider,
      context.memoryBlock || "",
      context.decisionRecommendations || [],
      context.chatInputRisk || null,
      context.budgetContext || null,
      context.financialBrief && context.rewardDecisionContext
        ? { ...context.financialBrief, rewards: context.rewardDecisionContext }
        : context.financialBrief || null,
      latestUserMessage,
      variant,
      context.nativeActionPacket || null
    );
  }
  return getSystemPrompt(
    context.providerId || resolvedProvider,
    context.financialConfig || {},
    context.cards || [],
    context.renewals || [],
    context.personalRules || "",
    context.trendContext || null,
    context.persona || null,
    context.computedStrategy || null,
    context.chatContext || null,
    context.memoryBlock || "",
    context
  );
}

function stripUnverifiedSubscriptionSavingsCatalogs(value) {
  if (Array.isArray(value)) {
    return value.map(stripUnverifiedSubscriptionSavingsCatalogs);
  }
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => key !== "subscriptionSavingsProviderCatalog")
      .map(([key, nestedValue]) => [key, stripUnverifiedSubscriptionSavingsCatalogs(nestedValue)])
  );
}

const ALLOWED_AUDIT_REQUEST_TYPES = new Set(["audit", "chat"]);
const ALLOWED_AUDIT_CONTEXT_KEYS = new Set([
  "activitySignals",
  "amount",
  "archetypeId",
  "budgetContext",
  "cards",
  "chatContext",
  "chatFeedbackGuidance",
  "chatInputRisk",
  "clientDetectedSubscriptions",
  "compactState",
  "computedStrategy",
  "current",
  "decisionRecommendations",
  "decisionSnapshot",
  "detectedSubscriptions",
  "deterministicScenarios",
  "feedbackRevisionRequest",
  "financialBrief",
  "financialConfig",
  "formData",
  "history",
  "inputIdentifier",
  "aiConsent",
  "manualRenewals",
  "manualTransactions",
  "memoryBlock",
  "merchant",
  "nativeActionPacket",
  "parsed",
  "persona",
  "personalRules",
  "plaidTransactions",
  "providerId",
  "renewals",
  "rewardDecisionContext",
  "scenarioId",
  "subscriptionActivitySignals",
  "tactic",
  "transactions",
  "trendContext",
  "usageSignals",
  "variant",
]);
const ALLOWED_AUDIT_CONTEXT_VARIANTS = new Set([
  "default",
  "location-categorization",
  "batch-categorization",
  "critical-retry",
  "negotiation-script",
  "feedback-revision",
]);
const AUDIT_CONTEXT_VARIANT_TYPES = {
  "location-categorization": new Set(["chat"]),
  "batch-categorization": new Set(["chat"]),
  "critical-retry": new Set(["audit"]),
  "negotiation-script": new Set(["chat"]),
  "feedback-revision": new Set(["chat"]),
};

export function normalizeAuditRequestType(value, fallbackType) {
  const normalized = String(value || fallbackType || "audit").trim().toLowerCase();
  return ALLOWED_AUDIT_REQUEST_TYPES.has(normalized) ? normalized : "";
}

export function normalizeAuditContext(rawContext, resolvedType) {
  if (rawContext == null) return { ok: true, context: {} };
  if (typeof rawContext !== "object" || Array.isArray(rawContext)) {
    return { ok: false, error: "invalid_context" };
  }

  const context = {};
  for (const [key, value] of Object.entries(rawContext)) {
    if (ALLOWED_AUDIT_CONTEXT_KEYS.has(key)) {
      if (key === "personalRules" || key === "memoryBlock") {
        context[key] = sanitizeUntrustedFinancialText(value, {
          maxLength: key === "memoryBlock" ? 6000 : 4500,
          preserveNewlines: true,
        });
      } else if (key === "aiConsent") {
        context[key] = value === true;
      } else if (["providerId", "variant", "persona"].includes(key)) {
        context[key] = value;
      } else {
        context[key] = stripUnverifiedSubscriptionSavingsCatalogs(
          sanitizeUntrustedFinancialData(value, {
            maxStringLength: 700,
            maxArrayLength: 120,
            maxObjectKeys: 140,
          })
        );
      }
    }
  }

  const variant = String(context.variant || "default").trim() || "default";
  if (!ALLOWED_AUDIT_CONTEXT_VARIANTS.has(variant)) {
    return { ok: false, error: "invalid_context_variant" };
  }
  const allowedTypes = AUDIT_CONTEXT_VARIANT_TYPES[variant];
  if (allowedTypes && !allowedTypes.has(resolvedType)) {
    return { ok: false, error: "context_variant_type_mismatch" };
  }
  context.variant = variant;

  return {
    ok: true,
    context: sanitizeAnnualFeePromptContext(
      context,
      context?.financialConfig?.currencyCode
        ?? context?.financialBrief?.currencyCode
        ?? "USD"
    ),
  };
}

export function canUseClientSystemPrompt(request, env = {}) {
  if (String(env.NODE_ENV || "").toLowerCase() === "test") return true;
  const expectedSecret = String(env.INTERNAL_PROMPT_BYPASS_SECRET || "").trim();
  if (!expectedSecret) return false;
  if (request.headers.get("X-Catalyst-Internal-Prompt") !== "1") return false;
  return request.headers.get("X-Catalyst-Internal-Prompt-Secret") === expectedSecret;
}

export function buildBlockedChatResponse({ cors, tierHeaders, rateResult, stream, responseFormat, message }) {
  if (stream !== false && responseFormat === "text") {
    return buildTextStreamResponse({
      cors,
      tierHeaders,
      rateResult,
      message,
    });
  }

  return new Response(JSON.stringify({ result: message }), {
    status: 200,
    headers: buildHeaders(cors, {
      "Content-Type": "application/json",
      "X-RateLimit-Remaining": String(rateResult.remaining),
      "X-RateLimit-Limit": String(rateResult.limit),
      ...tierHeaders,
    }),
  });
}

export function buildChatSafetyReviewText(snapshot, context = {}) {
  const feedbackRevision = context?.feedbackRevisionRequest || {};
  return [
    typeof snapshot === "string" ? snapshot : "",
    typeof feedbackRevision?.originalQuestion === "string" ? feedbackRevision.originalQuestion : "",
    typeof feedbackRevision?.instruction === "string" ? feedbackRevision.instruction : "",
    typeof context?.chatFeedbackGuidance === "string" ? context.chatFeedbackGuidance : "",
  ].filter(Boolean).join("\n").slice(0, 6000);
}

export function buildTextStreamResponse({ cors, tierHeaders, rateResult, message, auditLogId = null, degraded = false }) {
  const encoder = new TextEncoder();
  const body = new ReadableStream({
    start(controller) {
      controller.enqueue(
        encoder.encode(`data: ${JSON.stringify({ choices: [{ delta: { content: message } }] })}\n\n`)
      );
      controller.enqueue(encoder.encode("data: [DONE]\n\n"));
      controller.close();
    },
  });

  return new Response(body, {
    status: 200,
    headers: buildHeaders(cors, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      ...(auditLogId ? { "X-Audit-Log-ID": auditLogId } : {}),
      ...(degraded ? { "X-Catalyst-Degraded": "1" } : {}),
      "X-RateLimit-Remaining": String(rateResult.remaining),
      "X-RateLimit-Limit": String(rateResult.limit),
      ...tierHeaders,
    }),
  });
}
