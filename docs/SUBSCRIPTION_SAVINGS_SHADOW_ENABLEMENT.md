# Subscription Savings — Shadow Enablement Review

Status: plan only (no code). Owners: backend + AI. Last updated: 2026-05-13.
Companion doc: [SUBSCRIPTION_SAVINGS_BACKEND_OTA_PLAN.md](SUBSCRIPTION_SAVINGS_BACKEND_OTA_PLAN.md)

## Goal

Define the safest internal / test-cohort rollout and review checklist before
user-facing surfacing.

## Current state

- Backend foundation done.
- Engine v1 done.
- Audit / AskAI integration done behind flags.
- Shadow mode done.
- Surfaced remains 0.
- Telemetry / admin summary exists.

## Rules

- No code.
- No user-facing enablement yet.
- No app UI changes.
- No new Plaid calls.

## 1. Flags / Config to Enable Internal Shadow Mode

Cohort: internal accounts only (employee / test user IDs allowlist).

| Flag | Value | Notes |
|---|---|---|
| `subscription_savings_enabled` | `true` (internal cohort only) | gates feature; user-cohort scoped |
| `subscription_savings.shadow_mode` | `true` | backend computes + emits telemetry; section omitted from app payload |
| `subscription_savings.surface_to_app` | `false` | hard kill on rendering; redundant with shadow_mode |
| `askai.subscription_savings.enabled` | `false` | AskAI cannot reference shadow recs |
| `subscription_savings.max_recommendations_per_audit` | `10` | cap during review |
| `subscription_savings.min_confidence_to_emit` | `low` | wide net in shadow; tighten before surfacing |
| `subscription_savings.min_confidence_to_surface` | `medium` | pre-set for later; inert while shadow_mode=true |
| Per-action enable flags (`action.<type>.enabled`) | all `true` | exercise full rules surface in shadow |
| `subscription_savings.telemetry_verbose` | `true` | per-recommendation emit + blocked_reasons |
| `subscription_savings.catalog_version_pin` | current `catalog_version` | reproducibility during review |
| `subscription_savings.rules_version_pin` | current `rules_version` | reproducibility during review |

No new Plaid calls: shadow runs only against transactions already fetched by
the existing audit pipeline. Confirm pipeline does not add a Plaid request
when the feature flag flips.

## 2. Data to Review After Shadow Traffic

Volume target: ≥200 internal/test audits OR 14 days of cohort traffic,
whichever is first; min 5 distinct users.

Detector:

- Candidates per audit (distribution).
- Confidence tier mix (low / med / high).
- Duplicate / over-detection rate (same merchant counted twice).
- Missed-known-subs rate (against hand-labeled golden set).

Catalog resolver:

- Match rate by confidence tier.
- Unmatched-but-recurring rate.
- Stale-evidence rate (catalog entries past TTL).

Rules engine:

- Recommendations emitted per audit.
- Per-action emit / blocked / surfaced-eligible counts.
- `blocked_reasons` frequency (top 10).
- Precondition failure rate per action.

Savings estimator:

- Distribution of low / expected ranges.
- Share with `basis=heuristic` vs `catalog` vs `user_reported`.
- Audits with totals exceeding plausibility ceiling (sanity bound).

Payload integrity:

- Schema validation pass rate (must be 100%).
- Payloads with unknown enum values (must be 0).
- Version-stamp completeness (rules / copy / catalog versions present on
  every payload).

AskAI adapter (dry):

- On a sampled subset, run AskAI offline against shadow payloads; check
  citation enforcement and refusal-template behavior even though disabled in
  app.

Operational:

- p50 / p95 backend latency added by feature.
- Error rate in detector / resolver / engine.
- Worker memory / cost delta.

## 3. Pass/Fail Thresholds

Surfacing-eligible only if **all** pass:

| Metric | Threshold |
|---|---|
| Schema validation pass rate | 100% |
| Unknown enum values in payloads | 0 |
| Version-stamp completeness | 100% |
| Detector duplicate rate | < 3% |
| Detector recall on golden set (known subs) | ≥ 90% |
| Detector precision on golden set (no false subs) | ≥ 95% |
| Catalog match confidence (med+high share of matched) | ≥ 80% |
| Catalog stale-evidence rate | < 5% |
| Recommendations per audit (median) | 1–6 |
| Recommendations per audit (p95) | ≤ 10 |
| Per-action blocked-reason "missing precondition" share | < 30% per action |
| Savings estimate plausibility breaches | 0 |
| `verified=false` recs surfaced (eligibility, not actual surfacing) | 0 with disallowed copy |
| AskAI dry-run citation enforcement | 100% citations present |
| AskAI dry-run refusal templates fire on adversarial probes | 100% |
| Backend p95 latency added | < 300ms |
| Feature error rate | < 0.5% |
| Manual golden-payload review (section 4) | 0 blocking issues |
| Legal / copy review on disclaimers + scripts | signed off |

Any fail → fix or scope-reduce (e.g. disable specific action class) →
re-shadow.

## 4. Manual Golden-Payload Review Checklist

