# Catalyst Cash Codex Handoff TOC

Last updated: 2026-04-29
Repo root: `/Users/michaeljacobsen/Desktop/CatalystCash`

Use this file as a compact starting map. Do not rely on it as the only source of truth. Before editing, run `git status --short`, then use the smallest targeted `rg` command for the area you are changing.

## Copy/Paste Prompt For A New AI Session

```text
You are working in `/Users/michaeljacobsen/Desktop/CatalystCash` on Catalyst Cash, an iPhone-first local-first finance app plus static marketing site.

Read `docs/CODEX_HANDOFF_TOC.md` first and use it as the starting map to save tokens. Do not bulk-search the repo. Before edits, run `git status --short`, then only run the targeted `rg` command listed for the relevant area. Follow imports/usages before changing logic.

Important constraints:
- Do not revert unrelated dirty worktree changes.
- Do not commit unless explicitly asked.
- Keep app privacy-first and website-first: `https://catalystcash.app` should open the website unless the user taps the Smart App Banner / explicit app open flow.
- Homepage must not mention Copilot directly. Competitor mentions are allowed only on compare/FAQ pages where contextually useful.
- If changing dashboard, Ask AI, renewals, pricing, screenshots, share card, app entitlements, or website hero assets, update related site/App Store assets and rerun the relevant verification commands.

Current deployment state:
- Latest website deploy verified on Cloudflare Pages.
- Production clean URLs verified: `/`, `/faq`, `/privacy`, `/terms`, `/guide`, `/compare`, `/security`, `/ref/CC-ABC123` all return 200.
- AASA is path-scoped to `/plaid-oauth` only; the website remains website-first for normal and referral routes.
- App Store Connect build 2.0.0 (55) was rejected on April 28, 2026.
- Current App Store submission is 2.0.0 (56), waiting for review.
- If another binary is needed after build 56, the next build number should be 2.0.0 (57).

Latest completed Codex work:
- Commit `79ca37e` (`Fix Plaid relink dedupe and rewards tracking`) fixed Plaid account dedupe, manual-fallback relink merging, signup bonus progress, the rewards tracker UI, and keyboard viewport sizing.
- Backup bundle: `/Users/michaeljacobsen/Library/CloudStorage/GoogleDrive-michaeljacobsenn@gmail.com/My Drive/CatalystCash Backups/CatalystCash_20260429_225559_79ca37e.bundle`.
- Verification completed: focused Plaid/signup bonus tests, full `npm test`, `npm run typecheck`, `npm run build`, `npm run sync`, and iOS simulator build for scheme `App`.
- Discover connection errors were confirmed Plaid-side: Plaid Dashboard showed `INSTITUTION_NOT_RESPONDING` for Discover (`ins_33`) and known issue `KI756737: Elevated errors for Discover`.

When done, summarize changed files, commands run, deploy status, and any App Store/manual blockers.
```

## Current Dirty Worktree Warning

The repo has a large dirty worktree with mixed app, site, generated asset, and launch-document changes. Treat existing modifications as intentional unless proven otherwise.

As of the 2026-04-29 handoff, `git status --porcelain` showed staged changes not made by the Plaid/rewards commit:
- `site/compare.html`
- `site/compare/index.html`
- `site/faq.html`
- `site/faq/index.html`
- `site/index.html`
- `site/privacy.html`
- `site/privacy/index.html`
- `site/security.html`
- `site/security/index.html`
- `src/App.tsx`
- `src/modules/utils.test.js`
- `src/modules/utils/auditModel.js`

Do not unstage, revert, or commit these unless the user explicitly asks and the scope is confirmed.

High-level dirty areas currently include:
- Launch/App Store documentation: `docs/APP_STORE_CONNECT_RUNBOOK.md`.
- Website copy/static pages: `site/guide.html`, `site/privacy.html`, `site/security.html`, `site/terms.html`.
- App shell, budget, Ask AI, renewals, rewards, cards, portfolio, transaction feed, and secure-store modules under `src/modules`.
- New public data catalogs: `public/data/catalog.json`, `public/data/merchants.json`.
- Worker telemetry route/test changes.

Run:

```bash
git status --short
```

## Latest Website / Routing State

Primary files:
- `site/index.html`
- `site/faq.html`
- `site/compare.html`
- `site/guide.html`
- `site/privacy.html`
- `site/security.html`
- `site/terms.html`
- `site/ref.html`
- `site/style.css`
- `site/_redirects`
- `site/_headers`
- `scripts/sync-site.cjs`

Generated clean URL directories:
- `site/faq/index.html`
- `site/privacy/index.html`
- `site/terms/index.html`
- `site/guide/index.html`
- `site/security/index.html`
- `site/compare/index.html`
- `site/ref/index.html`

Current website behavior:
- Homepage headline: `Private money clarity before you spend.`
- Homepage leans privacy-first, local-first, serious free tier, Today Brief, Spend Check, weekly audit.
- Direct Copilot mentions are intentionally absent from homepage.
- Direct Copilot mentions remain only on FAQ/Compare where comparison context is useful.
- Supporting pages use a smaller homepage-style iPhone model with `hero-phone page-mini-phone`.
- Clean URLs are generated by `npm run sync:site` and deployed with `npm run deploy:site`.
- Referral links like `/ref/CC-ABC123` route to the web referral page, not the app.

Targeted search before website edits:

```bash
rg "home-hero|Private money clarity|page-mini-phone|page-phone-showcase|app-dashboard-raw|share-card|canonical|og:title|og:description|apple-itunes-app|Copilot|copilot" site scripts -n
```

Website verification:

```bash
npm run visual:site
npm run deploy:site
for route in / /faq /privacy /terms /guide /compare /security /ref/CC-ABC123 /.well-known/apple-app-site-association; do
  printf '%s ' "$route"
  /usr/bin/curl -L -sS -o /tmp/catalyst-route -w '%{http_code} %{content_type} %{url_effective}\n' "https://catalystcash.app$route"
