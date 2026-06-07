# KEYWORD_CSV_FORMAT.md — Apple Search Ads keyword import spec

> The weekly ad-optimizer loop writes a ready-to-import ASA keyword CSV whenever it recommends **new** keywords (e.g. promoting winning search terms to exact, or adding category/competitor terms). Format below is what Apple Ads Advanced "Upload Keywords" accepts. Verified working 2026-06-04.

## File format
- Encoding: **UTF-8 with BOM**, LF line endings.
- Header (exact): `Action,Keyword ID,Keyword,Match Type,Status,Bid,Campaign ID,Ad Group ID`
- One row per keyword:
  - `Action` = `CREATE` (new) or `UPDATE` (needs existing `Keyword ID`)
  - `Keyword ID` = blank for CREATE
  - `Keyword` = plain text, **no brackets** (match type is its own column)
  - `Match Type` = `BROAD` or `EXACT` (uppercase)
  - `Status` = `ACTIVE` or `PAUSED`
  - `Bid` = max CPT number, no `$` (e.g. `4` or `3.5`)
  - `Campaign ID` / `Ad Group ID` = numeric IDs **of the live ad group** (see below)
- Save to `docs/marketing/reports/en_US_keywords_filled.csv` (or date-suffixed).

## Current target IDs (single-budget setup)
- Campaign ID: **2144020595**
- Ad Group ID: **2149035497**
- (Prior rebuilt IDs, now deleted: campaign 2143979738/2144011248, ad group 2148909087/2148998015. The campaign has been rebuilt several times — always confirm IDs before generating, e.g. from the Apple Ads page URL `.../campaigns/<CAMPAIGN_ID>/adgroups/<AD_GROUP_ID>/`.)

⚠️ These change if the campaign/ad group is rebuilt. If an upload returns "non existing or deleted campaign/adgroup," the IDs are stale — the run should flag it and ask Michael for the current campaign + ad-group ID (visible in the Apple Ads page URL, or via "Download a formatted template" inside the ad group's upload dialog), then regenerate.

## Rules for the loop
1. **New keywords only.** Never re-emit keywords already live in the ad group (duplicate keyword+match-type rows are rejected). Diff against the latest keyword export before writing rows.
2. **Match-type strategy:** broad match on descriptive category terms (budget app, expense tracker…) for discovery; exact match on competitor/PFM brands (mint, ynab, rocket money…) and bare generic words.
3. **Bids** follow `AD_PLAYBOOK.md` / `TRACKING_PLAN.md`; raise competitive/high-volume terms, keep low-intent generics cheap. State each bid is a starting point.
4. **Status = ACTIVE** unless Michael asked to stage paused.
5. **Review-only.** The loop writes the CSV for Michael to upload. It must never upload, publish, or change bids/budgets in Apple Ads itself.
6. Note in the run output which keywords are new and why (e.g. "promoted from search-terms report: CR above target").
