-- Every published daily catalog, kept so a bad one can be rolled back. The highest version_id is live.
-- Versions are numbered without gaps: a publish inserts base + 1, so two publishers that started from
-- the same version cannot both succeed.
--
-- Additive only: three new tables and two triggers. Nothing existing is changed.
CREATE TABLE IF NOT EXISTS catalog_versions (
  version_id INTEGER PRIMARY KEY CHECK (version_id > 0),
  catalog_version TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL CHECK (kind IN ('release', 'daily', 'rollback')),
  restored_from INTEGER,
  -- Chosen by whoever published it. Only that publisher may undo the version automatically.
  publish_id TEXT UNIQUE,
  content_hash TEXT NOT NULL,
  changed_facts INTEGER NOT NULL DEFAULT 0,
  added_rows INTEGER NOT NULL DEFAULT 0,
  summary_json TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  published_at TEXT NOT NULL
);

CREATE TRIGGER IF NOT EXISTS catalog_versions_no_update
  BEFORE UPDATE ON catalog_versions
  BEGIN SELECT RAISE(ABORT, 'catalog_versions is append-only'); END;

CREATE TRIGGER IF NOT EXISTS catalog_versions_no_delete
  BEFORE DELETE ON catalog_versions
  BEGIN SELECT RAISE(ABORT, 'catalog_versions is append-only'); END;

-- Runs that finished everything: published, read back and spot-checked. Publishing alone is not a
-- finished run, so a job that dies halfway still shows up as late.
CREATE TABLE IF NOT EXISTS catalog_pipeline_runs (
  version_id INTEGER PRIMARY KEY,
  completed_at TEXT NOT NULL
);

-- When each alert was last delivered, so an ongoing problem is reported once a day and not hourly.
CREATE TABLE IF NOT EXISTS catalog_pipeline_alerts (
  alert_key TEXT PRIMARY KEY,
  last_sent_at TEXT NOT NULL
);
