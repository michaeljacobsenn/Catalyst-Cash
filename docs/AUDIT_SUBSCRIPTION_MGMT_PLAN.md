# Catalyst Cash — Subscription Management & Negotiation Suggestions in Audit

Audience: an internal implementation session executing inside the Catalyst Cash repo.
Author: discovery pass on 2026-05-13.
Status: plan only. This area is risky because it touches paid gating, AI billing, customer financial data, and the audit pipeline. Stop at every approval gate for Michael's approval.

---

## 1. Intent and ground rules

Goal: surface subscription-management and negotiation suggestions inside the AI Audit, with broad coverage but **verified methods only** — never a hallucinated cancel URL or invented retention script.

Verified-only means every actionable suggestion must come from one of these sources:

| Source | What it gives us | Trust level |
|---|---|---|
| `negotiation.js` `NEGOTIABLE_MERCHANTS` | Hand-curated retention tactics per merchant, with merchant aliases | High — Michael-reviewed |
| `renewals/helpers.ts` `CANCELLATION_LINKS` | Deterministic deep cancel URLs per merchant | High — deep-linked |
| FTC Click-to-Cancel rule registry | Online-cancel obligation for negative-option services | High — regulatory |
| Issuer dispute / merchant chargeback rules | Reg E / Reg Z dispute pathways | High — bank-side |
| User-flagged usage signal | "Last seen in transactions N days ago" | Medium — derived |
| AI heuristics on anonymized data | "This looks like a duplicate / underused / increased" | Medium — labeled as AI |

Everything else — invented phone numbers, fabricated discount amounts, untested scripts — does **not** ship. The audit may *describe* a possibility, but the actionable step must trace to a verified source. The UI labels suggestions with the source (e.g., "Verified script" vs "AI suggestion — verify before calling").

Per internal financial logic standards:
- No "save $40/mo" promises. Use ranges from the curated tactic ("typical retention offers $20–$40/mo for 12 months") and attribute to the curated source.
- Keep manual-entry users first-class. Plaid is one input, not a requirement.
- Don't expose internal scrubbing metadata in user-facing copy.

---

## 2. Today's surface, today's gaps

Discovered:

- `src/modules/negotiation.js`: curated `NEGOTIABLE_MERCHANTS` array with ISPs, cellular, cable, streaming, news/SaaS, gyms, insurance, alarms. Each entry has `merchant`, `aliases`, `type`, and a `tactic` paragraph.
- `src/modules/tabs/renewals/helpers.ts:85` `CANCELLATION_LINKS` map (~150 deep links: streaming, audio, food delivery, fitness, news, cloud storage, security, kids, etc.).
- `src/modules/tabs/RenewalsTab.tsx`: each row already integrates both — `getCancelUrl` and `getNegotiableMerchant` — but only as a per-row inline affordance.
- `src/modules/tabs/BillNegotiationCard.tsx`: AI-driven `negotiationTargets` rendered as a card. Today it reads whatever the audit produced, which can be unverified.
- `src/modules/tabs/AuditTab.tsx`: lists audit history but doesn't natively house consolidated subscription actions.
- `src/modules/scrubber.js`: scrubs merchant names before AI calls.

Gaps:

1. **Verified vs AI mixing**: `BillNegotiationCard` displays AI-suggested targets without cross-checking against the curated library; users can't tell which suggestions are reviewed.
2. **No consolidated dashboard**: Cancel + negotiate is per-row in Cash Flow. The audit doesn't summarize "here are 7 subscriptions you could act on today, sorted by likely savings."
3. **Missing coverage categories**: no detection for free-trial-about-to-convert, price hikes vs last month, duplicate subscriptions, zombie subscriptions, family/student/senior plans, annual-vs-monthly savings.
4. **No telemetry**: we can't tell which tactics work for users (anonymized) without harming privacy. Need an opt-in.
5. **No regulatory frame**: FTC Click-to-Cancel rights, state-level (CA, NY, IL) auto-renewal disclosure laws, chargeback rights — none surfaced.
6. **CANCELLATION_LINKS rot**: deep links break when merchants restructure account pages. No verification cadence.

---

