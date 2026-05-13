# Subscription Savings — Backend/OTA Plan

Status: plan only (no code). Owners: backend + AI. Last updated: 2026-05-13.
Companion doc: [SUBSCRIPTION_SAVINGS_SHADOW_ENABLEMENT.md](SUBSCRIPTION_SAVINGS_SHADOW_ENABLEMENT.md)

## Goal

Design a backend-driven subscription management + verified negotiation
suggestion system for Catalyst Cash audits. The app receives policy / rules /
copy through existing OTA/config so updates require only an app restart, not
an App Store release.

## Scope

- Backend deterministic subscription detector / classifier.
- Plaid + manual transaction support.
- Verified-only actions: cancel, downgrade, pause, remove addon, switch
  billing cycle, request bill review, request retention offer, compare
  competitor offer, bundle, renewal reminder, verify charge.
- Audit output integration.
- AskAI guardrails: explain only backend-provided structured recommendations.
- OTA / config delivery and versioning.
- ROI telemetry.

## Rules

- Plan only, no code.
- Backend owns rules / policy / copy.
- App consumes OTA payload and renders safely.
- No invented provider policies.
- No guaranteed savings.
- No deceptive negotiation scripts.
- No auto-cancel.
- No merchant-specific claims unless catalog-backed.
- Deterministic rules before AI.
- Minimal app changes; OTA updates should work after restart.

## 1. Architecture

Pipeline (backend-owned):

```
Transactions (Plaid + manual)
        ↓
[1] Normalizer        → canonical merchant, amount, cadence signal
        ↓
[2] Subscription Detector  → recurrence/amount-stability scoring → SubscriptionCandidate
        ↓
[3] Catalog Resolver  → join to Provider Catalog (vendor, plan tier, addons, billing cycles, known retention paths)
        ↓
[4] Rules Engine (deterministic) → emits zero or more ActionRecommendations per subscription
        ↓
[5] Savings Estimator → conservative low/expected range, flagged when unverified
        ↓
[6] Policy/Copy Composer → attaches OTA-versioned copy, disclaimers, action UX hints
        ↓
[7] Audit Output Assembler → AuditSavingsSection + machine-readable payload for AskAI
```

Component ownership:

- Worker / API: detector, catalog, rules, estimator, composer, telemetry
  sink.
- App: pure renderer of `AuditSavingsSection`; no client-side rule logic, no
  client-side savings math, no client-side merchant claims.
- Provider Catalog: backend-curated dataset (vendor → plans, addons, cycles,
  allowed actions, evidence URLs, last-verified timestamp).
- OTA Config Service: ships rules version, copy bundle, action allowlist,
  feature flags.

Determinism-first: rules engine runs before AI. AI never authors
recommendations — it only narrates structured ones the backend already
approved.

## 2. Data / Output Shape

```
AuditSavingsSection {
  audit_id
  ota_bundle_version
  rules_version
  generated_at
  subscriptions: [SubscriptionItem]
  totals: { detected_monthly, estimated_monthly_savings_low, _expected, confidence }
  disclaimers_ref: [copy_key]   // resolved from OTA copy bundle
}

SubscriptionItem {
  id
  merchant_display
  catalog_match: { vendor_id | null, plan_id | null, confidence: low|med|high }
  cadence: monthly|annual|weekly|irregular
  last_charge: { amount, date, currency }
  detection_evidence: { tx_ids[], stability_score, recurrence_score }
  recommendations: [ActionRecommendation]
  status_flags: [unverified_provider, manual_only, low_confidence_match, ...]
}

ActionRecommendation {
  action_type: cancel | downgrade | pause | remove_addon | switch_billing_cycle
              | request_bill_review | request_retention_offer | compare_competitor_offer
              | bundle | renewal_reminder | verify_charge
  verified: bool                        // catalog-backed evidence required for true
  evidence_ref: catalog_evidence_id|null
  savings_estimate: { low, expected, basis: catalog|heuristic|user_reported, currency }
  effort: low|med|high
  reversibility: reversible|hard_to_reverse|irreversible
  user_action_ux: { kind: link_out|in_app_checklist|reminder|manual_call_script_ref }
  copy_keys: { title, body, cta, disclaimer }   // resolved from OTA bundle
  preconditions: [string]               // e.g. "annual cycle available", "addon present"
  blocked_reasons: [string]             // populated when filtered out
}
```

