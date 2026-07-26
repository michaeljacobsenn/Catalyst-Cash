CREATE TABLE IF NOT EXISTS catalog_control_runs (
  attempt_id TEXT PRIMARY KEY,
  producer TEXT NOT NULL,
  epoch TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('completed', 'degraded', 'failed')),
  started_at TEXT NOT NULL,
  completed_at TEXT NOT NULL,
  received_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  surface_contract_hash TEXT NOT NULL,
  component_census_hash TEXT NOT NULL,
  registry_hash TEXT NOT NULL,
  inventory_hash TEXT NOT NULL,
  state_hash TEXT NOT NULL,
  queue_watermark TEXT NOT NULL,
  attempt_manifest_hash TEXT NOT NULL,
  counts_json TEXT NOT NULL,
  currentness_json TEXT NOT NULL,
  payload_json TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_catalog_control_runs_completed_at
  ON catalog_control_runs(completed_at DESC);

CREATE INDEX IF NOT EXISTS idx_catalog_control_runs_status_completed_at
  ON catalog_control_runs(status, completed_at DESC);

CREATE TABLE IF NOT EXISTS catalog_control_monitor (
  monitor_id TEXT PRIMARY KEY,
  last_healthy_at TEXT,
  last_alert_fingerprint TEXT,
  last_alerted_at TEXT,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS catalog_control_alert_outbox (
  fingerprint TEXT PRIMARY KEY,
  alert_kind TEXT NOT NULL,
  message TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sending', 'sent')),
  attempt_count INTEGER NOT NULL DEFAULT 0,
  next_attempt_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  lease_until TEXT,
  last_error TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  sent_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_catalog_control_alert_outbox_pending
  ON catalog_control_alert_outbox(status, next_attempt_at);
