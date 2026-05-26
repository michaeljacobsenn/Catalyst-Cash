# Rewards Catalog Changelog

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
