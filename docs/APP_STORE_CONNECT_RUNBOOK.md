# App Store Connect Runbook

Use this after the repo gates are green and the backend/site changes are already live.

## Current state as of April 30, 2026

- Production config is live with `gatingMode: "live"` at `https://api.catalystcash.app/config`
- Production health must advertise OpenAI as the default provider at `https://api.catalystcash.app/health`
- Repo gates passed on this machine: `lint`, `typecheck`, `prompts:check`, targeted unit tests, production `build`, and `test:e2e:critical`
- Latest deployed Worker version from this machine: `6dcb6b98-a6ed-41b2-b3c8-3d3d718e562d`
- Latest deployed Pages preview from this machine: `https://a758ab9d.catalystcash.pages.dev`
- Latest App Review rejection in `/Users/michaeljacobsen/Downloads/IMG_8787.pdf` reviewed build `2.0.0 (55)` on April 28, 2026.
- App: `Catalyst Cash`
- Bundle ID: `com.jacobsen.portfoliopro`
- Version: `2.0.0`
- Current App Store resubmission build: `2.0.0 (56)`, waiting for review.
- Next App Store upload build number, if another binary is needed: `57`.
- Build `2.0.0 (57)` has been archived locally at `/Users/michaeljacobsen/Library/Developer/Xcode/Archives/2026-04-30/App 4-30-26, 1.38 PM.xcarchive`, but it cannot be exported/uploaded until Apple restores distribution signing access for Team ID `4ETPMUFF46`.
- Apple Developer membership is currently migrating from individual to organization. Apple reports membership benefits are temporarily disabled; Certificates, Identifiers & Profiles and Xcode Organizer export both fail with `No Account for Team "4ETPMUFF46"` / missing `iOS Distribution` certificate.
- Distribution CSR prepared for the post-migration certificate path: `/Users/michaeljacobsen/Desktop/CatalystCash Apple Signing/Michael_Jacobsen_Apple_Distribution_20260430.certSigningRequest`.
- App Store Connect rejection on April 28, 2026:
  - `iOS App Version 2.0.0` build `55` is rejected.
  - Apple cited Guidelines `5.1.1(i)` / `5.1.2(i)` because AI data sharing needed clearer in-app disclosure, recipient identification, and permission before sending data.
  - Apple cited Guideline `3.1.2(c)` because auto-renewable subscription metadata needed a Terms of Use link and in-app subscription title, length, price, unit price, and legal links.
- Corrected iPhone 6.5-inch App Store screenshots are uploaded with the current app icon
- App Store promotional text, description, and keywords were saved on April 24, 2026
- App Store metadata was re-audited and improved on April 26, 2026:
  - Subtitle: `Know What's Safe to Spend`
  - Promotional text: `Private weekly money audits for safe-to-spend, bills, subscriptions, cards, and Ask AI. Start free; upgrade when you need more depth.`
  - Keywords: `budget,bills,cash flow,spending,debt,paycheck,savings,subscriptions,credit cards,money,finance`
  - Review notes now document the no-login review path, RevenueCat entitlement, referral offer-code setup, and privacy posture.
  - Monthly/yearly subscription and lifetime IAP localization descriptions were tightened.
- Privacy policy is live at `https://catalystcash.app/privacy`
- Support / beta feedback email: `support@catalystcash.app`

## Minimal manual actions left

### 1. Complete App Store Connect declarations and resubmit

1. Update App Privacy from `Data Not Collected` to match the live privacy policy and production telemetry behavior. Use the disclosure posture below; do not describe the app as data-not-collected because optional AI, Plaid, purchase, telemetry, restore, and support flows can send minimized data.
2. Confirm the Privacy Policy URL is `https://catalystcash.app/privacy`.
3. Add `https://catalystcash.app/terms` to the App Description as the Terms of Use link, or add the custom EULA in App Store Connect if using Apple's EULA field.
4. Update App Review Notes with the April 28 response text below.
5. Complete Digital Services Act setup if Apple requires trader/contact information for the account.
6. Confirm build `56` is selected for the current review. If another binary is needed, upload build `57` only after Apple Developer migration restores certificate/signing access.
7. Click `Add for Review` only after the declarations are complete.

### 2. Monitor public TestFlight

1. Confirm the public link is still `https://testflight.apple.com/join/3rpWQq49`.
2. If Apple shows a tester notification action, use it.
3. Watch incoming public-test feedback for build `54`.

### 3. Confirm IAP state in App Store Connect

Current launch posture for v2.0.0 build 57:

- `com.catalystcash.pro.monthly.v2` is the only launch subscription that should be shown in the app and public review-facing copy.
- `com.catalystcash.pro.yearly.v2` is not currently available in App Store Connect.
- `com.catalystcash.pro.lifetime.v2` exists as a non-consumable IAP but is still `DEVELOPER_ACTION_NEEDED`.

Before review, either keep the app/RevenueCat offering monthly-only, or finish yearly and lifetime so every product shown in the app is available and ready to submit. Do not let the paywall advertise a product that App Store Connect cannot sell.

May 6 note: the app paywall was narrowed to show only RevenueCat packages that are returned by the active offering, with monthly as the fallback launch plan. This preserves future annual/lifetime support without exposing missing products during review.

May 6 App Store Connect prep note: the monthly subscription review screenshot has been uploaded and processed in App Store Connect. The monthly subscription and the en-US subscription/group localizations can still display `DEVELOPER_ACTION_NEEDED` / `REJECTED` until they are resolved in the App Store Connect UI and submitted with the app version. The API saved the group display name as `Pro`, saved a clearer monthly review note, and added clean en-GB replacement localizations, but Apple rejected API deletion or editing of the rejected en-US localizations. Before clicking Add for Review, confirm that only `com.catalystcash.pro.monthly.v2` is selected for review and leave `com.catalystcash.pro.lifetime.v2` out unless its metadata and review screenshot are finished.

### 4. Confirm RevenueCat production mapping

In RevenueCat, verify:

- entitlement ID is exactly `Catalyst Cash Pro`
- the active/default offering contains only products that are ready in App Store Connect
- for the launch submission, monthly should resolve to `com.catalystcash.pro.monthly.v2`
- if yearly/lifetime are reintroduced later, each RevenueCat product must map to the exact App Store product ID and be ready for sale/review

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

### 8. Complete build 57 upload after Apple migration

1. Wait for Apple Developer Program migration to finish or ask Apple Developer Support to restore Team ID `4ETPMUFF46` certificate/signing access.
2. Create an Apple Distribution certificate using `/Users/michaeljacobsen/Desktop/CatalystCash Apple Signing/Michael_Jacobsen_Apple_Distribution_20260430.certSigningRequest`.
3. Install the downloaded `.cer`, then confirm `security find-identity -v -p codesigning` shows `Apple Distribution: Michael Jacobsen (4ETPMUFF46)`.
4. Re-export or re-archive build `57`, then upload with Xcode Organizer or `xcodebuild -exportArchive`.
5. Do not change `DEVELOPMENT_TEAM`; App Store Connect and Developer membership both confirm Team ID `4ETPMUFF46`.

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
Subscriptions auto-renew unless cancelled at least 24 hours before the end of the current period.

Terms of Use: https://catalystcash.app/terms
Privacy Policy: https://catalystcash.app/privacy
