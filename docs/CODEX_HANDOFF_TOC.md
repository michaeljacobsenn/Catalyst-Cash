# Catalyst Cash Codex Handoff TOC

Last updated: 2026-05-06
Repo root: `/Users/michaeljacobsen/Desktop/CatalystCash`

Use this as the compact starting map, not the sole source of truth. First run `git status --short`, then use only the targeted `rg` command for the area you touch.

## New Session Prompt

```text
You are working in `/Users/michaeljacobsen/Desktop/CatalystCash` on Catalyst Cash, an iPhone-first local-first finance app plus static website.

Operating role: act as a skeptical principal engineer with iOS 26.4 app/UI craft, finance/CFO judgment, AI systems rigor, and test-first coding logic. Optimize for privacy, correctness, user trust, and top-tier mobile UX; challenge weak assumptions without overbuilding.

Read `docs/CODEX_HANDOFF_TOC.md` first. Do not bulk-search. Run `git status --short`, preserve unrelated dirty work, then use the relevant targeted search from the TOC. Make narrow edits, verify with the smallest useful commands, and summarize changed files plus verification.

Current critical context:
- Pro gating is intentionally disabled for App Store Connect migration testing: `src/modules/subscription/gating.js` has `BUILD_GATING_OVERRIDE = "off"`. Revert to `null` only when asked.
- App Store Connect migration is blocking product/certificate normalcy; do not assume RevenueCat/App Store purchase failures are app logic failures without checking migration status.
- Website remains website-first. AASA should stay scoped to `/plaid-oauth`; normal/referral routes should open the website unless an explicit app-open flow is used.
- Keep manual-entry users first-class: Plaid is optional convenience, not the core path.
- Current worktree is dirty with staged and unstaged app/site/doc/generated changes. Do not revert or commit unless explicitly asked.
```

## Current Git State

Latest commits:
- `5da94c8` Harden Plaid linking and portfolio UX
- `57a046a` Fix Plaid orphan restore paths
- `badbe8f` Harden Plaid cleanup and backups
- `bd0d572` Fix Plaid linking fallback and disconnect cleanup

Current dirty status as of this update:

```text
M  public/CatalystCash-Guide-Free.html
M  public/CatalystCash-Guide-Pro.html
M  src/modules/guides/guideData.js
 M src/modules/ota.js
 M src/modules/rewardsBillsIntelligence.test.ts
 M src/modules/rewardsBillsIntelligence.ts
 M src/modules/rewardsCatalog.js
 M src/modules/subscription.test.js
 M src/modules/subscription/gating.js
M  src/modules/tabs/AddAccountSheet.tsx
M  src/modules/tabs/CardPortfolioTab.tsx
MM src/modules/tabs/RenewalsTab.tsx
M  src/modules/tabs/renewals/editorSections.tsx
M  src/modules/tabs/renewals/helpers.test.ts
M  src/modules/tabs/renewals/helpers.ts
 M src/modules/tabs/renewals/model.ts
?? src/modules/ota.test.js
```

Interpretation:
- Some files are already staged from prior work (`M `), some are unstaged (` M`), and `RenewalsTab.tsx` has both staged and unstaged changes.
- Do not unstage, revert, or commit these unless the user explicitly asks and scope is confirmed.
- Recent verified local commands: `npm run test:unit -- src/modules/subscription.test.js`, `npm run typecheck`, `git diff --check`.

## Current Active Work Summary

Recent uncommitted work includes:
- Plaid connection resilience and UX around slow initial sync, partial relink, account deletion, reconnect/repair, manual fallbacks, and 429-friendly messaging.
- Portfolio manual-first UX: plus button opens manual/Plaid add sheet; top-right Plaid/link affordance was removed/changed to avoid unclear behavior.
- Add-account drawer UX: swipe/tap-outside close, no close X, less sensitive dashboard refresh interaction.
- Face ID/loading cleanup: use the passcode keypad lock screen universally; remove large biometric-only screen and extra logo-less boot screen.
- Cash Flow/Renewals UX: remove draft support messages; title-cased friendly actions (`Manage Subscription`, `Review Plan Options`); tighter centered action buttons.
- Cash Flow payment source selector: quick inline account/card assignment for expenses; must use real portfolio accounts only, no hardcoded account options.
- Cash Flow best-card suggestion: must be responsive to payment-source changes, hide when already using the best card, show full unambiguous card names, and coexist cleanly with subscription actions.
- Rewards best-card engine: include active welcome bonus value, active offers, custom valuations, caps, and catalog freshness; preserve full card identity where Freedom Unlimited/Flex-style names could be confused.
- OTA rewards catalog guard: reject older live catalogs than bundled metadata and keep newer cached/bundled data.
- Temporary Pro testing override: gating mode is build-forced `off`.

