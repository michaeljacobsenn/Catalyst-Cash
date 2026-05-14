# Plaid ROI Phase 1 Attribution State

Date: 2026-05-13

Phase 1 adds cost attribution plumbing and aggregate cohort diagnostics so Plaid usage can be reviewed by tier, source, dataset, and outcome proxy before any institution-limit, refresh-limit, pricing, paywall, UX, or Plaid behavior changes.

## Tickets Completed

1. Designed the Plaid cost attribution data model and implementation sequence.
2. Added additive schema support for `plaid_usage_attribution_daily`.
3. Added `recordPlaidUsageAttributionDaily()` for aggregate attribution writes.
4. Wired the attribution writer next to existing Plaid usage writes.
5. Refined admin aggregate output for margin review.
6. Added outcome join feasibility diagnostics for Plaid telemetry device-to-actor coverage.
7. Added ledger-preview-to-upgrade aggregate windows.
8. Added cap-hit-to-upgrade aggregate windows.
9. Added refresh-demand-to-engagement aggregate windows.
10. Added stale/reconnect friction aggregate windows.
11. Added Plaid-linked vs manual-only aggregate outcome windows.
12. Added AI cost relationship feasibility diagnostics.
13. Re-verified Phase 1 behavior-neutral scope.

## Attribution Table

`plaid_usage_attribution_daily` stores aggregate rows only:

- `day_key`
- `tier`
- `source`
- `dataset`
- `call_count`
- `item_count`
- `account_count_bucket`
- `updated_at`

Primary key: `(day_key, tier, source, dataset, account_count_bucket)`.

No raw user IDs, item IDs, account IDs, tokens, transactions, balances, account names, or raw Plaid payloads are stored in this table.

## Writer Behavior

`recordPlaidUsageAttributionDaily()` writes best-effort aggregate rows. It normalizes tier, source, dataset, and account-count bucket values, ignores unsupported datasets, and returns safely if the table is missing or a write fails.

The existing `recordPlaidUsageDaily()` path remains preserved for backward compatibility and legacy ROI estimates.

## Wired Sources

Attribution writes are now emitted next to existing successful Plaid usage writes for:

- `direct-balances`
- `direct-liabilities`
- `direct-transactions`
- `webhook`
- `maintenance`
- `manual`
- `deep`

Datasets currently attributed: `balances`, `transactions`, and `liabilities`. `investments` is supported by the helper for future use but is not wired unless an existing usage path safely records it.

## Admin Output

`/api/admin/plaid-roi` includes `phase1CostAttribution`:

- `status`: `unavailable`, `empty`, or `available`
- `totals`: aggregate `calls`, `itemCount`, and `estimatedCost`
- `byTier`
- `bySourceDataset`
- `byTierSourceDataset`
- `unavailable`: explicit notes for historical attribution and AI causal attribution gaps

Admin output remains aggregate-only and does not expose raw identifiers or Plaid payloads.

`/api/admin/plaid-roi` also includes aggregate Phase 1 cohort and feasibility sections:

- `outcomeJoinFeasibility`: Plaid telemetry device coverage and identity alias coverage.
- `ledgerPreviewUpgradeCohort`: `ledger_preview_opened` followed by `ledger_preview_upgraded` over 1d, 7d, and 30d.
- `capHitUpgradeCohort`: `plaid_limit_blocked` followed by upgrade proxy events over 1d, 7d, and 30d.
- `refreshDemandEngagementCohort`: `plaid_refresh_requested` / `plaid_refresh_result` followed by later engagement over 1d, 7d, and 30d.
- `staleReconnectFrictionCohort`: stale snapshot or reconnect failure followed by refresh, reconnect, manual fallback, or support telemetry over 1d, 7d, and 30d.
- `plaidLinkedManualOnlyCohort`: `plaid_link_succeeded` vs `manual_fallback_used` cohorts followed by later outcome proxies over 1d, 7d, and 30d.
- `aiUsageCostJoin`: feasibility-only coverage between Plaid telemetry cohorts, identity aliases, and `ai_usage_daily`.

These sections use counts, rates, buckets, and safe group labels only. They do not return raw user IDs, device IDs, actor IDs, RevenueCat IDs, item IDs, account IDs, tokens, account names, transaction details, or raw telemetry context.

## Behaviors Unchanged

- Institution limits are unchanged.
- Refresh limits, cooldowns, sync triggers, cache behavior, and retry behavior are unchanged.
- Pricing, paywalls, upgrade copy, and UX copy are unchanged.
- No new Plaid API calls were added.
- Requested Plaid datasets are unchanged.
- Admin authorization is unchanged.
- Product eligibility and account filtering are unchanged.

## Unavailable Metrics

- Historical tier/source/dataset attribution before `plaid_usage_attribution_daily` is populated.
- AI-to-Plaid causal cost attribution; Phase 1 reports join feasibility only.
- True paid conversion outside existing proxy events.
- Durable retention cohorts.
- Churn and support-cost causality from Plaid events.
- Historical cohort attribution before Phase 0 telemetry was emitted.
- Precise account-count attribution when a refresh result does not include balances; those rows fall back to `unknown`.
- Complete manual-only classification; Phase 1 infers manual-only from `manual_fallback_used`.
- Complete support burden attribution; Phase 1 only sees support telemetry already present in `telemetry_events`.
- Some cohort surfaces remain coarse or default to `unknown`.

## Verification

Latest Phase 1 verification:

- Worker ROI/admin tests: `node ./node_modules/vitest/vitest.mjs run worker/src/index.test.js --reporter=dot` passed, 136 tests.
- Full unit tests: `npm run test:unit` passed, 115 files and 1286 tests.
- Typecheck: `npm run typecheck` passed.
- E2E smoke: `npm run test:e2e:smoke` passed.
- Diff whitespace check: `git diff --check` passed.

## Next Recommended Tickets

1. Review `/api/admin/plaid-roi` output after enough live Phase 0/Phase 1 data accumulates.
2. Define numeric thresholds for deciding whether to test higher institution limits, refresh expansion, or UI changes.
3. If alias coverage is strong, design a durable aggregate conversion/retention cohort table; do not add it until data review justifies it.
4. If AI join feasibility is strong, design a safe aggregate Plaid-to-AI relationship table; avoid causal claims until experiment design exists.
5. Consider a reversible experiment plan for one narrowly scoped policy change, such as a paid-only refresh intent test or cap-hit upgrade messaging test.
