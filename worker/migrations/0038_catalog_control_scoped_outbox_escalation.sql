-- Additive only: two nullable columns, no data movement, no trigger touches either. Recovery is
--   ALTER TABLE catalog_control_scoped_occurrence_outbox DROP COLUMN escalated_at;
--   ALTER TABLE catalog_control_scoped_occurrence_resolutions DROP COLUMN last_attempt_at;
-- Both are ALTER TABLE rather than an edit to 0036/0037, because a migration that has already
-- run is skipped by name: a column added to an earlier file's CREATE TABLE IF NOT EXISTS would
-- silently never exist on a database that had applied that file first.
--
-- escalated_at. An escalation to needs_attention was held only in `status`, and a claim
-- overwrites `status` with 'claimed'. So a dispatcher that died mid-reconcile of an already
-- escalated row left nothing behind saying it had been escalated: the next reconcile, if it
-- learned nothing, wrote 'unknown' over the escalation and the row looked merely ambiguous
-- until the 24 h clock re-raised it. Recording WHEN a row was escalated, separately from the
-- status that a claim borrows, makes the escalation survive the claim.
ALTER TABLE catalog_control_scoped_occurrence_outbox ADD COLUMN escalated_at TEXT;
-- last_attempt_at. When a resolution's recovery notice was last attempted. Undelivered
-- recoveries are retried in least-recently-attempted order, so a batch cannot keep servicing
-- the same lowest-numbered days forever while the ones behind them are never tried again.
ALTER TABLE catalog_control_scoped_occurrence_resolutions ADD COLUMN last_attempt_at TEXT;
