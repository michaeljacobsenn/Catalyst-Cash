CREATE TABLE IF NOT EXISTS plaid_connection_churn_daily (
  day_key TEXT NOT NULL,
  user_id TEXT NOT NULL,
  action TEXT NOT NULL,
  attempt_count INTEGER NOT NULL DEFAULT 0,
  success_count INTEGER NOT NULL DEFAULT 0,
  error_count INTEGER NOT NULL DEFAULT 0,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (day_key, user_id, action)
);

CREATE INDEX IF NOT EXISTS idx_plaid_connection_churn_daily_day_key ON plaid_connection_churn_daily(day_key);
CREATE INDEX IF NOT EXISTS idx_plaid_connection_churn_daily_user_id ON plaid_connection_churn_daily(user_id);
