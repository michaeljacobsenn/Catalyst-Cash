import { redactForWorkerLogs, workerLog } from "./observability.js";
import {
  SUBSCRIPTION_SAVINGS_ASKAI_GUARDRAIL_EVENT_NAME,
  buildSubscriptionSavingsShadowTelemetry,
  runSubscriptionSavingsEngineV1,
  SUBSCRIPTION_SAVINGS_SHADOW_EVENT_NAME,
  validateAuditSavingsSection,
} from "./subscriptionSavingsFoundation.js";

function isSubscriptionSavingsIntegrationEnabled(config, surface) {
  if (!config?.featureFlags || !config?.killSwitches) return false;
  const surfaceFlag = surface === "chat" ? "askAiSubscriptionSavings" : "auditSavingsSection";
  const surfaceKill = surface === "chat" ? "askAi" : "auditSavingsSection";
  return Boolean(
    config.featureFlags.engine === true &&
      config.featureFlags.detector === true &&
      config.featureFlags.rulesEngine === true &&
      config.featureFlags.shadowMode !== true &&
      config.featureFlags[surfaceFlag] === true &&
      config.killSwitches.allSubscriptionSavings !== true &&
      config.killSwitches.backendEngine !== true &&
      config.killSwitches[surfaceKill] !== true &&
      config.killSwitches.plaidCalls === true &&
      config.killSwitches.autoCancel === true
  );
}

function isSubscriptionSavingsShadowEnabled(config) {
  if (!config?.featureFlags || !config?.killSwitches) return false;
  return Boolean(
    config.featureFlags.engine === true &&
      config.featureFlags.detector === true &&
      config.featureFlags.rulesEngine === true &&
      config.featureFlags.shadowMode === true &&
      config.killSwitches.allSubscriptionSavings !== true &&
      config.killSwitches.backendEngine !== true &&
      config.killSwitches.shadowMode !== true &&
      config.killSwitches.plaidCalls === true &&
      config.killSwitches.autoCancel === true
  );
}

function extractSubscriptionSavingsTransactions(context = {}) {
  const brief = context?.financialBrief || {};
  const ledger = brief?.ledger || {};
  const sources = [
    context.transactions,
    context.plaidTransactions,
    context.manualTransactions,
    ledger.transactions,
    ledger.recent,
    brief.transactions,
  ];
  return sources.flatMap((source) => Array.isArray(source) ? source : []);
}

function extractSubscriptionSavingsRenewals(context = {}) {
  const briefRenewals = context?.financialBrief?.renewals;
  const renewalItems = Array.isArray(briefRenewals?.items) ? briefRenewals.items : [];
  return [
    ...(Array.isArray(context.renewals) ? context.renewals : []),
    ...(Array.isArray(context.manualRenewals) ? context.manualRenewals : []),
    ...renewalItems,
  ];
}

function extractClientDetectedSubscriptions(context = {}) {
  const brief = context?.financialBrief || {};
  const candidates = [
    context.clientDetectedSubscriptions,
    context.detectedSubscriptions,
    brief.clientDetectedSubscriptions,
    brief.detectedSubscriptions,
    brief.subscriptions,
    brief.renewals?.detectedSubscriptions,
  ];
  return candidates.flatMap((source) => Array.isArray(source) ? source : []);
}

function extractSubscriptionActivitySignals(context = {}) {
  const brief = context?.financialBrief || {};
  const signals = [
    context.activitySignals,
    context.usageSignals,
    context.subscriptionActivitySignals,
    brief.activitySignals,
    brief.usageSignals,
    brief.subscriptionActivitySignals,
  ];
  return signals.flatMap((source) => Array.isArray(source) ? source : []);
}

function runSubscriptionSavingsForContext(context = {}, config = null) {
  const section = runSubscriptionSavingsEngineV1({
    transactions: extractSubscriptionSavingsTransactions(context),
    renewals: extractSubscriptionSavingsRenewals(context),
    clientDetectedSubscriptions: extractClientDetectedSubscriptions(context),
    activitySignals: extractSubscriptionActivitySignals(context),
    providerCatalog: context.subscriptionSavingsProviderCatalog,
  }, { config });
  return validateAuditSavingsSection(section).valid ? section : null;
}

export function buildAuditSavingsSectionForContext(context = {}, config = null, surface = "audit") {
  if (!isSubscriptionSavingsIntegrationEnabled(config, surface)) return null;
  const section = runSubscriptionSavingsForContext(context, config);
  if (!section) return null;
  const hasItems = Array.isArray(section.items) && section.items.length > 0;
  const hasSignals = ["priceHikes", "zombieCandidates", "trialConversions"].some(
    (field) => Array.isArray(section.signals?.[field]) && section.signals[field].length > 0
  );
  return hasItems || hasSignals ? section : null;
}

