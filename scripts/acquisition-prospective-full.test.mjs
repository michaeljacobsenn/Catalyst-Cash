// Original FULL entry, immutable receipts and unchanged native intake; fixed local TEST inputs only.
import dns from "node:dns";
import fs from "node:fs";
import https from "node:https";
import os from "node:os";
import path from "node:path";
import { EventEmitter } from "node:events";
import { spawnSync } from "node:child_process";
import { PassThrough } from "node:stream";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createProspectiveFullCapture, createProspectiveFullCaptureUnder, createProspectiveIntegrationCaptureUnder,
  readAcquisitionLedger } from "./acquisition-grant-ledger.mjs";
import { RECORDED_PROSPECTIVE_FULL_ADOPTIONS } from "./acquisition-prospective-full.mjs";
import { PROSPECTIVE_TRANSPORT_POLICY_SHA256 } from "./acquisition-prospective-transport-policy.mjs";
import { A6_FRESHNESS_CAPACITY, A6_PROSPECTIVE_WINDOW_DESIGN, A6_PROSPECTIVE_WINDOW_RECORD_TYPE,
  A6_PROSPECTIVE_WINDOW_DECISION } from "../shared/a6FreshnessCapacity.js";
import { createDisposableNativeRewards, prepareDisposableNativeRegistry, disposableAnchorAssemblyInputs,
  disposableRecordJudgeSigner } from "./test-helpers/disposable-native-rewards.mjs";
import { buildCurrentPilotTestPlan } from "./test-helpers/current-pilot-test-cohort.mjs";
import { layGovernedRegistrationBase } from "./test-helpers/governed-pilot-release.mjs";
import { assemblePilotAnchorFromPublishedAttempt } from "./freshness-pilot-anchor-build.mjs";
import { intakeAuthenticatedNativeRewardsRelease, verifyAcceptedNativeRuntimeRoot } from "./rewards-native-record-consumer-compiler.mjs";
const baseline = fs.readFileSync(new URL("./test-fixtures/approved-ledger-prefix-884.jsonl", import.meta.url));
const paypal = "https://www.paypal.com/us/digital-wallet/manage-money/paypal-cashback-mastercard";
const onepay = "https://www.onepay.com/credit-card";
const selected = ["rewards-card:paypal-cashback-mastercard", "rewards-card:onepay-cashrewards-world-mastercard"];
const page = name => Buffer.from(JSON.parse(fs.readFileSync(new URL("./test-fixtures/retained-evidence/" + name, import.meta.url))).captures[0].bodyBase64, "base64");
const registrationPages = Object.fromEntries(selected.map((id, index) => [id, page(index ? "onepay-cashrewards-diagnostic-v2-round-1-3.json" : "paypal-cashback-diagnostic-v2-round-1-5.json")]));
const realPages = Object.fromEntries(selected.map((id, index) => [id, page(index ? "onepay-cashrewards-diagnostic-v2-round-2-3.json" : "paypal-cashback-diagnostic-v2-round-2-5.json")]));
const pins = JSON.parse(fs.readFileSync(new URL("./runtime-patches/full-window-run.pins.json", import.meta.url)));
const record = () => ({ schemaVersion: 1, type: A6_PROSPECTIVE_WINDOW_RECORD_TYPE,
  windowId: "approved-prospective-freshness-window-C103-TEST", approvalDecision: A6_PROSPECTIVE_WINDOW_DECISION,
  approvalReference: "TEST ONLY hypothetical metadata, never an approval", approvalReceiptSha256: "a".repeat(64),
  transportPolicySha256: PROSPECTIVE_TRANSPORT_POLICY_SHA256, approvedAt: "2026-10-14T13:00:00.000Z",
  effectiveFrom: "2026-10-14T13:00:00.000Z", expiresAt: "2026-10-15T13:00:00.000Z",
  ledgerPath: A6_FRESHNESS_CAPACITY.ledgerPath, baselineLines: 884, baselineStarts: 884,
  baselineSha256: A6_PROSPECTIVE_WINDOW_DESIGN.baselineSha256, baselineProgrammeStarts: 0,
  sourceIntakeSha256: A6_PROSPECTIVE_WINDOW_DESIGN.sourceIntakeSha256,
  cancellationUrlSetSha256: A6_PROSPECTIVE_WINDOW_DESIGN.cancellationUrlSetSha256,
  operatingCeilingBefore: 913, operatingCeiling: 1133, globalCeiling: 1250, reservationStarts: 103,
  programmeStarts: 72, reserveStarts: 31, scope: A6_FRESHNESS_CAPACITY.scope,
  phaseMaxima: { ...A6_PROSPECTIVE_WINDOW_DESIGN.phaseMaxima, scopedGroups: [2, 2] } });