The app must treat unknown `action_type` values as no-op-renderable
(forward-compatible).

## 3. Allowed-Action Policy

Universal rules:

- No auto-cancel. Every action terminates at a user-initiated step (link out,
  checklist, or reminder).
- No merchant-specific claim ("Netflix offers a $X plan") unless
  `catalog_match.vendor_id` is set AND `evidence_ref` is fresh per catalog
  TTL.
- No guaranteed-savings language. All savings are ranges, labeled
  "estimated," and suppressed when `verified=false` + `basis=heuristic`.
- No deceptive scripts. `manual_call_script_ref` copy is reviewed; tone is
  honest inquiry, not social engineering.
- Irreversible actions (cancel) require explicit confirmation copy;
  reversible ones (pause, reminder) can be one-tap.

Per-action gating (backend decides; app obeys):

| Action | Requires verified catalog match | Requires evidence_ref | Notes |
|---|---|---|---|
| cancel | no (works on any detected sub) | no | irreversible; confirmation required |
| downgrade | yes | yes (lower-tier plan in catalog) | suppressed if no documented lower tier |
| pause | yes | yes (pause supported by vendor) | else suppressed |
| remove_addon | yes | yes (addon detected in line item or catalog) | |
| switch_billing_cycle | yes | yes (annual price documented) | savings = monthly×12 − annual |
| request_bill_review | no | no | applies to telecom / utility / insurance categories only |
| request_retention_offer | no | no | generic script; no claimed offer amounts |
| compare_competitor_offer | yes (category match) | yes (competitor in catalog) | no price claim unless catalog-backed |
| bundle | yes | yes | only when ≥2 subs in same vendor family |
| renewal_reminder | no | no | always safe; needs cadence date |
| verify_charge | no | no | for low-confidence detections only |

If a rule fires but its preconditions aren't met, emit it with
`blocked_reasons` for telemetry — do not surface to the user.

## 4. OTA / Config Strategy

Three OTA-delivered bundles, independently versioned:

1. **Rules bundle** (`rules_version`): detector thresholds, action gating
   logic expressed as data (not code), category lists, savings-estimate
   parameters. Evaluated by the existing Worker, not the app.
2. **Copy bundle** (`copy_version`): all user-facing strings keyed by
   `copy_key`, localized. Includes disclaimers, CTAs, manual-call scripts.
3. **Catalog snapshot pointer** (`catalog_version`): app doesn't carry the
   catalog; backend resolves per audit. App only stores the version string
   for telemetry.

Delivery:

- Reuse existing OTA / config channel.
- App fetches `{ota_bundle_version, copy_bundle, action_allowlist,
  feature_flags}` on cold start and on foreground after N hours.
- Backend stamps every `AuditSavingsSection` with the `ota_bundle_version` it
  was generated against; if the app's loaded copy bundle is older, app
  fetches before render.
- Restart-only requirement: app caches bundle; takes effect on next launch.
  No App Store release needed for rule, copy, action, or catalog updates.

Kill switches (config flags):

- `subscription_savings_enabled`
- per-action enable flags (e.g. `action.compare_competitor_offer.enabled`)
- `min_confidence_to_surface`
- `max_recommendations_per_audit`

Versioning:

- Semver on each bundle; backend records `(rules_version, copy_version,
  catalog_version)` per audit for reproducibility and rollback.

## 5. Audit + AskAI Guardrails

Audit integration:

- New `AuditSavingsSection` appended to existing audit output; gated by
  `subscription_savings_enabled`.
- Section renders deterministically from the payload — no client computation
  of savings or eligibility.
