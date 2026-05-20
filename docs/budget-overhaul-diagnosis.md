# Budget Surface Overhaul Diagnosis

Date: 2026-05-20

Scope: Diagnosis only. No Budget implementation changes were made in this pass.

Files inventoried:

- `src/modules/tabs/BudgetTab.tsx`
- `src/modules/tabs/BudgetTabStructure.test.ts`
- `src/modules/contexts/BudgetContext.tsx`
- `src/modules/budgetEngine.js`
- `src/modules/budgetCoach.js`
- `src/modules/budgetBuckets.js`
- `src/modules/tabs/ProBanner.tsx`

Note on worktree state: this diagnosis pass only adds this markdown file. The repo already had uncommitted Budget/Best Card/GeoSuggest work before this diagnosis, so the working tree is not clean in an absolute sense.

## Step 1 - Current Budget Surface Inventory

### 1. Optional Page Intro

Source: `BudgetTab.tsx` lines 794-806.

What it renders:
- Only when `embedded` is false.
- Eyebrow `Paycheck Budget`, title `Budget workspace`, and explanatory paragraph.

Treatment:
- Unframed intro block with text only.

Empty vs populated:
- Same in both states when not embedded.
- In the app's Cash Flow > Budget route, `embedded` is true, so this generally does not render.

Approximate vertical real estate:
- About 80-95 px when visible.
- Usually 0 px in the embedded Cash Flow surface.

### 2. Pro Upsell Banner

Source: `BudgetTab.tsx` lines 808-815 and `ProBanner.tsx` lines 82-187.

What it renders:
- `ProBanner` with label `Paycheck CFO Budget` and sublabel `Pro unlocks AI-seeded budgets and overspend alerts`.
- Non-compact ProBanner renders a large full-width button/card with `PRO PLAN`, title, subcopy, `UPGRADE`, three benefit chips, a footer line, and `PRO ->`.

Treatment:
- Full canonical-ish Pro card, not compact banner.
- Gradient card surface, 24 px radius, border, large shadow, benefit chip row.

Empty vs populated:
- Same in both states whenever `shouldShowGating()` is true and `proEnabled` is false.
- It appears before the budget content, so it can become the surface lead.

Approximate vertical real estate:
- About 145-170 px plus bottom margin.
- On small screens, this can consume a large first-viewport chunk before actual budget content.

### 3. Utility Action Row

Source: `BudgetTab.tsx` lines 817-889.

What it renders:
- `0 Budget Lines` / `N Budget Lines` badge.
- `Add` button.
- `Sync` button, disabled unless audit categories or active renewals exist.

Treatment:
- Inline grid row.
- Badge and pill buttons with elevated background.

Empty vs populated:
- Empty: shows `0 Budget Lines`, an `Add` setup CTA, and a disabled or enabled `Sync`.
- Populated: shows count, `Add`, and `Sync`.

Approximate vertical real estate:
- About 40-52 px, plus grid gap.

### 4. Command Center / Monthly Budget Status Card

Source: `BudgetTab.tsx` lines 891-1160.

What it renders:
- Large `Card variant="glass"` with `data-budget-command-center="true"`.
- Status headline: `Budget needs setup`, `Over budget`, `Watchlist active`, `Over-assigned`, `Plan ready`, or `On track`.
- Take-home inset block: `Demo plan` or `{cycleLabel} take-home`.
- Progress bar based on `commandCenter.fundedPct`.
- Four summary metrics:
  - Planned
  - Spent
  - Remaining/Over
  - Month Progress
- Allocation mix bar.
- Four allocation mix chips:
  - Bills
  - Needs
  - Wants
  - Savings
- Priority insight row: `Next best budget move`, optional `Add to {bucket}` button.
- Footer line: `Budget changes are included in your next audit snapshot.`
- `Clear plan` button only when lines exist.

