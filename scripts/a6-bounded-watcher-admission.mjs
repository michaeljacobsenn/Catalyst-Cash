import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { APPROVED_ACQUISITION_LEDGER, grantLapseWitnessFileFor, resolveApprovedLedgerGrant, validateApprovedLedgerBaseline } from "./acquisition-approved-extension.mjs";
import { admitA6PilotStart } from "../shared/a6PilotAllocation.js";
import { a6PilotScope, a6PilotScopeCampaign } from "../shared/a6PilotScopes.js";

import { admitFreshnessReservation, resolveFreshnessLedgerGrant } from "./acquisition-freshness-reservation.mjs";

const PILOT_PREFIX = "approved-option-b-supervised-pilot-20260912-group-";
const PILOT_BASELINE_HASH = "7595f1ca65b4f5dbbc4b2576e4810d4e0146f2b634264f5e70f1471efcf87525";
const digest = bytes => crypto.createHash("sha256").update(bytes).digest("hex");

/**
 * Bounded-pilot admission is kept apart from general transport accounting so the
 * signed allocation and approved-ledger identity remain auditable at their real
 * durable START boundary. Dependencies remain supplied by the owning ledger.
 */
export function createBoundedWatcherAdmission({ canonicalLedgerPath, withLedgerLock, readAcquisitionLedger,
  appendRecord, validateRecord, fail, startType, resolveGrant = resolveApprovedLedgerGrant }) {
  function pilotLedgerBytes(resolved, qualification) {
    if (resolved !== APPROVED_ACQUISITION_LEDGER && !(qualification === true
      && resolved.startsWith(fs.realpathSync(os.tmpdir()) + path.sep)
      && resolved.split(path.sep).some(part => part.startsWith("bounded-offline-")))) {
      throw fail("ACQUISITION_PILOT_LEDGER_UNAUTHORIZED", "bounded ledger must be the approved ledger or an isolated offline qualification copy");
    }
    const stat = fs.lstatSync(resolved);
    if (!stat.isFile() || stat.nlink !== 1) throw fail("ACQUISITION_LEDGER_IDENTITY_UNRESOLVED", "regular single-link ledger required");
    const bytes = fs.readFileSync(resolved);
    validateApprovedLedgerBaseline(bytes);
    let end = 0;
    for (let i = 0; i < 429; i += 1) { end = bytes.indexOf(10, end) + 1; if (!end) throw fail("ACQUISITION_GRANT_CONTINUITY_FAILED", "pilot baseline missing"); }
    if (digest(bytes.subarray(0, end)) !== PILOT_BASELINE_HASH) throw fail("ACQUISITION_GRANT_CONTINUITY_FAILED", "429-start pilot prefix differs");
    return { bytes, stat };
  }

  function admitBoundedWatcherStart({ ledgerPath, groupIndex, request, qualification = false, identity, allocation = null, scope } = {}) {
    const resolved = canonicalLedgerPath(ledgerPath);
    // The authority's named scope decides the group range and the campaign namespace; there is no default scope.
    const pilotScope = a6PilotScope(scope);
    if (!pilotScope || a6PilotScopeCampaign(scope, groupIndex) === null
      || !request || !/^[a-f0-9-]{36}$/.test(request.requestId || "")
      || !/^[a-f0-9]{64}$/.test(request.manifestDigest || "")
      || !/^[a-f0-9]{40}$/.test(request.appSnapshotCommit || "")
      || typeof request.sourceId !== "string" || !request.sourceId
      || typeof request.attemptId !== "string" || !request.attemptId
      || new URL(request.url).protocol !== "https:") throw fail("ACQUISITION_PILOT_INPUT_INVALID", "exact dispatch identity required");
    if (!allocation && !qualification) throw fail("ACQUISITION_ALLOCATION_REQUIRED", "signed allocation is required for supervised dispatch");
    return withLedgerLock(resolved, () => {
      const { bytes, stat } = pilotLedgerBytes(resolved, qualification);
      if (identity && (identity.dev !== stat.dev || identity.ino !== stat.ino)) throw fail("ACQUISITION_LEDGER_IDENTITY_UNRESOLVED", "ledger replaced since authority validation");
      const committed = readAcquisitionLedger(resolved);
      if (committed.malformed) throw fail("ACQUISITION_ACCOUNTING_UNREADABLE", "torn or malformed ledger; dispatch refused");
      // The grant in force, resolved from these same bytes, bounds every scoped start whatever the
      // signed allocation says. The allocation pins a ceiling at issuance; the grant can lapse
      // after it, and a lapsed grant must close scoped admission exactly as it closes transport
      // admission. Before this, the scoped path never asked which grant was in force at all.
      const grant = allocation?.schemaVersion === 3
        ? resolveFreshnessLedgerGrant(bytes, { ledgerPath: resolved })
        : resolveGrant(bytes, { lapseWitnessFile: grantLapseWitnessFileFor(resolved) });
      if (committed.starts >= grant.ceilings.requestStarts) {
        throw fail("ACQUISITION_CEILING_REACHED", `grant ${grant.grantId} ceiling of ${grant.ceilings.requestStarts} request starts is exhausted`);
      }
      const campaign = a6PilotScopeCampaign(scope, groupIndex);
      const pilot = committed.records.filter(record => record.type === startType && record.campaign.startsWith(pilotScope.campaignPrefix));
      const groupStarts = pilot.filter(record => record.campaign === campaign).length;
      if (allocation) {
        let prefixEnd = 0;
        for (let index = 0; index < allocation.ledgerPrefixRecords; index += 1) {
          prefixEnd = bytes.indexOf(10, prefixEnd) + 1;
          if (!prefixEnd) throw fail("ACQUISITION_ACCOUNTING_UNREADABLE", "allocation prefix is unavailable");
        }
        try {
          admitA6PilotStart(allocation, { globalStarts: committed.starts, pilotStarts: pilot.length, groupIndex, groupStarts,
            ledgerPrefixSha256: digest(bytes.subarray(0, prefixEnd)) });
        } catch (error) {
          throw fail("ACQUISITION_ALLOCATION_INVALID", String(error?.message || "allocation validation failed"));
        }
      } else {
        if (pilot.length >= 5 * pilotScope.recordIds.length) throw fail("ACQUISITION_PILOT_CEILING_REACHED", "pilot starts exhausted");
        if (groupStarts >= 5) throw fail("ACQUISITION_SOURCE_CEILING_REACHED", "source cumulative five starts exhausted");
      }
      admitFreshnessReservation({ ledgerPath: resolved, bytes, records: committed.records, campaign,
        programme: allocation?.schemaVersion === 3 ? { allocation, scope, groupIndex, request, qualification } : null });
      const bindingBytes = Buffer.from(JSON.stringify(request));
      const record = { type: startType, at: new Date().toISOString(), campaign,
        host: new URL(request.url).hostname, transport: "watcher-pinned-https:" + digest(bindingBytes) };
      const recordBytes = Buffer.from(JSON.stringify(record) + "\n");
      const ownerPath = path.join(resolved + ".lock", "owner.json");
      const owner = JSON.parse(fs.readFileSync(ownerPath));
      const pending = { ...owner, pending: { offset: bytes.length, prefixHash: digest(bytes), recordBase64: recordBytes.toString("base64") } };
      const fd = fs.openSync(ownerPath, "w");
      try { fs.writeFileSync(fd, JSON.stringify(pending)); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
      const lockFd = fs.openSync(resolved + ".lock", "r");
      try { fs.fsyncSync(lockFd); } finally { fs.closeSync(lockFd); }
      appendRecord(resolved, record);
      return { ledgerPath: resolved, offset: bytes.length, recordHash: digest(recordBytes), request: structuredClone(request) };
    }, { retainOnFailure: true });
  }

  function recoverBoundedWatcherAppend({ ledgerPath, ownerToken, qualification = false } = {}) {
    const resolved = canonicalLedgerPath(ledgerPath);
    pilotLedgerBytes(resolved, qualification);
    const ownerPath = path.join(resolved + ".lock", "owner.json");
    const owner = JSON.parse(fs.readFileSync(ownerPath));
    if (owner.token !== ownerToken || !owner.pending) throw fail("ACQUISITION_RECOVERY_REFUSED", "exact abandoned lock owner and pending append required");
    if (!qualification) throw fail("ACQUISITION_RECOVERY_AUTHORITY_REQUIRED", "operational recovery requires separately authorized protected repair; this private API qualifies disposable recovery only");
    try { process.kill(owner.pid, 0); throw fail("ACQUISITION_RECOVERY_LIVE_WRITER", "LIVE_WRITER: recovery cannot race the admission owner"); }
    catch (error) { if (error.code !== "ESRCH") throw error; }
    const claim = path.join(resolved + ".lock", "recovery");
    try { fs.mkdirSync(claim); } catch { throw fail("ACQUISITION_RECOVERY_REFUSED", "another recovery holds the original lock"); }
    if (JSON.parse(fs.readFileSync(ownerPath)).token !== ownerToken) throw fail("ACQUISITION_RECOVERY_REFUSED", "original lock changed");
    const bytes = fs.readFileSync(resolved), pending = owner.pending;
    const record = Buffer.from(pending.recordBase64, "base64");
    if (!Number.isSafeInteger(pending.offset) || digest(bytes.subarray(0, pending.offset)) !== pending.prefixHash
      || !record.toString().endsWith("\n") || validateRecord(JSON.parse(record)) === null
      || bytes.length < pending.offset || bytes.length > pending.offset + record.length
      || !bytes.subarray(pending.offset).equals(record.subarray(0, bytes.length - pending.offset))) {
      throw fail("ACQUISITION_RECOVERY_REFUSED", "pending bytes do not exactly extend retained ledger");
    }
    const fd = fs.openSync(resolved, "a");
    try {
      const suffix = record.subarray(bytes.length - pending.offset);
      let offset = 0;
      while (offset < suffix.length) { const written = fs.writeSync(fd, suffix, offset, suffix.length - offset); if (!written) throw fail("ACQUISITION_RECOVERY_REFUSED", "write made no progress"); offset += written; }
      fs.fsyncSync(fd);
    } finally { fs.closeSync(fd); }
    if (JSON.parse(fs.readFileSync(ownerPath)).token !== ownerToken) throw fail("ACQUISITION_RECOVERY_REFUSED", "lock owner changed");
    fs.rmSync(resolved + ".lock", { recursive: true });
    return { consumed: true, transportResumed: false, offset: pending.offset, recordHash: digest(record) };
  }

  function safeAcquisitionLedgerAggregate(ledgerPath, { readAt = new Date().toISOString() } = {}) {
    const resolved = canonicalLedgerPath(ledgerPath);
    const bytes = fs.readFileSync(resolved);
    const ledger = readAcquisitionLedger(resolved);
    const tenPerGroupStarts = Array(10).fill(0);
    let pilotPrefixStarts = 0;
    for (const record of ledger.records) {
      if (record.type !== startType || typeof record.campaign !== "string" || !record.campaign.startsWith(PILOT_PREFIX)) continue;
      const group = record.campaign.slice(PILOT_PREFIX.length);
      if (/^[0-9]$/.test(group)) { pilotPrefixStarts += 1; tenPerGroupStarts[Number(group)] += 1; }
    }
    return Object.freeze({ asOf: fs.statSync(resolved).mtime.toISOString(), readAt, ledgerSha256: digest(bytes),
      totalStarts: ledger.starts, pilotPrefixStarts, tenPerGroupStarts, malformed: ledger.malformed });
  }

  return Object.freeze({ admitBoundedWatcherStart, recoverBoundedWatcherAppend, safeAcquisitionLedgerAggregate });
}