## App Store / RevenueCat / Pro Gating

Primary files:
- `src/modules/subscription/gating.js`
- `src/modules/subscription.js`
- `src/modules/subscription.test.js`
- `src/modules/revenuecat.js`
- `src/modules/identitySession.js`
- `src/modules/appShell/useAppShellRuntime.ts`
- `docs/APP_STORE_CONNECT_RUNBOOK.md`

Current state:
- `BUILD_GATING_OVERRIDE = "off"` is intentional while App Store Connect migration is pending.
- In off mode, `isPro()` returns true, `getCurrentTier()` returns Pro, UI gates hide, quotas/cooldowns are bypassed, and backend calls include testing headers.
- Stored paid entitlement state is not changed; `hasPaidProAccess()` still reports actual stored subscription state.
- RevenueCat/App Store product issues may be migration/config related, not necessarily code defects.
- App Store state from local runbook: build `2.0.0 (55)` was rejected on 2026-04-28; build `2.0.0 (56)` is the current resubmission in review; build `2.0.0 (57)` is archived locally but export/upload is blocked until Apple restores Team ID `4ETPMUFF46` distribution signing after the individual-to-organization migration.
- Confirm live App Store Connect state before acting. Do not submit, select a build, deploy IAPs, or change signing without explicit user approval.

Targeted search:

```bash
rg "BUILD_GATING_OVERRIDE|getGatingMode|isGatingEnforced|shouldShowGating|isPro|hasPaidProAccess|RevenueCat|Purchases|IAP_PRODUCTS|entitlement|subscription-state" src/modules docs -n
```

Verify:

```bash
npm run test:unit -- src/modules/subscription.test.js src/modules/revenuecat.test.js src/modules/identitySession.test.js
npm run typecheck
```

## Plans / Pricing Source Of Truth

Primary files:
- `src/modules/planCatalog.js`
- `src/modules/subscription/tiers.js`
- `src/modules/subscription.test.js`
- `site/index.html`
- `site/faq.html`
- `site/compare.html`
- `public/CatalystCash-Guide-Free.html`
- `public/CatalystCash-Guide-Pro.html`
- `src/modules/guides/guideData.js`

Current source values:
- Free: `2` audits/week, `5` Ask AI/day, `1` Plaid institution, last `12` audits, model `gpt-5-nano`.
- Pro: `20` audits/month, `30` Ask AI/day, up to `8` Plaid institutions, full history/export/rewards/deeper models.
- Pro models/caps: `gpt-5-mini: 15`, `gpt-5-nano: 15`, `gpt-5.1: 5`, still bounded by the 30/day global cap.
- IAP products: `com.catalystcash.pro.monthly.v2`, `com.catalystcash.pro.yearly.v2`, `com.catalystcash.pro.lifetime.v2`.
- Prices: `$12.99/month`, `$119.99/year`, `$249.99 lifetime`.

Targeted search:

```bash
rg "12.99|119.99|249.99|109.99|199.99|2 audits|5 Ask|20 audits|30 Ask|8 Plaid|1 Plaid|gpt-5-mini|gpt-5.1|IAP_PRODUCTS|IAP_PRICING" src site public docs -n
```

Verify:

```bash
npm run test:unit -- src/modules/subscription.test.js
npm run sync:site
```

## Plaid / Portfolio / Manual Accounts

Primary files:
- `src/modules/plaid.js`
- `src/modules/plaid/connectionState.js`
- `src/modules/usePlaidSync.js`
- `src/modules/settings/PlaidSection.tsx`
- `src/modules/contexts/PortfolioContext.tsx`
- `src/modules/tabs/CardPortfolioTab.tsx`
- `src/modules/tabs/AddAccountSheet.tsx`
- `src/modules/portfolio/plaidStatus.ts`

Current principles:
- Manual entry must remain fully usable without Plaid.
- Slow Plaid initialization must not wipe existing portfolio data or make reconnect/delete races destructive.
- Deleted cards/accounts should stay excluded through repair flows, but explicit reconnect selection should allow the user to restore them and delete again if desired.
- Bank Connections should show actual linked accounts only; avoid stale empty/duplicate connection state.
- Plaid data requests should be minimized to required functionality only: balances, accounts, transactions/ledger, liabilities/APR/APY where used. Do not request identity/contact data unless a feature truly needs it.
- 429 and pending-sync copy should be customer-friendly and actionable.

Targeted search:

