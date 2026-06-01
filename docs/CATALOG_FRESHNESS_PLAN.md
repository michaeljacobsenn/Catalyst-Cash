# Catalyst Cash — Rewards Catalog Freshness Plan

Audience: an internal implementation session executing this plan inside the Catalyst Cash repo.
Author: discovery pass on 2026-05-13.
Status: plan only. This touches recommendation logic and OTA distribution, both risky areas. Do discovery on each step before editing, and stop for Michael's approval at the marked gates.

---

## 1. Why this exists

The "Best Card" recommendation surface is only as good as the catalog behind it. Today the catalog is:

- A bundled JS object at `src/modules/rewardsCatalog.js` (the "built-in" fallback).
- A canonical JSON at `site/data/catalog.json` (the OTA payload, served from `https://catalystcash.app/data/catalog.json`).
- Synced at boot by `src/modules/ota.js` (`injectCachedOTA` synchronously, then `syncOTAData` in the background).
- Version-gated: OTA only applies if remote `reviewedAt` ≥ built-in. `scripts/rewards-catalog-validate.mjs` exists for validation.

What is broken or missing:

1. **Quarterly rotating categories drift.** Cards like Discover it Cash Back, Chase Freedom Flex, Discover it Student, Discover NHL, Bank of America Customized Cash all declare `rotating: 5` but the *current* category list per quarter is not in the catalog. The Add-Card UI offers a static option list (Groceries / Pharmacy / Online) that no longer matches Discover's actual Q2 2026 calendar ("Restaurants and Home Improvement Stores").
2. **No freshness gate in-app.** Stale catalog can silently mis-recommend. The OTA freshness label exists but only fires after >7 days; there is no UI banner on Cash Flow / Best Card.
3. **Authoring is manual and untracked.** No defined cadence, no CI gate on missing-quarter coverage, no change log, no signing on the OTA payload.
4. **No "next-quarter" preflight.** Issuers publish rotating calendars weeks in advance — we should ship the next quarter before it starts, not after.
5. **Catalog drift between bundled JS and `site/data/catalog.json`.** No mechanical guarantee the two stay in lockstep.

---

## 2. Goals and non-goals

**Goals**

- Catalog freshness is observable and verifiable, not aspirational.
- Per-quarter rotating categories live in data, not in code, and the app knows which quarter is active.
- New cards and currency valuations (CPP) can be added in one commit.
- A safe, signed, validated OTA payload is the single source of truth at runtime.
- The user is told when the catalog is stale so they can adjust trust.

**Non-goals**

- Real-time issuer API integration. We are not partners and most issuers do not expose this.
- Full automation of catalog authoring on day one. Editorial judgment matters; we'll add scrapers behind an approval gate after the data model and gates are in place.
- Personalized rotating-category guessing per card. Activation is still user-confirmed.

---

## 3. Architecture target

```
Issuer pages / TPG / DoC      (external truth)
        │
        ▼  manual review (P1) ─── automated polling cron (P3, opt-in per source)
data/catalog.json (canonical, signed)
        │
        ▼  Cloudflare Pages CDN (catalystcash.app/data/)
ota.js fetch + validate + cache
        │
        ▼  injectOTACatalog
rewardsCatalog.js runtime (in-memory)
        │
        ▼
rewardsBillsIntelligence + transactionFeed/helpers (consumers)
```

Constraints:
- Payload signed with HMAC-SHA256. Public verification key compiled into the app bundle. `ota.js` rejects unsigned/invalid payloads (refuses to inject them into runtime, falls back to bundled `rewardsCatalog.js`).
- Worker is *not* in the catalog hot path. It only serves a tiny `/api/catalog/version` HEAD-equivalent endpoint so we can skip downloads when up to date. Catalog enforcement for paid features stays in the existing Worker entitlement layer per internal production safety rules.
- All catalog mutations are reviewed PRs. No drive-by edits to `site/data/catalog.json` without `scripts/rewards-catalog-validate.mjs` and the new quarterly gate passing.

---

## 4. Data model upgrades

Edit `site/data/catalog.json` and the matching shape in `src/modules/rewardsCatalog.js`.

### 4.1 Add `rotatingCalendar` per card