Treatment:
- Large hero block inside a canonical Card.
- Contains inset mini-panel for take-home.
- Contains metric grid as inline cells.
- Contains allocation chips that behave like nested mini cards.
- Contains priority insight as inline row.

Empty vs populated:
- Empty:
  - Still renders the full Card.
  - Headline becomes `Budget needs setup`.
  - Planned is `$0`.
  - Spent is `No audit` or a total if an audit exists.
  - Remaining can show the full take-home amount, e.g. `$2,596`.
  - Month Progress still renders from calendar date, e.g. `65%`.
  - Allocation mix still renders four `$0 / 0%` chips.
  - Priority insight can still recommend adding take-home pay or assigning surplus.
- Populated:
  - Same structural layout with real metrics and line count.
  - Values become meaningful.

Approximate vertical real estate:
- About 380-500 px depending on screen width and copy wrapping.
- This is the largest budget-specific section and currently appears even when there is no budget data.

### 5. Seed Banner / First Plan Builder

Source: `BudgetTab.tsx` lines 1162-1227.

What it renders:
- Only when `showSeedBanner` is true: `hasSeedSources && hasNoLines && !dismissed && isBudgetReady`.
- Copy varies:
  - `Build the first plan from bills and spending`
  - `Build the first plan from tracked bills`
  - `Build the first plan from your audit`
- Buttons:
  - `Build starter plan`, `Build from bills`, or `Auto-build budget`
  - `Start manually`

Treatment:
- `Card variant="glass"` with icon tile, copy, and two-button grid.

Empty vs populated:
- Empty with audit/renewals: renders as a primary setup card.
- Empty with no seed sources or after dismissal: does not render.
- Populated: does not render.

Approximate vertical real estate:
- About 150-180 px.

### 6. Tracked Bills Prompt

Source: `BudgetTab.tsx` lines 1229-1308.

What it renders:
- Only when the budget already has lines and active renewals are missing from the plan.
- Copy: `Pull {n} tracked bills into this plan`.
- Buttons:
  - `Add tracked bills`
  - `Not now`

Treatment:
- `Card variant="glass"` with blue border, icon tile, copy, and two-button grid.

Empty vs populated:
- Empty: never renders.
- Populated: can render above drivers/category performance.

Approximate vertical real estate:
- About 145-175 px.

### 7. Budget Drivers

Source: `BudgetTab.tsx` lines 1310-1365.

What it renders:
- Only when `budgetDrivers.length > 0`.
- Header `Budget drivers`.
- Optional `Demo data` badge.
- Up to four high-impact line entries, each showing icon, line name, actual spend, and remaining/over copy.

Treatment:
- Open section, not Card.
- Entries are row/tile hybrids with top borders.

Empty vs populated:
- Empty with no lines: does not render because `commandCenter.entries` is empty.
- Populated with audit actuals: renders.
- Populated with no audit actuals: usually does not render because actual spend is zero.

Approximate vertical real estate:
- About 120-190 px, depending on number of drivers and responsive columns.

### 8. Category Performance

Source: `BudgetTab.tsx` lines 1367-1449.

What it renders:
- Only when `lines.length > 0`.
- Header `Category performance`, explanatory copy, and `Add line` button.
- Groups:
  - Over budget
  - Watchlist
  - On track
  - Planned, awaiting audit
- Each group contains `BudgetLineRow` rows.

Treatment:
- Open section with group containers using top/bottom borders.
- Rows are compact editable list rows, not Cards.

Empty vs populated:
- Empty: does not render.
- Populated: renders all non-empty groups.

Approximate vertical real estate:
- Header about 55-70 px.
- Each group header about 60 px.
- Each `BudgetLineRow` about 85-120 px.
- This can become the main long-scroll content in populated state.

### 9. Adjust the Plan Builder

Source: `BudgetTab.tsx` lines 1451-1536.

What it renders:
- Always renders.
- Header `Adjust the plan`.
- Copy: `Add a planned line to any bucket. Existing lines keep their saved amount, bucket, and icon.`
- Optional `Clear plan` button when lines exist.
- Bucket chip row: Bills, Needs, Wants, Savings Goals.
- If a bucket is selected, renders `AddLineForm`.

