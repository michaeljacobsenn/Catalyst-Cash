# Ledger and recurring expense intelligence visual proof

This is the focused mobile visual-approval set for PR #26. The eleven frames were captured from the production build with deterministic synthetic Ledger data, reduced motion, and backend requests blocked. No personal transaction or account data appears in the proof.

The full E2E spec still exercises linking, unlinking, reassignment, duplicate suppression, pending rows, structured filtering, price decisions, cached data, privacy, and persistence. Screenshots are limited to the surfaces changed in this visual pass.

| Trigger | Visible response | Viewport | Proof |
| --- | --- | ---: | --- |
| Open Bills with strong and likely candidates | One compact Ledger-style panel groups two-line merchant rows, right-aligns amount and cadence, and ends each quiet 44-point action rail with Review | 390×844 | [01 suggestions](01-suggestions-390x844.png) |
| Review an unlinked Spotify transaction | Ledger-style summary and flush-aligned Recurring, Category, and Payment Method content replace nested panels | 440×956 | [02 transaction review](02-review-transaction-440x956.png) |
| Expand Payment Method | Search, source defaults, and card choices stay flush in one flat divider hierarchy with no nested cards or gradients | 440×956 | [11 payment method](11-review-transaction-payment-440x956.png) |
| Choose an expense and search Music | Focused search and a single flat result row appear without another enclosing card | 440×956 | [03 expense search](03-review-transaction-search-440x956.png) |
| Select Music, approve future matching, then force persistence to fail | Selection, scope, friendly error, and retry remain visible together | 440×956 | [04 retained transaction failure](04-review-transaction-retained-failure-440x956.png) |
| Expand Cloud Vault and Netflix | Honest totals, Ledger status, last confirmed charge, and one inline Review matches action form a compact activity block; View in Ledger remains inside review | 440×956 | [05 tracking and price review](05-expense-tracking-split-price-440x956.png) |
| Restore Netflix links without Ledger data | The relationship remains while the row honestly says “Reconnect to verify” | 440×956 | [06 reconnect state](06-expense-tracking-reconnect-440x956.png) |
| Enable Privacy Mode with Netflix expanded | Renewal, confirmed, estimated, last-charge, and price-review amounts remain masked without layout drift | 440×956 | [07 privacy mode](07-expense-tracking-privacy-440x956.png) |
| Hold a Ledger refresh pending | Compact row-shaped skeletons appear; no false empty or no-match state flashes | 440×956 | [08 loading state](08-expense-tracking-loading-440x956.png) |
| Tap **Not recurring** for Spotify | Suggestion Review presents three flat, divided decisions with Already tracked collapsed by default | 390×844 | [09 suggestion review](09-suggestion-review-390x844.png) |
| Expand Already tracked, select Music, and force persistence to fail | Destination, link command, friendly error, and retry state remain readable and intact | 390×844 | [10 retained suggestion failure](10-suggestion-review-retained-failure-390x844.png) |

All interactive captures use production dialog semantics, keyboard-addressable controls, 44-point minimum targets, reduced-motion media, and synthetic test-only merchants and payment sources.