```jsonc
"Discover it Cash Back": {
  "currency": "CASH",
  "catch-all": 1,
  "rotating": 5,
  "caps": { "rotating": 1500 },
  "capPeriods": { "rotating": "quarter" },
  "rotatingCalendar": {
    "2026-Q1": { "categories": ["groceries", "drugstores"], "source": "discover.com/credit-cards/cash-back/calendar", "verifiedAt": "2025-12-15" },
    "2026-Q2": { "categories": ["dining", "home_improvement"], "source": "discover.com/credit-cards/cash-back/calendar", "verifiedAt": "2026-03-15" },
    "2026-Q3": { "categories": [], "status": "tba" }
  },
  "notes": "5% rotating quarterly categories (up to $1,500/quarter, activation required)."
}
```

Notes:
- `home_improvement` is a *new* reward category. Add it to `VALID_REWARD_CATEGORIES` in `src/modules/merchantIdentity.js` and to the `MerchantCategory` type. Add MCC mappings (5200, 5211 for home improvement / hardware stores) and brand aliases (`home depot`, `lowes`, `menards`, `ace hardware`).
- `verifiedAt` is per-quarter, distinct from the catalog-wide `reviewedAt`. Lets the app warn for a single stale card without invalidating the whole catalog.
- `status: "tba"` is allowed for future quarters so we can ship them with empty arrays and update later.

### 4.2 Add `cardStatus` and `lastReviewed`

```jsonc
"X1 Card": {
  "currency": "CASH",
  "cardStatus": "discontinued",
  "discontinuedAt": "2024-06-01",
  "lastReviewed": "2026-05-09",
  "catch-all": 2,
  "notes": "Acquired by Robinhood; portfolio migrated."
}
```

Behavior: `rankOptimalCards` should skip `cardStatus === "discontinued"` candidates and `useSubscriptions` / catalog UI should hide them from the Add-Card picker. Verify all consumers in `src/modules/issuerCards.js` and `CreditCardsSection.tsx`.

### 4.3 Add `signupBonusCalendar` (optional, per-card)

Welcome offers are time-bound. Move from inline `bonusRules` into a structured array so we can express start/end dates and elevated offers:

```jsonc
"signupBonusCalendar": [
  {
    "amount": 75000,
    "currency": "CHASE_UR",
    "spendRequired": 4000,
    "spendWindowDays": 90,
    "startsAt": "2026-04-01",
    "endsAt": "2026-07-31",
    "source": "chase.com/sapphire-preferred"
  }
]
```

The existing signup-bonus tracker already drives `signupBonuses.ts`; bridge it to read this calendar instead of hard-coded numbers.

### 4.4 Currency valuations (CPP)

`VALUATIONS` already exists in the OTA payload. Add `valuationsLastReviewed` per currency:

```jsonc
"VALUATIONS": {
  "CAPITAL_ONE": { "cpp": 1.7, "reviewedAt": "2026-05-01", "source": "thepointsguy.com/may-2026-valuations" },
  "CHASE_UR":   { "cpp": 2.05, "reviewedAt": "2026-05-01", "source": "thepointsguy.com/may-2026-valuations" }
}
```

This is a **breaking shape change** if downstream code expects a plain number. Search-before-edit:

```
rg --type js --type ts "VALUATIONS\\[|valuations\\[|currencyValuations\\[" src/
```

Either bump the JSON schema version and migrate `injectOTACatalog`, or add a parallel `valuationsMetadata` object and keep the flat `VALUATIONS` map.

### 4.5 Payload envelope

Top-level catalog adds:

```jsonc
{
  "schemaVersion": 2,
  "version": "2026-05-13",
  "generatedAt": "2026-05-13T00:00:00.000Z",
  "reviewedAt": "2026-05-13T00:00:00.000Z",
  "signature": "<base64 HMAC-SHA256 of REWARDS_CATALOG+VALUATIONS+rotatingCalendars>",
  "REWARDS_CATALOG": { ... },
  "VALUATIONS": { ... }
}
```

`ota.js` learns to:
- Read `schemaVersion`. If unknown, reject.
- Verify `signature` against the public key. If invalid, log and fall back to bundled catalog (do *not* cache).
- Surface `reviewedAt` on the "Last reviewed" pill.

Public verification key location: `src/modules/securityKeys.js` (already exists for similar purposes — confirm).

---

