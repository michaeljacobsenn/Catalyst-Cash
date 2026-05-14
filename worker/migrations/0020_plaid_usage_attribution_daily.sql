CREATE TABLE IF NOT EXISTS plaid_usage_attribution_daily (
  day_key TEXT NOT NULL,
  tier TEXT NOT NULL,
  source TEXT NOT NULL,
  dataset TEXT NOT NULL,
  call_count INTEGER NOT NULL DEFAULT 0,
  item_count INTEGER NOT NULL DEFAULT 0,
  account_count_bucket TEXT NOT NULL DEFAULT 'unknown',
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (day_key, tier, source, dataset, account_count_bucket)
);

CREATE INDEX IF NOT EXISTS idx_plaid_usage_attr_day
  ON plaid_usage_attribution_daily(day_key);

CREATE INDEX IF NOT EXISTS idx_plaid_usage_attr_tier_source_dataset
  ON plaid_usage_attribution_daily(tier, source, dataset);
