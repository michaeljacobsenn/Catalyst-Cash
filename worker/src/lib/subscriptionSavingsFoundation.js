import { detectRecurringCharges } from "../../../shared/recurringDetection/index.js";
import { normalizeMerchantName } from "../../../shared/merchantIdentity.js";

const VERSION_PATTERN = /^[A-Za-z0-9._:-]{1,80}$/;
const ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,79}$/;
const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z)?$/;

export const SUBSCRIPTION_SAVINGS_SCHEMA_VERSION = 1;
export const SUBSCRIPTION_SAVINGS_RULES_VERSION = "subscription-savings-rules-v1";
export const SUBSCRIPTION_SAVINGS_COPY_VERSION = "subscription-savings-copy-v1";
export const SUBSCRIPTION_SAVINGS_CATALOG_VERSION = "subscription-savings-catalog-v1-empty";
export const SUBSCRIPTION_SAVINGS_SHADOW_EVENT_NAME = "subscription_savings_shadow_generated";
export const SUBSCRIPTION_SAVINGS_ASKAI_GUARDRAIL_EVENT_NAME = "subscription_savings_askai_guardrail";

export const SUBSCRIPTION_SAVINGS_ALLOWED_ACTIONS = Object.freeze([
  "cancel",
  "verify_charge",
  "renewal_reminder",
  "request_bill_review",
  "request_retention_offer",
]);

export const SUBSCRIPTION_SAVINGS_PROHIBITED_ACTIONS = Object.freeze([
  "auto_cancel",
  "submit_cancellation",
  "call_provider",
  "change_plan",
  "fetch_plaid_transactions",
  "guarantee_savings",
  "invent_provider_claim",
]);

export const DEFAULT_SUBSCRIPTION_SAVINGS_ACTION_FLAGS = Object.freeze({
  cancel: false,
  verify_charge: false,
  renewal_reminder: false,
  request_bill_review: false,
  request_retention_offer: false,
});

export const DEFAULT_SUBSCRIPTION_SAVINGS_KILL_SWITCHES = Object.freeze({
  allSubscriptionSavings: false,
  backendEngine: false,
  auditSavingsSection: false,
  providerCatalog: false,
  providerClaims: true,
  savingsEstimates: true,
  shadowMode: true,
  askAi: false,
  plaidCalls: true,
  autoCancel: true,
});

export const DEFAULT_SUBSCRIPTION_SAVINGS_FEATURE_FLAGS = Object.freeze({
  auditSavingsSection: true,
  providerCatalog: true,
  engine: true,
  detector: true,
  rulesEngine: true,
  shadowMode: false,
  askAiSubscriptionSavings: true,
  plaidEnrichment: false,
  autoCancel: false,
  guaranteedSavingsCopy: false,
});

export const DEFAULT_SUBSCRIPTION_SAVINGS_THRESHOLDS = Object.freeze({
  priceHikePct: 0.1,
  zombieLookbackDays: 90,
  trialConversionWindowDays: 7,
  trialConversionPct: 0.5,
});

export const SUBSCRIPTION_SAVINGS_PROVIDER_CATALOG_SEED = Object.freeze({
  schemaVersion: SUBSCRIPTION_SAVINGS_SCHEMA_VERSION,
  catalogVersion: SUBSCRIPTION_SAVINGS_CATALOG_VERSION,
  generatedAt: "2026-05-13T00:00:00.000Z",
  providers: Object.freeze([]),
});

const ALLOWED_ACTION_SET = new Set(SUBSCRIPTION_SAVINGS_ALLOWED_ACTIONS);
const PROHIBITED_ACTION_SET = new Set(SUBSCRIPTION_SAVINGS_PROHIBITED_ACTIONS);

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isSafeVersion(value) {
  return typeof value === "string" && VERSION_PATTERN.test(value.trim());
}

function isSafeId(value) {
  return typeof value === "string" && ID_PATTERN.test(value.trim());
}

function isSafeText(value, maxLength = 500) {
  if (typeof value !== "string" || value !== value.trim() || value.length === 0 || value.length > maxLength) {
    return false;
  }
  for (const char of value) {
    const code = char.charCodeAt(0);
    if (char === "<" || char === ">" || code <= 31 || code === 127) return false;
  }
  return true;
}

function isIsoDateLike(value) {
  if (value == null) return true;
  if (typeof value !== "string" || !ISO_DATE_PATTERN.test(value)) return false;
  return Number.isFinite(Date.parse(value));
}

function isSafeUrl(value) {
  if (value == null) return true;
  if (typeof value !== "string" || value.length > 500) return false;
  try {
    const parsed = new URL(value);
    return parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function validationFailure(reason) {
  return { valid: false, reason };
}

function coerceBooleanObject(value, defaults) {
  if (!isPlainObject(value)) return { ...defaults };
  return Object.fromEntries(
    Object.entries(defaults).map(([key, fallback]) => [
      key,
      typeof value[key] === "boolean" ? value[key] : fallback,
    ])
  );
}

function coerceThresholdObject(value, defaults) {
  if (!isPlainObject(value)) return { ...defaults };
  return Object.fromEntries(
    Object.entries(defaults).map(([key, fallback]) => {
      const next = Number(value[key]);
      return [key, Number.isFinite(next) && next >= 0 ? next : fallback];
    })
  );
}

function readJsonEnv(env, key) {
  if (!env?.[key]) return null;
  try {
    const parsed = JSON.parse(env[key]);
    return isPlainObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function getAuditSavingsSectionJsonSchema() {
  const nullableNumber = { type: ["number", "null"] };
  const nullableString = { type: ["string", "null"] };
  const actionEnum = { type: "string", enum: SUBSCRIPTION_SAVINGS_ALLOWED_ACTIONS };

  const actionFlagsSchema = {
    type: "object",
    additionalProperties: false,
    properties: Object.fromEntries(
      SUBSCRIPTION_SAVINGS_ALLOWED_ACTIONS.map((action) => [action, { type: "boolean" }])
    ),
    required: [...SUBSCRIPTION_SAVINGS_ALLOWED_ACTIONS],
  };

  return {
    type: "object",
    additionalProperties: false,
    properties: {
      schemaVersion: { type: "number", enum: [SUBSCRIPTION_SAVINGS_SCHEMA_VERSION] },
      generatedBy: { type: "string", enum: ["backend"] },
      status: { type: "string", enum: ["disabled", "unavailable", "ready", "limited"] },
      rulesVersion: { type: "string" },
      copyVersion: { type: "string" },
      catalogVersion: { type: "string" },
      title: { type: "string" },
      body: { type: "string" },
      disclaimer: { type: "string" },
      totals: {
        type: "object",
        additionalProperties: false,
        properties: {
          monthlyKnownSpend: nullableNumber,
          estimatedMonthlySavings: nullableNumber,
          estimatedAnnualSavings: nullableNumber,
          estimatedMonthlySavingsLow: nullableNumber,
          estimatedMonthlySavingsHigh: nullableNumber,
          estimatedAnnualSavingsLow: nullableNumber,
          estimatedAnnualSavingsHigh: nullableNumber,
          savingsGuarantee: { type: "boolean", enum: [false] },
        },
        required: [
          "monthlyKnownSpend",
          "estimatedMonthlySavings",
          "estimatedAnnualSavings",
          "estimatedMonthlySavingsLow",
          "estimatedMonthlySavingsHigh",
          "estimatedAnnualSavingsLow",
          "estimatedAnnualSavingsHigh",
          "savingsGuarantee",
        ],
      },
      items: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          properties: {
            id: { type: "string" },
            providerId: nullableString,
            providerName: { type: "string" },
            category: { type: "string" },
            canonicalMerchantKey: nullableString,
            cadence: nullableString,
            source: { type: "string", enum: ["user_entered", "existing_app_record", "backend_catalog", "client_detector", "unknown"] },
            confidence: { type: "string", enum: ["low", "medium", "high"] },
            monthlyAmount: nullableNumber,
            annualAmount: nullableNumber,
            renewalDate: nullableString,
            evidence: {
              type: "object",
              additionalProperties: false,
              properties: {
                userVisibleDescription: { type: "string" },
                transactionIds: { type: "array", items: { type: "string" } },
              },
              required: ["userVisibleDescription", "transactionIds"],
            },
            savings: {
              type: "object",
              additionalProperties: false,
              properties: {
                estimateType: { type: "string", enum: ["none", "user_verified", "provider_published", "unknown"] },
                monthlyEstimate: nullableNumber,
                annualEstimate: nullableNumber,
                monthlyEstimateLow: nullableNumber,
                monthlyEstimateHigh: nullableNumber,
                annualEstimateLow: nullableNumber,
                annualEstimateHigh: nullableNumber,
                confidence: { type: "string", enum: ["low", "medium", "high"] },
                claimSourceUrls: { type: "array", items: { type: "string" } },
                copy: { type: "string" },
              },
              required: [
                "estimateType",
                "monthlyEstimate",
                "annualEstimate",
                "monthlyEstimateLow",
                "monthlyEstimateHigh",
                "annualEstimateLow",
                "annualEstimateHigh",
                "confidence",
                "claimSourceUrls",
                "copy",
              ],
            },
            actions: {
              type: "array",
              items: {
                type: "object",
                additionalProperties: false,
                properties: {
                  action: actionEnum,
                  enabled: { type: "boolean" },
                  label: { type: "string" },
                  url: nullableString,
                  reason: { type: "string" },
                  blocked_reasons: { type: "array", items: { type: "string" } },
                  requiresUserConfirmation: { type: "boolean" },
                },
                required: ["action", "enabled", "label", "url", "reason", "blocked_reasons", "requiresUserConfirmation"],
              },
            },
            warnings: { type: "array", items: { type: "string" } },
            status: { type: "string", enum: ["active", "skipped", "cancelled"] },
            skipDate: nullableString,
            originalRenewalDate: nullableString,
            nextActiveRenewalDate: nullableString,
            stackParentMerchant: nullableString,
            stackParentName: nullableString,
            stackChildStatus: { type: ["string", "null"], enum: ["identified", "unidentified", null] },
            stackReviewRequired: { type: "boolean" },
          },
          required: [
            "id",
            "providerId",
            "providerName",
            "category",
            "source",
            "confidence",
            "monthlyAmount",
            "annualAmount",
            "renewalDate",
            "evidence",
            "savings",
            "actions",
            "warnings",
            "status",
            "skipDate",
            "originalRenewalDate",
            "nextActiveRenewalDate",
            "stackParentMerchant",
            "stackParentName",
            "stackChildStatus",
            "stackReviewRequired",
          ],
        },
      },
      stacks: {
        type: "array",
        items: { type: "object" },
      },
      signals: {
        type: "object",
        additionalProperties: false,
        properties: {
          priceHikes: { type: "array", items: { type: "object" } },
          zombieCandidates: { type: "array", items: { type: "object" } },
          trialConversions: { type: "array", items: { type: "object" } },
          skippedRenewals: { type: "array", items: { type: "object" } },
          bundleOpportunities: { type: "array", items: { type: "object" } },
          mergeConflicts: { type: "array", items: { type: "object" } },
        },
        required: ["priceHikes", "zombieCandidates", "trialConversions", "skippedRenewals", "bundleOpportunities", "mergeConflicts"],
      },
      emptyState: {
        type: "object",
        additionalProperties: false,
        properties: {
          title: { type: "string" },
          body: { type: "string" },
        },
        required: ["title", "body"],
      },
      actionPolicy: {
        type: "object",
        additionalProperties: false,
        properties: {
          allowedActions: { type: "array", items: actionEnum },
          prohibitedActions: {
            type: "array",
            items: { type: "string", enum: SUBSCRIPTION_SAVINGS_PROHIBITED_ACTIONS },
          },
          perActionFlags: actionFlagsSchema,
        },
        required: ["allowedActions", "prohibitedActions", "perActionFlags"],
      },
    },
    required: [
      "schemaVersion",
      "generatedBy",
      "status",
      "rulesVersion",
      "copyVersion",
      "catalogVersion",
      "title",
      "body",
      "disclaimer",
      "totals",
      "items",
      "stacks",
      "emptyState",
      "actionPolicy",
    ],
  };
}

export function getSubscriptionSavingsProviderCatalogJsonSchema() {
  return {
    type: "object",
    additionalProperties: false,
    properties: {
      schemaVersion: { type: "number", enum: [SUBSCRIPTION_SAVINGS_SCHEMA_VERSION] },
      catalogVersion: { type: "string" },
      generatedAt: { type: "string" },
      providers: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          properties: {
            providerId: { type: "string" },
            displayName: { type: "string" },
            aliases: { type: "array", items: { type: "string" } },
            category: { type: "string" },
            manageUrl: { type: ["string", "null"] },
            reviewedAt: { type: "string" },
            sourceUrls: { type: "array", items: { type: "string" } },
            claims: {
              type: "array",
              items: {
                type: "object",
                additionalProperties: false,
                properties: {
                  claimType: {
                    type: "string",
                    enum: ["cancel_path", "pause_option", "downgrade_option", "student_plan", "annual_plan", "retention_offer"],
                  },
                  text: { type: "string" },
                  sourceUrls: { type: "array", items: { type: "string" } },
                  reviewedAt: { type: "string" },
                  expiresAt: { type: ["string", "null"] },
                },
                required: ["claimType", "text", "sourceUrls", "reviewedAt", "expiresAt"],
              },
            },
          },
          required: ["providerId", "displayName", "aliases", "category", "manageUrl", "reviewedAt", "sourceUrls", "claims"],
        },
      },
    },
    required: ["schemaVersion", "catalogVersion", "generatedAt", "providers"],
  };
}

