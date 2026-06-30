CREATE TABLE IF NOT EXISTS plaid_link_attempts (
  user_id TEXT NOT NULL,
  link_attempt_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('started', 'exchanging', 'completed', 'failed')),
  mode TEXT NOT NULL CHECK (mode IN ('new', 'reconnect')),
  replace_item_id TEXT,
  item_id TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  expires_at DATETIME NOT NULL,
  last_error_code TEXT,
  PRIMARY KEY (user_id, link_attempt_id)
);

CREATE INDEX IF NOT EXISTS idx_plaid_link_attempts_expires_at
  ON plaid_link_attempts(expires_at);

CREATE INDEX IF NOT EXISTS idx_plaid_link_attempts_item_id
  ON plaid_link_attempts(item_id);
