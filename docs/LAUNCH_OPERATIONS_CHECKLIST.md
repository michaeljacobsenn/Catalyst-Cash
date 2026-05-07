# Launch Operations Checklist

Use this after the repo gates are green and before opening launch or a public TestFlight wave.

## Current release target

- App: `Catalyst Cash`
- Bundle ID: `com.jacobsen.portfoliopro`
- Version: `2.0.0`
- Current uploaded build: `58`
- Next binary if needed: `59`

## Production backend

- Confirm `https://api.catalystcash.app/health` returns `status: ok`, `defaultProvider: "openai"`, and `defaultModel: "gpt-5-mini"`
- Confirm `https://api.catalystcash.app/config` returns:
  - `gatingMode: "live"`
  - `minVersion: "2.0.0"` or higher only if intentionally forcing an app update
  - `entitlementVerification: true`
- Confirm Cloudflare worker secrets/vars are present:
  - `REVENUECAT_SECRET_KEY`
  - `REVENUECAT_ENTITLEMENT_ID` if it differs from the default `Catalyst Cash Pro`
  - `OPENAI_API_KEY`
  - `PLAID_CLIENT_ID`
  - `PLAID_SECRET`

## App Store Connect and RevenueCat

- App Store Connect version `2.0.0` rejected build `55` on April 28, 2026.
- Current App Store Connect version is `2.0.0` in `PREPARE_FOR_SUBMISSION`.
- Build `58` is uploaded in App Store Connect.
- If build `58` was archived before `BUILD_GATING_OVERRIDE` was set to `null`, upload build `59` and select build `59` for App Review.
- Public TestFlight build state should be rechecked after any new build is processed.
- Corrected App Store screenshots are uploaded for the 6.5-inch iPhone slot
- App Store privacy declarations match the live privacy policy before review submission
- Content Rights is `DOES_NOT_USE_THIRD_PARTY_CONTENT`; Digital Services Act setup is completed before review submission when required
- In-App Purchases are ready to submit with the app version, then approved by Apple:
  - monthly: `com.catalystcash.pro.monthly.v2`
  - annual: `com.catalystcash.pro.annual.v2`
  - lifetime: `com.catalystcash.pro.lifetime.v2`
  - do not expose any product in RevenueCat unless that exact product ID is ready in App Store Connect
- RevenueCat device logs show no `Product not found`, `DEVELOPER_ACTION_NEEDED`, or offering configuration warnings for every product shown in the paywall
- RevenueCat active offering maps to the same product IDs shown in the app
- RevenueCat entitlement ID matches `Catalyst Cash Pro`
- Restore purchases works in TestFlight
- Referral offer code setup:
  - App Store Connect offer `Referral Free Month` exists for `com.catalystcash.pro.monthly.v2`
  - Sandbox batch `497128` exists for testing
  - Production one-time-use codes must be generated after the app/subscription are approved and active
  - Production code count should be at least `2 * expected confirmed referrals`

## AI vendor billing

- OpenAI billing is active for the production project
- OpenAI usage limits are high enough for beta/launch traffic
- Budget alerts and hard-spend alerts are configured
- Error monitoring is in place for provider failures and 429s

## Physical-device gate

- Run the full manual checklist in [IOS_LAUNCH_CHECKLIST.md](/Users/michaeljacobsen/Desktop/CatalystCash/docs/IOS_LAUNCH_CHECKLIST.md)
- Do not ship if any ship blocker in that checklist fails

## Public testing posture

- Public TestFlight uses the latest processed build intended for the public testing wave.
  - For production App Review, use the first uploaded build archived after the client gating override was removed.
- Marketing/site CTA points to the live public TestFlight link
- Privacy policy at `https://catalystcash.app/privacy` and `https://catalystcash.app/privacy.html` reflects optional AI, Plaid, rewards location, purchase, and telemetry behavior
- `https://catalystcash.app/.well-known/apple-app-site-association` claims only `/plaid-oauth`; normal website visits must remain website-first
- Feedback email is `support@catalystcash.app`
- Testers know where to send bugs, screenshots, and reproduction steps
