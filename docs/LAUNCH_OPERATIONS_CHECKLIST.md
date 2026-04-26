# Launch Operations Checklist

Use this after the repo gates are green and before opening launch or a public TestFlight wave.

## Current release target

- App: `Catalyst Cash`
- Bundle ID: `com.jacobsen.portfoliopro`
- Version: `2.0.0`
- Build: `54`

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

- Latest TestFlight/App Store Connect build matches this repo launch candidate
- The build is available to the intended tester group
- Corrected App Store screenshots are uploaded for the 6.5-inch iPhone slot
- App Store privacy declarations match the live privacy policy before review submission
- Content Rights and Digital Services Act setup are completed before review submission when required
- In-App Purchases are approved and attached to the app/version:
  - `com.catalystcash.pro.monthly.v2`
  - `com.catalystcash.pro.yearly.v2`
  - `com.catalystcash.pro.lifetime.v2`
- RevenueCat active offering maps to the same product IDs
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

- Public TestFlight uses the latest processed build intended for the public testing wave
- Marketing/site CTA points to the live public TestFlight link
- Privacy policy at `https://catalystcash.app/privacy` and `https://catalystcash.app/privacy.html` reflects optional AI, Plaid, rewards location, purchase, and telemetry behavior
- `https://catalystcash.app/.well-known/apple-app-site-association` does not claim broad Universal Links; normal website visits must remain website-first
- Feedback email is `support@catalystcash.app`
- Testers know where to send bugs, screenshots, and reproduction steps
