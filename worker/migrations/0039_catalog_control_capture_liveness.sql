-- Scoped capture liveness for the approved two-card pilot: the narrower evidence the A6 issue and
-- supersede checks may accept in place of full-controller liveness, for that scope only. It is a
-- separate table on purpose: nothing that reads full-controller liveness (catalog_control_runs,
-- catalog_control_monitor, /health, the dead-man alert, public publication) reads this table.
--
-- One row per reported anchor attempt, append-only. A report is stored only after the Worker has
-- verified it against the configured issuance policy (shared/a6ScopedCaptureLiveness.js), and it
-- is re-verified at every use, so the stored payload is evidence, never a cached verdict.
--
-- Additive only: one new table, one index, two triggers. Recovery is
--   DROP TABLE catalog_control_capture_liveness;
CREATE TABLE IF NOT EXISTS catalog_control_capture_liveness (
  attempt_id TEXT PRIMARY KEY,
  scope TEXT NOT NULL,
  policy_hash TEXT NOT NULL,
  release_binding_hash TEXT NOT NULL,
  outcome TEXT NOT NULL CHECK (outcome IN ('SUCCEEDED', 'FAILED')),
  completed_at TEXT NOT NULL,
  received_at TEXT NOT NULL,
  payload_sha256 TEXT NOT NULL,
  payload_json TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS catalog_control_capture_liveness_latest
  ON catalog_control_capture_liveness (scope, policy_hash, completed_at DESC, received_at DESC);

-- Evidence is never rewritten or removed: a later attempt is a new row, and the latest row decides.
CREATE TRIGGER IF NOT EXISTS catalog_control_capture_liveness_no_update
  BEFORE UPDATE ON catalog_control_capture_liveness
  BEGIN SELECT RAISE(ABORT, 'catalog_control_capture_liveness is append-only'); END;

CREATE TRIGGER IF NOT EXISTS catalog_control_capture_liveness_no_delete
  BEFORE DELETE ON catalog_control_capture_liveness
  BEGIN SELECT RAISE(ABORT, 'catalog_control_capture_liveness is append-only'); END;
