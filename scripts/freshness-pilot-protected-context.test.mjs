// TEST component composition only. No complete exact-two selected stage or production provider is qualified.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { inspectPilotReadonlyLogicalState } from "./freshness-pilot-readonly-snapshot.mjs";
import { inspectProtectedPreclaimContext, inspectProtectedPreclaimContextForTest, inspectProtectedPreclaimObservationOrigin, projectProtectedPreclaimChallengeContext, PINNED_PRECLAIM_WORKER_ADOPTION_KEYS } from "./freshness-pilot-protected-context.mjs";
import { createDisposableNativeRewards, completeDisposableNativeRelease, prepareDisposableNativeRegistry } from "./test-helpers/disposable-native-rewards.mjs";
import { buildGovernedPilotRelease } from "./test-helpers/governed-pilot-release.mjs";
import { pilotGuidance } from "./freshness-pilot-bootstrap.mjs";
import { captureExactInputs, createExactTuple, linkExistingTestDependencies } from "./freshness-exact-tuple.mjs";
import { initializeA6AuthorityRevocationFloor } from "./a6-authority-revocation-floor.mjs";
import { inspectPilotReadonlySelectedContext } from "./freshness-pilot-readonly-selected-context.mjs";
import { signCatalogEnvelope, canonicalCatalogJson } from "../shared/catalogEnvelopeSignature.js";
import { a6AuthorityInternals, a6AuthorityLifecycleId, a6IssuancePolicyHash } from "../shared/a6BoundedPilotAuthority.js";
import { a6UnsignedAuthorityHash } from "../shared/a6AuthorityRevocation.js";
import { A6_PILOT_SCOPES, a6PilotScopeDecision } from "../shared/a6PilotScopes.js";
import { ACTIVE_CATALOG_SIGNING_KEY_ID as KEY_ID } from "../shared/catalogSigningKeys.js";
import { makePolicy, makeAuthority, makeStandingPolicy, signTestStandingPolicy, signingMaterial } from "../worker/src/routes/catalogControlA6AuthorityTestSupport.js";
import { signAuthorityWitness, authorityWitnessReasons } from "../worker/src/routes/catalogControlA6AuthorityWitnessSchema.js";
import { prepareFreshnessRuntime } from "./prepare-freshness-runtime.mjs";
import { buildDisposableContract, buildDisposableSelector, deriveDisposableManifest, verifyReviewedCandidate } from "./disposable-governed-tuple.mjs";
import { writeCurrent884GeneratedSources } from "./test-helpers/current884-anchor-fixture.mjs";

import { prepareCurrent341PreclaimWindowForTest } from "./test-helpers/current341-preclaim-window.mjs";
import { preparePilotK1MappedObservedTestChallenge, reservePilotK1TestPresenceAttempt, claimPilotK1TestDay, readPilotDayState } from "./freshness-pilot-day-state.mjs";
import { readAnchorRenewalConfiguration } from "./freshness-pilot-anchor-renewal.mjs";
import { K1_TOUCHID_KEY_ID } from "./freshness-k1-presence.mjs";
const REPO = fs.realpathSync(new URL("../", import.meta.url));
const COMPLETE = process.env.C205_COMPLETE_TEST_CONTEXT === "1";
const ENABLED = process.env.C117_TEST_COMPONENTS === "1" || COMPLETE;
const PRIOR = process.env.CURRENT341_TEST_PRIOR_RUNTIME;
const SCOPE = "EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY", IDS = A6_PILOT_SCOPES[SCOPE].recordIds;
const hash = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const digest = value => hash(canonicalCatalogJson(value));
const restorations = [];
let f;
function write(file, value) { fs.writeFileSync(file, typeof value === "string" || Buffer.isBuffer(value) ? value : JSON.stringify(value), { mode: 0o600 }); }
function replace(file, value) {
  const prior = fs.readFileSync(file), mode = fs.statSync(file).mode & 0o777;
  restorations.push(() => { fs.chmodSync(file, 0o600); fs.writeFileSync(file, prior); fs.chmodSync(file, mode); });
  fs.chmodSync(file, 0o600); write(file, value); fs.chmodSync(file, mode);
}
function tree(root) {
  const stat = fs.lstatSync(root, { bigint: true });
  return [[root, ...["dev", "ino", "mode", "uid", "nlink", "size", "mtimeNs", "ctimeNs"].map(key => String(stat[key])),
    stat.isFile() ? hash(fs.readFileSync(root)) : null],
  ...(stat.isDirectory() ? fs.readdirSync(root).sort().flatMap(name => tree(path.join(root, name))) : [])];
}
function remove(root) {
  if (!root || !fs.existsSync(root)) return;
  const unseal = file => {
    const stat = fs.lstatSync(file);
    if (stat.isSymbolicLink()) return;
    fs.chmodSync(file, stat.isDirectory() ? 0o700 : 0o600);
    if (stat.isDirectory()) for (const name of fs.readdirSync(file)) unseal(path.join(file, name));
  };
  unseal(root); fs.rmSync(root, { recursive: true });
}
const run = (overrides = {}, input = f.input) => inspectProtectedPreclaimContextForTest(input, { ...f.dependencies, ...overrides });
afterEach(() => { vi.restoreAllMocks(); for (const restore of restorations.splice(0).reverse()) restore(); });
afterAll(() => { vi.useRealTimers(); f?.cleanupGenerated?.(); f?.native?.cleanup(); remove(f?.root); remove(f?.maintenanceRoot); });

