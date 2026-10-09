// Run only through the exact governed harness, with the two-record manifest (scope
// EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY). The decisive connected qualification of G1-R + G3:
//
//   G2a       the production command (`freshness-pilot-state-root-command.mjs prepare-base`): the staged
//             candidate runtime's own coverage-sync over a governed release whose two surfaces carry
//             the production contract's lifecycle fields (review F4)
//   G1        the production command (`freshness-pilot-source-registration.mjs`): `template`; Q1
//             through the production capture entry (`captureReviewedRegistration`) under a TEST grant;
//             `register` (the stage native verifier's own tools); the reviewer and judge signatures
//             made by the runtime's own `sign-official-host` with TEST credentials; `host-attest`,
//             `host-approve`
//   G2        the production command (`freshness-pilot-state-root-command.mjs prepare`), which
//             synchronises the root to exactly the cohort through the staged runtime's `pilotCohortManifest`
//
// Every command runs from the supported installation layout: a clean detached checkout of the candidate
// commit with its locked dependencies (the production `$IMPL`), never the harness's implementation
// checkout, which carries generated selector files the commands' exact-input check refuses. The generated
// selector stays in the qualification output and is referenced by path, as in production; the day loads
// its environment module from the clean checkout with no generated-file allowance.
//   day       `runPilotDailyCycleCommand`: bind, the renewal with the PRODUCTION capture — the staged
//             `run.mjs` with `productionCaptureCommand` (the bounded anchor FULL), launched by the real
//             launcher with the real accounting preload and start cap — then the production
//             assembler, signer and reader, registration and promotion, the scoped run, acceptance
//   denied    a second, independently prepared root whose capture runs inside the macOS
//             network-denial sandbox: no acquisition, bounded accounting, refusal, nothing promoted
//
// Remaining substitutions and untested boundaries (each at the edge the network or a person would be):
//   - Q1 runs in-process with a TEST grant, not through the capture command (whose grant list is empty
//     until Michael approves one);
//   - Q1's network: an in-process stub serving the retained 09-24 registration pages;
//   - the anchor capture's network: `test-helpers/anchor-page-network.mjs`, loaded into the child
//     before the accounting preload (so every request is still admitted, counted and capped),
//     serving the retained 09-24/round-2 daily pages; the denied root uses the real transport;
//   - grants, signatures and keys: TEST grants, TEST official-host and record-judge credentials,
//     TEST transport keys (local-only TEST signing, as authorized); nothing production is read;
//   - acquisition ledgers: disposable files; the approved ledger is only hashed, before and after;
//   - the scoped half runs under the paired OFFLINE_QUALIFICATION authority (a SUPERVISED run would
//     reach the real hosts), so the day can never count, and the test asserts that it does not.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import dnsPromises from "node:dns/promises";
import fs from "node:fs";
import https from "node:https";
import path from "node:path";
import test from "node:test";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { register } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { execFileSync, spawnSync } from "node:child_process";
import { createOfflineRoleAuthority, native, offlineRoot, seed } from "./test-helpers/bounded-offline.mjs";
import { bootstrapScopedQualification, stageScopedQualification } from "./test-helpers/scoped-qualification-bootstrap.mjs";
import { runPairedScopedMaintenanceHarness } from "./test-helpers/scoped-maintenance-harness.mjs";
import { authenticateScopedAuthorityPair } from "./test-helpers/scoped-authority-pair.mjs";
import { createScopedWorkerPipeline } from "./test-helpers/scoped-worker-pipeline.mjs";
import { provisionedHostTrust } from "./test-helpers/provisioned-host-trust.mjs";
import { createDisposableNativeRewards } from "./test-helpers/disposable-native-rewards.mjs";
import { buildGovernedPilotRelease } from "./test-helpers/governed-pilot-release.mjs";
import { resolveExactTuple } from "./freshness-exact-tuple.mjs";
import { initializeCalendar, latestCalendarOccurrence } from "./freshness-calendar-owner.mjs";
import { initializeScopedOccurrenceState } from "./freshness-scoped-occurrence.mjs";
import { initializeA6AuthorityRevocationFloor } from "./a6-authority-revocation-floor.mjs";
import { ANCHOR_RENEWAL_CONFIG } from "./freshness-pilot-anchor-renewal.mjs";
import { PILOT_ENVIRONMENT_FILE, productionCaptureAttempt, productionCaptureCommand } from "./freshness-pilot-environment.mjs";
import { PILOT_ANCHOR_CAMPAIGN } from "./freshness-pilot-anchor-build.mjs";
import { pilotGuidance, buildPilotBootstrapRecordRelease } from "./freshness-pilot-bootstrap.mjs";
import { registrationEnvironment } from "./freshness-pilot-source-registration.mjs";
import { captureReviewedRegistration } from "./freshness-pilot-registration-capture.mjs";
import { PILOT_REGISTRATION_POLICY_SHA256 } from "./freshness-pilot-registration-source.mjs";
import { buildCatalogRecordWatchPlan } from "./catalog-record-watch-plan.mjs";
import { validatePilotProofSpec } from "./freshness-pilot-proof-spec.mjs";
import { a6IssuancePolicyHash } from "../shared/a6BoundedPilotAuthority.js";
import { signTestStandingPolicy } from "./test-helpers/a6-standing-test-signer.mjs";
import { DatabaseSync } from "node:sqlite";
import { verifyScopedCaptureLiveness } from "../shared/a6ScopedCaptureLiveness.js";
import { handleCatalogControlRoute } from "../worker/src/routes/catalogControlRoutes.js";
import { scopedCaptureLivenessReady } from "../worker/src/routes/catalogControlCaptureLiveness.js";
import { signCatalogEnvelope } from "../shared/catalogEnvelopeSignature.js";
import { ACTIVE_CATALOG_SIGNING_KEY_ID } from "../shared/catalogSigningKeys.js";
import { sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";
import { OFFLINE_SOURCE_LEDGER } from "./test-helpers/bounded-offline.mjs";
import { a6PilotScopeNameForRecords } from "../shared/a6PilotScopes.js";
register("./bounded-native-loader.mjs", import.meta.url);
process.env.TMPDIR = "/tmp";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PAGE_NETWORK = path.join(ROOT, "scripts/test-helpers/anchor-page-network.mjs");
const DENIAL_LAUNCHER = path.join(ROOT, "scripts/runtime-patches/network-denial-launcher.mjs");
const sha256 = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");
const EXECUTION_KEY_ID = "test-execution";
const bareHost = (url) => new URL(url).hostname.toLowerCase().replace(/^www\./u, "");
const writeProtected = (file, value) => { fs.writeFileSync(file, JSON.stringify(value, null, 2) + "\n", { mode: 0o600 }); fs.chmodSync(file, 0o600); };
const ledgerRows = (file) => fs.existsSync(file) ? fs.readFileSync(file, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)) : [];
const PAYPAL_ID = "rewards-card:paypal-cashback-mastercard", ONEPAY_ID = "rewards-card:onepay-cashrewards-world-mastercard";
const SPEC = validatePilotProofSpec(JSON.parse(fs.readFileSync(path.join(ROOT, "catalog/pilot-record-proof-spec.json"), "utf8")));