export function validateSubscriptionSavingsProviderCatalog(catalog) {
  if (!isPlainObject(catalog)) return validationFailure("catalog_not_object");
  if (catalog.schemaVersion !== SUBSCRIPTION_SAVINGS_SCHEMA_VERSION) return validationFailure("unsupported_schema_version");
  if (!isSafeVersion(catalog.catalogVersion)) return validationFailure("invalid_catalog_version");
  if (!isIsoDateLike(catalog.generatedAt)) return validationFailure("invalid_generated_at");
  if (!Array.isArray(catalog.providers)) return validationFailure("providers_not_array");

  const seen = new Set();
  for (const provider of catalog.providers) {
    if (!isPlainObject(provider)) return validationFailure("provider_not_object");
    if (!isSafeId(provider.providerId) || seen.has(provider.providerId)) return validationFailure("invalid_provider_id");
    seen.add(provider.providerId);
    if (!isSafeText(provider.displayName, 120)) return validationFailure("invalid_provider_display_name");
    if (!Array.isArray(provider.aliases) || provider.aliases.length > 20 || !provider.aliases.every((alias) => isSafeText(alias, 120))) {
      return validationFailure("invalid_provider_aliases");
    }
    if (!isSafeText(provider.category, 80)) return validationFailure("invalid_provider_category");
    if (!isSafeUrl(provider.manageUrl)) return validationFailure("invalid_provider_manage_url");
    if (!isIsoDateLike(provider.reviewedAt)) return validationFailure("invalid_provider_reviewed_at");
    if (!Array.isArray(provider.sourceUrls) || !provider.sourceUrls.every(isSafeUrl)) return validationFailure("invalid_provider_source_urls");
    if (!Array.isArray(provider.claims)) return validationFailure("provider_claims_not_array");
    for (const claim of provider.claims) {
      if (!isPlainObject(claim)) return validationFailure("provider_claim_not_object");
      if (!["cancel_path", "pause_option", "downgrade_option", "student_plan", "annual_plan", "retention_offer"].includes(claim.claimType)) {
        return validationFailure("invalid_provider_claim_type");
      }
      if (!isSafeText(claim.text, 500)) return validationFailure("invalid_provider_claim_text");
      if (!Array.isArray(claim.sourceUrls) || claim.sourceUrls.length === 0 || !claim.sourceUrls.every(isSafeUrl)) {
        return validationFailure("provider_claim_missing_sources");
      }
      if (!isIsoDateLike(claim.reviewedAt)) return validationFailure("invalid_provider_claim_reviewed_at");
      if (!isIsoDateLike(claim.expiresAt)) return validationFailure("invalid_provider_claim_expires_at");
    }
  }

  return {
    valid: true,
    schemaVersion: catalog.schemaVersion,
    catalogVersion: catalog.catalogVersion,
    count: catalog.providers.length,
  };
}

