# Rewards Catalog Review Runbook

## Cadence

- Review the rewards catalog at least every 45 days.
- Open the quarterly rotating-category review roughly six weeks before each quarter starts.
- Ship a current-quarter update before the quarter begins when issuers have published the calendar.
- Treat missing current-quarter rotating categories as a release blocker.

## Runtime Delivery

- Accuracy fixes should ship through backend-served catalog payloads whenever possible.
- The app reads cached OTA catalog data on boot, then refreshes in the background. After a backend catalog fix is available, a user can close and reopen the app to pick up the corrected rewards/card/category data without a full app update.
- Keep bundled catalog changes current as a fallback, but do not treat an app release as the primary path for card, rewards, Best Card, rotating-category, or bonus-category accuracy fixes.

## Sources

- Chase Freedom rotating categories: https://media.chase.com/news
- Discover rotating categories: https://www.discover.com/credit-cards/cash-back/cashback-calendar.html
- Bank of America Customized Cash Rewards categories: https://www.bankofamerica.com/credit-cards/products/cash-back-credit-card/
- Citi Custom Cash eligible categories: https://www.citi.com/credit-cards/citi-custom-cash-credit-card
- The Points Guy monthly valuations: https://thepointsguy.com/points-and-miles/monthly-valuations/

Prefer issuer-owned pages when available. If an issuer page is unavailable or blocks static review, use a reputable secondary source and record it in `CHANGELOG_CATALOG.md`.

## Manual Review Steps

1. Update both `public/data/catalog.json` and `site/data/catalog.json` in the same change.
2. Keep `VALUATIONS` as a flat currency-to-cpp map. Put review dates and sources in `VALUATIONS_METADATA`.
3. For each card with `rotating: 5`, update `rotatingCalendar[currentQuarter]` with non-empty categories and a source.
4. Add the next quarter key. Use `{ "categories": [], "status": "tba" }` only when the issuer has not published.
5. Add or update `lastReviewed` on cards touched during review.
6. Append a changelog entry with dates, sources, and any taxonomy decisions.

## Validation

Run these before staging:

```bash
npm run rewards:catalog:check
npm run rewards:catalog:coverage
```

For full pre-merge verification, run:

```bash
npm run verify
```

## Safety Rules

- Do not put secrets, API tokens, private reviewer notes, or signing keys in the catalog.
- Do not deploy from a catalog review unless Michael explicitly asks for a deploy.
- Do not auto-apply scraper output. Automated polling may propose diffs later, but a human-reviewed PR remains the source of truth.
- Do not model issuer-specific merchants as broad reward categories unless they match Catalyst's merchant taxonomy.