// The retained unsigned diagnostic pages, byte-identical to the run's retained files.
function retainedPage(name, fileSha256, rawSha256) {
  const fileBytes = fs.readFileSync(path.join(ROOT, "scripts/test-fixtures/retained-evidence", name));
  assert.equal(sha256(fileBytes), fileSha256);
  const capture = JSON.parse(fileBytes).captures[0];
  const bytes = Buffer.from(capture.bodyBase64, "base64");
  assert.equal(sha256(bytes), rawSha256);
  return { bytes, sourceUrl: capture.sourceUrl };
}
const PAGES = {
  [PAYPAL_ID]: {
    registration: retainedPage("paypal-cashback-diagnostic-v2-round-1-5.json",
      "919fa2460e6a2a8578ef0419375f06588b4aa62ca9fa4a7c85b9655227c16add", "580483fcf0f92c516fac932070adf24215dd00eda8e096eaabcb56afaf05a8ed"),
    daily: retainedPage("paypal-cashback-diagnostic-v2-round-2-5.json",
      "2bec9c82b08dbd58d0072cd00c64ac48d663ad457c52ef30d5378f4657392e3e", "63fab91f291a0b05e5e8f83497bac98bda05c55cd8e2d76314670729bfdf6b8e"),
  },
  [ONEPAY_ID]: {
    registration: retainedPage("onepay-cashrewards-diagnostic-v2-round-1-3.json",
      "48d58c9754ebdc18a984911d814efea2e4db30ec3bb9241cef97fd3f19970d4d", "f2aa0d27e456d9dcfd119d0dd18327387c6fbc55bb033eb2cd2a98edf6869d23"),
    daily: retainedPage("onepay-cashrewards-diagnostic-v2-round-2-3.json",
      "f6d3731428756af0c0d796d6c4002d02a0a5e663e8eed9c6ddf39ac452fdd411", "a4b31a9019f9ca90b84e5d8f71f31af7034bb70d4719f2dfb4cec2a894f9d83e"),
  },
};

// Q1's network, simulated in-process for one capture: the page's registration bytes, at its URL only.
async function withRegistrationNetwork(bytes, url, run) {
  const { lookup } = dnsPromises, { request } = https;
  const seen = [];
  dnsPromises.lookup = async () => [{ address: "93.184.216.34", family: 4 }];
  https.request = (options, callback) => {
    seen.push(`https://${options.hostname}${options.path}`);
    const outgoing = new EventEmitter();
    outgoing.destroy = (error) => { if (error) outgoing.emit("error", error); };
    outgoing.end = () => queueMicrotask(() => {
      const response = new PassThrough();
      const known = seen.at(-1) === url;
      response.statusCode = known ? 200 : 404;
      response.headers = { "content-type": "text/html; charset=utf-8" };
      response.setTimeout = () => response;
      callback(response);
      response.end(known ? bytes : Buffer.alloc(0));
    });
    return outgoing;
  };
  try { return { result: await run(), seen }; } finally { dnsPromises.lookup = lookup; https.request = request; }
}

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


/**
 * One pilot root prepared the production way: fixture state (TEST trust, the projected plan), the
 * renewal root's descriptor and configuration, G2a, G1 (with a TEST Q1), G2.
 */
