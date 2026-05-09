# App Store Connect Runbook

Use this after the repo gates are green and the backend/site changes are already live.

## Current state as of May 7, 2026

- Production config is live with `gatingMode: "live"` at `https://api.catalystcash.app/config`
- Production health must advertise OpenAI as the default provider at `https://api.catalystcash.app/health`
- Repo gates passed on this machine: launch config check, targeted subscription/RevenueCat/API unit tests, and production `build`
- Latest deployed Worker version from this machine: `6dcb6b98-a6ed-41b2-b3c8-3d3d718e562d`
- Latest deployed Pages preview from this machine: `https://b53d7ae7.catalystcash.pages.dev`
- Latest App Review rejection in `/Users/michaeljacobsen/Desktop/ASC Review.pdf` reviewed build `2.0.0 (55)` on April 28, 2026.
- App: `Catalyst Cash`
- Bundle ID: `com.jacobsen.portfoliopro`
- Version: `2.0.0`
- Current App Store upload: `2.0.0 (58)`, archived and uploaded in App Store Connect.
- Next App Store upload build number, if another binary is needed: `59`.
- Build `58` was archived before the production client gating override was removed. Use build `59` for review if live entitlement enforcement must be present in the reviewed binary.
- App Store Connect rejection on April 28, 2026:
  - `iOS App Version 2.0.0` build `55` is rejected.
  - Apple cited Guidelines `5.1.1(i)` / `5.1.2(i)` because AI data sharing needed clearer in-app disclosure, recipient identification, and permission before sending data.
  - Apple cited Guideline `3.1.2(c)` because auto-renewable subscription metadata needed a Terms of Use link and in-app subscription title, length, price, unit price, and legal links.
- Corrected iPhone 6.5-inch and 6.7-inch App Store screenshots are uploaded and complete.
- App Store metadata was re-audited and improved on May 7, 2026:
  - Subtitle: `Weekly cash flow clarity`
  - Promotional text: `Know what is safe to spend, which bills are coming, and what move to make next with a private weekly money audit and finance-focused Ask AI.`
  - Keywords: `budget,bills,cash flow,expense tracker,spending,debt,paycheck,savings,subscriptions,credit cards`
  - Review notes document the no-login review path, RevenueCat entitlement, referral offer-code setup, AI Data Consent posture, privacy posture, and subscription legal disclosure.
  - Monthly, annual, and lifetime product localizations and IAP review screenshots are complete.
- Privacy policy is live at `https://catalystcash.app/privacy` with May 7 App Store privacy-label alignment text.
- Support / beta feedback email: `support@catalystcash.app`

## Minimal manual actions left

### 1. Complete App Store Connect declarations and resubmit

1. Confirm App Privacy matches the live privacy policy and production telemetry behavior. Do not describe the app as data-not-collected because optional AI, Plaid, purchase, telemetry, restore, and support flows can send minimized data.
2. Confirm the Privacy Policy URL is `https://catalystcash.app/privacy`.
3. Confirm the App Description includes `https://catalystcash.app/terms` and `https://catalystcash.app/privacy`.
4. Confirm App Review Notes include the April 28 response text below.
5. Complete Digital Services Act setup if Apple requires trader/contact information for the account.
6. Confirm the selected build was archived after `BUILD_GATING_OVERRIDE` was set to `null`; use build `59` if build `58` was archived before that change.
7. In the Add for Review flow, include the annual subscription `com.catalystcash.pro.annual.v2`; Apple will not allow the first subscription in a group to be submitted standalone.
8. Click `Add for Review` only after the declarations are complete.

### 2. Monitor public TestFlight

1. Confirm the public link is still `https://testflight.apple.com/join/3rpWQq49`.
2. If Apple shows a tester notification action, use it.
3. Watch incoming public-test feedback for the current public build.

### 3. Confirm IAP state in App Store Connect

Current launch posture for v2.0.0 build 58 / 59:

- `com.catalystcash.pro.monthly.v2` is submitted and waiting for Apple review.
- `com.catalystcash.pro.annual.v2` exists in App Store Connect and is ready to submit.
- `com.catalystcash.pro.lifetime.v2` is submitted and waiting for Apple review.

Before review, confirm every product in the active RevenueCat offering maps to the exact App Store product ID below. Do not let the paywall advertise a product that App Store Connect cannot sell.

May 7 note: the app paywall shows only RevenueCat packages returned by the active offering and limited to monthly, annual, and lifetime review-enabled plan keys. Monthly remains the fallback if RevenueCat cannot return an offering.

May 6 App Store Connect prep note: monthly, annual, and lifetime review screenshots have been uploaded and processed. Monthly and lifetime were moved from `DEVELOPER_ACTION_NEEDED` to `WAITING_FOR_REVIEW` through App Store Connect API submissions after their localizations and review notes were tightened. Annual is configured with `com.catalystcash.pro.annual.v2`; do not use the burned `com.catalystcash.pro.yearly.v2` product ID.

