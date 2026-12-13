-- Apply only on the independently identified C341 pilot database.
CREATE TABLE c341_pilot_database_identity (
  singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
  target_sha256 TEXT NOT NULL CHECK (length(target_sha256) = 64)
);

CREATE TABLE c341_pilot_monitor_ticks (
  target_sha256 TEXT NOT NULL CHECK (length(target_sha256) = 64),
  purpose_core_id TEXT NOT NULL CHECK (length(purpose_core_id) = 64),
  assignment_identity TEXT NOT NULL CHECK (length(assignment_identity) = 64),
  occurrence TEXT NOT NULL,
  runtime_version_id TEXT NOT NULL,
  cron TEXT NOT NULL CHECK (cron IN ('30 13 * * *', '30 14 * * *')),
  scheduled_at TEXT NOT NULL,
  observed_at TEXT NOT NULL,
  authority_id TEXT,
  authority_epoch INTEGER,
  report_status TEXT,
  report_payload TEXT,
  report_received_at TEXT,
  PRIMARY KEY (target_sha256, purpose_core_id, assignment_identity, occurrence),
  CHECK (scheduled_at <= observed_at),
  CHECK ((authority_id IS NULL AND authority_epoch IS NULL) OR
         (authority_id IS NOT NULL AND authority_epoch >= 1)),
  CHECK ((report_status IS NULL AND report_payload IS NULL AND report_received_at IS NULL) OR
         (report_status IN ('COMPLETED', 'INCOMPLETE') AND report_payload IS NOT NULL AND report_received_at IS NOT NULL))
);

CREATE TRIGGER c341_pilot_database_identity_update_forbidden
BEFORE UPDATE ON c341_pilot_database_identity BEGIN
  SELECT RAISE(ABORT, 'c341 pilot identity is immutable');
END;
CREATE TRIGGER c341_pilot_database_identity_delete_forbidden
BEFORE DELETE ON c341_pilot_database_identity BEGIN
  SELECT RAISE(ABORT, 'c341 pilot identity is immutable');
END;
CREATE TRIGGER c341_pilot_monitor_tick_update_forbidden
BEFORE UPDATE ON c341_pilot_monitor_ticks BEGIN
  SELECT RAISE(ABORT, 'c341 pilot tick is immutable');
END;
CREATE TRIGGER c341_pilot_monitor_tick_delete_forbidden
BEFORE DELETE ON c341_pilot_monitor_ticks BEGIN
  SELECT RAISE(ABORT, 'c341 pilot tick is immutable');
END;
