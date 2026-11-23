import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import dns from "node:dns";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import https from "node:https";
import os from "node:os";
import path from "node:path";
import { onTestFinished, test, vi } from "vitest";
import { a6C265RenewedFiniteCapacity, a6FinitePilotProgrammeWindows, A6_C265_RENEWED_FINITE_PILOT_DECISION }
  from "../shared/a6FreshnessCapacity.js";
import { hashCatalogValueSync } from "../shared/catalogValueHash.js";
import { C327_CONSUMED_SOURCE_STOP, C328_SOURCE_DECISION, C328_SOURCE_SCHEMA,
  partialSourceCapacity, partialSourceTransport, validatePartialSourceSuccessor } from "./acquisition-c323-source-successor-policy.mjs";
import { C263_EXCLUDED_429_HOSTS, C263_SETTLED_429_URL } from "./acquisition-cancellation-completion-policy.mjs";
import { inspectC265FinitePilotAccounting } from "./acquisition-prospective-integration.mjs";
import { prospectiveWindowPolicySha256, validateProspectiveWindowTransportHop } from "./acquisition-prospective-transport-policy.mjs";
import { validateProspectiveWindowRecords } from "./acquisition-prospective-window.mjs";
import { refreshTestCancellationObservations } from "./prospective-cancellation-refresh.mjs";
import { finitePilotWindowsForTest } from "./test-helpers/finite-pilot-window-fixture.mjs";

const evidence = process.env.CATALYST_C328_PRIVATE_FIXTURE;
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const prior = C327_CONSUMED_SOURCE_STOP;

function fixture() {
  const historic = JSON.parse(fs.readFileSync(path.join(evidence, "C327-EXACT-POPULATED-SOURCE-ADOPTION.json"))).records;
  const shape = historic.at(-1);
  const partialPlan = JSON.parse(fs.readFileSync(path.join(evidence, "C328-EXACT-UNTOUCHED-64-HELD-MANIFEST.json")));
  const capacity = partialSourceCapacity({ schemaVersion: C328_SOURCE_SCHEMA });
  const record = { ...shape, schemaVersion: C328_SOURCE_SCHEMA,
    windowId: "approved-prospective-freshness-window-C328-TEST", approvalDecision: C328_SOURCE_DECISION,
    approvalReference: "TEST only. No execution authorization.", approvalReceiptSha256: "c".repeat(64),
    approvedAt: "2026-11-23T02:00:00.000Z", effectiveFrom: "2026-11-23T02:00:00.000Z", expiresAt: "2026-11-23T06:00:00.000Z",
    baselineStarts: prior.starts, baselineLines: prior.starts, baselineSha256: prior.ledgerSha256,
    operatingCeiling: capacity.operatingCeiling, globalCeiling: capacity.globalCeiling,
    capacityPolicySha256: hashCatalogValueSync(capacity), phaseMaxima: { ...shape.phaseMaxima, integration: 116 },
    refreshPredecessor: { windowId: prior.windowId, recordSha256: prior.recordSha256,
      journalPrefixBytes: prior.journalBytes, journalPrefixSha256: prior.journalSha256 }, partialPlan,
  };
  record.transportPolicySha256 = hashCatalogValueSync(partialSourceTransport(record));
  const records = [...historic, record], historyJournal = shape.ledgerPath + ".prospective-integration-attempts.jsonl";
  const ledgerPrefix = fs.readFileSync(shape.ledgerPath).subarray(0, prior.ledgerBytes);
  const journalPrefix = fs.readFileSync(historyJournal).subarray(0, prior.journalBytes);
  assert.equal(sha(ledgerPrefix), prior.ledgerSha256);
  assert.equal(sha(journalPrefix), prior.journalSha256);
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "prospective-integration-TEST-C328-")));
  onTestFinished(() => { vi.restoreAllMocks(); fs.rmSync(root, { recursive: true }); });
  const ledger = path.join(root, "TEST-acquisition-ledger.jsonl"), journal = path.join(root, "TEST-integration-attempts.jsonl");
  const artifact = path.join(root, "TEST-cancellation-observations.json");
  const write = (file, bytes) => fs.writeFileSync(file, bytes, { flag: "wx", mode: 0o600 });
  write(ledger, ledgerPrefix);
  write(journal, journalPrefix);
  for (const suffix of [".max-location-private.json", ".alltrails-get-location-private.json", ".barkbox-location-private.json",
    ".microsoft-get-location-private.json", ".microsoft-fifth-redirect-private.json", ".fabfitfun-head-location-private.json"])
    write(journal + suffix, fs.readFileSync(historyJournal + suffix));
  for (const [name, source] of [["TEST-catalog.json", "public/data/catalog.json"], ["TEST-surface-contract.json", "catalog/surface-contract.json"],
    ["TEST-cancellation-observations.json", "catalog/evidence/cancellation-link-observations.json"]])
    write(path.join(root, name), fs.readFileSync(source));
  let at = Date.parse("2026-11-23T02:01:00.000Z");
  const calls = [];
  function respond(firstStatus, location) {
    vi.spyOn(dns.promises, "lookup").mockResolvedValue([{ address: "8.8.8.8", family: 4 }]);
    vi.spyOn(https, "request").mockImplementation((url, options, callback) => {
      calls.push({ url: new URL(url).toString(), method: options.method });
      const req = new EventEmitter();
      req.end = () => queueMicrotask(() => callback({ statusCode: calls.length === 1 ? firstStatus : 200,
        headers: calls.length === 1 && location ? { location } : {}, destroy() {} }));
      return req;
    });
  }
  return { ledger, journal, record, records, calls, artifact, ledgerPrefix, journalPrefix, respond,
    input: { root, records, clock: () => at, wait: async ms => { at += ms; } } };
}

