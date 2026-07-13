# Rewards Catalog Changelog

## 2026-07-13

- ADD seven approved loyalty programs to the bundled and OTA catalogs (18 -> 25 total): Wyndham Rewards (0.67 cpp, existing `WYNDHAM`), Choice Privileges (0.50 cpp, new `CHOICE_POINTS`), Aeroplan (1.40 cpp, existing `AEROPLAN`), British Airways Club (Avios) (1.30 cpp, existing `AVIOS`, with British Airways Executive Club/Avios aliases), Amtrak Guest Rewards (1.00 cpp, new `AMTRAK_POINTS`), Enterprise Plus (null currency/value), and Avis Preferred (null currency/value). Each addition has a verified square local logo asset and OTA `logoUrl`.
- RENAME Alaska Airlines Mileage Plan -> Atmos Rewards while retaining `ALASKA_MILES` at 1.50 cpp. Normalize legacy `alaska-mileage-plan`, Alaska Mileage Plan/Alaska Airlines Mileage Plan names, and saved `ALASKA_MILES` records to the `atmos-rewards` catalog identity without changing user record IDs, balances, reward currency, or custom account names.
- VALUE the two genuinely new currencies conservatively: Choice Privileges absent -> 0.50 cpp, discounted below the 0.70 cpp July upper-bound reference and grounded in Choice redemption pricing; Amtrak Guest Rewards absent -> 1.00 cpp, matching Amtrak’s published 2,500-points-for-$25 gift-card redemption floor. Reuse existing conservative Aeroplan 1.40, Avios 1.30, Wyndham 0.67, and Atmos/Alaska 1.50 defaults.
- REBUILD catalog payload `2026-07-13.7` -> `2026-07-13.8`; public/site payloads remain byte-identical. All 254 card records and all 182 `CARD_ART` records are unchanged (record hashes preserved).

Loyalty program and valuation sources reviewed 2026-07-13:

- Wyndham Rewards redemption terms: https://www.wyndhamhotels.com/wyndham-rewards/terms/redeeming
- Choice Privileges redemption structure (reward nights from 8,000 points): https://www.choicehotels.com/choice-privileges/redeem-points
- Aeroplan flight-reward chart: https://www.aircanada.com/content/dam/aircanada/loyalty-content/documents/flight-rewards-chart-en.pdf
- British Airways Club / Avios program: https://www.britishairways.com/content/the-british-airways-club/avios
- Amtrak Guest Rewards redemptions (gift cards from 2,500 points for $25): https://www.amtrak.com/guestrewards/ways-to-redeem
- Enterprise Plus: https://www.enterprise.com/en/car-rental/loyalty.html
- Avis Preferred: https://www.avis.com/en/loyalty-profile/avis-preferred
- Atmos Rewards rename and one-to-one mileage conversion: https://news.alaskaair.com/company/introducing-atmos-rewards/
- July 2026 published upper-bound valuation reference used only as a ceiling: https://thepointsguy.com/loyalty-programs/monthly-valuations/

Logo sources reviewed 2026-07-13:

- Wyndham Rewards official SVG: https://www.wyndhamhotels.com/content/dam/images/global/logos/wr_logo_RGB_solid.svg
- Choice Privileges official press-kit PNG: https://media.choicehotels.com/download/choice-logo-privileges.png
- Aeroplan official-logo SVG via Wikimedia Commons: https://commons.wikimedia.org/wiki/Special:Redirect/file/Aeroplan%202020%20Logo.svg
- British Airways CC0 icon path via Simple Icons: https://raw.githubusercontent.com/simple-icons/simple-icons/develop/icons/britishairways.svg
- Amtrak official-logo SVG via Wikimedia Commons: https://commons.wikimedia.org/wiki/Special:Redirect/file/Amtrak%20logo%202.svg
- Enterprise official-logo SVG via Wikimedia Commons: https://commons.wikimedia.org/wiki/Special:Redirect/file/Enterprise%20Rent-A-Car%20Logo.svg
- Avis Preferred official image: https://s7d1.scene7.com/is/image/abggwebprod/avis-preferred-logo?wid=338&fmt=png-alpha
- Atmos Rewards official press-kit lockup: https://news.alaskaair.com/wp-content/uploads/2025/08/AtmosRewards-lockup-ASHA-presskit_02_AtmosRewards-ASHA-spbl-Alt-01.png

