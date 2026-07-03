# Rewards Catalog Changelog

## 2026-07-02

- Preloaded 2026-Q3 rotating categories (catalog version `2026-07-02.1`) for Chase Freedom Flex and all three Discover rotating cards (Discover it Cash Back, Discover it Student Cash Back, Discover NHL Credit Card), and added explicit `2026-Q4` tba stubs so the manual-entry fallback stays intentional. Categories now switch at the quarter boundary with no push or deploy.
- Chase Freedom Flex 2026-Q3: gas stations and EV charging -> `gas`, public transit -> `transit`, select live entertainment -> `entertainment`. United Way donations are issuer-specific and not modeled as a broad reward category (same treatment as AHA/Feeding America in Q1/Q2).
- Discover 2026-Q3 (shared calendar across all three Discover rotating cards): gas stations and EV charging -> `gas`, local commuter transportation -> `transit`, drugstores -> `drugstores`. Airline purchases are source-confirmed but intentionally not modeled as broad `travel` because Catalyst has no airline-only rotating category.
- Added current Chase Southwest personal-card public welcome bonuses (catalog version `2026-07-02.3`): Priority 60,000 points after $2,000, Premier 55,000 points after $1,500, and Plus 50,000 points after $1,000 in the first 3 months. Source notes include APR ranges and annual fees.
- Expiry hardening (catalog version `2026-07-02.2`): added a `limitedTime` boolean to welcome bonuses and made the validator REQUIRE a valid `endsAt` (or `expiresAt`) on any bonus flagged `limitedTime: true` or whose title/notes read "limited-time"/"elevated offer". Flagged the three limited-time Hilton Amex offers (`endsAt: 2026-07-29`) in both payloads and the bundled module. Runtime already hides bonuses past `endsAt` (`isPublicWelcomeBonusActive`), so flagged promos now age out on their own.
- Replaced the recurring quarter-boundary test time-bomb with an injected-referenceDate contract: a synthetic-card test now covers populated->populated quarter auto-switch and the tba-quarter manual-entry fallback using never-live quarters (2098/2099).

Sources reviewed:

- Chase Freedom Q3 2026 categories (official announcement, verified 2026-07-02): https://media.chase.com/news/chase-freedom-2026-q3-categories
- Discover Q3 2026 categories (official calendar page, verified 2026-07-02 with the live issuer rewards endpoint rendered in browser): https://www.discover.com/credit-cards/cash-back/cashback-calendar.html
  - https://card.discover.com/cardissuer/public/rewards/offer/v1/offer-categories
- Chase Southwest Priority offer (verified 2026-07-02): https://creditcards.chase.com/travel-credit-cards/southwest/priority
- Chase Southwest Premier offer (verified 2026-07-02): https://creditcards.chase.com/travel-credit-cards/southwest/premier
- Chase Southwest Plus offer (verified 2026-07-02): https://creditcards.chase.com/travel-credit-cards/southwest/plus
- Hilton Amex limited-time offers (endsAt 2026-07-29): https://www.americanexpress.com/us/credit-cards/category/rewards-hilton-honors/

Notes:

- Discover Q4 2026 was still TBA at review time; the `2026-Q4` stubs keep the fallback explicit until the issuer publishes.
- This refresh was approved for deployment through `npm run deploy:site`.

## 2026-05-25

- Marked the rewards catalog reviewed on 2026-05-25.
- Expanded SavorOne Cash Rewards to include entertainment and Capital One Travel hotel/rental-car portal earning language.
- Added explicit Citi Strata Premier EV charging wording to the catalog notes.
- Kept Best Card accuracy corrections flowing through the backend-served OTA catalog path.

## 2026-05-13

- Bumped catalog schema to `schemaVersion: 2` and marked the catalog reviewed on 2026-05-13.
- Added per-quarter `rotatingCalendar` coverage for Chase Freedom Flex, Discover it Cash Back, Discover it Student Cash Back, and Discover NHL Credit Card.
- Added `home_improvement` as a reward category for Discover Q2 2026 rotating categories.
- Added `VALUATIONS_METADATA` while keeping the existing flat `VALUATIONS` map for runtime compatibility.
- Marked X1 Card and BlockFi Rewards Visa Signature Card as discontinued so they do not appear as active recommendation candidates.
- Confirmed catalog accuracy fixes should be delivered through backend-served OTA payloads when possible; users can close and reopen the app after a catalog refresh instead of needing a full app update.

Sources reviewed:

- Chase Freedom Q1 2026 categories: https://media.chase.com/news/chase-freedom-2026-q1-categories
- Chase Freedom Q2 2026 categories: https://media.chase.com/news/chase-freedom-2026-q2-categories
- Discover Q1/Q2 2026 categories: https://www.nerdwallet.com/credit-cards/news/discover-5-percent-bonus-categories-Q2-2026
- Points valuation reference: https://thepointsguy.com/points-and-miles/monthly-valuations/

Notes:

- Chase Travel remains represented by an existing portal-specific bonus rule instead of the broad `rotatingCalendar` category list.
- Feeding America, American Heart Association, and Norwegian Cruise Line were not modeled as broad reward categories because they do not map cleanly to Catalyst's merchant taxonomy.
- OTA signing and automated issuer polling remain deferred until there is an approved signing-key design and Worker cron implementation.
