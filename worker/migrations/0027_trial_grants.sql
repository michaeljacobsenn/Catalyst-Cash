CREATE TABLE IF NOT EXISTS trial_grants (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_id TEXT NOT NULL UNIQUE,
  revenuecat_app_user_id TEXT NOT NULL UNIQUE,
  device_key_fingerprint TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL CHECK (status IN ('granting', 'granted')),
  requested_at TEXT NOT NULL DEFAULT (datetime('now')),
  granted_at TEXT,
  expires_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_trial_grants_status
  ON trial_grants(status, expires_at);
