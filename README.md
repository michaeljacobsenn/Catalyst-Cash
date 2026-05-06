# Catalyst Cash

Catalyst Cash is an iPhone-first, local-first personal finance app for daily money decisions. It combines manual entry, optional Plaid sync, budgets, bills, renewals, card rewards, weekly audits, Ask AI, and encrypted backup into one private workflow.

The product is built for people who want to know what they can safely do with money today, not just review charts after the fact.

## Product Principles

- Local-first by default: the working financial record lives on device.
- Manual entry is first-class: Plaid is optional convenience, not a requirement.
- Finance math is deterministic where correctness matters.
- Network calls are intentionally narrow and scrubbed before AI-assisted workflows.
- Customer trust beats novelty: clear language, conservative guidance, and recoverable data.

## Core Surfaces

- Today Brief and Spend Check for daily spending room.
- Weekly audits with debt, cash flow, and next-action context.
- Bills, subscriptions, renewals, and payment-source tracking.
- Budget and ledger workflows for manual or linked accounts.
- Rewards and best-card suggestions based on portfolio context.
- Ask AI for finance-focused follow-up with privacy boundaries.
- Encrypted backup, Recovery Vault, and restore support.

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
docs/                Launch, verification, performance, and operations docs
scripts/             Build, sync, and generation helpers
```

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

Sync native assets:

```bash
npm run sync:native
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

Website visual checks:

```bash
npm run visual:site
```

## Privacy And Secrets

Do not commit local secrets, signing assets, generated archives, build products, test output, or private handoff notes. The repository ignore rules cover common local artifacts including environment files, iOS signing files, build archives, Playwright output, coverage, and local backup bundles.

The shipped app uses backend-mediated AI and Plaid flows. Keep customer financial data minimization, prompt scrubbing, and manual-entry fallback behavior intact when changing those paths.
