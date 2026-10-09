CREATE TABLE IF NOT EXISTS a6_compiler_deliveries (
  attestation_hash TEXT PRIMARY KEY CHECK (length(attestation_hash) = 64),
  authority_id TEXT NOT NULL,
  authority_epoch INTEGER NOT NULL CHECK (authority_epoch > 0),
  sequence INTEGER NOT NULL CHECK (sequence > 0),
  predecessor_hash TEXT,
  attestation_json TEXT NOT NULL,
  envelope_json TEXT NOT NULL,
  result_json TEXT,
  result_status INTEGER,
  status TEXT NOT NULL CHECK (status IN ('CLAIMED', 'COMPLETE', 'FAILED')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  claimed_at TEXT NOT NULL,
  completed_at TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_a6_compiler_deliveries_authority_sequence
  ON a6_compiler_deliveries (authority_id, authority_epoch, sequence);
