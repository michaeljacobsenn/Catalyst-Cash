#!/usr/bin/env node
// Read-only scope for a genuinely prepared cutover. There is no grant writer.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { APPROVED_ACQUISITION_LEDGER } from "./acquisition-approved-extension.mjs";
import { prepareCancellationSourceRenewal } from "./cancellation-source-renewal.mjs";
import { readK1PrivateReleaseFile } from "./worker-k1-release-permit.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const archive = path.resolve(path.dirname(APPROVED_ACQUISITION_LEDGER), "../automated-freshness-resume-20261011");
try {
  const [argument, ...extra] = process.argv.slice(2);
  if (extra.length || !argument?.startsWith("--through=")) throw new Error("CANCELLATION_RENEWAL_EXACT_HORIZON_REQUIRED");
  const requiredThrough = argument.slice("--through=".length);
  const ledger = APPROVED_ACQUISITION_LEDGER;
  const clock = Date.now;
  if (!Number.isFinite(Date.parse(requiredThrough)) || Date.parse(requiredThrough) <= clock())
    throw new Error("CANCELLATION_RENEWAL_FUTURE_CUTOVER_REQUIRED");
  const hasLock = () => !!fs.lstatSync(ledger + ".lock", { throwIfNoEntry: false });
  if (hasLock()) throw new Error("CANCELLATION_RENEWAL_LEDGER_BUSY");
  const journal = ledger + ".prospective-integration-attempts.jsonl";
  const prefix = file => readK1PrivateReleaseFile(file, 2 * 1024 * 1024);
  const ledgerBytes = prefix(ledger), journalBytes = prefix(journal);
  const decision = prepareCancellationSourceRenewal({
    catalogBytes: fs.readFileSync(path.join(ROOT, "public/data/catalog.json")),
    contractBytes: fs.readFileSync(path.join(ROOT, "catalog/surface-contract.json")),
    artifactBytes: fs.readFileSync(path.join(ROOT, "catalog/evidence/cancellation-link-observations.json")),
    ledgerBytes, journalBytes,
    closeoutBytes: readK1PrivateReleaseFile(path.join(archive, "C265-EXACT-SOURCE-POSTRUN-RECONCILIATION.json"), 64 * 1024),
    adoptionBytes: readK1PrivateReleaseFile(path.join(archive, "C265-EXACT-POPULATED-SOURCE-ADOPTION.json"), 256 * 1024),
  }, requiredThrough, clock());
  if (hasLock()) throw new Error("CANCELLATION_RENEWAL_LEDGER_BUSY");
  if (!prefix(ledger).equals(ledgerBytes) || !prefix(journal).equals(journalBytes) || hasLock()) {
    throw new Error("CANCELLATION_RENEWAL_LEDGER_CHANGED_DURING_PLAN");
  }
  console.log(JSON.stringify(decision, null, 2));
} catch (error) {
  const code = typeof error?.message === "string" && /^CANCELLATION_RENEWAL_[A-Z_]+$/.test(error.message)
    ? error.message : "CANCELLATION_RENEWAL_HELD_RECONCILE_INPUTS";
  console.error(code);
  process.exitCode = 1;
}