- Empty state when zero recommendations pass gating; never fabricate
  suggestions to fill space.

AskAI guardrails:

- AskAI receives only the structured `AuditSavingsSection` payload as
  grounded context. It cannot read raw transactions for this feature.
- System prompt restricts AskAI to: explain a recommendation already present,
  summarize totals, walk the user through `user_action_ux` steps, restate
  disclaimers.
- Hard-blocked behaviors (refusal templates, OTA copy keys):
  - Inventing provider plans, prices, retention offers, competitor offers.
  - Promising savings amounts beyond the `savings_estimate` range.
  - Authoring negotiation scripts beyond `manual_call_script_ref` content.
  - Recommending actions not in the payload.
  - Drafting cancellation/contact messages on user's behalf for a specific
    provider unless catalog-backed.
- Every AskAI response on this surface must cite a `recommendation.id` it's
  discussing; responses without a citation are filtered.
- "I don't know" is the required fallback when asked about provider
  specifics not in the payload.

## 6. Telemetry

Per-audit (backend): `rules_version`, `copy_version`, `catalog_version`,
counts by action_type (emitted, blocked-with-reason, surfaced), detection
counts by confidence tier, total estimated savings range.

Per-recommendation (app → backend): impression, expand, CTA tap, dismiss,
marked-done, marked-not-applicable, reported-inaccurate.

ROI loop: user-confirmed outcome events (`saved_amount_reported`,
`action_completed`, `action_failed_reason`) feed back into:

- Catalog freshness signals (if many users report a documented plan no longer
  exists, flag for re-verification).
- Rule tuning (which actions actually convert).
- Savings calibration (compare estimated vs reported).

AskAI telemetry: prompt category, citation present yes/no, refusal-template
fired, user thumbs up/down, follow-up rate.

Privacy: outcomes aggregated; no merchant-identifying data in analytics
beyond category + vendor_id (already non-PII).

Dashboards: action funnel (impression → tap → completed → reported savings),
per-vendor coverage gaps, AskAI refusal rate, rules-version A/B deltas.

## 7. Implementation Tickets

Ordered for incremental, shippable value. Each is backend-only unless noted.

1. **CC-SUB-1** Define payload schemas (`AuditSavingsSection`,
   `SubscriptionItem`, `ActionRecommendation`) + JSON schema validation;
   freeze v1 contract.
2. **CC-SUB-2** Provider Catalog data model + seed schema (vendors, plans,
   addons, cycles, evidence, TTL); admin-only write path.
3. **CC-SUB-3** Subscription detector v1: recurrence + amount-stability
   scoring over normalized transactions; emits `SubscriptionCandidate` with
   confidence.
4. **CC-SUB-4** Catalog resolver: fuzzy + alias match from candidate →
   catalog; confidence tiering.
5. **CC-SUB-5** Rules engine scaffold: data-driven action gating; loads from
   `rules_version` bundle; per-action precondition evaluator.
6. **CC-SUB-6** Implement safe-by-default actions: `renewal_reminder`,
   `verify_charge`, `cancel` (no catalog dep).
7. **CC-SUB-7** Implement catalog-gated actions: `downgrade`,
   `switch_billing_cycle`, `remove_addon`, `pause`, `bundle`,
   `compare_competitor_offer`.
8. **CC-SUB-8** Implement script-based actions: `request_bill_review`,
   `request_retention_offer` with reviewed copy keys.
9. **CC-SUB-9** Savings estimator with low/expected ranges + basis labeling;
   suppression rules for unverified.
10. **CC-SUB-10** OTA copy bundle: keys, localization scaffold, disclaimer
    set, manual-call scripts; legal review pass.
11. **CC-SUB-11** OTA delivery: extend existing config channel with rules /
    copy / catalog version stamps; restart-takes-effect caching.
12. **CC-SUB-12** Audit assembler: produce `AuditSavingsSection`; integrate
    into existing audit output behind `subscription_savings_enabled` flag.