## 3. The full surface area ("widespread amount of things considered")

These are the distinct *action types* the audit should be able to surface, each gated by a verified source.

### A. Cancel paths
1. **One-click cancel** — deterministic deep link from `CANCELLATION_LINKS`.
2. **App-store cancel** — Apple subscriptions consolidated to `https://apps.apple.com/account/subscriptions`; Google Play to `https://play.google.com/store/account/subscriptions`. Detect via merchant name patterns like "Apple", "Google" or via Plaid merchant_entity_id.
3. **FTC Click-to-Cancel** — for merchants under negative-option rule, indicate users have a right to cancel through the same channel they signed up. Don't fabricate; reference the rule.
4. **Phone-cancel only** — flagged when no verified deep link exists. Show the curated phone number (only if in `NEGOTIABLE_MERCHANTS.tactic`).
5. **In-store / mail-required cancel** — gyms, some insurance. Mention only when curated.
6. **Card-side block** — last-resort: tell the user how to request the bank cancel future preauthorized debits (Reg E for ACH on consumer accounts). Surface as a fallback only, with attribution.
7. **Card chargeback for unauthorized recurring charge** — Reg Z dispute pathway. Conservative copy: "if the charge is unauthorized."

### B. Negotiate paths
8. **Retention call script** — from curated `NEGOTIABLE_MERCHANTS.tactic`.
9. **Competitor leverage** — included in curated tactics where applicable (e.g., "mention T-Mobile Home Internet").
10. **Loyalty / tenure leverage** — applicable when account age signal exists.
11. **Annual-vs-monthly switch** — when issuer publishes both rates and we have the difference codified.
12. **Bundle suggestions** — only when curated (e.g., "Apple One bundles iCloud+/Music/TV+").

### C. Plan optimization (not cancel, not negotiate)
13. **Downgrade tier** — when curated alternatives exist (Netflix Standard with Ads, Spotify Duo vs Premium).
14. **Pause / freeze** — when the merchant publicly supports it (Starlink pause, Peloton membership pause, gym freeze).
15. **Switch billing cycle** — annual prepay often 15–20% cheaper. Surface only for merchants in a curated `BILLING_CYCLE_SAVINGS` table we add.
16. **Family plan / shared plan** — Spotify Family, Apple One Family, YouTube Premium Family. Curated table.
17. **Student discount** — Spotify Student, Apple Music Student, Amazon Prime Student, NYT Student. Curated table, gated by user-stated student status (Settings → Profile).
18. **Senior discount** — AARP-eligible offers (mobile, ISPs). Curated.
19. **Military / first-responder discount** — Verizon, AT&T, T-Mobile, Comcast. Curated.
20. **Income-based discount / lifeline program** — ACP successor programs, Lifeline phone. Curated. Attribute to FCC pages.

### D. Detection signals (the audit pipeline computes these from transaction data)
21. **Price-hike detection** — same merchant, same cadence, higher charge than the rolling 3-month median.
22. **Duplicate subscription** — same category, two active charges (e.g., Netflix + Hulu Live with Netflix, two music services).
23. **Zombie subscription** — recurring charge but no app/site usage signal we can derive. Plaid doesn't expose this; downgrade signal to "Have you used X recently?"
24. **Free-trial-converting-soon** — large jump from $0 to first charge within the last 30 days at a known free-trial merchant.
25. **Unfamiliar recurring charge** — recurring debit the user hasn't named/categorized within N days of first seeing it.
26. **Foreign-currency surcharge** — merchant billed in non-home currency on a card that has FTF; flag the FTF cost.
27. **Anniversary-fee due** — annual subscriptions hitting their renewal window in ≤ 30 days.
28. **Cross-platform same-content** — Disney+ + Hulu + Disney+/Hulu bundle (already a bundle; surface savings).
29. **Tax-deductible subset** — business/freelance users may want a contractor-marked label so audit can call out potentially deductible subs. Manual flag; no advice given.

### E. Risk and rights framing (informational, not actionable)
30. **Auto-renewal disclosure** — CA SB 313, NY AB 8783, IL Auto-Renewal — short paragraph linking to state AG resources, no legal advice.
31. **Cooling-off / right to cancel** — describes that right exists where applicable; defers specifics to verified sources.