async function preparePilotRoot({ label, h, pilot, stage, stagedRuntime, nativeVerifier, runtimeRootHash, protectedRoot, scope, cleanCheckout,
  watcherEnvironmentFor }) {
  const now = new Date(Date.now() - 15000).toISOString();
  const cohort = pilot.selectedRecords.map((row) => row.recordId).sort();
  const reconciliationVersion = (await native("lib/record-denominator-reconciliation.mjs")).RECORD_DENOMINATOR_RECONCILIATION_VERSION;
  const appPlan = await buildCatalogRecordWatchPlan({ generatedAt: now });
  const f = await createDisposableNativeRewards({ now, parent: h.root, selected: cohort, testReplayVerifier: false,
    registrationPages: Object.fromEntries(cohort.map((id) => [id, PAGES[id].registration.bytes])),
    realPages: Object.fromEntries(cohort.map((id) => [id, PAGES[id].daily.bytes])), proofSpecRecords: SPEC.records,
    hostTrustFactory: provisionedHostTrust, watcherRuntimePackageRootHash: runtimeRootHash,
    planFactory: ({ hashJson }) => buildPilotBootstrapRecordRelease({ appPlan, manifest: pilot, appSnapshotCommit: stage.app.applicationSnapshotCommit,
      generatedAt: now, hashJson, reconciliationVersion }).plan });
  const renewalRoot = fs.realpathSync(fs.mkdtempSync(path.join(h.root, `renewal-${label}-`)));
  fs.chmodSync(renewalRoot, 0o700);
  const anchorLedger = path.join(renewalRoot, "anchor-acquisition-ledger.jsonl");
  fs.writeFileSync(anchorLedger, "", { mode: 0o600 });
  const hosts = [...new Set(pilot.sourceGroups.map((group) => bareHost(group.sourceUrl)))].sort();
  const environmentModule = path.join(cleanCheckout, "scripts/freshness-pilot-environment.mjs");
  // The production lifecycle (review F4): the governed release's surfaces declare the contract's own fields.
  const governed = await buildGovernedPilotRelease({ runtime: stagedRuntime, root: fs.realpathSync(fs.mkdtempSync(path.join(h.root, `governed-${label}-`))),
    snapshot: stage.app.applicationSnapshotCommit, now, lifecycle: "production" });
  const config = { schemaVersion: 1, type: "pilot-anchor-renewal", activation: "INACTIVE", signingPath: "K1_SUPERVISED",
    stateRoot: f.stateRoot, ledgerPath: anchorLedger, appSnapshotCommit: stage.app.applicationSnapshotCommit,
    ownerPrincipalId: "catalystcash-mac-cycle", ownerEpoch: 1, expectedHosts: hosts, expectedSourceCount: pilot.sourceGroups.length,
    // The approved anchor day grant (APPROVAL-REQUEST decision 2): four starts.
    maximumStarts: 4, environmentModule, environmentModuleSha256: sha256(fs.readFileSync(environmentModule)), delegation: null, revocation: null };
  const anchors = { stagingDirectory: path.join(f.stateRoot, "pilot-anchors", "staging"),
    currentDirectory: path.join(f.stateRoot, "pilot-anchors", "current"), maxRecordReleaseAgeSeconds: 600 };
  const proofSpecFile = path.join(renewalRoot, "pilot-record-proof-spec.json");
  fs.copyFileSync(path.join(ROOT, "catalog/pilot-record-proof-spec.json"), proofSpecFile);
  const descriptor = { schemaVersion: 1, type: "pilot-environment", stateRoot: f.stateRoot, appSnapshotCommit: stage.app.applicationSnapshotCommit,
    runtime: { root: stagedRuntime, rootHash: runtimeRootHash, applicationCheckout: process.env.OPTION_B_FROZEN_APP },
    governedRelease: { bundle: governed.bundle, binding: governed.binding, maxBundleAgeSeconds: 600 },
    watcherEnvironment: watcherEnvironmentFor(f),
    cohort: { recordIds: cohort, hosts },
    recordJudge: { credentialRef: "file:" + f.trust.provisioned.judgeSigningCredentialPath,
      credentialId: f.trust.keys[1].credentialId, principalId: f.trust.keys[1].principalId },
    anchors, guidance: { ...pilotGuidance(f.control.hashJson) },
    proofSpec: { file: proofSpecFile, sha256: sha256(fs.readFileSync(proofSpecFile)) },
    capture: { timeoutMs: 120_000, boundedPilotManifest: process.env.OPTION_B_MANIFEST, boundedPilotDigest: pilot.manifestDigest },
    scopedRun: { selectionRoot: protectedRoot, selectorModule: fileURLToPath(process.env.OPTION_B_SELECTION_MODULE), timeoutMs: 120_000 },
    acceptance: { anchorDayGrant: 4, scopedDayGrant: 20, eligibleRecordCoverageFloor: pilot.sourceGroups.length, scope } };
  writeProtected(path.join(renewalRoot, ANCHOR_RENEWAL_CONFIG), config);
  writeProtected(path.join(renewalRoot, PILOT_ENVIRONMENT_FILE), descriptor);
  const env = registrationEnvironment(descriptor);
  const spawnIn = (runtime) => (args) => spawnSync(process.execPath, args, { cwd: runtime, env, encoding: "utf8", timeout: 120_000 });

  // G2a through its production command: the staged candidate runtime's own coverage-sync on the root.
  const command = (script, args) => {
    const result = spawnSync(process.execPath, [path.join(cleanCheckout, "scripts", script), ...args], { cwd: cleanCheckout, encoding: "utf8", timeout: 240_000 });
    assert.equal(result.status, 0, `${script} ${args[0]}: ${result.stderr}`);
    return JSON.parse(result.stdout);
  };
  const rootArgs = [`--renewal-root=${renewalRoot}`, `--stage=${stage.directory}`];
  const base = command("freshness-pilot-state-root-command.mjs", ["prepare-base", ...rootArgs]);
  assert.deepEqual(base.steps, ["COVERAGE_SYNC", "REGISTER_GOVERNED_RELEASE", "WRITE_CANONICAL_MANIFEST"]);

  // G1 `template` through its command, then Q1 under a TEST grant through the production capture entry
  // (in-process: the committed grant list is empty until Michael approves one), then G1 `register`.
  const templateDirectory = path.join(renewalRoot, "registration-templates");
  const templates = command("freshness-pilot-source-registration.mjs", ["template", ...rootArgs, `--out-dir=${templateDirectory}`,
    `--verified-at=${new Date(Date.now() - 10000).toISOString()}`]);
  assert.deepEqual(templates.map((entry) => entry.recordId).sort(), cohort);
  const journalDirectory = path.join(renewalRoot, "registration-journal");
  const registrationLedger = path.join(renewalRoot, "registration-acquisition-ledger.jsonl");
  fs.writeFileSync(registrationLedger, "", { mode: 0o600 });
  const ingress = await import(pathToFileURL(path.join(nativeVerifier, "lib/candidate-capture.mjs")).href);
  for (const entry of templates) {
    const { template } = JSON.parse(fs.readFileSync(entry.file, "utf8"));
    const grant = { approvalReference: `TEST-qualification-${label}-${entry.recordId}`, sourceUrl: entry.url,
      registrationPolicyHash: PILOT_REGISTRATION_POLICY_SHA256, maximumStarts: 6, expiresAt: new Date(Date.now() + 3_600_000).toISOString() };
    const { result, seen } = await withRegistrationNetwork(PAGES[entry.recordId].registration.bytes, entry.url, () => captureReviewedRegistration({
      ingress, runtimeLedger: f.ledger, source: template, url: entry.url, registrationPolicyHash: PILOT_REGISTRATION_POLICY_SHA256,
      acquisitionLedgerPath: registrationLedger, journalDirectory, authorizations: [grant],
      pacing: { wait: async () => {}, clock: () => 0 } }));
    assert.deepEqual(seen, [entry.url], `Q1 fetched only ${entry.recordId}'s reviewed URL`);
    assert.equal(result.error, null);
    assert.equal(result.citation.contentHash, sha256(PAGES[entry.recordId].registration.bytes));
  }
  const registered = command("freshness-pilot-source-registration.mjs", ["register", ...rootArgs, `--templates=${templateDirectory}`,
    `--journal-dir=${journalDirectory}`, `--work-dir=${path.join(renewalRoot, "registration-work")}`]);
  assert.deepEqual(registered.registered.map((entry) => entry.status), templates.map(() => "REGISTERED"));
  assert.equal(registered.hostEvents.length, templates.length);
  // The role holders' signatures: the runtime's own signer, TEST credentials (authorized local TEST signing).
  for (const { eventId } of registered.hostEvents) {
    const reviewerPacket = path.join(renewalRoot, `host-review-${eventId}.json`), approval = path.join(renewalRoot, `host-approval-${eventId}.json`);
    const sign = (args) => {
      const result = spawnIn(nativeVerifier)([path.join(nativeVerifier, "tools/sign-official-host.mjs"), ...args]);
      assert.equal(result.status, 0, result.stderr);
    };
    sign(["--role", "reviewer", "--decision", "OFFICIAL_HOST_CONFIRMED", "--event", eventId,
      "--credential", f.trust.provisioned.reviewerSigningCredentialPath, "--output", reviewerPacket]);
    command("freshness-pilot-source-registration.mjs", ["host-attest", ...rootArgs, `--event=${eventId}`, `--packet=${reviewerPacket}`]);
    sign(["--role", "judge", "--event", eventId, "--reviewer-packet", reviewerPacket,
      "--credential", f.trust.provisioned.judgeSigningCredentialPath, "--output", approval]);
    const approved = command("freshness-pilot-source-registration.mjs", ["host-approve", ...rootArgs, `--event=${eventId}`, `--approval=${approval}`]);
    assert.match(approved.officialHostApprovalHash, /^[a-f0-9]{64}$/u);
  }
  // G2: the production state-root command, from the staged runtime, over exactly the cohort.
  const prepared = command("freshness-pilot-state-root-command.mjs", ["prepare", ...rootArgs]);
  assert.deepEqual(prepared.sourceIds, registered.registered.map((entry) => entry.sourceId).sort());
  const active = f.ledger.db.prepare("SELECT source_id FROM sources WHERE active=1 ORDER BY source_id").all().map((row) => row.source_id);
  assert.deepEqual(active, prepared.sourceIds, "the pilot root's registry is exactly the cohort (G3)");
  return { f, renewalRoot, config, descriptor, anchorLedger, registrationLedger, cohort, hosts, prepared, registered };
}

