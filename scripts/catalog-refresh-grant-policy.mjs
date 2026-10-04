import crypto from "node:crypto";
import fs from "node:fs";
import {
  APPROVED_ACQUISITION_LEDGER, APPROVED_EXTENSION_GRANT_ID, RECORDED_SUCCESSOR_GRANTS,
  grantLapseWitnessFileFor, resolveApprovedLedgerGrant, validateSuccessorGrants,
} from "./acquisition-approved-extension.mjs";

export const CATALOG_REFRESH_GRANT_ID = "approved-catalog-refresh-1250-20261004";
export const CATALOG_REFRESH_BATCH_CEILING = 913; // Reviewed exact 709-start snapshot + bounded 204-start tranche.
const fail = (code, message) => { throw Object.assign(new Error(message), { code }); };
const hash = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const chain = () => validateSuccessorGrants(RECORDED_SUCCESSOR_GRANTS);
export function knownRewardsAcquisitionGrant(id) {
  return id === APPROVED_EXTENSION_GRANT_ID || chain().some(grant => grant.grantId === id);
}
export function currentRewardsAcquisitionGrant(ledgerPath) {
  return resolveApprovedLedgerGrant(fs.readFileSync(ledgerPath), {
    lapseWitnessFile: grantLapseWitnessFileFor(ledgerPath),
  }).grantId;
}

// Called inside the existing ledger lock immediately before append, so racing processes
// cannot exceed the host or batch ceiling. It lowers the approved allowance, never raises it.
export function enforceCatalogRefreshAdmission(ledgerPath, committed, hostname) {
  if (ledgerPath !== APPROVED_ACQUISITION_LEDGER) return;
  const bytes = fs.readFileSync(ledgerPath);
  if (resolveApprovedLedgerGrant(bytes, { lapseWitnessFile: grantLapseWitnessFileFor(ledgerPath) }).grantId !== CATALOG_REFRESH_GRANT_ID) return;
  const grant = chain().find(row => row.grantId === CATALOG_REFRESH_GRANT_ID);
  const records = committed.records.slice(grant.baselineLines).filter(row => row.type === "START");
  if (committed.starts >= CATALOG_REFRESH_BATCH_CEILING) fail("ACQUISITION_BATCH_CEILING_REACHED", "reviewed operational tranche ceiling is reached");
  const host = String(hostname || "").toLowerCase().replace(/\.$/u, "");
  if (!host) fail("ACQUISITION_HOST_REQUIRED", "approved source refresh requires an exact host");
  const sameHost = records.filter(row => row.host === host);
  if (sameHost.length >= 200) fail("ACQUISITION_HOST_CEILING_REACHED", "approved per-host cap of 200 starts reached");
  const last = Date.parse(records.at(-1)?.at);
  if (Number.isFinite(last) && Date.now() - last < 500) fail("ACQUISITION_PACING_REQUIRED", "approved source refresh requires at least 500 ms between starts");
}

// Grant identity is checked at each retained start's time, not today's grant: expiry must
// close future acquisition without retroactively invalidating a genuinely authorized capture.
export function rewardsAcquisitionGrantErrors(block, bytes) {
  if (block.test) return [];
  const grants = chain();
  const lines = bytes.toString("utf8").split("\n").filter(Boolean);
  const rows = lines.map(line => JSON.parse(line));
  const errors = [];
  let ordinal = 0;
  for (const row of rows) {
    if (row.type !== "START") continue;
    ordinal += 1;
    if (!block.starts.some(start => start.transport === row.transport && start.at === row.at)) continue;
    const at = Date.parse(row.at);
    const active = grants.filter(grant => at >= grant.effectiveFromMs && at < grant.expiresAtMs).at(-1);
    const id = active?.grantId || APPROVED_EXTENSION_GRANT_ID;
    if (id !== block.grantId || ordinal > (active?.requestStarts || 600)) errors.push("ACQUISITION_GRANT_INVALID");
    if (active) {
      const prefix = Buffer.from(lines.slice(0, active.baselineLines).join("\n") + "\n");
      if (hash(prefix) !== active.baselineSha256 || ordinal <= active.baselineLines) errors.push("ACQUISITION_GRANT_BASELINE_INVALID");
    }
  }
  return [...new Set(errors)];
}

// Existing transport hostname extraction, moved unchanged to keep ledger scope bounded.
export const transportHostOf = (input, options) => {
  if (typeof input === "string" || input instanceof URL) {
    try {
      return new URL(String(input)).hostname;
    } catch {
      return null;
    }
  }
  return (typeof options === "object" ? options?.hostname : null)
    ?? (typeof input === "object" ? input?.hostname : null) ?? null;
};