- CORRECT the Big-7 valuation review after Michael’s final policy call: Chase Ultimate Rewards 2.05 -> 1.50 cents per point, American Express Membership Rewards 2.00 -> 1.50, Capital One miles 1.85 -> 1.45, and Citi ThankYou points 1.90 -> 1.50. Keep the legitimate hotel refreshes unchanged at Hilton Honors 0.40, Marriott Bonvoy 0.80, and World of Hyatt 1.60. TPG July 2026 valuations remain an aspirational upper-bound reference, not the app default; the conservative practical-average values avoid overstating displayed rewards and reshuffling Best Card away from the app’s safe-to-spend positioning. Rebuild payload `2026-07-13.6` -> `2026-07-13.7`; public/site remain byte-identical, and `CARD_ART`, `LOYALTY_PROGRAMS`, and all card records remain unchanged.

- ADD approved card source records so the bundled source now matches catalog payload `2026-07-13.5`: American Express Graphite Business Cash Unlimited (source absent -> unlimited 2% cash back on eligible purchases and 5% on eligible flights/prepaid hotels booked through American Express Travel Online), Royal ONE (source absent -> 3x eligible Royal Caribbean/Celebrity/Silversea, 2x grocery/gas/EV charging, 1x other), and Royal ONE Plus (source absent -> 4x eligible Royal Caribbean/Celebrity/Silversea, 2x airline/hotel/dining/grocery/gas/EV charging, 1x other). Added Royal ONE points valuation (source absent -> 1.0 cent per point) and regression coverage.
- VERIFY the already-published Royal ONE welcome offers with no payload term change: Royal ONE remains 45,000 points after $2,000 in 90 days (a $450 reward value) and Royal ONE Plus remains 70,000 points after $3,000 in 90 days (a $700 reward value); both live program offers say they end July 14, 2026 and auto-expire through `endsAt`.
- MODIFY July 2026 Big-7 valuations (cents per point): Chase Ultimate Rewards 1.5 -> 2.05, American Express Membership Rewards 1.5 -> 2.0, Capital One miles 1.45 -> 1.85, Citi ThankYou points 1.5 -> 1.9, Hilton Honors 0.41 -> 0.4, Marriott Bonvoy 0.77 -> 0.8, and World of Hyatt 1.65 -> 1.6. Only those seven `VALUATIONS_METADATA.reviewedAt` values advanced from 2026-05-25 -> 2026-07-13.
- ADD Digital Federal Credit Union (DCU) as a separate institution picker entry (absent -> added) using official DCU colors `#01675A` and `#04AA84`. First Tech FCU remains unchanged; there is no rename, alias, or migration.
- REBUILD catalog payload `2026-07-13.5` -> `2026-07-13.6`; public/site payloads are byte-identical. `CARD_ART` and `LOYALTY_PROGRAMS` were preserved exactly.

Sources reviewed:

- American Express Graphite product page (verified 2026-07-13): https://www.americanexpress.com/us/credit-cards/business/business-credit-cards/graphite-business-cash-unlimited-card/45094/
- Bank of America Royal ONE product page and live disclosures (verified 2026-07-13): https://www.bankofamerica.com/credit-cards/products/royal-one-credit-card/
- Bank of America Royal ONE Plus product page and live disclosures (verified 2026-07-13): https://www.bankofamerica.com/credit-cards/products/royal-one-plus-credit-card/
- Royal Caribbean Royal ONE program page, including July 14 offer end date (verified 2026-07-13): https://www.royalcaribbean.com/royal-one-visa-card
- TPG July 2026 monthly valuations (verified 2026-07-13): https://thepointsguy.com/loyalty-programs/monthly-valuations/
- DCU official homepage and published stylesheet (verified 2026-07-13): https://www.dcu.org/
  - https://www.dcu.org/etc.clientlibs/dcu/clientlibs/clientlib-site.lc-9fa9edaf4b520430a8fb2a8971066842-lc.min.css

Notes:

- The Graphite source record intentionally models only the 2% base and Amex Travel flight/prepaid-hotel 5% rate; it does not broaden the 5% rule to other travel.

## 2026-07-09