let root, ledgerPath, journal, time, f, prepared, authority, replies, seen, attempt, publisher, admission, results, now, registering;
const events = () => fs.existsSync(journal) ? fs.readFileSync(journal, "utf8").trim().split("\n").filter(Boolean).map(JSON.parse) : [];
const windowInput = () => ({ root, record: record(), initialUrl: paypal, clock: () => time, wait: async ms => { time += ms; } });
const load = name => import(pathToFileURL(path.join(prepared.runtimeRoot, name)).href);
async function setup({ child = false, ownedFull = false } = {}) {
  now = new Date(Date.now() - 15000).toISOString();
  f = await createDisposableNativeRewards({ now, selected, realPages, registrationPages, parent: root,
    planFactory: ({ hashJson }) => buildCurrentPilotTestPlan({ generatedAt: now, hashJson }),
    sourceOverrides: { [selected[0]]: paypal, [selected[1]]: onepay }, watcherRuntimePackageRootHash: pins.outputRootHash,
    proofSpecRecords: JSON.parse(fs.readFileSync("catalog/pilot-record-proof-spec.json")).records, testReplayVerifier: false });
  const base = await layGovernedRegistrationBase(f, { snapshot: "a".repeat(40), now });
  registering = true;
  const candidate = await f.native("lib/candidate-capture.mjs");
  authority = await prepareDisposableNativeRegistry(f, now, { registrationIngress: ({ source, sourceUrl, registrationPolicyHash }) => {
    const release = base.governance.readGovernedReleaseBundle({ bundleRoot: base.release.bundle,
      bindingReceiptPath: base.release.binding, expectedAppCommit: "a".repeat(40), maxBundleAgeMs: 600000, trustedNow: new Date() });
    base.governance.registerGovernedRelease(f.ledger, release);
    return candidate.captureCandidateSource(f.ledger, source, { role: sourceUrl.role, url: sourceUrl.url, registrationPolicyHash,
      requestScheduler: async (_hostname, operation) => operation() }); } });
  registering = false; seen = [];
  prepared = await createProspectiveFullCaptureUnder({ ...windowInput(), nativeRuntimeRoot: f.runtimeRoot, ownedFull });
  attempt = f.ledger.beginAttempt({ runKind: "FULL", epoch: now.slice(0, 10), sourceIds: f.sources.map(source => source.sourceId) });
  publisher = new f.control.AttemptPublisher(path.join(f.stateRoot, "artifacts"), f.ledger);
  publisher.begin(attempt.attemptId);
  const namespace = path.join(f.stateRoot, "artifacts", "inflight", attempt.attemptId);
  const gate = await load("lib/request-admission.mjs");
  if (!child) admission = gate.createRequestAdmissionControl(namespace, { kind: "FULL", requestLimit: 4 });
}
const observe = (source = f.sources[0], scheduler = null) => admission.source(source.sourceId, () => prepared.observeSource(
  f.ledger, attempt.attemptId, attempt.registryHash, source, scheduler, { get() { throw new Error("TEST cache must never be read"); } }, f.transport.context));