test("G2a → TEST G1 → G2 → the real staged anchor command → assembly → scoped → acceptance; and the same command under network denial refuses with bounded accounting", async (t) => {
  assert.equal(process.env.OPTION_B_EXACT_TUPLE, "true", "exact governed harness required");
  const candidateRoot = process.env.OPTION_B_CANDIDATE_ROOT, frozenApp = process.env.OPTION_B_FROZEN_APP, manifestFile = process.env.OPTION_B_MANIFEST;
  const pilot = JSON.parse(fs.readFileSync(manifestFile, "utf8"));
  const scope = a6PilotScopeNameForRecords(pilot.selectedRecords.map((record) => record.recordId));
  if (scope !== "EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY") {
    t.skip("the decisive connected test runs with the two-record manifest; the ten-record lane keeps its own environment test");
    return;
  }
  const approvedBefore = sha256(fs.readFileSync(OFFLINE_SOURCE_LEDGER));
  const originalManifestName = process.env.OPTION_B_ORIGINAL_MANIFEST || "catalog/option-b-pilot-manifest.json";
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
  const stagedRuntime = path.join(stage.directory, "runtime"), nativeVerifier = path.join(stage.directory, "native-verifier");
  assert.ok(fs.existsSync(path.join(stagedRuntime, "lib/pilot-cohort-manifest.mjs")), "the staged runtime carries the G3 cohort library");

  // ---- the paired scoped qualification's authority, as the environment entry test sets it up ----
  const groups = pilot.sourceGroups.length, baseline = pilot.accounting.baselineStarts;
  for (let group = 0; group < groups; group += 1) seed(h.ledgerPath, 1, group, scope);
  const ledgerPrefix = fs.readFileSync(h.ledgerPath);
  const protectedRoot = path.join(h.root, "protected"); fs.mkdirSync(protectedRoot, { mode: 0o700 });
  const watcherEnvironmentFor = (f) => ({
    CATALOG_OFFICIAL_HOST_TRUST_STORE_PATH: f.trust.trustPolicy.trustStorePath,
    CATALOG_OFFICIAL_HOST_TRUST_STORE_SHA256: f.trust.trustPolicy.expectedTrustStoreHash,
    CATALOG_WATCHER_TRANSPORT_SIGNING_KEY_PATH: f.transport.context.signingCredential.signingKeyPath,
    CATALOG_WATCHER_TRANSPORT_TRUST_STORE_PATH: f.transport.context.trustStore.trustStorePath,
    CATALOG_WATCHER_TRANSPORT_TRUST_STORE_SHA256: f.transport.context.trustStore.canonicalHash });
  // The supported installation layout: a clean detached checkout of this exact commit, its locked
  // dependencies installed (cloned from the launcher's lockfile install), no generated files.
  const cleanCheckout = path.join(h.root, "impl");
  const head = execFileSync("git", ["rev-parse", "HEAD"], { cwd: ROOT, encoding: "utf8" }).trim();
  execFileSync("git", ["worktree", "add", "--detach", cleanCheckout, head], { cwd: ROOT, stdio: "ignore" });
  t.after(() => execFileSync("git", ["worktree", "remove", "--force", cleanCheckout], { cwd: ROOT, stdio: "ignore" }));
  execFileSync("cp", ["-cR", fs.realpathSync(path.join(ROOT, "node_modules")), path.join(cleanCheckout, "node_modules")]);
  assert.equal(execFileSync("git", ["status", "--porcelain", "--untracked-files=all", "--ignored=no"], { cwd: cleanCheckout, encoding: "utf8" }), "",
    "the installation checkout is clean");
  const common = { h, pilot, stage, stagedRuntime, nativeVerifier, runtimeRootHash, protectedRoot, scope, watcherEnvironmentFor, cleanCheckout };
  // The day's command module from the installation checkout, so its loader verifies that checkout (its own),
  // exactly as the production command does from `$IMPL`.
  const { runPilotDailyCycleCommand: runDay } = await import(pathToFileURL(path.join(cleanCheckout, "scripts/freshness-pilot-daily-cycle.mjs")).href);

  // ================= the successful connected day =================
  const day = await preparePilotRoot({ label: "day", ...common });
  t.after(() => day.f.cleanup());
  const { f, renewalRoot, descriptor, config, anchorLedger, cohort } = day;
  const authorityFile = path.join(h.root, "authority.json"), owner = "g3-connected-owner";
  const bindingReceipt = JSON.parse(fs.readFileSync(descriptor.governedRelease.binding, "utf8"));
  const releaseBindingHash = f.control.sha256Hex(fs.readFileSync(descriptor.governedRelease.binding));
  const lifecycleId = "a6-" + releaseBindingHash;
  const validFrom = new Date(Date.now() - 60000).toISOString(), validUntil = new Date(Date.now() + 1_800_000).toISOString();
  const roleAuthority = await createOfflineRoleAuthority(h.root, { manifestDigest: pilot.manifestDigest, scope, lifecycleId, authorityId: lifecycleId + "-e1",
    authorityEpoch: 1, appSnapshotCommit: pilot.applicationSnapshotCommit, runtimeRootHash, selectionHash: stage.selectionHash,
    sourceGroupsHash: sha256Canonical(pilot.sourceGroups), releaseBindingHash, releaseBundle: descriptor.governedRelease.bundle,
    releaseBinding: descriptor.governedRelease.binding, validFrom, validUntil }, { hostTrust: f.trust });
  const admissionRoot = path.join(h.root, "admission"); fs.mkdirSync(admissionRoot, { mode: 0o700 });
  const watcherEnvironment = { ...descriptor.watcherEnvironment,
    CATALOG_OFFICIAL_HOST_TRUST_STORE_PATH: roleAuthority.trustStorePath, CATALOG_OFFICIAL_HOST_TRUST_STORE_SHA256: roleAuthority.trustStoreCanonicalHash };
  const roles = { appSignerKeyId: ACTIVE_CATALOG_SIGNING_KEY_ID, ...roleAuthority.roles,
    revocationAuthorityId: "test-revocation-authority", watcherPrincipalId: f.transport.context.signingCredential.principalId };
  const allocation = { schemaVersion: 2, type: "a6-pilot-start-allocation", allocationId: "g3-connected-allocation",
    appSnapshotCommit: pilot.applicationSnapshotCommit, manifestDigest: pilot.manifestDigest, runtimeRootHash,
    selectionHash: stage.selectionHash, sourceGroupsHash: sha256Canonical(pilot.sourceGroups), releaseBindingHash,
    ledgerPath: h.ledgerPath, ledgerPrefixSha256: sha256(ledgerPrefix), ledgerPrefixRecords: baseline + groups, ledgerPrefixStarts: baseline + groups,
    globalConsumedStarts: baseline + groups, pilotConsumedStarts: groups, groupConsumedStarts: Array(groups).fill(1),
    futurePilotStarts: 4 * groups, futureGroupStarts: Array(groups).fill(4), choiceARemainingStarts: 569 - baseline - 5 * groups, reserveStarts: 31, globalCeiling: 600 };
  let standingPolicy = { pending: true };
  const policy = { schemaVersion: 2, type: "a6-bounded-pilot-issuance-policy", scope,
    appSnapshotCommit: pilot.applicationSnapshotCommit, manifestDigest: pilot.manifestDigest, runtimeRootHash,
    selectionHash: stage.selectionHash, sourceGroupsHash: allocation.sourceGroupsHash, releaseBindingHash,
    releaseBindingReceiptCanonicalHash: f.control.hashJson(bindingReceipt),
    watcherTrustHash: f.transport.context.trustStore.canonicalHash, watcherPrincipalId: roles.watcherPrincipalId,
    ledgerPath: h.ledgerPath, stateRoot: admissionRoot, releaseBundle: descriptor.governedRelease.bundle, releaseBinding: descriptor.governedRelease.binding, roles,
    roleKeys: Object.fromEntries(["reviewer", "judge"].map((role) => {
      const key = roleAuthority.standingRoleKeys[role];
      return [role, { credentialId: key.credentialId, principalId: key.principalId, publicKeySpkiBase64: key.publicKeySpkiBase64,
        trustStoreSha256: roleAuthority.trustStoreCanonicalHash, validFrom: key.validFrom, validUntil: key.validUntil }];
    })),
    watcherEnvironment, standingPolicy, allocation,
    budget: { baselineStarts: baseline + groups, choiceARemainingStarts: 569 - baseline - 5 * groups, globalCeiling: 600, pilotMaxStarts: 4 * groups, reserveStarts: 31, sourceGroupMaxStarts: 4 },
    validity: { authorityMaxSeconds: 3600, clockSkewSeconds: 300, judgeMaxSeconds: 1800, reviewerMaxSeconds: 3600 } };
  // Schema 2: scoped standing keys (never the official-host keys), bound to this exact policy.
  standingPolicy = await signTestStandingPolicy(policy, { owner, windowStart: validFrom, windowEnd: validUntil, maxRenewals: 1, policyId: "g3-connected-standing-policy" });
  policy.standingPolicy = standingPolicy;
  const shared = { schemaVersion: 3, type: "governed-bounded-pilot-authorization", lifecycleId, authorityId: lifecycleId + "-e1",
    authorityEpoch: 1, supersedes: null, scope, allocation, standingPolicy, closedAggregates: true,
    selectionAllowed: true, revoked: false, manifestDigest: pilot.manifestDigest, appSnapshotCommit: pilot.applicationSnapshotCommit,
    runtimeRootHash, selectionHash: stage.selectionHash, sourceGroupsHash: allocation.sourceGroupsHash, releaseBindingHash,
    policyHash: await a6IssuancePolicyHash(policy), releaseBundle: descriptor.governedRelease.bundle, releaseBinding: descriptor.governedRelease.binding,
    ledgerPath: h.ledgerPath, watcherPrincipalId: roles.watcherPrincipalId, watcherTrustHash: policy.watcherTrustHash, watcherEnvironment, validFrom, validUntil,
    revocationAuthorization: roleAuthority.revocationAuthorization, roleAuthorizations: roleAuthority.roleAuthorizations };
  const a = await keyPair(ACTIVE_CATALOG_SIGNING_KEY_ID), b = await keyPair(EXECUTION_KEY_ID);
  const admission = await a.sign({ ...shared, mode: "SUPERVISED", stateRoot: admissionRoot, offlineTransport: null, qualificationPublicKey: null, roles });
  // The scoped half's offline bodies are the same daily pages the anchor captured, keyed by the exact URL
  // the runtime's offline transport looks up. They travel inside the signed execution authority, which
  // the runtime reads only up to 1 MiB (the two real pages are ≈ 0.95 MiB escaped), so nothing is duplicated.
  const scopedBodies = Object.fromEntries(pilot.sourceGroups.map((group) => [group.sourceUrl, PAGES[group.recordIds[0]].daily.bytes.toString("utf8")]));
  const offlineTransport = { bodies: scopedBodies, log: path.join(h.root, "dispatches.jsonl") };
  const execution = await b.sign({ ...shared, mode: "OFFLINE_QUALIFICATION", stateRoot: f.stateRoot, offlineTransport,
    qualificationPublicKey: b.publicKey, roles: { ...roles, appSignerKeyId: EXECUTION_KEY_ID } });
  fs.writeFileSync(authorityFile, JSON.stringify(execution), { mode: 0o600 });
  assert.ok(fs.statSync(authorityFile).size <= 1024 * 1024, "the execution authority fits the runtime's protected-read bound");
  fs.rmSync(path.join(f.stateRoot, "a6-authority-revocations"), { recursive: true, force: true });
  await initializeA6AuthorityRevocationFloor({ root: path.join(f.stateRoot, "a6-authority-revocations"), authority: execution });
  await initializeA6AuthorityRevocationFloor({ root: path.join(admissionRoot, "a6-authority-revocations"), authority: admission });
  const nowDate = new Date(Date.now() - 5000), now = nowDate.toISOString();
  const pair = { admission, execution, policy, admissionKeys: { [ACTIVE_CATALOG_SIGNING_KEY_ID]: a.publicKey },
    executionKeyId: EXECUTION_KEY_ID, executionPublicKey: b.publicKey, offlineTransport, harnessRoot: h.root, now: nowDate };
  await authenticateScopedAuthorityPair(pair);
  const selector = await import(process.env.OPTION_B_SELECTION_MODULE);
  assert.equal((await selector.cutoverExecutableSelection({ root: protectedRoot, stageDirectory: stage.directory, authorityFile, expectedCurrentHash: null })).state, "COMMITTED");
  const maintenanceRoot = path.join(h.root, "maintenance"); fs.mkdirSync(maintenanceRoot, { mode: 0o700 });
  initializeCalendar(maintenanceRoot, { owner, now });
  initializeScopedOccurrenceState(maintenanceRoot, { owner, now });
  const requestFile = path.join(h.root, "request.json");
  fs.writeFileSync(requestFile, JSON.stringify({ owner, epoch: 1, assignment: { selectionHash: stage.selectionHash, cohort } }), { mode: 0o600 });
  const occurrence = latestCalendarOccurrence(now).id;
  const context = { occurrence, owner, selectionHash: stage.selectionHash, cohortHash: sha256(JSON.stringify(cohort)) };
  const worker = createScopedWorkerPipeline({ context, authority: { authorityId: shared.authorityId, authorityEpoch: 1 }, pilot });
  t.after(() => worker.close());
  await worker.monitor();

  // The anchor capture's network: the daily pages at exactly the cohort URLs, nothing else.
  const pageTable = path.join(renewalRoot, "anchor-pages.json"), networkLog = path.join(renewalRoot, "anchor-network.jsonl");
  const pageFiles = {};
  for (const group of pilot.sourceGroups) {
    const file = path.join(renewalRoot, `daily-${group.index}.html`);
    fs.writeFileSync(file, PAGES[group.recordIds[0]].daily.bytes);
    pageFiles[group.sourceUrl] = { file };
  }
  fs.writeFileSync(pageTable, JSON.stringify(pageFiles));
  let scoped = null;
  const receipt = await runDay({ root: renewalRoot, supervisor: "qualification-supervisor", qualification: {
    allowGenerated: false,
    captureLaunch: { environment: { NODE_OPTIONS: `--import ${JSON.stringify(PAGE_NETWORK)}`, ANCHOR_PAGE_NETWORK: pageTable,
      ANCHOR_PAGE_NETWORK_LOG: networkLog } },
    runScoped: async () => {
      // The fixture's own ledger handle (the compile's) keeps a fixed clock from the fixture's creation;
      // the G1 attestations and the day's anchor are later, so it is brought to the present here, as the
      // environment entry test does after its capture. The day's own bind and reader use live clocks.
      f.setLedgerNow(new Date().toISOString());
      scoped = await runPairedScopedMaintenanceHarness({ qualification, pair, requestFile, authorityFile, maintenanceRoot, protectedRoot,
        stageDirectory: stage.directory, reportScoped: worker.reportScoped,
        compiler: { catalogLedger: f.ledger, nativeRuntimeRoot: f.runtimeRoot, releaseDirectory: descriptor.anchors.currentDirectory } });
      return { mode: "OFFLINE_PAIRED_QUALIFICATION", outcome: scoped.outcome };
    } } });

  assert.deepEqual(receipt.completedSteps, ["LEDGER_PREFIX", "RENEW_ANCHOR", "REGISTER_ANCHOR", "SCOPED_RUN", "ACCEPTANCE"], JSON.stringify(receipt));
  assert.equal(receipt.stoppedAt, "PRODUCTION_RUN_RECEIPT_REQUIRED");
  assert.equal(receipt.counted, false);
  // The capture was the production one: the staged run.mjs with the bounded anchor command.
  const proofs = fs.readdirSync(path.join(f.stateRoot, "pilot-anchor-renewal", "capture-proofs")).filter((name) => name.endsWith(".json"));
  assert.equal(proofs.length, 1);
  const proof = JSON.parse(fs.readFileSync(path.join(f.stateRoot, "pilot-anchor-renewal", "capture-proofs", proofs[0]), "utf8"));
  assert.equal(proof.maximumStarts, 4);
  assert.deepEqual(productionCaptureCommand({ descriptor, config }).slice(-6), ["--pilot-anchor-manifest", manifestFile,
    "--pilot-anchor-digest", pilot.manifestDigest, "--maximum-starts", "4"]);
  const requested = ledgerRows(networkLog).filter((row) => row.url).map((row) => row.url).sort();
  assert.deepEqual(requested, pilot.sourceGroups.map((group) => group.sourceUrl).sort(), "the anchor fetched exactly the cohort URLs, once each");
  const anchorStarts = ledgerRows(anchorLedger);
  assert.equal(anchorStarts.length, groups);
  assert.ok(anchorStarts.every((row) => row.type === "START" && row.campaign === PILOT_ANCHOR_CAMPAIGN));
  const latest = f.ledger.db.prepare("SELECT attempt_id, run_kind, scoped_source_count, registry_source_count FROM attempts WHERE run_kind='FULL' AND published_at IS NOT NULL ORDER BY published_at DESC LIMIT 1").get();
  assert.equal(latest.scoped_source_count, groups);
  assert.equal(latest.registry_source_count, groups);
  assert.equal(receipt.anchorReceipt.readerAccepted, true);
  assert.equal(receipt.anchorReceipt.bindingCount, cohort.length);
  assert.ok(scoped, "the scoped half ran");
  assert.equal(scoped.execution.code, 0);
  assert.equal(scoped.execution.runtimeRoot, stagedRuntime);
  assert.equal(scoped.compiled.reportCapability.fullAnchor.nativeReleaseId, receipt.anchorReceipt.releaseId);
  assert.equal(scoped.compiled.accounting.selectedRecordCount, cohort.length);

  // ================= scoped capture liveness, from this real renewal =================
  // The real production record-judge signer (runtime custody, TEST trust) signed this day's
  // acknowledgements. The production reporter builds the report from the renewal's durable outcome
  // and release; the Worker's verifier and route must accept exactly that, for a two-card policy
  // bound to this renewal's state root — the cross-check the Worker-level fixture cannot give.
  const livenessPolicy = { ...policy, stateRoot: f.stateRoot };
  const reporter = await import(pathToFileURL(path.join(cleanCheckout, "scripts/freshness-capture-liveness-report.mjs")).href);
  const outcomes = fs.readdirSync(path.join(f.stateRoot, "pilot-anchor-renewal", "anchor-days")).filter((name) => name.endsWith(".outcome.json"));
  assert.equal(outcomes.length, 1);
  const livenessReport = await reporter.buildScopedCaptureLivenessReport({ stateRoot: f.stateRoot, civilDate: outcomes[0].slice(0, 10),
    policy: livenessPolicy, sourceGroups: pilot.sourceGroups, releaseDirectories: [descriptor.anchors.currentDirectory] });
  assert.equal(livenessReport.outcome, "SUCCEEDED");
  assert.equal(livenessReport.attemptId, latest.attempt_id);
  assert.deepEqual(livenessReport.records.map((entry) => entry.recordId).sort(), [...cohort].sort());
  await verifyScopedCaptureLiveness(livenessReport, { policy: livenessPolicy });
  await assert.rejects(verifyScopedCaptureLiveness({ ...livenessReport, attemptId: "another-attempt" }, { policy: livenessPolicy }),
    /acknowledgement_invalid|acknowledgement_binding_invalid/);
  const livenessDb = new DatabaseSync(":memory:");
  for (const name of fs.readdirSync(path.join(ROOT, "worker/migrations")).filter((file) => file.endsWith(".sql")).sort()) {
    livenessDb.exec(fs.readFileSync(path.join(ROOT, "worker/migrations", name), "utf8"));
  }
  const livenessEnv = { CATALOG_CONTROL_CAPTURE_LIVENESS_TOKEN: "l".repeat(48), CATALOG_A6_ISSUANCE_POLICY_JSON: JSON.stringify(livenessPolicy),
    DB: { prepare(query) { let args = []; const statement = { bind(...values) { args = values; return statement; },
      async first() { return livenessDb.prepare(query).get(...args) ?? null; },
      async run() { return { meta: { changes: Number(livenessDb.prepare(query).run(...args).changes) } }; } }; return statement; } } };
  const posted = await reporter.postScopedCaptureLivenessReport({ report: livenessReport, policy: livenessPolicy, token: "l".repeat(48),
    endpoint: reporter.CAPTURE_LIVENESS_ENDPOINT, fetchImpl: async (url, init) => handleCatalogControlRoute({
      request: new Request(url, { method: init.method, headers: init.headers, body: init.body }), url: new URL(url), env: livenessEnv }) });
  assert.deepEqual([posted.status, posted.httpStatus], ["ACCEPTED", 201], JSON.stringify(posted));
  assert.equal((await scopedCaptureLivenessReady(livenessEnv, livenessPolicy)).ready, true);

  // ================= the same production capture, network denied =================
  const denied = await preparePilotRoot({ label: "denied", ...common });
  t.after(() => denied.f.cleanup());
  const deniedReceipt = await runDay({ root: denied.renewalRoot, supervisor: "qualification-supervisor", qualification: {
    allowGenerated: false,
    captureLaunch: { preloadByArgument: true, commandPrefix: [process.execPath, DENIAL_LAUNCHER, "--candidate", stagedRuntime,
      "--entry", path.join(stagedRuntime, "run.mjs"), "--log", path.join(denied.renewalRoot, "denial.jsonl"), "--"] },
    runScoped: async () => { throw new Error("a refused renewal never reaches the scoped run"); } } });
  // The sandbox denies DNS before any request is admitted: no START is accounted, the run gate journals only
  // its limits, both sources fail as FETCH_DNS_FAILED, and the renewal refuses before assembling anything.
  assert.equal(deniedReceipt.stoppedAt, "ANCHOR_CAPTURE_NOT_METERED", JSON.stringify(deniedReceipt));
  // The steps reached, the refusing one last: no registration, no scoped run.
  assert.deepEqual(deniedReceipt.completedSteps, ["LEDGER_PREFIX", "RENEW_ANCHOR"]);
  assert.equal(deniedReceipt.counted, false);
  const denial = ledgerRows(path.join(denied.renewalRoot, "denial.jsonl"));
  assert.equal(denial[0].preflight.available, true, "the sandbox proved network denial before launching");
  assert.equal(denial.at(-1).type, "network-denial-exit");
  assert.equal(ledgerRows(denied.anchorLedger).length, 0, "no acquisition was accounted");
  const deniedAttempts = denied.f.ledger.db.prepare("SELECT attempt_id, run_kind, scoped_source_count, registry_source_count FROM attempts").all();
  assert.equal(deniedAttempts.length, 1);
  assert.deepEqual([deniedAttempts[0].run_kind, deniedAttempts[0].scoped_source_count, deniedAttempts[0].registry_source_count], ["FULL", groups, groups]);
  const deniedObservations = denied.f.ledger.db.prepare("SELECT status, evidence_json FROM observations WHERE attempt_id=?").all(deniedAttempts[0].attempt_id);
  assert.equal(deniedObservations.length, groups);
  for (const row of deniedObservations) {
    assert.equal(row.status, "FETCH_ERROR");
    assert.deepEqual(JSON.parse(row.evidence_json).passes.flatMap((pass) => pass.failures.map((failure) => failure.code)), ["FETCH_DNS_FAILED"]);
  }
  const deniedJournal = fs.readFileSync(path.join(denied.f.stateRoot, "artifacts", "attempts", deniedAttempts[0].attempt_id, "request-admission.txt"), "utf8")
    .split("\n").filter(Boolean).map((line) => JSON.parse(line));
  assert.deepEqual(deniedJournal.map((entry) => entry.type), ["LIMITS"]);
  assert.equal(deniedJournal[0].requests, 4, "the run gate journaled the anchor's allowance");
  for (const directory of [denied.descriptor.anchors.currentDirectory, denied.descriptor.anchors.stagingDirectory]) {
    assert.ok(!fs.existsSync(directory) || fs.readdirSync(directory).length === 0, "nothing was assembled or promoted");
  }

  // ================= the allowance under retries, and plain FULL on a pilot root =================
  // Every cohort URL answers 503: the transport retries, and the fifth start is refused before it is
  // admitted. Exactly the allowance is accounted and sent. (A disposable ledger; the day is not involved.)
  const capTable = path.join(denied.renewalRoot, "anchor-503.json"), capLog = path.join(denied.renewalRoot, "anchor-503.jsonl");
  fs.writeFileSync(capTable, JSON.stringify(Object.fromEntries(pilot.sourceGroups.map((group) => [group.sourceUrl, { status: 503 }]))));
  const capLedger = path.join(denied.renewalRoot, "cap-acquisition-ledger.jsonl");
  fs.writeFileSync(capLedger, "", { mode: 0o600 });
  const capped = await productionCaptureAttempt({ descriptor: denied.descriptor, config: { ...denied.config, ledgerPath: capLedger }, ledger: denied.f.ledger,
    journalRoot: path.join(denied.renewalRoot, "cap-proofs"),
    launch: { environment: { NODE_OPTIONS: `--import ${JSON.stringify(PAGE_NETWORK)}`, ANCHOR_PAGE_NETWORK: capTable, ANCHOR_PAGE_NETWORK_LOG: capLog } } })();
  assert.equal(ledgerRows(capLedger).length, 4, "exactly the allowance was accounted");
  const capRequests = ledgerRows(capLog).filter((row) => row.url), capLookups = ledgerRows(capLog).filter((row) => row.dns);
  assert.equal(capRequests.length, 4, "exactly the allowance reached the network");
  assert.ok(capRequests.every((row) => pilot.sourceGroups.some((group) => group.sourceUrl === row.url)));
  // Review B1: a start beyond the allowance is refused before its address lookup, so lookups are bounded too.
  // Each accounted start resolved its host exactly once, and only cohort hosts were looked up.
  assert.equal(capLookups.length, 4, `${capLookups.length} lookups for an allowance of 4`);
  assert.ok(capLookups.every((row) => pilot.sourceGroups.some((group) => new URL(group.sourceUrl).hostname === row.dns)));
  // The run gate (journaled limit 4) refused the fifth start inside the runtime, so the outer preload cap had
  // nothing left to refuse; the cap's own refusals are qualified with real children in the launcher suite.
  assert.deepEqual(capped.proof?.capRefusals, []);
  assert.equal(capped.proof?.maximumStarts, 4);
  // Plain FULL (no pilot flags) on a cohort-only pilot root refuses before any request: the root is not
  // synchronised to the overlay manifest plain FULL expects.
  const plainLog = path.join(denied.renewalRoot, "plain-full.jsonl");
  const plain = spawnSync(process.execPath, [path.join(stagedRuntime, "run.mjs"), ...productionCaptureCommand({ descriptor: denied.descriptor, config: denied.config }).slice(0, 8)],
    { cwd: stagedRuntime, encoding: "utf8", timeout: 120_000, env: { ...registrationEnvironment(denied.descriptor),
      NODE_OPTIONS: `--import ${JSON.stringify(PAGE_NETWORK)}`, ANCHOR_PAGE_NETWORK: pageTable, ANCHOR_PAGE_NETWORK_LOG: plainLog } });
  assert.notEqual(plain.status, 0);
  assert.match(plain.stderr, /manifest differs from the synchronized canonical registry/u);
  assert.equal(ledgerRows(plainLog).length, 0, "plain FULL looked up and sent nothing");

  // The approved acquisition ledger was never written.
  assert.equal(sha256(fs.readFileSync(OFFLINE_SOURCE_LEDGER)), approvedBefore);
});
