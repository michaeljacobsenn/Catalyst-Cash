# Plaid ROI Phase 0 State

Date: 2026-05-13

Phase 0 is a measurement-only foundation for future Plaid ROI decisions. It adds sanitized telemetry, aggregate admin reporting, and tests so institution-limit, refresh-limit, and Plaid-cost decisions can be made from observed behavior instead of assumptions.

## Tickets Completed

1. Added the Phase 0 Plaid telemetry allowlist and sanitized context helpers.
2. Instrumented the Plaid Link funnel for start, success, exit, and exchange failure.
3. Instrumented client-side and server-side institution-limit blocks.
4. Instrumented Plaid refresh request and result paths.
5. Instrumented stale/cached Plaid snapshot exposure.
6. Instrumented Plaid reconnect start, success, and failure outcomes.
7. Instrumented manual fallback usage and ledger preview open/upgrade attribution where existing hooks allowed it.
8. Added aggregate Phase 0 Plaid ROI sections to admin ROI output.
9. Verified the Phase 0 state and documented remaining gaps.

## Events Now Emitted

- `plaid_link_started`
- `plaid_link_succeeded`
- `plaid_link_exited`
- `plaid_exchange_failed`
- `plaid_limit_blocked`
- `plaid_refresh_requested`
- `plaid_refresh_result`
- `plaid_stale_snapshot_seen`
- `plaid_reconnect_started`
- `plaid_reconnect_succeeded`
- `plaid_reconnect_failed`
- `manual_fallback_used`
- `ledger_preview_opened`
- `ledger_preview_upgraded`

`plaid_cost_summary_joined_to_conversion` is allowlisted for Phase 0 but is not emitted yet because a reliable Plaid-cost-to-conversion join does not exist.

## Admin ROI Sections Added

The admin ROI output now exposes aggregate Phase 0 sections for:

- Link funnel: started, succeeded, exited, and exchange failed.
- Limit blocks by tier and source.
- Refresh requested/result by tier, source, and result.
- Stale snapshot exposure by tier and age bucket.
- Reconnect started, succeeded, and failed.
- Manual fallback usage.
- Ledger preview opened/upgraded.
- Plaid usage/cost availability, with unavailable dimensions marked explicitly.
- AI usage/cost join availability, with unavailable causal joins marked explicitly.
- Conversion and retention proxy availability where existing telemetry supports it.

Admin output remains aggregate/bucketed and does not expose raw user IDs, item IDs, account IDs, tokens, transactions, balances, raw Plaid payloads, or raw telemetry payloads.

## Behaviors Intentionally Unchanged

- Institution limits remain unchanged: Free at 1 live institution and Pro at 8 live institutions.
- Refresh limits, cooldowns, sync triggers, cache behavior, and retry behavior remain unchanged.
- Pricing, paywalls, upgrade copy, and UX copy remain unchanged.
- Plaid API call volume and requested Plaid datasets remain unchanged.
- No schema migration was added in Phase 0.
- Telemetry is best-effort only and must not block Link, exchange, sync, reconnect, fallback, ledger, or admin flows.
- Phase 0 does not change product eligibility, account filtering, subscription behavior, or admin authorization.

## Known Blind Spots

- Tier-level Plaid cost attribution is unavailable because `plaid_usage_daily` does not store tier.
- AI-to-Plaid causal cost join is unavailable because no join table or durable causal attribution path exists.
- Some telemetry surfaces are coarse/defaulted where product state is not already available.
- Some telemetry is helper-tested rather than fully rendered-component-tested.
- Support burden, churn, and true retention outcomes are not yet joined to Plaid telemetry.
- `ledger_preview_upgraded` depends on existing upgrade hooks and does not prove causal conversion by itself.

## Next Recommended Tickets

1. Add a reviewed attribution strategy for Plaid cost by tier/source/dataset before any cost-based limit experiment.
2. Join Plaid telemetry to paid conversion and retention proxies using existing identity-safe keys.
3. Add rendered component coverage for coarse UI surfaces where helper tests are currently the main proof.
4. Review Phase 0 admin data after a statistically useful collection window and define experiment thresholds.
5. Only after measurement review, consider reversible experiments for refresh intent, ledger preview conversion, or institution-limit expansion.

## Verification

- `node ./node_modules/vitest/vitest.mjs run src/modules/funnelAnalytics.test.js src/modules/plaidLinkTelemetry.test.js src/modules/plaid.test.js src/modules/usePlaidSync.test.js src/modules/portfolio/plaidStatus.test.ts src/modules/tabs/TransactionFeedTelemetry.test.ts worker/src/index.test.js --reporter=dot`: passed, 7 files and 223 tests.
- `npm run test:unit`: passed, 115 files and 1263 tests.
- `npm run typecheck`: passed.
- `npm run test:e2e:smoke`: passed, dashboard boot to new audit overlay.
- `git diff --check`: passed for tracked changes.
- `git diff --check --no-index /dev/null PLAID_ROI_PHASE0_STATE.md`: passed for this new state doc.
- `git diff --check --no-index /dev/null src/modules/plaidLinkTelemetry.test.js`: passed for the new Plaid Link telemetry test file.
- `git diff --check --no-index /dev/null src/modules/tabs/TransactionFeedTelemetry.test.ts`: passed for the new transaction feed telemetry test file.