The audit can surface up to N suggestions per run (default 10) ranked by an "Action confidence × Estimated value" score, with the full list available via a "Show all" disclosure.

---

## 4. Data model

### 4.1 Curated extensions to ship alongside

New / extended modules:

- `src/modules/billing/billingCycleSavings.ts` — keyed by merchant, contains `{ monthlyPrice, annualPrice, savingsPct, verifiedAt, source }`. Populated by hand for the top 50 subscriptions.
- `src/modules/billing/sharedPlans.ts` — `{ merchant, planName, monthlyPrice, perSeatPrice, maxSeats, eligibility, verifiedAt, source }` for family/student/senior/military.
- `src/modules/billing/pauseFreezeSupport.ts` — boolean + curated note per merchant.
- Extend `negotiation.js` with `verifiedAt`, `sourceUrl`, and `confidence` per entry. Add a `phone` field only if it appears verbatim in the issuer's published copy.
- Extend `CANCELLATION_LINKS` map entries to `{ url, verifiedAt, methods: ["online", "phone", "mail"] }`. Today they're bare strings.

### 4.2 Detection signal shape

A normalized signal type that every detector returns:

```ts
type SubscriptionSignal = {
  id: string;                       // stable hash of (merchant, signalType)
  merchantName: string;             // display name
  merchantBrand: string | null;     // from inferMerchantIdentity()
  signalType: "price_hike" | "duplicate" | "zombie" | "trial_converting" |
              "unfamiliar" | "ftf" | "anniversary_due" | "bundle_overlap" |
              "cancel_available" | "negotiate_available" | "downgrade_available" |
              "billing_cycle_savings" | "shared_plan_available";
  confidence: "high" | "medium" | "low";
  source: "curated" | "deterministic" | "ai";
  sourceRef: string | null;         // URL or curated key
  estimatedAnnualSavings: { low: number; high: number } | null; // ranges only
  actionVerified: boolean;          // true if backed by curated/deterministic data
  evidence: { kind: string; value: unknown }[]; // transaction ids, dates, etc.
  recommendedActions: SubscriptionAction[];
};

type SubscriptionAction = {
  kind: "open_url" | "call" | "in_app" | "settings" | "informational";
  label: string;
  url?: string;
  phone?: string;
  verified: boolean;
  sourceRef: string | null;
};
```

The audit's negotiation/cancel pipeline produces an array of these. The renderer treats `actionVerified === false` differently (label as "AI-suggested, verify before acting").

### 4.3 Where it lives

- `src/modules/audit/subscriptionAudit.ts` — pure function `buildSubscriptionAudit({ renewals, transactions, cards, config }): SubscriptionSignal[]`. No network calls. Easy to unit-test.
- `src/modules/audit/subscriptionDetectors/*` — one file per signal type, each exports `detect(): SubscriptionSignal[]`. Composable, testable.
- Output flows into the existing audit context so `BillNegotiationCard` can consume it.

---

## 5. UI surfacing in Audit

Three new sections in `AuditTab.tsx`:

1. **"Take action this week"** — top 3–5 highest-confidence signals with explicit one-tap actions (open cancel URL, open negotiate sheet with curated tactic, open settings).
2. **"Watch list"** — medium-confidence detections (zombie, unfamiliar, anniversary-due). User confirms or dismisses each.
3. **"AI insights"** — clearly labeled AI-generated observations that don't yet have a verified action path. User can promote them ("yes, I want help cancelling this") and the next audit run will try to verify.

Each row shows:
- Merchant name + small logo if we have one.
- One-line headline ("Spectrum price jumped $12/mo last month").
- Confidence chip ("Verified" / "Likely" / "AI suggestion").
- Action buttons grouped by safety: green for cancel/open-URL (deterministic), amber for negotiate (verified script), neutral for downgrade/pause (informational).
- "Why" disclosure → expanded evidence, source URL, and the curated tactic verbatim.

Default sort: `estimatedAnnualSavings.high * confidenceWeight`, capped at 10 per audit run.