done
```

## Website-First App Link / Universal Link State

Primary files:
- `site/aasa.json`
- `site/apple-app-site-association`
- `site/.well-known/apple-app-site-association`
- `site/_redirects`
- `ios/App/App/App.entitlements`
- `ios/App/App/App.release.entitlements`
- `capacitor.config.json`
- `ios/App/App/capacitor.config.json`
- `src/modules/appShell/useAppShellRuntime.ts`
- `src/modules/referral.js`

Current intent:
- `https://catalystcash.app` should stay in browser and show the website.
- Smart App Banner can suggest opening the app.
- Custom scheme/deep-link/referral handling should still work for explicit app flows.
- AASA should claim only `/plaid-oauth` for Plaid's production OAuth return path.
- `applinks:catalystcash.app` should stay path-scoped through AASA; do not broaden it to normal website or referral routes.

Targeted search:

```bash
rg "apple-app-site-association|aasa|applinks:catalystcash.app|allowNavigation|appUrlOpen|referral|catalystcash.app/ref|apple-itunes-app" site src ios capacitor.config.json -n
```

## Dashboard / Today Brief / Spend Check

Primary files:
- `src/modules/tabs/DashboardTab.tsx`
- `src/modules/dashboard/DailyBriefCard.tsx`
- `src/modules/dashboard/dailyBrief.js`
- `src/modules/dashboard/useDashboardData.js`
- `src/modules/dashboard/safetyModel.js`
- `src/modules/dashboard/dailyBrief.test.js`
- `src/modules/dashboard/safetyModel.test.js`

Linked files:
- `src/modules/dashboard/model.js`
- `src/modules/dashboard/DashboardOverview.js`
- `src/modules/dashboard/SafetySnapshotCard.js`
- `src/modules/dashboard/AlertStrip.js`
- `src/modules/buildSnapshotMessage.js`
- `src/modules/contexts/AuditContext.js`
- `src/modules/contexts/PortfolioContext.tsx`
- `src/modules/contexts/SettingsContext.js`
- `src/modules/contexts/SecurityContext.js`
- `src/modules/contexts/NavigationContext.js`
- `src/modules/utils.js`
- `src/modules/fire.js`
- `src/modules/auditMovePlan.js`
- `src/modules/investmentHoldings.js`
- `src/modules/usePlaidSync.js`

Current behavior goals:
- Dashboard is ordered around top-tier daily customer experience: Today Brief, Spend Check, context, AI guardrails, then deeper areas.
- Spend Check must stay conservative.
- Payday, bill-paid, and no-change signals must not inflate safety.
- Spend Check should account for safe-to-spend, protected need, upcoming bills, pending charges, weekly allowance/spend pace, runway, and daily signal.

Targeted search:

```bash
rg "DailyBriefCard|buildDailyBriefModel|evaluateBeforeSpend|DAILY_CHECK_IN|normalizeDailySignal|todayRoom|dailySignal|safeToSpend|Spend Check|Today Brief|today's context|today's move" src/modules -n
```

Verification:

```bash
npm run test:unit -- src/modules/dashboard/dailyBrief.test.js src/modules/dashboard/safetyModel.test.js
npm run typecheck
npm run build
```

