# TRACKING_PLAN.md — Catalyst Cash Paid Acquisition

> Source of truth for events, attribution, and the decision rules the weekly ad-optimizer loop applies.
> Edit the numbers here; the loop reads them and never invents its own.
> Status: **v1 draft (bootstrapped 2026-06-03)** — confirm the starred (★) numbers against your real economics before scaling spend.

## 1. Funnel events (Amplitude)

The loop pulls these four events per channel for the last 7 days. Event names must match exactly in Amplitude or the loop reports "no data."

| Stage | Event (ingested name) | Fires when |
|---|---|---|
| Install | `install` | First app open / attribution postback |
| Trial start | `trial_start` | User starts the Pro free trial |
| Paid conversion | `paid_conversion` | Trial converts to paid (any plan) |
| Revenue | `purchase` | Any Pro purchase; carries `plan` + `revenue` (USD, net of store fee) |

Required event properties: `channel` (`apple_search_ads` | `meta` | `tiktok` | `organic`), `campaign`, `ad_id`, `plan` (`monthly` | `annual` | `lifetime`), `revenue`.

**Current state (2026-06-03):** Amplitude project `824118` has **0 events ingested**. Until these four events flow with the `channel` property, the loop runs in "blocked" mode and emits a setup checklist instead of recommendations.

## 2. Attribution

- **Model:** last-touch click, 7-day click / 1-day view. SKAN used for iOS where deterministic attribution is unavailable.
- **Spend source:** RevenueCat (revenue, trial→paid, ROAS) + MMP/ad-platform export (per-channel spend, CPI, CAC). Neither is connected yet — connect before relying on ROAS.
- **Source of truth for paid status:** RevenueCat, not the client. The loop never reads or edits subscription/paywall code (CLAUDE.md approval-gated area).

## 3. Targets (★ confirm against real LTV)

Blended first-year **net** revenue per paid subscriber is assumed ~$80 (annual-heavy mix, net of Apple's cut). Targets below keep payback inside year one.

| Metric | Target | "Good" (scale) | Notes |
|---|---|---|---|
| Paid CAC (blended) | $40 | ≤ $32 | Primary decision metric |
| CPI — Apple Search Ads | $3.00 | ≤ $2.40 | Highest-intent channel |
| CPI — Meta | $4.00 | ≤ $3.20 | |
| CPI — TikTok | $3.50 | ≤ $2.80 | |
| Install→trial | ≥ 30% | ≥ 40% | Diagnostic, not a kill metric |
| Trial→paid | ≥ 35% | ≥ 45% | Diagnostic |
| ROAS (D30, net) | ≥ 1.0× | ≥ 1.3× | Secondary gate for scaling |

## 4. Decision rules (applied per channel AND per ad)

Deterministic so the loop is reproducible week to week:

- **Scale** — CAC ≤ 0.8× target ($32) **and** D30 ROAS ≥ 1.0× → increase budget **+20–30%** next week.
- **Hold & refresh** — CAC between 1.0× and 1.5× target ($40–$60) → keep budget, trigger creative refresh (see §5).
- **Pause** — CAC > 1.5× target ($60) for **5+ consecutive days** → pause; reallocate its budget to the lowest-CAC channel that is also under target.
- **Insufficient data** — fewer than ~100 installs or ~10 trials in the window → mark "monitor," take no scale/pause action.

## 5. Creative fatigue rules

Flag a creative for refresh when **any** is true: live > **14 days**; CTR down **≥ 25%** from its peak; CTR declining **3+ consecutive days**; or frequency > 2.5 (Meta). On flag, the loop drafts a new variant from the next unused angle in `AD_CREATIVE.md`.

## 6. Compliance guardrails (hard stops — see AD_PLAYBOOK.md §6)

No guaranteed returns/savings figures, no "financial advice" framing, privacy claims must match actual app behavior (on-device / data-minimizing). The loop must not publish, change budgets, move money, or edit subscription/paywall code — **review-and-approve only**.