### 4. Confirm RevenueCat production mapping

In RevenueCat, verify:

- entitlement ID is exactly `Catalyst Cash Pro`
- the active/default offering contains only products that are ready in App Store Connect
- monthly should resolve to `com.catalystcash.pro.monthly.v2`
- annual should resolve to `com.catalystcash.pro.annual.v2`
- lifetime should resolve to `com.catalystcash.pro.lifetime.v2`

### 4a. Referral free-month offer codes

Configured in App Store Connect on April 26, 2026:

- Offer name: `Referral Free Month`
- Offer ID: `7fb7d618-6cd5-4ee6-be96-622127bbb3ce`
- Subscription: `com.catalystcash.pro.monthly.v2`
- Duration: `ONE_MONTH`
- Offer mode: `FREE_TRIAL`
- Eligibility: `NEW`, `EXISTING`, `EXPIRED`
- Intro offer behavior: `STACK_WITH_INTRO_OFFERS`
- Auto-renew enabled: `true`

Sandbox test code batch:

- Batch ID: `497128`
- Count: `100`
- Expires: `2026-10-25`
- Local CSV: `/Users/michaeljacobsen/Desktop/Catalyst Appstoreconnect/referral-free-month-sandbox-codes-20260426.csv`

Production code generation is blocked until the app/subscription are live:

- Apple returned `OFFER_CODE_APP_STATE_INVALID` because the parent app is not active.
- Apple returned `OFFER_CODE_SALABLE_STATE_INVALID` because the parent subscription is not approved.
- Apple also requires one-time-use code expiration dates no more than six months in the future.

After App Review approval, generate production one-time-use codes for the offer above. Plan capacity as `2 * expected confirmed referrals` because each confirmed referral needs one code for the referrer and one code for the referred subscriber.

### 4b. Annual referral free-month offer code

Created via ASC API on May 8, 2026:

- Offer name: `Referral Free Month Annual`
- Offer ID: `3be1a2bc-4827-48e5-8c35-11921f4afc7d`
- Subscription: `com.catalystcash.pro.annual.v2`
- Duration: `ONE_MONTH`
- Offer mode: `FREE_TRIAL`
- Eligibility: `NEW`, `EXISTING`, `EXPIRED`
- Intro offer behavior: `STACK_WITH_INTRO_OFFERS`
- Auto-renew enabled: `true`

After App Review approval, generate production one-time-use codes for this offer. Same capacity planning as the monthly offer: `2 × expected confirmed referrals`.

Backend note: The worker `verifyPurchase()` in `referralRoutes.js` already accepts `annual` and `yearly` product identifiers. The confirmation response now returns a `plan` field (`monthly`, `annual`, or `lifetime`) and a dynamic message reflecting which plan was activated. Both referrer and referee always receive 1 free month regardless of plan type.

### 5. Confirm AI vendor billing

In OpenAI / the production AI vendor account, verify:

- billing is active for the production OpenAI project
- monthly budget alerts and hard-spend alerts are enabled
- usage limits are sufficient for public TestFlight traffic
- worker secrets point to the active production OpenAI key

### 6. Run physical-device smoke

Run the checks in [IOS_LAUNCH_CHECKLIST.md](/Users/michaeljacobsen/Desktop/CatalystCash/docs/IOS_LAUNCH_CHECKLIST.md) before final App Review, including a same-iCloud-account encrypted backup restore on a real iPhone.

### 7. Confirm website-first domain behavior

1. Open `https://catalystcash.app/` on an iPhone with Catalyst Cash installed.
2. Confirm Safari stays on the marketing website unless the user explicitly taps Apple's top Open/View app banner.
3. Confirm referral links like `https://catalystcash.app/ref/CC-ABC123` show the referral landing page and TestFlight CTA instead of a 404.
4. Confirm `https://catalystcash.app/.well-known/apple-app-site-association` stays path-scoped to `/plaid-oauth` only; normal website and referral routes must remain website-first.

### 8. If another binary is needed

1. Keep the product IDs unchanged unless App Store Connect and RevenueCat are updated together.
2. Archive and upload the next build number after `57`.
3. Do not change `DEVELOPMENT_TEAM`; App Store Connect and Developer membership both confirm Team ID `4ETPMUFF46`.
4. Re-run the compact review gate: launch config check, targeted subscription/RevenueCat/API tests, production build, and `npm run sync`.

## Paste-ready TestFlight copy

### Beta App Description

Catalyst Cash helps you run a faster weekly money check-in. In this public TestFlight build, test onboarding, the first audit, cash-flow and bills, Pro purchase or restore, offline launch, and backup or restore.