Treatment:
- Open section with top border.
- Bucket chip row.
- `AddLineForm` is an inset form well with radius, border, gradient surface.

Empty vs populated:
- Empty: renders as another setup helper, even when the seed banner also renders.
- Populated: renders as a subordinate editing affordance.

Approximate vertical real estate:
- Collapsed: about 105-135 px.
- Expanded with form: about 300-380 px.

### 10. No-Audit Advisory

Source: `BudgetTab.tsx` lines 1538-1543.

What it renders:
- Only when `!hasAudit && lines.length > 0`.
- Inline advisory: `Run an audit to compare each line against real-cycle spending...`

Treatment:
- Inline row with small icon.

Empty vs populated:
- Empty: does not render.
- Populated with no audit: renders below the builder.
- Populated with audit: does not render.

Approximate vertical real estate:
- About 35-55 px.

### 11. Empty State Card

Source: `BudgetTab.tsx` lines 1545-1587.

What it renders:
- Only when `!lines.length && !showSeedBanner`.
- Card title `No budget lines yet`.
- Explanatory copy.
- Bucket setup buttons: Bills, Needs, Wants, Savings Goals.

Treatment:
- `Card variant="glass"` centered empty state with icon tile and chip row.

Empty vs populated:
- Empty without seed banner: renders.
- Empty with seed banner: does not render.
- Populated: does not render.

Approximate vertical real estate:
- About 170-210 px.

## Step 2 - Failure Mode Evaluation

### Failure Mode A - Four competing setup CTAs in the empty state

Confirmed with nuance.

When there are 0 budget lines and seed sources exist, the visible setup-related affordances are:

1. Utility row `Add` button (`BudgetTab.tsx` lines 817-889).
2. Command center priority action, usually `Add to {bucket}` if `budgetCoach.bucket` exists (`BudgetTab.tsx` lines 1054-1115).
3. Seed banner primary action: `Build starter plan`, `Build from bills`, or `Auto-build budget` (`BudgetTab.tsx` lines 1162-1227).
4. Seed banner secondary action: `Start manually` (`BudgetTab.tsx` lines 1208-1224).
5. Always-visible `Adjust the plan` bucket chip row (`BudgetTab.tsx` lines 1451-1536).

When there are 0 budget lines and no seed sources, the visible setup-related affordances are:

1. Utility row `Add`.
2. Command center priority action, if `budgetCoach.bucket` exists.
3. Always-visible `Adjust the plan` bucket chip row.
4. Empty state bucket chip row (`BudgetTab.tsx` lines 1545-1587).

The user-described list is directionally correct: the empty state currently has more than one "start here" path. In some data conditions it has more than four. The visual hierarchy does not identify one primary setup path.

Recommendation:
- Empty state should have exactly one primary start action.
- Preferred primary: `Build starter budget` when seed sources exist.
- Fallback primary: `Add first budget line` when no seed sources exist.
- All manual bucket selection should live behind that primary action or inside the same empty-state Card after expansion.

### Failure Mode B - Pro upsell card dominates as the surface lead

Confirmed.

Current treatment:
- Budget renders `ProBanner` without `compact` at the top of the surface (`BudgetTab.tsx` lines 808-815).
- `ProBanner` default mode is a full card with gradient, 24 px radius, large shadow, benefit chips, and footer copy (`ProBanner.tsx` lines 82-187).
- This appears before the utility row and before any actual budget content.

Why this is a problem:
- The first substantial section can be the subscription upsell, not the budget task.
- The benefit chips `20 audits/mo`, `30 AskAI/day`, `Full archive` read as global product marketing rather than Budget-specific support.

Recommendation:
- Restructure to compact ProBanner treatment or inline upgrade note.
- Place it below the empty-state primary setup card, or below the populated command center.
- Do not let Pro content lead the Budget surface.