## 5. Authoring pipeline

Three phases, each independently shippable.

### Phase P1 — Manual review with CI gates (1–2 days)

1. Add `scripts/rewards-catalog-coverage.mjs`:
   - Computes the current quarter (`getCurrentQuarter()` helper, expose for tests).
   - Asserts every card with `rotating: 5` has a non-empty `rotatingCalendar[currentQuarter].categories`.
   - Asserts every `signupBonusCalendar` entry that's not expired has fresh `verifiedAt` within 90 days.
   - Fails CI if checks miss.
2. Wire into `npm run verify` (already a CI command).
3. Add a `CHANGELOG_CATALOG.md` next to `site/data/catalog.json`. Every PR that edits the catalog must append an entry.
4. Add a `CATALOG_REVIEW_RUNBOOK.md` listing canonical sources per card (Discover calendar URL, Chase rewards center, Citi Custom Cash list, BoA Cash Rewards list, TPG monthly valuations).
5. Quarterly: open a "Catalog refresh — YYYY-Qn" issue ~6 weeks before quarter starts. Block-merge the catalog PR until issuers have published.

**Approval gate before Phase P2**: confirm with Michael that signed payloads + freshness banner are working, then move on.

### Phase P2 — In-app freshness UX (1–2 days)

1. Compute `catalogFreshness` in a memoized selector:
   - `fresh`: reviewedAt within 14 days.
   - `current`: 14–45 days.
   - `stale`: 45–90 days.
   - `expired`: > 90 days **or** current-quarter rotating categories missing for any card the user owns.
2. Surface on three surfaces:
   - **Cash Flow** ("Recurring commitments" header): small pill that links to a sheet explaining what's stale.
   - **Portfolio → Best Card** (Quick Picks header): same pill.
   - **AddAccountSheet** "Activated rotating categories" block: when the catalog is stale OR the calendar is empty for the current quarter, swap the static chips for a "We don't know this quarter's categories yet — tap to enter manually" path. Default the user's old activation forward only if the same category exists in the new quarter.
3. New user setting `rewards.warnWhenStale` (default true) under Settings → Rewards. Honor it in the pill render.

### Phase P3 — Optional automated polling (3–5 days)

Worker cron, opt-in per issuer. Reasoning: scrapers break. We don't want a broken scraper silently zeroing out the catalog.

1. New `worker/src/routes/catalogIngest.js`:
   - Cron triggered weekly (`crons = ["0 9 * * MON"]` in `wrangler.toml`).
   - For each enabled source (Discover calendar URL, Chase Freedom calendar URL, BoA Cash Rewards page, Citi Custom Cash list, TPG points valuations), `fetch()` HTML, parse with `cheerio`-like Worker-safe HTML parser, diff against `site/data/catalog.json`.
   - On non-zero diff, post to a private Discord/Slack webhook with proposed changes. Do **not** auto-PR.
2. Add a per-source health metric: last-successful-fetch timestamp. Surface in `worker/src/routes/systemRoutes.js` for ops visibility.
3. Add unit tests for each parser against a stored snapshot HTML file so we catch issuer-side markup changes deterministically.

Risk: scraping public pages should be fine, but log a `User-Agent` we own and respect each domain's robots.txt. Document this in the runbook.

### Phase P4 — Schema-driven editor (optional, polish)

A simple authoring page on the marketing site (or a tiny internal Pages app) that loads `catalog.json`, lets a reviewer edit a single card or rotating quarter, runs `rewards-catalog-validate.mjs` in the browser via wasm, and emits a clean PR via GitHub API. Saves the reviewer — and Michael — from raw JSON wrangling.

---

## 6. Catalog content expansions to do alongside the schema work

These are the gaps I noticed during discovery; verify each against the issuer's published terms before changing rates.

### New / underrepresented cards to add

- **U.S. Bank Smartly Visa** — up to 4% catch-all (tiered by USB deposit balance). Tier handling will need a new field; recommend exposing the max as `"catch-all": 4` + `notes` until we model tiers.
- **Robinhood Gold Card** — 3% catch-all with Gold subscription, 5% travel via Robinhood portal.
- **Wells Fargo Autograph Journey** — 5x hotels, 4x airlines (direct), 3x dining/other travel.
- **Citi Strata Premier** — confirm rates (your Ledger screenshot already references this card).
- **Bilt Mastercard** — 3x dining, 2x travel, 1x rent (capped). Rent paths matter for Cash Flow.
- **PenFed Pathfinder Rewards** — military/travel niche.
- **Amazon Business Prime Card** — already in tests, ensure it's in the catalog.