The existing per-row Cash Flow chips stay as they are — this is a *consolidated* view, not a replacement.

---

## 6. Gating, privacy, and AI cost

- **Free tier** sees: cancel deep links for top 20 services + price-hike + duplicate detection. No negotiation scripts.
- **Pro tier** unlocks: full `NEGOTIABLE_MERCHANTS` library, billing-cycle / shared-plan / discount suggestions, AI-generated insights.
- Client-side gating is UX; the Worker remains the source of truth for entitlement. See `worker/src/lib/quota.js` and the internal production safety rules.
- **AI cost**: the new audit pipeline runs all *deterministic* detectors first. The AI layer only runs when the deterministic pass produced fewer than N high-confidence signals AND the user is Pro. Cap each AI call at the existing per-audit token budget; bail early if quota is hit.
- **Privacy**: all detectors operate on the user's local data. Scrubber (`src/modules/scrubber.js`) wraps any AI calls. The new signals never include raw merchant names in AI prompts unless the merchant is in a public allowlist.
- **No phone numbers fabricated**: phone numbers come from the merchant's published support page, captured in the curated module. The audit never generates phone numbers from AI output.

---

## 7. Telemetry (opt-in)

To improve verified-method accuracy over time, add anonymous outcome telemetry **with explicit opt-in**:

- Schema: `{ signalType, merchantBrand, actionKind, outcomeWithin7Days: "completed" | "dismissed" | "deferred", country }`. Bucketed savings range only — never the raw amount.
- Stored via existing Worker telemetry route (`worker/src/routes/telemetryRoutes.js`).
- Drives a quarterly review of which curated tactics work, which CANCELLATION_LINKS are dead, which detectors over- or under-fire.
- Default OFF. Add a Settings → Privacy → "Help improve cancel/negotiate suggestions" toggle.

---

## 8. Validation and freshness

- New `scripts/cancellation-links-check.mjs` (CI-runnable, opt-in cron): HEAD-fetches every URL in `CANCELLATION_LINKS`. Flags 4xx/5xx/redirect-to-homepage. Reports a diff, never auto-edits.
- New `scripts/negotiation-tactics-check.mjs`: regex-validates `NEGOTIABLE_MERCHANTS` entries have non-empty `tactic`, declared `type`, and a `verifiedAt` within 12 months. Fails build for stale entries (warn-only initially).
- Curated tables (`billingCycleSavings`, `sharedPlans`, `pauseFreezeSupport`) all require `verifiedAt` + `source`. Tests assert presence.
- Add to `npm run verify`.

---

## 9. Step-by-step execution order

1. Read the internal production rules, this plan, and the four primary files: `negotiation.js`, `renewals/helpers.ts` (CANCELLATION_LINKS), `BillNegotiationCard.tsx`, `AuditTab.tsx`. Run `npm run verify` and confirm a clean baseline. Approval gate.
2. **Extend curated data structures** (no UI changes yet).
   - Add `verifiedAt`, `sourceUrl`, `confidence` to every `NEGOTIABLE_MERCHANTS` entry. Backfill with today's date and the issuer's support URL. Failing fields default `confidence: "medium"`.
   - Migrate `CANCELLATION_LINKS` to objects: `{ url, verifiedAt, methods }`. Keep a tiny back-compat helper that returns just the URL.
   - Create `billingCycleSavings.ts`, `sharedPlans.ts`, `pauseFreezeSupport.ts` with top-30 entries each. Each entry sourced from the merchant's public pricing page.