13. **CC-SUB-13** App renderer (minimal app change): generic list/card
    renderer over `ActionRecommendation`; forward-compatible to unknown
    action types; no business logic.
14. **CC-SUB-14** AskAI grounding adapter: pass only `AuditSavingsSection`
    as context; system prompt with refusal templates; citation enforcement
    filter.
15. **CC-SUB-15** Telemetry events (backend emission + app instrumentation)
    per section 6; dashboards.
16. **CC-SUB-16** ROI feedback loop: outcome capture UI hooks,
    catalog-staleness signals, calibration job.
17. **CC-SUB-17** Manual-transaction parity: ensure detector + recommendations
    work identically when source is manual entries (no Plaid).
18. **CC-SUB-18** Kill-switch + per-action flag verification suite; rollback
    drill.
19. **CC-SUB-19** Plan-only dry run: shadow-emit recommendations to
    telemetry without surfacing in app for one release; calibrate before
    enabling flag.
20. **CC-SUB-20** Enablement: staged rollout by cohort; monitor refusal
    rate, action funnel, reported savings vs estimates.

Discovery-only first (per project rules) for tickets touching gating /
billing surfaces: CC-SUB-12, CC-SUB-13, CC-SUB-14 require discovery +
approval before edits.

## 8. First Ticket Prompt (CC-SUB-1)

> **Title:** CC-SUB-1 — Define and freeze v1 contract for `AuditSavingsSection`
> payload
>
> **Type:** Backend, discovery + design (no production code yet beyond schema
> files and validators)
>
> **Goal:** Produce the canonical, versioned data contract that every
> downstream subscription-savings ticket will consume — backend rules
> engine, audit assembler, app renderer, and AskAI grounding adapter. This
> contract is the load-bearing interface for the entire feature; getting it
> right now avoids churn in CC-SUB-2 through CC-SUB-20.
>
> **Deliverables:**
> 1. JSON Schema (draft 2020-12) for `AuditSavingsSection`, `SubscriptionItem`,
>    `ActionRecommendation`, and supporting sub-objects exactly as specified
>    in section 2 of the plan.
> 2. Enum definitions for `action_type`, `cadence`, `confidence`, `effort`,
>    `reversibility`, `basis`, `user_action_ux.kind`, and `status_flags`.
>    Include forward-compat note: app must treat unknown enum values as
>    no-op-renderable.
> 3. Required vs optional field matrix with rationale (e.g., `evidence_ref`
>    required when `verified=true` for catalog-gated actions per section 3
>    table).
> 4. Versioning policy: how `ota_bundle_version`, `rules_version`,
>    `copy_version`, `catalog_version` are stamped onto every payload, and
>    the compatibility rules between them.
> 5. Validator: a backend-runnable schema validator (language matching
>    existing Worker stack) plus three example payloads — empty state,
>    single recommendation, multi-recommendation with mixed
>    verified/unverified — that pass validation.
> 6. Compatibility note documenting how the app renderer (CC-SUB-13) and
>    AskAI adapter (CC-SUB-14) should consume this contract, including what
>    to do on missing optional fields.
>
> **Constraints:**
> - Plan/design only for app behavior; do not modify any app code in this
>   ticket.
> - Do not introduce fields not in section 2 of the plan without flagging
>   them in the PR description.
> - Schema must support the per-action gating policy in section 3 without
>   requiring app-side conditionals.
> - Treat this as the contract that lets backend ship rule and copy changes
>   via OTA without app releases — every field that might evolve should be
>   either optional or enum-with-unknown-tolerated.
>
> **Out of scope:** detector logic, catalog data, rules engine, copy bundle,
> telemetry events, app renderer. Those are separate tickets.
>
> **Done when:** schema files merged, validator + example payloads merged,
> contract reviewed and approved by owners of detector (CC-SUB-3), audit
> assembler (CC-SUB-12), app renderer (CC-SUB-13), and AskAI adapter
> (CC-SUB-14).
