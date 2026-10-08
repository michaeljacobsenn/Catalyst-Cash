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
import { fileURLToPath, pathToFileURL } from "node:url";
import { createOfflineRoleAuthority, native, offlineRoot, seed } from "./test-helpers/bounded-offline.mjs";
import { prepareScopedNativeAnchor } from "./test-helpers/scoped-native-anchor.mjs";
import { bootstrapScopedQualification, stageScopedQualification } from "./test-helpers/scoped-qualification-bootstrap.mjs";
import { runPairedScopedMaintenanceHarness } from "./test-helpers/scoped-maintenance-harness.mjs";
import { authenticateScopedAuthorityPair } from "./test-helpers/scoped-authority-pair.mjs";
import { createScopedWorkerPipeline } from "./test-helpers/scoped-worker-pipeline.mjs";
import { resolveExactTuple } from "./freshness-exact-tuple.mjs";
import { initializeCalendar, latestCalendarOccurrence } from "./freshness-calendar-owner.mjs";
import { initializeScopedOccurrenceState, reconcileScopedOccurrence, scopedOccurrenceStatus } from "./freshness-scoped-occurrence.mjs";
import { initializeOutbox, outboxStatus } from "./freshness-notification-outbox.mjs";
import { compileProductionScopedOccurrence, productionScopedRunBridge } from "./freshness-maintenance-bridge.mjs";
import { spawnSync } from "node:child_process";
import { handleCatalogControlRoute } from "../worker/src/routes/catalogControlRoutes.js";
import { initializeA6AuthorityRevocationFloor } from "./a6-authority-revocation-floor.mjs";
import { a6IssuancePolicyHash } from "../shared/a6BoundedPilotAuthority.js";
import { a6UnsignedAuthorityHash } from "../shared/a6AuthorityRevocation.js";
import { signTestStandingPolicy } from "./test-helpers/a6-standing-test-signer.mjs";
import { signCatalogEnvelope } from "../shared/catalogEnvelopeSignature.js";
import { ACTIVE_CATALOG_SIGNING_KEY_ID } from "../shared/catalogSigningKeys.js";
import { sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";
import { a6PilotScopeNameForRecords } from "../shared/a6PilotScopes.js";
import { deriveRewardsAvailabilityRecords } from "../shared/rewardsRecordIdentity.js";
import { resolveRewardsRecordInventory } from "../shared/rewardsRecordInventory.js";
import { hashCatalogValueSync } from "../shared/catalogValueHash.js";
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

test("authenticated A/B pair completes one durable SCOPED claim through the qualified selector, real child, compiler, Worker SQL and one injected delivery, then refuses replay and substitution", async t => {
  assert.equal(process.env.OPTION_B_EXACT_TUPLE, "true", "exact governed harness required");
  const candidateRoot = process.env.OPTION_B_CANDIDATE_ROOT, frozenApp = process.env.OPTION_B_FROZEN_APP, manifestFile = process.env.OPTION_B_MANIFEST;
  const pilot = JSON.parse(fs.readFileSync(manifestFile, "utf8"));
  // The manifest the harness was given (the canonical ten-record one, or the two-record successor), read from this checkout.
  const originalManifestName = process.env.OPTION_B_ORIGINAL_MANIFEST || "catalog/option-b-pilot-manifest.json";
  assert.match(originalManifestName, /^catalog\/option-b-pilot-manifest(-[a-z0-9-]+)?\.json$/);
  const originalManifest = JSON.parse(fs.readFileSync(path.join(ROOT, originalManifestName), "utf8"));
  const exactTuple = resolveExactTuple(pilot.localMaintenanceTuple, candidateRoot);
  const { verifyRuntimePackageIntegrity } = await native("lib/runtime-package-integrity.mjs");
  const runtimeRootHash = verifyRuntimePackageIntegrity({ root: candidateRoot }).rootHash;
  // Pins come only from the exact tuple this harness generated, never from request JSON.
  const qualification = await bootstrapScopedQualification({ implementationRoot: ROOT, applicationRoot: frozenApp, candidateRoot,
    runtimeRootHash, manifestDigest: pilot.manifestDigest, originalManifest, manifestFile, exactTuple, ledgerPath: process.env.OPTION_B_DISPOSABLE_LEDGER },
  { moduleURL: process.env.OPTION_B_SELECTION_MODULE });
  assert.equal(qualification.evidence.tupleDigest, exactTuple.digest);
  const h = offlineRoot(t);
  const stage = await stageScopedQualification(qualification, { output: path.join(h.root, "stage"),
    priorRuntime: process.env.OPTION_B_PRIOR_RUNTIME, fullPlist: process.env.OPTION_B_FULL_PLIST });
  assert.equal(stage.nativeVerifier.rootHash, "d8bde86b9f27dbfdbb15ebb1f057852f9225aeaf5be8ed1257bfad11fb30cf13");
  assert.notEqual(stage.nativeVerifier.rootHash, stage.prior.rootHash, "the native reader is a separate qualified package");
  const stagedReader = await import(pathToFileURL(path.join(stage.directory, "native-verifier/lib/catalog-record-html-proof.mjs")).href);
  assert.equal(stagedReader.CATALOG_RECORD_HTML_PROOF_RENDERED_LOCATOR_VERSION, 5);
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
  // The supplied manifest's approved scope and its group count (ten for the original pilot, two for the limited one).
  const scope = a6PilotScopeNameForRecords(pilot.selectedRecords.map((row) => row.recordId));
  assert.ok(scope, "the supplied manifest is exactly an approved scope");
  const groups = pilot.sourceGroups.length;
  // The disposable ledger opens at the manifest's own baseline (431, or the two-record successor's 453).
  const baseline = pilot.accounting.baselineStarts;
  for (let group = 0; group < groups; group += 1) seed(h.ledgerPath, 1, group, scope);
  const ledgerPrefix = fs.readFileSync(h.ledgerPath);
  const validFrom = new Date(Date.now() - 60000).toISOString(), validUntil = new Date(Date.now() + 600000).toISOString();
  // One official-host trust store, as in production: the keys that signed the FULL anchor's
  // evidence are the A6 reviewer/judge keys the policy names and the child's environment reads.
  const roleAuthority = await createOfflineRoleAuthority(h.root, { manifestDigest: pilot.manifestDigest, scope, lifecycleId, authorityId: lifecycleId + "-e1",
    authorityEpoch: 1, appSnapshotCommit: pilot.applicationSnapshotCommit, runtimeRootHash, selectionHash: stage.selectionHash,
    sourceGroupsHash: sha256Canonical(pilot.sourceGroups), releaseBindingHash, releaseBundle: bundle, releaseBinding: binding, validFrom, validUntil }, { hostTrust: f.trust });
  assert.equal(roleAuthority.trustStoreCanonicalHash, f.trust.trustStoreCanonicalHash, "A6 role trust is the FULL anchor's host trust");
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
    ledgerPath: h.ledgerPath, ledgerPrefixSha256: sha256(ledgerPrefix), ledgerPrefixRecords: baseline + groups, ledgerPrefixStarts: baseline + groups,
    globalConsumedStarts: baseline + groups, pilotConsumedStarts: groups, groupConsumedStarts: Array(groups).fill(1),
    futurePilotStarts: 4 * groups, futureGroupStarts: Array(groups).fill(4), choiceARemainingStarts: 569 - baseline - 5 * groups, reserveStarts: 31, globalCeiling: 600 };
  let standingPolicy = { pending: true };
  const policy = { schemaVersion: 2, type: "a6-bounded-pilot-issuance-policy", scope,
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
    budget: { baselineStarts: baseline + groups, choiceARemainingStarts: 569 - baseline - 5 * groups, globalCeiling: 600, pilotMaxStarts: 4 * groups, reserveStarts: 31, sourceGroupMaxStarts: 4 },
    validity: { authorityMaxSeconds: 3600, clockSkewSeconds: 300, judgeMaxSeconds: 1800, reviewerMaxSeconds: 3600 } };
  // Schema 2: scoped standing keys (never the official-host keys), bound to this exact policy.
  standingPolicy = await signTestStandingPolicy(policy, { owner, windowStart: validFrom, windowEnd: validUntil, maxRenewals: 1, policyId: "paired-standing-policy" });
  policy.standingPolicy = standingPolicy;
  const shared = { schemaVersion: 3, type: "governed-bounded-pilot-authorization", lifecycleId, authorityId: lifecycleId + "-e1",
    authorityEpoch: 1, supersedes: null, scope, allocation, standingPolicy, closedAggregates: true,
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
  assert.ok(selected, JSON.stringify(result.outcome));
  assert.equal(selected.code, 0);
  assert.equal(selected.runtimeRoot, path.join(stage.directory, "runtime"), "the child ran from the staged sealed copy");
  for (const [key, value] of Object.entries({ admissionCanonicalHash: authenticated.admissionHash,
    executionCanonicalHash: authenticated.executionHash, executionBytesHash: sha256(JSON.stringify(execution)),
    claimToken: claim.claimToken, attemptId: selected.attemptId, occurrence, owner, ownerEpoch: 1,
    selectionHash: stage.selectionHash, authorityEpoch: 1, cohortHash: context.cohortHash })) {
    assert.equal(selected.authorityEvidence[key], value, `retained attempt evidence ${key}`);
  }
  assert.deepEqual(compiled.reportCapability.authorityEvidence, selected.authorityEvidence);
  // C8: the two merchant-restricted program cards are never certified as their CASH catalog rows. The fixture's reasoned
  // debt is those two and the two held Costco cards, counted only inside the manifest's scope (the two-record scope: none).
  const selectedIds = pilot.selectedRecords.map((record) => record.recordId);
  const restrictedInScope = ["rewards-card:l-l-bean-mastercard", "rewards-card:t-mobile-visa"].filter((id) => selectedIds.includes(id));
  // Current synthetic facts retain both records as debt but correctly name their
  // restricted currencies; only historical CASH rows produce the mismatch reason.
  const currencyMismatchInScope = pilot.selectedRecords.filter(record => restrictedInScope.includes(record.recordId)
    && record.requiredAssertions.some(assertion => assertion.fieldPath === '/currency' && assertion.value === 'CASH'))
    .map(record => record.recordId).sort();
  const fixtureDebt = restrictedInScope.length + ["rewards-card:costco-anywhere-visa-business-card-by-citi",
    "rewards-card:costco-anywhere-visa-card-by-citi"].filter((id) => selectedIds.includes(id)).length;
  assert.deepEqual(compiled.accounting, { recordDenominator: 341, selectedRecordCount: selectedIds.length,
    eligibleRecordCount: selectedIds.length - fixtureDebt, selectedDebtRecordCount: fixtureDebt,
    unavailableRecordCount: 341 - (selectedIds.length - fixtureDebt) },
  JSON.stringify(compiled.nativeOutcomes.filter(outcome => !outcome.runtimeBindingPrepared)));
  assert.deepEqual(compiled.nativeOutcomes.filter(outcome => outcome.reasonCodes?.includes("RESTRICTED_PROGRAM_CURRENCY_MISMATCH"))
    .map(outcome => outcome.recordId).sort(), currencyMismatchInScope);
  const inventoryRecords = deriveRewardsAvailabilityRecords(JSON.parse(fs.readFileSync("public/data/catalog.json")).REWARDS_CATALOG);
  assert.equal(resolveRewardsRecordInventory(inventoryRecords).identitySetHash,
    "cf0bf341fe634e67401a7889a0cda90bc9ca16dddd20c4c4e109f21b25e9cb25");
  const q4Ids = ["rotating:chase-freedom:2026-Q4", "rotating:chase-freedom-flex:2026-Q4"];
  const additions = inventoryRecords.filter(row => q4Ids.includes(row.recordId))
    .sort((left, right) => left.recordId.localeCompare(right.recordId));
  assert.equal(hashCatalogValueSync(additions.map(row => [row.surfaceId, row.recordId, row.recordValueHash])),
    "3f27b2f913a3b2fd847bc1bcba23519769a6e423e854f0645aad742f99ab91af");
  for (const id of q4Ids) {
    assert.equal(selectedIds.includes(id), false, "Q4 additions have no selected scope authority");
    assert.equal(compiled.nativeOutcomes.some(row => row.recordId === id && row.runtimeBindingPrepared),
      false, "Q4 additions remain unavailable without an eligible native binding");
  }
  assert.equal(compiled.reportCapability.publicationAuthorization, false);
  const rows = () => scopedOccurrenceStatus(maintenanceRoot).rows;
  assert.equal(rows().length, 1);
  assert.deepEqual(rows()[0].executionEvidence, selected.authorityEvidence);
  assert.deepEqual(rows()[0].report.payload.authorityEvidence, selected.authorityEvidence);
  assert.equal(worker.submissions.length, 1);
  assert.deepEqual(worker.submissions[0].authorityEvidence, selected.authorityEvidence);
  const starts = fs.readFileSync(h.ledgerPath, "utf8").trim().split("\n").map(JSON.parse)
    .filter(row => row.type === "START" && row.campaign.startsWith("approved-option-b-"));
  assert.equal(starts.length, 2 * groups, "one prior seeded start per group plus exactly one real dispatch per group");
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

  // The production bridge's own compile step — the function `--supervised` calls after the
  // child returns — over this real attempt, with the real compiler, the accepted prior
  // runtime and the real FULL record release. The harness wrapper above proved the compiler;
  // this proves the bridge's assembly of its inputs and its refusals. B is passed as the
  // authority because B is the document the child executed under; in production the bridge
  // passes the admitted authority, which is that same document.
  const sealedVariant = (mutate) => {
    const directory = fs.mkdtempSync(path.join(h.root, "release-variant-"));
    for (const name of fs.readdirSync(fullAnchor.directory)) fs.copyFileSync(path.join(fullAnchor.directory, name), path.join(directory, name));
    const { bundleCanonicalHash: _sealed, ...base } = JSON.parse(fs.readFileSync(path.join(directory, "manifest.json"), "utf8"));
    mutate(base);
    fs.writeFileSync(path.join(directory, "manifest.json"), JSON.stringify({ ...base, bundleCanonicalHash: f.control.hashJson(base) }, null, 2) + "\n");
    return directory;
  };
  const compileArgs = { selection: stage, authority: execution, config: { nativeReleaseDirectory: fullAnchor.directory }, execution: selected, manifest: pilot, now, ledgerPath: h.ledgerPath };
  await t.test("the production compile step reproduces the harness compilation over the same attempt", async () => {
    const produced = await compileProductionScopedOccurrence(compileArgs);
    assert.deepEqual(produced.accounting, compiled.accounting);
    assert.deepEqual(produced.nativeOutcomes, compiled.nativeOutcomes);
    assert.deepEqual(produced.reportCapability, compiled.reportCapability);
    assert.equal(produced.reportCapability.fullAnchor.nativeReleaseId, fullAnchor.verified.manifest.releaseId);
    assert.equal(produced.reportCapability.fullAnchor.appSnapshotCommit, stage.app.applicationSnapshotCommit);
    assert.match(produced.reportCapability.fullAnchor.nativeBridgeHash, /^[a-f0-9]{64}$/);
    assert.equal(produced.reportCapability.fullAnchor.nativeBridgeHash, fullAnchor.verified.receiptBridge.document.bundleCanonicalHash, "the anchor named is the bridge the reader authenticated");
    assert.equal(f.ledger.db.prepare("SELECT COUNT(*) AS n FROM attempts WHERE run_kind='SCOPED'").get().n, 1, "compilation reads; it never writes an attempt");
    assert.deepEqual(fs.readFileSync(h.ledgerPath), ledgerAfter, "compilation spends nothing");
  });
  await t.test("a stale FULL record release is refused by age, with the runtime's code, before any outcome exists", async () => {
    const stale = sealedVariant((base) => { base.generatedAt = new Date(Date.parse(now) - 8 * 86_400_000).toISOString(); });
    await assert.rejects(compileProductionScopedOccurrence({ ...compileArgs, config: { nativeReleaseDirectory: stale } }), (error) => error.code === "RECORD_RELEASE_STALE");
  });
  await t.test("a FULL record release for another application snapshot is refused as invalid, not consumed", async () => {
    const other = sealedVariant((base) => { base.appSnapshotCommit = "0".repeat(39) + "1"; });
    await assert.rejects(compileProductionScopedOccurrence({ ...compileArgs, config: { nativeReleaseDirectory: other } }),
      (error) => error.code === "RECORD_RELEASE_INVALID" && /app commit differs/.test(error.message));
    await assert.rejects(compileProductionScopedOccurrence({ ...compileArgs, config: { nativeReleaseDirectory: path.join(h.root, "absent-release") } }), (error) => error.code === "RECORD_RELEASE_PATH_UNSAFE");
  });
  await t.test("an execution that does not agree with the admitted authority and verified selection is refused before the attempt is read", async () => {
    // The A/B boundary itself: A admitted, B executed. The compile step refuses A's view of a B execution.
    await assert.rejects(compileProductionScopedOccurrence({ ...compileArgs, authority: admission }), /SCOPED_EXECUTION_BINDING_MISMATCH/);
    await assert.rejects(compileProductionScopedOccurrence({ ...compileArgs, execution: { ...selected, runtimeRootHash: "9".repeat(64) } }), /SCOPED_EXECUTION_BINDING_MISMATCH/);
    await assert.rejects(compileProductionScopedOccurrence({ ...compileArgs, execution: { ...selected, watcherEnvironment: { ...selected.watcherEnvironment, CATALOG_WATCHER_TRANSPORT_TRUST_STORE_SHA256: "9".repeat(64) } } }), /SCOPED_EXECUTION_BINDING_MISMATCH/);
    await assert.rejects(compileProductionScopedOccurrence({ ...compileArgs, execution: { ...selected, code: 78 } }), /SCOPED_EXECUTION_RESULT_REQUIRED/);
    await assert.rejects(compileProductionScopedOccurrence({ ...compileArgs, execution: { ...selected, runtimeRoot: path.join(h.root, "elsewhere") } }), /SCOPED_EXECUTION_BINDING_MISMATCH/);
    // Disagreement is refused before the anchor is even opened: a stale release behind a mismatch never reports as stale.
    const staleBehindMismatch = sealedVariant((base) => { base.generatedAt = new Date(Date.parse(now) - 8 * 86_400_000).toISOString(); });
    await assert.rejects(compileProductionScopedOccurrence({ ...compileArgs, authority: admission, config: { nativeReleaseDirectory: staleBehindMismatch } }), /SCOPED_EXECUTION_BINDING_MISMATCH/);
    await assert.rejects(compileProductionScopedOccurrence({ ...compileArgs, config: {} }), /SCOPED_COMPILE_INPUTS_REQUIRED/);
    await assert.rejects(compileProductionScopedOccurrence({ ...compileArgs, execution: { ...selected, attemptId: "attempt-substituted" } }), /attempt is not an immutable published commit/);
  });
  // The production bridge itself, in its settle-only composition (`--reconcile`): real TEST-pinned
  // admission of A, the real selector verification, the real HTTPS transport over an injected
  // fetch into the real Worker route and SQL, and a claim a dead process left behind.
  await t.test("the production bridge settles an interrupted claim: closed as interrupted, reported INCOMPLETE, notified, nothing executed or spent", async () => {
    const previousHome = process.env.HOME;
    const home = fs.mkdtempSync(path.join(h.root, "home-"));
    process.env.HOME = home;
    try {
      const referenceDirectory = path.join(home, ".config", "catalystcash", "freshness");
      fs.mkdirSync(referenceDirectory, { recursive: true, mode: 0o700 });
      const referenceFile = path.join(referenceDirectory, "scoped-report-token");
      const bridgeWorker = createScopedWorkerPipeline({ context, authority: { authorityId: shared.authorityId, authorityEpoch: 1 }, pilot });
      t.after(() => bridgeWorker.close());
      fs.writeFileSync(referenceFile, `${bridgeWorker.env.CATALOG_CONTROL_SCOPED_REPORT_TOKEN}\n`, { mode: 0o400 });
      const bridgeRoot = path.join(h.root, "bridge-protected"); fs.mkdirSync(bridgeRoot, { mode: 0o700 });
      const maintenance = fs.realpathSync(fs.mkdtempSync(path.join(ROOT, ".tmp-paired-production-")));
      t.after(() => fs.rmSync(maintenance, { recursive: true, force: true }));
      initializeCalendar(maintenance, { owner, now }); initializeScopedOccurrenceState(maintenance, { owner, now }); initializeOutbox(maintenance, owner);
      const policyFile = path.join(h.root, "issuance-policy.json");
      fs.writeFileSync(policyFile, JSON.stringify(policy), { mode: 0o600 });
      fs.writeFileSync(path.join(bridgeRoot, "scoped-run.json"), JSON.stringify({ schemaVersion: 1, type: "production-scoped-run", maintenanceRoot: maintenance, owner, epoch: 1,
        policyFile, nativeReleaseDirectory: fullAnchor.directory, endpoint: "https://api.catalystcash.test", reportCredentialRef: `file:${referenceFile}`, timeoutMs: 5000 }), { mode: 0o600 });
      const fetch = async (url, init) => {
        const request = new Request(url, { method: init.method, headers: init.headers, body: init.body });
        return handleCatalogControlRoute({ request, url: new URL(request.url), env: bridgeWorker.env, workerLog() {} });
      };
      // A previous process claimed today's occurrence under this authority — in the production
      // bridge's own claim shape, admission and execution being one document (A/A evidence) —
      // and died before a report existed.
      const dead = { root: maintenance, owner, epoch: 1, now, assignment: { selectionHash: stage.selectionHash, stageRoot: bridgeRoot, cohort },
        authority: { id: shared.authorityId, epoch: 1, validFrom, validUntil, selectionHash: stage.selectionHash, cohortHash: context.cohortHash, allocation, manifestDigest: pilot.manifestDigest,
          appSnapshotCommit: pilot.applicationSnapshotCommit, runtimeRootHash, releaseBindingHash, sourceGroupsHash: allocation.sourceGroupsHash },
        admissionAuthorityHash: authenticated.admissionHash,
        authorityEvidence: { admissionCanonicalHash: authenticated.admissionHash, executionCanonicalHash: authenticated.admissionHash, executionBytesHash: sha256(JSON.stringify(admission)) } };
      const module = new URL("./freshness-scoped-occurrence.mjs", import.meta.url).href;
      const child = spawnSync(process.execPath, ["--input-type=module", "-e", `import { runScopedOccurrence } from ${JSON.stringify(module)}; await runScopedOccurrence({ ...${JSON.stringify(dead)}, execute: async () => process.exit(74), report: async () => {} });`], { encoding: "utf8" });
      assert.equal(child.status, 74, child.stderr);
      assert.equal(scopedOccurrenceStatus(maintenance).rows[0].status, "CLAIMED");
      const ledgerBeforeSettle = fs.readFileSync(h.ledgerPath);
      const settled = await productionScopedRunBridge({ root: bridgeRoot, stage: stage.directory, authority: admission, authorityBytes: Buffer.from(JSON.stringify(admission)),
        executeSelection: async () => { throw new Error("SCOPED_EXECUTION_MUST_NOT_RUN"); }, verifySelection: selector.verifyExecutableSelection,
        fetch, now, pinnedKeys: { [ACTIVE_CATALOG_SIGNING_KEY_ID]: a.publicKey }, claimNew: false });
      assert.equal(settled.mode, "PRODUCTION_SCOPED_RUN");
      assert.equal(settled.binding.digest, exactTuple.digest);
      assert.deepEqual({ authorityId: settled.admission.authorityId, authorityHash: settled.admission.authorityHash }, { authorityId: shared.authorityId, authorityHash: authenticated.admissionHash });
      assert.equal(settled.reconciliation.length, 1);
      assert.deepEqual({ before: settled.reconciliation[0].before, status: settled.reconciliation[0].status, interrupted: settled.reconciliation[0].interrupted, live: settled.reconciliation[0].live }, { before: "CLAIMED", status: "FAILED", interrupted: true, live: false });
      assert.equal(settled.occurrence, null, "settle-only: nothing claimed");
      assert.equal(settled.code, 78);
      assert.equal(settled.credential, "file:.config/catalystcash/freshness/scoped-report-token");
      assert.ok(!JSON.stringify(settled).includes(bridgeWorker.env.CATALOG_CONTROL_SCOPED_REPORT_TOKEN), "the receipt never carries the token");
      const stored = await bridgeWorker.status();
      assert.equal(stored.report.status, "INCOMPLETE");
      const interruptedPayload = JSON.parse(stored.report.payload_json);
      assert.deepEqual(interruptedPayload.outcomes.map(row => row.reasons), Array(groups).fill(["SCOPED_EXECUTION_INTERRUPTED"]));
      // The Worker accepted the evidence-bearing shape: a null attempt with capture and compilation unavailable.
      assert.equal(interruptedPayload.authorityEvidence.attemptId, null);
      assert.equal(interruptedPayload.authorityEvidence.admissionCanonicalHash, authenticated.admissionHash);
      assert.deepEqual([interruptedPayload.capture.status, interruptedPayload.compilation.status], ["unavailable", "unavailable"]);
      assert.equal(settled.notification.status, "PUBLISHED");
      assert.equal(settled.notification.messages[0].occurrence, occurrence);
      assert.match(fs.readFileSync(path.join(maintenance, "tasks", `${outboxStatus(maintenance).messages[0].revision}.txt`), "utf8"), /interrupted before a report was persisted/);
      assert.deepEqual(fs.readFileSync(h.ledgerPath), ledgerBeforeSettle, "settlement spends nothing");
      assert.equal(f.ledger.db.prepare("SELECT COUNT(*) AS n FROM attempts WHERE run_kind='SCOPED'").get().n, 1, "settlement never re-executes");
      // Settled is settled: the same invocation again reconciles nothing new and republishes nothing.
      const again = await productionScopedRunBridge({ root: bridgeRoot, stage: stage.directory, authority: admission, authorityBytes: Buffer.from(JSON.stringify(admission)),
        executeSelection: async () => { throw new Error("SCOPED_EXECUTION_MUST_NOT_RUN"); }, verifySelection: selector.verifyExecutableSelection,
        fetch, now, pinnedKeys: { [ACTIVE_CATALOG_SIGNING_KEY_ID]: a.publicKey }, claimNew: false });
      assert.deepEqual(again.reconciliation, []);
      assert.equal(again.notification.status, "QUIET");
      assert.equal(outboxStatus(maintenance).messages.length, 1);
      assert.equal(again.code, 0);
    } finally { process.env.HOME = previousHome; }
  });
  console.log(JSON.stringify({ exactTuple: exactTuple.digest, stageHash: stage.selectionHash, runtimeRootHash, occurrence,
    admissionCanonicalHash: authenticated.admissionHash, executionCanonicalHash: authenticated.executionHash,
    executionBytesHash: sha256(JSON.stringify(execution)), attemptId: selected.attemptId, claimToken: claim.claimToken,
    accounting: compiled.accounting, delivery: worker.requests.length, enabled: false, transport: "INJECTED_ONLY" }));
});