### Feedback Email

`support@catalystcash.app`

### What To Test

Focus on the first weekly audit, subscribe or restore, relaunch, and day-two reliability. Please test Pro unlock, offline launch, backup or export, restore, and manual or Plaid account paths. Include device model, iOS version, screenshots, and exact repro steps in feedback.

## Paste-ready review notes

### TestFlight Review Notes

No account signup or login is required. Reviewers can complete onboarding with manual entry or Load Demo Data and do not need to link a bank account. Plaid linking is optional. Primary flows are onboarding, first audit, dashboard/results, weekly briefing, offline handling, encrypted backup/export, restore, and subscription purchase or restore. User data is stored locally on device. Network calls are limited to optional AI and provider features.

### App Review Notes

No account signup or login is required. Reviewers can complete onboarding with manual entry or Load Demo Data; bank linking via Plaid is optional and not required for review. Primary flows are onboarding, first audit, dashboard/results, weekly briefing, offline handling, encrypted backup/export, restore, and subscription purchase or restore. Core records remain stored locally on device. Network calls are limited to optional AI, Plaid, and provider features.

April 28 App Review response: the resubmission requires in-app AI Data Consent before audits or Ask AI send any request to a third-party AI service. The consent sheet explains the categories of data sent, identifies OpenAI as the current production AI provider, states that requests go through Catalyst Cash's backend proxy, and confirms private account identifiers/access details are excluded or redacted. AI merchant lookup and batch transaction categorization are also blocked until this consent exists. The Privacy Policy discloses AI data collection, use, recipient, consent, and retention. The Pro paywall displays the auto-renewable subscription title, duration, price, price per unit where applicable, and functional Privacy Policy and Terms links. The App Store description includes Terms of Use and Privacy Policy links.

## Recommended App Privacy disclosure posture

- Data collected: yes
- Tracking: no
- Likely data types: financial info, location, identifiers, purchase history, usage data, diagnostics, and user content entered into AI or audit flows
- Likely purposes: app functionality, analytics, and product personalization
- Linked to user: yes where tied to device, actor, Plaid, RevenueCat, or backend identifiers
- Third-party advertising: no
- Customer-facing privacy posture: core records are local-first; AI requests use the card, merchant, and money context needed for specific guidance; private account identifiers and access details are excluded or redacted; raw financial payloads are not retained on Catalyst servers.
- AI disclosure posture: audits and Ask AI require explicit in-app AI Data Consent before sending data to OpenAI through Catalyst Cash's backend proxy. The app discloses that requests can include user questions, minimized financial context, preferences, recent audit context, and chat context needed for useful answers.
- App Review note to preserve: no login is required, Plaid is optional, and reviewers can complete the core flow with manual data or demo data.

## Recommended App Store copy

### Subtitle

Weekly cash flow clarity

### Promotional Text

Know what is safe to spend, which bills are coming, and what move to make next with a private weekly money audit and finance-focused Ask AI.

### Keywords

budget,bills,cash flow,expense tracker,spending,debt,paycheck,savings,subscriptions,credit cards

### Description

Catalyst Cash is a weekly command center for personal cash flow, bills, subscriptions, credit cards, and money decisions.

Instead of staring at a generic budget dashboard, run a fast money audit and leave with a clear answer: what is safe to spend, what bills are coming, which card makes sense, and what move matters most this week.

Use Catalyst Cash to:

- See your safe-to-spend number before bills and renewals hit
- Catch upcoming subscriptions, annual fees, and timing gaps early
- Review checking, savings, debt, cards, rewards, and cash flow in one place
- Choose the right card before you pay
- Build a weekly action plan for debt payoff, savings, and spending control
- Ask finance-focused AI follow-up questions grounded in your current snapshot
- Track manually or connect accounts when you want more automation
- Keep a local-first financial record on your device
- Back up, export, and restore your data with confidence

Catalyst Cash is built for people who want an active money system, not passive charts. Open the app, run the audit, understand the week, and move forward with a sharper plan.

Privacy-first by design: your core records stay local on your device. AI audits and Ask AI require in-app AI Data Consent before a request is sent. AI requests use minimized financial context and are routed through Catalyst Cash's backend proxy to OpenAI, our current production AI provider. Optional online features are used only when you choose them, such as AI, account linking, backup, restore, or export workflows.

Catalyst Cash Pro Monthly: $12.99 for 1 month.
Catalyst Cash Pro Annual: $119.99 for 1 year.
Catalyst Cash Pro Lifetime: one-time purchase of $249.99.
Subscriptions auto-renew unless cancelled at least 24 hours before the end of the current period. Lifetime does not auto-renew.

Terms of Use: https://catalystcash.app/terms
Privacy Policy: https://catalystcash.app/privacy
