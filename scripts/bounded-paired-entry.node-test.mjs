// Run only through the exact governed harness, after the reviewed source freeze.
// Independently pinned TEST admission A and execution B drive one durable SCOPED claim
// through the bootstrapped qualification, the generated selector, the real child, the
// exact-attempt compiler, the authenticated Worker route/SQL/status, the durable outbox
// and one immutable-recipient injected delivery. Local TEST material only; nothing here
// issues, installs, schedules or activates anything.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { register } from "node:module";
import { fileURLToPath } from "node:url";
import { createOfflineRoleAuthority, native, offlineRoot, seed } from "./test-helpers/bounded-offline.mjs";
import { prepareScopedNativeAnchor } from "./test-helpers/scoped-native-anchor.mjs";
import { bootstrapScopedQualification, stageScopedQualification } from "./test-helpers/scoped-qualification-bootstrap.mjs";
import { runPairedScopedMaintenanceHarness } from "./test-helpers/scoped-maintenance-harness.mjs";
import { authenticateScopedAuthorityPair } from "./test-helpers/scoped-authority-pair.mjs";
import { createScopedWorkerPipeline } from "./test-helpers/scoped-worker-pipeline.mjs";
import { resolveExactTuple } from "./freshness-exact-tuple.mjs";
import { initializeCalendar, latestCalendarOccurrence } from "./freshness-calendar-owner.mjs";
import { initializeScopedOccurrenceState, reconcileScopedOccurrence, scopedOccurrenceStatus } from "./freshness-scoped-occurrence.mjs";
import { initializeA6AuthorityRevocationFloor } from "./a6-authority-revocation-floor.mjs";
import { a6IssuancePolicyHash } from "../shared/a6BoundedPilotAuthority.js";
import { a6UnsignedAuthorityHash } from "../shared/a6AuthorityRevocation.js";
import { standingCoreHash, standingSigningBytes } from "../shared/a6CaptureStandingPolicy.js";
import { signCatalogEnvelope } from "../shared/catalogEnvelopeSignature.js";
import { ACTIVE_CATALOG_SIGNING_KEY_ID } from "../shared/catalogSigningKeys.js";
import { sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";
register("./bounded-native-loader.mjs", import.meta.url);
// The protected selector hands the child a sanitized environment without TMPDIR, so the
// offline child resolves os.tmpdir() to /tmp for its authority/ledger isolation checks. This
// process aligns its own temp root with that before any fixture root is created, so the
// parent-side compiler and pair checks and the child agree on one bounded-offline- root.
// This runs after the hoisted imports, none of which reads os.tmpdir() at module scope, and it
// is process-global: node --test isolates each file in its own process.
process.env.TMPDIR = "/tmp";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sha256 = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const EXECUTION_KEY_ID = "test-execution";

async function keyPair(keyId) {
  const pair = await crypto.webcrypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const privateKeyPkcs8 = Buffer.from(await crypto.webcrypto.subtle.exportKey("pkcs8", pair.privateKey)).toString("base64url");
  const publicKey = Buffer.from(await crypto.webcrypto.subtle.exportKey("spki", pair.publicKey)).toString("base64url");
  const sign = async value => {
    const { signature: _signature, ...unsigned } = value;
    return signCatalogEnvelope(unsigned, { keyId, privateKeyPkcs8, subtle: crypto.webcrypto.subtle });
  };
  return { publicKey, sign };
}

// Standing capture policy signed by the same reviewer/judge keys the runtime trust store pins.
async function signedStandingPolicy(roleAuthority, { owner, validFrom, validUntil }) {
  const core = { schemaVersion: 1, type: "a6-capture-standing-policy", policyId: "paired-standing-policy",
    ownerPrincipalId: owner, ownerEpoch: 1, windowStart: validFrom, windowEnd: validUntil,
    timezone: "America/New_York", localOccurrence: "09:00", maxCatchupsPerOccurrence: 1, maxRenewals: 1,
    capabilities: ["CAPTURE_EXACT_COHORT", "REPORT_SCOPED_OUTCOME"], reviewerAuthorization: null, judgeAuthorization: null };
  const hash = await standingCoreHash(core);
  for (const role of ["reviewer", "judge"]) {
    const key = roleAuthority.standingRoleKeys[role];
    const authorization = { schemaVersion: 1, type: "a6-capture-standing-role-authorization",
      role: role.toUpperCase(), capability: "AUTHORIZE_CAPTURE_STANDING_POLICY", policyId: core.policyId,
      standingCoreHash: hash, credentialId: key.credentialId, principalId: key.principalId,
      signatureAlgorithm: "Ed25519", nonce: role + "-paired-standing-nonce-0001", issuedAt: validFrom, expiresAt: validUntil };
    core[role + "Authorization"] = { ...authorization,
      signatureBase64: crypto.sign(null, await standingSigningBytes(authorization), roleAuthority.standingSigners[role]).toString("base64") };
  }
  return core;
}

test("authenticated A/B pair completes one durable SCOPED claim through the qualified selector, real child, compiler, Worker SQL and one injected delivery, then refuses replay and substitution", async t => {
  assert.equal(process.env.OPTION_B_EXACT_TUPLE, "true", "exact governed harness required");
  const candidateRoot = process.env.OPTION_B_CANDIDATE_ROOT, frozenApp = process.env.OPTION_B_FROZEN_APP, manifestFile = process.env.OPTION_B_MANIFEST;
  const pilot = JSON.parse(fs.readFileSync(manifestFile, "utf8"));
  const originalManifest = JSON.parse(fs.readFileSync(path.join(ROOT, "catalog/option-b-pilot-manifest.json"), "utf8"));
  const exactTuple = resolveExactTuple(pilot.localMaintenanceTuple, candidateRoot);
  const { verifyRuntimePackageIntegrity } = await native("lib/runtime-package-integrity.mjs");
  const runtimeRootHash = verifyRuntimePackageIntegrity({ root: candidateRoot }).rootHash;
  // Pins come only from the exact tuple this harness generated, never from request JSON.
  const qualification = await bootstrapScopedQualification({ implementationRoot: ROOT, applicationRoot: frozenApp, candidateRoot,
    runtimeRootHash, manifestDigest: pilot.manifestDigest, originalManifest, manifestFile, exactTuple },
  { moduleURL: process.env.OPTION_B_SELECTION_MODULE });
  assert.equal(qualification.evidence.tupleDigest, exactTuple.digest);
  const h = offlineRoot(t);
  const stage = await stageScopedQualification(qualification, { output: path.join(h.root, "stage"),
    priorRuntime: process.env.OPTION_B_PRIOR_RUNTIME, fullPlist: process.env.OPTION_B_FULL_PLIST });
  assert.deepEqual({ rootHash: stage.candidate.rootHash, manifestDigest: stage.manifestDigest, app: stage.app.applicationSnapshotCommit, scheduled: stage.scheduled },
    { rootHash: runtimeRootHash, manifestDigest: pilot.manifestDigest, app: pilot.applicationSnapshotCommit, scheduled: false });
  const authorityFile = path.join(h.root, "authority.json"), owner = "paired-test-owner";
  const anchorNow = new Date(Date.now() - 15000).toISOString();
  const anchor = await prepareScopedNativeAnchor(t, { pilot, snapshot: stage.app.applicationSnapshotCommit, runtimeRootHash,
    root: h.root, parent: h.root, now: anchorNow, environment: { CATALOG_BOUNDED_PILOT_AUTHORIZATION_PATH: authorityFile } });
  const { f, bundle, binding, fullAnchor, releaseBindingHash, lifecycleId, scopedBodies } = anchor;
  assert.ok(f.stateRoot.startsWith(h.root + path.sep), "execution floor lives inside the pinned harness root");
  // Prior pilot consumption is what a real allocation must account for; the disposable
  // ledger copy receives one prior start per group and never touches the canonical ledger.
  for (let group = 0; group < 10; group += 1) seed(h.ledgerPath, 1, group);
  const ledgerPrefix = fs.readFileSync(h.ledgerPath);
  const validFrom = new Date(Date.now() - 60000).toISOString(), validUntil = new Date(Date.now() + 600000).toISOString();
  const roleAuthority = await createOfflineRoleAuthority(h.root, { manifestDigest: pilot.manifestDigest, lifecycleId, authorityId: lifecycleId + "-e1",
    authorityEpoch: 1, appSnapshotCommit: pilot.applicationSnapshotCommit, runtimeRootHash, selectionHash: stage.selectionHash,
    sourceGroupsHash: sha256Canonical(pilot.sourceGroups), releaseBindingHash, releaseBundle: bundle, releaseBinding: binding, validFrom, validUntil });
  const admissionRoot = path.join(h.root, "admission"); fs.mkdirSync(admissionRoot, { mode: 0o700 });
  const watcherEnvironment = {
    CATALOG_OFFICIAL_HOST_TRUST_STORE_PATH: roleAuthority.trustStorePath,
    CATALOG_OFFICIAL_HOST_TRUST_STORE_SHA256: roleAuthority.trustStoreCanonicalHash,
    CATALOG_WATCHER_TRANSPORT_SIGNING_KEY_PATH: f.transport.context.signingCredential.signingKeyPath,
    CATALOG_WATCHER_TRANSPORT_TRUST_STORE_PATH: f.transport.context.trustStore.trustStorePath,
    CATALOG_WATCHER_TRANSPORT_TRUST_STORE_SHA256: f.transport.context.trustStore.canonicalHash };
  const roles = { appSignerKeyId: ACTIVE_CATALOG_SIGNING_KEY_ID, ...roleAuthority.roles,
    revocationAuthorityId: "test-revocation-authority", watcherPrincipalId: f.transport.context.signingCredential.principalId };
  const allocation = { schemaVersion: 2, type: "a6-pilot-start-allocation", allocationId: "paired-test-allocation",
    appSnapshotCommit: pilot.applicationSnapshotCommit, manifestDigest: pilot.manifestDigest, runtimeRootHash,
    selectionHash: stage.selectionHash, sourceGroupsHash: sha256Canonical(pilot.sourceGroups), releaseBindingHash,
    ledgerPath: h.ledgerPath, ledgerPrefixSha256: sha256(ledgerPrefix), ledgerPrefixRecords: 441, ledgerPrefixStarts: 441,
    globalConsumedStarts: 441, pilotConsumedStarts: 10, groupConsumedStarts: Array(10).fill(1),
    futurePilotStarts: 40, futureGroupStarts: Array(10).fill(4), choiceARemainingStarts: 88, reserveStarts: 31, globalCeiling: 600 };
  const standingPolicy = await signedStandingPolicy(roleAuthority, { owner, validFrom, validUntil });
  const policy = { schemaVersion: 2, type: "a6-bounded-pilot-issuance-policy", scope: "EXACT_TEN_RECORD_CAPTURE",
    appSnapshotCommit: pilot.applicationSnapshotCommit, manifestDigest: pilot.manifestDigest, runtimeRootHash,
    selectionHash: stage.selectionHash, sourceGroupsHash: allocation.sourceGroupsHash, releaseBindingHash,
    releaseBindingReceiptCanonicalHash: f.control.hashJson(anchor.bindingReceipt),
    watcherTrustHash: f.transport.context.trustStore.canonicalHash, watcherPrincipalId: roles.watcherPrincipalId,
    ledgerPath: h.ledgerPath, stateRoot: admissionRoot, releaseBundle: bundle, releaseBinding: binding, roles,
    roleKeys: Object.fromEntries(["reviewer", "judge"].map(role => {
      const key = roleAuthority.standingRoleKeys[role];
      return [role, { credentialId: key.credentialId, principalId: key.principalId, publicKeySpkiBase64: key.publicKeySpkiBase64,
        trustStoreSha256: roleAuthority.trustStoreCanonicalHash, validFrom: key.validFrom, validUntil: key.validUntil }];
    })),
    watcherEnvironment, standingPolicy, allocation,
    budget: { baselineStarts: 441, choiceARemainingStarts: 88, globalCeiling: 600, pilotMaxStarts: 40, reserveStarts: 31, sourceGroupMaxStarts: 4 },
    validity: { authorityMaxSeconds: 3600, clockSkewSeconds: 300, judgeMaxSeconds: 1800, reviewerMaxSeconds: 3600 } };
  const shared = { schemaVersion: 3, type: "governed-bounded-pilot-authorization", lifecycleId, authorityId: lifecycleId + "-e1",
    authorityEpoch: 1, supersedes: null, scope: "EXACT_TEN_RECORD_CAPTURE", allocation, standingPolicy, closedAggregates: true,
    selectionAllowed: true, revoked: false, manifestDigest: pilot.manifestDigest, appSnapshotCommit: pilot.applicationSnapshotCommit,
    runtimeRootHash, selectionHash: stage.selectionHash, sourceGroupsHash: allocation.sourceGroupsHash, releaseBindingHash,
    policyHash: await a6IssuancePolicyHash(policy), releaseBundle: bundle, releaseBinding: binding, ledgerPath: h.ledgerPath,
    watcherPrincipalId: roles.watcherPrincipalId, watcherTrustHash: policy.watcherTrustHash, watcherEnvironment, validFrom, validUntil,
    revocationAuthorization: roleAuthority.revocationAuthorization, roleAuthorizations: roleAuthority.roleAuthorizations };
  // A: SUPERVISED, pinned to the active catalog key id through an independent TEST pin.
  const a = await keyPair(ACTIVE_CATALOG_SIGNING_KEY_ID), b = await keyPair(EXECUTION_KEY_ID);
  const admission = await a.sign({ ...shared, mode: "SUPERVISED", stateRoot: admissionRoot, offlineTransport: null, qualificationPublicKey: null, roles });
  // B: OFFLINE_QUALIFICATION over the native fixture floor, signed by a distinct TEST key.
  const offlineTransport = { bodies: scopedBodies, log: path.join(h.root, "dispatches.jsonl") };
  const execution = await b.sign({ ...shared, mode: "OFFLINE_QUALIFICATION", stateRoot: f.stateRoot, offlineTransport,
    qualificationPublicKey: b.publicKey, roles: { ...roles, appSignerKeyId: EXECUTION_KEY_ID } });
  fs.writeFileSync(authorityFile, JSON.stringify(execution), { mode: 0o600 });
  fs.rmSync(path.join(f.stateRoot, "a6-authority-revocations"), { recursive: true, force: true });
  await initializeA6AuthorityRevocationFloor({ root: path.join(f.stateRoot, "a6-authority-revocations"), authority: execution });
  await initializeA6AuthorityRevocationFloor({ root: path.join(admissionRoot, "a6-authority-revocations"), authority: admission });
  // The pair helper and harness take one Date; the calendar, occurrence and recovery take its ISO instant.
  const nowDate = new Date(Date.now() - 5000), now = nowDate.toISOString();
  const pair = { admission, execution, policy, admissionKeys: { [ACTIVE_CATALOG_SIGNING_KEY_ID]: a.publicKey },
    executionKeyId: EXECUTION_KEY_ID, executionPublicKey: b.publicKey, offlineTransport, harnessRoot: h.root, now: nowDate };
  const authenticated = await authenticateScopedAuthorityPair(pair);
  assert.notEqual(authenticated.admissionHash, authenticated.executionHash);
  assert.equal(authenticated.executionHash, await a6UnsignedAuthorityHash(execution));
  // Protected selection over the staged runtime is cut over with B's exact bytes.
  const protectedRoot = path.join(h.root, "protected"); fs.mkdirSync(protectedRoot, { mode: 0o700 });
  const selector = await import(process.env.OPTION_B_SELECTION_MODULE);
  assert.equal((await selector.cutoverExecutableSelection({ root: protectedRoot, stageDirectory: stage.directory, authorityFile, expectedCurrentHash: null })).state, "COMMITTED");
  const maintenanceRoot = path.join(h.root, "maintenance"); fs.mkdirSync(maintenanceRoot, { mode: 0o700 });
  initializeCalendar(maintenanceRoot, { owner, now });
  initializeScopedOccurrenceState(maintenanceRoot, { owner, now });
  const cohort = pilot.selectedRecords.map(row => row.recordId).sort();
  const requestFile = path.join(h.root, "request.json");
  const request = { owner, epoch: 1, assignment: { selectionHash: stage.selectionHash, cohort } };
  fs.writeFileSync(requestFile, JSON.stringify(request), { mode: 0o600 });
  const occurrence = latestCalendarOccurrence(now).id;
  const context = { occurrence, owner, selectionHash: stage.selectionHash, cohortHash: sha256(JSON.stringify(cohort)) };
  const worker = createScopedWorkerPipeline({ context, authority: { authorityId: shared.authorityId, authorityEpoch: 1 }, pilot });
  t.after(() => worker.close());
  await worker.monitor();
  const compiler = { catalogLedger: f.ledger, nativeRuntimeRoot: f.runtimeRoot, releaseDirectory: fullAnchor.directory };
  const harness = { qualification, pair, requestFile, authorityFile, maintenanceRoot, protectedRoot, stageDirectory: stage.directory, compiler };
  const ledgerBefore = fs.readFileSync(h.ledgerPath);
  // Substituted requests and authority bytes refuse before any claim, spawn or ledger start.
  for (const substituted of [{ ...request, owner: "other-owner" }, { ...request, epoch: 2 },
    { ...request, assignment: { ...request.assignment, selectionHash: "9".repeat(64) } },
    { ...request, assignment: { ...request.assignment, cohort: [...cohort.slice(1), "record-substituted"] } }]) {
    fs.writeFileSync(requestFile, JSON.stringify(substituted));
    await assert.rejects(runPairedScopedMaintenanceHarness({ ...harness, reportScoped: worker.reportScoped }), /SCOPED_HARNESS_ASSIGNMENT_MISMATCH/);
  }
  fs.writeFileSync(requestFile, JSON.stringify(request));
  fs.writeFileSync(authorityFile, JSON.stringify(await b.sign({ ...execution, validUntil: new Date(Date.now() + 700000).toISOString() })));
  await assert.rejects(runPairedScopedMaintenanceHarness({ ...harness, reportScoped: worker.reportScoped }), /SCOPED_HARNESS_AUTHORITY_CHANGED/);
  fs.writeFileSync(authorityFile, JSON.stringify(execution));
  await assert.rejects(runPairedScopedMaintenanceHarness({ ...harness, reportScoped: worker.reportScoped,
    pair: { ...pair, admissionKeys: { [ACTIVE_CATALOG_SIGNING_KEY_ID]: b.publicKey } } }), /authority_signature_invalid/);
  assert.deepEqual(scopedOccurrenceStatus(maintenanceRoot).rows, []);
  assert.deepEqual(fs.readFileSync(h.ledgerPath), ledgerBefore);
  assert.equal(worker.submissions.length, 0);
  // One connected run: the Worker persists the report, then the local acknowledgement is lost.
  const result = await runPairedScopedMaintenanceHarness({ ...harness,
    reportScoped: async payload => { await worker.reportScoped(payload); throw new Error("LOST_ACK"); } });
  assert.equal(result.outcome.status, "REPORT_PENDING", JSON.stringify(result.outcome));
  assert.equal(result.binding.digest, exactTuple.digest);
  assert.deepEqual({ enabled: result.enabled, authority: result.authority }, { enabled: false, authority: "NONE" });
  const { claim, execution: selected, compiled } = result;
  assert.equal(selected.code, 0);
  assert.equal(selected.runtimeRoot, path.join(stage.directory, "runtime"), "the child ran from the staged sealed copy");
  for (const [key, value] of Object.entries({ admissionCanonicalHash: authenticated.admissionHash,
    executionCanonicalHash: authenticated.executionHash, executionBytesHash: sha256(JSON.stringify(execution)),
    claimToken: claim.claimToken, attemptId: selected.attemptId, occurrence, owner, ownerEpoch: 1,
    selectionHash: stage.selectionHash, authorityEpoch: 1, cohortHash: context.cohortHash })) {
    assert.equal(selected.authorityEvidence[key], value, `retained attempt evidence ${key}`);
  }
  assert.deepEqual(compiled.reportCapability.authorityEvidence, selected.authorityEvidence);
  assert.deepEqual(compiled.accounting, { recordDenominator: 339, selectedRecordCount: 10,
    eligibleRecordCount: 8, selectedDebtRecordCount: 2, unavailableRecordCount: 331 },
  JSON.stringify(compiled.nativeOutcomes.filter(outcome => !outcome.runtimeBindingPrepared)));
  assert.equal(compiled.reportCapability.publicationAuthorization, false);
  const rows = () => scopedOccurrenceStatus(maintenanceRoot).rows;
  assert.equal(rows().length, 1);
  assert.deepEqual(rows()[0].executionEvidence, selected.authorityEvidence);
  assert.deepEqual(rows()[0].report.payload.authorityEvidence, selected.authorityEvidence);
  assert.equal(worker.submissions.length, 1);
  assert.deepEqual(worker.submissions[0].authorityEvidence, selected.authorityEvidence);
  const starts = fs.readFileSync(h.ledgerPath, "utf8").trim().split("\n").map(JSON.parse)
    .filter(row => row.type === "START" && row.campaign.startsWith("approved-option-b-"));
  assert.equal(starts.length, 20, "ten prior seeded starts plus exactly ten real dispatches");
  const attempts = f.ledger.db.prepare("SELECT attempt_id FROM attempts WHERE run_kind='SCOPED' AND state='COMMITTED' AND published_at IS NOT NULL").all();
  assert.deepEqual(attempts.map(row => row.attempt_id), [selected.attemptId]);
  // A substituted persisted report refuses recovery before status or resend is consulted.
  const stateFile = path.join(maintenanceRoot, "scoped-occurrences.json"), stateBytes = fs.readFileSync(stateFile);
  const tampered = JSON.parse(stateBytes.toString("utf8"));
  tampered.rows[0].report.payload.authorityEvidence.attemptId = "substituted";
  tampered.rows[0].report.digest = sha256(JSON.stringify(tampered.rows[0].report.payload));
  fs.writeFileSync(stateFile, JSON.stringify(tampered));
  let consulted = 0;
  await assert.rejects(reconcileScopedOccurrence({ root: maintenanceRoot, owner, epoch: 1, now, occurrence,
    report: async () => { consulted += 1; }, status: async () => { consulted += 1; } }), /SCOPED_AUTHORITY_EVIDENCE_MISMATCH/);
  assert.equal(consulted, 0);
  fs.writeFileSync(stateFile, stateBytes);
  // Recovery reconciles from the authenticated Worker status without resend or recapture.
  let resent = 0;
  assert.deepEqual(await reconcileScopedOccurrence({ root: maintenanceRoot, owner, epoch: 1, now, occurrence,
    report: async () => { resent += 1; }, status: worker.status }), { status: "COMPLETED", occurrence, dispatched: 0, reconciled: true });
  assert.equal(resent, 0);
  await worker.verify({ compiled, claim });
  assert.equal(JSON.parse((await worker.status()).report.payload_json).authorityEvidence.attemptId, selected.attemptId);
  // Replay of the same occurrence neither claims, spawns, reports nor delivers again.
  const ledgerAfter = fs.readFileSync(h.ledgerPath);
  const replay = await runPairedScopedMaintenanceHarness({ ...harness, reportScoped: worker.reportScoped });
  assert.deepEqual({ status: replay.outcome.status, dispatched: replay.outcome.dispatched, claim: replay.claim }, { status: "COMPLETED", dispatched: 0, claim: null });
  assert.deepEqual(fs.readFileSync(h.ledgerPath), ledgerAfter);
  assert.equal(rows().length, 1);
  assert.equal(worker.submissions.length, 1);
  assert.equal(worker.requests.length, 1);
  assert.equal(f.ledger.db.prepare("SELECT COUNT(*) AS n FROM attempts WHERE run_kind='SCOPED'").get().n, 1);
  console.log(JSON.stringify({ exactTuple: exactTuple.digest, stageHash: stage.selectionHash, runtimeRootHash, occurrence,
    admissionCanonicalHash: authenticated.admissionHash, executionCanonicalHash: authenticated.executionHash,
    executionBytesHash: sha256(JSON.stringify(execution)), attemptId: selected.attemptId, claimToken: claim.claimToken,
    accounting: compiled.accounting, delivery: worker.requests.length, enabled: false, transport: "INJECTED_ONLY" }));
});
