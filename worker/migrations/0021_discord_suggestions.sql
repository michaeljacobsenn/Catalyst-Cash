CREATE TABLE IF NOT EXISTS discord_suggestions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  discord_user_id TEXT NOT NULL,
  discord_username TEXT,
  guild_id TEXT,
  channel_id TEXT,
  area TEXT NOT NULL DEFAULT 'general',
  suggestion TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'reviewing', 'planned', 'shipped', 'declined')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_discord_suggestions_created_at
  ON discord_suggestions(created_at DESC);

CREATE INDEX IF NOT EXISTS idx_discord_suggestions_user_created
  ON discord_suggestions(discord_user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_discord_suggestions_status_created
  ON discord_suggestions(status, created_at DESC);