async function publish() {
  for (const surface of f.manifest.surfaces) f.ledger.recordSurfaceCheckpoint(attempt.attemptId, { surfaceId: surface.surfaceId,
    inventoryHash: surface.inventoryHash, adapterVersion: surface.maintenanceAdapter, status: "PASS", completedAt: now,
    evidenceHash: f.control.hashJson(["C103 TEST checkpoint", surface.surfaceId]), discoveredCount: 1 });
  f.ledger.recordCensus(attempt.attemptId, { surfaceContractHash: f.manifest.surfaceContractHash, componentCensusHash: f.manifest.componentCensusHash,
    surfacesDiscovered: 2, componentsDiscovered: 2, unownedSurfaces: 0, unownedComponents: 0,
    evidenceHash: f.control.hashJson("C103 TEST census"), completedAt: now });
  const workPlan = f.ledger.buildWorkPlan({ discoveredSurfaceIds: f.manifest.surfaces.map(surface => surface.surfaceId) });
  const summary = { durationMs: 0, totals: { NEW_BASELINE: results.length, BINDING_MISS: results.reduce((total, result) => total + result.bindingMisses, 0) }, fullCurrent: workPlan.currentness.fullyCurrent, backlogCount: workPlan.events.length };
  publisher.writeArtifact(attempt.attemptId, "work-plan.json", workPlan);
  publisher.writeArtifact(attempt.attemptId, "run-summary.json", summary);
  const journalPath = path.join(f.stateRoot, "artifacts", "inflight", attempt.attemptId, "request-admission.txt");
  publisher.writeArtifact(attempt.attemptId, "request-admission.txt", fs.readFileSync(journalPath, "utf8"), "text/plain");
  f.ledger.commitAttempt(attempt.attemptId, summary); publisher.publish(attempt.attemptId);
}
beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "prospective-integration-TEST-")));
  ledgerPath = path.join(root, "TEST-acquisition-ledger.jsonl"); journal = path.join(root, "TEST-integration-attempts.jsonl");
  fs.writeFileSync(ledgerPath, baseline, { mode: 0o600 });
  time = Date.parse("2026-10-14T14:00:00.000Z"); registering = false; replies = []; seen = []; results = [];
  vi.spyOn(dns.promises, "lookup").mockImplementation(async hostname => {
    seen.push({ kind: "DNS", hostname, starts: readAcquisitionLedger(ledgerPath).starts });
    return [{ address: "8.8.8.8", family: 4 }];
  });
  vi.spyOn(https, "request").mockImplementation((options, callback) => {
    seen.push({ kind: "HTTPS", starts: readAcquisitionLedger(ledgerPath).starts, options });
    const request = new EventEmitter(), next = replies.shift() || { status: 200,
      bytes: (registering ? registrationPages : realPages)[options.hostname === "www.paypal.com" ? selected[0] : selected[1]] };
    request.destroy = error => queueMicrotask(() => request.emit("error", error));
    request.end = () => queueMicrotask(() => {
      const response = new PassThrough(); response.statusCode = next.status;
      response.headers = { "content-type": "text/html", ...(next.location ? { location: next.location } : {}) };
      response.setTimeout = (_ms, timeout) => { if (next.timeout) queueMicrotask(timeout); };
      if (next.afterBody) response.once("end", next.afterBody);
      callback(response); seen.push({ kind: "HEADERS", events: events().map(row => row.type) });
      queueMicrotask(() => next.error ? response.destroy(new Error("TEST failed body")) : !next.timeout && response.end(next.bytes || Buffer.alloc(0)));
    });
    return request;
  });
});
afterEach(() => { prepared?.close(); prepared = null; f?.cleanup(); f = null; vi.restoreAllMocks(); fs.rmSync(root, { recursive: true, force: true }); });
describe("C103 original FULL anchor under held prospective window", () => {
  it("finite owner requires one native attempt before DNS and closes the exact single writer", async () => {
    await setup({ ownedFull: true });
    await expect(observe()).rejects.toThrow("original owned FULL attempt required");
    expect(readAcquisitionLedger(ledgerPath).starts).toBe(884);
    expect(seen).toHaveLength(0);
    prepared.bindOwnedFullAttempt(attempt.attemptId);
    await observe();
    expect(prepared.ownedFullState()).toMatchObject({ phase: "BOUND", fullAttemptId: attempt.attemptId, appendedStarts: 1 });
    prepared.closeOwnedFullAttempt();
    expect(prepared.ownedFullState().phase).toBe("CLOSED");
    await expect(observe()).rejects.toThrow();
    expect(seen.filter(row => row.kind === "DNS")).toHaveLength(1);
    expect(readAcquisitionLedger(ledgerPath).starts).toBe(885);
  }, 60000);
  it("finite owner refuses an unrelated ledger append before DNS and preserves its bytes", async () => {
    await setup({ ownedFull: true });
    prepared.bindOwnedFullAttempt(attempt.attemptId);
    const unrelated = JSON.stringify({ type: "START", at: new Date(time).toISOString(), campaign: "TEST-unrelated",
      host: "www.onepay.com", transport: "TEST-unrelated" }) + "\n";
    fs.appendFileSync(ledgerPath, unrelated);
    const retained = fs.readFileSync(ledgerPath);
    await expect(observe()).rejects.toThrow("owned FULL ledger changed");
    expect(seen).toHaveLength(0);
    expect(fs.readFileSync(ledgerPath)).toEqual(retained);
    expect(() => prepared.closeOwnedFullAttempt()).toThrow("owned FULL ledger changed");
    expect(prepared.ownedFullState().phase).toBe("CLOSED");
  }, 60000);
  it("production HOLD precedes staging/import/state even with caller TEST fields", async () => {
    expect(RECORDED_PROSPECTIVE_FULL_ADOPTIONS).toEqual([]);
    const mkdir = vi.spyOn(fs, "mkdirSync"), open = vi.spyOn(fs, "openSync");
    await expect(createProspectiveFullCapture({ ...windowInput(), enabled: true, test: true })).rejects.toMatchObject({ code: "ACQUISITION_WINDOW_NOT_AUTHORIZED" });
    expect(mkdir).not.toHaveBeenCalled(); expect(open).not.toHaveBeenCalled(); expect(seen).toEqual([]);
  });
  it("missing, non-FULL, finished and foreign-registry attempts refuse before START or DNS", async () => {
    await setup();
    const capture = attemptId => prepared.observeSource(f.ledger, attemptId, attempt.registryHash,
      f.sources[0], null, null, f.transport.context);
    await expect(capture("full-missing-TEST")).rejects.toThrow(/running original FULL attempt/);
    for (const [kind, state, registry] of [["SCOPED", "RUNNING", attempt.registryHash],
      ["FULL", "COMMITTED", attempt.registryHash], ["FULL", "RUNNING", "b".repeat(64)]]) {
      f.ledger.db.prepare("UPDATE attempts SET run_kind=?, state=?, registry_hash=? WHERE attempt_id=?")
        .run(kind, state, registry, attempt.attemptId);
      await expect(capture(attempt.attemptId)).rejects.toThrow(/running original FULL attempt/);
    }
    expect(readAcquisitionLedger(ledgerPath).starts).toBe(884);
    expect(events()).toEqual([]); expect(seen).toEqual([]);
  }, 60_000);
  it("original FULL capture keeps new-root receipts through unchanged assembler, reader and native class intake", async () => {
    await setup();
    for (const source of f.sources) results.push(await observe(source));
    expect(results.map(result => result.status)).toEqual(["NEW_BASELINE", "NEW_BASELINE"]);
    expect(results.every(result => result.transport.retryCount === 0 && result.transport.conditionalRequests === 0)).toBe(true);
    expect(seen.filter(row => row.kind === "HTTPS").every(row => row.options.agent === false && row.options.rejectUnauthorized === true
      && Object.keys(row.options.headers).sort().join() === "accept,accept-language,user-agent")).toBe(true);
    expect(seen.filter(row => row.kind === "DNS").map(row => row.starts)).toEqual([885, 886]);
    const starts = readAcquisitionLedger(ledgerPath).records.slice(884);
    expect(starts.map(row => row.campaign)).toEqual(["pilot-record-anchor-capture", "pilot-record-anchor-capture"]);
    expect(starts.map(row => row.acquisition.phase)).toEqual(["anchor", "anchor"]);
    expect(Date.parse(starts[1].at) - Date.parse(starts[0].at)).toBe(5000);
    expect(events().filter(row => row.type === "ANCHOR_OUTCOME").flatMap(row => row.documents).length).toBe(2);
    expect(() => verifyAcceptedNativeRuntimeRoot(prepared.runtimeRoot)).toThrow(/native verifier bytes drift/);
    await publish();
    const generatedAt = new Date().toISOString(); f.setLedgerNow(generatedAt);
    const selectedReceiptHashes = results.flatMap(result => result.provenanceDocuments.map(document => document.receiptCanonicalHash)).filter(Boolean);
    const published = { attempt, authority, selectedReceiptHashes };
    const inputs = await disposableAnchorAssemblyInputs(f, { now: generatedAt, published });
    const snapshot = "a".repeat(40);
    const anchor = await assemblePilotAnchorFromPublishedAttempt({ ...inputs, appSnapshotCommit: snapshot,
      signRecordJudge: await disposableRecordJudgeSigner(f, { attemptId: attempt.attemptId }) });
    expect(anchor.bindings.length).toBe(2);
    expect(anchor.release.manifest.watcherRuntimePackageRootHash).toBe(pins.outputRootHash);
    expect(anchor.receipts.every(receipt => receipt.extraction.runtimePackageRootHash === pins.outputRootHash)).toBe(true);
    const intake = await intakeAuthenticatedNativeRewardsRelease({ nativeRuntimeRoot: f.runtimeRoot, releaseDirectory: anchor.directory,
      ledger: f.ledger, appSnapshotCommit: snapshot, asOf: generatedAt });
    expect(intake).toBeTruthy();
    fs.mkdirSync("tmp/C103-full-native", { recursive: true });
    const proofDirectory = fs.mkdtempSync("tmp/C103-full-native/run-");
    fs.writeFileSync(path.join(proofDirectory, "original-full-native-proof.json"), JSON.stringify({
      qualification: "LOCAL_FIXED_TEST_ORIGINAL_FULL_NATIVE_INTAKE_ONLY", starts: starts.length,
      producerRoot: pins.outputRootHash, nativeRoot: f.runtimeRoot, receiptRoots: anchor.receipts.map(receipt => receipt.extraction.runtimePackageRootHash),
      windowOutcomes: events().filter(row => row.type === "ANCHOR_OUTCOME"), actualSourceAuthority: false, actualNetworkCalls: 0,
      bindings: anchor.bindings.length, nativeIntake: true, scopedQualified: false,
    }, null, 2) + "\n", { flag: "wx", mode: 0o600 });
  }, 60_000);
  it("original CHANGED source uses same-attempt ordinal two as explicit CONFIRMATION_PASS", async () => {
    await setup();
    f.ledger.db.prepare("UPDATE sources SET accepted_hash=? WHERE source_id=?").run("b".repeat(64), f.sources[0].sourceId);
    const { createHostRequestScheduler } = await load("lib/secure-transport.mjs");
    let elapsed = 0;
    const waits = [];
    const scheduler = createHostRequestScheduler({ minimumDelayMs: 0, maximumDelayMs: 0,
      random: () => 0, monotonicClock: () => elapsed, wait: async ms => {
        waits.push({ ms, starts: readAcquisitionLedger(ledgerPath).starts });
        elapsed += ms;
      } });
    const result = await observe(f.sources[0], scheduler);
    expect(scheduler.stats()).toMatchObject({ requests: 2, waitCount: 1 });
    expect(waits).toEqual([{ ms: 500, starts: 885 }]);
    expect(seen.filter(row => row.kind === "DNS").map(row => row.starts)).toEqual([885, 886]);
    expect(result.status).toBe("CHANGED");
    expect(events().filter(row => row.type === "ANCHOR_CONFIRMATION").length).toBe(1);
    const outcome = events().find(row => row.type === "ANCHOR_OUTCOME");
    expect(outcome.documents.map(document => document.phase)).toEqual(["FIRST_PASS", "CONFIRMATION_PASS"]);
    const starts = readAcquisitionLedger(ledgerPath).records.slice(884);
    expect(starts.map(row => row.acquisition.ordinal)).toEqual([1, 2]);
    expect(starts[0].acquisition.attemptId).toBe(starts[1].acquisition.attemptId);
    expect(starts[0].acquisition.url).toBe(starts[1].acquisition.url);
  }, 60_000);
  it.each([ ["confirmation", "registry"], ["confirmation", "source"],
    ["redirect", "registry"], ["redirect", "source"] ])("%s refuses %s drift after first response before second START or DNS", async (pathKind, driftKind) => {
    await setup();
    f.ledger.db.prepare("UPDATE sources SET accepted_hash=? WHERE source_id=?").run("b".repeat(64), f.sources[0].sourceId);
    let mutations = 0;
    const afterBody = () => {
      mutations += 1;
      if (driftKind === "registry") f.ledger.setMeta("registry_hash", "c".repeat(64));
      else {
        const changed = structuredClone(f.sources[0]); changed.urls[0].url += "?TEST-source-drift";
        f.ledger.db.prepare("UPDATE sources SET registry_json=? WHERE source_id=?")
          .run(JSON.stringify(changed), changed.sourceId);
      }
    };
    replies = [pathKind === "redirect" ? { status: 302, location: "/same-host-hop", bytes: Buffer.from("redirect"), afterBody }
      : { status: 200, bytes: realPages[selected[0]], afterBody }];
    const result = await observe().catch(error => ({ error: String(error.message) }));
    expect(mutations).toBe(1);
    expect(result.status).not.toBe("CHANGED");
    expect(readAcquisitionLedger(ledgerPath).starts).toBe(885);
    expect(seen.filter(row => row.kind === "DNS").map(row => row.starts)).toEqual([885]);
    expect(seen.filter(row => row.kind === "HTTPS")).toHaveLength(1);
    expect(events().filter(row => row.type === "ANCHOR_CONFIRMATION")).toEqual([]);
  }, 60_000);
  it.each([403, 429])("header %s persists whole-window STOP before failed body and cross-consumer refusal", async status => {
    await setup(); replies = [{ status, error: true }];
    await observe();
    expect(events().some(row => row.type === "STOP" && row.status === status)).toBe(true);
    expect(seen.find(row => row.kind === "HEADERS").events).toContain("STOP");
    await expect(observe(f.sources[1])).rejects.toThrow(/did not claim/);
    expect(readAcquisitionLedger(ledgerPath).starts).toBe(885);
    prepared.close(); prepared = null;
    await expect((await createProspectiveIntegrationCaptureUnder({ ...windowInput(), initialUrl: "https://account.adobe.com/plans" })).run()).rejects.toThrow(/whole window stopped/);
  }, 60_000);
  it("a redirect spends ordinal two, and original confirmation cannot mint third START", async () => {
    await setup();
    f.ledger.db.prepare("UPDATE sources SET accepted_hash=? WHERE source_id=?").run("b".repeat(64), f.sources[0].sourceId);
    replies = [{ status: 302, location: "/same-host-hop", bytes: Buffer.from("redirect") }, { status: 200, bytes: realPages[selected[0]] }];
    await expect(observe()).rejects.toThrow(/confirmation exceeds/);
    expect(readAcquisitionLedger(ledgerPath).starts).toBe(886);
    expect(events().filter(row => row.type === "ANCHOR_CONFIRMATION")).toEqual([]);
  }, 60_000);
  it("fixed child preload replaces generic accounting and counts each original FULL request once before DNS", async () => {
    await setup({ child: true });
    const runtimeRoot = prepared.runtimeRoot; prepared.close(); prepared = null;
    const profile = path.join(root, "full-window-TEST-profile.json"), descriptor = path.join(root, "child.json"), proof = path.join(root, "child-accounting-proof.json");
    fs.writeFileSync(profile, JSON.stringify({ root, record: record(), nativeRuntimeRoot: f.runtimeRoot, at: "2026-10-14T14:00:00.000Z" }), { mode: 0o600 });
    const credential = f.transport.context.signingCredential, trustStore = f.transport.context.trustStore;
    fs.writeFileSync(descriptor, JSON.stringify({ nativeRoot: f.runtimeRoot, runtimeRoot, producerRoot: pins.outputRootHash,
      stateRoot: f.stateRoot, ledgerPath, namespace: path.join(f.stateRoot, "artifacts", "inflight", attempt.attemptId),
      attemptId: attempt.attemptId, registryHash: attempt.registryHash, sourceIds: f.sources.map(source => source.sourceId),
      ledgerOptions: { officialHostTrustPolicy: f.trust.trustPolicy, ...f.transport.ledgerOptions },
      environment: { CATALOG_WATCHER_TRANSPORT_TRUST_STORE_PATH: trustStore.trustStorePath,
        CATALOG_WATCHER_TRANSPORT_TRUST_STORE_SHA256: trustStore.canonicalHash,
        CATALOG_WATCHER_TRANSPORT_SIGNING_KEY_PATH: credential.signingKeyPath } }), { mode: 0o600 });
    const helper = new URL("./test-helpers/prospective-full-child.mjs", import.meta.url);
    const child = spawnSync(process.execPath, ["--import", helper.href, "--import",
      new URL("./freshness-anchor-accounting-preload.mjs", import.meta.url).href, "--input-type=module", "--eval",
      'import { runChild } from ' + JSON.stringify(helper.href) + '; await runChild();'], { encoding: "utf8", timeout: 60000,
      env: { ...process.env, CC_PROSPECTIVE_FULL_TEST_PROFILE: profile, C103_FULL_CHILD_DESCRIPTOR: descriptor,
        CC_ACQUISITION_LEDGER: ledgerPath, CATALYST_ANCHOR_ACCOUNTING_PROOF: proof,
        CATALYST_ANCHOR_MAXIMUM_STARTS: "4", CATALYST_ANCHOR_ACCOUNTING_MODULE: path.join(runtimeRoot, "lib/acquisition-grant-ledger.mjs") } });
    expect(child.status, child.stderr.slice(-3000)).toBe(0);
    const line = child.stdout.split("\n").find(value => value.startsWith("C103_CHILD_FULL "));
    const result = JSON.parse(line.slice("C103_CHILD_FULL ".length));
    expect(result.starts).toBe(886);
    expect(result.scheduler).toMatchObject({ requests: 2 });
    expect(result.requests.map(request => request.starts)).toEqual([885, 885, 886, 886]);
    expect(JSON.parse(fs.readFileSync(proof))).toMatchObject({ prospectiveFullTest: true, producerRoot: pins.outputRootHash, openingStarts: 884 });
    expect(readAcquisitionLedger(ledgerPath).records.slice(884).every(row => row.acquisition.phase === "anchor")).toBe(true);
  }, 60_000);
  it("self-consistent rebuilt package drift refuses before START or DNS", async () => {
    await setup();
    const target = path.join(prepared.runtimeRoot, "lib/secure-transport.mjs");
    fs.chmodSync(target, 0o600); fs.appendFileSync(target, "\n// TEST package mutation\n"); fs.chmodSync(target, 0o400);
    const verifier = await load("lib/runtime-package-integrity.mjs"), manifest = path.join(prepared.runtimeRoot, "runtime-package-manifest-v19.1.json");
    fs.chmodSync(manifest, 0o600); fs.writeFileSync(manifest, JSON.stringify(verifier.buildRuntimePackageManifest(prepared.runtimeRoot), null, 2) + "\n"); fs.chmodSync(manifest, 0o400);
    await expect(observe()).rejects.toThrow(/inventory drift/);
    expect(readAcquisitionLedger(ledgerPath).starts).toBe(884); expect(seen).toEqual([]);
  }, 60_000);
});