test.skipIf(!evidence)("C328 binds the exact prior window, caps and excluded hosts", () => {
  const { records, record } = fixture();
  assert.equal(validateProspectiveWindowRecords(records).length, 19);
  assert.throws(() => validateProspectiveWindowRecords([...records.slice(0, 17), record]));
  assert.throws(() => validatePartialSourceSuccessor({ ...record, effectiveFrom: "2026-11-22T01:00:00.000Z" }));
  assert.throws(() => validatePartialSourceSuccessor({ ...record, phaseMaxima: { ...record.phaseMaxima, integration: 117 } }));
  assert.throws(() => validatePartialSourceSuccessor({ ...record, partialPlan: { ...record.partialPlan, requiredThrough: "2026-11-28T15:00:00.000Z" } }));
  const t = record.partialPlan.targets[0];
  for (const host of C263_EXCLUDED_429_HOSTS) {
    assert.throws(() => validateProspectiveWindowTransportHop(record, {
      phase: "integration", initialUrl: t.initialUrl, method: t.method, ordinal: 2, url: "https://" + host + "/",
    }));
  }
});

test.skipIf(!evidence)("C328 refuses an altered predecessor STOP before dispatch", async () => {
  const f = fixture();
  f.respond(200);
  const changed = f.journalPrefix.toString("utf8").replace(/"status":429(?=[^\n]*\n[^\n]*$)/u, '"status":409');
  assert.notEqual(sha(changed), sha(f.journalPrefix));
  fs.writeFileSync(f.journal, changed);
  await assert.rejects(refreshTestCancellationObservations(f.input));
  assert.equal(f.calls.length, 0);
  assert(fs.readFileSync(f.ledger).equals(f.ledgerPrefix));
});

test.skipIf(!evidence).each([[429, undefined], [302, "https://www.bodi.com/"]])(
  "C328 fresh %i stop or prohibited redirect is durable and cannot be replayed", async (status, location) => {
    const f = fixture(), original = fs.readFileSync(f.artifact);
    f.respond(status, location);
    await assert.rejects(refreshTestCancellationObservations(f.input), /stopped or response provenance/);
    assert.equal(f.calls.length, 1);
    assert(fs.readFileSync(f.artifact).equals(original));
    assert(fs.readFileSync(f.journal).subarray(f.journalPrefix.length).toString().includes('"type":"STOP"'));
    await assert.rejects(refreshTestCancellationObservations(f.input));
    assert.equal(f.calls.length, 1);
  }
);

test.skipIf(!evidence)("C328 qualifies the strict 137 and finite accounting using only the untouched 64 TEST calls", async () => {
  const f = fixture();
  f.respond(200);
  const result = await refreshTestCancellationObservations(f.input);
  assert.equal(result.acquisitionMode, "TEST_ONLY");
  const { proof } = result;
  assert.equal(proof.targetCount, 137);
  assert.equal(proof.retainedCount, 73);
  assert.equal(proof.refreshedCount, 64);
  assert.equal(proof.sourceStarts, 64);
  assert.deepEqual(f.calls, f.record.partialPlan.targets.map(({ initialUrl, method }) => ({ url: initialUrl, method })));
  const rows = JSON.parse(fs.readFileSync(f.artifact)).observations;
  const limited = rows.find(row => row.url === C263_SETTLED_429_URL);
  assert.equal(limited.observedAt, prior.terminalAt);
  assert.equal(limited.httpStatus, 429);
  assert.equal(limited.reachability, "ACCESS_RESTRICTED");
  assert.equal(limited.cancellationFlowProof, "NOT_REVIEWED");
  assert.equal(limited.finalUrl, null);
  assert.match(limited.privateProvenanceSha256, /^[a-f0-9]{64}$/u);
  assert.equal(rows.find(row => row.url === "https://legal.fabfitfun.com/").finalUrl, null);
  assert.equal(rows.find(row => row.url === "https://account.adobe.com/plans").observedAt, "2026-11-20T20:16:56.954Z");
  const basis = proof.sourceBasis, cap = a6C265RenewedFiniteCapacity(basis);
  assert.equal(basis.maximumSourceStarts, 253);
  assert.equal(basis.journalRequests, 684);
  assert.equal(cap.operatingCeiling, 1676);
  assert.equal(cap.globalCeiling, 1759);
  const prefix = { baselineStarts: basis.starts, baselineLines: basis.starts, baselineSha256: basis.ledgerSha256 };
  const starts = Array.from({ length: 8 }, (_, i) => new Date(Date.parse("2026-11-24T05:00:00.000Z") + i * 86_400_000).toISOString());
  const first = { ...finitePilotWindowsForTest({ ...prefix, starts })[0], ...prefix, schemaVersion: 15,
    approvalDecision: A6_C265_RENEWED_FINITE_PILOT_DECISION, sourceBasis: basis, sourceRecordSha256: basis.recordSha256,
    capacityPolicySha256: hashCatalogValueSync(cap), operatingCeilingBefore: cap.operatingCeiling,
    operatingCeiling: basis.starts + 56, globalCeiling: cap.globalCeiling };
  first.transportPolicySha256 = prospectiveWindowPolicySha256(first);
  const check = inspectC265FinitePilotAccounting([...f.records, ...a6FinitePilotProgrammeWindows(first)], fs.readFileSync(f.ledger), f.journal);
  assert.equal(check.sourceStarts, 1568);
  assert.equal(check.programmeStarts, 0);
  assert(!check.pending && !check.stopped && check.unsettledClaims === 0);
}, 180000);
