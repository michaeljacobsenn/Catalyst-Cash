-- Additive only. A scoped occurrence that recovers late must reach a terminal notice state
-- instead of leaving one pending row per missed day. Recovery from this migration is
-- DROP TABLE + DROP TRIGGER x2: nothing here transforms or moves existing data.
CREATE TABLE IF NOT EXISTS catalog_control_scoped_occurrence_resolutions (
  assignment_identity TEXT NOT NULL,
  occurrence TEXT NOT NULL,
  incident_status TEXT NOT NULL CHECK (incident_status IN ('LATE_COMPLETED')),
  -- SUPERSEDED: the MISSING notice had not been delivered when the catch-up arrived, so one
  -- combined notice replaces two. FOLLOW_UP: it had been delivered, so a recovery notice follows.
  notice_state TEXT NOT NULL CHECK (notice_state IN ('SUPERSEDED', 'FOLLOW_UP')),
  resolved_at TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  notified_at TEXT,
  PRIMARY KEY (assignment_identity, occurrence),
  FOREIGN KEY (assignment_identity, occurrence) REFERENCES catalog_control_scoped_occurrence_incidents(assignment_identity, occurrence)
);
CREATE TRIGGER IF NOT EXISTS catalog_control_scoped_resolution_immutable
BEFORE UPDATE OF assignment_identity, occurrence, incident_status, notice_state, resolved_at, fingerprint
ON catalog_control_scoped_occurrence_resolutions
WHEN NEW.assignment_identity IS NOT OLD.assignment_identity OR NEW.occurrence IS NOT OLD.occurrence
  OR NEW.incident_status IS NOT OLD.incident_status OR NEW.notice_state IS NOT OLD.notice_state
  OR NEW.resolved_at IS NOT OLD.resolved_at OR NEW.fingerprint IS NOT OLD.fingerprint
BEGIN SELECT RAISE(ABORT, 'scoped_resolution_identity_immutable'); END;
CREATE TRIGGER IF NOT EXISTS catalog_control_scoped_resolution_notified_once
BEFORE UPDATE OF notified_at ON catalog_control_scoped_occurrence_resolutions
WHEN OLD.notified_at IS NOT NULL AND NEW.notified_at IS NOT OLD.notified_at
BEGIN SELECT RAISE(ABORT, 'scoped_resolution_notified_immutable'); END;