it("keeps root-only production inspection with the one adopted dedicated Worker anchor", async () => {
  expect(inspectProtectedPreclaimContext.length).toBe(1);
  expect(Object.keys(PINNED_PRECLAIM_WORKER_ADOPTION_KEYS)).toEqual(["catalystcash-worker-expected-adoption-v1"]);
  expect(Object.isFrozen(PINNED_PRECLAIM_WORKER_ADOPTION_KEYS)).toBe(true);
  let calls = 0;
  const root = { get root() { calls++; throw Error("not data"); } };
  await expect(inspectProtectedPreclaimContext(root)).rejects.toThrow("DATA_INPUT_REQUIRED");
  expect(calls).toBe(0);
});
it("refuses a TEST seam outside its owner-private OS temporary namespace before callbacks", () => {
  expect(() => inspectProtectedPreclaimContextForTest({ root: REPO }, {})).toThrow();
  let calls = 0;
  const input = new Proxy({}, { ownKeys() { calls++; return []; } });
  expect(() => inspectProtectedPreclaimContextForTest(input, {})).toThrow("DATA_INPUT_REQUIRED");
  expect(calls).toBe(0);
});


it("refuses a supplied anchor or serialized C341 programme before selection or credential lookup", async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "preclaim-context-TEST-c341-")));
  try {
    let effects = 0;
    const touched = () => { effects++; throw Error("unexpected fixture callback"); };
    const input = { root, implementationRoot: root, nativeRuntimeRoot: root, workerAnchorFile: null };
    const dependencies = { readSelection: touched, pinnedKeys: {},
      witnessDependencies: { pinnedKeys: {}, readCredential: touched, fetch: touched },
      signedWorkerAdoption: { programme: JSON.parse("{}"), pinnedKeys: {
        "catalystcash-worker-expected-adoption-v1": "copied-disposable-pin",
      } } };
    expect(() => inspectProtectedPreclaimContextForTest(input, dependencies)).toThrow("C341_TEST_ADOPTION_ORIGIN_REQUIRED");
    expect(() => inspectProtectedPreclaimContextForTest({ ...input, workerAnchorFile: path.join(root, "anchors.json") },
      dependencies)).toThrow("SIGNED_TEST_ADOPTION_REQUIRED");
    expect(effects).toBe(0);
  } finally { fs.rmdirSync(root); }
});

it("C202 refuses copied/serialized/getter/proxy observations without evaluating supplied authority", () => {
  let calls = 0;
  const getter = { get stableBindingDigest() { calls++; return "a".repeat(64); } };
  const proxy = new Proxy({}, { ownKeys() { calls++; return []; }, get() { calls++; return true; } });
  for (const value of [null, {}, { type: "protected-preclaim-context-observation", claimAllowed: true }, getter, proxy])
    expect(() => inspectProtectedPreclaimObservationOrigin(value)).toThrow("ORIGINAL_OBSERVATION_REQUIRED");
  expect(calls).toBe(0);
});

it("C205 rejects absent or forged original complete-context/window facts without fabricating a projection", async () => {
  expect(() => projectProtectedPreclaimChallengeContext({})).toThrow("ORIGINAL_OBSERVATION_REQUIRED");
  const reader = await import("./option-b-protected-selection.mjs");
  for (const input of [{ root: "/not-opened", capability: {} }, { root: "/not-opened", capability: {}, allowTemp: true }])
    await expect(reader.readCurrent341PreclaimSelectionForTest(input)).rejects.toThrow();
});

