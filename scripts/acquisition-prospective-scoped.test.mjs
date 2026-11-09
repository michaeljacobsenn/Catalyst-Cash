// Original FULL entry, immutable receipts and unchanged native intake; fixed local TEST inputs only.
import crypto from "node:crypto";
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
import { createProspectiveScopedCapture, createProspectiveFullCaptureUnder, createProspectiveIntegrationCaptureUnder,
  readAcquisitionLedger } from "./acquisition-grant-ledger.mjs";
import { RECORDED_PROSPECTIVE_SCOPED_ADOPTIONS } from "./acquisition-prospective-scoped.mjs";
import { FULL_WINDOW_CONTEXT } from "./runtime-patches/full-window-run.mjs";
import { compileVerifiedScopedOccurrence } from "./bounded-scoped-compiler.mjs";
import { signCatalogEnvelope } from "../shared/catalogEnvelopeSignature.js";
import { a6AuthorityInternals } from "../shared/a6BoundedPilotAuthority.js";
import { a6PilotScopeDecision } from "../shared/a6PilotScopes.js";
import { signTestStandingPolicy } from "./test-helpers/a6-standing-test-signer.mjs";
import { initializeA6AuthorityRevocationFloor } from "./a6-authority-revocation-floor.mjs";
import { PROSPECTIVE_TRANSPORT_POLICY_SHA256 } from "./acquisition-prospective-transport-policy.mjs";
import { A6_FRESHNESS_CAPACITY, A6_PROSPECTIVE_WINDOW_DESIGN, A6_PROSPECTIVE_WINDOW_RECORD_TYPE,
  A6_PROSPECTIVE_WINDOW_DECISION } from "../shared/a6FreshnessCapacity.js";
import { createDisposableNativeRewards, prepareDisposableNativeRegistry, disposableAnchorAssemblyInputs,
  disposableRecordJudgeSigner } from "./test-helpers/disposable-native-rewards.mjs";
import { buildCurrentPilotTestPlan } from "./test-helpers/current-pilot-test-cohort.mjs";
import { layGovernedRegistrationBase } from "./test-helpers/governed-pilot-release.mjs";
import { assemblePilotAnchorFromPublishedAttempt } from "./freshness-pilot-anchor-build.mjs";

const baseline = fs.readFileSync(new URL("./test-fixtures/approved-ledger-prefix-884.jsonl", import.meta.url));
const paypal = "https://www.paypal.com/us/digital-wallet/manage-money/paypal-cashback-mastercard";
const onepay = "https://www.onepay.com/credit-card";
const selected = ["rewards-card:paypal-cashback-mastercard", "rewards-card:onepay-cashrewards-world-mastercard"];
const page = name => Buffer.from(JSON.parse(fs.readFileSync(new URL("./test-fixtures/retained-evidence/" + name, import.meta.url))).captures[0].bodyBase64, "base64");
const registrationPages = Object.fromEntries(selected.map((id, index) => [id, page(index ? "onepay-cashrewards-diagnostic-v2-round-1-3.json" : "paypal-cashback-diagnostic-v2-round-1-5.json")]));
const realPages = Object.fromEntries(selected.map((id, index) => [id, page(index ? "onepay-cashrewards-diagnostic-v2-round-2-3.json" : "paypal-cashback-diagnostic-v2-round-2-5.json")]));
const pins = JSON.parse(fs.readFileSync(new URL("./runtime-patches/full-window-run.pins.json", import.meta.url)));
let windowStart, windowEnd, parentRoot, finiteWindows = null, programmeAllocation = false;
const record = () => ({ schemaVersion: 1, type: A6_PROSPECTIVE_WINDOW_RECORD_TYPE,
  windowId: "approved-prospective-freshness-window-C109-TEST", approvalDecision: A6_PROSPECTIVE_WINDOW_DECISION,
  approvalReference: "TEST ONLY hypothetical metadata, never an approval", approvalReceiptSha256: "a".repeat(64),
  transportPolicySha256: PROSPECTIVE_TRANSPORT_POLICY_SHA256, approvedAt: windowStart,
  effectiveFrom: windowStart, expiresAt: windowEnd,
  ledgerPath: A6_FRESHNESS_CAPACITY.ledgerPath, baselineLines: 884, baselineStarts: 884,
  baselineSha256: A6_PROSPECTIVE_WINDOW_DESIGN.baselineSha256, baselineProgrammeStarts: 0,
  sourceIntakeSha256: A6_PROSPECTIVE_WINDOW_DESIGN.sourceIntakeSha256,
  cancellationUrlSetSha256: A6_PROSPECTIVE_WINDOW_DESIGN.cancellationUrlSetSha256,
  operatingCeilingBefore: 913, operatingCeiling: 1133, globalCeiling: 1250, reservationStarts: 103,
  programmeStarts: 72, reserveStarts: 31, scope: A6_FRESHNESS_CAPACITY.scope,
  phaseMaxima: { ...A6_PROSPECTIVE_WINDOW_DESIGN.phaseMaxima, scopedGroups: [2, 2] } });
