// Scope of Michael's explicit approval in the bundled source-evidence assignment.
// The hash establishes historical continuity, not authority: authority is the
// user's "Approved" reply to the exact +300 / cumulative 600 request, recorded
// in the authoritative continuation. Other ledgers retain the original ceiling.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

export const ORIGINAL_ACQUISITION_CEILINGS = Object.freeze({ requestStarts: 300, browserSeconds: 1800 });
export const APPROVED_ACQUISITION_LEDGER = "/Users/michaeljacobsen/Desktop/CatalystCash Docs/Testing and QA/real-source-evidence-20260910/acquisition-ledger.jsonl";
export const APPROVED_HISTORICAL_SHA256 = "8747e1a146fc8bffe753ade0e214166cb54db4f326f63d801735c57dfe5929f8";
export const APPROVED_LEDGER_PREFIX_SHA256 = "6c87baf775fb62cefdc884da5c6832c10ef775dc5e06aeb2902811f83b7b2e59";
export const APPROVED_LEDGER_PREFIX_STARTS = 374;
const EXTENDED = Object.freeze({ requestStarts: 600, browserSeconds: 1800 });

function refuse(message) {
  const error = new Error(message);
  error.code = "ACQUISITION_GRANT_CONTINUITY_FAILED";
  throw error;
}

export function validateApprovedHistoricalPrefix(bytes) {
  const end = prefixThroughLines(bytes, 291);
  const prefix = bytes.subarray(0, end);
  if (crypto.createHash("sha256").update(prefix).digest("hex") !== APPROVED_HISTORICAL_SHA256) {
    refuse("approved ledger historical bytes differ; allowance is unknown");
  }
  return end;
}

function prefixThroughLines(bytes, lineCount) {
  if (!Buffer.isBuffer(bytes)) refuse("historical ledger bytes are required");
  let end = 0;
  for (let line = 0; line < lineCount; line += 1) {
    const newline = bytes.indexOf(10, end);
    if (newline < 0) refuse("approved ledger is missing historical consumption");
    end = newline + 1;
  }
  return end;
}

export function validateApprovedLedgerBaseline(bytes) {
  const historicalEnd = validateApprovedHistoricalPrefix(bytes);
  const baselineEnd = prefixThroughLines(bytes, APPROVED_LEDGER_PREFIX_STARTS);
  const baseline = bytes.subarray(0, baselineEnd);
  if (baselineEnd < historicalEnd || crypto.createHash("sha256").update(baseline).digest("hex") !== APPROVED_LEDGER_PREFIX_SHA256) {
    refuse("approved ledger retained state differs; allowance is unknown");
  }
  return baselineEnd;
}

export function acquisitionCeilingsForLedger(ledgerPath) {
  let canonical;
  try {
    canonical = fs.realpathSync(ledgerPath);
  } catch (error) {
    if (path.resolve(ledgerPath) !== APPROVED_ACQUISITION_LEDGER && error.code === "ENOENT") {
      return ORIGINAL_ACQUISITION_CEILINGS;
    }
    throw error;
  }
  // The approval is pinned to the literal canonical file, not whichever file a
  // replacement symlink at that pathname might select.
  if (canonical !== APPROVED_ACQUISITION_LEDGER) return ORIGINAL_ACQUISITION_CEILINGS;
  validateApprovedLedgerBaseline(fs.readFileSync(canonical));
  return EXTENDED;
}