export function validateAuditSavingsSection(section) {
  if (!isPlainObject(section)) return validationFailure("section_not_object");
  if (section.schemaVersion !== SUBSCRIPTION_SAVINGS_SCHEMA_VERSION) return validationFailure("unsupported_schema_version");
  if (section.generatedBy !== "backend") return validationFailure("not_backend_generated");
  if (!["disabled", "unavailable", "ready", "limited"].includes(section.status)) return validationFailure("invalid_status");
  for (const field of ["rulesVersion", "copyVersion", "catalogVersion"]) {
    if (!isSafeVersion(section[field])) return validationFailure(`invalid_${field}`);
  }
  for (const field of ["title", "body", "disclaimer"]) {
    if (!isSafeText(section[field], field === "body" || field === "disclaimer" ? 1000 : 120)) return validationFailure(`invalid_${field}`);
  }
  if (!isPlainObject(section.totals)) return validationFailure("totals_not_object");
  if (section.totals.savingsGuarantee !== false) return validationFailure("guaranteed_savings_not_allowed");
  for (const field of ["monthlyKnownSpend", "estimatedMonthlySavings", "estimatedAnnualSavings"]) {
    if (section.totals[field] != null && (!Number.isFinite(section.totals[field]) || section.totals[field] < 0)) {
      return validationFailure(`invalid_total_${field}`);
    }
  }
  for (const field of ["estimatedMonthlySavingsLow", "estimatedMonthlySavingsHigh", "estimatedAnnualSavingsLow", "estimatedAnnualSavingsHigh"]) {
    if (section.totals[field] != null && (!Number.isFinite(section.totals[field]) || section.totals[field] < 0)) {
      return validationFailure(`invalid_total_${field}`);
    }
  }
  if (!Array.isArray(section.items)) return validationFailure("items_not_array");
  if (!isPlainObject(section.actionPolicy)) return validationFailure("action_policy_not_object");

  const allowed = Array.isArray(section.actionPolicy.allowedActions) ? section.actionPolicy.allowedActions : [];
  const prohibited = Array.isArray(section.actionPolicy.prohibitedActions) ? section.actionPolicy.prohibitedActions : [];
  if (!allowed.every((action) => ALLOWED_ACTION_SET.has(action))) return validationFailure("invalid_allowed_action");
  if (!prohibited.every((action) => PROHIBITED_ACTION_SET.has(action))) return validationFailure("invalid_prohibited_action");
  const perActionFlags = coerceBooleanObject(section.actionPolicy.perActionFlags, DEFAULT_SUBSCRIPTION_SAVINGS_ACTION_FLAGS);

  for (const item of section.items) {
    if (!isPlainObject(item)) return validationFailure("item_not_object");
    if (!isSafeId(item.id)) return validationFailure("invalid_item_id");
    if (item.providerId != null && !isSafeId(item.providerId)) return validationFailure("invalid_item_provider_id");
    if (!isSafeText(item.providerName, 120)) return validationFailure("invalid_item_provider_name");
    if (!["user_entered", "existing_app_record", "backend_catalog", "client_detector", "unknown"].includes(item.source)) return validationFailure("invalid_item_source");
    if (!["low", "medium", "high"].includes(item.confidence)) return validationFailure("invalid_item_confidence");
    if (item.renewalDate != null && !isIsoDateLike(item.renewalDate)) return validationFailure("invalid_item_renewal_date");
    if (!isPlainObject(item.savings)) return validationFailure("item_savings_not_object");
    if (!["none", "user_verified", "provider_published", "unknown"].includes(item.savings.estimateType)) {
      return validationFailure("invalid_savings_estimate_type");
    }
    for (const field of ["monthlyEstimate", "annualEstimate", "monthlyEstimateLow", "monthlyEstimateHigh", "annualEstimateLow", "annualEstimateHigh"]) {
      if (item.savings[field] != null && (!Number.isFinite(item.savings[field]) || item.savings[field] < 0)) {
        return validationFailure(`invalid_savings_${field}`);
      }
    }
    if (item.savings.estimateType === "provider_published" && (!Array.isArray(item.savings.claimSourceUrls) || item.savings.claimSourceUrls.length === 0)) {
      return validationFailure("provider_savings_claim_missing_sources");
    }
    if (Array.isArray(item.savings.claimSourceUrls) && !item.savings.claimSourceUrls.every(isSafeUrl)) {
      return validationFailure("invalid_savings_claim_source_url");
    }
    if (!Array.isArray(item.actions)) return validationFailure("item_actions_not_array");
    if (item.status != null && !["active", "skipped", "cancelled"].includes(item.status)) return validationFailure("invalid_item_status");
    for (const field of ["skipDate", "originalRenewalDate", "nextActiveRenewalDate"]) {
      if (!isIsoDateLike(item[field])) return validationFailure(`invalid_item_${field}`);
    }
    for (const action of item.actions) {
      if (!isPlainObject(action)) return validationFailure("item_action_not_object");
      if (!ALLOWED_ACTION_SET.has(action.action)) return validationFailure("item_action_not_allowed");
      if (PROHIBITED_ACTION_SET.has(action.action)) return validationFailure("item_action_prohibited");
      if (action.enabled === true && perActionFlags[action.action] !== true) return validationFailure("item_action_enabled_without_flag");
      if (!isSafeUrl(action.url)) return validationFailure("invalid_item_action_url");
      if (action.requiresUserConfirmation !== true) return validationFailure("item_action_requires_user_confirmation");
      if (!Array.isArray(action.blocked_reasons)) return validationFailure("item_action_blocked_reasons_not_array");
      if (action.enabled === false && action.blocked_reasons.length === 0) return validationFailure("item_action_missing_blocked_reasons");
      if (!action.blocked_reasons.every((reason) => isSafeId(reason))) return validationFailure("invalid_item_action_blocked_reason");
    }
  }
  if (section.signals != null) {
    if (!isPlainObject(section.signals)) return validationFailure("signals_not_object");
    for (const field of ["priceHikes", "zombieCandidates", "trialConversions", "skippedRenewals", "bundleOpportunities", "mergeConflicts"]) {
      if (!Array.isArray(section.signals[field])) return validationFailure(`invalid_signals_${field}`);
      for (const signal of section.signals[field]) {
        if (!isPlainObject(signal)) return validationFailure("signal_not_object");
        if (signal.id != null && !isSafeId(signal.id)) return validationFailure("invalid_signal_id");
        if (signal.providerName != null && !isSafeText(signal.providerName, 120)) return validationFailure("invalid_signal_provider_name");
        if (signal.canonicalMerchantKey != null && !isSafeId(signal.canonicalMerchantKey)) return validationFailure("invalid_signal_merchant_key");
        if (signal.confidence != null && !["low", "medium", "high"].includes(signal.confidence)) return validationFailure("invalid_signal_confidence");
      }
    }
  }

  return {
    valid: true,
    schemaVersion: section.schemaVersion,
    status: section.status,
    itemCount: section.items.length,
  };
}

export const AUDIT_SAVINGS_SECTION_EXAMPLES = Object.freeze({
  disabledEmpty: Object.freeze({
    schemaVersion: SUBSCRIPTION_SAVINGS_SCHEMA_VERSION,
    generatedBy: "backend",
    status: "disabled",
    rulesVersion: SUBSCRIPTION_SAVINGS_RULES_VERSION,
    copyVersion: SUBSCRIPTION_SAVINGS_COPY_VERSION,
    catalogVersion: SUBSCRIPTION_SAVINGS_CATALOG_VERSION,
    title: "Subscription savings",
    body: "Subscription savings review is not enabled for this audit.",
    disclaimer: "Catalyst does not cancel services, submit provider forms, call providers, or guarantee savings.",
    totals: Object.freeze({
      monthlyKnownSpend: null,
      estimatedMonthlySavings: null,
      estimatedAnnualSavings: null,
      estimatedMonthlySavingsLow: null,
      estimatedMonthlySavingsHigh: null,
      estimatedAnnualSavingsLow: null,
      estimatedAnnualSavingsHigh: null,
      savingsGuarantee: false,
    }),
    items: Object.freeze([]),
    stacks: Object.freeze([]),
    emptyState: Object.freeze({
      title: "No subscription savings review yet",
      body: "Provider review cards can be rendered after backend rules and user-visible app surfaces are enabled.",
    }),
    actionPolicy: Object.freeze({
      allowedActions: SUBSCRIPTION_SAVINGS_ALLOWED_ACTIONS,
      prohibitedActions: SUBSCRIPTION_SAVINGS_PROHIBITED_ACTIONS,
      perActionFlags: DEFAULT_SUBSCRIPTION_SAVINGS_ACTION_FLAGS,
    }),
  }),
  sourcedProviderPublishedExample: Object.freeze({
    schemaVersion: SUBSCRIPTION_SAVINGS_SCHEMA_VERSION,
    generatedBy: "backend",
    status: "limited",
    rulesVersion: SUBSCRIPTION_SAVINGS_RULES_VERSION,
    copyVersion: SUBSCRIPTION_SAVINGS_COPY_VERSION,
    catalogVersion: "subscription-savings-catalog-v1-example",
    title: "Subscription savings",
    body: "Example-only shape for a sourced provider review card.",
    disclaimer: "Example only. Catalyst must use sourced provider data and cannot guarantee savings.",
    totals: Object.freeze({
      monthlyKnownSpend: 12.99,
      estimatedMonthlySavings: null,
      estimatedAnnualSavings: null,
      estimatedMonthlySavingsLow: 0,
      estimatedMonthlySavingsHigh: 12.99,
      estimatedAnnualSavingsLow: 0,
      estimatedAnnualSavingsHigh: 155.88,
      savingsGuarantee: false,
    }),
    items: Object.freeze([
      Object.freeze({
        id: "example_provider_monthly",
        providerId: "example_provider",
        providerName: "Example Provider",
        category: "streaming",
        source: "backend_catalog",
        confidence: "low",
        monthlyAmount: 12.99,
        annualAmount: null,
        renewalDate: null,
        evidence: Object.freeze({
          userVisibleDescription: "Example-only existing app record; no Plaid fetch is implied.",
          transactionIds: Object.freeze([]),
        }),
        savings: Object.freeze({
          estimateType: "provider_published",
          monthlyEstimate: null,
          annualEstimate: null,
          monthlyEstimateLow: 0,
          monthlyEstimateHigh: 12.99,
          annualEstimateLow: 0,
          annualEstimateHigh: 155.88,
          confidence: "low",
          claimSourceUrls: Object.freeze(["https://example.com/subscription-help"]),
          copy: "Review sourced provider options manually. No savings estimate is guaranteed.",
        }),
        actions: Object.freeze([
          Object.freeze({
            action: "cancel",
            enabled: false,
            label: "Review cancellation path",
            url: "https://example.com/account",
            reason: "Action remains disabled until the backend flag and app render surface are enabled.",
            blocked_reasons: Object.freeze(["action_flag_disabled"]),
            requiresUserConfirmation: true,
          }),
        ]),
        warnings: Object.freeze(["Do not auto-cancel or submit provider forms."]),
        status: "active",
        skipDate: null,
        originalRenewalDate: null,
        nextActiveRenewalDate: null,
        stackParentMerchant: null,
        stackParentName: null,
        stackChildStatus: null,
        stackReviewRequired: false,
      }),
    ]),
    stacks: Object.freeze([]),
    emptyState: Object.freeze({
      title: "No subscriptions to review",
      body: "Nothing is shown unless backend-owned data passes validation.",
    }),
    actionPolicy: Object.freeze({
      allowedActions: SUBSCRIPTION_SAVINGS_ALLOWED_ACTIONS,
      prohibitedActions: SUBSCRIPTION_SAVINGS_PROHIBITED_ACTIONS,
      perActionFlags: DEFAULT_SUBSCRIPTION_SAVINGS_ACTION_FLAGS,
    }),
  }),
});

const BILL_CATEGORY_PATTERN = /\b(utility|utilities|electric|power|water|gas|internet|phone|wireless|insurance|rent|mortgage|loan|medical|tuition|childcare|daycare)\b/i;
const SUBSCRIPTION_CATEGORY_PATTERN = /\b(subscription|streaming|software|cloud|membership|fitness|news|media|music|storage|gaming|app|premium|plus|pro)\b/i;
const NON_SUBSCRIPTION_PATTERN = /\b(payroll|salary|deposit|transfer|atm|venmo|zelle|cash app|check payment|credit card payment|loan payment|mortgage|rent)\b/i;
const ENGINE_ENABLED_FLAG = "engine";
const STACK_PARENT_MERCHANTS = new Set(["apple", "amazon", "google", "microsoft"]);

function cloneAuditSavingsExample(name = "disabledEmpty") {
  return structuredClone(AUDIT_SAVINGS_SECTION_EXAMPLES[name]);
}

function roundMoney(value) {
  return Math.round((Number(value) || 0) * 100) / 100;
}

function normalizeDateKey(value) {
  if (!value) return null;
  const text = String(value).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return null;
  return Number.isFinite(Date.parse(`${text}T12:00:00Z`)) ? text : null;
}

function daysBetween(left, right) {
  const leftTime = Date.parse(`${left}T12:00:00Z`);
  const rightTime = Date.parse(`${right}T12:00:00Z`);
  if (!Number.isFinite(leftTime) || !Number.isFinite(rightTime)) return null;
  return Math.round((rightTime - leftTime) / 86_400_000);
}