## Renewals / Upcoming Expenses / Subscription Detection

Primary files:
- `src/modules/renewalSchedule.ts`
- `src/modules/renewalSchedule.test.ts`
- `src/modules/useSubscriptions.js`
- `src/modules/useSubscriptions.test.js`
- `src/modules/tabs/RenewalsTab.tsx`
- `src/modules/tabs/CashFlowCalendar.tsx`
- `src/modules/tabs/renewals/model.ts`
- `src/modules/tabs/renewals/model.test.ts`
- `src/modules/tabs/renewals/helpers.ts`
- `src/modules/engine.js`
- `src/modules/engine.test.js`
- `src/modules/utils.js`

Current behavior goals:
- One-time expenses should expire after their date passes.
- Recurring renewals should roll forward after date passes.
- Example: weekly renewal due `04/24` should become `05/01` on `04/25`.
- Duplicate subscriptions must be handled carefully:
  - Same vendor/name and same card/date can indicate duplicate active subs.
  - Same vendor/name but different historical card months can be a card change, not a duplicate subscription.
  - Multiple active subscriptions to the same vendor can exist and must remain representable when dates/amounts overlap or differ.
- Detector must avoid suggesting obvious one-off expenses as subscriptions.

Targeted search:

```bash
rg "renewalSchedule|advance|nextRenewal|upcoming|subscription|recurring|duplicate|candidate|one-time|one time|last seen|Last seen|due" src/modules -n
```

Verification:

```bash
npm run test:unit -- src/modules/renewalSchedule.test.ts src/modules/useSubscriptions.test.js src/modules/tabs/renewals/model.test.ts src/modules/engine.test.js
npm run typecheck
```

## Ask AI / Models / Quotas / Fallbacks

Primary files:
- `src/modules/tabs/AIChatTab.tsx`
- `src/modules/tabs/aiChat/model.ts`
- `src/modules/tabs/aiChat/transport.ts`
- `src/modules/tabs/aiChat/transport.test.ts`
- `src/modules/tabs/aiChat/helpers.tsx`
- `src/modules/tabs/aiChat/useAIChatPersistence.ts`
- `src/modules/tabs/aiChat/model.test.ts`
- `src/modules/subscription.js`
- `src/modules/subscription.test.js`
- `src/modules/planCatalog.js`
- `src/modules/providers.js`
- `src/modules/providers.test.js`
- `src/modules/api.js`
- `src/modules/chatSafety.js`
- `src/modules/chatSafety.test.js`
- `src/modules/decisionRules.js`
- `src/modules/decisionRules.test.js`
- `src/modules/scrubber.js`
- `src/modules/networkErrors.js`
- `src/modules/memory.js`

Current limits:
- Free: `5` Ask AI/day using `gpt-5-nano`.
- Pro global: `30` Ask AI/day.
- Pro model caps: `gpt-5-mini: 15`, `gpt-5-nano: 15`, `gpt-5.1: 5`.
- If one Pro model is exhausted and another has quota, UI should offer model switching.

Targeted search:

```bash
rg "FREE_CHAT_LIMIT|PRO_DAILY_CHAT_CAP|PRO_MODEL_CAPS|gpt-5|checkChatQuota|recordChatUsage|getChatFallbackModel|alternateModel|Ask AI capacity|modelCap|model cap|fallback" src/modules -n
```

Verification:

```bash
npm run test:unit -- src/modules/tabs/aiChat/transport.test.ts src/modules/subscription.test.js src/modules/providers.test.js src/modules/chatSafety.test.js src/modules/decisionRules.test.js
npm run typecheck
```

## Subscription / RevenueCat / Identity / Pro Access

Primary files:
- `src/modules/planCatalog.js`
- `src/modules/subscription.js`
- `src/modules/subscription.test.js`
- `src/modules/revenuecat.js`
- `src/modules/revenuecat.test.js`
- `src/modules/identitySession.js`
- `src/modules/identitySession.test.js`
- `src/modules/appShell/useAppShellRuntime.ts`

Linked files:
- `src/modules/tabs/ProPaywall.tsx`
- `src/modules/tabs/ProBanner.tsx`
- `src/modules/tabs/SetupWizard.tsx`
- `src/modules/tabs/setupWizard/PageImport.tsx`
- `src/modules/settings/BackupSection.tsx`

Current intent:
- RevenueCat should bind Pro access to a durable Catalyst actor ID where possible.
- Portability should be durable beyond anonymous device identity.
- iCloud is convenience, not the only portability path.

Targeted search:

