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
import { C326_CONSUMED_DIAGNOSTIC, C327_FABFITFUN_REDIRECT, C327_SOURCE_DECISION, C327_SOURCE_SCHEMA,
  canonicalC327FabFitFunRedirect, partialSourceCapacity, partialSourceTransport, validatePartialSourceSuccessor,
} from "./acquisition-c323-source-successor-policy.mjs";
import { createProspectiveIntegrationCaptureUnder } from "./acquisition-grant-ledger.mjs";
import { inspectC265FinitePilotAccounting } from "./acquisition-prospective-integration.mjs";
import { prospectiveWindowPolicySha256, validateProspectiveWindowTransportHop } from "./acquisition-prospective-transport-policy.mjs";
import { validateProspectiveWindowRecords } from "./acquisition-prospective-window.mjs";
import { refreshTestCancellationObservations } from "./prospective-cancellation-refresh.mjs";
import { finitePilotWindowsForTest } from "./test-helpers/finite-pilot-window-fixture.mjs";

const proof = process.env.CATALYST_C327_PRIVATE_FIXTURE;
const target = C327_FABFITFUN_REDIRECT.initialUrl;
const sha = bytes => createHash("sha256").update(bytes).digest("hex");

test("an unrelated, alternate-port, malformed or wrong-status FabFitFun redirect is inadmissible", () => {
  const input = { ordinal: 1, method: "HEAD", status: 301, location: "https://fabfitfun.com/wrong" };
  for (const change of [{}, { ordinal: 2 }, { method: "GET" }, { status: 302 },
    { location: "https://fabfitfun.com:444/wrong" }, { location: "https://fabfitfun.com/wr ong" },
    { location: "https://fabfitfun.com/wrong?" }, { location: "https://fabfitfun.com/wrong#" },
    { location: "https://fabfitfun.com@other.example/wrong" }])
    assert.equal(canonicalC327FabFitFunRedirect({ ...input, ...change }), null);
});

