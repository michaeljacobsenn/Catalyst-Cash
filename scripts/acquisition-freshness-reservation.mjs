// One reservation inside the existing immutable ledger and its existing lock.
// General transports never acquire programme privilege from caller campaign strings.
import crypto from "node:crypto";
import fs from "node:fs";
import { A6_FRESHNESS_CAPACITY, validateA6FreshnessCapacity, a6WindowCapacity } from "../shared/a6FreshnessCapacity.js";
import { a6PilotScopeCampaign, a6PilotScope } from "../shared/a6PilotScopes.js";
import { resolveApprovedLedgerGrant, grantLapseWitnessFileFor } from "./acquisition-approved-extension.mjs";

const fail = (code, message) => { throw Object.assign(new Error(message), { code }); };
const digest = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
// The resolver's approvedAt is a conservative authorization witness at record time,
// not a claim about the unavailable original receipt timestamp.
export const FRESHNESS_SUCCESSOR_GRANT = Object.freeze({
  schemaVersion: 1, type: "acquisition-successor-grant", grantId: A6_FRESHNESS_CAPACITY.grantId,
  predecessorGrantId: A6_FRESHNESS_CAPACITY.predecessorGrantId, requestStarts: A6_FRESHNESS_CAPACITY.globalCeiling,
  browserSeconds: 1800, approvedAt: A6_FRESHNESS_CAPACITY.recordedAt, effectiveFrom: A6_FRESHNESS_CAPACITY.effectiveFrom,
  expiresAt: A6_FRESHNESS_CAPACITY.expiresAt, baselineLines: A6_FRESHNESS_CAPACITY.baselineLines,
  baselineSha256: A6_FRESHNESS_CAPACITY.baselineSha256, approvalReference: A6_FRESHNESS_CAPACITY.approvalReference,
});

export function resolveFreshnessLedgerGrant(bytes, { ledgerPath, now = new Date() } = {}) {
  return resolveApprovedLedgerGrant(bytes, { now, successors: [FRESHNESS_SUCCESSOR_GRANT],
    lapseWitnessFile: grantLapseWitnessFileFor(ledgerPath) });
}

export function freshnessReservationState(bytes, records) {
  const capacity = A6_FRESHNESS_CAPACITY;
  if (!Buffer.isBuffer(bytes) || !bytes.length || bytes.at(-1) !== 10 || !Array.isArray(records)) {
    fail("ACQUISITION_ACCOUNTING_UNREADABLE", "complete immutable ledger bytes required");
  }
  let end = 0;
  for (let line = 0; line < capacity.baselineLines; line += 1) {
    end = bytes.indexOf(10, end) + 1;
    if (!end) fail("ACQUISITION_GRANT_CONTINUITY_FAILED", "reservation prefix missing");
  }
  if (digest(bytes.subarray(0, end)) !== capacity.baselineSha256 || records.length < capacity.baselineLines) {
    fail("ACQUISITION_GRANT_CONTINUITY_FAILED", "reservation prefix altered");
  }
  const scope = a6PilotScope(capacity.scope);
  const hosts = ["www.onepay.com", "www.paypal.com"];
  let programmeStarts = 0;
  for (const row of records.slice(capacity.baselineLines)) {
    if (row.type !== "START" || !row.campaign.startsWith(scope.campaignPrefix)) continue;
    const group = [0, 1].find(index => row.campaign === a6PilotScopeCampaign(capacity.scope, index));
    if (group === undefined || row.host !== hosts[group] || !/^watcher-pinned-https:[a-f0-9]{64}$/.test(row.transport || "")) {
      fail("ACQUISITION_RESERVATION_ATTRIBUTION_INVALID", "ambiguous programme attribution");
    }
    programmeStarts += 1;
  }
  if (programmeStarts > capacity.programmeStarts) fail("ACQUISITION_RESERVATION_EXHAUSTED", "programme envelope exceeded");
  const totalStarts = records.filter(row => row.type === "START").length;
  return Object.freeze({ totalStarts, programmeStarts, nonProgrammeStarts: totalStarts - programmeStarts,
    generalCeiling: capacity.globalCeiling - capacity.reservationStarts,
    programmeCeiling: capacity.programmeStarts, globalCeiling: capacity.globalCeiling });
}

// Called only inside withLedgerLock, after ordinary accounting validation.
export function admitFreshnessReservation({ ledgerPath, bytes, records, campaign, programme = null }) {
  const capacity = A6_FRESHNESS_CAPACITY;
  if (ledgerPath !== capacity.ledgerPath && !(programme && programme.qualification === true
    && ledgerPath.split("/").some(part => part.startsWith("bounded-offline-")))) return;
  const state = freshnessReservationState(bytes, records);
  if (programme) {
    validateA6FreshnessCapacity(programme.allocation?.capacity);
    const { allocation, scope, groupIndex, request } = programme;
    if (scope !== capacity.scope || campaign !== a6PilotScopeCampaign(scope, groupIndex)
      || request?.manifestDigest !== allocation.manifestDigest || request?.appSnapshotCommit !== allocation.appSnapshotCommit
      || new URL(request.url).hostname !== ["www.onepay.com", "www.paypal.com"][groupIndex]) {
      fail("ACQUISITION_RESERVATION_ATTRIBUTION_INVALID", "signed exact programme request required");
    }
    const grant = resolveFreshnessLedgerGrant(bytes, { ledgerPath });
    if (grant.grantId !== capacity.grantId || state.totalStarts >= capacity.globalCeiling - capacity.reserveStarts
      || state.programmeStarts >= state.programmeCeiling) fail("ACQUISITION_RESERVATION_EXHAUSTED", "programme capacity closed");
  } else {
    if (campaign?.startsWith(a6PilotScope(capacity.scope).campaignPrefix)) {
      fail("ACQUISITION_RESERVATION_ATTRIBUTION_INVALID", "general transport cannot claim programme privilege");
    }
    if (state.nonProgrammeStarts >= state.generalCeiling) {
      fail("ACQUISITION_RESERVATION_HELD", "103 starts reserved for approved freshness programme and safety reserve");
    }
  }
}

export function admitGeneralFreshnessReservation(ledgerPath, records, campaign) {
  if (ledgerPath !== A6_FRESHNESS_CAPACITY.ledgerPath) return;
  admitFreshnessReservation({ ledgerPath, bytes: fs.readFileSync(ledgerPath), records, campaign });
}

// New ceilings are selected only by a structurally bound owning record; live callers still
// require recorded adoption, exact complete history and the original locked admission.
export function prospectiveReservationState(bytes, records, window) {
  const state = freshnessReservationState(bytes, records), capacity = a6WindowCapacity(window);
  return Object.freeze({ ...state, globalCeiling: capacity.globalCeiling,
    generalCeiling: capacity.globalCeiling - capacity.reservationStarts });
}
