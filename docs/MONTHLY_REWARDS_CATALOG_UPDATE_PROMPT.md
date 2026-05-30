# Monthly Rewards Catalog Update Prompt

Use this prompt with Codex or Claude once a month to update Catalyst Cash's
build-free rewards data in one pass.

```text
You are updating Catalyst Cash's rewards/catalog data for the current month.
Work in /Users/michaeljacobsen/Desktop/CatalystCash.

Goal: expand and refresh every build-free rewards list without deploying unless I explicitly ask.

Update these surfaces:
1. Merchant images
   - Expand src/modules/brandAssets/domainRegistry.ts merchant domains for any merchants referenced by offers, rewards, or common subscription/transaction rows.
   - Prefer canonical public domains. Do not add unsafe/internal domains.

2. Institution, bank, and holdings images
   - Expand institution/issuer/asset domains and aliases in src/modules/brandAssets/domainRegistry.ts.
   - Expand src/modules/bankCatalog.js for common checking, savings, brokerage, HSA, and cash-management institutions.

3. Tracked offers
   - Refresh PUBLIC_OFFERS in public/data/catalog.json.
   - Keep only broadly available public card perks. Do not add targeted Amex Offers, Chase Offers, or private account offers.
   - Require issuer/product cardMatchers so Browse only shows offers applicable to cards in the user's vault.

4. Welcome bonuses
   - Refresh PUBLIC_WELCOME_BONUSES in public/data/catalog.json.
   - Use current issuer-owned pages when possible.
   - Require strict issuer + product cardMatchers. Avoid broad matchers that could show a sibling-card bonus.
   - Set verifiedAt to today's date for every active entry reviewed this run.
   - Set isVariableOffer and notes for "as high as" or preapproval-variable issuer offers.

5. Best Card / card reward information
   - Refresh REWARDS_CATALOG, VALUATIONS, and VALUATIONS_METADATA in public/data/catalog.json and src/modules/rewardsCatalog.js when bundled fallback should change.
   - Keep caps, rotating calendars, choice categories, portal-only rules, and lastReviewed current.
   - Be conservative when a card has categories Catalyst cannot model exactly; note the limitation instead of overstating Best Card math.

6. Card support
   - Expand src/modules/issuerCards.js with active personal/business card products that users may add to the vault.
   - Mark discontinued cards only when clearly discontinued.

Implementation rules:
- Preserve existing user changes. Do not revert unrelated files.
- Keep public/data/catalog.json and site/data/catalog.json identical.
- Bump top-level version/reviewedAt/generatedAt when catalog data changes.
- Do not deploy. Stop after validation and a concise change summary.

Validation to run:
- npm run rewards:catalog:check
- npm run rewards:catalog:coverage
- npm run typecheck
- npm run test:unit -- src/modules/publicOffersCatalog.test.js src/modules/publicWelcomeBonusCatalog.test.js src/modules/tabs/RewardsSurfaceStructure.test.tsx src/modules/ota.test.js src/modules/otaCatalogPayloads.test.js src/modules/brandAssets/domainRegistry.test.ts

Final response:
- Summarize what changed by surface.
- Report every validation command and whether it passed.
- Call out any sources or entries that should be manually reviewed again.
```

Related guide: `docs/BUILD_FREE_UPDATES_GUIDE.md`.
