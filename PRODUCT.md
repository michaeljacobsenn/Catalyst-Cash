# Product

<!-- impeccable:product-schema 1 -->

## Platform

ios

## Users

Catalyst Cash is for iPhone users who want a private, practical answer to daily money decisions without giving up ownership of their financial record. Manual-entry users are first-class. People who connect banks through Plaid use it as optional upkeep assistance rather than as a requirement for the product to work.

## Product Purpose

Catalyst Cash helps a person decide what their money can safely handle today and what action matters next. It connects daily spending room, weekly audits, bills, renewals, budgets, debt, card rewards, a searchable ledger, Ask AI, and resilient backup into one workflow. Success means the user can understand their current position, make a concrete decision, act, and later see what changed.

## Positioning

Catalyst Cash is a local-first financial decision system, not a cloud dashboard that stops at historical charts. Deterministic finance logic computes critical amounts and safety boundaries. AI explains and helps reason about the result through scrubbed, backend-mediated requests; it does not replace the arithmetic.

## Operating Context

The primary experience is an iPhone app used in short daily checks, at-the-register card decisions, weekly audit sessions, bill and renewal reviews, and occasional setup, recovery, or planning work. The repository also contains a public marketing and support website that explains the product, pricing, privacy, security, and comparisons.

## Capabilities and Constraints

- The app supports manual data entry and optional Plaid account connections.
- Core surfaces include Today Brief, Spend Check, weekly audits, Ask AI, budgets, bills, renewals, transaction history, debt planning, portfolio context, rewards, card recommendations, welcome bonuses, settings, privacy controls, and encrypted recovery.
- The working financial record is local-first. Backup and recovery are available without clawing back user-owned data.
- Critical financial calculations must remain deterministic where practical.
- AI output is educational and can be wrong. Catalyst Cash is not financial, tax, legal, or investment advice.
- Subscription entitlements may gate capacity and depth, but a downgrade must not destructively rewrite stored user data.
- The app is implemented with React, Vite, and Capacitor and ships to iPhone. Native iOS conventions, safe areas, touch targets, system selection controls, dark mode, and reduced motion remain binding constraints.
- Product claims, prices, privacy disclosures, and plan limits must come from canonical sources rather than being duplicated by hand.

## Brand Commitments

The product name is Catalyst Cash. The established identity is dark-first, calm, precise, and decision-oriented, using a deep navy foundation with violet and emerald accents. The experience should feel private, trustworthy, direct, and distinctly crafted without becoming ornamental or playful at the expense of financial clarity. Existing logo assets, product screenshots, route structure, analytics hooks, factual copy, and legal language must be preserved unless explicitly changed.

## Evidence on Hand

- Product and trust documentation in `README.md`, `site/`, and repository tests.
- App design tokens in `src/modules/constants.js` and shared UI primitives under `src/modules/components/`.
- Real product screenshots under `site/img/shots/`.
- Public product, privacy, security, comparison, guide, FAQ, and legal pages under `site/` and at `https://catalystcash.app`.
- App Store product link and current feature/plan facts are already represented in the public site and application catalog code.
- No testimonials, performance benchmarks, customer counts, or external endorsements may be invented.

## Product Principles

1. Give the next useful answer, not another dashboard to interpret.
2. Keep the user in control through manual-first workflows, explicit decisions, and reversible actions.
3. Protect trust with local-first storage, deterministic math, minimized data sharing, and honest limitations.
4. Make recurring behavior predictable across every surface, state, sheet, and setting.
5. Reserve visual and motion delight for moments where it improves understanding, feedback, or earned celebration.

## Accessibility & Inclusion

The product must support VoiceOver-friendly semantics, visible keyboard focus in the web runtime, minimum 44 by 44 point touch targets, Dynamic Type-compatible layouts where possible, sufficient contrast in both themes, reduced-motion alternatives that preserve useful feedback, and controls that do not depend on hover. Financial information must remain understandable without relying on color alone.
