# Engineering Policy

## Refactor-When-Touched

- Deferred large-file refactors: `src/modules/plaid.js`, `worker/src/index.js`, `src/modules/tabs/TransactionFeed.tsx`, `src/modules/tabs/CardWizardTab.tsx`, `src/modules/tabs/RenewalsTab.tsx`, `src/modules/tabs/BudgetTab.tsx`, `src/modules/tabs/ProPaywall.tsx`, and `src/modules/utils.js`.
- Do not open standalone "split the big file" PRs unless an approved proposal shows a concrete velocity or correctness blockage.
- When a feature materially modifies one of those files, extract only the modified region into a module, following existing patterns such as `src/modules/tabs/aiChat/model.ts`, `src/modules/tabs/inputForm/state.ts`, and `src/modules/plaid/connectionState.js`.
- Small insertions that only mount an already-isolated component do not trigger a refactor.
- Risky-area files (`src/modules/plaid.js`, `worker/src/index.js`, `src/modules/tabs/ProPaywall.tsx`) require proposal-first approval even when touched by a feature.
- Quality scorecard thresholds are a ratchet: if a PR shrinks a measured category, lower the matching threshold in that same PR.