```bash
rg "RevenueCat|Purchases|actorId|identitySession|entitlement|proEnabled|hasPaidProAccess|IAP_PRODUCTS|restorePurchases|syncRevenueCatIdentityWithActor|durable" src/modules -n
```

Verification:

```bash
npm run test:unit -- src/modules/subscription.test.js src/modules/revenuecat.test.js src/modules/identitySession.test.js
npm run typecheck
```

## Backup / Restore / iCloud / Recovery

Primary files:
- `src/modules/backup.js`
- `src/modules/backup.test.js`
- `src/modules/cloudSync.js`
- `src/modules/firstRunRestore.test.js`
- `src/modules/tabs/setupWizard/PageImport.tsx`
- `src/modules/settings/BackupSection.tsx`
- `src/modules/backupMetadata.js`
- `src/modules/spreadsheet.js`

Linked files:
- `src/modules/appShell/useAppShellRuntime.ts`
- `src/modules/appErrors.js`
- `src/modules/tabs/SetupWizard.tsx`
- `src/modules/tabs/setupWizard/PagePass3.tsx`
- `src/modules/tabs/setupWizard/PageWelcome.tsx`
- `src/modules/tabs/setupWizard/PageProfile.tsx`

Current intent:
- iCloud is iPhone-native convenience.
- Portable/future platform path is encrypted export, Recovery Vault, durable identity session, and RevenueCat entitlement verification.
- Manual backups must exclude secrets.

Targeted search:

```bash
rg "backup|restore|iCloud|Recovery Vault|auto-backup|passcode|restoreBackupPayload|inspectICloudBackup|performCloudBackup|uploadToICloud|export|secret|sensitive" src/modules -n
```

Verification:

```bash
npm run test:unit -- src/modules/backup.test.js src/modules/firstRunRestore.test.js
npm run typecheck
```

## Plaid Connections / Portfolio Sync / Rewards Tracking

Primary files:
- `src/modules/plaid.js`
- `src/modules/plaid/connectionState.js`
- `src/modules/plaid.test.js`
- `src/modules/signupBonuses.ts`
- `src/modules/signupBonuses.test.ts`
- `src/modules/tabs/SignupBonusPanel.tsx`
- `src/modules/ui.tsx`

Current behavior goals:
- Bank Connections should count unique linked accounts only; duplicate Plaid account arrays must be collapsed before display/storage.
- If an account unlinks or self-unlinks, keep the manual fallback record visible so the user does not lose the card/account.
- If the same card/account is relinked later, merge Plaid metadata into the existing manual fallback record and clear `_plaidManualFallback` instead of creating a duplicate.
- Signup bonus tracking should use the live Plaid-linked card when a stale manual fallback duplicate exists.
- Empty Plaid transaction refreshes must not overwrite a previous non-empty transaction cache while linked connections still exist.
- Discover failures are currently a Plaid-side institution outage (`INSTITUTION_NOT_RESPONDING`, known issue `KI756737`), so app behavior should explain/recover gracefully rather than treating it as local corruption.
- Keyboard opening should not shrink/compress app chrome; `src/modules/ui.tsx` keeps a stable app height and exposes `--cc-keyboard-overlap`.

Targeted search:

```bash
rg "dedupeConnectionAccounts|_plaidManualFallback|repairCardPlaidLink|repairBankPlaidLink|fetchAllTransactions|findSignupBonusCard|SignupBonusPanel|visualViewport|cc-keyboard-overlap" src/modules -n
```

Verification:

```bash
npm test -- src/modules/plaid.test.js src/modules/signupBonuses.test.ts
npm test
npm run typecheck
npm run build
npm run sync
```

## Pricing / Plans Consistency

Source of truth:
- `src/modules/planCatalog.js`

Also update/check:
- `site/index.html`
- `site/compare.html`
- `site/faq.html`
- `scripts/sync-site.cjs`
- `src/modules/tabs/ProPaywall.tsx`
- `src/modules/tabs/ProBanner.tsx`
- `src/modules/tabs/inputForm/FeedbackSections.tsx`

Current prices/limits:
- Monthly: `$12.99`
- Annual: `$109.99`
- Lifetime: `$199.99`
- Free: `2` audits/week, `5` Ask AI/day, `1` Plaid institution or manual.
- Pro: `20` audits/month, `30` Ask AI/day, up to `8` Plaid institutions.

Targeted search:

```bash
rg "12.99|109.99|199.99|30 Ask|5 Ask|20 audits|2 audits|8 Plaid|1 Plaid|Boardroom|Nano|CFO|lifetime|monthly|annual|yearly|Plaid institution" src site scripts -n
```

Verification:

