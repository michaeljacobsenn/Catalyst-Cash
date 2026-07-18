# Ledger and recurring expense intelligence visual proof

This is the final visual-approval set for PR #26. Every image was captured from the production `dist` built from the commit containing this file, with deterministic synthetic Ledger data, reduced motion, and backend requests blocked. No personal transaction or account data appears in these proofs.

The suite covers 390×844, 440×956, 900×900, and a 768×1024 viewport at true 200% browser zoom. Each row maps the user trigger to the exact visible response.

## Suggested recurring expenses and review

| Trigger | Visible response | Viewport | Proof |
| --- | --- | ---: | --- |
| Open Bills with two deterministic recurring candidates | Compact Spotify and City Electric rows, merchant marks, Strong/Likely tiers, posted-charge evidence, and polished 44-point actions | 390×844 | [01 suggestions](01-suggestions-390x844.png) |
| Tap **Review** on Spotify | Existing add-expense flow opens with “Catalyst found 3 monthly charges” and reviewed evidence | 390×844 | [02 evidence review](02-evidence-review-390x844.png) |
| Open a four-charge suggestion | Latest three charges are summarized without overwhelming the form | 390×844 | [02a collapsed evidence](02a-evidence-collapsed-390x844.png) |
| Tap **View all evidence** | The fourth posted charge appears with date, amount, and payment source context | 390×844 | [02b expanded evidence](02b-evidence-expanded-390x844.png) |
| Complete Details and Schedule | Final command states exactly: “Add expense & link 4 charges” | 390×844 | [02c add-and-link command](02c-add-and-link-command-390x844.png) |
| Tap **Not recurring** | One-time, Already tracked, and Dismiss-for-now decisions appear with consequences | 390×844 | [14 decision choices](14-not-recurring-choices-390x844.png) |
| Choose **Already tracked** and select Music plan | Dialog retains the selected destination and exposes “Link 3 charges” | 390×844 | [15 already-tracked selection](15-already-tracked-selection-390x844.png) |
| Force the Already-tracked write to fail | Stable inline error says the choice is still present; no raw storage error leaks | 390×844 | [16 decision failure](16-suggestion-decision-failure-390x844.png) |
| Force detected expense creation to fail | Evidence, payment choice, and edits remain with “Couldn't add this expense” | 390×844 | [17 retained creation failure](17-detected-save-failure-retained-390x844.png) |
| Scroll the failed review to its command | Error and retryable “Add expense & link 4 charges” remain together | 390×844 | [17a retained retry command](17a-detected-save-failure-retry-390x844.png) |
| Successfully add the detected expense | Polite success message confirms Spotify and three linked charges | 390×844 | [18 detected-add success](18-detected-add-success-390x844.png) |
| Reload after successful creation | Spotify is absent from suggestions; transaction overlap suppresses duplication | 390×844 | [18a no repeat after reload](18a-no-repeat-after-reload-390x844.png) |
| Review evidence that overlaps an existing Spotify expense | Explicit **Link to Spotify** and **Create separate expense** choices prevent silent duplication | 440×956 | [22 overlap choices](22-existing-expense-overlap-440x956.png) |

## Manual Ledger linking and intelligence

| Trigger | Visible response | Viewport | Proof |
| --- | --- | ---: | --- |
| Review an unlinked Spotify charge | Calm progressive drawer shows the transaction summary, “No confident match,” recurring link first, and collapsed Category/Payment | 440×956 | [03 manual link](03-manual-link-440x956.png) |
| Tap **Choose an expense** and search Music | Focused active-expense search appears without duplicate status panels | 440×956 | [04a expense search](04a-search-expense-440x956.png) |
| Select Music plan | One selected-expense surface and default “This charge only” scope appear | 440×956 | [04 selected expense](04-search-select-expense-440x956.png) |
| Check **Also link future matching charges** | Scope changes to “This charge and future matches” with deterministic matching explanation | 440×956 | [04b future-series scope](04b-future-matching-scope-440x956.png) |
| Move an already linked transaction | Dedicated named confirmation explains the old and new expense ownership | 440×956 | [05 reassignment confirmation](05-reassignment-confirmation-440x956.png) |
| Open review with no recurring expenses | “No recurring expenses yet” and create-from-transaction action replace a false no-match flash | 440×956 | [09b no expense/no match](09b-no-expense-no-match-440x956.png) |
| Force relationship persistence to fail | Selected Music plan remains; “Your selections are still here” and retry are visible | 440×956 | [10 retained manual-link failure](10-save-failure-retained-440x956.png) |
| Save a Spotify → Music plan link | Ledger row immediately shows Music plan as secondary metadata | 440×956 | [13a linked before reload](13a-ledger-linked-before-reload-440x956.png) |
| Reload the app | The same Ledger relationship rehydrates and remains visible | 440×956 | [13b linked after reload](13b-ledger-linked-after-reload-440x956.png) |
| Review a uniquely supported charge | Suggested expense and plain-language merchant/source/cadence reason are presented once | 440×956 | [19 intelligent suggestion](19-intelligent-expense-suggestion-440x956.png) |
| Review equal-quality competing claims | “More than one expense matches” stays unassigned and requires a choice | 440×956 | [19a ambiguous review](19a-ambiguous-expense-review-440x956.png) |
| Review a pending transaction | Linking is unavailable with “Pending charges can be linked after they post” | 440×956 | [20 pending unavailable](20-pending-link-unavailable-440x956.png) |
| Tap **Create expense from this transaction** | Cash Flow draft reuses the compact one-charge evidence seed and warns that one charge does not establish cadence | 440×956 | [21 create from Ledger](21-create-expense-from-ledger-440x956.png) |
| Choose **No recurring expense** for a linked charge | Drawer stages an honest unlink and hides unrelated create controls | 440×956 | [31 unlink staged](31-unlink-staged-440x956.png) |
| Save the unlink | Polite success appears and the Spotify row loses only its own expense metadata | 440×956 | [31a unlink success](31a-unlink-success-440x956.png) |