let root, ledgerPath, journal, time, f, prepared, authority, replies, seen, attempt, publisher, admission, results, now, registering;
const events = () => fs.existsSync(journal) ? fs.readFileSync(journal, "utf8").trim().split("\n").filter(Boolean).map(JSON.parse) : [];
const windowInput = () => ({ root, ...(finiteWindows ? { records: finiteWindows } : { record: record() }), initialUrl: paypal, clock: () => time, wait: async ms => { time += ms; } });
const load = name => import(pathToFileURL(path.join(prepared.runtimeRoot, name)).href);
async function setup({ child = false } = {}) {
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
  prepared = await createProspectiveFullCaptureUnder({ ...windowInput(), nativeRuntimeRoot: f.runtimeRoot });
  attempt = f.ledger.beginAttempt({ runKind: "FULL", epoch: now.slice(0, 10), sourceIds: f.sources.map(source => source.sourceId) });
  publisher = new f.control.AttemptPublisher(path.join(f.stateRoot, "artifacts"), f.ledger);
  publisher.begin(attempt.attemptId);
  const namespace = path.join(f.stateRoot, "artifacts", "inflight", attempt.attemptId);
  const gate = await load("lib/request-admission.mjs");
  if (!child) admission = gate.createRequestAdmissionControl(namespace, { kind: "FULL", requestLimit: 4 });
}
const observe = (source = f.sources[0]) => admission.source(source.sourceId, () => prepared.observeSource(
  f.ledger, attempt.attemptId, attempt.registryHash, source, null, { get() { throw new Error("TEST cache must never be read"); } }, f.transport.context));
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
  finiteWindows = null; programmeAllocation = false;
  parentRoot = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "bounded-offline-C109-")));
  root = path.join(parentRoot, "prospective-integration-TEST-C109"); fs.mkdirSync(root, { mode: 0o700 });
  windowStart = new Date(Date.now() - 60000).toISOString(); windowEnd = new Date(Date.now() + 3600000).toISOString();
  ledgerPath = path.join(root, "TEST-acquisition-ledger.jsonl"); journal = path.join(root, "TEST-integration-attempts.jsonl");
  fs.writeFileSync(ledgerPath, baseline, { mode: 0o600 });
  time = Date.now(); registering = false; replies = []; seen = []; results = [];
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
afterEach(() => { prepared?.close(); prepared = null; f?.cleanup(); f = null; vi.restoreAllMocks(); fs.rmSync(parentRoot, { recursive: true, force: true }); });