export function buildSubscriptionSavingsShadowSectionForContext(context = {}, config = null) {
  if (!isSubscriptionSavingsShadowEnabled(config)) return null;
  return runSubscriptionSavingsForContext(context, config);
}

export function emitSubscriptionSavingsShadowTelemetry(ctx, env, request, section = null) {
  if (!section || !env?.DB) return;
  const task = (async () => {
    const telemetry = buildSubscriptionSavingsShadowTelemetry(section, { surfaced: 0 });
    const deviceId = String(request.headers.get("X-Device-ID") || "unknown").slice(0, 100);
    await env.DB.prepare(
      `INSERT INTO telemetry_events (event_name, event_type, device_id, created_at, context_json)
       VALUES (?, ?, ?, ?, ?)`
    ).bind(
      SUBSCRIPTION_SAVINGS_SHADOW_EVENT_NAME,
      "funnel",
      deviceId,
      new Date().toISOString(),
      JSON.stringify(telemetry)
    ).run();
  })().catch((error) => {
    workerLog(env, "warn", "subscription-savings", "Shadow telemetry write failed", {
      error: redactForWorkerLogs(error),
    });
  });

  if (ctx?.waitUntil) ctx.waitUntil(task);
  else void task;
}

export function emitSubscriptionSavingsMergeConflictTelemetry(ctx, env, request, section = null) {
  const conflicts = Array.isArray(section?.signals?.mergeConflicts) ? section.signals.mergeConflicts : [];
  if (!conflicts.length) return;
  workerLog(env, "debug", "subscription-savings", "Backend/client subscription merge conflicts detected", {
    count: conflicts.length,
    conflicts: conflicts.map((conflict) => ({
      canonicalMerchantKey: conflict.canonicalMerchantKey,
      conflicts: conflict.conflicts,
      resolution: conflict.resolution,
    })),
  });
  if (!env?.DB) return;
  const task = (async () => {
    const deviceId = String(request.headers.get("X-Device-ID") || "unknown").slice(0, 100);
    await env.DB.prepare(
      `INSERT INTO telemetry_events (event_name, event_type, device_id, created_at, context_json)
       VALUES (?, ?, ?, ?, ?)`
    ).bind(
      "subscription_savings_merge_conflict",
      "debug",
      deviceId,
      new Date().toISOString(),
      JSON.stringify({
        schemaVersion: section.schemaVersion || 1,
        count: conflicts.length,
        conflicts: conflicts.map((conflict) => ({
          canonicalMerchantKey: conflict.canonicalMerchantKey,
          conflicts: conflict.conflicts,
          backend: conflict.backend,
          client: conflict.client,
          resolution: conflict.resolution,
        })),
      })
    ).run();
  })().catch((error) => {
    workerLog(env, "warn", "subscription-savings", "Merge-conflict telemetry write failed", {
      error: redactForWorkerLogs(error),
    });
  });
  if (ctx?.waitUntil) ctx.waitUntil(task);
  else void task;
}

function normalizeSubscriptionSavingsText(value) {
  return String(value || "").toLowerCase();
}

function getSubscriptionSavingsItems(section = null) {
  return Array.isArray(section?.items) ? section.items : [];
}

function getValidSubscriptionSavingsCitationIds(section = null) {
  return new Set(getSubscriptionSavingsItems(section).map((item) => String(item?.id || "")).filter(Boolean));
}

