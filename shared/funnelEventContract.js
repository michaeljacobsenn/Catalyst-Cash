const unique = (...groups) => Object.freeze([...new Set(groups.flat())]);

export const FUNNEL_MILESTONE_EVENT_NAMES = Object.freeze([
  "app_opened",
  "setup_started",
  "setup_intent_selected",
  "setup_completed",
  "first_audit_completed",
  "backup_configured",
  "trial_started",
  "trial_value_notification",
  "trial_expired",
  "trial_converted",
  "converted",
  "churned",
  "bank_connected",
  "first_export",
  "apple_id_linked",
  "pro_unlocked",
  "first_reward_offer_created",
  "first_qualifying_proof",
  "winback_scheduled",
]);

export const REPEATABLE_FUNNEL_EVENT_NAMES = Object.freeze([
  "goals_updated",
  "trial_offer_seen",
  "trial_offer_deferred",
]);

export const VALID_FUNNEL_EVENT_NAMES = unique(
  FUNNEL_MILESTONE_EVENT_NAMES,
  REPEATABLE_FUNNEL_EVENT_NAMES
);

export const PLAID_TELEMETRY_EVENT_NAMES = Object.freeze([
  "plaid_link_started",
  "plaid_link_succeeded",
  "plaid_link_exited",
  "plaid_exchange_failed",
  "plaid_limit_blocked",
  "plaid_refresh_requested",
  "plaid_refresh_result",
  "plaid_stale_snapshot_seen",
  "plaid_reconnect_started",
  "plaid_reconnect_succeeded",
  "plaid_reconnect_failed",
  "manual_fallback_used",
  "ledger_preview_opened",
  "ledger_preview_upgraded",
  "plaid_cost_summary_joined_to_conversion",
]);

export const INTERACTION_EVENT_NAMES = Object.freeze([
  "paywall_viewed",
  "free_gate_hit",
  "demo_loaded",
  "demo_exited",
  "first_best_card_lookup",
  "value_proof_viewed",
  "value_proof_breakdown_opened",
  "freshness_badge_tapped",
  "savings_outcome_recorded",
  "renewal_restored_with_date",
  "renewal_paused",
  "renewal_trial_flag_used",
  "potential_opportunities_viewed",
  "potential_opportunity_cta_tapped",
  "potential_opportunity_action_recorded",
  "potential_opportunity_value_verified",
  "notification_tapped",
  "loyalty_program_added",
  "loyalty_balance_updated",
  "loyalty_expiry_notification_opened",
  "missed_rewards_audit_section_generated",
  "reward_rate_override_report_queued",
  "setup_module_completed",
  "category_correction_saved",
  "setup_plan_preview_shown",
  "setup_personal_value_shown",
  "setup_plan_committed",
  "plan_card_viewed",
  "plan_card_cta_tapped",
]);

export const CLIENT_SUPPORT_EVENT_NAMES = Object.freeze([
  "restore_failed",
  "sync_failed",
  "plaid_reconnect_failed",
  "export_used",
  "vault_sync_failed",
  "recovery_restore_failed",
]);

export const WORKER_INTERNAL_FUNNEL_EVENT_NAMES = Object.freeze([
  "subscription_renewed",
  "paywall_view",
  "chat_sent",
  "audit_run",
  "utility_categorization_used",
]);

export const WORKER_INTERNAL_SUPPORT_EVENT_NAMES = Object.freeze([
  "billing_issue",
  "cancel_scheduled",
  "subscription_uncancelled",
]);

export const CLIENT_INGEST_FUNNEL_EVENT_NAMES = unique(
  VALID_FUNNEL_EVENT_NAMES,
  INTERACTION_EVENT_NAMES,
  PLAID_TELEMETRY_EVENT_NAMES
);

export const ALL_KNOWN_FUNNEL_EVENT_NAMES = unique(
  CLIENT_INGEST_FUNNEL_EVENT_NAMES,
  WORKER_INTERNAL_FUNNEL_EVENT_NAMES
);

export const ALL_KNOWN_SUPPORT_EVENT_NAMES = unique(
  CLIENT_SUPPORT_EVENT_NAMES,
  WORKER_INTERNAL_SUPPORT_EVENT_NAMES
);