async function createLocalRoleAuthority(runtimeRoot, root, binding, { hostTrust = null } = {}) {
  const official = await import(pathToFileURL(path.join(runtimeRoot, "lib/official-host-role-auth.mjs")).href);
  const bounded = await import(pathToFileURL(path.join(runtimeRoot, "lib/bounded-pilot-authorization.mjs")).href);
  const keyStart = new Date(Date.parse(binding.validFrom) - 60_000).toISOString();
  const keyEnd = new Date(Date.parse(binding.validUntil) + 60_000).toISOString();
  const generated = hostTrust ? null : { reviewer: crypto.generateKeyPairSync('ed25519'), judge: crypto.generateKeyPairSync('ed25519') };
  const reviewer = hostTrust ? { privateKey: hostTrust.reviewerPrivateKey } : generated.reviewer;
  const judge = hostTrust ? { privateKey: hostTrust.judgePrivateKey } : generated.judge;
  const keys = hostTrust ? [hostTrust.keys[0], hostTrust.keys[1]] : [{ credentialId: 'test-bounded-reviewer-credential', principalId: 'test-independent-reviewer',
    actor: 'catalog-independent-safety-net', capabilities: ['REVIEW_OFFICIAL_HOST'], algorithm: 'Ed25519',
    publicKeySpkiBase64: generated.reviewer.publicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
    validFrom: keyStart, validUntil: keyEnd },
  { credentialId: 'test-bounded-judge-credential', principalId: 'test-maintenance-judge',
    actor: 'catalog-maintenance-judge', capabilities: ['APPROVE_CATALOG_RECORD', 'APPROVE_OFFICIAL_HOST'], algorithm: 'Ed25519',
    publicKeySpkiBase64: generated.judge.publicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
    validFrom: keyStart, validUntil: keyEnd }];
  if (hostTrust && (keys[0].actor !== 'catalog-independent-safety-net' || keys[1].actor !== 'catalog-maintenance-judge')) throw new Error('host trust roles are not the reviewer/judge pair');
  const trustCore = { schemaVersion: 1, type: 'catalog-official-host-role-trust-store', keys };
  const trustStoreCanonicalHash = official.officialHostTrustStoreCanonicalHash(trustCore);
  if (hostTrust && trustStoreCanonicalHash !== hostTrust.trustStoreCanonicalHash) throw new Error('host trust store hash differs from its keys');
  const trustStorePath = hostTrust ? hostTrust.trustPolicy.trustStorePath : path.join(root, 'official-role-trust.json');
  if (!hostTrust) fs.writeFileSync(trustStorePath, official.canonicalOfficialHostJson({ ...trustCore, trustStoreCanonicalHash }) + '\n', { mode: 0o600 });
  const signRole = (role, actor, capability, credentialId, principalId, privateKey, nonce) => {
    const core = { schemaVersion: 1, type: 'bounded-pilot-role-authorization', role, actor, capability,
      credentialId, principalId, manifestDigest: binding.manifestDigest,
      lifecycleId: binding.lifecycleId, authorityId: binding.authorityId, authorityEpoch: binding.authorityEpoch,
      appSnapshotCommit: binding.appSnapshotCommit, runtimeRootHash: binding.runtimeRootHash,
      selectionHash: binding.selectionHash, sourceGroupsHash: binding.sourceGroupsHash,
      releaseBindingHash: binding.releaseBindingHash, scope: binding.scope ?? 'EXACT_TEN_RECORD_CAPTURE', closedAggregates: true,
      decision: a6PilotScopeDecision(binding.scope ?? 'EXACT_TEN_RECORD_CAPTURE'), issuedAt: binding.validFrom,
      expiresAt: new Date(Math.min(Date.parse(binding.validUntil), Date.parse(binding.validFrom) + (role === 'JUDGE' ? 1800 : 3600) * 1000)).toISOString(),
      nonce, signatureAlgorithm: 'Ed25519' };
    return { ...core, signatureBase64: crypto.sign(null, bounded.roleSigningBytes(core), privateKey).toString('base64') };
  };
  const reviewerAuthorization = signRole('REVIEWER', keys[0].actor, 'REVIEW_OFFICIAL_HOST', keys[0].credentialId,
    keys[0].principalId, reviewer.privateKey, 'bounded-pilot-reviewer-nonce');
  const judgeAuthorization = signRole('JUDGE', keys[1].actor, 'APPROVE_CATALOG_RECORD', keys[1].credentialId,
    keys[1].principalId, judge.privateKey, await a6AuthorityInternals.reviewerBindingNonce(reviewerAuthorization));
  return { trustStorePath, trustStoreCanonicalHash,
    roles: { reviewerPrincipalId: keys[0].principalId, judgePrincipalId: keys[1].principalId },
    roleAuthorizations: { reviewer: reviewerAuthorization, judge: judgeAuthorization },
    standingSigners: { reviewer: reviewer.privateKey, judge: judge.privateKey },
    standingRoleKeys: { reviewer: keys[0], judge: keys[1] },
    revocationAuthorization: { schemaVersion: 1, type: 'bounded-pilot-revocation-authorization',
      authorityId: 'test-revocation-authority', contract: 'EXISTING_GOVERNED_RELEASE_VERIFICATION',
      status: 'REQUIRE_CURRENT_AT_CHILD_START', manifestDigest: binding.manifestDigest,
      appSnapshotCommit: binding.appSnapshotCommit, releaseBindingHash: binding.releaseBindingHash,
      releaseBundle: binding.releaseBundle, releaseBinding: binding.releaseBinding } };
}