function formatSubscriptionSavingsMoney(value) {
  const amount = Number(value);
  if (!Number.isFinite(amount)) return "";
  return `$${amount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function extractSubscriptionSavingsCitations(text = "") {
  const citations = [];
  const pattern = /\[AuditSavingsSection:([a-z0-9][a-z0-9_-]{0,79})\]/gi;
  let match = pattern.exec(String(text || ""));
  while (match) {
    citations.push(match[1]);
    match = pattern.exec(String(text || ""));
  }
  return citations;
}

function hasSubscriptionSavingsOutputAnchor(text = "", section = null) {
  const normalized = normalizeSubscriptionSavingsText(text);
  if (!normalized.trim()) return false;
  if (/\[auditsavingssection:/i.test(text)) return true;
  if (/\b(subscription|recurring charge|renewal|retention|bill review|verify charge|subscription savings|provider-specific|audit savings)\b/i.test(text)) {
    return true;
  }
  return getSubscriptionSavingsItems(section).some((item) => {
    const providerName = normalizeSubscriptionSavingsText(item?.providerName);
    const itemId = normalizeSubscriptionSavingsText(item?.id);
    return Boolean(
      (providerName && providerName.length >= 4 && normalized.includes(providerName)) ||
        (itemId && normalized.includes(itemId))
    );
  });
}

export function isSubscriptionSavingsAskAiIntent(options = {}) {
  const latestUserMessage = String(options?.latestUserMessage || "").toLowerCase();
  if (!latestUserMessage.trim()) return false;

  return /\b(subscription savings|subscription recommendations?|recurring charges?|recurring review|renewals?|bill review|verify charge|charge verification|retention offer|cancel(?:lation)?|subscriptions?)\b/i.test(latestUserMessage);
}

export function isInvestingGateAskAiIntent(options = {}) {
  const latestUserMessage = String(options?.latestUserMessage || "").toLowerCase();
  if (!latestUserMessage.trim()) return false;

  return /\b(invest|investing|investment|extra money|index funds?|market|401\s*\(?k\)?|roth|brokerage|ira|retirement)\b/i.test(latestUserMessage);
}

export function hasSubscriptionSavingsGuardrailFallbackText(text = "") {
  return /\bCatalyst (?:can only explain subscription-savings recommendations already present|does not have provider-specific policy)/i.test(String(text || ""));
}

function isSubscriptionSavingsRelatedAnswer(text = "", section = null, options = {}) {
  const normalized = normalizeSubscriptionSavingsText(text);
  if (!normalized.trim()) return false;
  if (/\[auditsavingssection:/i.test(text)) return true;
  return isSubscriptionSavingsAskAiIntent(options) && hasSubscriptionSavingsOutputAnchor(text, section);
}

function hasUnsafeSubscriptionSavingsLanguage(text = "") {
  return /\b(guarantee(?:d|s)?|will save|you(?:'|’)ll save|definitely save|ensure savings|auto[-\s]?cancel|cancel(?:ed)? (?:it|this|that|for you|on your behalf)|contact(?:ed)? (?:the )?provider|call(?:ed)? (?:the )?provider|submit(?:ted)? (?:a )?(?:request|form)|negotiate(?:d)? on your behalf|pretend|misrepresent|fake)\b/i.test(text);
}

function hasUnsupportedProviderSpecificDetail(text = "") {
  return /\b(phone number|call (?:them|support|the provider)|email (?:them|support|the provider)|chat support|support chat|provider policy|cancellation policy|refund policy|cancel online|cancel in the app|account page|settings page|retention offer (?:available|exists)|(?:they|provider) offer(?:s)?|discount|coupon|promo|free month|percent off|% off|student plan|annual plan|price is|costs? \$|specific offer)\b/i.test(text);
}

function buildSubscriptionSavingsGuardrailFallback(section = null, reason = "fallback") {
  const items = getSubscriptionSavingsItems(section);
  const item = items[0] || null;
  const citationId = item?.id || "unknown";
  const provider = item?.providerName || "this recommendation";
  const actions = Array.isArray(item?.actions)
    ? item.actions.map((action) => action.label).filter(Boolean).slice(0, 3)
    : [];
  const actionText = actions.length ? ` Listed actions: ${actions.join(", ")}.` : "";
  const monthlyAmount = formatSubscriptionSavingsMoney(item?.monthlyAmount);
  const monthlyHigh = formatSubscriptionSavingsMoney(item?.estimatedSavings?.monthlyEstimateHigh);
  const annualHigh = formatSubscriptionSavingsMoney(item?.estimatedSavings?.annualEstimateHigh);
  const amountText = monthlyAmount ? ` Known monthly amount: ${monthlyAmount}.` : "";
  const savingsText = monthlyHigh || annualHigh
    ? ` Conservative savings range: $0.00-${monthlyHigh || "$0.00"}/mo${annualHigh ? `, up to ${annualHigh}/yr` : ""}.`
    : "";
  const detail =
    reason === "unsupported_provider_specifics"
      ? "Catalyst does not have provider-specific policy, price, offer, cancellation, or retention details in this audit payload."
      : "Catalyst can only explain subscription-savings recommendations already present in this audit payload.";
  return `${detail} Review ${provider} manually using the backend recommendation only.${amountText}${savingsText}${actionText} Savings are conservative ranges and are not guaranteed. [AuditSavingsSection:${citationId}]`;
}

export function enforceSubscriptionSavingsAskAiOutput(resultText, section = null, options = {}) {
  if (!section || !Array.isArray(section.items) || section.items.length === 0) {
    return { text: resultText, outcome: "skipped", reason: "section_empty", related: false };
  }
  const subscriptionSavingsIntent = isSubscriptionSavingsAskAiIntent(options);
  if (isInvestingGateAskAiIntent(options) && !subscriptionSavingsIntent) {
    return { text: resultText, outcome: "skipped", reason: "doctrine_gated_intent", related: false };
  }
  const related = isSubscriptionSavingsRelatedAnswer(resultText, section, options);
  const anchored = hasSubscriptionSavingsOutputAnchor(resultText, section);
  if (!related) {
    if (anchored && hasUnsafeSubscriptionSavingsLanguage(resultText)) {
      return {
        text: buildSubscriptionSavingsGuardrailFallback(section, "unsafe_language"),
        outcome: "fallback",
        reason: "unsafe_language",
        related: true,
        citationCount: 0,
        validCitationCount: 0,
      };
    }
    return { text: resultText, outcome: "skipped", reason: "not_subscription_savings_related", related: false };
  }

  const validIds = getValidSubscriptionSavingsCitationIds(section);
  const citations = extractSubscriptionSavingsCitations(resultText);
  const validCitationCount = citations.filter((citation) => validIds.has(citation)).length;
  const hasInvalidCitation = citations.some((citation) => !validIds.has(citation));

  if (citations.length === 0 || hasInvalidCitation || validCitationCount === 0) {
    return {
      text: buildSubscriptionSavingsGuardrailFallback(section, "citation_invalid"),
      outcome: "fallback",
      reason: citations.length === 0 ? "citation_missing" : "citation_invalid",
      related: true,
      citationCount: citations.length,
      validCitationCount,
    };
  }

  if (hasUnsafeSubscriptionSavingsLanguage(resultText)) {
    return {
      text: buildSubscriptionSavingsGuardrailFallback(section, "unsafe_language"),
      outcome: "fallback",
      reason: "unsafe_language",
      related: true,
      citationCount: citations.length,
      validCitationCount,
    };
  }

  if (subscriptionSavingsIntent && hasUnsupportedProviderSpecificDetail(resultText)) {
    return {
      text: buildSubscriptionSavingsGuardrailFallback(section, "unsupported_provider_specifics"),
      outcome: "refusal",
      reason: "unsupported_provider_specifics",
      related: true,
      citationCount: citations.length,
      validCitationCount,
    };
  }

  return {
    text: resultText,
    outcome: "pass",
    reason: "valid_citation",
    related: true,
    citationCount: citations.length,
    validCitationCount,
  };
}

export function emitSubscriptionSavingsAskAiGuardrailTelemetry(ctx, env, request, section = null, result = null) {
  if (!section || !result || !env?.DB || result.outcome === "skipped") return;
  const task = (async () => {
    const deviceId = String(request.headers.get("X-Device-ID") || "unknown").slice(0, 100);
    const context = {
      schemaVersion: section.schemaVersion || 1,
      outcome: result.outcome,
      reason: result.reason || "unknown",
      related: result.related === true,
      citationCount: Math.max(0, Number(result.citationCount) || 0),
      validCitationCount: Math.max(0, Number(result.validCitationCount) || 0),
      recommendationCount: getSubscriptionSavingsItems(section).length,
      rulesVersion: section.rulesVersion || "unknown",
      copyVersion: section.copyVersion || "unknown",
      catalogVersion: section.catalogVersion || "unknown",
    };
    await env.DB.prepare(
      `INSERT INTO telemetry_events (event_name, event_type, device_id, created_at, context_json)
       VALUES (?, ?, ?, ?, ?)`
    ).bind(
      SUBSCRIPTION_SAVINGS_ASKAI_GUARDRAIL_EVENT_NAME,
      "funnel",
      deviceId,
      new Date().toISOString(),
      JSON.stringify(context)
    ).run();
  })().catch((error) => {
    workerLog(env, "warn", "subscription-savings", "AskAI guardrail telemetry write failed", {
      error: redactForWorkerLogs(error),
    });
  });

  if (ctx?.waitUntil) ctx.waitUntil(task);
  else void task;
}

export function appendAuditSavingsSection(resultText, section) {
  if (!section) return resultText;
  try {
    const parsed = JSON.parse(resultText);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return resultText;
    parsed.auditSavingsSection = section;
    return JSON.stringify(parsed);
  } catch {
    return resultText;
  }
}

export function attachAuditSavingsSectionToChatContext(context = {}, section = null) {
  if (!section) return context;
  const financialBrief = context.financialBrief || {};
  const ledger = financialBrief.ledger && typeof financialBrief.ledger === "object"
    ? {
        ...financialBrief.ledger,
        recent: [],
        transactions: [],
      }
    : financialBrief.ledger;
  return {
    ...context,
    transactions: [],
    plaidTransactions: [],
    manualTransactions: [],
    financialBrief: {
      ...financialBrief,
      transactions: [],
      ledger,
      auditSavingsSection: section,
    },
  };
}
