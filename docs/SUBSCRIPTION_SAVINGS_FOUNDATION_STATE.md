# Subscription Savings Foundation State

Date: 2026-05-13

## Current State

Subscription Savings is backend-owned. The app has no new UI, no new AskAI behavior, no Plaid calls, no auto-cancel behavior, and no guaranteed savings language.

Engine v1 exists as a pure backend function and is disabled by default. It only consumes existing transaction arrays and manual renewal records supplied to it; it does not fetch Plaid or call any provider.

Audit and AskAI integration are present behind disabled flags. When enabled outside shadow mode, the Worker appends a backend-owned `auditSavingsSection` to structured audit JSON. AskAI receives a sanitized structured `AuditSavingsSection` tool block and must cite recommendation ids; raw transaction arrays are stripped before prompt construction. A server-side AskAI output guardrail now enforces valid recommendation citations and replaces unsafe, uncited, invalidly cited, or unsupported provider-specific answers with deterministic fallback/refusal copy.

Shadow mode is present behind `featureFlags.shadowMode` plus an open `killSwitches.shadowMode`. It runs the same backend engine against existing request data, emits aggregate telemetry, and suppresses all user-facing subscription savings output. Shadow telemetry stores counts, savings ranges, action-type counts, and rules/copy/catalog versions only; it does not store merchant names, provider names, transaction ids, or raw financial payloads. The admin telemetry summary includes a `subscriptionSavingsShadow` aggregate.

Golden fixture review is present as a backend-only local/admin diagnostic. It evaluates representative synthetic `AuditSavingsSection` payloads and AskAI outputs for schema validity, detector precision labels, valid recommendation citations, provider-specific refusal behavior, unsafe-language fallback, and guaranteed-savings suppression. The report is aggregate-only and does not expose provider names, transaction ids, user data, or raw AskAI text.

The Worker publishes an inert `/config.subscriptionSavings` contract with:

- `schemaVersion: 1`
- rules, copy, and provider catalog versions
- OTA provider catalog URL shape with `applyMode: "next_app_restart"`
- feature flags that default off for engine, audit section rendering, detector, rules engine, AskAI, Plaid enrichment, auto-cancel, and guaranteed savings copy
- kill switches that default to closed for the full feature and risky subareas
- allowed render/manual action constants and prohibited action constants
- deterministic v1 engine output with conservative savings ranges and per-action `blocked_reasons`
- audit append and AskAI explanation constraints behind default-off flags
- shadow generation behind default-off flag with aggregate telemetry and `surfaced: 0`
- server-side AskAI output enforcement behind the same default-off AskAI flag, with aggregate pass/fallback/refusal telemetry
- aggregate-only golden fixture review available through admin/debug paths, with no surfacing or flag changes

## Files

- `worker/src/lib/subscriptionSavingsFoundation.js`
  - v1 `AuditSavingsSection` JSON schema
  - hand-written section validator
  - provider catalog JSON schema
  - provider catalog validator
  - empty seed catalog shape
  - examples
  - allowed/prohibited action policy constants
  - default feature flags and kill switches
  - `/config` builder
  - backend-only engine v1 detector, classifier, action builder, and savings estimator
  - aggregate-only shadow telemetry builder
- `worker/src/routes/telemetryRoutes.js`
  - aggregates `subscription_savings_shadow_generated` telemetry in the admin summary.
  - aggregates AskAI subscription-savings guardrail pass/fallback/refusal telemetry without raw prompts, responses, or provider names.
- `worker/src/routes/systemRoutes.js`
  - publishes the inert `subscriptionSavings` config shape.
  - serves the admin-only aggregate golden fixture review at `/api/admin/subscription-savings-golden`.
- `worker/src/chatPromptBuilders.js`
  - adds the structured AskAI `audit_savings_section` tool block and provider-specific refusal constraints.
- `worker/src/lib/subscriptionSavingsGoldenReviewer.js`
  - defines synthetic golden fixtures and builds an aggregate-only reviewer report for schema, detector-label, citation, provider-specific refusal, unsafe-language fallback, and guaranteed-savings checks.
- `worker/src/lib/subscriptionSavingsGoldenReviewer.test.js`
  - verifies expected-good fixtures pass, expected-bad fixtures fail safely, reports remain aggregate-only, and fixture review performs no network/Plaid calls.
- `worker/src/index.js`
  - computes/attaches `AuditSavingsSection` for audit and AskAI only when integration flags are enabled and shadow mode is not enabled.
  - emits shadow telemetry when shadow mode is enabled, without attaching recommendations to audit or AskAI.
  - enforces AskAI subscription-savings citation and provider-specific safety output guardrails only when the AskAI flag produced a structured `AuditSavingsSection`.
- `worker/src/lib/subscriptionSavingsFoundation.test.js`
  - validates examples, rejects guaranteed savings, rejects unsourced provider claims, verifies default-off config, and covers engine v1 plus aggregate shadow telemetry behavior.
- `worker/src/index.test.js`
  - covers `/config.subscriptionSavings`, disabled/off behavior, audit/AskAI integration gates, shadow telemetry without surfacing, AskAI output guardrail fallback/refusal/pass telemetry, and the admin-only aggregate golden review endpoint.

## Rollback

Disable by leaving `featureFlags.shadowMode: false` or `killSwitches.shadowMode: true`. Full code rollback is reverting `worker/src/lib/subscriptionSavingsFoundation.js`, `worker/src/lib/subscriptionSavingsFoundation.test.js`, `worker/src/lib/subscriptionSavingsGoldenReviewer.js`, `worker/src/lib/subscriptionSavingsGoldenReviewer.test.js`, `worker/src/routes/telemetryRoutes.js`, this state doc, and the integration/config additions in `worker/src/index.js`, `worker/src/routes/systemRoutes.js`, `worker/src/chatPromptBuilders.js`, and `worker/src/index.test.js`.

## Next Step

Run shadow mode and golden fixture review on internal/test traffic until telemetry shows stable detector precision, no unexpected blocked/action mix, `surfaced` remains zero, AskAI guardrail fallback/refusal rates are understood, golden reports have zero unexpected failures, and savings ranges are conservative enough for manual review. Keep app UI, Plaid calls, and auto-cancel unchanged until a separate UI contract is approved.