async function signedScopedFixture(runtimeRoot, snapshot, mutation = null) {
  const retained = JSON.parse(fs.readFileSync("catalog/option-b-pilot-manifest.json"));
  const ids = ["rewards-card:onepay-cashrewards-world-mastercard", "rewards-card:paypal-cashback-mastercard"];
  const selectedRecords = ids.map(id => ({ ...retained.selectedRecords.find(row => row.recordId === id),
    ...f.plan.records.find(row => row.recordId === id), sourceUrl: id === ids[0] ? onepay : paypal }));
  const sourceGroups = ids.map((id, index) => ({ ...retained.sourceGroups.find(group => group.recordIds.includes(id)),
    index, recordIds: [id] }));
  const pilotCore = { ...retained, schemaVersion: 1, applicationSnapshotCommit: snapshot, selectedRecords, sourceGroups };
  delete pilotCore.manifestDigest;
  const pilot = { ...pilotCore, manifestDigest: f.control.hashJson(pilotCore) };
  const key = await crypto.webcrypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const privateKeyPkcs8 = Buffer.from(await crypto.webcrypto.subtle.exportKey("pkcs8", key.privateKey)).toString("base64url");
  const qualificationPublicKey = Buffer.from(await crypto.webcrypto.subtle.exportKey("spki", key.publicKey)).toString("base64url");
  const validFrom = new Date(Date.now() - 5000).toISOString(), validUntil = new Date(Date.now() + 600000).toISOString();
  const binding = { manifestDigest: pilot.manifestDigest, appSnapshotCommit: snapshot, runtimeRootHash: pins.outputRootHash,
    selectionHash: "e".repeat(64), sourceGroupsHash: f.control.hashJson(sourceGroups), releaseBindingHash: "c".repeat(64),
    policyHash: "f".repeat(64), releaseBundle: path.join(root, "release-bundle"),
    releaseBinding: path.join(root, "release-binding.json"), validFrom, validUntil, scope: A6_FRESHNESS_CAPACITY.scope,
    lifecycleId: "a6-" + "c".repeat(64), authorityEpoch: 1, authorityId: "a6-" + "c".repeat(64) + "-e1" };
  const roles = await createLocalRoleAuthority(runtimeRoot, root, binding, { hostTrust: f.trust });
  const environment = { CATALOG_OFFICIAL_HOST_TRUST_STORE_PATH: roles.trustStorePath,
    CATALOG_OFFICIAL_HOST_TRUST_STORE_SHA256: roles.trustStoreCanonicalHash,
    CATALOG_WATCHER_TRANSPORT_SIGNING_KEY_PATH: f.transport.context.signingCredential.signingKeyPath,
    CATALOG_WATCHER_TRANSPORT_TRUST_STORE_PATH: f.transport.context.trustStore.trustStorePath,
    CATALOG_WATCHER_TRANSPORT_TRUST_STORE_SHA256: f.transport.context.trustStore.canonicalHash };
  const allocation = { schemaVersion: 4, type: "a6-pilot-start-allocation", allocationId: "TEST-C109-allocation",
    ...Object.fromEntries(["manifestDigest", "appSnapshotCommit", "runtimeRootHash", "selectionHash", "sourceGroupsHash",
      "releaseBindingHash"].map(name => [name, binding[name]])),
    ledgerPath: A6_FRESHNESS_CAPACITY.ledgerPath, ledgerPrefixSha256: record().baselineSha256,
    ledgerPrefixRecords: 884, ledgerPrefixStarts: 884, globalConsumedStarts: 884, pilotConsumedStarts: 0,
    groupConsumedStarts: [0, 0], futurePilotStarts: 4, futureGroupStarts: [2, 2], choiceARemainingStarts: 263,
    reserveStarts: 31, globalCeiling: 1250, capacity: { ...A6_FRESHNESS_CAPACITY }, acquisitionWindow: record() };
  if (finiteWindows) {
    const { inspectProspectiveWindowStartHistory } = await import("./acquisition-prospective-window.mjs");
    const ledgerBytes = fs.readFileSync(ledgerPath), history = inspectProspectiveWindowStartHistory(
      finiteWindows[1], ledgerBytes, A6_FRESHNESS_CAPACITY.ledgerPath, finiteWindows);
    const consumed = readAcquisitionLedger(ledgerPath);
    Object.assign(allocation, { schemaVersion: 5, acquisitionWindow: finiteWindows[1],
      ledgerPrefixSha256: crypto.createHash("sha256").update(ledgerBytes).digest("hex"),
      ledgerPrefixRecords: consumed.records.length, ledgerPrefixStarts: consumed.starts, globalConsumedStarts: consumed.starts,
      pilotConsumedStarts: history.cumulativeScopedStarts, groupConsumedStarts: [...history.cumulativeScopedGroups],
      choiceARemainingStarts: 1250 - consumed.starts - 31 - 72,
      windowConsumedStarts: history.phaseStarts.scoped, windowGroupConsumedStarts: [...history.scopedGroups] });
    if (programmeAllocation) {
      // Policy precedes GENERAL bootstrap. Its fixed signed prefix must survive the
      // later FULL anchor STARTs without rebuilding that policy before day one.
      Object.assign(allocation, { schemaVersion: 6, acquisitionWindow: finiteWindows[0], futurePilotStarts: 20, futureGroupStarts: [10, 10],
        ledgerPrefixSha256: crypto.createHash("sha256").update(baseline).digest("hex"), ledgerPrefixRecords: 884,
        ledgerPrefixStarts: 884, globalConsumedStarts: 884, pilotConsumedStarts: 0, groupConsumedStarts: [0, 0], choiceARemainingStarts: 263 });
      delete allocation.windowConsumedStarts; delete allocation.windowGroupConsumedStarts;
    }
  }
  if (mutation === "programme-prefix-counters") Object.assign(allocation,
    { pilotConsumedStarts: 2, groupConsumedStarts: [1, 1], futurePilotStarts: 18, futureGroupStarts: [9, 9] });
  if (mutation === "programme-chain") allocation.acquisitionWindow = { ...allocation.acquisitionWindow,
    programme: { ...allocation.acquisitionWindow.programme, windows: allocation.acquisitionWindow.programme.windows.map((window, index) =>
      index === 2 ? { ...window, expiresAt: new Date(Date.parse(window.expiresAt) + 1000).toISOString() } : window) } };
  let unsigned = { schemaVersion: 3, type: "governed-bounded-pilot-authorization", mode: "OFFLINE_QUALIFICATION",
    ...binding, supersedes: null, closedAggregates: true, revoked: false, selectionAllowed: true,
    ledgerPath: A6_FRESHNESS_CAPACITY.ledgerPath, stateRoot: f.stateRoot, allocation,
    watcherTrustHash: f.transport.context.trustStore.canonicalHash,
    watcherPrincipalId: f.transport.context.signingCredential.principalId, watcherEnvironment: environment,
    qualificationPublicKey, roles: { ...roles.roles, watcherPrincipalId: f.transport.context.signingCredential.principalId,
      revocationAuthorityId: "test-revocation-authority", appSignerKeyId: "test-C109-signer" },
    roleAuthorizations: roles.roleAuthorizations, revocationAuthorization: roles.revocationAuthorization,
    offlineTransport: { log: path.join(root, "offline-requests.jsonl"),
      bodies: Object.fromEntries(f.sources.map(source => [source.urls[0].url, realPages[
        source.urls[0].url === onepay ? ids[0] : ids[1]].toString("utf8")])) } };
  unsigned.standingPolicy = await signTestStandingPolicy(unsigned, { now: new Date(),
    owner: "test-C109-owner", windowStart: new Date(Date.now() - 60000).toISOString(), windowEnd });
  if (mutation === "canonical-ledger") unsigned.ledgerPath += ".foreign";
  if (mutation === "allocation-ledger") unsigned.allocation.ledgerPath += ".foreign";
  if (mutation === "legacy-allocation") { unsigned.allocation.schemaVersion = 3; delete unsigned.allocation.acquisitionWindow; }
  if (mutation === "supervised") { unsigned.mode = "SUPERVISED"; unsigned.offlineTransport = null; unsigned.qualificationPublicKey = null; }
  if (mutation === "redirect") {
    unsigned.offlineTransport.redirect = true;
    const firstBodies = unsigned.offlineTransport.bodies;
    unsigned.offlineTransport.bodies = Object.fromEntries(f.sources.map(source => [new URL("/final", source.urls[0].url).href,
      firstBodies[source.urls[0].url]]));
  }
  const authority = await signCatalogEnvelope(unsigned, { keyId: "test-C109-signer", privateKeyPkcs8, subtle: crypto.webcrypto.subtle });
  const authorityFile = path.join(root, "authority.json"); fs.writeFileSync(authorityFile, JSON.stringify(authority), { mode: 0o600 });
  await initializeA6AuthorityRevocationFloor({ root: path.join(f.stateRoot, "a6-authority-revocations"), authority });
  const scopedContext = { occurrence: "daily:" + new Date().toISOString().slice(0,10), claimToken: "test-C109-claim",
    owner: "test-C109-owner", ownerEpoch: 1, authorityHash: crypto.createHash("sha256").update(JSON.stringify(authority)).digest("hex"),
    authorityEpoch: 1, cohortHash: crypto.createHash("sha256").update(JSON.stringify(ids.sort())).digest("hex"),
    selectionHash: authority.selectionHash };
  return { authorityFile, pilot, releaseBindingHash: binding.releaseBindingHash, sources: f.sources,
    scopedContext, environment };
}