### Failure Mode C - Four-metric grid + Allocation Mix shows zero-state noise

Confirmed.

Current zero-state behavior:
- `buildBudgetPresentationModel` returns `status: "needs-setup"` and `fundedPct: 0` when `lines.length === 0` (`BudgetTab.tsx` lines 127-150).
- The command center still renders:
  - Planned `$0`
  - Spent `No audit` or a real audit-derived value if an audit exists
  - Remaining based on `readyToAssign`
  - Month Progress based only on calendar date
  - Allocation mix bar
  - Four allocation chips, each `$0 / 0%`
- Allocation mix uses `totalBills`, `totalNeeds`, `totalWants`, `totalSavings`, all zero when there are no lines (`BudgetTab.tsx` lines 713-718 and 1019-1052).

Why this is a problem:
- The values are technically honest but imply a broken budget surface.
- `Month Progress` has no relationship to budget setup, so it looks like false precision.
- Four `$0 / 0%` chips add visual load without guidance.

Recommendation:
- Hide the metric grid and allocation mix entirely in zero-state.
- Replace with a short prompt inside the empty-state Card:
  - "Start with tracked bills, then add flexible spending."
  - One primary action.
  - Optional one-line secondary action.
- Only render the four metrics and allocation mix once `lines.length > 0`.

### Failure Mode D - Empty state and populated state share the same layout

Confirmed.

Current behavior:
- The utility row always renders.
- The command center always renders.
- The Adjust the Plan builder always renders.
- Only drivers/category performance/no-audit advisory/empty card vary by `lines.length`.

Evidence:
- Utility row: unconditional (`BudgetTab.tsx` lines 817-889).
- Command center: unconditional (`BudgetTab.tsx` lines 891-1160).
- Builder: unconditional (`BudgetTab.tsx` lines 1451-1536).
- Category performance: populated-only (`BudgetTab.tsx` lines 1367-1449).
- Empty state card: only empty without seed banner (`BudgetTab.tsx` lines 1545-1587).

Why this is a problem:
- Empty state should be a setup funnel.
- Populated state should be an operating surface.
- Current empty state inherits operating widgets before there is anything to operate.

Recommendation:
- Split render structure into explicit `isEmptyBudget` and `hasBudgetLines` branches for the central content.
- Empty branch: no metric grid, no allocation mix, no always-on builder section.
- Populated branch: command center, metrics, allocation, drivers, category performance, then subordinate edit tools.

### Failure Mode E - Redundant setup affordances stacked

Confirmed.

Current redundant setup sections:
- Seed banner: `Build the first plan...` with `Build from bills` and `Start manually` (`BudgetTab.tsx` lines 1162-1227).
- Adjust the Plan builder: always rendered, with bucket chips and optional `AddLineForm` (`BudgetTab.tsx` lines 1451-1536).
- Empty state card: when seed banner is absent, also renders bucket chips (`BudgetTab.tsx` lines 1545-1587).

Why this is a problem:
- The user sees multiple setup mechanisms with overlapping meaning.
- `Start manually` and bucket chips both imply manual setup but are split across sections.

Recommendation:
- Merge setup into one Empty Budget Start Card.
- If seed sources exist:
  - Primary: `Build starter budget`.
  - Secondary: `Add manually`.
  - Manual bucket chips only show after `Add manually` is selected or inside an expanded form.
- If no seed sources exist:
  - Primary: `Add first budget line`.
  - Optional secondary: `Set take-home pay` if income is missing.

## Step 3 - Per-Section Proposed Scope

