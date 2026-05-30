# Build-Free Updates Guide

How to update app data **without** shipping a new App Store build. This covers
offers, card earning rates, point valuations, merchants, cancellation links, and
negotiation templates — everything Catalyst Cash serves "over the air" (OTA).

> Audience: Michael. You do not need to be a coder to follow this. The actual
> editing is JSON; the publishing is one deploy command. When in doubt, ask an
> agent to make the edit and run validation, then you review and approve the deploy.

For a one-prompt monthly refresh workflow, use
`docs/MONTHLY_REWARDS_CATALOG_UPDATE_PROMPT.md`.

---

## 1. The one big idea

The app ships with a **bundled fallback** copy of all this data baked into the
binary. On every launch it also fetches a **fresh copy from your website CDN**
and uses that instead (if it is valid and newer). So:

- To fix or update this data, you edit a **JSON file** and **deploy the website**.
- Users pick up the change the **next time they open the app** — no App Store review, no new build.
- If the CDN is unreachable or a payload is broken, the app safely falls back to the bundled copy. Nothing breaks.

This is the same mechanism for card rewards, valuations, merchants, offers,
cancellation links, and negotiation templates. They all ride in the **same file**.

---

## 2. What you can update build-free

Everything below lives in one signed payload file and updates without a build:

| Data | Payload key | What it controls |
|---|---|---|
| Card earning rates & categories | `REWARDS_CATALOG` | Best Card math: multipliers, caps, rotating categories |
| Point/mile valuations | `VALUATIONS` (+ `VALUATIONS_METADATA`) | How 3x points compares to 3% cash |
| Merchant database | `MERCHANT_DATABASE` (separate `merchants.json`) | Merchant → category/brand matching |
| **Activated-offer catalog** | `PUBLIC_OFFERS` | The "Browse offers" one-tap list |
| **Known welcome-bonus catalog** | `PUBLIC_WELCOME_BONUSES` | The vault-scoped "Browse bonuses" one-tap list |
| Cancellation links | `CANCELLATION_LINKS` | Subscription cancel-flow links |
| Negotiation templates | `NEGOTIATION_TEMPLATES` | Bill-negotiation tactics |

**What you CANNOT change build-free:** app screens, buttons, logic, the chart
itself, gating, pricing tiers, or anything in the app's code. Those need a build.

---

## 3. Where the files live

There are **two** copies of the catalog and they must stay identical:

- `public/data/catalog.json` — **the source of truth. Edit this one.**
- `site/data/catalog.json` — a synced copy that actually gets deployed.

Also: `public/data/merchants.json` (+ its `site/` copy) for the merchant database.

> **Critical:** `public/data/catalog.json` is the master. The deploy step copies
> it over `site/data/catalog.json` automatically. If you only edit `site/`, your
> change will be **silently overwritten** at deploy time. Always edit `public/`
> (or edit both), then run the sync.

---

## 4. The version-gating gotcha (read this)

The app only accepts the CDN copy if it is **as new or newer** than the bundled
copy. Freshness is judged by the `reviewedAt` date at the top of `catalog.json`.

**If you change anything in the catalog, bump `reviewedAt` (and `version`) to
today.** If you forget, the app may decide your edit is "older than built-in" and
ignore it. The two fields at the top of the file:

```json
"version": "2026-05-27.1",
"reviewedAt": "2026-05-27T00:00:00.000Z",
```

Bump both whenever you publish. Use today's date.

---

## 5. How to update OFFERS (the Browse list)

The offers catalog is the `PUBLIC_OFFERS` array in `catalog.json`. Each entry is
one tap-to-track offer the user sees under "Browse offers."

**Only publish broadly-available, public offers** (e.g. partner perks every
holder of a card gets). Do NOT publish targeted Amex Offers / Chase Offers —
those are user-specific and would be misleading as universal facts. Every entry
should carry a "verify in your card app" note.

Use `PUBLIC_OFFERS` for durable card-product perks and public partner credits
only. Rotating categories, temporary elevated merchant offers, and targeted
issuer offers should live in a separate future payload so the app can label and
expire them differently.

The app only shows public offers that are still active and confidently match at
least one credit card in the user's vault. Card-specific offers need
`cardMatchers`, and product-specific perks should require a real product-name
match. This prevents generic Plaid imports like `CARD 1234` from seeing a Chase
Sapphire Reserve-only offer just because the institution says Chase.

One entry looks like:

```json
{
  "id": "pub:chase-doordash-restaurant-credit",
  "title": "DoorDash Restaurant Credit",
  "merchantName": "DoorDash",
  "category": "dining",
  "cardName": "Chase Sapphire Reserve",
  "fixedValue": 5,
  "cardMatchers": [
    { "issuer": "Chase", "names": ["Sapphire Reserve", "Chase Sapphire Reserve"] }
  ],
  "notes": "Sapphire Reserve: monthly DoorDash restaurant promo. Confirm current terms in the Chase app."
}
```

Field rules:

- `id` — must be **stable and unique**, prefix `pub:`. Reusing an id lets the app
  recognize an offer the user already tracked. Never reuse one id for a different offer.
- `title` — short human label shown in the list (required).
- `merchantName` and/or `category` — at least one is required so it can match spend.
  `category` must be one of: `dining`, `groceries`, `gas`, `travel`,
  `online_shopping`, `streaming`, `drugstores`, `shipping`, `utilities`,
  `catch-all`.
- `cardName` — optional; include it when the offer is tied to a specific card.
- `cardMatchers` — required for Browse visibility. Use `issuer` plus product
  `names` for card-specific perks. Only set `"requiresProductMatch": false` for
  true issuer-wide offers where any card from that issuer is eligible.
