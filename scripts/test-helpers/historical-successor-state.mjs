// Disposable regression state only; never imported by an acquisition entrypoint.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { APPROVED_ACQUISITION_LEDGER, resolveApprovedLedgerGrant } from "../acquisition-approved-extension.mjs";

const PREFIX431 = "8e92a932c4e795b78884d17fd7dd6f99404d07cf1f020bc2d9f1ca5ff8794519";
const refuse = () => { throw new Error("HISTORICAL_SUCCESSOR_FIXTURE_REFUSED"); };

// A file-scoped Vitest mock calls this only for the read-only successor constructor.
// Real acquisition admission and every other ledger retain the production resolver.
export function historicalSuccessorLedgerState(ledgerPath, state) {
  const resolved = fs.realpathSync(ledgerPath);
  const stat = fs.lstatSync(ledgerPath);
  if (resolved !== path.resolve(ledgerPath) || resolved === APPROVED_ACQUISITION_LEDGER
    || !resolved.startsWith(fs.realpathSync(os.tmpdir()) + path.sep)
    || !resolved.split(path.sep).some(part => part.startsWith("successor-offline-"))
    || !stat.isFile() || stat.nlink !== 1 || (stat.mode & 0o077) !== 0
    || (process.getuid && stat.uid !== process.getuid())
    || !state.accountingKnown || state.malformedLines !== 0 || state.starts !== 431) refuse();
  const bytes = fs.readFileSync(resolved);
  if (crypto.createHash("sha256").update(bytes).digest("hex") !== PREFIX431) refuse();
  const grant = resolveApprovedLedgerGrant(bytes, { now: new Date("2026-09-29T23:00:00.000Z"), successors: [] });
  if (grant.ceilings.requestStarts !== 600 || grant.ceilings.browserSeconds !== 1800) refuse();
  return { ...state, ceilings: grant.ceilings,
    remainingStarts: grant.ceilings.requestStarts - state.starts,
    remainingReportedBrowserSeconds: Math.max(0, grant.ceilings.browserSeconds - state.reportedBrowserSeconds) };
}
