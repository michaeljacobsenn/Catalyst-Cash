CREATE TABLE IF NOT EXISTS revenuecat_webhook_events (
  event_id TEXT PRIMARY KEY,
  event_type TEXT NOT NULL,
  received_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  telemetry_event_name TEXT,
  telemetry_event_type TEXT
);

CREATE INDEX IF NOT EXISTS idx_revenuecat_webhook_events_received_at
  ON revenuecat_webhook_events(received_at DESC);