## Expense tracking, review, and honest totals

| Trigger | Visible response | Viewport | Proof |
| --- | --- | ---: | --- |
| Expand an expense whose Ledger coverage reaches its start | “Lifetime paid” is labeled confirmed from three posted charges | 900×900 | [06 confirmed lifetime](06-linked-expense-confirmed-900x900.png) |
| Expand expenses with different coverage | Confirmed Ledger total and schedule estimate are separated; no unlabeled blended total | 900×900 | [07 confirmed/estimated split](07-confirmed-estimated-split-900x900.png) |
| A fixed series posts $22.99 against a tracked $19.99 | Price comparison card explains that the charge remains linked and the tracked price is unchanged; update confirmation is explicit | 900×900 | [08 price-change review](08-price-change-review-900x900.png) |
| Choose **Keep $19.99** | Review clears while tracked price and confirmed actual totals stay unchanged | 900×900 | [24 keep-price outcome](24-keep-tracked-price-result-900x900.png) |
| Confirm **Update tracked price** | Renewal becomes $22.99 and price history records the detected change | 900×900 | [24a updated price history](24a-updated-price-history-result-900x900.png) |
| Tap **Review matches** | Drawer summarizes Tracked, To review, and Excluded counts with linked/suggested groups | 900×900 | [25 matches overview](25-review-matches-overview-900x900.png) |
| Expand Excluded charges | Rejected row and reversal semantics are visible beside suggested evidence | 900×900 | [25a excluded row](25a-excluded-match-expanded-900x900.png) |
| Search another Ledger charge | Search returns three selectable Netflix charges and identifies existing ownership before a move | 900×900 | [25b populated charge search](25b-search-another-ledger-charge-900x900.png) |
| Tap **Remove all links** | Destructive confirmation explains that history will stop counting while the expense remains | 900×900 | [26 remove-all confirmation](26-remove-all-links-confirmation-900x900.png) |
| Select a charge owned by Netflix and save | Named reassignment confirmation prevents silent ownership changes | 900×900 | [27 drawer reassignment](27-review-matches-reassignment-900x900.png) |
| Save selected matches in Privacy Mode while persistence fails | Individual amounts remain masked, staged count remains, and fixed footer offers **Try saving again** | 900×900 | [28 private retained failure](28-private-review-matches-save-failure-900x900.png) |
| Tap **View in Ledger** for an expense with linked rows | Structured expense filter shows only relevant charges and an explicit **All transactions** exit | 440×956 | [23 structured Ledger filter](23-structured-expense-ledger-filter-440x956.png) |
| Open that filter when linked evidence is unavailable | Relationship is preserved; empty state says the current snapshot has no available charges | 440×956 | [29 unavailable linked rows](29-empty-expense-ledger-filter-440x956.png) |
| Restore relationships before Ledger data returns | “Reconnect to verify” appears instead of claiming unrelated saved rows prove this expense | 440×956 | [09a reconnect state](09a-no-ledger-data-440x956.png) |
| A refresh read fails after cached data exists | “Using saved Ledger data · last synced…” appears while last-known totals remain | 440×956 | [30 cached/offline state](30-cached-offline-ledger-state-440x956.png) |
| Force the renewal write to fail during price update | Friendly error, unchanged comparison, confirmation, and retry controls all remain visible | 900×900 | [32 update-price failure](32-price-update-save-failure-900x900.png) |
| Force the relationship write to fail during **Keep** | Friendly error preserves the price review and choice | 900×900 | [32a keep-price failure](32a-price-keep-save-failure-900x900.png) |
| Begin a refreshed Ledger read and hold it pending | Ledger tracking renders a skeleton and never flashes “No matches” | 900×900 | [33 loading skeleton](33-ledger-tracking-loading-900x900.png) |

## Privacy and accessibility

| Trigger | Visible response | Viewport | Proof |
| --- | --- | ---: | --- |
| Enable Privacy Mode and open linked spend | Totals and every individual transaction amount are masked | 900×900 | [11 privacy mode](11-privacy-mode-900x900.png) |
| Set browser zoom to 200% on Bills | Compact suggestion keeps merchant mark, tier, evidence, and both 44-point actions readable | 768×1024 | [12 suggestions at 200%](12-long-text-200-percent-768x1024.png) |
| Search a long expense name in Review Transaction at 200% | Full long name wraps without truncation inside a selectable radio row | 768×1024 | [12a long transaction text](12a-review-transaction-long-text-200-percent-768x1024.png) |

All interactive captures use production dialog semantics, keyboard-addressable controls, reduced-motion media, and synthetic test-only merchants and payment sources.