function fixture() {
  const full = JSON.parse(fs.readFileSync(path.join(proof, "C326-EXACT-POPULATED-SOURCE-ADOPTION.json")));
  const { diagnosticPolicySha256: _diagnostic, ...shape } = full.records.at(-1);
  const prior = C326_CONSUMED_DIAGNOSTIC, capacity = partialSourceCapacity({ schemaVersion: C327_SOURCE_SCHEMA });
  const partialPlan = JSON.parse(fs.readFileSync(path.join(proof, "C327-EXACT-HELD-REMAINDER-PLAN.json")));
  const record = { ...shape, schemaVersion: C327_SOURCE_SCHEMA,
    windowId: "approved-prospective-freshness-window-C327-TEST", approvalDecision: C327_SOURCE_DECISION,
    approvalReference: "TEST only, no human or execution authorization.", approvalReceiptSha256: "d".repeat(64),
    approvedAt: "2026-11-21T22:17:00.000Z", effectiveFrom: "2026-11-21T22:17:00.000Z", expiresAt: "2026-11-22T02:17:00.000Z",
    baselineStarts: prior.starts, baselineLines: prior.starts, baselineSha256: prior.ledgerSha256,
    operatingCeilingBefore: 1431, operatingCeiling: capacity.operatingCeiling, globalCeiling: capacity.globalCeiling,
    capacityPolicySha256: hashCatalogValueSync(capacity), phaseMaxima: { ...shape.phaseMaxima, integration: 191 },
    refreshPredecessor: { windowId: prior.windowId, recordSha256: prior.recordSha256,
      journalPrefixBytes: prior.journalBytes, journalPrefixSha256: prior.journalSha256 }, partialPlan,
  };
  record.transportPolicySha256 = hashCatalogValueSync(partialSourceTransport(record));
  const records = [...full.records, record], live = shape.ledgerPath, liveJournal = live + ".prospective-integration-attempts.jsonl";
  const ledgerPrefix = fs.readFileSync(live).subarray(0, prior.ledgerBytes);
  const journalPrefix = fs.readFileSync(liveJournal).subarray(0, prior.journalBytes);
  assert.equal(sha(ledgerPrefix), prior.ledgerSha256);
  assert.equal(sha(journalPrefix), prior.journalSha256);
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "prospective-integration-TEST-C327-")));
  fs.chmodSync(root, 0o700);
  onTestFinished(() => { vi.restoreAllMocks(); fs.rmSync(root, { recursive: true }); });
  const ledger = path.join(root, "TEST-acquisition-ledger.jsonl"), journal = path.join(root, "TEST-integration-attempts.jsonl");
  fs.writeFileSync(ledger, ledgerPrefix, { flag: "wx", mode: 0o600 });
  fs.writeFileSync(journal, journalPrefix, { flag: "wx", mode: 0o600 });
  for (const suffix of [".max-location-private.json", ".alltrails-get-location-private.json", ".barkbox-location-private.json",
    ".microsoft-get-location-private.json", ".microsoft-fifth-redirect-private.json", ".fabfitfun-head-location-private.json"])
    fs.writeFileSync(journal + suffix, fs.readFileSync(liveJournal + suffix), { flag: "wx", mode: 0o600 });
  for (const [name, from] of [["TEST-catalog.json", "public/data/catalog.json"], ["TEST-surface-contract.json", "catalog/surface-contract.json"],
    ["TEST-cancellation-observations.json", "catalog/evidence/cancellation-link-observations.json"]])
    fs.writeFileSync(path.join(root, name), fs.readFileSync(from), { flag: "wx", mode: 0o600 });
  const receipt = JSON.parse(fs.readFileSync(journal + ".fabfitfun-head-location-private.json"));
  const terminal = Buffer.from(receipt.rawLocationBase64, "base64").toString("ascii");
  let at = Date.parse("2026-11-21T22:18:00.000Z");
  const calls = [];
  function respond(status, location, secondStatus = 200) {
    vi.spyOn(dns.promises, "lookup").mockResolvedValue([{ address: "8.8.8.8", family: 4 }]);
    vi.spyOn(https, "request").mockImplementation((url, options, callback) => {
      const index = calls.length;
      calls.push({ host: new URL(url).hostname, method: options.method, auth: Boolean(options.headers?.authorization) });
      const req = new EventEmitter();
      req.end = () => queueMicrotask(() => callback({ statusCode: index === 0 ? status : index === 1 ? secondStatus : 200,
        headers: location && index < 2 ? { location } : {}, destroy() {} }));
      return req;
    });
  }
  return { root, ledger, journal, records, record, calls, terminal, respond, ledgerPrefix, journalPrefix,
    artifact: path.join(root, "TEST-cancellation-observations.json"), clock: () => at, wait: async ms => { at += ms; } };
}

test.skipIf(!proof)("C327 bounds historical scope, exact HTTPS path, date and reservation", () => {
  const f = fixture(), r = validatePartialSourceSuccessor(f.record);
  assert.equal(validateProspectiveWindowRecords(f.records).length, 18);
  assert.throws(() => validateProspectiveWindowRecords([...f.records.slice(0, 16), r]));
  assert.throws(() => validatePartialSourceSuccessor({ ...r, globalCeiling: 1758 }));
  assert.throws(() => validatePartialSourceSuccessor({ ...r, partialPlan: { ...r.partialPlan, targets: r.partialPlan.targets.slice(1) } }));
  const input = { ordinal: 1, method: "HEAD", status: 301, location: f.terminal };
  const exact = canonicalC327FabFitFunRedirect(input);
  assert(exact && !exact.includes(":443") && !exact.includes("?"));
  assert.equal(canonicalC327FabFitFunRedirect({ ...input, location: exact }), exact);
  assert.equal(canonicalC327FabFitFunRedirect({ ...input, location: exact + "?x=private" }), null);
  const hop = { phase: "integration", initialUrl: target, method: "HEAD", ordinal: 2, url: exact };
  assert.equal(validateProspectiveWindowTransportHop(r, hop).maximumStarts, 2);
  assert.throws(() => validateProspectiveWindowTransportHop(r, { ...hop, ordinal: 3 }));
  assert.throws(() => validateProspectiveWindowTransportHop(r, { ...hop, url: exact + "?" }));
});

test.skipIf(!proof)("C327 refuses foreign first target and direct healthy FabFitFun settles with one HEAD", async () => {
  const f = fixture();
  f.respond(200, null);
  const common = { root: f.root, records: f.records, clock: f.clock, wait: f.wait };
  const other = await createProspectiveIntegrationCaptureUnder({ ...common, initialUrl: f.record.partialPlan.targets[1].initialUrl });
  await assert.rejects(other.run(), /FabFitFun terminal settlement first/);
  assert.equal(f.calls.length, 0);
  const out = await (await createProspectiveIntegrationCaptureUnder({ ...common, initialUrl: target })).run();
  assert.equal(out.startsAdmitted, 1);
  assert.equal(out.status, 200);
});

