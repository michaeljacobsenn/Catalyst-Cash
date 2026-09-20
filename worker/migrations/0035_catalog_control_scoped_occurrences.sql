CREATE TABLE IF NOT EXISTS catalog_control_scoped_occurrence_reports (
  assignment_identity TEXT NOT NULL,
  occurrence TEXT NOT NULL,
  authority_id TEXT NOT NULL,
  authority_epoch INTEGER NOT NULL,
  selection_hash TEXT NOT NULL,
  cohort_hash TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('COMPLETED', 'INCOMPLETE')),
  payload_json TEXT NOT NULL,
  received_at TEXT NOT NULL,
  PRIMARY KEY (assignment_identity, occurrence)
);

CREATE TABLE IF NOT EXISTS catalog_control_scoped_occurrence_incidents (
  assignment_identity TEXT NOT NULL,
  occurrence TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('MISSING', 'INCOMPLETE', 'LATE_COMPLETED')),
  first_observed_at TEXT NOT NULL,
  last_observed_at TEXT NOT NULL,
  PRIMARY KEY (assignment_identity, occurrence)
);

CREATE TABLE IF NOT EXISTS catalog_control_scoped_occurrence_outbox (
  assignment_identity TEXT NOT NULL,
  occurrence TEXT NOT NULL,
  message TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent')),
  created_at TEXT NOT NULL,
  PRIMARY KEY (assignment_identity, occurrence),
  FOREIGN KEY (assignment_identity, occurrence) REFERENCES catalog_control_scoped_occurrence_incidents(assignment_identity, occurrence)
);