describe.runIf(ENABLED)("genuine signed/native exact-two component families; selected stage remains missing", () => {
  beforeAll(async () => {
    const commit = execFileSync("/usr/bin/git", ["rev-parse", "HEAD"], { cwd: REPO, encoding: "utf8", env: { ...process.env, GIT_OPTIONAL_LOCKS: "0" } }).trim();
    captureExactInputs(REPO, commit); // An explicit clean checkpoint is required; never qualify dirty source.
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "preclaim-context-TEST-")));
    fs.chmodSync(root, 0o700);
    f = { root };
    const implementationRoot = path.join(root, "implementation"), applicationRoot = path.join(root, "application");
    execFileSync("/usr/bin/git", ["clone", "--quiet", "--shared", "--no-checkout", REPO, implementationRoot]);
    execFileSync("/usr/bin/git", ["checkout", "--quiet", "--detach", commit], { cwd: implementationRoot });
    execFileSync("/usr/bin/git", ["clone", "--quiet", "--shared", "--no-checkout", REPO, applicationRoot]);
    execFileSync("/usr/bin/git", ["checkout", "--quiet", "--detach", commit], { cwd: applicationRoot });
    const applicationCommit = COMPLETE ? "9c344bf93cc6e9bd0c1e6bf2f7045dce48d576c8" : commit;
    if (COMPLETE) execFileSync("/usr/bin/git", ["checkout", "--quiet", "--detach", applicationCommit], { cwd: applicationRoot });
    const implementation = captureExactInputs(implementationRoot, commit);
    let complete = null;
    if (COMPLETE) {
      if (!PRIOR || !process.env.CURRENT884_ANCHOR_EVIDENCE_ROOT) throw Error("C205_FIXED_REUSE_INPUTS_REQUIRED");
      // Genuine fixture time only. Test keys/window confer no live authority; no global clock override.
      const hour = Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "2-digit", hourCycle: "h23" }).format(new Date()));
      if (hour < 9) throw Error("C205_ACTUAL_ELIGIBLE_TEST_WINDOW_REQUIRED");
      linkExistingTestDependencies(REPO, implementationRoot); linkExistingTestDependencies(REPO, applicationRoot);
      const gateRoot = path.join(root, "bounded-offline-current884-preclaim"); fs.mkdirSync(gateRoot, { mode: 0o700 });
      const gate = await import(pathToFileURL(path.join(implementationRoot, "scripts/test-helpers/current341-scoped-gate-fixture.mjs")).href);
      const prepared = await gate.prepareCurrent341ScopedGateFixture({ root: gateRoot, applicationRoot,
        priorRuntime: PRIOR, evidenceRoot: process.env.CURRENT884_ANCHOR_EVIDENCE_ROOT, implementationCommit: commit });
      const c = prepared.context, derivative = await import(pathToFileURL(path.join(implementationRoot, "scripts/test-helpers/current341-test-derivative.mjs")).href);
      const options = { applicationRoot, implementationRoot, candidateRoot: c.candidateRoot, root: gateRoot,
        at: c.data.descriptor.fixtureAt, exactTuple: c.tuple, basisManifestFile: c.gate.basisManifestFile, basisTupleFile: c.gate.basisTupleFile };
      const capability = await derivative.authenticateCurrent341TestDerivative(fs.readFileSync(c.gate.manifestFile), options);
      const selector = await import(pathToFileURL(path.join(implementationRoot, "scripts/disposable-option-b-protected-selection.mjs")).href);
      const stage = await selector.verifyExecutableSelection(c.gate.stageDirectory);
      const testWindow = await prepareCurrent341PreclaimWindowForTest(gateRoot, c.data.descriptor.fixtureAt);
      complete = { c, stage, selector, capability, testWindow, manifest: JSON.parse(fs.readFileSync(c.gate.manifestFile)) };
    }
    const now = new Date(), timestamp = new Date(now.getTime() - 15000).toISOString();
    const native = await createDisposableNativeRewards({ now: timestamp, snapshot: commit, parent: root, selected: IDS,
      ...(complete ? { watcherRuntimePackageRootHash: complete.stage.candidate.rootHash } : {}) });
    f.native = native;
    const nativeAuthority = await prepareDisposableNativeRegistry(native, timestamp);
    const governed = await buildGovernedPilotRelease({ root: path.join(root, "governed"), snapshot: applicationCommit, now: timestamp, ...(complete ? { runtime: path.join(complete.stage.directory, "runtime") } : {}) });
    const governance = await native.native("lib/governed-release.mjs");
    const bundle = governance.readGovernedReleaseBundle({ bundleRoot: governed.bundle, bindingReceiptPath: governed.binding,
      expectedAppCommit: applicationCommit, trustedNow: now, maxBundleAgeMs: 600000 });
    native.manifest = { ...governance.buildGovernedWatcherManifest(bundle).manifest, sources: native.sources };
    native.ledger.syncManifest(native.manifest); governance.registerGovernedRelease(native.ledger, bundle);
    const release = await completeDisposableNativeRelease(native, { now: timestamp, snapshot: applicationCommit, authority: nativeAuthority });
    const recordControl = await native.native("lib/record-control.mjs");
    recordControl.registerCatalogRecordRelease({ ledger: native.ledger, directory: release.directory, expectedAppCommit: applicationCommit, now });
    const observation = await inspectPilotReadonlySelectedContext({ stateRoot: native.stateRoot, nativeRuntimeRoot: native.runtimeRoot,
      watcherRuntimePackageRootHash: native.ledger.watcherTransportRuntimePackageRootHash, officialHostTrustPolicy: native.trust.trustPolicy,
      watcherTransportTrustPolicy: { trustStorePath: native.transport.context.trustStore.trustStorePath,
        expectedTrustStoreHash: native.transport.context.trustStore.canonicalHash } });
    const ledgerPath = complete ? complete.c.data.descriptor.ledgerPath : path.join(root, "historical431-TEST-ledger.jsonl");
    const seed = complete ? fs.readFileSync(ledgerPath, "utf8") : fs.readFileSync(path.join(REPO, "scripts/test-fixtures/approved-ledger-prefix-884.jsonl"), "utf8").split("\n").slice(0, 431).join("\n") + "\n";
    if (!complete) write(ledgerPath, seed);
    const selectionRoot = complete ? path.join(complete.c.root, "preclaim-selection") : path.join(root, "selection"); fs.mkdirSync(selectionRoot, { mode: 0o700 });
    const maintenanceRoot = fs.realpathSync(fs.mkdtempSync(path.join(REPO, "tmp", "preclaim-context-TEST-"))); f.maintenanceRoot = maintenanceRoot;
    const policyFile = path.join(root, "policy.json"), authorityFile = complete ? path.join(complete.c.root, "preclaim-authority.json") : path.join(root, "authority.json");
    const watcherEnvironment = {
      CATALOG_OFFICIAL_HOST_TRUST_STORE_PATH: native.trust.trustPolicy.trustStorePath,
      CATALOG_OFFICIAL_HOST_TRUST_STORE_SHA256: native.trust.trustPolicy.expectedTrustStoreHash,
      CATALOG_WATCHER_TRANSPORT_SIGNING_KEY_PATH: native.transport.context.signingCredential.signingKeyPath,
      CATALOG_WATCHER_TRANSPORT_TRUST_STORE_PATH: native.transport.context.trustStore.trustStorePath,
      CATALOG_WATCHER_TRANSPORT_TRUST_STORE_SHA256: native.transport.context.trustStore.canonicalHash,
    };
    const hosts = [...new Set(observation.selected.flatMap(row => row.approvedHosts))].sort();
    const configuration = { schemaVersion: 2, type: "pilot-anchor-renewal", activation: "INACTIVE", signingPath: "K1_SUPERVISED",
      stateRoot: native.stateRoot, ledgerPath, appSnapshotCommit: applicationCommit, implementationCommit: commit,
      implementationInputDigest: implementation.digest, ownerPrincipalId: "controller-owner", ownerEpoch: 1,
      expectedHosts: hosts, expectedSourceCount: 2, maximumStarts: 4, environmentModule: null, environmentModuleSha256: null,
      delegation: null, revocation: null };
    write(path.join(root, "pilot-anchor-renewal.json"), configuration);
    const descriptor = { schemaVersion: 1, type: "pilot-environment", stateRoot: native.stateRoot, appSnapshotCommit: applicationCommit,
      runtime: { root: complete ? path.join(complete.stage.directory, "runtime") : native.runtimeRoot, rootHash: native.ledger.watcherTransportRuntimePackageRootHash, applicationCheckout: applicationRoot },
      governedRelease: { binding: governed.binding, bundle: governed.bundle, maxBundleAgeSeconds: 600 }, watcherEnvironment,
      cohort: { hosts, recordIds: [...IDS] }, recordJudge: { credentialId: "TEST-judge", credentialRef: "file:/TEST-never-resolve", principalId: "TEST-judge" },
      anchors: { currentDirectory: path.join(native.stateRoot, "anchors/current"), stagingDirectory: path.join(native.stateRoot, "anchors/staged"), maxRecordReleaseAgeSeconds: 600 },
      guidance: pilotGuidance(native.control.hashJson), proofSpec: { file: path.join(root, "unused-proof-spec.json"), sha256: "b".repeat(64) },
      capture: { boundedPilotDigest: "c".repeat(64), boundedPilotManifest: path.join(root, "unused-manifest.json"), timeoutMs: 1000 },
      scopedRun: { selectionRoot, selectorModule: path.join(REPO, "scripts/option-b-protected-selection.mjs"), timeoutMs: 1000 },
      acceptance: { anchorDayGrant: 4, scopedDayGrant: 4, eligibleRecordCoverageFloor: 2, scope: SCOPE } };
    write(path.join(root, "pilot-environment.json"), descriptor);
    const material = await signingMaterial(), pins = { [KEY_ID]: material.appPublicKeySpki };
    const policy = await makePolicy(material, { now, standingPolicy: await makeStandingPolicy(material, { now }) });
    Object.assign(policy, { ...(complete ? { manifestDigest: complete.stage.manifestDigest, selectionHash: complete.stage.selectionHash,
      sourceGroupsHash: digest(complete.manifest.sourceGroups) } : {}), scope: SCOPE, appSnapshotCommit: applicationCommit, stateRoot: native.stateRoot, ledgerPath,
      runtimeRootHash: descriptor.runtime.rootHash, releaseBundle: governed.bundle, releaseBinding: governed.binding,
      releaseBindingHash: hash(fs.readFileSync(governed.binding)), watcherEnvironment });
    for (const key of ["appSnapshotCommit", "manifestDigest", "runtimeRootHash", "selectionHash", "sourceGroupsHash", "releaseBindingHash", "ledgerPath"])
      policy.allocation[key] = policy[key];
    Object.assign(policy.allocation, { ledgerPrefixSha256: hash(seed), groupConsumedStarts: [0, 0],
      futureGroupStarts: [5, 5], futurePilotStarts: 10, choiceARemainingStarts: 128 });
    Object.assign(policy.budget, { pilotMaxStarts: 10, choiceARemainingStarts: 128 });
    for (const role of ["reviewer", "judge"])
      policy.roleKeys[role].trustStoreSha256 = watcherEnvironment.CATALOG_OFFICIAL_HOST_TRUST_STORE_SHA256;
    policy.standingPolicy = await signTestStandingPolicy(policy, { now });
    const unsigned = await makeAuthority(material, policy, now);
    for (const role of ["reviewer", "judge"]) {
      const { signatureBase64: _old, ...core } = unsigned.roleAuthorizations[role];
      core.decision = a6PilotScopeDecision(SCOPE);
      if (role === "judge") core.nonce = await a6AuthorityInternals.reviewerBindingNonce(unsigned.roleAuthorizations.reviewer);
      const signature = await crypto.webcrypto.subtle.sign("Ed25519", material[role].privateKey, await a6AuthorityInternals.roleSigningBytes(core));
      unsigned.roleAuthorizations[role] = { ...core, signatureBase64: Buffer.from(signature).toString("base64") };
    }
    const authority = await signCatalogEnvelope(unsigned, { keyId: KEY_ID, privateKeyPkcs8: material.appPrivateKeyPkcs8 });
    write(policyFile, policy); write(authorityFile, authority);
    if (complete) { const bytes = fs.readFileSync(authorityFile); write(path.join(selectionRoot, "current.json"), {
      stageDirectory: complete.stage.directory, selectionHash: complete.stage.selectionHash, authorityFile, authorityHash: hash(bytes),
      authorityBase64: bytes.toString("base64"), previousBase64: null }); }
    await initializeA6AuthorityRevocationFloor({ root: path.join(native.stateRoot, "a6-authority-revocations"), authority });
    const scoped = { schemaVersion: 2, type: "production-scoped-run", maintenanceRoot, owner: configuration.ownerPrincipalId, epoch: 1,
      policyFile, nativeReleaseDirectory: release.directory, endpoint: "https://api.catalystcash.test",
      reportCredentialRef: "keychain:TEST-report", statusCredentialRef: "keychain:TEST-status", timeoutMs: 1000 };
    write(path.join(selectionRoot, "scoped-run.json"), scoped);
    const authorityHash = await a6UnsignedAuthorityHash(authority), lifecycleId = a6AuthorityLifecycleId(policy);
    const anchors = { runtimeVersion: { id: "78cd8c43-c409-4dbf-b443-14c959a652fb", tag: "TEST-component", timestamp: now.toISOString() },
      publicCatalogCanonicalHash: "8".repeat(64),
      recordControl: Object.fromEntries(["releaseId", "bundleCanonicalHash", "manifestBytesHash", "planCanonicalHash", "controlContractHash", "enforcementBundleHash"]
        .map(key => [key, observation.registration[key]])),
      selection: { lifecycleId, ...Object.fromEntries(["scope", "appSnapshotCommit", "manifestDigest", "runtimeRootHash", "selectionHash", "sourceGroupsHash", "releaseBindingHash"]
        .map(key => [key, policy[key]])) },
      authority: { authorityId: authority.authorityId, authorityEpoch: authority.authorityEpoch, unsignedAuthorityHash: authorityHash,
        validFrom: authority.validFrom, validUntil: authority.validUntil },
      floor: { lifecycleId, sequence: 0, controlHash: null, active: { authorityId: authority.authorityId, authorityEpoch: authority.authorityEpoch, unsignedAuthorityHash: authorityHash } },
      policyBindings: { issuancePolicyHash: await a6IssuancePolicyHash(policy), captureStandingPolicyHash: digest(policy.standingPolicy),
        recordJudgeDelegation: { status: "NOT_CONFIGURED", hash: null } } };
    const workerAnchorFile = path.join(root, "TEST-worker-anchors.json"); write(workerAnchorFile, anchors);
    const calls = [], reads = [];
    const signing = { CATALOG_SIGNING_KEY_ID: KEY_ID, CATALOG_SIGNING_P256_PRIVATE_KEY_PKCS8_B64URL: material.appPrivateKeyPkcs8 };
    const fetch = async url => {
      calls.push(url);
      const payload = { schemaVersion: 1, type: "catalog-control-a6-authority-witness", ...anchors,
        challenge: new URL(url).searchParams.get("challenge"), attestedAt: now.toISOString(), workerName: "catalystcash-api",
        authorityState: "ACTIVE", decision: "HOLD", reasons: authorityWitnessReasons("ACTIVE"), executionAllowed: false };
      const body = await signAuthorityWitness(payload, signing, { now, pinnedKeys: pins });
      const response = new Response(JSON.stringify(body), { status: 503, headers: { "Content-Type": "application/json" } });
      Object.defineProperty(response, "url", { value: url }); return response;
    };
    const witnessDependencies = { fetch, readCredential: reference => { reads.push(reference); return "r".repeat(48); },
      randomBytes: crypto.randomBytes, clock: () => new Date(now), pinnedKeys: pins };
    Object.assign(f, { complete, commit, implementationRoot, applicationRoot, configuration, descriptor, policy, policyFile, authorityFile, authority, anchors,
      workerAnchorFile, observation, calls, reads, now, fetch, witnessDependencies,
      input: { root, implementationRoot, nativeRuntimeRoot: native.runtimeRoot, workerAnchorFile },
      dependencies: { readSelection: complete ? root => complete.selector.readCurrent341PreclaimSelectionForTest({ root, capability: complete.capability })
        : () => { throw Error("no TEST stage supplied"); }, pinnedKeys: pins, witnessDependencies, testWindow: complete?.testWindow ?? null } });
  }, 180000);


  it.runIf(COMPLETE)("C205 genuine same-stage341, signed single-authority floor/witness and fixed TEST window project into original challenge/claim", async () => {
    const observed = await run(), projected = projectProtectedPreclaimChallengeContext(observed);
    expect(observed.stableBindings.selected.registration.recordDenominator).toBe(341);
    expect(observed.stableBindings.stage.selectionHash).toBe(f.complete.stage.selectionHash);
    expect(observed.stableBindings.ledger.starts).toBe(884);
    expect(observed.missing).not.toContain("PROTECTED_SELECTION_MISSING");
    expect(projected.context.stageDigest).toBe(f.complete.stage.selectionHash);
    expect(projected.context.sourceWindowDigest).toBe(observed.stableBindings.window.recordSha256);
    const config = readAnchorRenewalConfiguration(f.root), prepared = await preparePilotK1MappedObservedTestChallenge({ qualification: {}, observation: observed });
    expect(prepared.challenge.authorityDigest).toBe(observed.stableBindings.local.authorityHash);
    await expect(preparePilotK1MappedObservedTestChallenge({ qualification: {}, observation: observed,
      config: { ...config, expectedHosts: ["foreign.example", "other.example"] } })).rejects.toThrow("DAY_K1_DATA_REQUIRED");
    expect(projected.config.expectedHosts).toEqual(config.expectedHosts);
    expect(projected.config.maximumStarts).toBe(config.maximumStarts);
    expect(projected.config.signingPath).toBe(config.signingPath);
    expect(prepared.challenge.floorDigest).toBe(digest(f.anchors.floor));
    for (const copy of [{ ...observed }, JSON.parse(JSON.stringify(observed))])
      await expect(preparePilotK1MappedObservedTestChallenge({ qualification: {}, observation: copy })).rejects.toThrow("ORIGINAL_OBSERVATION_REQUIRED");
    reservePilotK1TestPresenceAttempt({ challengeHandle: prepared.challengeHandle });
    const pair = await crypto.webcrypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
    const privateKeyPkcs8 = Buffer.from(await crypto.webcrypto.subtle.exportKey("pkcs8", pair.privateKey)).toString("base64url");
    const publicKeySpki = Buffer.from(await crypto.webcrypto.subtle.exportKey("spki", pair.publicKey)).toString("base64url");
    const receipt = await signCatalogEnvelope(prepared.challenge, { keyId: K1_TOUCHID_KEY_ID, privateKeyPkcs8 });
    const handle = await claimPilotK1TestDay({ challengeHandle: prepared.challengeHandle, receiptBytes: canonicalCatalogJson(receipt), pinnedKeys: { [K1_TOUCHID_KEY_ID]: publicKeySpki } });
    expect(Object.isFrozen(handle)).toBe(true); expect(readPilotDayState(config).state).toBe("IN_PROGRESS");
    expect(observed.executionAuthority).toBe(false); expect(projected.claimAllowed).toBe(false);
    console.log("C205_COMPLETE_TEST_CONTEXT " + JSON.stringify({ nativeRecords: 341, ledgerStarts: 884,
      sameStage: true, singleAuthority: true, originalTestClaim: true, softwareTestPresenceOnly: true, productionAuthority: false, actualCycles: 0 }));
  }, 120000);
  it.runIf(COMPLETE)("C205 readonly TEST selector rejects cloned capabilities and production TEMP policy remains held", async () => {
    const selector = f.complete.selector, selectionRoot = f.descriptor.scopedRun.selectionRoot;
    await expect(selector.readCurrent341PreclaimSelectionForTest({ root: selectionRoot, capability: { ...f.complete.capability } })).rejects.toThrow("AUTHENTICATED_TEST_CAPABILITY_REQUIRED");
    await expect(selector.readExecutableSelectionContext(selectionRoot)).rejects.toThrow("PROTECTED_SELECTOR_SCOPE_REQUIRED");
    await expect(selector.readCurrent341PreclaimSelectionForTest({ root: f.root, capability: f.complete.capability })).rejects.toThrow("TEST_CONTEXT_ROOT_REQUIRED");
  }, 30000);

  it("C202 authenticates only original observed TEST origin, never production qualification or copied digests", async () => {
    const before = tree(f.root), observed = await run(), origin = inspectProtectedPreclaimObservationOrigin(observed);
    expect(origin).toMatchObject({ originAuthenticated: true, mode: "TEST_COMPONENT_COMPOSITION_ONLY", root: f.root,
      stableBindingDigest: observed.stableBindingDigest, protectedContextQualified: false, executionAuthority: false,
      claimAllowed: false, launchAllowed: false });
    for (const copy of [{ ...observed }, JSON.parse(JSON.stringify(observed)), { ...origin, mode: "READ_ONLY_PRODUCTION_INPUTS" }])
      expect(() => inspectProtectedPreclaimObservationOrigin(copy)).toThrow("ORIGINAL_OBSERVATION_REQUIRED");
    expect(observed.missing).toContain("PROTECTED_SELECTION_MISSING"); // No stage/tuple placeholders or fabricated challenge.
    expect(tree(f.root)).toEqual(before);
  }, 30000);

  it("C212 binds actual external-root metadata across fresh original observations", async () => {
    const before = await run(), first = inspectProtectedPreclaimObservationOrigin(before);
    expect(first.externalIdentitySha256).toMatch(/^[a-f0-9]{64}$/);
    const marker = path.join(f.root, "C212-owner-private-external-metadata");
    write(marker, "TEST root metadata change outside managed state\n");
    restorations.push(() => fs.unlinkSync(marker));
    expect(() => inspectProtectedPreclaimObservationOrigin(before)).toThrow("IMPLEMENTATION_OR_ROOT_CHANGED");
    const after = await run(), second = inspectProtectedPreclaimObservationOrigin(after);
    expect(after.stableBindingDigest).toBe(before.stableBindingDigest);
    expect(second.externalIdentitySha256).not.toBe(first.externalIdentitySha256);
    expect(second).toMatchObject({ protectedContextQualified: false, executionAuthority: false, claimAllowed: false });
  }, 30000);

  it("C216 association masks only the adoption entry and detects unrelated root changes", async () => {
    const origin = async () => inspectProtectedPreclaimObservationOrigin(await run());
    const adoption = path.join(f.root, "pilot-worker-expected-adoption.json"), unrelated = path.join(f.root, "C216-unrelated-entry");
    write(adoption, "TEST original unsigned placeholder; no adoption authority\n");
    write(unrelated, "TEST original unrelated root entry\n");
    restorations.push(() => fs.unlinkSync(adoption), () => fs.unlinkSync(unrelated));
    const first = await origin();
    expect(first.associationIdentitySha256).toMatch(/^[a-f0-9]{64}$/);
    // Production already requires an adopted packet at preclaim. This checks replacement,
    // not creation: APFS directory nlink also changes when a regular file is added.
    write(adoption, "TEST changed unsigned packet placeholder; no adoption authority\n");
    const changedPacket = await origin();
    expect(changedPacket.associationIdentityParts).toEqual(first.associationIdentityParts);
    expect(changedPacket.associationIdentitySha256).toBe(first.associationIdentitySha256);
    expect(changedPacket).toMatchObject({ executionAuthority: false, claimAllowed: false });
    write(unrelated, "An unrelated root replacement is not an adoption transition.\n");
    const changedRoot = await origin();
    expect(changedRoot.associationIdentitySha256).not.toBe(changedPacket.associationIdentitySha256);
    expect(changedRoot).toMatchObject({ protectedContextQualified: false, executionAuthority: false, claimAllowed: false });
  }, 30000);

  it("C202 revalidates exact original input custody when a later consumer checks origin", async () => {
    const observed = await run();
    replace(f.configuration.ledgerPath, Buffer.concat([fs.readFileSync(f.configuration.ledgerPath), Buffer.from("\n")]));
    expect(() => inspectProtectedPreclaimObservationOrigin(observed)).toThrow("PROTECTED_INPUT_CHANGED");
  }, 30000);
  it("C202 refuses synthetic wall-clock drift after the original observation await", async () => {
    const observed = await run();
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(Date.now() + 10000);
      expect(() => inspectProtectedPreclaimObservationOrigin(observed)).toThrow("OBSERVATION_EXPIRED_OR_INTERRUPTED");
    } finally { vi.useRealTimers(); }
  }, 30000);

  it("keeps missing production Worker anchors explicit and never resolves a credential or sends a request", async () => {
    const before = tree(f.root), result = await run({}, { ...f.input, workerAnchorFile: null });
    expect(tree(f.root)).toEqual(before);
    expect(result.missing).toEqual(expect.arrayContaining(["PROTECTED_SELECTION_MISSING", "EXPECTED_WORKER_DEPLOYMENT_MISSING",
      "EXPECTED_SOURCE_CATALOG_MISSING", "EXPECTED_WORKER_RECORD_CONTROL_MISSING", "WORKER_WITNESS_UNAVAILABLE", "SOURCE_WINDOW_NOT_RECORDED"]));
    expect(result.humanContextDigest).toBeNull(); expect(f.calls).toEqual([]); expect(f.reads).toEqual([]);
    expect(result.stableBindings.selected.records.map(row => row.recordId)).toEqual([...IDS]);
  }, 30000);
  it("authenticates genuine exact-two signed local floor, native341 registration and signed TEST witness without a complete provider claim", async () => {
    const before = tree(f.root), result = await run();
    expect(tree(f.root)).toEqual(before);
    expect(result).toMatchObject({ status: "HOLD", humanContextDigest: null, mode: "TEST_COMPONENT_COMPOSITION_ONLY",
      executionAuthority: false, claimAllowed: false, launchAllowed: false, deploymentAllowed: false,
      authenticatedProductionProvider: false, fullK1Qualified: false, meteredTransitionsQualified: false,
      evidence: { workerObservation: { authenticated: true, activeAuthorityCurrent: true }, nativeObservation: { registration: { recordDenominator: 341 } } } });
    expect(result.missing).toEqual(expect.arrayContaining(["PROTECTED_SELECTION_MISSING", "PRODUCTION_TUPLE_UNQUALIFIED", "HUMAN_CUSTODY_UNQUALIFIED"]));
    expect(Object.isFrozen(result.stableBindings.local.authority.allocation)).toBe(true);
    expect(result.stableBindingDigest).toBe(digest(result.stableBindings));
    expect(result.stableBindings.paths.acquisitionLedger).toBe(f.configuration.ledgerPath);
    expect(result.stableBindings.paths.applicationCheckout).not.toBe(result.stableBindings.paths.implementationRoot);
    expect(result.stableBindings.applicationInputDigest).toBe(captureExactInputs(f.applicationRoot, f.commit).digest);
    expect(result.stableBindings.authorityBytesSha256).toBe(hash(fs.readFileSync(f.authorityFile)));
    console.log("C117_SPLIT_COMPONENT_PROOF " + JSON.stringify({ implementationCommit: f.commit, exactTwoNativeRecords: 2,
      nativeDenominator: 341, selectedStageVerified: false, workerTrust: "DISPOSABLE_TEST_PINS", completeProviderQualified: false, status: result.status }));
  }, 30000);
  it("C134 binds the complete genuine341 logical database digest without authorizing a transition", async () => {
    const before = tree(f.root), result = await run();
    const logical = await inspectPilotReadonlyLogicalState(f.native.stateRoot);
    expect(result.stableBindings.nativeLogicalStateSha256).toBe(logical.logicalStateSha256);
    expect(logical.logicalState.tables.length).toBeGreaterThan(10);
    expect(result.evidence.nativeObservation.registration.recordDenominator).toBe(341);
    expect(result).toMatchObject({ status: "HOLD", humanContextDigest: null, executionAuthority: false,
      claimAllowed: false, launchAllowed: false, authenticatedProductionProvider: false, meteredTransitionsQualified: false });
    expect(tree(f.root)).toEqual(before);
  }, 30000);
  it("C134 observes unrelated native SQL version drift in the root binding instead of accepting a phase", async () => {
    const prior = f.native.ledger.db.prepare("PRAGMA user_version").get().user_version;
    const first = await run();
    try {
      f.native.ledger.db.exec("PRAGMA user_version=" + (prior + 1));
      const second = await run();
      expect(second.stableBindings.nativeLogicalStateSha256).not.toBe(first.stableBindings.nativeLogicalStateSha256);
      expect(second.stableBindingDigest).not.toBe(first.stableBindingDigest);
      expect(second).toMatchObject({ status: "HOLD", claimAllowed: false, meteredTransitionsQualified: false });
    } finally { f.native.ledger.db.exec("PRAGMA user_version=" + prior); }
  }, 30000);
  it("keeps the stable digest across fresh challenge/time and SQLite observation changes", async () => {
    const first = await run(), second = await run();
    expect(first.evidence.workerObservation.challenge).not.toBe(second.evidence.workerObservation.challenge);
    expect(first.stableBindingDigest).toBe(second.stableBindingDigest);
    expect(JSON.stringify(first.stableBindings)).not.toContain("databaseSnapshot");
    expect(JSON.stringify(first.stableBindings)).not.toContain("attestedAt");
  }, 30000);
  it.each(["config", "descriptor", "authority", "policy", "floor", "ledger", "anchors", "implementation-metadata", "application-bytes", "application-metadata", "new-pointer", "new-lock"])(
    "refuses %s byte or metadata drift across the genuine signed witness await", async kind => {
      const dependencies = { ...f.witnessDependencies, fetch: async url => {
        const response = await f.fetch(url);
        const targets = { config: path.join(f.root, "pilot-anchor-renewal.json"), descriptor: path.join(f.root, "pilot-environment.json"),
          authority: f.authorityFile, policy: f.policyFile, floor: path.join(f.native.stateRoot, "a6-authority-revocations", "genesis.json"),
          ledger: f.configuration.ledgerPath, anchors: f.workerAnchorFile };
        if (kind === "new-pointer" || kind === "new-lock") {
          const file = path.join(f.descriptor.scopedRun.selectionRoot, kind === "new-pointer" ? "current.json" : ".selection.lock");
          write(file, "{}"); restorations.push(() => fs.unlinkSync(file));
        } else if (kind === "application-bytes") {
          const file = path.join(f.applicationRoot, "shared/a6PilotScopes.js");
          replace(file, Buffer.concat([fs.readFileSync(file), Buffer.from("\n")]));
        } else if (kind === "implementation-metadata" || kind === "application-metadata") {
          const file = path.join(kind === "application-metadata" ? f.applicationRoot : f.implementationRoot, "shared/a6PilotScopes.js"), stat = fs.statSync(file);
          fs.utimesSync(file, stat.atime, new Date(stat.mtimeMs + 1000));
          restorations.push(() => fs.utimesSync(file, stat.atime, stat.mtime));
        } else if (kind === "config") {
          const file = targets[kind], mode = fs.statSync(file).mode & 0o777;
          fs.chmodSync(file, 0o400); restorations.push(() => fs.chmodSync(file, mode));
        } else replace(targets[kind], Buffer.concat([fs.readFileSync(targets[kind]), Buffer.from("\n")]));
        return response;
      } };
      await expect(run({ witnessDependencies: dependencies })).rejects.toThrow(/PROTECTED_INPUT_CHANGED|IMPLEMENTATION_OR_ROOT_CHANGED/);
    }, 30000);
  it("refuses mismatched independent Worker release anchors before reading the TEST credential", async () => {
    const reads = f.reads.length, calls = f.calls.length;
    replace(f.workerAnchorFile, { ...f.anchors, recordControl: { ...f.anchors.recordControl, manifestBytesHash: "f".repeat(64) } });
    await expect(run()).rejects.toThrow("WORKER_LOCAL_BINDING_MISMATCH");
    expect(f.reads).toHaveLength(reads); expect(f.calls).toHaveLength(calls);
  }, 30000);
  it("retains real signature, native guidance and exact implementation refusal boundaries", async () => {
    const reads = f.reads.length;
    replace(f.authorityFile, { ...f.authority, signature: { ...f.authority.signature, value: "A".repeat(86) } });
    await expect(run()).rejects.toThrow();
    for (const restore of restorations.splice(0).reverse()) restore();
    replace(path.join(f.root, "pilot-environment.json"), { ...f.descriptor, guidance: { ...f.descriptor.guidance, controlContractHash: "0".repeat(64) } });
    await expect(run()).rejects.toThrow("NATIVE_DESCRIPTOR_BINDING_MISMATCH");
    for (const restore of restorations.splice(0).reverse()) restore();
    replace(path.join(f.implementationRoot, "shared/a6PilotScopes.js"), Buffer.concat([fs.readFileSync(path.join(f.implementationRoot, "shared/a6PilotScopes.js")), Buffer.from("\n")]));
    await expect(run()).rejects.toThrow("TRACKED_INPUT_DRIFT");
    expect(f.reads).toHaveLength(reads);
  }, 30000);
  it.runIf(Boolean(PRIOR))("calls the genuine generated readonly selector and refuses the historical ten-record stage without widening the exact-two comparator", async () => {
    const parent = path.join(f.root, "bounded-offline-C117"); fs.mkdirSync(parent, { mode: 0o700 });
    try {
      const applicationRoot = f.applicationRoot, commit = f.commit;
      linkExistingTestDependencies(REPO, applicationRoot);
      const tuple = createExactTuple({ applicationRoot, implementationRoot: REPO, applicationCommit: commit, implementationCommit: commit });
      const original = JSON.parse(fs.readFileSync(path.join(REPO, "catalog/option-b-pilot-manifest.json")));
      const output = path.join(parent, "candidate");
      await prepareFreshnessRuntime({ source: PRIOR, output, exactTuple: tuple, applicationRoot, nodeModules: path.join(REPO, "node_modules") });
      const reviewed = await verifyReviewedCandidate({ candidateRoot: path.join(output, "runtime"), implementationRoot: REPO, applicationRoot, exactTuple: tuple });
      const manifest = deriveDisposableManifest(original, reviewed, { ledgerPath: f.configuration.ledgerPath });
      const generated = buildDisposableSelector({ source: path.join(REPO, "scripts/option-b-protected-selection.mjs"), rootHash: reviewed.rootHash, manifestDigest: manifest.manifestDigest, exactTuple: tuple });
      const contract = buildDisposableContract({ source: path.join(REPO, "scripts/option-b-installation-contract.mjs"), rootHash: reviewed.rootHash, manifestDigest: manifest.manifestDigest, exactTuple: tuple });
      f.cleanupGenerated = writeCurrent884GeneratedSources(generated.content, contract.content);
      for (const name of ["disposable-option-b-protected-selection.mjs", "disposable-option-b-installation-contract.mjs"]) {
        const report = JSON.parse(execFileSync("trestle", ["scan", path.join(REPO, "scripts", name),
          "--skip-vcs-ignored=false", "--auto-excludes=false", "--output-format=json"], { encoding: "utf8" }));
        expect(report.summary.scannedFileCount).toBe(1); expect(report.summary.totalCount).toBe(0);
        expect(report.diagnostics).toEqual([]);
      }
      const manifestFile = path.join(parent, "manifest.json"); write(manifestFile, JSON.stringify(manifest, null, 2) + "\n");
      const selector = await import(pathToFileURL(path.join(REPO, "scripts/disposable-option-b-protected-selection.mjs")).href);
      const stage = await selector.stageExecutableSelection({ output: path.join(parent, "stage"), candidateRoot: path.join(output, "runtime"),
        manifestFile, frozenApp: applicationRoot, priorRuntime: PRIOR, fullPlist: path.join(REPO, "scripts/test-fixtures/qualified-full.plist") });
      const protectedRoot = path.join(parent, "selection"); fs.mkdirSync(protectedRoot, { mode: 0o700 });
      const authority = { schemaVersion: 2, type: "governed-bounded-pilot-authorization", mode: "OFFLINE_QUALIFICATION",
        selectionHash: stage.selectionHash, manifestDigest: stage.manifestDigest, runtimeRootHash: stage.candidate.rootHash, appSnapshotCommit: commit };
      const authorityFile = path.join(parent, "authority.json"), bytes = Buffer.from(JSON.stringify(authority)); write(authorityFile, bytes);
      write(path.join(protectedRoot, "current.json"), { stageDirectory: stage.directory, selectionHash: stage.selectionHash, authorityFile,
        authorityHash: hash(bytes), authorityBase64: bytes.toString("base64"), previousBase64: null });
      replace(path.join(f.root, "pilot-environment.json"), { ...f.descriptor, scopedRun: { ...f.descriptor.scopedRun, selectionRoot: protectedRoot } });
      let verified = false;
      const before = tree(parent);
      await expect(run({ readSelection: async root => {
        const result = await selector.readExecutableSelectionContext(root);
        expect(result.stage.selectionHash).toBe(stage.selectionHash); verified = true; return result;
      } })).rejects.toThrow("SELECTED_STAGE_BINDING_MISMATCH");
      expect(verified).toBe(true); expect(tree(parent)).toEqual(before);
      console.log("C117_GENUINE_STAGE_REFUSAL " + JSON.stringify({ tuple: tuple.digest, stage: stage.selectionHash, baseline: 431,
        selectedRecords: 10, providerRequiredRecords: 2, completeProviderQualified: false }));
    } finally { f.cleanupGenerated?.(); f.cleanupGenerated = null; remove(parent); }
  }, 120000);
});
