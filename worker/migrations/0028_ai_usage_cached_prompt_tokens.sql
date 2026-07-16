ALTER TABLE ai_usage_daily
ADD COLUMN cached_prompt_tokens INTEGER NOT NULL DEFAULT 0;
