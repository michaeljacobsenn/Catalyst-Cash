-- Preserve every pre-consumer message as a legacy-recipient message.
ALTER TABLE catalog_control_scoped_occurrence_outbox RENAME TO catalog_control_scoped_occurrence_outbox_legacy;
CREATE TABLE catalog_control_scoped_occurrence_outbox (
  assignment_identity TEXT NOT NULL,
  occurrence TEXT NOT NULL,
  message TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'claimed', 'unknown', 'retry', 'needs_attention', 'sent')),
  created_at TEXT NOT NULL,
  recipient TEXT NOT NULL DEFAULT 'michaeljacobsenn@gmail.com',
  sender TEXT NOT NULL DEFAULT 'catalog@catalystcash.app',
  idempotency_key TEXT,
  claim_token TEXT,
  claimed_at TEXT,
  first_attempt_at TEXT,
  next_at TEXT,
  provider_id TEXT,
  PRIMARY KEY (assignment_identity, occurrence),
  FOREIGN KEY (assignment_identity, occurrence) REFERENCES catalog_control_scoped_occurrence_incidents(assignment_identity, occurrence)
);
INSERT INTO catalog_control_scoped_occurrence_outbox (assignment_identity, occurrence, message, status, created_at, recipient)
SELECT assignment_identity, occurrence, message, status, created_at, 'catalog@catalystcash.app'
FROM catalog_control_scoped_occurrence_outbox_legacy;
DROP TABLE catalog_control_scoped_occurrence_outbox_legacy;
CREATE TRIGGER catalog_control_scoped_outbox_immutable
BEFORE UPDATE OF assignment_identity, occurrence, message, created_at, recipient, sender ON catalog_control_scoped_occurrence_outbox
WHEN NEW.assignment_identity IS NOT OLD.assignment_identity OR NEW.occurrence IS NOT OLD.occurrence
  OR NEW.message IS NOT OLD.message OR NEW.created_at IS NOT OLD.created_at
  OR NEW.recipient IS NOT OLD.recipient OR NEW.sender IS NOT OLD.sender
BEGIN SELECT RAISE(ABORT, 'scoped_outbox_identity_immutable'); END;
CREATE TRIGGER catalog_control_scoped_outbox_key_immutable
BEFORE UPDATE OF idempotency_key ON catalog_control_scoped_occurrence_outbox
WHEN OLD.idempotency_key IS NOT NULL AND NEW.idempotency_key IS NOT OLD.idempotency_key
BEGIN SELECT RAISE(ABORT, 'scoped_outbox_key_immutable'); END;
