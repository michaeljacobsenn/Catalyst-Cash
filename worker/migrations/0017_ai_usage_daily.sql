CREATE TABLE IF NOT EXISTS ai_usage_daily (
  day_key TEXT NOT NULL,
  user_id TEXT NOT NULL,
  feature TEXT NOT NULL,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  request_count INTEGER NOT NULL DEFAULT 0,
  prompt_tokens INTEGER NOT NULL DEFAULT 0,
  completion_tokens INTEGER NOT NULL DEFAULT 0,
  success_count INTEGER NOT NULL DEFAULT 0,
  error_count INTEGER NOT NULL DEFAULT 0,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (day_key, user_id, feature, provider, model)
);

CREATE INDEX IF NOT EXISTS idx_ai_usage_daily_day_key ON ai_usage_daily(day_key);
CREATE INDEX IF NOT EXISTS idx_ai_usage_daily_user_id ON ai_usage_daily(user_id);
CREATE INDEX IF NOT EXISTS idx_ai_usage_daily_feature ON ai_usage_daily(feature);