### Cards to verify / refresh

- **Capital One Venture / Venture X** — confirm 10x hotels & rental cars + 5x flights via Cap One Travel still current; verify Anniversary $300 travel credit modeling (it's not a rate, but it affects effective value for `effectiveYield`).
- **Chase Sapphire Reserve / Preferred** — verify Chase Travel portal multipliers and dining definitions; the Reserve rate restructure has cycled multiple times.
- **Discover it Cash Back** — replace the static rotating-category UI list with the live `rotatingCalendar` (this is the screenshot-driven defect).
- **Citi Custom Cash** — confirm the choice category list is complete (gas, grocery, dining, drugstores, transit, streaming, entertainment, fitness clubs, live entertainment, home improvement).
- **Chase Freedom Flex** — current Q2 2026 5% categories (verify against Chase rewards center).
- **Bank of America Customized Cash Rewards** — verify the 6 choice categories and the $2,500/quarter combined cap.

### Currency valuations to refresh (CPP)

Pull from TPG May 2026 valuations (or DoC/Frequent Miler if you prefer):

- CHASE_UR
- AMEX_MR
- CAPITAL_ONE
- CITI_THANKYOU
- HILTON_HONORS (frequent devaluations; double-check)
- MARRIOTT_BONVOY
- HYATT_WOH
- DELTA_SKYMILES
- UNITED_MILES
- AVIANCA_LIFEMILES
- SOUTHWEST_RR

### Merchant brand and Plaid-category expansions

The brand-alias work I just shipped in `src/modules/merchantIdentity.js` covers Amazon Prime family + 30+ dining chains + major gas brands. Remaining gaps worth filling:

- **Grocery chains** (not yet captured by keyword "market"/"supermarket"): Trader Joe's, Aldi, H-E-B, Wegmans, Publix, Sprouts, ShopRite, Stop & Shop, Giant, Harris Teeter, King Soopers.
- **Home improvement** (new category — see §4.1): Home Depot, Lowe's, Menards, Ace Hardware, True Value, Harbor Freight.
- **Office supply / shipping** (if we add an `office_supplies` category, which a few business cards bonus): Staples, Office Depot, FedEx, UPS Store.
- **Pharmacies beyond CVS/Walgreens**: Rite Aid, Duane Reade (Walgreens-owned but distinct branding).
- **Wholesale clubs** beyond Costco/Sam's: BJ's Wholesale.
- **Streaming services**: Crunchyroll, Funimation, FuboTV, Sling, Discovery+ (now folded into Max — handle the merge), Tidal, Pandora, SiriusXM.

For each new brand, mirror the pattern: alias list in `BRAND_ALIASES`, mapping in `BRAND_REWARD_CATEGORY`. Add a corresponding regression test in `src/modules/rewardsBillsIntelligence.test.ts` or `src/modules/tabs/transactionFeed/helpers.test.ts` so we don't regress.

---

## 7. Step-by-step execution order

Do these in order. Stop at each approval gate for Michael's approval.

1. Read the internal production rules, this plan, and `src/modules/rewardsCatalog.js`, `src/modules/ota.js`, `site/data/catalog.json`, `scripts/rewards-catalog-validate.mjs`. Run `npm run rewards:catalog:check` and confirm it passes today.
2. **Data model — non-breaking additions first.**
   - Add `rotatingCalendar` (empty object allowed) to every card with `rotating: 5`.
   - Add `cardStatus: "active"` default + `lastReviewed` per card. Keep validator permissive.
   - Add `home_improvement` to `VALID_REWARD_CATEGORIES` in `merchantIdentity.js`, MCC table (5200, 5211), and brand aliases (`home depot`, `lowes`, etc.). Update tests.
3. **Coverage script + CI gate.**
   - Implement `scripts/rewards-catalog-coverage.mjs` (current-quarter coverage + valuations freshness).
   - Wire into `verify` script.
   - Backfill the current quarter (`2026-Q2`) for all rotating-category cards using the issuer sources listed in §5/Phase P1.
4. **Run full verification.** Typecheck, lint, unit tests, coverage script. `npm run verify`. Approval gate before shipping data changes.
5. **Sign the OTA payload.**
   - Generate an HMAC key. Store private key in Cloudflare Pages env, public key in `src/modules/securityKeys.js`.
   - Add a build-time signing step in `scripts/sync-site.cjs` (or wherever the catalog gets published).
   - Update `ota.js` to verify signatures; reject unsigned payloads.
   - Add an integration test that a tampered payload is rejected.
6. **In-app freshness UX.**
   - Compute `catalogFreshness` selector.
   - Surface pill in Cash Flow header, Best Card header, AddAccountSheet "Activated rotating categories" block.
   - Add `Settings → Rewards → Warn when stale` toggle (default on).
7. **AddAccountSheet rotating-category list becomes data-driven.**
   - Read the card's `rotatingCalendar[currentQuarter].categories` instead of the static options shown in the screenshot.
   - When empty: show "Issuer hasn't published this quarter's list — tap to enter manually."
   - When non-empty: prefill chips, let user toggle on/off to mark activation.
8. **Currency valuations refresh.** Pull current TPG/DoC values. Update `VALUATIONS` (and per-currency `reviewedAt` if you ship §4.4). Run regression tests — Venture's effective yield will move with CAPITAL_ONE CPP; expect Ledger best-card winners to shift.
9. **Catalog content fills.** New cards from §6 (one PR each), brand alias expansions from §6. Each PR includes a regression test.
10. **(Optional) Phase P3 cron scrapers.** Only after Michael says go. Each source ships behind a feature flag; failures post to ops channel, never auto-modify the catalog.

---

## 8. Risks and how to mitigate

- **Bad payload bricks ranking.** Mitigated by: HMAC signing, schema validation, version-monotonic gate (already in `ota.js`), and bundled fallback. Add an integration test that proves a corrupt remote payload falls back to bundled.
- **Currency CPP changes shift recommended cards globally.** Snapshot the existing winners in a test before changing CPP, then update the test alongside the change so the diff is auditable.
- **Rotating-category UX confusion when a quarter is unannounced.** The "tap to enter manually" path lets the user keep using the app; don't show wrong defaults silently.
- **Scrapers (Phase P3) hallucinate diffs when issuers redesign their pages.** Stored HTML snapshots in tests; every parser must fail loud, not silently emit junk.
- **Editorial bias / outdated review schedule.** The CHANGELOG + quarterly issue cadence is the lightweight forcing function. Add a `lastReviewed` reminder banner for cards untouched in 180 days.
- **App Store review risk.** None — this is data and infrastructure. No new entitlements, no new background modes. Confirm before each release that the OTA endpoint is reachable from the iOS network sandbox (the build already does this).
- **Compliance: don't imply guaranteed rates.** Catalog notes should say "as published by issuer" and the freshness pill should be visible whenever the user makes a recommendation-driven decision. Internal financial logic standards apply.

---

## 9. What this implementation should NOT do

- Don't ship rotating-category UI changes without the new data shape in place — it'll just move the staleness from the UI to the JSON.
- Don't auto-merge catalog PRs from scrapers, even from your own cron.
- Don't expand the bundled `rewardsCatalog.js` directly without updating `site/data/catalog.json` in the same PR. They are intentionally kept in sync.
- Don't change `VALUATIONS` or remove cards without a regression test that pins the resulting recommendation diff.
- Don't bypass `npm run verify`. This catalog feeds every Best Card recommendation in the app.

---

## 10. Quick reference

- Canonical catalog: `site/data/catalog.json`
- Bundled fallback: `src/modules/rewardsCatalog.js`
- OTA loader: `src/modules/ota.js`
- Existing validator: `scripts/rewards-catalog-validate.mjs`
- Merchant inference (recently expanded): `src/modules/merchantIdentity.js`
- Consumers: `src/modules/rewardsBillsIntelligence.ts`, `src/modules/tabs/transactionFeed/helpers.ts`, `src/modules/tabs/CardWizardTab.tsx`, `src/modules/portfolio/CreditCardsSection.tsx`, `src/modules/tabs/AddAccountSheet.tsx`

End of plan.