```bash
npm run sync:site
npm run visual:site
npm run test:unit -- src/modules/subscription.test.js
```

## Demo Data / Screenshots / App Store Assets

Likely files:
- `src/modules/demo*`
- `src/modules/seed*`
- `src/modules/tabs/DashboardTab.tsx`
- `src/modules/dashboard/useDashboardData.js`
- `src/modules/tabs/CardPortfolioTab.tsx`
- `src/modules/tabs/Expenses*`
- `src/modules/tabs/Budget*`
- `site/img/app-dashboard-raw.png`
- `site/img/share-card-20260425-v4.png`
- `scripts/generate-share-card.py`
- `scripts/generate-app-store-assets.py`
- `output/app-store-connect/upload-ios-6.5/`
- `codex-artifacts/`

Current important assets:
- Website hero/dashboard raw screenshot: `site/img/app-dashboard-raw.png`
- Share card: `site/img/share-card-20260425-v4.png`
- App Store dashboard screenshot path used earlier: `output/app-store-connect/upload-ios-6.5/01-safe-to-spend.png`

Rule:
- Any UI/demo data change affecting visible App Store/site screenshots requires regenerating screenshots and replacing site/App Store assets.

Targeted search:

```bash
rg "demo|seed|Spotify|Netflix|active items|Load demo data|sample|QA seed|app-dashboard-raw|share-card|safe-to-spend|generate-app-store" src site scripts output -n
```

## App Store / Launch Docs / Build State

Primary docs:
- `docs/IOS_LAUNCH_CHECKLIST.md`
- `docs/LAUNCH_OPERATIONS_CHECKLIST.md`
- `docs/APP_STORE_CONNECT_RUNBOOK.md`

Current known state:
- Latest website deploy has been verified on Cloudflare Pages.
- Production clean URLs verified: `/`, `/faq`, `/privacy`, `/terms`, `/guide`, `/compare`, `/security`, `/ref/CC-ABC123` all return 200.
- AASA is path-scoped to `/plaid-oauth` only; the website remains website-first for normal and referral routes.
- App Store Connect build `2.0.0 (55)` was rejected on April 28, 2026.
- Current App Store submission: `2.0.0 (56)`, waiting for review.
- Next App Store upload build number, if another binary is needed: `2.0.0 (57)`.
- Build `57` archive exists locally at `/Users/michaeljacobsen/Library/Developer/Xcode/Archives/2026-04-30/App 4-30-26, 1.38 PM.xcarchive`, but export/upload is blocked while Apple processes the individual-to-organization Developer Program migration for Team ID `4ETPMUFF46`.
- Distribution CSR prepared for post-migration certificate creation: `/Users/michaeljacobsen/Desktop/CatalystCash Apple Signing/Michael_Jacobsen_Apple_Distribution_20260430.certSigningRequest`.
- Check App Store Connect for current processing, selected-build, TestFlight, and submission status before assuming release readiness.
- Older launch docs may still mention build `54`; build `56` is currently submitted, and build `57` is the next binary number only if another upload is needed.
- Do not click final App Store submission/add-for-review without explicit confirmation.

Manual App Store items that may remain:
- Confirm which build should be selected/submitted in App Store Connect.
- Confirm App Privacy answers.
- Confirm DSA declarations.
- Submit IAP products with app version `2.0.0` and confirm Apple approval.
- Confirm physical-device smoke test on a real iPhone.

Targeted search:

```bash
rg "App Store|App Privacy|Content Rights|DSA|IAP|TestFlight|build 52|build 54|build 55|build 56|build 57|2.0.0|latest processed|READY_TO_SUBMIT|RevenueCat" docs ios src site -n
```

## Full Verification Commands

Use after broad app logic changes:

```bash
npm run verify
```

Use after focused app logic changes:

```bash
npm run lint
npm run typecheck
npm run test:unit
npm run build
```

Use after native config or iOS-relevant web changes:

```bash
npm run sync:native
```

Use after website-only changes:

```bash
npm run sync:site
npm run visual:site
npm run deploy:site
```

Known non-blocking build warning:
- Vite may warn that `src/modules/cloudSync.js` and `src/modules/backup.js` are both statically and dynamically imported.

## Recommended Work Style For Future AI

1. Read this file.
2. Run `git status --short`.
3. Pick one area from the TOC.
4. Run only that area’s targeted `rg` command.
5. Follow imports/usages for files you touch.
6. Make minimal, intentional edits.
7. Run the smallest relevant verification command.
8. If website changes, run `npm run visual:site` and deploy only after it passes.
9. Summarize exact files changed and verification results.
