CREATE TABLE IF NOT EXISTS public_catalog_snapshots (
  catalog_id TEXT PRIMARY KEY,
  catalog_version TEXT NOT NULL,
  generated_at TEXT NOT NULL,
  source_url TEXT,
  payload_json TEXT NOT NULL,
  stats_json TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
