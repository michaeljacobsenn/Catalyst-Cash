#!/usr/bin/env node

import fs from "node:fs/promises";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

import { REQUIRED_STORAGE_COLUMNS } from "../worker/src/routes/catalogControlReadiness.js";

const execFileAsync = promisify(execFile);
const strict = process.argv.includes("--strict");
const cwd = process.cwd();
const migrationsDir = path.join(cwd, "worker", "migrations");
const wranglerConfig = path.join("worker", "wrangler.toml");
const databaseName = process.env.D1_DATABASE || "catalyst-cash-db";

async function loadLocalMigrations() {
  const entries = await fs.readdir(migrationsDir, { withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile() && entry.name.endsWith(".sql"))
    .map((entry) => entry.name)
    .sort((left, right) => left.localeCompare(right));
}

async function executeRemote(command) {
  const { stdout } = await execFileAsync(
    "npx",
    [
      "wrangler",
      "d1",
      "execute",
      databaseName,
      "--remote",
      "--json",
      "--config",
      wranglerConfig,
      "--command",
      command,
    ],
    { cwd }
  );
  const payload = JSON.parse(stdout);
  return payload?.[0]?.results || [];
}

async function loadRemoteMigrations() {
  const rows = await executeRemote("SELECT name FROM d1_migrations ORDER BY id;");
  return rows
    .map((row) => String(row?.name || "").trim())
    .filter(Boolean);
}

async function catalogControlSchemaDrift() {
  const errors = [];
  for (const [tableName, requiredColumns] of Object.entries(
    REQUIRED_STORAGE_COLUMNS
  )) {
    if (!/^[a-z][a-z0-9_]{0,62}$/.test(tableName)) {
      throw new Error("catalog-control schema contract contains an unsafe table name");
    }
    const rows = await executeRemote("PRAGMA table_info(" + tableName + ");");
    const actual = new Set(rows.map((row) => String(row?.name || "")));
    const missing = requiredColumns.filter((column) => !actual.has(column));
    if (missing.length > 0) errors.push(tableName + " missing " + missing.join(", "));
  }
  return errors;
}

try {
  const [localMigrations, remoteMigrations] = await Promise.all([
    loadLocalMigrations(),
    loadRemoteMigrations(),
  ]);

  const localSet = new Set(localMigrations);
  const remoteSet = new Set(remoteMigrations);
  const pending = localMigrations.filter((name) => !remoteSet.has(name));
  const unknownRemote = remoteMigrations.filter((name) => !localSet.has(name));
  const schemaErrors = pending.length === 0 && unknownRemote.length === 0
    ? await catalogControlSchemaDrift()
    : [];

  console.log(`Remote D1 migration status for ${databaseName}`);
  console.log(`Applied remotely: ${remoteMigrations.length}`);
  console.log(`Present locally: ${localMigrations.length}`);

  if (pending.length > 0) {
    console.log("\nPending remote migrations:");
    for (const name of pending) console.log(`- ${name}`);
  }
  if (unknownRemote.length > 0) {
    console.log("\nApplied remote migrations missing from this source snapshot:");
    for (const name of unknownRemote) console.log(`- ${name}`);
  }
  if (schemaErrors.length > 0) {
    console.log("\nRemote catalog-control schema drift:");
    for (const error of schemaErrors) console.log(`- ${error}`);
  }

  if (pending.length === 0 && unknownRemote.length === 0 && schemaErrors.length === 0) {
    console.log("\nRemote database migration names and catalog-control schema are current.");
    process.exit(0);
  }

  if (strict) process.exit(1);
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}