```bash
rg "pendingSync|_pendingSync|deletedPlaid|plaid-deleted|manualFallback|_plaidManualFallback|repair.*Plaid|saveConnectionLinks|applyBalanceSync|fetchBalancesAndLiabilities|fetchAllTransactions|linkToken|identity|contact|products|Link bank|Add to Portfolio|pull-to-refresh|pullDistance" src/modules -n
```

Verify:

```bash
npm run test:unit -- src/modules/plaid.test.js src/modules/usePlaidSync.test.js src/modules/plaid/connectionState.test.js
npm run typecheck
```

## Cash Flow / Renewals / Best Card

Primary files:
- `src/modules/tabs/RenewalsTab.tsx`
- `src/modules/tabs/renewals/model.ts`
- `src/modules/tabs/renewals/helpers.ts`
- `src/modules/tabs/renewals/editorSections.tsx`
- `src/modules/renewalSchedule.ts`
- `src/modules/useSubscriptions.js`
- `src/modules/rewardsBillsIntelligence.ts`
- `src/modules/rewardsCatalog.js`
- `src/modules/signupBonuses.ts`
- `src/modules/moveSemantics.js`

Current principles:
- Default expense display should be next-due order unless a stronger grouped context is explicitly desired.
- Payment-source changes must persist to the canonical renewal/expense data and be reflected by audits, Ask AI, move semantics, and best-card suggestions.
- Payment-source dropdown options must come only from existing portfolio accounts/cards plus generic manual buckets when appropriate; no hardcoded Ally/360-style accounts.
- Best-card suggestions must update in real time when selected card/source changes.
- Hide best-card suggestion when the current selected card is already optimal.
- If both subscription action and best-card action exist, use a clean stacked treatment; do not cram two mismatched pills inline.
- Full card names must remain distinguishable; avoid truncating critical suffixes like Freedom Unlimited vs Freedom Flex.
- Remove generic draft-support-message paths; use only known cancel/retention/manage flows with title-cased customer-friendly labels.

Targeted search:

```bash
rg "sourceAccount|paymentSource|selectedCard|Best Card|bestCard|billReward|rewardDecision|Review Plan Options|Manage Subscription|Draft support|open.*flow|renewalSchedule|sort|nextDue|due" src/modules -n
```

Verify:

```bash
npm run test:unit -- src/modules/rewardsBillsIntelligence.test.ts src/modules/tabs/renewals/model.test.ts src/modules/tabs/renewals/helpers.test.ts src/modules/renewalSchedule.test.ts src/modules/useSubscriptions.test.js
npm run typecheck
```

## Rewards Catalog / OTA / Best-Card Engine

Primary files:
- `src/modules/rewardsCatalog.js`
- `src/modules/rewardsBillsIntelligence.ts`
- `src/modules/rewardsBillsIntelligence.test.ts`
- `src/modules/ota.js`
- `src/modules/ota.test.js`
- `public/data/catalog.json`
- `public/data/merchants.json`

Current principles:
- Built-in catalog metadata currently appears newer than public live catalog; OTA must not downgrade local intelligence.
- Best-card math should consider base rewards, category rules, caps, issuer offers, custom valuations, and active welcome-bonus marginal value.
- If using live web data or current card reward facts, verify from primary sources before changing catalog facts.

Targeted search:

```bash
rg "catalogVersion|metadata|freshness|OTA|older|downgrade|welcome bonus|signup|offer|valuation|rewardDecision|bestCard|Freedom|Savor" src/modules public/data -n
```

Verify:

```bash
npm run test:unit -- src/modules/rewardsBillsIntelligence.test.ts src/modules/ota.test.js
npm run typecheck
```

## Lock Screen / Boot / iOS UX

Primary files:
- `src/modules/LockScreen.tsx`
- `src/modules/biometricSession.ts`
- `src/modules/appShell/useAppShellRuntime.ts`
- `src/modules/ui.tsx`
- `src/modules/tabs/setupWizard/PagePass3.tsx`
- `src/modules/settings/SecuritySection.tsx`

Current principles:
- Use the compact passcode keypad lock screen universally, with Face ID retry inside it.
- Remove/avoid the giant biometric-only authentication screen.
- Initial boot should show only the branded/logo loading state, not a second logo-less loading screen.
- Foreground refresh should skip during biometric or quick bank-app handoffs.

Targeted search:

```bash
rg "LockScreen|Face ID|Touch ID|authenticating|Retry Face ID|Private workspace|splash|loading|logo|biometric|foreground refresh|bank-app handoff" src/modules -n
```

Verify:

```bash
npm run test:unit -- src/modules/biometricSession.test.ts src/modules/appShell/useAppShellRuntime.test.ts
npm run typecheck
```