- Value: provide `percentBack` **or** `fixedValue` (at least one, both must be ≥ 0).
  Optional: `minSpend`, `maxReward` (the cap), `expiresAt` (ISO `YYYY-MM-DD`).
- `notes` — short, honest, "verify before relying on it" framing.

To **add** an offer: append a new object. To **remove** one: delete its object.
To **expire** one: either delete it or set a past `expiresAt`.

The bundled fallback list lives in `src/modules/publicOffersCatalog.js`
(`BUNDLED_PUBLIC_OFFERS`). Keep it short and conservative; the CDN list is the
one you refresh often. Changing the bundled list needs a build, so don't rely on it.

---

## 6. How to update WELCOME BONUSES

Known welcome bonuses live in the `PUBLIC_WELCOME_BONUSES` array in
`catalog.json`. These power the Welcome Bonuses panel's Browse button.

The Browse list is **vault-scoped**: the app only shows a known bonus when it
can confidently match the issuer and product name to a credit card already in
the user's vault. Generic Plaid names like `CARD 1234` do not unlock
product-specific bonuses.

One entry looks like:

```json
{
  "id": "bonus:chase-sapphire-preferred-75000-5000-90",
  "issuer": "Chase",
  "cardName": "Chase Sapphire Preferred",
  "title": "Sapphire Preferred welcome bonus",
  "rewardAmount": 75000,
  "rewardCurrency": "CHASE_UR",
  "spendRequired": 5000,
  "spendWindowDays": 90,
  "verifiedAt": "2026-05-27",
  "source": "https://creditcards.chase.com/rewards-credit-cards/sapphire/preferred",
  "cardMatchers": [
    { "issuer": "Chase", "names": ["Sapphire Preferred", "Chase Sapphire Preferred"] }
  ],
  "notes": "Verify current offer details before tracking."
}
```

Field rules:

- `id` — stable and unique, prefix `bonus:`.
- `issuer`, `cardName`, `title` — required display fields.
- `rewardAmount`, `rewardCurrency`, `spendRequired`, `spendWindowDays` — required tracker defaults.
- `verifiedAt` and `source` — required. Keep active public bonuses reviewed
  monthly; the coverage check flags entries older than 45 days.
- `cardMatchers` — required. Prefer issuer + exact product names. Do not use a
  broad name like `Venture` if it could match `Venture X` or `VentureOne`.
- `isVariableOffer` — optional; use it for issuer "as high as" or preapproval
  offers, and explain in `notes` that the user should edit the amount if needed.

The bundled fallback list lives in `src/modules/publicWelcomeBonusCatalog.js`.
For normal monthly upkeep, edit `public/data/catalog.json` and validate.

---

## 7. How to update CARD EARNING RATES

Card multipliers, caps, and rotating categories live in `REWARDS_CATALOG` inside
`catalog.json`. The dedicated process for this already exists — follow
`site/data/CATALOG_REVIEW_RUNBOOK.md`. Key points repeated here:

- Update the card's entry (multipliers, caps, category list).
- For rotating-category cards (`rotating: 5`), update
  `rotatingCalendar[<quarter>]` with the current categories + a source, and add
  the next quarter's key (use `"status": "tba"` if the issuer hasn't published).
- Set `lastReviewed` on each card you touch.
- Bump `reviewedAt` and `version` at the top (see §4).
- Use issuer-owned source pages where possible (Chase media room, Discover
  calendar, etc. — listed in the review runbook).

---

## 8. How to update VALUATIONS (points → cents)

`VALUATIONS` is a flat map of currency → cents-per-point, e.g. `"CHASE_UR": 1.5`.
Put the review date and sources in `VALUATIONS_METADATA`, not in the flat map.
Keep valuations conservative (avoid aspirational redemptions). Bump `reviewedAt`.

---

## 9. Publish: validate, then deploy

Always validate before deploying. From the project folder:

```bash
npm run rewards:catalog:check      # JSON is well-formed and schema-valid
npm run rewards:catalog:coverage   # rotating-category coverage check
npm run sync:site                  # copies public/data -> site/data
```

`npm run sync:site` is what keeps the two copies in lockstep. After it runs,
confirm the two files match, then deploy the website:

```bash
npm run deploy:site
```

> **Deploys are an explicit, deliberate action.** Per the repo's safety rules, an
> agent will not deploy for you unless you ask. Validation + sync are safe to run
> anytime; `deploy:site` is the step that goes live.

After deploy, test on a device: close and reopen the app. The new data is fetched
in the background and applied on the **next** launch (it does not hot-swap
mid-session, to avoid layout shifts).

---

## 10. Quick reference: cache keys (for debugging)

If a user reports stale data, these are the on-device caches the app writes from
the CDN (cleared automatically if a payload fails validation):

- `ota_catalog`, `ota_catalog_version`, `ota_catalog_reviewed_at`, `ota_catalog_synced_at`
- `ota_valuations`
- `ota_merchants`, `ota_merchants_version`, `ota_merchants_synced_at`
- `ota_cancellation_links`
- `ota_negotiation_templates`
- `ota_public_offers`
- `ota_public_welcome_bonuses`

The data is served from: `https://catalystcash.app/data/catalog.json` and
`https://catalystcash.app/data/merchants.json`.

---

## 11. Safety rules (do not skip)

- Never put secrets, API tokens, private notes, or signing keys in any catalog file.
- Bump `reviewedAt` / `version` on every catalog change, or the app may ignore it (§4).
- Keep `public/data` and `site/data` in lockstep — edit `public/`, run `sync:site` (§3).
- For offers: only broadly-available public perks, never targeted user-specific offers (§5).
- For welcome bonuses: only show entries with strict vault-card matchers and fresh sources (§6).
- Validate before deploy; deploy only when you intend to go live (§9).
- Log meaningful changes in `site/data/CHANGELOG_CATALOG.md` with date + sources.
