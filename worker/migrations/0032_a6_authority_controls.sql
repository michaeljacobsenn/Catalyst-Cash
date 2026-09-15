CREATE TABLE IF NOT EXISTS a6_authority_issuances (
  lifecycle_id TEXT NOT NULL,
  authority_epoch INTEGER NOT NULL CHECK (authority_epoch > 0),
  authority_id TEXT NOT NULL UNIQUE,
  supersedes_authority_id TEXT,
  supersedes_unsigned_authority_hash TEXT,
  unsigned_authority_hash TEXT NOT NULL,
  signed_authority_json TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (lifecycle_id, authority_epoch),
  CHECK (length(unsigned_authority_hash) = 64),
  CHECK (
    (authority_epoch = 1 AND supersedes_authority_id IS NULL AND supersedes_unsigned_authority_hash IS NULL) OR
    (authority_epoch > 1 AND supersedes_authority_id IS NOT NULL AND length(supersedes_unsigned_authority_hash) = 64)
  )
);

CREATE TABLE IF NOT EXISTS a6_authority_controls (
  lifecycle_id TEXT NOT NULL,
  sequence INTEGER NOT NULL CHECK (sequence > 0),
  control_id TEXT NOT NULL UNIQUE,
  action TEXT NOT NULL CHECK (action IN ('REVOKE', 'SUPERSEDE')),
  authority_id TEXT NOT NULL,
  authority_epoch INTEGER NOT NULL CHECK (authority_epoch > 0),
  unsigned_authority_hash TEXT NOT NULL,
  successor_authority_id TEXT,
  successor_authority_epoch INTEGER,
  successor_unsigned_authority_hash TEXT,
  previous_control_hash TEXT,
  unsigned_control_hash TEXT NOT NULL,
  signed_control_json TEXT NOT NULL,
  signed_successor_authority_json TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (lifecycle_id, sequence),
  CHECK (
    (sequence = 1 AND previous_control_hash IS NULL) OR
    (sequence > 1 AND length(previous_control_hash) = 64)
  ),
  CHECK (length(unsigned_control_hash) = 64)
  ,CHECK (length(unsigned_authority_hash) = 64)
  ,CHECK (
    (action = 'REVOKE' AND successor_authority_id IS NULL AND successor_authority_epoch IS NULL AND successor_unsigned_authority_hash IS NULL AND signed_successor_authority_json IS NULL) OR
    (action = 'SUPERSEDE' AND successor_authority_id IS NOT NULL AND successor_authority_epoch = authority_epoch + 1 AND length(successor_unsigned_authority_hash) = 64 AND signed_successor_authority_json IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS idx_a6_authority_controls_latest
  ON a6_authority_controls (lifecycle_id, sequence DESC);