## Website / Routing / App Links

Primary files:
- `site/index.html`
- `site/faq.html`
- `site/compare.html`
- `site/privacy.html`
- `site/security.html`
- `site/terms.html`
- `site/ref.html`
- `site/_redirects`
- `site/_headers`
- `site/apple-app-site-association`
- `site/.well-known/apple-app-site-association`
- `ios/App/App/App.entitlements`
- `ios/App/App/App.release.entitlements`
- `capacitor.config.json`

Current principles:
- `https://catalystcash.app` should open the website.
- AASA should stay scoped to `/plaid-oauth` only.
- Referral routes should remain website-first unless the user taps an explicit app-open flow.
- Homepage must not mention Copilot directly; compare/FAQ can mention competitors only where useful.
- Site and public guide generated files may be staged; do not overwrite blindly.

Targeted search:

```bash
rg "apple-app-site-association|aasa|applinks:catalystcash.app|allowNavigation|appUrlOpen|referral|catalystcash.app/ref|apple-itunes-app|Copilot|Private money clarity|sync-site" site src ios capacitor.config.json scripts -n
```

Verify:

```bash
npm run sync:site
npm run visual:site
```

Production route check if deploying:

```bash
for route in / /faq /privacy /terms /guide /compare /security /ref/CC-ABC123 /.well-known/apple-app-site-association; do
  printf '%s ' "$route"
  /usr/bin/curl -L -sS -o /tmp/catalyst-route -w '%{http_code} %{content_type} %{url_effective}\n' "https://catalystcash.app$route"
done
```

## Dashboard / Ask AI / Audits

Primary files:
- `src/modules/tabs/DashboardTab.tsx`
- `src/modules/dashboard/*`
- `src/modules/tabs/AIChatTab.tsx`
- `src/modules/tabs/aiChat/*`
- `src/modules/tabs/InputForm.tsx`
- `src/modules/tabs/inputForm/*`
- `src/modules/api.js`
- `src/modules/chatSafety.js`
- `src/modules/decisionRules.js`
- `src/modules/moveSemantics.js`

Current principles:
- Spend Check and daily brief must remain conservative.
- Ask AI/audit context must respect current expense payment-source assignments.
- Pro testing override may make premium models/features appear available; do not confuse this with paid entitlement state.
- Backend calls should remain scrubbed and privacy-first.

Targeted search:

```bash
rg "DailyBrief|Spend Check|safeToSpend|AIChat|checkChatQuota|recordChatUsage|InputForm|audit|moveAssignments|sourceAccountId|paymentSource|scrub|privacy|backend headers" src/modules -n
```

Verify:

```bash
npm run test:unit -- src/modules/dashboard/dailyBrief.test.js src/modules/dashboard/safetyModel.test.js src/modules/tabs/aiChat/transport.test.ts src/modules/chatSafety.test.js src/modules/decisionRules.test.js
npm run typecheck
```

## Backup / Restore / Privacy

Primary files:
- `src/modules/backup.js`
- `src/modules/cloudSync.js`
- `src/modules/firstRunRestore.test.js`
- `src/modules/settings/BackupSection.tsx`
- `src/modules/identitySession.js`
- `src/modules/secureStore.js`

Current principles:
- iCloud is convenience; encrypted export, Recovery Vault, durable identity, and RevenueCat entitlement checks are the portability path.
- Manual backups must exclude secrets.
- Keep app privacy-first and local-first in product copy and behavior.

Targeted search:

```bash
rg "backup|restore|iCloud|Recovery Vault|auto-backup|passcode|secure|secret|identitySession|durable|encrypted export|delete data" src/modules docs site -n
```

Verify:

```bash
npm run test:unit -- src/modules/backup.test.js src/modules/firstRunRestore.test.js src/modules/identitySession.test.js
npm run typecheck
```

## General Verification

Focused change:

```bash
npm run typecheck
git diff --check
```

Broader app logic:

```bash
npm run lint
npm run typecheck
npm run test:unit
npm run build
```

Native/iOS relevant:

```bash
npm run sync:native
```

Website relevant:

```bash
npm run sync:site
npm run visual:site
```

Known non-blocking warning:
- Vite may warn that `src/modules/cloudSync.js` and `src/modules/backup.js` are both statically and dynamically imported.

## Handoff Discipline

1. Read this file.
2. Run `git status --short`.
3. Identify one scope.
4. Run only that scope’s targeted `rg`.
5. Follow imports/usages before editing.
6. Preserve unrelated staged/unstaged changes.
7. Use minimal edits and verify narrowly.
8. Do not commit/deploy/submit App Store changes unless explicitly asked.