test.skipIf(!proof).each([302, 429, 307])("C327 unsupported redirect or rate-limit status %i stays held", async status => {
  const f = fixture(), original = fs.readFileSync(f.artifact);
  const first = status === 307 ? 301 : status;
  f.respond(first, f.terminal, status);
  await assert.rejects(refreshTestCancellationObservations({ root: f.root, records: f.records, clock: f.clock, wait: f.wait }),
    /stopped or response provenance/);
  assert.equal(f.calls.length, status === 307 ? 2 : 1);
  assert(fs.readFileSync(f.artifact).equals(original));
  assert(fs.readFileSync(f.journal).subarray(f.journalPrefix.length).toString().includes('"type":"STOP"'));
});

test.skipIf(!proof)("C327 retains 30 settled clocks, acquires 107 synthetic observations and verifies the finite union", async () => {
  const f = fixture();
  f.respond(301, f.terminal);
  const result = await refreshTestCancellationObservations({ root: f.root, records: f.records, clock: f.clock, wait: f.wait });
  assert.equal(result.acquisitionMode, "TEST_ONLY");
  assert.equal(result.proof.targetCount, 137);
  assert.equal(result.proof.retainedCount, 30);
  assert.equal(result.proof.refreshedCount, 107);
  assert.equal(result.proof.sourceStarts, 108);
  assert.equal(f.calls.length, 108);
  assert.deepEqual(f.calls.slice(0, 2), [{ host: "legal.fabfitfun.com", method: "HEAD", auth: false },
    { host: "fabfitfun.com", method: "HEAD", auth: false }]);
  const rows = JSON.parse(fs.readFileSync(f.artifact)).observations;
  const retained = JSON.parse(fs.readFileSync(path.join(proof, "C325-RETAINED-AND-UNTOUCHED-SOURCE-PROJECTION.json"))).latestHealthy;
  for (const entry of retained) {
    const row = rows.find(item => sha(item.url) === entry.initialUrlSha256);
    assert.equal(row?.observedAt, entry.observedAt);
  }
  assert.equal(rows.find(row => row.url === target).finalUrl, null);
  assert.equal(rows.find(row => row.url === "https://account.adobe.com/plans").observedAt, "2026-11-20T20:16:56.954Z");
  assert.equal(rows.find(row => row.url === "https://account.grammarly.com/subscription").observedAt, "2026-11-20T20:17:13.797Z");
  const basis = result.proof.sourceBasis, cap = a6C265RenewedFiniteCapacity(basis);
  assert.equal(basis.maximumSourceStarts, 253);
  assert.equal(cap.operatingCeiling, 1676);
  assert.equal(cap.globalCeiling, 1759);
  const prefix = { baselineStarts: basis.starts, baselineLines: basis.starts, baselineSha256: basis.ledgerSha256 };
  const firstDay = Date.parse("2026-11-24T05:00:00.000Z");
  const dates = Array.from({ length: 8 }, (_, i) => new Date(firstDay + i * 86_400_000).toISOString());
  const first = { ...finitePilotWindowsForTest({ ...prefix, starts: dates })[0], ...prefix, schemaVersion: 15,
    approvalDecision: A6_C265_RENEWED_FINITE_PILOT_DECISION, sourceBasis: basis, sourceRecordSha256: basis.recordSha256,
    capacityPolicySha256: hashCatalogValueSync(cap), operatingCeilingBefore: cap.operatingCeiling,
    operatingCeiling: basis.starts + 56, globalCeiling: cap.globalCeiling };
  first.transportPolicySha256 = prospectiveWindowPolicySha256(first);
  const programme = [...f.records, ...a6FinitePilotProgrammeWindows(first)];
  const check = inspectC265FinitePilotAccounting(programme, fs.readFileSync(f.ledger), f.journal);
  assert.equal(check.sourceStarts, 1537);
  assert.equal(check.programmeStarts, 0);
  assert(!check.pending && !check.stopped && check.unsettledClaims === 0);
}, 240000);