export const INTERACTION_CONTEXT_KEY_NAMES = Object.freeze([
  "layoutVariant",
  "requestedVariant",
  "effectiveLayout",
  "experimentArm",
  "cohort",
  "exposureId",
  "configVersion",
  "pricingState",
  "trialEligible",
  "purchasePath",
  "plan",
  "surface",
  "source",
  "mode",
  "category",
  "matchSource",
  "matchMode",
  "hasAmount",
  "healthy",
  "demo",
  "scenarioId",
  "ruleId",
  "outcome",
  "status",
  "badge",
  "variant",
  "reason",
  "gate",
  "tier",
  "priorRealAuditCountBucket",
  "qualifyingValueProof",
  "sourceCountBucket",
  "sourceTypes",
  "hasRealizedProof",
  "sourceType",
  "action",
  "realizedKind",
  "daysToRealizeBucket",
  "daysSinceFirstOpenBucket",
  "permissionGranted",
  "intents",
  "moneyFeeling",
  "coverage",
  "detailCount",
  "module",
  "intentCount",
  "numericCards",
  "primaryIntent",
  "intentOrderApplied",
  "selectedAction",
  "personalValueReady",
]);

export const PLAID_TELEMETRY_CONTEXT_KEY_NAMES = Object.freeze([
  "tier",
  "surface",
  "source",
  "reason",
  "reconnect",
  "manual",
  "background",
  "cooldownState",
  "result",
  "datasets",
  "limit",
  "existingConnectionCount",
  "existingItemCount",
  "connectionCount",
  "refreshedItemCount",
  "cachedItemCount",
  "failedItemCount",
  "retryAfterMs",
  "accountCountBucket",
  "transactionCountBucket",
  "cachedAgeBucket",
  "ageBucket",
  "durationBucket",
  "errorCode",
  "errorType",
  "status",
  "knownIssue",
  "retryable",
  "institutionId",
  "institutionIdKnown",
  "recordType",
  "count",
  "hasPlaid",
  "priorEventSeen",
  "daysSincePreview",
  "tierBefore",
  "plan",
  "linkedItemCount",
  "cost30d",
  "converted",
  "retained",
  "activeDays",
]);

export const CLIENT_FUNNEL_CONTEXT_KEY_NAMES = unique(
  INTERACTION_CONTEXT_KEY_NAMES,
  PLAID_TELEMETRY_CONTEXT_KEY_NAMES
);

const TELEMETRY_EXPOSURE_ID_PATTERN = /^exp_[A-Za-z0-9_-]{8,48}$/;

export function normalizeTelemetryExposureId(value) {
  const normalized = typeof value === "string" ? value.trim() : "";
  return TELEMETRY_EXPOSURE_ID_PATTERN.test(normalized) ? normalized : undefined;
}

export const FUNNEL_PROGRESSION_PATHS = Object.freeze([
  Object.freeze({
    id: "activation",
    label: "Activation",
    events: Object.freeze([
      "setup_started",
      "setup_completed",
      "first_audit_completed",
      "first_qualifying_proof",
    ]),
  }),
  Object.freeze({
    id: "value_before_trial",
    label: "Value before trial",
    events: Object.freeze([
      "setup_personal_value_shown",
      "setup_plan_committed",
      "trial_offer_seen",
      "trial_started",
    ]),
  }),
  Object.freeze({
    id: "trial_start",
    label: "Trial start",
    events: Object.freeze([
      "paywall_viewed",
      "trial_offer_seen",
      "trial_started",
    ]),
  }),
  Object.freeze({
    id: "trial_conversion",
    label: "Trial conversion",
    events: Object.freeze([
      "trial_started",
      "trial_converted",
    ]),
  }),
  Object.freeze({
    id: "trial_expiry",
    label: "Trial expiry",
    events: Object.freeze([
      "trial_started",
      "trial_expired",
    ]),
  }),
  Object.freeze({
    id: "direct_purchase",
    label: "Direct purchase",
    events: Object.freeze([
      "paywall_viewed",
      "converted",
    ]),
    excludeDevicesWithEvents: Object.freeze(["trial_started"]),
  }),
]);

export const ACQUISITION_REPORT_EVENT_NAMES = Object.freeze([
  "app_opened",
  "setup_started",
  "setup_completed",
  "first_audit_completed",
  "first_qualifying_proof",
  "paywall_viewed",
  "trial_offer_seen",
  "trial_started",
  "trial_converted",
  "converted",
  "pro_unlocked",
  "bank_connected",
]);
