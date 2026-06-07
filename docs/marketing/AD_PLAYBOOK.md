# AD_PLAYBOOK.md — Catalyst Cash Paid Acquisition Strategy

> Strategy, budget split, and scale/kill rules for the weekly ad-optimizer loop.
> Pairs with `TRACKING_PLAN.md` (metrics + decision thresholds) and `AD_CREATIVE.md` (angles + copy).
> Status: **v1 draft (bootstrapped 2026-06-03)** — confirm budget and split before turning spend up.

## 1. Objective

Acquire **paying Pro subscribers** at or below target CAC while keeping D30 net ROAS ≥ 1.0×. Installs and trials are means, not the goal — optimize to `paid_conversion`, not raw installs.

Product: iPhone-first, privacy-first personal finance app. Pro pricing: **$12.99/mo · $119.99/yr · $249.99 lifetime**. Annual is the hero plan in paywall and ads (best payback).

## 2. Channels & role

| Channel | Role | Why |
|---|---|---|
| Apple Search Ads | Primary — high-intent capture | Searchers for budgeting / rewards / net-worth apps convert best; cheapest qualified installs |
| Meta (FB/IG) | Scale — interest + lookalike prospecting | Volume + creative testing ground for the angles in `AD_CREATIVE.md` |
| TikTok | Discovery — top-of-funnel, younger | Cheap reach; watch trial→paid quality, it tends to lag |

## 3. Budget split (starting point)

Default **monthly** budget: **$5,000** (★ set to your real number). Starting split, rebalanced weekly by the decision rules:

| Channel | Start % | Start $/mo |
|---|---|---|
| Apple Search Ads | 45% | $2,250 |
| Meta | 35% | $1,750 |
| TikTok | 20% | $1,000 |

Reallocation: paused budget flows to the lowest-CAC channel still under target. No single channel above 60% or below 10% without a manual override noted here.

## 4. Scale / hold / kill rules (from TRACKING_PLAN.md §4)

- **Scale** +20–30%: CAC ≤ $32 **and** D30 ROAS ≥ 1.0×.
- **Hold & refresh**: CAC $40–$60 → same budget, new creative.
- **Pause**: CAC > $60 for 5+ straight days → pause, reallocate.
- **Don't act** on < ~100 installs / ~10 trials in the window — too thin.

Move budget in steps of ≤30%/week per channel so learning phases aren't reset. Never more than double a channel in one week.

## 5. Weekly operating rhythm (what the loop does)

1. Pull last 7 days per channel: CPI, CAC, ROAS, install→trial→paid (Amplitude + RevenueCat + MMP).
2. Apply §4 rules per channel and per ad.
3. Flag fatigued creative (`TRACKING_PLAN.md` §5) and draft replacements from `AD_CREATIVE.md`.
4. Emit "This week's recommendations": reallocation table, ads to pause, ads to scale, new creative drafts.
5. **Stop there.** Michael executes spend changes himself. The loop never publishes, changes budgets, moves money, or edits subscription/paywall/RevenueCat code.

## 6. Compliance guardrails (hard stops)

- **No guarantees.** Never promise specific savings, returns, score increases, or "make $X."
- **Not financial advice.** Don't frame copy as personalized financial/investment advice.
- **Accurate privacy claims only.** Privacy/on-device claims must match real app behavior — no overstatement.
- **No fake urgency or misleading offers.** Promo claims must be true and current.
- **Platform policy.** Respect Apple/Meta/TikTok finance-vertical ad rules; include required disclaimers.

Any creative that can't be made compliant is dropped, not softened-and-shipped.

## 7. Backlog / open decisions
- ★ Confirm real blended LTV → revisit target CAC ($40 placeholder).
- ★ Set real monthly budget (currently $5,000 placeholder).
- Connect RevenueCat + MMP so ROAS/CAC are real, not modeled.
- Decide whether lifetime ($249.99) gets its own prospecting angle or stays a paywall upsell only.
