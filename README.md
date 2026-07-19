# Catalyst Cash

Catalyst Cash is an iPhone-first, local-first personal finance app for daily money decisions. It combines manual entry, optional Plaid sync, budgets, bills, renewals, card rewards, weekly audits, Ask AI, and encrypted backup into one private workflow.

The product is built for people who want to know what their money can handle today, not just review charts after the fact.

- Website: [catalystcash.app](https://catalystcash.app)
- App Store/TestFlight status: pre-launch and review-oriented workflows are managed outside this repository
- License: source-available proprietary software, not open source

## Why It Exists

Most finance apps are good at showing what already happened. Catalyst Cash is designed around the next decision: whether there is room to spend, which bill is creating pressure, which card should be used, what debt move matters, and what changed since the last check-in.

The app keeps manual-entry users first-class. Plaid is optional convenience, not the foundation of the product.

## Product Principles

- Local-first by default: the working financial record lives on device.
- Manual entry stays complete: linked accounts should make upkeep easier, not make the app dependent on aggregation.
- Deterministic math handles critical finance calculations before AI-assisted explanation.
- AI requests use scrubbed context and narrow backend-mediated network paths.
- Customer trust beats novelty: conservative guidance, clear language, and recoverable data come first.

## Core Surfaces

- Today Brief and Spend Check for daily spending room.
- Weekly audits with debt, cash flow, and next-action context.
- Bills, subscriptions, renewals, and payment-source tracking.
- Budget and ledger workflows for manual or linked accounts.
- Rewards and best-card suggestions based on portfolio context.
- Ask AI for finance-focused follow-up with privacy boundaries.
- Encrypted backup, Recovery Vault, and restore support.

## Trust Boundaries

Catalyst Cash is not financial, tax, legal, or investment advice. AI-assisted output is educational and can be wrong. The app is designed so critical calculations remain deterministic where practical, and user-identifying financial context is minimized before AI-assisted workflows.

Do not weaken these boundaries when changing finance, AI, Plaid, backup, or subscription code.

Subscription downgrade doctrine: access re-gates immediately from the current entitlement, but local data is never clawed back. In particular, an audit created with `proDetailsIncluded: true` keeps those stored Pro-era details after downgrade; Free limits control new access and archive visibility, not destructive rewriting of prior audits.

## Stack

- React 18
- TypeScript and JavaScript modules
- Vite
- Capacitor 7 for iOS
- Cloudflare Worker backend
- Vitest for unit coverage
- Static website under `site/`

## Repository Layout

```text
src/                 App source and domain modules
src/modules/         Finance, subscription, Plaid, rewards, UI, and storage logic
worker/              Cloudflare Worker backend
site/                Static marketing and support website
public/              App public assets and generated guide files
ios/                 Capacitor iOS project
catalog/             Product catalog source sections and asset registries
scripts/             Build, sync, and generation helpers
```

Private plans, operating records, marketing source files, and generated QA evidence are maintained locally in the sibling `CatalystCash Docs/` folder. They are not required to build, test, or deploy the app.

## Development

Install dependencies:

```bash
npm install
```

Run the web app locally:

```bash
npm run dev
```

Build the web app:

```bash
npm run build
```

Sync native iOS assets:

```bash
npm run sync:native
```

Open the iOS project:

```bash
npm run ios
```

Sync the static website:

```bash
npm run sync:site
```

## Verification

Focused checks are preferred while iterating:

```bash
npm run typecheck
git diff --check
```

Run unit tests:

```bash
npm run test:unit
```

Run the broader local verification suite:

```bash
npm run verify
```

Website visual checks:

```bash
npm run visual:site
```

## Privacy And Secrets

Do not commit local secrets, signing assets, generated archives, build products, test output, private handoff notes, local backups, or decrypted exports. The repository ignore rules cover common local artifacts including environment files, iOS signing files, build archives, Playwright output, coverage, and backup bundles.

The shipped app uses backend-mediated AI and Plaid flows. Keep customer financial data minimization, prompt scrubbing, and manual-entry fallback behavior intact when changing those paths.

## License

This repository is source-available for transparency and review. It is proprietary software, not open source. Public GitHub visibility may allow viewing and forking through GitHub's platform features, but it does not grant permission to use, modify, redistribute, deploy, commercialize, or create derivative products from Catalyst Cash without written permission from Catalyst Cash LLC.

See [LICENSE](LICENSE) for the full terms.