- ADD merchant swatch + brand identity for Claude (Anthropic AI subscription): `claude` in MERCHANT_DATABASE (catch-all, #D97757 sourced from the official Claude logo SVG on Wikimedia Commons), name aliases (claude/claude pro/claude max/anthropic) in shared/merchantIdentity.js, claude.ai domain in the brand registry, and an official simple-icons brand icon. Merchants payload `2026-07-08.1` -> `2026-07-09.1`. Gap reported by Michael (Claude subscription rendered with no image); ChatGPT was already covered, Claude was not.

Sources reviewed: https://upload.wikimedia.org/wikipedia/commons/8/8a/Claude_AI_logo.svg (logo fill #d97757), https://raw.githubusercontent.com/simple-icons/simple-icons/develop/icons/claude.svg (icon path, CC0).
Notes: catalog.json untouched (no offer/bonus/rewards changes); merchants payload only.

## 2026-07-08

- Weekly refresh (catalog version `2026-07-08.1`, merchants payload `2026-07-08.1`). Re-verified against issuer pages with no term changes: Chase Freedom Unlimited and Freedom Flex ($200 / $500 / 3 months), Capital One Venture X (75,000 miles / $4,000 / 3 months), Chase Ink Business Preferred (100,000 points / $8,000 / 3 months); their `verifiedAt` stamps advanced to 2026-07-08. Rotating calendars unchanged: Q3 2026 re-confirmed for all four rotating cards, Q4 2026 still TBA at both issuers (announcements expected September).
- Added `instantOffer` support for granted-on-approval welcome offers (validator requires `spendRequired`/`spendWindowDays` of exactly 0; browse-only, not trackable) and added the Prime Visa $150 Amazon gift card on-approval offer as the first instant entry.
- Added Citi Strata Premier welcome bonus: 60,000 ThankYou points after $4,000 in the first 3 months (`CITI_TYP`).
- Added 10 merchant swatches: Vrbo, Hopper, Sun Country Airlines, Breeze Airways, Avelo Airlines (travel); Fanatics, GOAT, Carhartt (online shopping); AXS, Scheels (catch-all). Colors taken from official logo SVGs or published brand palettes.
- MODIFY (catalog version `2026-07-08.2`): Capital One Savor cash bonus raised $200 -> $250 (same $500 / 3 months), per the live Capital One page; entry id renamed `bonus:capital-one-savor-200-500-90` -> `bonus:capital-one-savor-250-500-90`. Capital One Venture re-verified at 75,000 / $4,000 / 3 months (no change). Quicksilver's $200 amount confirmed but spend terms were not rendered on the public page; it stays on the manual re-check list with the Amex cash cards.

Sources reviewed:

- Chase Freedom Unlimited (verified 2026-07-08): https://creditcards.chase.com/cash-back-credit-cards/freedom/unlimited
- Chase Freedom Flex (verified 2026-07-08): https://creditcards.chase.com/cash-back-credit-cards/freedom/flex
- Capital One Venture X (verified 2026-07-08): https://www.capitalone.com/credit-cards/venture-x/
- Capital One Venture (verified 2026-07-08): https://www.capitalone.com/credit-cards/venture/
- Capital One Savor $250 offer (verified 2026-07-08): https://www.capitalone.com/credit-cards/savor/
- Chase Ink Business Preferred (verified 2026-07-08): https://creditcards.chase.com/business-credit-cards/ink/business-preferred
- Prime Visa gift-card offer (verified 2026-07-08, cross-checked on amazon.com offer-details page): https://creditcards.chase.com/cash-back-credit-cards/amazon-rewards
- Citi Strata Premier landing page (verified 2026-07-08): https://www.citi.com/usc/lpaca/citi/rewards/stratapremier/external_1sp25/index.html
- Discover Q4 status (still TBA as of 2026-07-08): https://www.discover.com/credit-cards/cash-back/cashback-calendar.html

Notes:

- Citi Strata Elite (80,000 points / $4,000 / 3 months per citi.com-indexed content) held back pending a direct page verification; Amex Platinum/Gold public pages do not expose offer terms to static fetch and are due a browser re-check before 2026-07-20.
- U.S. Bank Smartly Visa confirmed to have no spend-based welcome bonus (0% intro APR only); its absence from the bonus list is intentional.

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
