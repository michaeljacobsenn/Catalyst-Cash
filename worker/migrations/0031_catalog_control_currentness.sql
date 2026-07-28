ALTER TABLE catalog_control_runs
  ADD COLUMN currentness_json TEXT NOT NULL DEFAULT '{}';