async function currentFiniteWindows() {
  const { finitePilotWindowsForTest } = await import("./test-helpers/finite-pilot-window-fixture.mjs");
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  const noon = Date.parse(today + "T18:00:00.000Z"), starts = Array.from({ length: 8 }, (_, i) =>
    new Date(i === 1 ? Date.now() - 60000 : noon + (i - 1) * 86400000).toISOString());
  finiteWindows = finitePilotWindowsForTest({ starts });
  time = Date.parse(finiteWindows[0].effectiveFrom) + 60000;
}
async function negativeChild({ mutation = null, control = null, changed = false, windowMutation = false, programme = false } = {}) {
  if (programme) { programmeAllocation = true; await currentFiniteWindows(); }
  await setup();
  if (programme) time = Date.parse(finiteWindows[1].effectiveFrom) + 30000;
  const runtimeRoot = prepared.runtimeRoot; prepared.close(); prepared = null;
  const scoped = await signedScopedFixture(runtimeRoot, "a".repeat(40), mutation);
  if (changed) f.ledger.db.prepare("UPDATE sources SET accepted_hash=? WHERE source_id=?")
    .run("b".repeat(64), f.sources[0].sourceId);
  const at = new Date().toISOString(); f.setLedgerNow(at);
  const selectedAttempt = f.ledger.beginAttempt({ runKind: "SCOPED", epoch: at.slice(0,10),
    sourceIds: f.sources.map(source => source.sourceId) });
  publisher.begin(selectedAttempt.attemptId);
  if (control === "symlink" || control === "hardlink") {
    const retained = path.join(root, "retained-ledger.jsonl"); fs.renameSync(ledgerPath, retained);
    if (control === "symlink") fs.symlinkSync(retained, ledgerPath); else fs.linkSync(retained, ledgerPath);
  }
  if (control === "prefix-drift") fs.writeFileSync(ledgerPath, Buffer.concat([Buffer.from(" "), baseline]));
  const descriptor = path.join(root, "child.json"), selectedWindow = record();
  if (windowMutation) selectedWindow.approvalReceiptSha256 = "f".repeat(64);
  fs.writeFileSync(descriptor, JSON.stringify({ root, nativeRoot: f.runtimeRoot, runtimeRoot,
    producerRoot: pins.outputRootHash, stateRoot: f.stateRoot, ledgerPath, attempt: selectedAttempt,
    windowAt: control === "expired-window" ? windowEnd : new Date(time).toISOString(),
    windowRecord: selectedWindow, scoped, testControl: control,
    ...(programme ? { windowRecords: finiteWindows } : {}),
    environment: scoped.environment,
    ledgerOptions: { officialHostTrustPolicy: f.trust.trustPolicy, ...f.transport.ledgerOptions },
    surfaceIds: f.manifest.surfaces.map(surface => surface.surfaceId) }), { mode: 0o600 });
  const helper = new URL("./test-helpers/prospective-full-child.mjs", import.meta.url);
  const child = spawnSync(process.execPath, ["--import", helper.href, "--input-type=module", "--eval",
    'import { runScopedChild } from ' + JSON.stringify(helper.href) + '; await runScopedChild();'],
    { encoding: "utf8", timeout: 60000, env: { ...process.env, C103_FULL_CHILD_DESCRIPTOR: descriptor } });
  return { child, scoped, selectedAttempt };
}
describe("C109 original allocation4 SCOPED under one fixed TEST window", () => {
  it("production registries HOLD before staging/import/state despite caller TEST context", async () => {
    expect(RECORDED_PROSPECTIVE_SCOPED_ADOPTIONS).toEqual([]);
    const mkdir = vi.spyOn(fs, "mkdirSync"), open = vi.spyOn(fs, "openSync");
    await expect(createProspectiveScopedCapture({ ...windowInput(), scoped: { mapping: root } }))
      .rejects.toMatchObject({ code: "ACQUISITION_WINDOW_NOT_AUTHORIZED" });
    expect(mkdir).not.toHaveBeenCalled(); expect(open).not.toHaveBeenCalled(); expect(seen).toEqual([]);
  });
  it.each(["canonical-ledger", "allocation-ledger", "legacy-allocation", "supervised"])(
    "fixed TEST profile rejects %s authority before START/DNS", async mutation => {
      const { child } = await negativeChild({ mutation });
      expect(child.status).not.toBe(0);
      expect(child.stderr).toMatch(/allocation|PROTECTED_AUTHORITY|FIXED_TEST|schema|standing/i);
      expect(readAcquisitionLedger(ledgerPath).starts).toBe(884); expect(events()).toEqual([]);
    }, 60_000);
  it.each(["symlink", "hardlink"])("fixed TEST profile refuses %s actual ledger before START", async control => {
    const { child } = await negativeChild({ control });
    expect(child.status).not.toBe(0); expect(readAcquisitionLedger(ledgerPath).starts).toBe(884);
    expect(events()).toEqual([]);
  }, 60_000);
  it("a caller-selected window cannot replace the original signed allocation window", async () => {
    const { child } = await negativeChild({ windowMutation: true });
    expect(child.status).not.toBe(0);
    // The original watcher converts admission refusal into a result; no claim means the shared body loop refuses.
    expect(child.stderr).toContain("ACQUISITION_WINDOW_REFUSED");
    expect(child.stderr).toMatch(/registration did not claim/);
    expect(events()).toEqual([]);
    expect(readAcquisitionLedger(ledgerPath).starts).toBe(884);
  }, 60_000);
  it.each(["registry-drift", "source-drift"])("%s after first response refuses before confirmation START/DNS", async control => {
    const { child } = await negativeChild({ control, changed: true });
    expect(child.status).not.toBe(0); expect(child.stderr).toMatch(/current original SCOPED/);
    expect(readAcquisitionLedger(ledgerPath).starts).toBe(885);
    expect(events().filter(row => row.type === "SCOPED_CONFIRMATION")).toEqual([]);
  }, 60_000);
  it.each([403,429])("original header %s STOP blocks all later consumers before another START", async control => {
    const { child } = await negativeChild({ control });
    expect(child.status).not.toBe(0);
    expect(readAcquisitionLedger(ledgerPath).starts).toBe(885);
    expect(events().some(row => row.type === "STOP" && row.status === control)).toBe(true);
    await expect((await createProspectiveIntegrationCaptureUnder({ ...windowInput(),
      initialUrl: "https://account.adobe.com/plans" })).run()).rejects.toThrow(/whole window stopped/);
    expect(readAcquisitionLedger(ledgerPath).starts).toBe(885);
  }, 60_000);
  it("process death after durable START and before DNS retains shared pending refusal", async () => {
    const { child } = await negativeChild({ control: "crash-before-dns" });
    expect(child.status).toBe(96); expect(readAcquisitionLedger(ledgerPath).starts).toBe(885);
    await expect((await createProspectiveIntegrationCaptureUnder({ ...windowInput(),
      initialUrl: "https://account.adobe.com/plans" })).run()).rejects.toThrow(/response unresolved/);
    expect(readAcquisitionLedger(ledgerPath).starts).toBe(885);
  }, 60_000);
  it.each(["prefix-drift", "expired-window"])("original signed SCOPED refuses %s without a START", async control => {
    const { child } = await negativeChild({ control });
    expect(child.status).not.toBe(0);
    expect(readAcquisitionLedger(ledgerPath).starts).toBe(884);
    expect(events()).toEqual([]);
  }, 60_000);
  it("original redirect spends both group STARTs and confirmation cannot mint a third", async () => {
    const { child } = await negativeChild({ mutation: "redirect", changed: true });
    expect(child.status).not.toBe(0);
    expect(readAcquisitionLedger(ledgerPath).starts, child.stderr).toBe(886);
    const requests = events().filter(event => event.type === "REQUEST");
    expect(requests).toHaveLength(2);
    expect(requests.map(event => event.record.acquisition.ordinal)).toEqual([1, 2]);
    expect(requests.every(event => event.record.acquisition.phase === "scoped")).toBe(true);
    expect(events().filter(event => event.type === "SCOPED_CONFIRMATION")).toEqual([]);
  }, 60_000);
  it.each([false, true, "programme"])("actual original child signed SCOPED reaches unchanged native compiler against common-root FULL anchor, finite=%s", async finite => {
    programmeAllocation = finite === "programme";
    if (finite) await currentFiniteWindows();
    await setup();
    for (const source of f.sources) results.push(await observe(source));
    await publish();
    const generatedAt = new Date().toISOString(); f.setLedgerNow(generatedAt);
    const selectedReceiptHashes = results.flatMap(result => result.provenanceDocuments.map(document => document.receiptCanonicalHash)).filter(Boolean);
    const inputs = await disposableAnchorAssemblyInputs(f, { now: generatedAt,
      published: { attempt, authority, selectedReceiptHashes } });
    const snapshot = "a".repeat(40);
    const anchor = await assemblePilotAnchorFromPublishedAttempt({ ...inputs, appSnapshotCommit: snapshot,
      signRecordJudge: await disposableRecordJudgeSigner(f, { attemptId: attempt.attemptId }) });
    expect(anchor.receipts.every(receipt => receipt.extraction.runtimePackageRootHash === pins.outputRootHash)).toBe(true);
    const runtimeRoot = prepared.runtimeRoot; prepared.close(); prepared = null;
    if (finite) time = Date.parse(finiteWindows[1].effectiveFrom) + 30000;
    const scoped = await signedScopedFixture(runtimeRoot, snapshot);
    const scopedAt = new Date().toISOString(); f.setLedgerNow(scopedAt);
    const scopedAttempt = f.ledger.beginAttempt({ runKind: "SCOPED", epoch: scopedAt.slice(0,10),
      sourceIds: f.sources.map(source => source.sourceId) });
    publisher.begin(scopedAttempt.attemptId);
    const descriptor = path.join(root, "child.json");
    fs.writeFileSync(descriptor, JSON.stringify({ root, nativeRoot: f.runtimeRoot, runtimeRoot,
      producerRoot: pins.outputRootHash, stateRoot: f.stateRoot, ledgerPath, attempt: scopedAttempt,
      windowAt: new Date(time).toISOString(), windowRecord: record(), ...(finite ? { windowRecords: finiteWindows } : {}), scoped, environment: scoped.environment,
      ledgerOptions: { officialHostTrustPolicy: f.trust.trustPolicy, ...f.transport.ledgerOptions },
      surfaceIds: f.manifest.surfaces.map(surface => surface.surfaceId) }), { mode: 0o600 });
    const helper = new URL("./test-helpers/prospective-full-child.mjs", import.meta.url);
    const child = spawnSync(process.execPath, ["--import", helper.href, "--input-type=module", "--eval",
      'import { runScopedChild } from ' + JSON.stringify(helper.href) + '; await runScopedChild();'],
      { encoding: "utf8", timeout: 60000, env: { ...process.env, C103_FULL_CHILD_DESCRIPTOR: descriptor } });
    expect(child.status, child.stderr.slice(-6000)).toBe(0);
    const output = JSON.parse(child.stdout.split("\n").find(line => line.startsWith("C109_CHILD_SCOPED ")).slice(18));
    expect(output.starts).toBe(888);
    expect(output.requests.filter(row => row.type === "DNS").map(row => row.starts)).toEqual([887,888]);
    expect(output.producerRoot).toBe(pins.outputRootHash);
    const asOf = new Date().toISOString(); f.setLedgerNow(asOf);
    const compiled = await compileVerifiedScopedOccurrence({ catalogLedger: f.ledger, attemptId: scopedAttempt.attemptId,
      expected: scoped.scopedContext, nativeRuntimeRoot: f.runtimeRoot, scopedRuntimeRoot: runtimeRoot,
      releaseDirectory: anchor.directory, appSnapshotCommit: snapshot, asOf, pilot: scoped.pilot, ledgerPath });
    expect(compiled.code).toBe(0); expect(compiled.reportCapability.publicationAuthorization).toBe(false);
    expect(compiled.reportCapability.fullAnchor.nativeReleaseId).toBe(anchor.release.manifest.releaseId);
    fs.mkdirSync("tmp/C109-original-scoped", { recursive: true });
    const proofDirectory = fs.mkdtempSync("tmp/C109-original-scoped/run-");
    fs.writeFileSync(path.join(proofDirectory, "original-signed-scoped-proof.json"), JSON.stringify({
      qualification: "LOCAL_FIXED_TEST_ORIGINAL_CHILD_SCOPED_NATIVE_PRIVATE_PROJECTION_ONLY",
      producerRoot: pins.outputRootHash, child: output, compiled, windowJournal: events(),
      actualSourceAuthority: false, actualNetworkCalls: 0, actualStarts: 0, operationalCycles: 0 }, null,2) + "\n", { flag: "wx", mode: 0o600 });
  }, 60_000);
  it.each(["programme-prefix-counters", "programme-chain"])("programme6 refuses signed %s drift before START/DNS", async mutation => {
    const { child } = await negativeChild({ mutation, programme: true });
    expect(child.status).not.toBe(0);
    expect(child.stderr).toContain("ACQUISITION_WINDOW_REFUSED");
    expect(events()).toEqual([]); expect(readAcquisitionLedger(ledgerPath).starts).toBe(884);
  }, 60_000);
});

