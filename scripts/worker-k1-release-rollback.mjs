// First-cutover rollback is allowed only before bootstrap, while all relevant
// pilot registries are empty and the source acquisition lock is absent.
import fs from "node:fs";
import { releaseCanonical, releaseHash } from "./worker-k1-release-permit.mjs";

const TABLES = [
  "a6_active_authorities", "a6_authority_controls", "a6_authority_issuances", "a6_compiler_deliveries",
  "catalog_control_capture_liveness", "catalog_control_scoped_occurrence_incidents",
  "catalog_control_scoped_occurrence_outbox", "catalog_control_scoped_occurrence_reports",
  "catalog_control_scoped_occurrence_resolutions",
];

export const K1_PRE_BOOTSTRAP_READ_SQL = "SELECT "
  + TABLES.map(table => `(SELECT COUNT(*) FROM ${table}) AS ${table}`).join(", ");

export function k1PreBootstrapRollbackFacts(databaseResponse, schedules, ledgerPath) {
  const [result] = Array.isArray(databaseResponse) ? databaseResponse : [];
  const row = result?.results?.[0];
  if (databaseResponse?.length !== 1 || result?.success !== true || result.results?.length !== 1
    || result.meta?.rows_written !== 0 || result.meta?.changed_db !== false
    || !row || Object.keys(row).length !== TABLES.length || TABLES.some(table => row[table] !== 0)) {
    throw new Error("K1_WORKER_POST_BOOTSTRAP_ROLLBACK_PROOF_REQUIRED");
  }
  const journalPath = ledgerPath + ".prospective-integration-attempts.jsonl";
  const lockPath = ledgerPath + ".lock";
  const active = () => !!fs.lstatSync(lockPath, { throwIfNoEntry: false });
  if (active()) throw new Error("K1_WORKER_ROLLBACK_SOURCE_BUSY");
  const ledger = fs.readFileSync(ledgerPath);
  const journal = fs.readFileSync(journalPath);
  if (active() || !ledger.length || ledger.at(-1) !== 10 || !journal.length || journal.at(-1) !== 10) {
    throw new Error("K1_WORKER_ROLLBACK_SOURCE_UNRECONCILED");
  }
  return {
    paused: true, schedules: [...schedules].sort(),
    recordsSha256: releaseHash(releaseCanonical({ rows: row, ledger: releaseHash(ledger), journal: releaseHash(journal) })),
  };
}
