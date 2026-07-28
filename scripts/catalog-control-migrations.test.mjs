import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { REQUIRED_STORAGE_COLUMNS } from "../worker/src/routes/catalogControlReadiness.js";

const scriptsDir = path.dirname(fileURLToPath(import.meta.url));
const migrationsDir = path.resolve(scriptsDir, "..", "worker", "migrations");
const migrationNames = [
  "0029_catalog_control_heartbeats.sql",
  "0030_catalog_control_heartbeat_v5.sql",
  "0031_catalog_control_currentness.sql",
];
const immutableMigrationHashes = Object.freeze({
  "0029_catalog_control_heartbeats.sql": "a8720530702be0339b5b1c71db6fca48897b4b1338b1ca78911cac3a53af337f",
  "0030_catalog_control_heartbeat_v5.sql": "0fe3c48753b8ee7d42f166f56a0a0704f8f3ab89c1a62399f45f573a854fcffd",
  "0031_catalog_control_currentness.sql": "3fee9ad817bd72649c307d4d3cae9a35b243cf01a80247b689e3ff6299aee91b",
});

function readMigration(name) {
  return fs.readFileSync(path.join(migrationsDir, name), "utf8");
}

function sha256(content) {
  return crypto.createHash("sha256").update(content).digest("hex");
}

describe("catalog-control D1 migrations", () => {
  it("locks the applied migration history and adds currentness only in 0031", () => {
    const migrations = Object.fromEntries(
      migrationNames.map((name) => [name, readMigration(name)])
    );

    for (const name of migrationNames) {
      expect(sha256(migrations[name])).toBe(immutableMigrationHashes[name]);
    }
    expect(migrations["0029_catalog_control_heartbeats.sql"]).not.toContain("currentness_json");
    expect(migrations["0030_catalog_control_heartbeat_v5.sql"]).not.toContain("currentness_json");
    expect(migrations["0031_catalog_control_currentness.sql"]).toContain(
      "ADD COLUMN currentness_json TEXT NOT NULL DEFAULT '{}'"
    );
  });

  it("builds the complete runtime storage contract from a fresh database", () => {
    const database = new DatabaseSync(":memory:");
    try {
      for (const name of migrationNames) database.exec(readMigration(name));

      for (const [tableName, expectedColumns] of Object.entries(
        REQUIRED_STORAGE_COLUMNS
      )) {
        const rows = database.prepare("PRAGMA table_info(" + tableName + ")").all();
        const actualColumns = new Set(rows.map((row) => String(row.name)));
        expect(expectedColumns.filter((column) => !actualColumns.has(column))).toEqual([]);
      }

      const currentnessColumn = database
        .prepare("PRAGMA table_info(catalog_control_runs)")
        .all()
        .find((row) => row.name === "currentness_json");
      expect(currentnessColumn?.notnull).toBe(1);
      expect(currentnessColumn?.dflt_value).toBe("'{}'");
    } finally {
      database.close();
    }
  });
});