| Current section | Current treatment | Proposed scope | Target pattern | Notes |
| --- | --- | --- | --- | --- |
| Optional page intro | Unframed intro | KEEP AS-IS | Unframed intro | Not usually visible in embedded Cash Flow. Keep content unless a later copy pass changes it. |
| Pro upsell | Full ProBanner card | RESTRUCTURE + MOVE | Compact ProBanner or inline upgrade note | Use `compact` or equivalent. Move below primary budget content. Never lead the surface. |
| Utility action row | Inline badge/button row | RESTRUCTURE | Inline toolbar | Empty: hide count badge and Sync unless seed exists. Populated: keep as compact toolbar near command center or category header. |
| Command center | Large Card hero with metrics/allocation/priority | RESTRUCTURE | Card + optional HeroMetric/StatCard only in populated state | Empty: replace with Empty Budget Start Card. Populated: keep as lead, but metrics should be data-driven only. |
| Four summary metrics | Inline mini metrics inside Card | COLLAPSE / HIDE IN ZERO-STATE | StatCard-like metric row only when populated | Do not show `$0`, `No audit`, or calendar month progress before setup. |
| Allocation mix | Bar + four mini chips | COLLAPSE / HIDE IN ZERO-STATE | Inline mix only when populated | Keep in populated state as supporting readout. |
| Priority insight | Inline row inside command center | RESTRUCTURE | Inline insight inside populated command center; copy prompt inside empty start card | Empty recommendation should become setup copy, not an operational "next move" with separate CTA. |
| Seed banner | Glass Card | MERGE INTO empty start card | Card | This should be the one primary setup path when seed sources exist. |
| Tracked bills prompt | Glass Card | MOVE | Supporting Card or compact notice in populated state | Keep only after populated plan exists and missing tracked bills are detected. Do not appear in zero state. |
| Budget drivers | Open section | KEEP WITH LIGHT RESTRUCTURE | Inline/open section | Good direction. Keep below command center in populated state only. Rename to `Recent budget drivers` if desired. |
| Category performance | Open grouped list | KEEP WITH LIGHT RESTRUCTURE | Financial row/list pattern | Populated-state core. Keep Add line here as a subordinate action. |
| Adjust the plan builder | Always-on open section | COLLAPSE / HIDE IN ZERO-STATE + MOVE | Inline toolbar/reveal | Populated: move after category performance or make it a reveal. Empty: merge into empty start card, not separate. |
| No-audit advisory | Inline advisory | KEEP AS-IS | Inline | Populated-only. Could move directly under command center when no audit exists. |
| Empty state card | Glass Card with bucket chips | MERGE INTO seed banner / primary empty card | Card | It should be the only empty-state body. It should not coexist with command metrics or builder. |
| AddLineForm | Inset form well | KEEP AS-IS | Inset form well | Functional form is fine. Only its placement/reveal should change. |
| BudgetLineRow | Editable financial row | KEEP AS-IS | Financial row/list | Preserve edit/delete/bucket changes. |

## Step 4 - Proposed Separate Layouts

### Empty State Layout

Goal: one clear start-here path, no operational dashboard noise.

Top to bottom:

1. Optional compact Pro context, only if needed and not first.
   - Prefer below the start card, not above it.
   - If shown above, it must be compact and not card-dominant.

2. Empty Budget Start Card.
   - Primary heading: "Build your first budget".
   - Clear state copy: no budget lines exist yet.
   - Single primary CTA:
     - If seed sources exist: `Build starter budget`.
     - If no seed sources exist: `Add first budget line`.
   - One secondary text/button max:
     - `Add manually` or `Start from scratch`.
   - If manual path is chosen, reveal bucket chips and `AddLineForm` inside this same Card.

3. Optional compact supporting note.
   - Example: "Starter budgets use tracked bills and recent audit categories. You can edit every line."
   - No metric grid.
   - No allocation chips.
   - No always-on `Adjust the plan` section.

Primary start-here path:
- `Build starter budget` when the app has audit or tracked bill data.
- `Add first budget line` otherwise.

Sections hidden in empty state:
- Command center metric grid.
- Allocation mix.
- Budget drivers.
- Category performance.
- Adjust the Plan as separate section.
- Empty bucket chip row outside the primary card.

### Populated State Layout

