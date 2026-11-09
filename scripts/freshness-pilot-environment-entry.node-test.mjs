// Run only through the exact governed harness, after the reviewed source freeze.
//
// The production environment module, loaded the way the commands load it, drives one pilot day:
//
//   loader   the pinned module from this implementation checkout, proven to be the exact commit
//   bind     descriptor ↔ configuration, the staged sealed runtime's package root, the pilot
//            ledger through the runtime's verified opener, the registered plan, the cohort's
//            registered sources and hosts, the runtime-verified official-host evidence, and the
//            record-judge custody through the runtime's own loader (TEST trust provisioned by the
//            runtime's own provisioning — never a production key)
//   renew    the production renewal (K-1) over the real launcher, whose child has the real
//            accounting preloaded, the production assembler, the production signer and the
//            accepted reader
//   register the runtime's own `tools/sync-record-release.mjs` from the staged runtime, then
//            promotion into the directory the scoped run reads
//   scoped   the accepted offline scoped qualification (the generated selector, the real child
//            from the staged sealed copy, the real exact-attempt compiler, the Worker route/SQL)
//            compiling against the anchor this day renewed
//   verdict  `evaluateCountedCycle`, which refuses a qualification receipt by design
//
// Two things are substituted, both at the edge the network would be: the capturing child makes
// loopback requests addressed to the cohort's own host names (the launcher and its accounting are
// real), and the scoped half runs under the paired OFFLINE_QUALIFICATION authority because a
// SUPERVISED execution would reach the real hosts. A qualification day can therefore never count,
// and the test asserts that it does not. Local TEST material only; nothing is issued, installed,
// scheduled or activated, and the approved ledger is only ever read (copied) by the fixture.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import test from "node:test";
import { register } from "node:module";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { createOfflineRoleAuthority, native, offlineRoot, seed } from "./test-helpers/bounded-offline.mjs";
import { prepareScopedNativeAnchor } from "./test-helpers/scoped-native-anchor.mjs";
import { bootstrapScopedQualification, stageScopedQualification } from "./test-helpers/scoped-qualification-bootstrap.mjs";
import { runPairedScopedMaintenanceHarness } from "./test-helpers/scoped-maintenance-harness.mjs";
import { authenticateScopedAuthorityPair } from "./test-helpers/scoped-authority-pair.mjs";
import { createScopedWorkerPipeline } from "./test-helpers/scoped-worker-pipeline.mjs";
import { provisionedHostTrust } from "./test-helpers/provisioned-host-trust.mjs";
import { publishDisposableFullAttempt } from "./test-helpers/disposable-native-rewards.mjs";
import { resolveExactTuple } from "./freshness-exact-tuple.mjs";
import { initializeCalendar, latestCalendarOccurrence } from "./freshness-calendar-owner.mjs";
import { initializeScopedOccurrenceState } from "./freshness-scoped-occurrence.mjs";
import { initializeA6AuthorityRevocationFloor } from "./a6-authority-revocation-floor.mjs";
import { anchorCaptureAttempt } from "./freshness-anchor-launcher.mjs";
import { ANCHOR_RENEWAL_CONFIG, RENEWAL_JOURNAL_DIRECTORY, readAnchorRenewalConfiguration, readSigningJournal } from "./freshness-pilot-anchor-renewal.mjs";
import { PILOT_ENVIRONMENT_FILE, bindAnchorRenewalEnvironment } from "./freshness-pilot-environment.mjs";
import { runPilotDailyCycleCommand } from "./freshness-pilot-daily-cycle.mjs";
import { PILOT_ANCHOR_CAMPAIGN } from "./freshness-pilot-anchor-build.mjs";
import { pilotGuidance } from "./freshness-pilot-bootstrap.mjs";
import { a6IssuancePolicyHash } from "../shared/a6BoundedPilotAuthority.js";
import { signTestStandingPolicy } from "./test-helpers/a6-standing-test-signer.mjs";
import { signCatalogEnvelope } from "../shared/catalogEnvelopeSignature.js";
import { ACTIVE_CATALOG_SIGNING_KEY_ID } from "../shared/catalogSigningKeys.js";
import { sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";
import { OFFLINE_SOURCE_LEDGER } from "./test-helpers/bounded-offline.mjs";
import { A6_PILOT_SCOPES, a6PilotScopeNameForRecords } from "../shared/a6PilotScopes.js";
register("./bounded-native-loader.mjs", import.meta.url);
// As in bounded-paired-entry: the protected selector hands the child an environment without
// TMPDIR, so this process aligns its own temporary root with the child's before creating any.
process.env.TMPDIR = "/tmp";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const WORKLOAD = path.join(ROOT, "scripts/test-helpers/anchor-capture-workload.mjs");
const sha256 = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");
const EXECUTION_KEY_ID = "test-execution";
const bareHost = (url) => new URL(url).hostname.toLowerCase().replace(/^www\./u, "");
const writeProtected = (file, value) => { fs.writeFileSync(file, JSON.stringify(value, null, 2) + "\n", { mode: 0o600 }); fs.chmodSync(file, 0o600); };

async function keyPair(keyId) {
  const pair = await crypto.webcrypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const privateKeyPkcs8 = Buffer.from(await crypto.webcrypto.subtle.exportKey("pkcs8", pair.privateKey)).toString("base64url");
  const publicKey = Buffer.from(await crypto.webcrypto.subtle.exportKey("spki", pair.publicKey)).toString("base64url");
  const sign = async (value) => {
    const { signature: _signature, ...unsigned } = value;
    return signCatalogEnvelope(unsigned, { keyId, privateKeyPkcs8, subtle: crypto.webcrypto.subtle });
  };
  return { publicKey, sign };
}


test("the production environment, loaded from the verified snapshot checkout, drives renewal, registration, scoped processing and acceptance for one pilot day — and a qualification day does not count", async (t) => {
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
  const qualification = await bootstrapScopedQualification({ implementationRoot: ROOT, applicationRoot: frozenApp, candidateRoot,
    runtimeRootHash, manifestDigest: pilot.manifestDigest, originalManifest, manifestFile, exactTuple, ledgerPath: process.env.OPTION_B_DISPOSABLE_LEDGER },
  { moduleURL: process.env.OPTION_B_SELECTION_MODULE });
  const h = offlineRoot(t);
  const stage = await stageScopedQualification(qualification, { output: path.join(h.root, "stage"),
    priorRuntime: process.env.OPTION_B_PRIOR_RUNTIME, fullPlist: process.env.OPTION_B_FULL_PLIST });
  const stagedRuntime = path.join(stage.directory, "runtime");
  const authorityFile = path.join(h.root, "authority.json"), owner = "environment-test-owner";
  const anchor = await prepareScopedNativeAnchor(t, { pilot, snapshot: stage.app.applicationSnapshotCommit, runtimeRootHash,
    root: h.root, parent: h.root, now: new Date(Date.now() - 15000).toISOString(),
    environment: { CATALOG_BOUNDED_PILOT_AUTHORIZATION_PATH: authorityFile }, hostTrustFactory: provisionedHostTrust });
  const { f, bundle, binding, releaseBindingHash, lifecycleId, scopedBodies } = anchor;
  assert.ok(f.trust.provisioned, "the fixture's official-host trust was provisioned by the runtime's own tool");
  // L3b from real inputs: the state root was bootstrapped with the production projection of the
  // catalog plan built in this checkout and the pilot manifest (not a fixture plan), registered by
  // the production preparation sequence, and the runtime now reads that plan back as registered.
  const recordControl = await native("lib/record-control.mjs");
  const bootstrapPlan = recordControl.readRegisteredCatalogRecordWatchPlan(f.ledger, { now: new Date() });
  assert.equal(bootstrapPlan.plan.planCanonicalHash, anchor.bootstrap.planCanonicalHash);
  assert.equal(bootstrapPlan.manifest.releaseId, anchor.bootstrap.releaseId);
  assert.deepEqual(anchor.preparation.steps, ["COVERAGE_SYNC", "REGISTER_GOVERNED_RELEASE", "REGISTER_RECORD_RELEASE",
    "APPLY_DISCOVERY_OVERLAY", "REREGISTER_RECORD_RELEASE"]);
  assert.equal(bootstrapPlan.plan.recordCount, pilot.policy.globalRecordDenominator);
  assert.deepEqual(bootstrapPlan.plan.records.filter((record) => record.deterministicExtractionEligible).map((record) => record.recordId).sort(),
    pilot.selectedRecords.map((row) => row.recordId).sort(), "exactly the manifest's records are extractable in the registered plan");

  // ---- the accepted paired scoped qualification, set up exactly as bounded-paired-entry does ----
  // The supplied manifest's approved scope and its group count (ten for the original pilot, two for the limited one).
  const scope = a6PilotScopeNameForRecords(pilot.selectedRecords.map((row) => row.recordId));
  assert.ok(scope, "the supplied manifest is exactly an approved scope");
  const groups = pilot.sourceGroups.length;
  // The disposable ledger opens at the manifest's own baseline (431, or the two-record successor's 453).
  const baseline = pilot.accounting.baselineStarts;
  for (let group = 0; group < groups; group += 1) seed(h.ledgerPath, 1, group, scope);
  const ledgerPrefix = fs.readFileSync(h.ledgerPath);
  const validFrom = new Date(Date.now() - 60000).toISOString(), validUntil = new Date(Date.now() + 1_200_000).toISOString();
  const roleAuthority = await createOfflineRoleAuthority(h.root, { manifestDigest: pilot.manifestDigest, scope, lifecycleId, authorityId: lifecycleId + "-e1",
    authorityEpoch: 1, appSnapshotCommit: pilot.applicationSnapshotCommit, runtimeRootHash, selectionHash: stage.selectionHash,
    sourceGroupsHash: sha256Canonical(pilot.sourceGroups), releaseBindingHash, releaseBundle: bundle, releaseBinding: binding, validFrom, validUntil }, { hostTrust: f.trust });
  const admissionRoot = path.join(h.root, "admission"); fs.mkdirSync(admissionRoot, { mode: 0o700 });
  const watcherEnvironment = {
    CATALOG_OFFICIAL_HOST_TRUST_STORE_PATH: roleAuthority.trustStorePath,
    CATALOG_OFFICIAL_HOST_TRUST_STORE_SHA256: roleAuthority.trustStoreCanonicalHash,
    CATALOG_WATCHER_TRANSPORT_SIGNING_KEY_PATH: f.transport.context.signingCredential.signingKeyPath,
    CATALOG_WATCHER_TRANSPORT_TRUST_STORE_PATH: f.transport.context.trustStore.trustStorePath,
    CATALOG_WATCHER_TRANSPORT_TRUST_STORE_SHA256: f.transport.context.trustStore.canonicalHash };
  const roles = { appSignerKeyId: ACTIVE_CATALOG_SIGNING_KEY_ID, ...roleAuthority.roles,
    revocationAuthorityId: "test-revocation-authority", watcherPrincipalId: f.transport.context.signingCredential.principalId };
  const allocation = { schemaVersion: 2, type: "a6-pilot-start-allocation", allocationId: "environment-test-allocation",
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
    roleKeys: Object.fromEntries(["reviewer", "judge"].map((role) => {
      const key = roleAuthority.standingRoleKeys[role];
      return [role, { credentialId: key.credentialId, principalId: key.principalId, publicKeySpkiBase64: key.publicKeySpkiBase64,
        trustStoreSha256: roleAuthority.trustStoreCanonicalHash, validFrom: key.validFrom, validUntil: key.validUntil }];
    })),
    watcherEnvironment, standingPolicy, allocation,
    budget: { baselineStarts: baseline + groups, choiceARemainingStarts: 569 - baseline - 5 * groups, globalCeiling: 600, pilotMaxStarts: 4 * groups, reserveStarts: 31, sourceGroupMaxStarts: 4 },
    validity: { authorityMaxSeconds: 3600, clockSkewSeconds: 300, judgeMaxSeconds: 1800, reviewerMaxSeconds: 3600 } };
  // Schema 2: scoped standing keys (never the official-host keys), bound to this exact policy.
  standingPolicy = await signTestStandingPolicy(policy, { owner, windowStart: validFrom, windowEnd: validUntil, maxRenewals: 1, policyId: "environment-standing-policy" });
  policy.standingPolicy = standingPolicy;
  const shared = { schemaVersion: 3, type: "governed-bounded-pilot-authorization", lifecycleId, authorityId: lifecycleId + "-e1",
    authorityEpoch: 1, supersedes: null, scope, allocation, standingPolicy, closedAggregates: true,
    selectionAllowed: true, revoked: false, manifestDigest: pilot.manifestDigest, appSnapshotCommit: pilot.applicationSnapshotCommit,
    runtimeRootHash, selectionHash: stage.selectionHash, sourceGroupsHash: allocation.sourceGroupsHash, releaseBindingHash,
    policyHash: await a6IssuancePolicyHash(policy), releaseBundle: bundle, releaseBinding: binding, ledgerPath: h.ledgerPath,
    watcherPrincipalId: roles.watcherPrincipalId, watcherTrustHash: policy.watcherTrustHash, watcherEnvironment, validFrom, validUntil,
    revocationAuthorization: roleAuthority.revocationAuthorization, roleAuthorizations: roleAuthority.roleAuthorizations };
  const a = await keyPair(ACTIVE_CATALOG_SIGNING_KEY_ID), b = await keyPair(EXECUTION_KEY_ID);
  const admission = await a.sign({ ...shared, mode: "SUPERVISED", stateRoot: admissionRoot, offlineTransport: null, qualificationPublicKey: null, roles });
  const offlineTransport = { bodies: scopedBodies, log: path.join(h.root, "dispatches.jsonl") };
  const execution = await b.sign({ ...shared, mode: "OFFLINE_QUALIFICATION", stateRoot: f.stateRoot, offlineTransport,
    qualificationPublicKey: b.publicKey, roles: { ...roles, appSignerKeyId: EXECUTION_KEY_ID } });
  fs.writeFileSync(authorityFile, JSON.stringify(execution), { mode: 0o600 });
  fs.rmSync(path.join(f.stateRoot, "a6-authority-revocations"), { recursive: true, force: true });
  await initializeA6AuthorityRevocationFloor({ root: path.join(f.stateRoot, "a6-authority-revocations"), authority: execution });
  await initializeA6AuthorityRevocationFloor({ root: path.join(admissionRoot, "a6-authority-revocations"), authority: admission });
  const nowDate = new Date(Date.now() - 5000), now = nowDate.toISOString();
  const pair = { admission, execution, policy, admissionKeys: { [ACTIVE_CATALOG_SIGNING_KEY_ID]: a.publicKey },
    executionKeyId: EXECUTION_KEY_ID, executionPublicKey: b.publicKey, offlineTransport, harnessRoot: h.root, now: nowDate };
  await authenticateScopedAuthorityPair(pair);
  const protectedRoot = path.join(h.root, "protected"); fs.mkdirSync(protectedRoot, { mode: 0o700 });
  const selector = await import(process.env.OPTION_B_SELECTION_MODULE);
  assert.equal((await selector.cutoverExecutableSelection({ root: protectedRoot, stageDirectory: stage.directory, authorityFile, expectedCurrentHash: null })).state, "COMMITTED");
  const maintenanceRoot = path.join(h.root, "maintenance"); fs.mkdirSync(maintenanceRoot, { mode: 0o700 });
  initializeCalendar(maintenanceRoot, { owner, now });
  initializeScopedOccurrenceState(maintenanceRoot, { owner, now });
  const cohort = pilot.selectedRecords.map((row) => row.recordId).sort();
  const requestFile = path.join(h.root, "request.json");
  fs.writeFileSync(requestFile, JSON.stringify({ owner, epoch: 1, assignment: { selectionHash: stage.selectionHash, cohort } }), { mode: 0o600 });
  const occurrence = latestCalendarOccurrence(now).id;
  const context = { occurrence, owner, selectionHash: stage.selectionHash, cohortHash: sha256(JSON.stringify(cohort)) };
  const worker = createScopedWorkerPipeline({ context, authority: { authorityId: shared.authorityId, authorityEpoch: 1 }, pilot });
  t.after(() => worker.close());
  await worker.monitor();

  // ---- the production environment: configuration, descriptor, and the two qualification seams ----
  const renewalRoot = fs.realpathSync(fs.mkdtempSync(path.join(h.root, "renewal-")));
  fs.chmodSync(renewalRoot, 0o700);
  // The anchor half meters into its own disposable ledger: transport admission resolves any path
  // other than the literal approved ledger to the original 300 ceiling, and the fixture's copy of
  // the approved history is already past it. The scoped half keeps the paired harness's ledger.
  const anchorLedger = path.join(renewalRoot, "anchor-acquisition-ledger.jsonl");
  fs.writeFileSync(anchorLedger, "", { mode: 0o600 });
  // One host per source: four cohort cards are served from one citi.com host, and metering needs
  // a counted start for every source, not for every distinct host.
  const sourceHosts = f.sources.map((source) => bareHost(source.urls[0].url));
  const hosts = [...new Set(sourceHosts)].sort();
  const environmentModule = path.join(ROOT, "scripts/freshness-pilot-environment.mjs");
  const config = { schemaVersion: 1, type: "pilot-anchor-renewal", activation: "INACTIVE", signingPath: "K1_SUPERVISED",
    stateRoot: f.stateRoot, ledgerPath: anchorLedger, appSnapshotCommit: stage.app.applicationSnapshotCommit,
    ownerPrincipalId: "catalystcash-mac-cycle", ownerEpoch: 1, expectedHosts: hosts, expectedSourceCount: f.sources.length,
    maximumStarts: 14, environmentModule, environmentModuleSha256: sha256(fs.readFileSync(environmentModule)),
    delegation: null, revocation: null };
  const anchors = { stagingDirectory: path.join(f.stateRoot, "pilot-anchors", "staging"),
    currentDirectory: path.join(f.stateRoot, "pilot-anchors", "current"), maxRecordReleaseAgeSeconds: 600 };
  const descriptor = { schemaVersion: 1, type: "pilot-environment", stateRoot: f.stateRoot, appSnapshotCommit: stage.app.applicationSnapshotCommit,
    runtime: { root: stagedRuntime, rootHash: runtimeRootHash, applicationCheckout: frozenApp },
    governedRelease: { bundle, binding, maxBundleAgeSeconds: 600 },
    watcherEnvironment: { ...watcherEnvironment,
      CATALOG_OFFICIAL_HOST_TRUST_STORE_PATH: f.trust.trustPolicy.trustStorePath,
      CATALOG_OFFICIAL_HOST_TRUST_STORE_SHA256: f.trust.trustPolicy.expectedTrustStoreHash },
    cohort: { recordIds: cohort, hosts },
    recordJudge: { credentialRef: "file:" + f.trust.provisioned.judgeSigningCredentialPath,
      credentialId: f.trust.keys[1].credentialId, principalId: f.trust.keys[1].principalId },
    anchors,
    // Exactly the bootstrap's guidance, as an operator copies it from the bootstrap receipt.
    guidance: { ...anchor.bootstrap.guidance },
    // The fixture pages' own spec, pinned exactly as production pins the reviewed one.
    proofSpec: (() => {
      const file = path.join(renewalRoot, "pilot-record-proof-spec.json");
      const bytes = Buffer.from(JSON.stringify(f.proofSpec, null, 2) + "\n");
      fs.writeFileSync(file, bytes);
      return { file, sha256: sha256(bytes) };
    })(),
    capture: { timeoutMs: 60_000, boundedPilotManifest: manifestFile, boundedPilotDigest: pilot.manifestDigest },
    scopedRun: { selectionRoot: protectedRoot, selectorModule: fileURLToPath(process.env.OPTION_B_SELECTION_MODULE), timeoutMs: 120_000 },
    // The agreed floor is all ten (successor allocation proposal; doc 09 e3), never the
    // fixture's own eligible count.
    acceptance: { anchorDayGrant: 14, scopedDayGrant: 20, eligibleRecordCoverageFloor: groups, scope } };
  assert.deepEqual(descriptor.guidance, { ...pilotGuidance(f.control.hashJson) });
  writeProtected(path.join(renewalRoot, ANCHOR_RENEWAL_CONFIG), config);
  writeProtected(path.join(renewalRoot, PILOT_ENVIRONMENT_FILE), descriptor);

  const server = http.createServer((request, response) => { response.writeHead(200); response.end("captured " + request.headers.host); });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  let captures = 0, scoped = null;
  const seams = {
    allowGenerated: true,
    // The real launcher and accounting; the child reaches loopback under the cohort's host names.
    // The FULL attempt the capture stands for is then published into the pilot state root.
    captureAttempt: async () => {
      captures += 1;
      const result = await anchorCaptureAttempt({ runtimeRoot: stagedRuntime, stateRoot: f.stateRoot, ledgerPath: anchorLedger,
        proofPath: path.join(renewalRoot, `accounting-proof-${captures}.json`), entry: WORKLOAD,
        args: ["hosts", `http://127.0.0.1:${server.address().port}`, sourceHosts.join(",")], cwd: path.join(ROOT, "scripts"), timeoutMs: 60_000,
        maximumStarts: config.maximumStarts })();
      if (result.status !== 0) return result;
      const at = new Date().toISOString();
      f.setLedgerNow(at);
      await publishDisposableFullAttempt(f, { now: at, authority: anchor.fullAuthority, activeSources: anchor.finalManifest.sources, retrievalStaggerMs: 3 });
      return result;
    },
    runScoped: async () => {
      scoped = await runPairedScopedMaintenanceHarness({ qualification, pair, requestFile, authorityFile, maintenanceRoot, protectedRoot,
        stageDirectory: stage.directory, reportScoped: worker.reportScoped,
        compiler: { catalogLedger: f.ledger, nativeRuntimeRoot: f.runtimeRoot, releaseDirectory: anchors.currentDirectory } });
      return { mode: "OFFLINE_PAIRED_QUALIFICATION", outcome: scoped.outcome };
    },
  };
  const approvedBefore = fs.statSync(OFFLINE_SOURCE_LEDGER);

  const receipt = await runPilotDailyCycleCommand({ root: renewalRoot, supervisor: "qualification-supervisor", qualification: seams });

  // The day ran every step, and stopped exactly where a qualification day must: the verdict
  // refuses a receipt that is not the production bridge's.
  assert.deepEqual(receipt.completedSteps, ["LEDGER_PREFIX", "RENEW_ANCHOR", "REGISTER_ANCHOR", "SCOPED_RUN", "ACCEPTANCE"], JSON.stringify(receipt));
  assert.equal(receipt.stoppedAt, "PRODUCTION_RUN_RECEIPT_REQUIRED");
  assert.equal(receipt.counted, false);
  assert.equal(receipt.code, 78);
  // The loader verified this implementation checkout as the configured snapshot: the exact lane's
  // tuple makes the application commit and the implementation commit one commit.
  assert.equal(receipt.environment.checkoutCommit, execFileSync("git", ["rev-parse", "HEAD"], { cwd: ROOT, encoding: "utf8" }).trim());
  assert.equal(receipt.environment.checkoutCommit, stage.app.applicationSnapshotCommit);
  assert.match(receipt.environment.checkoutDigest, /^[a-f0-9]{64}$/u);

  // Renewal: one metered capture covering every cohort host, a reader-accepted anchor with a
  // binding per cohort record, each signed through the production custody, journaled, supervised.
  assert.equal(captures, 1);
  assert.equal(receipt.anchorReceipt.readerAccepted, true);
  assert.equal(receipt.anchorReceipt.bindingCount, cohort.length);
  assert.match(receipt.anchorReceipt.releaseId, /^scoped-pilot-anchor-\d{4}-\d{2}-\d{2}-[a-f0-9]{12}$/u);
  assert.equal(receipt.anchorReceipt.acquisition.campaign, PILOT_ANCHOR_CAMPAIGN);
  assert.deepEqual(receipt.anchorReceipt.acquisition.observedHosts, hosts);
  const anchorRows = fs.readFileSync(anchorLedger, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
  assert.equal(anchorRows.length, f.sources.length);
  assert.ok(anchorRows.every((row) => row.type === "START" && row.campaign === PILOT_ANCHOR_CAMPAIGN));
  // Only the scope's own sources are ever contacted: the anchor's hosts and the scoped dispatches are exactly its groups'.
  const scopeHosts = [...new Set(pilot.sourceGroups.map((group) => bareHost(group.sourceUrl)))].sort();
  assert.deepEqual([...new Set(sourceHosts)].sort(), scopeHosts, "the fixture serves exactly the scope's sources");
  assert.deepEqual([...new Set(anchorRows.map((row) => bareHost("https://" + row.host)))].sort(), scopeHosts, "the anchor contacted only the scope's hosts");
  assert.equal(sourceHosts.length, groups);
  const journal = readSigningJournal(path.join(f.stateRoot, RENEWAL_JOURNAL_DIRECTORY, "record-judge-signing.jsonl"));
  assert.equal(journal.malformed, 0);
  assert.equal(journal.rows.filter((row) => row.type === "SIGNED").length, cohort.length);
  assert.ok(journal.rows.every((row) => row.supervisor === "qualification-supervisor" && row.signingPath === "K1_SUPERVISED"));

  // Registration: the staged anchor was authenticated by the runtime's own tool and promoted;
  // the pilot ledger's registered release is now this day's anchor.
  assert.equal(fs.existsSync(receipt.anchorReceipt.directory), false, "the staged anchor was moved into place");
  const current = JSON.parse(fs.readFileSync(path.join(anchors.currentDirectory, "manifest.json"), "utf8"));
  assert.equal(current.releaseId, receipt.anchorReceipt.releaseId);
  assert.equal(recordControl.readRegisteredCatalogRecordSummary(f.ledger, { now: new Date() }).ready, true);
  // The renewed anchor proves against the bootstrap's projected plan itself: the plan changes only
  // by re-running L3b, never inside a renewal (review H1; a re-dated plan stopped the scoped run).
  assert.equal(recordControl.readRegisteredCatalogRecordWatchPlan(f.ledger, { now: new Date() }).plan.planCanonicalHash,
    anchor.bootstrap.planCanonicalHash, "the renewed anchor proves against the bootstrap's projected plan");
  assert.ok(fs.existsSync(path.join(f.stateRoot, "record-control", "releases", current.bundleCanonicalHash)),
    "the runtime copied the renewed anchor into its immutable release store");

  // Scoped processing: the real child and the real compiler, against the anchor this day renewed.
  assert.ok(scoped, "the scoped half ran");
  assert.equal(scoped.execution.code, 0);
  assert.equal(scoped.execution.runtimeRoot, stagedRuntime, "the child ran from the staged sealed copy");
  assert.equal(scoped.compiled.reportCapability.fullAnchor.nativeReleaseId, receipt.anchorReceipt.releaseId,
    "the scoped compile consumed the environment's renewed anchor");
  assert.equal(scoped.compiled.accounting.selectedRecordCount, cohort.length);
  assert.ok(scoped.compiled.accounting.eligibleRecordCount >= 1, JSON.stringify(scoped.compiled.accounting));

  // Missing or mismatched inputs refuse through the command before anything is acquired or
  // signed. The direct binder still checks each semantic error. The daily command
  // independently retains the existing canonical day and cannot replay it.
  const anchorLedgerAfterDay = fs.readFileSync(anchorLedger);
  const signedAfterDay = journal.rows.length;
  const refuse = async (mutate, code, { mutateConfig = null, around = async (run) => run() } = {}) => {
    const originalDescriptor = fs.readFileSync(path.join(renewalRoot, PILOT_ENVIRONMENT_FILE));
    const originalConfig = fs.readFileSync(path.join(renewalRoot, ANCHOR_RENEWAL_CONFIG));
    writeProtected(path.join(renewalRoot, PILOT_ENVIRONMENT_FILE), mutate(structuredClone(descriptor)));
    writeProtected(path.join(renewalRoot, ANCHOR_RENEWAL_CONFIG), mutateConfig ? mutateConfig(structuredClone(config)) : structuredClone(config));
    try {
      await around(async () => {
        // Keep the semantic guard independently exercised after the stronger
        // canonical-day boundary moved ahead of environment binding in C219.
        await assert.rejects(async () => {
          let bound;
          try { bound = await bindAnchorRenewalEnvironment({ config: readAnchorRenewalConfiguration(renewalRoot),
            root: renewalRoot, qualification: { captureAttempt: seams.captureAttempt } }); }
          finally { bound?.close(); }
        }, error => error.code === code || assert.fail(`${error.code}: ${error.message}`));
        if (mutateConfig) {
          await assert.rejects(runPilotDailyCycleCommand({ root: renewalRoot, supervisor: "qualification-supervisor", qualification: seams }),
            error => error.code === "DAY_CLAIM_BINDING_CHANGED" || assert.fail(`${error.code}: ${error.message}`));
        } else {
          const held = await runPilotDailyCycleCommand({ root: renewalRoot, supervisor: "qualification-supervisor", qualification: seams });
          assert.equal(held.stoppedAt, "PILOT_DAY_REVIEW_REQUIRED", JSON.stringify(held));
          assert.deepEqual(held.completedSteps, []);
        }
      });
    } finally {
      fs.writeFileSync(path.join(renewalRoot, PILOT_ENVIRONMENT_FILE), originalDescriptor);
      fs.writeFileSync(path.join(renewalRoot, ANCHOR_RENEWAL_CONFIG), originalConfig);
    }
  };
  // Configuration and descriptor agree with each other but not with what the runtime registered
  // (review F5): the registered cohort's hosts, its source count, and its verified host evidence.
  const wrongHosts = [...hosts.slice(1), "substituted.example.test"].sort();
  await refuse((d) => ({ ...d, cohort: { ...d.cohort, hosts: wrongHosts } }), "PILOT_COHORT_HOSTS_MISMATCH",
    { mutateConfig: (c) => ({ ...c, expectedHosts: wrongHosts }) });
  await refuse((d) => d, "PILOT_ENVIRONMENT_CONFIGURATION_MISMATCH", { mutateConfig: (c) => ({ ...c, expectedSourceCount: f.sources.length - 1 }) });
  // G3: a canonical, pinned bounded manifest of another cohort (one record fewer) is not the capture's manifest.
  {
    const { manifestDigest: _digest, ...body } = pilot;
    const subset = { ...body, selectedRecords: body.selectedRecords.slice(1),
      sourceGroups: body.sourceGroups.slice(1).map((group, index) => ({ ...group, index })),
      policy: { ...body.policy, selectedTargetCount: body.selectedRecords.length - 1 } };
    const subsetFile = path.join(renewalRoot, "subset-pilot-manifest.json");
    const subsetManifest = { ...subset, manifestDigest: f.control.hashJson(subset) };
    fs.writeFileSync(subsetFile, JSON.stringify(subsetManifest), { mode: 0o600 });
    await refuse((d) => ({ ...d, capture: { ...d.capture, boundedPilotManifest: subsetFile, boundedPilotDigest: subsetManifest.manifestDigest } }),
      "PILOT_CAPTURE_MANIFEST_NOT_COHORT");
  }
  const approvalSets = path.join(f.stateRoot, "gateway", "verified-host-approval-sets");
  // Without its verified approval sets the runtime's own registered-plan validation refuses first;
  // the environment's per-source evidence check behind it is qualified in the vitest suite.
  await refuse((d) => d, "PILOT_PLAN_NOT_REGISTERED", { around: async (run) => {
    fs.renameSync(approvalSets, approvalSets + ".aside");
    try { await run(); } finally { fs.renameSync(approvalSets + ".aside", approvalSets); }
  } });
  await refuse((d) => ({ ...d, cohort: { ...d.cohort, hosts: [...d.cohort.hosts.slice(1), "substituted.example.test"] } }), "PILOT_ENVIRONMENT_CONFIGURATION_MISMATCH");
  // A substituted record is not the named scope's: refused at the descriptor, before the plan is read.
  await refuse((d) => ({ ...d, cohort: { ...d.cohort, recordIds: [...d.cohort.recordIds.slice(1), "rewards-card:not-in-the-pilot"] } }), "PILOT_ENVIRONMENT_INVALID");
  // Another approved scope, exactly and consistently named, against the plan registered for this manifest's scope.
  const otherScope = scope === "EXACT_TEN_RECORD_CAPTURE" ? "EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY" : "EXACT_TEN_RECORD_CAPTURE";
  const otherIds = [...A6_PILOT_SCOPES[otherScope].recordIds];
  await refuse((d) => ({ ...d, cohort: { ...d.cohort, recordIds: otherIds },
    acceptance: { ...d.acceptance, scope: otherScope, eligibleRecordCoverageFloor: otherIds.length } }), "PILOT_COHORT_NOT_PLAN_SCOPE");
  await refuse((d) => ({ ...d, runtime: { ...d.runtime, rootHash: "0".repeat(64) } }), "PILOT_RUNTIME_UNVERIFIED");
  await refuse((d) => ({ ...d, guidance: { ...d.guidance, controlContractHash: f.control.hashJson("some-other-guidance") } }), "PILOT_GUIDANCE_MISMATCH");
  await refuse((d) => ({ ...d, guidance: { ...d.guidance, enforcementBundleHash: f.control.hashJson("some-other-enforcement") } }), "PILOT_GUIDANCE_MISMATCH");
  await refuse((d) => ({ ...d, guidance: { ...d.guidance, contractVersion: "catalog-record-pilot-guidance-v2" } }), "PILOT_GUIDANCE_MISMATCH");
  await refuse((d) => ({ ...d, proofSpec: { ...d.proofSpec, sha256: "0".repeat(64) } }), "PILOT_PROOF_SPEC_PIN_MISMATCH");
  const partialSpec = path.join(renewalRoot, "pilot-record-proof-spec.partial.json");
  const partialBytes = Buffer.from(JSON.stringify({ ...f.proofSpec, records: f.proofSpec.records.slice(1) }));
  fs.writeFileSync(partialSpec, partialBytes);
  await refuse((d) => ({ ...d, proofSpec: { file: partialSpec, sha256: sha256(partialBytes) } }), "PILOT_PROOF_SPEC_INCOMPLETE");
  // Today's production position, stated by the command itself: the committed reviewed spec covers
  // three of the ten cohort records completely and four more up to a named decision (authored
  // against their retained 2026-09-12 pages), so a real bind refuses before the day is claimed or
  // anything is spent.
  const committedSpec = path.join(ROOT, "catalog/pilot-record-proof-spec.json");
  if (scope === "EXACT_TEN_RECORD_CAPTURE") {
    await refuse((d) => ({ ...d, proofSpec: { file: committedSpec, sha256: sha256(fs.readFileSync(committedSpec)) } }), "PILOT_PROOF_SPEC_INCOMPLETE");
  } else {
    // The committed reviewed spec must independently bind both pilot records. The
    // daily command separately preserves the already-owned day's earlier HOLD.
    const originalDescriptor = fs.readFileSync(path.join(renewalRoot, PILOT_ENVIRONMENT_FILE));
    writeProtected(path.join(renewalRoot, PILOT_ENVIRONMENT_FILE), { ...structuredClone(descriptor),
      proofSpec: { file: committedSpec, sha256: sha256(fs.readFileSync(committedSpec)) } });
    try {
      const committedEnvironment = await bindAnchorRenewalEnvironment({ config: readAnchorRenewalConfiguration(renewalRoot),
        root: renewalRoot, qualification: { captureAttempt: seams.captureAttempt } });
      try {
        assert.equal(typeof committedEnvironment.assemblyInputs, "function");
        assert.equal(typeof committedEnvironment.captureAttempt, "function");
      } finally { committedEnvironment.close(); }
      const committedDay = await runPilotDailyCycleCommand({ root: renewalRoot, supervisor: "qualification-supervisor", qualification: seams });
      assert.equal(committedDay.stoppedAt, "PILOT_DAY_REVIEW_REQUIRED", JSON.stringify(committedDay));
      assert.deepEqual(committedDay.completedSteps, []);
    } finally {
      fs.writeFileSync(path.join(renewalRoot, PILOT_ENVIRONMENT_FILE), originalDescriptor);
    }
  }
  await refuse((d) => ({ ...d, recordJudge: { ...d.recordJudge, credentialRef: "file:" + f.trust.provisioned.reviewerSigningCredentialPath } }), "RECORD_JUDGE_CUSTODY_REFUSED");
  await refuse((d) => ({ ...d, recordJudge: { ...d.recordJudge, credentialRef: "keychain:catalystcash-record-judge" } }), "RECORD_JUDGE_CREDENTIAL_REFERENCE_UNSUPPORTED");
  assert.deepEqual(fs.readFileSync(anchorLedger), anchorLedgerAfterDay, "no refusal acquired anything");
  assert.equal(readSigningJournal(path.join(f.stateRoot, RENEWAL_JOURNAL_DIRECTORY, "record-judge-signing.jsonl")).rows.length, signedAfterDay, "no refusal signed anything");
  assert.equal(captures, 1);

  // The same day again, with everything correct, stops at the renewal's claim and spends nothing.
  const again = await runPilotDailyCycleCommand({ root: renewalRoot, supervisor: "qualification-supervisor", qualification: seams });
  assert.equal(again.stoppedAt, "PILOT_DAY_REVIEW_REQUIRED", JSON.stringify(again));
  assert.deepEqual(again.completedSteps, []);
  assert.deepEqual(fs.readFileSync(anchorLedger), anchorLedgerAfterDay);
  assert.equal(captures, 1);

  // The registered plan's age limit refuses at bind, before the day is claimed or anything is
  // captured: with the clock at the last instant the day's release could still carry this plan,
  // plus one millisecond, the bind refuses (review H1). Only the bind's own age check reads
  // Date.now on this path; the runtime's registered read uses its own clock.
  {
    const planAt = Date.parse(bootstrapPlan.plan.generatedAt);
    const realNow = Date.now;
    Date.now = () => planAt + 7 * 86_400_000 - descriptor.capture.timeoutMs - 60 * 60_000 + 1;
    try {
      await assert.rejects(bindAnchorRenewalEnvironment({ config: readAnchorRenewalConfiguration(renewalRoot), root: renewalRoot,
        qualification: { captureAttempt: seams.captureAttempt } }),
      (error) => error.code === "PILOT_PLAN_REBOOTSTRAP_REQUIRED" || assert.fail(`${error.code}: ${error.message}`));
    } finally { Date.now = realNow; }
    assert.deepEqual(fs.readFileSync(anchorLedger), anchorLedgerAfterDay, "the stale-plan refusal acquired nothing");
    assert.equal(captures, 1);
  }

  // A cohort source the runtime stops capturing after the environment was bound (a quarantine,
  // say) leaves the metered FULL attempt short of the cohort. Assembly refuses that attempt with
  // its own code at the assembly inputs, i.e. before the anchor build, which is where signing
  // happens (review D2).
  const bound = await bindAnchorRenewalEnvironment({ config: readAnchorRenewalConfiguration(renewalRoot), root: renewalRoot,
    qualification: { captureAttempt: seams.captureAttempt } });
  try {
    const dropped = f.sources[0].sourceId;
    f.ledger.db.prepare("UPDATE sources SET active=0 WHERE source_id=?").run(dropped);
    const shortAt = new Date().toISOString();
    f.setLedgerNow(shortAt);
    const short = await publishDisposableFullAttempt(f, { now: shortAt, authority: anchor.fullAuthority,
      activeSources: anchor.finalManifest.sources.filter((source) => source.sourceId !== dropped) });
    await assert.rejects(bound.assemblyInputs({ meteredAttemptId: short.attempt.attemptId }),
      (error) => (error.code === "METERED_ATTEMPT_COHORT_INCOMPLETE" && new RegExp(`receipts for ${groups - 1} of ${groups}`, "u").test(error.message))
        || assert.fail(`${error.code}: ${error.message}`));
  } finally {
    bound.close();
  }

  const approvedAfter = fs.statSync(OFFLINE_SOURCE_LEDGER);
  assert.deepEqual([approvedAfter.size, approvedAfter.mtimeMs], [approvedBefore.size, approvedBefore.mtimeMs], "the approved ledger was never written");
  console.log(JSON.stringify({ exactTuple: exactTuple.digest, stageHash: stage.selectionHash, runtimeRootHash,
    checkout: receipt.environment, anchor: { releaseId: receipt.anchorReceipt.releaseId, bindings: receipt.anchorReceipt.bindingCount,
      appendedStarts: receipt.anchorReceipt.acquisition.appendedStarts }, scopedAccounting: scoped.compiled.accounting,
    bootstrap: { releaseId: anchor.bootstrap.releaseId, planCanonicalHash: anchor.bootstrap.planCanonicalHash,
      transitions: anchor.bootstrap.projection.transitions },
    stoppedAt: receipt.stoppedAt, counted: receipt.counted }));
});