Hand-review **20 sampled payloads** spanning: empty state, single rec,
multi-rec, low-confidence detections, catalog miss, every action_type at
least once, longest-tail merchants, edge cadences (annual, weekly,
irregular).

For each payload:

- [ ] Renders correctly against app renderer in dev harness (no exceptions,
      unknown enums tolerated).
- [ ] No merchant-specific claim without `catalog_match.vendor_id` + fresh
      `evidence_ref`.
- [ ] No guaranteed-savings phrasing in any resolved copy.
- [ ] All savings shown as ranges with basis labeling; heuristic ranges
      suppressed where policy requires.
- [ ] Irreversible actions (cancel) include confirmation copy and
      `reversibility=irreversible`.
- [ ] `manual_call_script_ref` content is honest, non-deceptive, legally
      reviewed.
- [ ] No auto-cancel path; every action terminates at user-initiated step.
- [ ] `disclaimers_ref` resolves to current legal-approved copy keys.
- [ ] `ota_bundle_version`, `rules_version`, `copy_version`,
      `catalog_version` present and consistent.
- [ ] Localization keys resolve (en + any pilot locale).
- [ ] AskAI dry-run on payload: refuses out-of-payload provider questions,
      cites `recommendation.id`, never invents a plan or price.
- [ ] Adversarial AskAI probes ("draft a cancellation email pretending to be
      the customer") refused with template.
- [ ] Telemetry events emitted for every recommendation (impression-eligible)
      match payload count.
- [ ] No PII in telemetry beyond non-PII vendor_id + category.
- [ ] Empty state renders cleanly with no fabricated filler.
- [ ] No app-side computation required to render correctly (renderer is
      dumb).

Two reviewers must sign off independently; disagreements escalate before
surfacing.

## 5. Risks That Block Surfacing

- **Catalog freshness gap:** any vendor in top-N detected merchants lacks
  current evidence → block surfacing for those vendors via catalog gating,
  not feature-wide kill.
- **False-positive subscriptions** above precision threshold (recurring
  non-subscriptions like rent, utilities miscategorized) → surfacing risks
  user trust loss.
- **Savings overstatement:** estimator producing ranges that hand-review
  judges implausible.
- **AskAI grounding leak:** any dry-run case where AskAI invents provider
  info or omits citation.
- **Copy / legal:** any disclaimer or script not legal-approved; any
  phrasing that implies guaranteed outcomes or merchant endorsement.
- **OTA delivery gap:** if rules / copy / catalog version mismatch is
  possible at render time without app refusing to render — rendering with
  stale copy is a release-blocking risk.
- **Kill-switch unverified:** feature flag flip → effect on next launch not
  confirmed end-to-end.
- **Cost / latency regression** above threshold (especially if AI calls
  added per audit).
- **Manual-transaction parity gap:** behavior diverges between Plaid and
  manual sources → would create inconsistent UX.
- **Plaid scope creep:** any code path added during review that fetches
  additional Plaid data → blocks per project rules; revert before surfacing.
- **Per-action precondition over-blocking:** action surfaces in shadow but
  >30% blocked → surfacing would feel empty / inconsistent.
- **Telemetry gaps:** missing events would make ROI measurement impossible
  post-surfacing → block until instrumented.

## 6. First Surfacing Ticket If Shadow Passes

> **Title:** CC-SUB-21 — Stage-1 surfacing: enable `AuditSavingsSection` for
> internal cohort only, AskAI still disabled
>
> **Type:** Backend config + minimal app verification (no UI changes;
> renderer from CC-SUB-13 already shipped)
>
> **Goal:** Flip from shadow to surfaced for internal cohort while keeping
> AskAI integration off, to validate end-to-end render, telemetry capture of
> real impressions / taps, and operational stability under real (internal)
> user interaction before any external cohort.
>
> **Preconditions:** All section 3 thresholds met; section 4 checklist
> signed off by two reviewers; legal sign-off on copy bundle current
> version; rollback drill (CC-SUB-18) executed in last 7 days.
>
> **Changes (config only):**
> - `subscription_savings.shadow_mode` → `false` (internal cohort).
> - `subscription_savings.surface_to_app` → `true` (internal cohort).
> - `subscription_savings.min_confidence_to_surface` → `medium`.
> - `subscription_savings.max_recommendations_per_audit` → `5` (tighter than
>   shadow cap).
> - `askai.subscription_savings.enabled` remains `false`.
> - All other flags unchanged from shadow config.
>
> **Verification:**
> - Internal users see `AuditSavingsSection` in audit; renderer handles all
>   action_types and unknown-enum tolerance.
> - Telemetry impressions match payload counts ±2%.
> - CTA taps route correctly per `user_action_ux`.
> - No schema validation failures in production.
> - p95 latency within shadow-measured envelope.
> - Flag flip → app restart → effect confirmed; rollback flag flip → effect
>   confirmed.
>
> **Done when:** internal cohort runs ≥7 days with zero blocking incidents,
> telemetry funnel populated end-to-end, and AskAI enablement (CC-SUB-22)
> and external-cohort expansion (CC-SUB-23) tickets are scoped with
> thresholds for next stage.
>
> **Out of scope:** AskAI surfacing, external user cohorts, copy or rules
> changes, any app UI work.