Goal: real budget data leads; setup/editing is subordinate.

Top to bottom:

1. Compact toolbar.
   - Budget line count.
   - Sync if available.
   - Add line as secondary action.

2. Budget Command Center Card.
   - Status headline.
   - Planned vs spent.
   - Remaining/over.
   - Month progress only if it is contextualized by real budget lines.
   - Allocation mix.
   - One priority insight.

3. Budget drivers.
   - Open/inline section.
   - Only if audit actuals exist.

4. Category performance.
   - Grouped rows: Over budget, Watchlist, On track, Planned.
   - Editable rows remain.

5. Tracked bills prompt.
   - Only if populated plan is missing tracked recurring bills.
   - Could sit above or below Category performance depending urgency.

6. Adjust plan reveal.
   - Not a full always-on setup section.
   - A compact `Add or edit lines` reveal/toolbar below category performance.

7. Compact Pro context.
   - Supporting, not lead.

## Step 5 - Functional Preservation List

The rebuild should be presentation and composition only. Preserve:

- Budget line persistence under `budget-lines-v2`.
  - Source: `BudgetContext.tsx` lines 41-42 and 81-100.
- Budget line add/update/delete.
  - Source: `BudgetContext.tsx` lines 102-114.
  - UI: `BudgetLineRow`, `AddLineForm`, and related handlers in `BudgetTab.tsx`.
- Clear budget behavior.
  - Source: `BudgetContext.tsx` lines 133-135 and `BudgetTab.tsx` lines 665-673.
- Audit category derivation.
  - Source: `BudgetTab.tsx` lines 602-604 and `budgetEngine.js` lines 440-471.
- Sync/import paths.
  - `suggestFromAudit`: `BudgetContext.tsx` lines 116-127.
  - `syncFromCurrentExpenses`: `BudgetContext.tsx` lines 129-131.
  - `handleSeed`, `handleImportTrackedBills`, `handleSyncCurrentExpenses`: `BudgetTab.tsx` lines 638-663.
- Bills/Needs/Wants/Savings bucket allocation.
  - Source: `budgetBuckets.js` lines 3-37 and `BudgetLineRow` bucket select.
- Build-from-bills automation.
  - Source: `budgetEngine.js` lines 332-367 and `BudgetContext.tsx` lines 51-68.
- Audit-based starter budget.
  - Source: `budgetEngine.js` lines 285-304 and `BudgetContext.tsx` lines 51-68.
- Demo-mode handling.
  - Source: `BudgetTab.tsx` line 789 currently derives `isDemoBudget` from `current?.isTest`.
  - The rebuild should preserve demo labels and avoid assuming demo data has a different persisted shape.
- Tests should be updated only to reflect the approved new composition.
  - Current tests assert the command center, priority insight, empty-state hook, open section structure, and presentation model behavior in `BudgetTabStructure.test.ts`.

## Current Test Coverage Notes

`BudgetTabStructure.test.ts` currently covers:

- Presentation model totals and status.
- Category grouping into over/watch/on-track.
- Empty model status.
- Demo-model data shape.
- Source-level existence of command center, summary, priority insight, and empty-state hooks.
- Source-level assertion that drivers/performance/builder are open sections.

Gap:
- The tests currently encode the unauthorized layout assumptions. They should be rewritten after approval to assert separate empty vs populated composition:
  - Empty hides command metrics/allocation.
  - Empty has one primary setup CTA.
  - Populated renders real command center metrics.
  - ProBanner uses compact/supporting treatment.
  - Adjust plan does not render as a separate empty-state setup section.

## Diagnosis Conclusion

The named failure modes are real. The current Budget surface has useful lower-level behavior but the composition is still wrong: it mixes setup funnel, operational command center, marketing upsell, and manual builder controls in the same default empty-state stack. The rebuild should explicitly split empty and populated layouts, make the empty state a single start-here card, move Pro context out of the lead position, and only show metric/allocation machinery when budget lines exist.
