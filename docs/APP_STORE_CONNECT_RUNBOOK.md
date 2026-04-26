# App Store Connect Runbook

Use this after the repo gates are green and the backend/site changes are already live.

## Current state as of April 26, 2026

- Production config is live with `gatingMode: "live"` at `https://api.catalystcash.app/config`
- Production health must advertise OpenAI as the default provider at `https://api.catalystcash.app/health`
- Repo gates passed on this machine: `lint`, `typecheck`, `prompts:check`, targeted unit tests, production `build`, and `test:e2e:critical`
- Latest deployed Worker version from this machine: `6dcb6b98-a6ed-41b2-b3c8-3d3d718e562d`
- Latest deployed Pages preview from this machine: `https://a758ab9d.catalystcash.pages.dev`
- Latest signed App Store Connect upload previously sent from this machine: build `54`
- App: `Catalyst Cash`
- Bundle ID: `com.jacobsen.portfoliopro`
- Version: `2.0.0`
- App Store Connect live check on April 26, 2026:
  - `iOS App Version 2.0.0` is `PREPARE_FOR_SUBMISSION`
  - Selected App Store build is `54` (`VALID`, `APP_STORE_ELIGIBLE`, uploaded April 25, 2026, expires July 24, 2026)
  - Content Rights is saved as `DOES_NOT_USE_THIRD_PARTY_CONTENT`
  - Review submissions: none yet
  - Build `54` TestFlight `What To Test` copy is saved
  - Build `54` internal beta state is `IN_BETA_TESTING`
  - Build `54` external beta state is `BETA_APPROVED`
  - Public TestFlight link is active at `https://testflight.apple.com/join/3rpWQq49`
  - Public TestFlight group has build `54` attached, along with prior builds `52`, `51`, and `48`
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

### 1. Complete App Store Connect declarations and submit

1. Update App Privacy from `Data Not Collected` to match the live privacy policy and production telemetry behavior.
2. Complete Digital Services Act setup if Apple requires trader/contact information for the account.
3. Leave build `54` selected for App Review unless a newer launch candidate is uploaded.
4. Click `Add for Review` only after the declarations are complete.

### 2. Monitor public TestFlight

1. Confirm the public link is still `https://testflight.apple.com/join/3rpWQq49`.
2. If Apple shows a tester notification action, use it.
3. Watch incoming public-test feedback for build `54`.

### 3. Confirm IAP state in App Store Connect

Confirmed in App Store Connect:

- `com.catalystcash.pro.monthly.v2`
- `com.catalystcash.pro.yearly.v2`
- `com.catalystcash.pro.lifetime.v2`

All three are currently `Ready to Submit`. Monthly and yearly are in subscription group `Catalyst Cash Pro`; lifetime is a non-consumable IAP. They are not approved yet because app version `2.0.0` has not been submitted for review.

### 4. Confirm RevenueCat production mapping

In RevenueCat, verify:

- entitlement ID is exactly `Catalyst Cash Pro`
- the active/default offering contains monthly, yearly, and lifetime products
- each RevenueCat product maps to the matching App Store product ID above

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
4. Confirm `https://catalystcash.app/.well-known/apple-app-site-association` returns an empty `details` array.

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

No account signup or login is required. Reviewers can complete onboarding with manual entry or Load Demo Data; bank linking via Plaid is optional and not required for review. Primary flows are onboarding, first audit, dashboard/results, weekly briefing, encrypted backup/export, restore, and subscription purchase or restore. Core records remain stored locally on device. Network calls are limited to optional AI, Plaid, and provider features.

## Recommended App Privacy disclosure posture

- Data collected: yes
- Tracking: no
- Likely data types: financial info, location, identifiers, purchase history, usage data, diagnostics, and user content entered into AI or audit flows
- Likely purposes: app functionality, analytics, and product personalization
- Linked to user: yes where tied to device, actor, Plaid, RevenueCat, or backend identifiers
- Third-party advertising: no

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

Privacy-first by design: your core records stay local on your device. Optional online features are used only when you choose them, such as AI, account linking, backup, restore, or export workflows.