function addDays(dateKey, days) {
  const time = Date.parse(`${dateKey}T12:00:00Z`);
  if (!Number.isFinite(time)) return null;
  return new Date(time + Math.max(1, Math.round(days)) * 86_400_000).toISOString().slice(0, 10);
}

function shiftDays(dateKey, days) {
  const time = Date.parse(`${dateKey}T12:00:00Z`);
  if (!Number.isFinite(time)) return null;
  return new Date(time + Math.round(days) * 86_400_000).toISOString().slice(0, 10);
}

function cleanMerchantDisplayName(value) {
  return String(value || "")
    .replace(/\b(pos|debit|card|purchase|recurring|payment|autopay|visa|mastercard)\b/gi, " ")
    .replace(/[*#\d]+/g, " ")
    .replace(/[^a-zA-Z&+.\s-]/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();
}

function safeProviderId(value) {
  return normalizeMerchantName(value)
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 80);
}

function displayStackParentName(parentMerchant) {
  if (parentMerchant === "apple") return "Apple";
  if (parentMerchant === "amazon") return "Amazon";
  if (parentMerchant === "google") return "Google";
  if (parentMerchant === "microsoft") return "Microsoft";
  return String(parentMerchant || "").replace(/\b\w/g, (char) => char.toUpperCase());
}

function inferStackChildName(parentMerchant, label = "") {
  const text = String(label || "").toLowerCase();
  if (parentMerchant === "apple") {
    if (/\bicloud|\bcloud\b/.test(text)) return "iCloud+";
    if (/music/.test(text)) return "Apple Music";
    if (/tv\+|tv\b/.test(text)) return "Apple TV+";
    if (/arcade/.test(text)) return "Apple Arcade";
    if (/one/.test(text)) return "Apple One";
    if (/fitness/.test(text)) return "Apple Fitness+";
  }
  if (parentMerchant === "amazon") {
    if (/prime/.test(text)) return "Amazon Prime";
    if (/audible/.test(text)) return "Audible";
    if (/kindle/.test(text)) return "Kindle Unlimited";
    if (/music/.test(text)) return "Amazon Music";
  }
  if (parentMerchant === "google") {
    if (/youtube.*tv|tv.*youtube/.test(text)) return "YouTube TV";
    if (/youtube/.test(text)) return "YouTube Premium";
    if (/google\s*one|storage/.test(text)) return "Google One";
    if (/workspace/.test(text)) return "Google Workspace";
  }
  if (parentMerchant === "microsoft") {
    if (/365|office/.test(text)) return "Microsoft 365";
    if (/xbox|game\s*pass/.test(text)) return "Xbox Game Pass";
  }
  return null;
}

function stackInfoForLabel(label = "", fallbackName = "") {
  const canonical = normalizeMerchantName(label);
  const raw = String(label || "").toLowerCase();
  let parentMerchant = STACK_PARENT_MERCHANTS.has(canonical) ? canonical : null;
  if (!parentMerchant && /apple\.com\/bill|\bapl\*|\bitunes\b/.test(raw)) parentMerchant = "apple";
  if (!parentMerchant && /\bamzn\b|\bamzn\*|\bamazon\b/.test(raw)) parentMerchant = "amazon";
  if (!parentMerchant && /\bgoogl\b|\bgoogl\*|\bgoogle\b/.test(raw)) parentMerchant = "google";
  if (!parentMerchant && /\bmsft\b|\bmsft\*|\bmicrosoft\b/.test(raw)) parentMerchant = "microsoft";
  if (!parentMerchant) return null;
  const childName = inferStackChildName(parentMerchant, `${label} ${fallbackName}`);
  return {
    parentMerchant,
    parentName: displayStackParentName(parentMerchant),
    childName,
    childStatus: childName ? "identified" : "unidentified",
    reviewRequired: !childName,
  };
}

function getTransactionLabel(transaction) {
  return cleanMerchantDisplayName(
    transaction?.merchant_name ||
      transaction?.merchantName ||
      transaction?.description ||
      transaction?.name ||
      transaction?.originalDescription ||
      transaction?.counterparty ||
      "Recurring charge"
  ) || "Recurring charge";
}

function getTransactionAmount(transaction) {
  const raw = Number(transaction?.amount ?? transaction?.authorized_amount ?? transaction?.value);
  if (!Number.isFinite(raw)) return null;
  if (transaction?.isCredit === true || raw < 0) return null;
  return roundMoney(Math.abs(raw));
}

function normalizeTransaction(transaction, options = {}) {
  if (!isPlainObject(transaction) || transaction.pending === true) return null;
  const minAmount = Number.isFinite(options.minAmount) ? options.minAmount : 2;
  const date = normalizeDateKey(transaction.date || transaction.authorized_date || transaction.datetime);
  const amount = getTransactionAmount(transaction);
  const label = getTransactionLabel(transaction);
  const stackInfo = stackInfoForLabel(label);
  const effectiveLabel = stackInfo?.childName || label;
  const key = safeProviderId(effectiveLabel);
  if (!date || amount == null || amount < minAmount || !key || NON_SUBSCRIPTION_PATTERN.test(label)) return null;
  return {
    id: String(transaction.transaction_id || transaction.id || transaction.transactionId || `${key}_${date}_${amount}`),
    date,
    amount,
    label: effectiveLabel,
    billingLabel: label,
    key,
    stackInfo,
    category: String(
      transaction.category ||
        transaction.personal_finance_category?.primary ||
        transaction.subcategory ||
        ""
    ),
  };
}

function normalizeClientSubscription(candidate) {
  if (!isPlainObject(candidate)) return null;
  const providerName = cleanMerchantDisplayName(
    candidate.providerName ||
      candidate.merchantName ||
      candidate.name ||
      candidate.title ||
      candidate.description ||
      "Recurring charge"
  ) || "Recurring charge";
  const key = safeProviderId(providerName);
  const cadence = String(candidate.cadence || candidate.intervalUnit || candidate.interval || "unknown").toLowerCase();
  const cadenceInfo = cadenceInfoForClient(cadence);
  const amounts = normalizeClientCandidateAmounts(candidate, cadenceInfo);
  const monthlyAmount = roundMoney(amounts.monthlyAmountCents / 100);
  const annualAmount = roundMoney(amounts.annualAmountCents / 100);
  if (!key || monthlyAmount <= 0) return null;
  const renewalDate = normalizeDateKey(candidate.renewalDate || candidate.nextDue || candidate.nextDate);
  return {
    id: [key, "client"].join("_").slice(0, 80),
    providerId: candidate.providerId || null,
    providerName,
    category: String(candidate.category || "subscription"),
    canonicalMerchantKey: key,
    source: "client_detector",
    cadence: cadenceInfo.cadence,
    cadenceDays: cadenceInfo.days,
    monthlyAmount,
    annualAmount,
    renewalDate,
    occurrenceCount: Math.max(1, Number(candidate.occurrenceCount || candidate.count) || 1),
    amountStable: candidate.amountStable !== false,
    transactionIds: Array.isArray(candidate.transactionIds) ? candidate.transactionIds.map(String).slice(-6) : [],
    stackParentMerchant: candidate.stackParentMerchant || null,
    stackParentName: candidate.stackParentName || null,
    stackChildStatus: candidate.stackChildStatus || null,
    stackReviewRequired: Boolean(candidate.stackReviewRequired),
  };
}

function centsFromCents(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.round(number) : null;
}

function centsFromDollars(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.round(number * 100) : null;
}

function cadenceInfoForClient(value) {
  const cadence = String(value || "").toLowerCase();
  if (cadence.includes("year") || cadence.includes("annual")) {
    return { cadence: "annual", days: 365, monthlyMultiplier: 1 / 12, annualMultiplier: 1 };
  }
  if (cadence.includes("quarter")) {
    return { cadence: "quarterly", days: 91, monthlyMultiplier: 1 / 3, annualMultiplier: 4 };
  }
  if (cadence.includes("bi") && cadence.includes("week")) {
    return { cadence: "biweekly", days: 14, monthlyMultiplier: 26 / 12, annualMultiplier: 26 };
  }
  if (cadence.includes("week")) {
    return { cadence: "weekly", days: 7, monthlyMultiplier: 52 / 12, annualMultiplier: 52 };
  }
  return { cadence: cadence === "variable_monthly" ? "variable_monthly" : "monthly", days: 30, monthlyMultiplier: 1, annualMultiplier: 12 };
}

function normalizeClientCandidateAmounts(candidate, cadenceInfo) {
  const explicitCycleCents =
    centsFromCents(candidate.cycleAmountCents ?? candidate.cycle_amount_cents) ??
    centsFromDollars(candidate.cycleAmount ?? candidate.cycle_amount);
  const explicitMonthlyCents =
    centsFromCents(candidate.monthlyAmountCents ?? candidate.monthly_amount_cents) ??
    centsFromDollars(candidate.monthlyAmount ?? candidate.estimatedMonthlyAmount ?? candidate.averageMonthlyAmount);
  const explicitAnnualCents =
    centsFromCents(candidate.annualAmountCents ?? candidate.annual_amount_cents) ??
    centsFromDollars(candidate.annualAmount ?? candidate.estimatedAnnualAmount);
  const legacyCycleCents =
    centsFromCents(candidate.amountCents ?? candidate.amount_cents) ??
    centsFromDollars(candidate.amount ?? candidate.averageAmount);
  const cycleAmountCents = Math.round(
    explicitCycleCents ??
      (explicitMonthlyCents != null ? explicitMonthlyCents / cadenceInfo.monthlyMultiplier : null) ??
      (explicitAnnualCents != null ? explicitAnnualCents / cadenceInfo.annualMultiplier : null) ??
      legacyCycleCents ??
      0
  );
  return {
    cycleAmountCents,
    monthlyAmountCents: Math.round(explicitMonthlyCents ?? cycleAmountCents * cadenceInfo.monthlyMultiplier),
    annualAmountCents: Math.round(explicitAnnualCents ?? cycleAmountCents * cadenceInfo.annualMultiplier),
  };
}

function inferCadence(sortedTransactions) {
  if (!Array.isArray(sortedTransactions) || sortedTransactions.length < 2) return null;
  const gaps = [];
  for (let index = 1; index < sortedTransactions.length; index += 1) {
    const gap = daysBetween(sortedTransactions[index - 1].date, sortedTransactions[index].date);
    if (Number.isFinite(gap) && gap > 0) gaps.push(gap);
  }
  if (!gaps.length) return null;
  const average = gaps.reduce((sum, gap) => sum + gap, 0) / gaps.length;
  const maxDrift = Math.max(...gaps.map((gap) => Math.abs(gap - average)));
  if (average >= 5 && average <= 9 && maxDrift <= 3) return { cadence: "weekly", days: 7, monthlyMultiplier: 52 / 12 };
  if (average >= 12 && average <= 16 && maxDrift <= 3) return { cadence: "biweekly", days: 14, monthlyMultiplier: 26 / 12 };
  if (average >= 25 && average <= 35 && maxDrift <= 5) return { cadence: "monthly", days: 30, monthlyMultiplier: 1 };
  if (average >= 80 && average <= 100 && maxDrift <= 10) return { cadence: "quarterly", days: 91, monthlyMultiplier: 1 / 3 };
  if (average >= 330 && average <= 400 && maxDrift <= 25) return { cadence: "annual", days: 365, monthlyMultiplier: 1 / 12 };
  return null;
}

function amountVarianceIsStable(transactions) {
  const amounts = transactions.map((transaction) => transaction.amount);
  const average = amounts.reduce((sum, amount) => sum + amount, 0) / amounts.length;
  if (!Number.isFinite(average) || average <= 0) return false;
  const maxDelta = Math.max(...amounts.map((amount) => Math.abs(amount - average)));
  return maxDelta <= Math.max(2, average * 0.15);
}

function median(values) {
  const sorted = values.filter((value) => Number.isFinite(value)).sort((left, right) => left - right);
  if (!sorted.length) return null;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[middle - 1] + sorted[middle]) / 2 : sorted[middle];
}

function signalId(prefix, key, suffix = "") {
  return [prefix, key, suffix]
    .filter(Boolean)
    .join("_")
    .replace(/[^a-z0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 80);
}

function groupNormalizedTransactions(transactions = [], options = {}) {
  const groups = new Map();
  for (const transaction of (Array.isArray(transactions) ? transactions : []).map((entry) => normalizeTransaction(entry, options)).filter(Boolean)) {
    const current = groups.get(transaction.key) || [];
    current.push(transaction);
    groups.set(transaction.key, current);
  }
  return groups;
}

function normalizeActivitySignal(signal) {
  if (!isPlainObject(signal)) return null;
  const date = normalizeDateKey(signal.date || signal.occurredAt || signal.createdAt || signal.lastUsedAt);
  const label = signal.merchantName || signal.providerName || signal.name || signal.description;
  const key = safeProviderId(label || "");
  if (!date || !key) return null;
  return {
    id: String(signal.id || `${key}_${date}`),
    date,
    key,
    source: String(signal.source || signal.type || "activity").slice(0, 60),
  };
}

function detectSubscriptionSignals({ transactions = [], candidates = [], activitySignals = [], thresholds = {}, referenceDate = null } = {}) {
  const config = coerceThresholdObject(thresholds, DEFAULT_SUBSCRIPTION_SAVINGS_THRESHOLDS);
  const referenceDateKey = normalizeDateKey(referenceDate) || new Date().toISOString().slice(0, 10);
  const groups = groupNormalizedTransactions(transactions, { minAmount: 0 });
  const recurringIds = new Set(candidates.flatMap((candidate) => candidate.transactionIds || []).map(String));
  const candidateKeys = new Set(candidates.map((candidate) => safeProviderId(candidate.providerName)).filter(Boolean));
  const explicitActivity = (Array.isArray(activitySignals) ? activitySignals : []).map(normalizeActivitySignal).filter(Boolean);
  const priceHikes = [];
  const zombieCandidates = [];
  const trialConversions = [];

  for (const [key, rawGroup] of groups.entries()) {
    const sorted = rawGroup.sort((left, right) => left.date.localeCompare(right.date));
    if (sorted.length < 2) continue;
    const latest = sorted[sorted.length - 1];
    const priorSixMonths = sorted
      .slice(0, -1)
      .filter((transaction) => {
        const age = daysBetween(transaction.date, latest.date);
        return Number.isFinite(age) && age > 0 && age <= 183;
      });
    const baseline = median(priorSixMonths.map((transaction) => transaction.amount));
    if (priorSixMonths.length >= 2 && baseline && latest.amount > baseline * (1 + config.priceHikePct)) {
      const pctIncrease = roundMoney((latest.amount - baseline) / baseline);
      priceHikes.push({
        id: signalId("price_hike", key, latest.date),
        providerName: latest.label,
        canonicalMerchantKey: key,
        previousMedianAmount: roundMoney(baseline),
        currentAmount: latest.amount,
        pctIncrease,
        detectedAt: latest.date,
        confidence: priorSixMonths.length >= 3 ? "high" : priorSixMonths.length >= 2 ? "medium" : "low",
        evidence: {
          trailingMonths: 6,
          priorChargeCount: priorSixMonths.length,
          transactionIds: [latest.id, ...priorSixMonths.map((transaction) => transaction.id).slice(-3)],
        },
      });
    }

    const first = sorted[0];
    const second = sorted[1];
    const daysSinceSecond = daysBetween(second.date, referenceDateKey);
    const materiallyConverted =
      first.amount <= 1 ||
      (second.amount > 0 && first.amount < second.amount * Math.max(0, 1 - config.trialConversionPct));
    if (
      materiallyConverted &&
      Number.isFinite(daysSinceSecond) &&
      daysSinceSecond >= 0 &&
      daysSinceSecond <= config.trialConversionWindowDays
    ) {
      trialConversions.push({
        id: signalId("trial_conversion", key, second.date),
        providerName: second.label,
        canonicalMerchantKey: key,
        trialAmount: first.amount,
        paidAmount: second.amount,
        conversionDate: second.date,
        daysSinceConversion: daysSinceSecond,
        confidence: first.amount <= 1 ? "high" : first.amount <= second.amount * 0.5 ? "medium" : "low",
        evidence: {
          transactionIds: [first.id, second.id],
        },
      });
    }
  }

  for (const candidate of candidates) {
    const key = safeProviderId(candidate.providerName);
    if (!key || !candidateKeys.has(key)) continue;
    const renewalOrChargeDate = normalizeDateKey(candidate.renewalDate) || referenceDateKey;
    const activitySince = shiftDays(referenceDateKey, -config.zombieLookbackDays);
    const hasExplicitActivity = explicitActivity.some((signal) => {
      const age = daysBetween(signal.date, referenceDateKey);
      return signal.key === key && Number.isFinite(age) && age >= 0 && age <= config.zombieLookbackDays;
    });
    const nonBillingActivity = (groups.get(key) || []).some((transaction) => {
      const age = daysBetween(transaction.date, referenceDateKey);
      return Number.isFinite(age) && age >= 0 && age <= config.zombieLookbackDays && !recurringIds.has(String(transaction.id));
    });
    if (hasExplicitActivity || nonBillingActivity) continue;
    zombieCandidates.push({
      id: signalId("zombie", key, renewalOrChargeDate),
      providerName: candidate.providerName,
      canonicalMerchantKey: key,
      lastChargeDate: normalizeDateKey(candidate.renewalDate) || null,
      lastActivityDate: null,
      lookbackDays: config.zombieLookbackDays,
      confidence: explicitActivity.length > 0 ? "high" : candidate.occurrenceCount >= 3 ? "medium" : "low",
      evidence: {
        activitySignalSourcesChecked: explicitActivity.length > 0 ? ["explicit_activity"] : ["transaction_fallback"],
        billingTransactionIds: Array.isArray(candidate.transactionIds) ? candidate.transactionIds.slice(-6) : [],
        activitySince,
      },
    });
  }

  return { priceHikes, zombieCandidates, trialConversions };
}

const BUNDLE_DEFINITIONS = [
  {
    id: "apple_one",
    bundleName: "Apple One",
    providerName: "Apple",
    bundleMonthlyAmount: 37.95,
    servicePatterns: [
      { key: "icloud", label: "iCloud+", pattern: /\bicloud\b|\bcloud\b/i },
      { key: "music", label: "Apple Music", pattern: /\bapple\s*music\b|\bmusic\b/i },
      { key: "tv", label: "Apple TV+", pattern: /\btv\+\b|\bapple\s*tv\b/i },
      { key: "arcade", label: "Apple Arcade", pattern: /\barcade\b/i },
      { key: "news", label: "Apple News+", pattern: /\bnews\+?\b/i },
      { key: "fitness", label: "Apple Fitness+", pattern: /\bfitness\+?\b/i },
    ],
  },
  {
    id: "disney_bundle",
    bundleName: "Disney Bundle",
    providerName: "Disney",
    bundleMonthlyAmount: 16.99,
    servicePatterns: [
      { key: "disney", label: "Disney+", pattern: /\bdisney\+?\b/i },
      { key: "hulu", label: "Hulu", pattern: /\bhulu\b/i },
      { key: "espn", label: "ESPN+", pattern: /\bespn\+?\b/i },
    ],
  },
];

function detectServiceBundleOpportunities(candidates = [], referenceDate = null) {
  const referenceDateKey = normalizeDateKey(referenceDate) || new Date().toISOString().slice(0, 10);
  const opportunities = [];
  for (const bundle of BUNDLE_DEFINITIONS) {
    const services = new Map();
    for (const candidate of candidates) {
      const text = `${candidate.providerName || ""} ${candidate.category || ""} ${candidate.stackParentName || ""}`;
      for (const service of bundle.servicePatterns) {
        if (!service.pattern.test(text)) continue;
        const monthlyAmount = Number(candidate.monthlyAmount ?? candidate.amount ?? 0) || 0;
        const existing = services.get(service.key);
        if (!existing || monthlyAmount > existing.monthlyAmount) {
          services.set(service.key, {
            key: service.key,
            label: service.label,
            monthlyAmount,
            providerName: candidate.providerName,
          });
        }
      }
    }
    const matched = [...services.values()];
    if (matched.length < 2) continue;
    const currentMonthlyAmount = roundMoney(matched.reduce((sum, service) => sum + service.monthlyAmount, 0));
    const savingsMonthlyAmount = roundMoney(currentMonthlyAmount - bundle.bundleMonthlyAmount);
    if (savingsMonthlyAmount <= 0) continue;
    opportunities.push({
      id: signalId("bundle", bundle.id, referenceDateKey),
      providerName: bundle.providerName,
      bundleName: bundle.bundleName,
      canonicalMerchantKey: bundle.id,
      serviceCount: matched.length,
      services: matched.map((service) => service.label),
      currentMonthlyAmount,
      bundleMonthlyAmount: bundle.bundleMonthlyAmount,
      savingsMonthlyAmount,
      detectedAt: referenceDateKey,
      confidence: matched.length >= 3 ? "high" : "medium",
      evidence: {
        matchedServices: matched.map((service) => service.label),
      },
    });
  }
  return opportunities;
}

function classifyCandidate(candidate) {
  const text = `${candidate.providerName} ${candidate.category || ""}`;
  if (BILL_CATEGORY_PATTERN.test(text)) return "bill";
  if (SUBSCRIPTION_CATEGORY_PATTERN.test(text)) return "subscription";
  return candidate.source === "user_entered" ? "subscription" : "unknown";
}

function confidenceForCandidate(candidate) {
  if (candidate.source === "user_entered") return "high";
  if (candidate.occurrenceCount >= 3 && candidate.amountStable && candidate.cadence !== "unknown") return "high";
  if (candidate.occurrenceCount >= 2 && candidate.amountStable) return "medium";
  return "low";
}

function monthlyAmountForRenewal(renewal) {
  const amount = Math.max(0, Number(renewal?.amount) || 0);
  const interval = Math.max(1, Number(renewal?.interval) || 1);
  const unit = String(renewal?.intervalUnit || "months").toLowerCase();
  if (unit.startsWith("week")) return amount * (52 / 12) / interval;
  if (unit.startsWith("year")) return amount / (12 * interval);
  if (unit.startsWith("quarter")) return amount / (3 * interval);
  if (unit === "one-time") return 0;
  return amount / interval;
}

function prepareTransactionsForRecurringDetector(transactions = []) {
  return (Array.isArray(transactions) ? transactions : []).map((transaction) => {
    const label = getTransactionLabel(transaction);
    const stackInfo = stackInfoForLabel(label);
    const effectiveLabel = stackInfo?.childName || label;
    return {
      ...transaction,
      merchantName: effectiveLabel,
      name: effectiveLabel,
      description: effectiveLabel,
      originalDescription: label,
      _subscriptionSavingsStackInfo: stackInfo,
    };
  });
}

function averageCycleAmountCents(candidate, transactionById) {
  const amounts = (candidate.transactionIds || [])
    .map((id) => transactionById.get(String(id)))
    .map((transaction) => getTransactionAmount(transaction))
    .filter((amount) => Number.isFinite(amount) && amount > 0);
  if (!amounts.length) return candidate.cycleAmountCents || 0;
  return Math.round((amounts.reduce((sum, amount) => sum + amount, 0) / amounts.length) * 100);
}

function detectRecurringFromTransactions(transactions = []) {
  const detectorTransactions = prepareTransactionsForRecurringDetector(transactions);
  const transactionById = new Map();
  for (const transaction of detectorTransactions) {
    const id = String(transaction.transaction_id || transaction.id || transaction.transactionId || "");
    if (id) transactionById.set(id, transaction);
  }
  return detectRecurringCharges(detectorTransactions, { minAmountCents: 200, includePossibleAnnual: false })
    .map((candidate) => {
      const latestTransaction = transactionById.get(String(candidate.transactionIds?.[candidate.transactionIds.length - 1] || ""));
      const stackInfo = latestTransaction?._subscriptionSavingsStackInfo || stackInfoForLabel(candidate.displayName || candidate.providerName);
      const providerName = stackInfo?.childName || candidate.displayName || candidate.providerName || "Recurring charge";
      const key = safeProviderId(candidate.merchantKey || providerName);
      const cadence = cadenceInfoForClient(candidate.cadence);
      const cycleAmountCents = averageCycleAmountCents(candidate, transactionById);
      return {
        id: key,
        providerId: null,
        providerName,
        category: candidate.category === "services" ? "subscription" : candidate.category || "unknown",
        canonicalMerchantKey: key,
        source: "existing_app_record",
        cadence: candidate.cadence || cadence.cadence,
        cadenceDays: cadence.days,
        monthlyAmount: roundMoney((cycleAmountCents * cadence.monthlyMultiplier) / 100),
        annualAmount: roundMoney((cycleAmountCents * cadence.annualMultiplier) / 100),
        renewalDate: candidate.nextDue || null,
        occurrenceCount: candidate.occurrenceCount || 0,
        amountStable: candidate.amountStability !== "variable",
        transactionIds: Array.isArray(candidate.transactionIds) ? candidate.transactionIds.map(String).slice(-6) : [],
        stackParentMerchant: stackInfo?.parentMerchant || null,
        stackParentName: stackInfo?.parentName || null,
        stackChildStatus: stackInfo?.childStatus || null,
        stackReviewRequired: Boolean(stackInfo?.reviewRequired),
      };
    });
}

function detectRecurringFromManualRenewals(renewals = []) {
  return (Array.isArray(renewals) ? renewals : [])
    .filter((renewal) => renewal && renewal.isCancelled !== true && !renewal.archivedAt)
    .map((renewal) => {
      const providerName = cleanMerchantDisplayName(renewal.name || renewal.title || "Recurring charge") || "Recurring charge";
      const isSkipped = renewal.status === "skipped";
      const activeMonthlyAmount = roundMoney(monthlyAmountForRenewal(renewal));
      if (activeMonthlyAmount <= 0 && !isSkipped) return null;
      const monthlyAmount = isSkipped ? 0 : activeMonthlyAmount;
      const explicitParent = normalizeMerchantName(renewal.stackParentMerchant || renewal.stackParentName || "");
      const chargedToParent = normalizeMerchantName(renewal.chargedTo || renewal.source || "");
      const stackParentMerchant = explicitParent || (STACK_PARENT_MERCHANTS.has(chargedToParent) ? chargedToParent : null);
      const stackInfo = stackParentMerchant
        ? {
            parentMerchant: stackParentMerchant,
            parentName: displayStackParentName(stackParentMerchant),
            childName: providerName,
            childStatus: renewal.stackChildStatus || "identified",
            reviewRequired: Boolean(renewal.stackReviewRequired),
          }
        : null;
      return {
        id: [safeProviderId(providerName), normalizeDateKey(renewal.nextDue) || "manual"].filter(Boolean).join("_").replace(/[^a-z0-9_-]+/g, "_").slice(0, 80),
        providerId: null,
        providerName,
        category: String(renewal.category || "subscription"),
        canonicalMerchantKey: safeProviderId(providerName),
        source: "user_entered",
        cadence: String(renewal.intervalUnit || "months"),
        cadenceDays: 30,
        monthlyAmount,
        annualAmount: roundMoney(monthlyAmount * 12),
        renewalDate: normalizeDateKey(renewal.nextDue),
        occurrenceCount: 1,
        amountStable: true,
        transactionIds: [],
        status: renewal.status || "active",
        skipDate: normalizeDateKey(renewal.skipDate || renewal.skippedAt),
        originalRenewalDate: normalizeDateKey(renewal.originalRenewalDate),
        nextActiveRenewalDate: normalizeDateKey(renewal.nextActiveRenewalDate),
        stackParentMerchant: stackInfo?.parentMerchant || null,
        stackParentName: stackInfo?.parentName || null,
        stackChildStatus: stackInfo?.childStatus || null,
        stackReviewRequired: Boolean(stackInfo?.reviewRequired),
      };
    })
    .filter(Boolean);
}

function getCatalogProviders(providerCatalog) {
  const validation = validateSubscriptionSavingsProviderCatalog(providerCatalog);
  return validation.valid ? providerCatalog.providers : [];
}

function findCatalogProvider(candidate, providers = []) {
  const candidateKey = safeProviderId(candidate.providerName);
  return providers.find((provider) => {
    if (provider.providerId === candidate.providerId) return true;
    const names = [provider.displayName, ...(provider.aliases || [])];
    return names.some((name) => {
      const key = safeProviderId(name);
      return key && (candidateKey === key || candidateKey.includes(key) || key.includes(candidateKey));
    });
  }) || null;
}

function hasCatalogClaim(provider, claimType) {
  return Boolean(provider?.claims?.some((claim) =>
    claim.claimType === claimType &&
    Array.isArray(claim.sourceUrls) &&
    claim.sourceUrls.length > 0
  ));
}

function estimateSavings(candidate, classification, catalogProvider) {
  const monthly = Math.max(0, Number(candidate.monthlyAmount) || 0);
  const annual = Math.max(0, Number(candidate.annualAmount) || monthly * 12);
  const hasRetentionClaim = hasCatalogClaim(catalogProvider, "retention_offer");
  const highRatio = classification === "bill" ? 0.1 : hasRetentionClaim ? 0.2 : 1;
  const monthlyHigh = roundMoney(monthly * highRatio);
  const annualHigh = roundMoney(annual * highRatio);
  return {
    estimateType: hasRetentionClaim ? "provider_published" : "unknown",
    monthlyEstimate: null,
    annualEstimate: null,
    monthlyEstimateLow: 0,
    monthlyEstimateHigh: monthlyHigh,
    annualEstimateLow: 0,
    annualEstimateHigh: annualHigh,
    confidence: hasRetentionClaim || classification === "bill" ? "medium" : "low",
    claimSourceUrls: hasRetentionClaim
      ? catalogProvider.claims
          .filter((claim) => claim.claimType === "retention_offer")
          .flatMap((claim) => claim.sourceUrls)
          .slice(0, 3)
      : [],
    copy: "Estimated range is conservative and can be zero. Catalyst does not guarantee savings.",
  };
}

function buildEngineAction({ action, label, url = null, actionFlags, blockedReasons = [], reason }) {
  const flagEnabled = actionFlags[action] === true;
  const finalBlockedReasons = [
    ...(flagEnabled ? [] : ["action_flag_disabled"]),
    ...blockedReasons,
  ];
  return {
    action,
    enabled: flagEnabled && finalBlockedReasons.length === 0,
    label,
    url,
    reason,
    blocked_reasons: finalBlockedReasons,
    requiresUserConfirmation: true,
  };
}

function buildCandidateActions(candidate, classification, catalogProvider, actionFlags) {
  const manageUrl = catalogProvider?.manageUrl || null;
  return [
    buildEngineAction({
      action: "verify_charge",
      label: "Verify charge",
      actionFlags,
      reason: "Manual user review only. No transaction changes are made.",
    }),
    buildEngineAction({
      action: "renewal_reminder",
      label: "Set renewal reminder",
      actionFlags,
      blockedReasons: candidate.renewalDate ? [] : ["renewal_date_missing"],
      reason: "Manual reminder request only. No notification is scheduled by this backend engine.",
    }),
    buildEngineAction({
      action: "cancel",
      label: "Review cancellation",
      url: manageUrl,
      actionFlags,
      blockedReasons: classification === "bill" ? ["essential_bill_review_first"] : [],
      reason: "Manual user-initiated cancellation review only. Catalyst never auto-cancels.",
    }),
    buildEngineAction({
      action: "request_bill_review",
      label: "Request bill review",
      actionFlags,
      blockedReasons: classification === "subscription" ? ["not_bill_review_candidate"] : [],
      reason: "Manual bill review request only. No provider contact is made.",
    }),
    buildEngineAction({
      action: "request_retention_offer",
      label: "Request retention offer",
      actionFlags,
      blockedReasons: hasCatalogClaim(catalogProvider, "retention_offer") ? [] : ["catalog_claim_missing"],
      reason: "Manual retention request only and only when a sourced catalog claim exists.",
    }),
  ];
}

function itemFromCandidate(candidate, providerCatalog, actionFlags) {
  const providers = getCatalogProviders(providerCatalog || SUBSCRIPTION_SAVINGS_PROVIDER_CATALOG_SEED);
  const catalogProvider = findCatalogProvider(candidate, providers);
  const classification = classifyCandidate(candidate);
  const savings = estimateSavings(candidate, classification, catalogProvider);
  const confidence = confidenceForCandidate(candidate);
  return {
    id: candidate.id,
    providerId: catalogProvider?.providerId || candidate.providerId || null,
    providerName: catalogProvider?.displayName || candidate.providerName,
    category: classification,
    canonicalMerchantKey: candidate.canonicalMerchantKey || safeProviderId(candidate.providerName),
    cadence: candidate.cadence || null,
    source: candidate.source,
    confidence,
    monthlyAmount: candidate.monthlyAmount,
    annualAmount: candidate.annualAmount,
    renewalDate: candidate.renewalDate,
    evidence: {
      userVisibleDescription: candidate.source === "user_entered"
        ? "Existing manual renewal record."
        : `${candidate.occurrenceCount} recurring existing transaction charges detected with stable timing and amount.`,
      transactionIds: candidate.transactionIds,
    },
    savings,
    actions: buildCandidateActions(candidate, classification, catalogProvider, actionFlags),
    warnings: [
      "No auto-cancel, provider contact, Plaid fetch, or guaranteed savings is performed.",
      ...(catalogProvider ? [] : ["Merchant-specific claims suppressed because no catalog-backed provider match was found."]),
    ],
    status: candidate.status || "active",
    skipDate: candidate.skipDate || null,
    originalRenewalDate: candidate.originalRenewalDate || null,
    nextActiveRenewalDate: candidate.nextActiveRenewalDate || null,
    stackParentMerchant: candidate.stackParentMerchant || null,
    stackParentName: candidate.stackParentName || null,
    stackChildStatus: candidate.stackChildStatus || null,
    stackReviewRequired: Boolean(candidate.stackReviewRequired),
  };
}

function buildSkippedRenewalSignals(candidates = []) {
  return candidates
    .filter((candidate) => candidate?.status === "skipped")
    .map((candidate) => ({
      id: signalId("skipped", candidate.canonicalMerchantKey || safeProviderId(candidate.providerName), candidate.skipDate || candidate.originalRenewalDate || "renewal"),
      providerName: candidate.providerName,
      canonicalMerchantKey: candidate.canonicalMerchantKey || safeProviderId(candidate.providerName),
      skipDate: candidate.skipDate || null,
      originalRenewalDate: candidate.originalRenewalDate || candidate.renewalDate || null,
      nextActiveRenewalDate: candidate.nextActiveRenewalDate || null,
      confidence: "high",
    }));
}

function buildSubscriptionStacks(items = []) {
  const groups = new Map();
  for (const item of items) {
    const parentMerchant = normalizeMerchantName(item.stackParentMerchant || item.stackParentName || "");
    if (!parentMerchant) continue;
    const group = groups.get(parentMerchant) || {
      id: `stack_${safeProviderId(parentMerchant)}`,
      parentMerchant,
      parentName: item.stackParentName || displayStackParentName(parentMerchant),
      totalMonthlyAmount: 0,
      childCount: 0,
      flags: [],
      children: [],
    };
    group.childCount += 1;
    if (item.status !== "skipped") group.totalMonthlyAmount = roundMoney(group.totalMonthlyAmount + (Number(item.monthlyAmount) || 0));
    if (item.status === "skipped") group.flags.push("skipped");
    if (item.stackReviewRequired || item.stackChildStatus === "unidentified") group.flags.push("review");
    group.children.push({
      id: item.id,
      providerName: item.providerName,
      monthlyAmount: item.monthlyAmount,
      cadence: item.cadence,
      renewalDate: item.renewalDate,
      status: item.status || "active",
      confidence: item.confidence || "low",
      flags: [
        ...(item.status === "skipped" ? ["skipped"] : []),
        ...(item.stackReviewRequired || item.stackChildStatus === "unidentified" ? ["review"] : []),
      ],
    });
    groups.set(parentMerchant, group);
  }
  return [...groups.values()]
    .map((group) => ({
      ...group,
      flags: [...new Set(group.flags)],
      children: group.children.slice(0, 12),
    }))
    .sort((left, right) => right.totalMonthlyAmount - left.totalMonthlyAmount);
}

function isEngineEnabled(config, explicitEnabled) {
  if (explicitEnabled === true) return true;
  if (!config) return false;
  return Boolean(
      config.featureFlags?.[ENGINE_ENABLED_FLAG] === true &&
      config.featureFlags?.detector === true &&
      config.featureFlags?.rulesEngine === true &&
      config.killSwitches?.allSubscriptionSavings !== true &&
      config.killSwitches?.backendEngine !== true
  );
}

function buildMergeConflict(backendCandidate, clientCandidate) {
  const backendKey = backendCandidate?.canonicalMerchantKey || safeProviderId(backendCandidate?.providerName);
  const clientKey = clientCandidate?.canonicalMerchantKey || safeProviderId(clientCandidate?.providerName);
  const cadenceDiffers = Boolean(backendCandidate?.cadence && clientCandidate?.cadence && backendCandidate.cadence !== clientCandidate.cadence);
  const keyDiffers = Boolean(backendKey && clientKey && backendKey !== clientKey);
  const amountDiffers = Math.abs((Number(backendCandidate?.monthlyAmount) || 0) - (Number(clientCandidate?.monthlyAmount) || 0)) > 1;
  if (!cadenceDiffers && !keyDiffers && !amountDiffers) return null;
  return {
    id: signalId("merge_conflict", backendKey || clientKey || "subscription"),
    providerName: backendCandidate?.providerName || clientCandidate?.providerName || "Recurring charge",
    canonicalMerchantKey: backendKey || clientKey || "unknown",
    debugOnly: true,
    backend: {
      source: backendCandidate?.source || "backend",
      cadence: backendCandidate?.cadence || "unknown",
      canonicalMerchantKey: backendKey || null,
      monthlyAmount: backendCandidate?.monthlyAmount ?? null,
    },
    client: {
      source: clientCandidate?.source || "client_detector",
      cadence: clientCandidate?.cadence || "unknown",
      canonicalMerchantKey: clientKey || null,
      monthlyAmount: clientCandidate?.monthlyAmount ?? null,
    },
    conflicts: [
      ...(keyDiffers ? ["canonical_merchant_key"] : []),
      ...(cadenceDiffers ? ["cadence"] : []),
      ...(amountDiffers ? ["monthly_amount"] : []),
    ],
    resolution: "backend_wins",
  };
}

export function runSubscriptionSavingsEngineV1(input = {}, options = {}) {
  const config = options.config || buildSubscriptionSavingsConfig(options.env || {});
  if (!isEngineEnabled(config, options.enabled)) {
    return cloneAuditSavingsExample("disabledEmpty");
  }

  const actionFlags = coerceBooleanObject(
    options.actionFlags || input.actionFlags || config.actionPolicy?.perActionFlags,
    DEFAULT_SUBSCRIPTION_SAVINGS_ACTION_FLAGS
  );
  const providerCatalog = input.providerCatalog || options.providerCatalog || SUBSCRIPTION_SAVINGS_PROVIDER_CATALOG_SEED;
  const transactionCandidates = detectRecurringFromTransactions([
    ...(Array.isArray(input.transactions) ? input.transactions : []),
    ...(Array.isArray(input.plaidTransactions) ? input.plaidTransactions : []),
    ...(Array.isArray(input.manualTransactions) ? input.manualTransactions : []),
  ]);
  const manualCandidates = detectRecurringFromManualRenewals(input.renewals || input.manualRenewals || []);
  const clientCandidates = [
    ...(Array.isArray(input.clientDetectedSubscriptions) ? input.clientDetectedSubscriptions : []),
    ...(Array.isArray(input.clientDetectedRenewals) ? input.clientDetectedRenewals : []),
    ...(Array.isArray(input.detectedSubscriptions) ? input.detectedSubscriptions : []),
  ].map(normalizeClientSubscription).filter(Boolean);
  const backendCandidates = [...transactionCandidates, ...manualCandidates];
  const candidatesByKey = new Map();
  for (const candidate of backendCandidates) {
    const key = candidate?.canonicalMerchantKey || safeProviderId(candidate?.providerName);
    if (!key || candidatesByKey.has(key)) continue;
    candidatesByKey.set(key, candidate);
  }
  const mergeConflicts = [];
  for (const candidate of clientCandidates) {
    const key = candidate?.canonicalMerchantKey || safeProviderId(candidate?.providerName);
    if (!key) continue;
    const backendCandidate = candidatesByKey.get(key);
    if (backendCandidate) {
      const conflict = buildMergeConflict(backendCandidate, candidate);
      if (conflict) mergeConflicts.push(conflict);
      continue;
    }
    candidatesByKey.set(key, candidate);
  }
  const allTransactions = [
    ...(Array.isArray(input.transactions) ? input.transactions : []),
    ...(Array.isArray(input.plaidTransactions) ? input.plaidTransactions : []),
    ...(Array.isArray(input.manualTransactions) ? input.manualTransactions : []),
  ];
  const signals = {
    ...detectSubscriptionSignals({
      transactions: allTransactions,
      candidates: [...candidatesByKey.values()],
      activitySignals: input.activitySignals || input.usageSignals || [],
      thresholds: config.thresholds,
      referenceDate: input.referenceDate || options.referenceDate,
    }),
    bundleOpportunities: detectServiceBundleOpportunities([...candidatesByKey.values()], input.referenceDate || options.referenceDate),
    mergeConflicts,
  };
  signals.skippedRenewals = buildSkippedRenewalSignals([...candidatesByKey.values()]);
  const items = [...candidatesByKey.values()]
    .map((candidate) => itemFromCandidate(candidate, providerCatalog, actionFlags))
    .sort((left, right) => (right.monthlyAmount || 0) - (left.monthlyAmount || 0));
  const stacks = buildSubscriptionStacks(items);

  const monthlyKnownSpend = roundMoney(items.reduce((sum, item) => sum + (Number(item.monthlyAmount) || 0), 0));
  const monthlySavingsHigh = roundMoney(items.reduce((sum, item) => sum + (Number(item.savings.monthlyEstimateHigh) || 0), 0));
  const annualSavingsHigh = roundMoney(items.reduce((sum, item) => sum + (Number(item.savings.annualEstimateHigh) || 0), 0));

  return {
    schemaVersion: SUBSCRIPTION_SAVINGS_SCHEMA_VERSION,
    generatedBy: "backend",
    status: items.length > 0 ? "ready" : "unavailable",
    rulesVersion: config.rulesVersion || SUBSCRIPTION_SAVINGS_RULES_VERSION,
    copyVersion: config.copyVersion || SUBSCRIPTION_SAVINGS_COPY_VERSION,
    catalogVersion: config.catalogVersion || SUBSCRIPTION_SAVINGS_CATALOG_VERSION,
    title: "Subscription savings",
    body: items.length > 0
      ? "Backend-only recurring charge review from existing data."
      : "No recurring subscription candidates were found in existing data.",
    disclaimer: "Catalyst does not cancel services, contact providers, make Plaid calls, or guarantee savings.",
    totals: {
      monthlyKnownSpend,
      estimatedMonthlySavings: null,
      estimatedAnnualSavings: null,
      estimatedMonthlySavingsLow: 0,
      estimatedMonthlySavingsHigh: monthlySavingsHigh,
      estimatedAnnualSavingsLow: 0,
      estimatedAnnualSavingsHigh: annualSavingsHigh,
      savingsGuarantee: false,
    },
    items,
    signals,
    stacks,
    emptyState: {
      title: "No recurring subscriptions found",
      body: "The backend engine only reviews existing transaction and manual renewal data.",
    },
    actionPolicy: {
      allowedActions: [...SUBSCRIPTION_SAVINGS_ALLOWED_ACTIONS],
      prohibitedActions: [...SUBSCRIPTION_SAVINGS_PROHIBITED_ACTIONS],
      perActionFlags: actionFlags,
    },
  };
}

function emptyActionCountMap() {
  return Object.fromEntries(SUBSCRIPTION_SAVINGS_ALLOWED_ACTIONS.map((action) => [action, 0]));
}

export function buildSubscriptionSavingsShadowTelemetry(section = {}, options = {}) {
  const items = Array.isArray(section.items) ? section.items : [];
  const actionTypeCounts = emptyActionCountMap();
  const blockedActionTypeCounts = emptyActionCountMap();
  let blocked = 0;

  for (const item of items) {
    for (const action of Array.isArray(item.actions) ? item.actions : []) {
      if (!ALLOWED_ACTION_SET.has(action.action)) continue;
      actionTypeCounts[action.action] += 1;
      if (action.enabled !== true || (Array.isArray(action.blocked_reasons) && action.blocked_reasons.length > 0)) {
        blockedActionTypeCounts[action.action] += 1;
        blocked += 1;
      }
    }
  }

  return {
    schemaVersion: SUBSCRIPTION_SAVINGS_SCHEMA_VERSION,
    mode: "shadow",
    status: typeof section.status === "string" ? section.status : "unavailable",
    detected: items.length,
    blocked,
    surfaced: Math.max(0, Number(options.surfaced) || 0),
    actionTypeCounts,
    blockedActionTypeCounts,
    monthlyKnownSpend: section.totals?.monthlyKnownSpend ?? 0,
    estimatedMonthlySavingsLow: section.totals?.estimatedMonthlySavingsLow ?? 0,
    estimatedMonthlySavingsHigh: section.totals?.estimatedMonthlySavingsHigh ?? 0,
    estimatedAnnualSavingsLow: section.totals?.estimatedAnnualSavingsLow ?? 0,
    estimatedAnnualSavingsHigh: section.totals?.estimatedAnnualSavingsHigh ?? 0,
    savingsGuarantee: false,
    rulesVersion: section.rulesVersion || SUBSCRIPTION_SAVINGS_RULES_VERSION,
    copyVersion: section.copyVersion || SUBSCRIPTION_SAVINGS_COPY_VERSION,
    catalogVersion: section.catalogVersion || SUBSCRIPTION_SAVINGS_CATALOG_VERSION,
  };
}

export function buildSubscriptionSavingsConfig(env = {}) {
  const override = readJsonEnv(env, "SUBSCRIPTION_SAVINGS_CONFIG_JSON") || {};
  const versions = isPlainObject(override.versions) ? override.versions : {};
  const featureFlags = {
    ...coerceBooleanObject(override.featureFlags, DEFAULT_SUBSCRIPTION_SAVINGS_FEATURE_FLAGS),
    plaidEnrichment: false,
    autoCancel: false,
    guaranteedSavingsCopy: false,
  };
  const killSwitches = {
    ...coerceBooleanObject(override.killSwitches, DEFAULT_SUBSCRIPTION_SAVINGS_KILL_SWITCHES),
    plaidCalls: true,
    autoCancel: true,
  };
  const actionFlags = coerceBooleanObject(override.actionFlags, DEFAULT_SUBSCRIPTION_SAVINGS_ACTION_FLAGS);
  const thresholds = coerceThresholdObject(override.thresholds, DEFAULT_SUBSCRIPTION_SAVINGS_THRESHOLDS);
  const providerCatalogUrl =
    isSafeUrl(override.providerCatalogUrl) ? override.providerCatalogUrl :
      isSafeUrl(env.SUBSCRIPTION_SAVINGS_PROVIDER_CATALOG_URL) ? env.SUBSCRIPTION_SAVINGS_PROVIDER_CATALOG_URL :
        null;

  return {
    schemaVersion: SUBSCRIPTION_SAVINGS_SCHEMA_VERSION,
    state: "backend_canonical",
    rulesVersion: isSafeVersion(env.SUBSCRIPTION_SAVINGS_RULES_VERSION)
      ? env.SUBSCRIPTION_SAVINGS_RULES_VERSION
      : isSafeVersion(versions.rulesVersion) ? versions.rulesVersion : SUBSCRIPTION_SAVINGS_RULES_VERSION,
    copyVersion: isSafeVersion(env.SUBSCRIPTION_SAVINGS_COPY_VERSION)
      ? env.SUBSCRIPTION_SAVINGS_COPY_VERSION
      : isSafeVersion(versions.copyVersion) ? versions.copyVersion : SUBSCRIPTION_SAVINGS_COPY_VERSION,
    catalogVersion: isSafeVersion(env.SUBSCRIPTION_SAVINGS_CATALOG_VERSION)
      ? env.SUBSCRIPTION_SAVINGS_CATALOG_VERSION
      : isSafeVersion(versions.catalogVersion) ? versions.catalogVersion : SUBSCRIPTION_SAVINGS_CATALOG_VERSION,
    ota: {
      providerCatalogUrl,
      applyMode: "next_app_restart",
      signedCatalogRequired: true,
    },
    featureFlags,
    killSwitches,
    thresholds,
    actionPolicy: {
      allowedActions: [...SUBSCRIPTION_SAVINGS_ALLOWED_ACTIONS],
      prohibitedActions: [...SUBSCRIPTION_SAVINGS_PROHIBITED_ACTIONS],
      perActionFlags: actionFlags,
      manualUserInitiatedOnly: true,
      appRenderOnly: true,
    },
  };
}