describe("opaque original child reservation carries", () => {
  it("refuses fake, copied, wrong-request, cross-context and consumed handles without issuing another cumulative START", async () => {
    const hook = await import("data:text/javascript;base64," + Buffer.from(FULL_WINDOW_CONTEXT).toString("base64") + "#" + crypto.randomUUID());
    const campaign = Object.freeze({}), request = { url: paypal, sourceId: "test-source", attemptId: "test-attempt" };
    let admitted = 0, token;
    hook.installScopedReservation((_identity, candidate, input) => {
      if (candidate !== campaign || input !== request) throw Error("TEST_UNAUTHENTICATED_CAMPAIGN");
      admitted++;
      return { request, ledgerPath: "/TEST/no-file", offset: 1, recordHash: "a".repeat(64) };
    });
    hook.installFullWindow({ CatalogLedger: class {}, source: (_args, run) => run(Object.freeze({}), null, null) });
    expect(() => hook.reserveScopedWindowStart(campaign, request)).toThrow(/CONTEXT_REQUIRED/);
    await hook.fullWindowSource([], async () => {
      expect(() => hook.reserveScopedWindowStart({ ...campaign }, request)).toThrow(/UNAUTHENTICATED/);
      token = hook.reserveScopedWindowStart(campaign, request);
      for (const invalid of [{}, { ...token }, JSON.parse(JSON.stringify(token))])
        expect(() => hook.withScopedDispatch(invalid, () => {})).toThrow(/RESERVATION_REQUIRED/);
      await hook.withScopedDispatch(token, () => {
        expect(() => hook.consumeScopedReservation(onepay, request.sourceId, request.attemptId)).toThrow(/RESERVATION_REQUIRED/);
        expect(() => hook.consumeScopedReservation(paypal, "wrong-source", request.attemptId)).toThrow(/RESERVATION_REQUIRED/);
        expect(() => hook.consumeScopedReservation(paypal, request.sourceId, "wrong-attempt")).toThrow(/RESERVATION_REQUIRED/);
        const carried = hook.consumeScopedReservation(paypal, request.sourceId, request.attemptId);
        expect(carried.request).toBe(request);
        expect(() => hook.consumeScopedReservation(paypal, request.sourceId, request.attemptId)).toThrow(/RESERVATION_REQUIRED/);
      });
      expect(() => hook.withScopedDispatch(token, () => {})).toThrow(/RESERVATION_REQUIRED/);
    });
    await hook.fullWindowSource([], () => {
      expect(() => hook.withScopedDispatch(token, () => {})).toThrow(/RESERVATION_REQUIRED/);
    });
    expect(admitted).toBe(1);
  });
});