3. **Detectors.** Add `src/modules/audit/subscriptionDetectors/*` with one file per signal type. Pure functions. Unit-test each.
4. **Compose** in `src/modules/audit/subscriptionAudit.ts`. Returns the `SubscriptionSignal[]` array. Unit test the full pipeline against a fixture renewals + transactions set.
5. **Worker entitlement check.** Make sure the Pro-gated detectors short-circuit on free tier. Don't ship test bypasses. ⛔ Approval gate before wiring to UI.
6. **Audit context.** Add `subscriptionSignals` to `AuditContext` so the renderer can consume them.
7. **UI in `AuditTab.tsx`**: three sections per §5. Reuse `BillNegotiationCard` styling; do not delete it yet.
8. **Re-point `BillNegotiationCard`** to read deterministic signals first, AI second. Label every action with its `actionVerified` chip.
9. **CI**: add `cancellation-links-check.mjs` and `negotiation-tactics-check.mjs`. Wire into `verify` as warnings initially, errors after a clean run.
10. **Telemetry opt-in toggle**: add Settings → Privacy → "Help improve cancel/negotiate suggestions." Wire to telemetry route. Default OFF.
11. **Documentation**: update `docs/quality-scorecard.md` with a Subscription Management section; add a CHANGELOG entry for the new audit signals.
12. **Manual QA**: walk through 5 representative users (demo data + 4 anonymized real shapes). Confirm no AI-generated phone numbers, no fabricated savings amounts, no broken cancel URLs.

---

## 10. Acceptance criteria

- 100% of UI actions trace to either a curated entry or an FTC/regulatory reference.
- 0 hallucinated phone numbers or savings amounts in shipped output (enforced by code path: AI cannot author `recommendedActions` directly, only signal *descriptions* that the renderer treats as informational).
- Curated tables have `verifiedAt` within 12 months on day-1 ship; CI fails if any is older than 18 months.
- `npm run verify` green.
- Manual smoke test of 20 sample subscriptions returns sensible signals for ≥15 of them.
- Free vs Pro entitlement enforced by Worker, not just client.
- Telemetry off by default; opt-in surface tested.

---

## 11. Risks and mitigations

| Risk | Mitigation |
|---|---|
| Stale cancel URL → user lands on a broken page | CI check + visible "Verified YYYY-MM" pill in the UI; if older than 12 months, prefix with "Verify before clicking" |
| AI fabricates a savings amount | Architectural — AI cannot write into `recommendedActions`; only `evidence` and headline |
| Negotiate copy creates a misleading expectation | Use ranges ("typical $20–$40/mo for 12 months") and attribute to source; never single-point amounts |
| User triggers chargeback inappropriately and harms credit | Surface chargeback only for *unauthorized* charges; copy is conservative; link to issuer dispute portal |
| Free-trial detection misfires on legit price changes | Only fire when prior charges were $0 within last 30 days |
| Duplicate detection misfires across spouse/household | Add household-scoped filter once household support exists; meanwhile cap to "Looks like two music subscriptions" wording |
| Privacy: AI sees raw merchant strings | Scrubber must wrap; add a code-path test that asserts no raw merchant string is sent when scrubber returns a token |
| Pro-only logic leaks on free tier | Worker entitlement check is the source of truth; client gating is UX; integration test simulates a free-tier session |
| State law specifics drift | Treat regulatory framing as informational, not legal advice. Link to state AG pages; do not summarize statutes |

---

## 12. What this implementation should NOT do

- Don't invent phone numbers or write retention scripts not present in `NEGOTIABLE_MERCHANTS`.
- Don't add savings dollar amounts to AI prompts as "examples" — they will be regenerated as fabricated specifics.
- Don't let the AI compose `recommendedActions`. AI can write `evidence` and `headline`; the renderer maps to actions deterministically.
- Don't bypass Worker entitlement on free tier. No `NODE_ENV=test` bypasses, no client-only flags. Internal production safety rules apply.
- Don't break the existing Cash Flow per-row negotiate sheet — the consolidated audit view is additive.
- Don't ship telemetry on by default.
- Don't merge a PR with any curated entry whose `verifiedAt` is empty.

---

## 13. Quick reference

- Curated negotiation library: `src/modules/negotiation.js`
- Cancellation deep links: `src/modules/tabs/renewals/helpers.ts` (`CANCELLATION_LINKS`, `getCancelUrl`)
- Existing card: `src/modules/tabs/BillNegotiationCard.tsx`
- Audit surface: `src/modules/tabs/AuditTab.tsx`
- Audit context: `src/modules/contexts/AuditContext.tsx`
- Scrubber (privacy): `src/modules/scrubber.js`
- Entitlement (paid gating): `src/modules/subscription.js` + Worker `worker/src/lib/quota.js`
- Worker entry: `worker/src/index.js`

End of plan.
