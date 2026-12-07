// Fixed local retained-page TEST fixture; no production trust, source calls or scoped execution.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { pathToFileURL } from "node:url";
import { execFileSync, spawnSync } from "node:child_process";
import { sha256Canonical } from "../catalog-maintenance-adapter-contracts.mjs";
import { scanGeneratedContent } from "../scan-generated-content.mjs";
import { current884AccountingSandboxProfile } from "./current884-accounting-context.mjs";
import { RUNTIME_TEST_ROOT as ROOT, current884RuntimeEnvironment, current884AnchorSandboxProfile, authenticateCurrent884AnchorNullSink, current884AnchorWatcherEnvironment } from "./current884-runtime-context.mjs";
import { c339RetainedPhaseRoot, c339ScopedExecutionPath } from "./c339-k2-retained-test-recovery.mjs";

const hash = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const fail = code => { throw new Error("current884 anchor fixture: " + code); };
const generatedSourcePaths = ["disposable-option-b-protected-selection.mjs", "disposable-option-b-installation-contract.mjs"]
  .map(name => path.join(ROOT, "scripts", name));
export function assertCurrent884GeneratedSourcesAbsent() {
  for (const file of generatedSourcePaths) {
    try { fs.lstatSync(file); } catch (error) { if (error.code === "ENOENT") continue; throw error; }
    fail("GENERATED_SOURCE_ALREADY_EXISTS");
  }
}
// The owner gets cleanup only for this call's successful exclusive creations.
export function writeCurrent884GeneratedSources(selector, contract) {
  assertCurrent884GeneratedSourcesAbsent();
  const owned = [];
  const cleanup = () => {
    for (const item of [...owned].reverse()) {
      let stat;
      try { stat = fs.lstatSync(item.file); } catch (error) {
        if (error.code !== "ENOENT") throw error;
        owned.splice(owned.indexOf(item), 1); continue;
      }
      if (!stat.isFile() || stat.isSymbolicLink() || stat.dev !== item.dev || stat.ino !== item.ino
        || stat.uid !== item.uid || stat.nlink !== 1) fail("GENERATED_SOURCE_OWNERSHIP_CHANGED");
      fs.unlinkSync(item.file); owned.splice(owned.indexOf(item), 1);
    }
  };
  try {
    for (const [index, text] of [selector, contract].entries()) {
      const file = generatedSourcePaths[index];
      scanGeneratedContent(path.relative(ROOT, file), text);
      const fd = fs.openSync(file, "wx", 0o600);
      try {
        const { dev, ino, uid } = fs.fstatSync(fd);
        owned.push({ file, dev, ino, uid });
        fs.writeFileSync(fd, text);
      } finally { fs.closeSync(fd); }
      const report = JSON.parse(execFileSync("trestle", ["scan", file, "--skip-vcs-ignored=false",
        "--auto-excludes=false", "--output-format=json"], { stdio: ["ignore", "pipe", "pipe"] }));
      if (report.summary?.scannedFileCount !== 1 || report.summary?.totalCount !== 0
        || report.diagnostics?.length || report.findings?.length) fail("GENERATED_SOURCE_POSTSCAN_REFUSED");
    }
    return cleanup;
  } catch (error) { cleanup(); throw error; }
}
const retained = [
  ["rewards-card:paypal-cashback-mastercard", "paypal-cashback-diagnostic-v2-round-1-5.json", "919fa2460e6a2a8578ef0419375f06588b4aa62ca9fa4a7c85b9655227c16add",
    "paypal-cashback-diagnostic-v2-round-2-5.json", "2bec9c82b08dbd58d0072cd00c64ac48d663ad457c52ef30d5378f4657392e3e"],
  ["rewards-card:onepay-cashrewards-world-mastercard", "onepay-cashrewards-diagnostic-v2-round-1-3.json", "48d58c9754ebdc18a984911d814efea2e4db30ec3bb9241cef97fd3f19970d4d",
    "onepay-cashrewards-diagnostic-v2-round-2-3.json", "f6d3731428756af0c0d796d6c4002d02a0a5e663e8eed9c6ddf39ac452fdd411"],
];
function page(name, pin) {
  const bytes = fs.readFileSync(path.join(ROOT, "scripts/test-fixtures/retained-evidence", name));
  if (hash(bytes) !== pin) fail("RETAINED_PAGE_CHANGED");
  return Buffer.from(JSON.parse(bytes).captures[0].bodyBase64, "base64");
}
function protectedFile(root, file) {
  if (typeof file !== "string" || !file.startsWith(root + path.sep) || fs.realpathSync(file) !== file) fail("ARTIFACT_PATH_REFUSED");
  const info = fs.lstatSync(file);
  if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1 || info.uid !== process.getuid() || (info.mode & 0o077)) fail("ARTIFACT_FILE_REFUSED");
  return fs.readFileSync(file);
}
export function verifyCurrent884AnchorArtifacts(context) {
  const a = context.anchor, root = context.root;
  const watcherEnvironment = current884AnchorWatcherEnvironment(context);
  if (!a || a.type !== "current884-fixed-anchor-fixture" || a.operationalAuthorization !== false || a.counted !== false
    || a.authorizedStarts !== 0 || a.maximumStarts !== 4 || a.applicationCommit !== context.tuple.application.commit
    || a.runtimeRoot !== path.join(a.stageDirectory, "runtime") || !a.stageDirectory.startsWith(root + path.sep)
    || a.runtimeRootHash !== context.productionRuntimeRootHash || a.fixtureAt !== context.data.descriptor.fixtureAt
    || a.ledgerPath !== context.data.descriptor.ledgerPath) fail("ANCHOR_BINDING_REFUSED");
  if (a.nativeAssembly?.type !== "current884-original-native-assembly-test"
    || a.nativeAssembly.supervisor !== "TEST-native-supervisor-" + path.basename(root)
    || a.nativeAssembly.operationalAuthorization !== false || a.nativeAssembly.counted !== false) fail("NATIVE_ASSEMBLY_BINDING_REFUSED");
  const metadata = JSON.parse(protectedFile(root, a.registrationMetadata));
  if (metadata.nativeRoot !== a.nativeTestVerifier.root || fs.realpathSync(metadata.nativeRoot) !== metadata.nativeRoot) fail("REGISTRATION_NATIVE_ROOT_REFUSED");
  const provisioned = metadata.trust?.provisioned, directory = a.trustDirectory;
  if (!provisioned || provisioned.directoryPath !== directory || !directory.startsWith(root + path.sep)
    || fs.realpathSync(directory) !== directory || fs.lstatSync(directory).uid !== process.getuid()
    || (fs.lstatSync(directory).mode & 0o777) !== 0o700) fail("TEST_TRUST_DIRECTORY_REFUSED");
  const names = { officialHostTrustStorePath: "official-host-role-trust-store.json",
    reviewerSigningCredentialPath: "official-host-reviewer-signing-credential.json",
    judgeSigningCredentialPath: "official-host-judge-signing-credential.json",
    watcherTransportTrustStorePath: "watcher-transport-trust-store.json",
    watcherTransportSigningCredentialPath: "watcher-transport-signing-credential.json", provisioningReceiptPath: "provisioning-receipt.json" };
  for (const [field, name] of Object.entries(names)) {
    const target = path.join(directory, name);
    if (provisioned[field] !== target || !a.artifacts.some(item => item.file === target)) fail("TEST_CREDENTIAL_PATH_REFUSED");
    protectedFile(root, target);
  }
  if (watcherEnvironment.CATALOG_OFFICIAL_HOST_TRUST_STORE_PATH !== provisioned.officialHostTrustStorePath
    || watcherEnvironment.CATALOG_OFFICIAL_HOST_TRUST_STORE_SHA256 !== provisioned.officialHostTrustStoreCanonicalHash
    || metadata.trust.trustStoreCanonicalHash !== provisioned.officialHostTrustStoreCanonicalHash) fail("TEST_TRUST_BINDING_REFUSED");
  if (!Array.isArray(a.artifacts) || new Set(a.artifacts.map(item => item.file)).size !== a.artifacts.length) fail("ARTIFACT_INVENTORY_REFUSED");
  for (const { file, sha256 } of a.artifacts) if (hash(protectedFile(root, file)) !== sha256) fail("ARTIFACT_HASH_REFUSED");
  const pilot = JSON.parse(protectedFile(root, a.manifestFile));
  const { manifestDigest, ...body } = pilot;
  if (manifestDigest !== sha256Canonical(body) || manifestDigest !== a.manifestDigest
    || body.preparationQualification?.builder !== "option-b-current-inventory-operational-basis/v2"
    || body.testDerivation?.operationalAuthorization !== false || body.testDerivation?.counted !== false
    || body.testDerivation?.context?.descriptorDigest !== context.data.descriptor.descriptorDigest
    || body.applicationSnapshotCommit !== context.tuple.application.commit || body.policy?.globalRecordDenominator !== 341
    || body.selectedRecords?.length !== 2 || body.accounting?.baselineStarts !== 884
    || body.accounting?.ledgerPath !== a.ledgerPath || body.accounting?.maximumPilotStarts !== 10
    || sha256Canonical(body.sourceGroups) !== a.sourceGroupsHash) fail("MANIFEST_REFUSED");
  for (const { path: name, sha256 } of a.nativeTestVerifier.files) {
    const file = path.join(a.nativeTestVerifier.root, name);
    if (!protectedFile(root, file).equals(fs.readFileSync(file)) || hash(fs.readFileSync(file)) !== sha256) fail("TEST_NATIVE_VERIFIER_CHANGED");
  }
  const descriptor = JSON.parse(protectedFile(root, a.descriptorFile));
  if (descriptor.runtime.root !== a.runtimeRoot || descriptor.runtime.rootHash !== a.runtimeRootHash
    || descriptor.stateRoot !== a.stateRoot || descriptor.capture.boundedPilotDigest !== manifestDigest
    || descriptor.capture.boundedPilotManifest !== a.manifestFile || descriptor.appSnapshotCommit !== a.applicationCommit
    || sha256Canonical(descriptor.cohort.recordIds.slice().sort()) !== sha256Canonical(retained.map(row => row[0]).sort())
    || sha256Canonical(descriptor.watcherEnvironment) !== sha256Canonical(a.watcherEnvironment)) fail("DESCRIPTOR_REFUSED");
  const config = JSON.parse(protectedFile(root, a.configFile));
  if (config.maximumStarts !== 4 || config.ledgerPath !== a.ledgerPath || config.stateRoot !== a.stateRoot
    || config.activation !== "INACTIVE" || config.appSnapshotCommit !== a.applicationCommit) fail("CONFIG_REFUSED");
  const table = JSON.parse(protectedFile(root, a.pageTable));
  if (Object.keys(table).sort().join("\n") !== pilot.sourceGroups.map(group => group.sourceUrl).sort().join("\n")) fail("PAGE_ROSTER_REFUSED");
  for (const group of pilot.sourceGroups) {
    const entry = table[group.sourceUrl], row = retained.find(item => item[0] === group.recordIds[0]);
    if (!entry || Object.keys(entry).join() !== "file" || !row
      || !protectedFile(root, entry.file).equals(page(row[3], row[4]))) fail("RETAINED_PAGE_CHANGED");
  }
  const registrationTable = JSON.parse(protectedFile(root, a.registrationPageTable));
  for (const group of pilot.sourceGroups) {
    const row = retained.find(item => item[0] === group.recordIds[0]), entry = registrationTable[group.sourceUrl];
    if (!entry || !protectedFile(root, entry.file).equals(page(row[1], row[2]))) fail("REGISTRATION_PAGE_CHANGED");
  }
  return { pilot, descriptor, config };
}
/** Trusted owner setup outside the OS sandbox; local tools still run with network/external writes denied. */
export async function prepareCurrent884AnchorFixture({ prepared, evidenceRoot, priorRuntime, profile = null, connectedDay = false, originalStartupTest = false, originalStartupFault = "NONE", originalFullTest = false, originalFullRenewalTest = false, originalFullSigningTest = false, originalFullRegistrationTest = false }) {
  if (!["NONE", "LEDGER_IDENTITY_AFTER_SQL", "FOREIGN_NONCE", "DUPLICATE_FRAME", "MISSING_FRAME"].includes(originalStartupFault)
    || originalStartupFault !== "NONE" && !originalStartupTest) fail("ORIGINAL_STARTUP_FAULT_REFUSED");
  if(typeof originalFullRegistrationTest!=="boolean"||originalFullRegistrationTest&&!originalFullSigningTest)fail("ORIGINAL_FULL_REGISTRATION_PROFILE_REFUSED");
  if (typeof originalFullSigningTest !== "boolean" || originalFullSigningTest && !originalFullRenewalTest) fail("ORIGINAL_FULL_SIGNING_PROFILE_REFUSED");
  if (typeof originalFullRenewalTest !== "boolean" || originalFullRenewalTest && !originalFullTest) fail("ORIGINAL_FULL_RENEWAL_PROFILE_REFUSED");
  if (typeof originalFullTest !== "boolean" || originalFullTest && (originalStartupTest || connectedDay !== true)) fail("ORIGINAL_FULL_PROFILE_REFUSED");
  if (typeof originalStartupTest !== "boolean" || originalStartupTest && connectedDay !== true) fail("ORIGINAL_STARTUP_PROFILE_REFUSED");
  if (typeof connectedDay !== "boolean" || connectedDay && profile !== "OPAQUE_POSTSTAGE_SCOPED_RUNTIME_ONLY") fail("CONNECTED_DAY_PROFILE_REFUSED");
  if (![null, "OPAQUE_POSTSTAGE_SCOPED_RUNTIME_ONLY"].includes(profile)) fail("CLOSED_PROFILE_REQUIRED");
  assertCurrent884GeneratedSourcesAbsent();
  const c = prepared.context, { root, tuple, applicationRoot } = c;
  const { verifyExactTuple } = await import("../freshness-exact-tuple.mjs");
  verifyExactTuple({ tuple, applicationRoot, implementationRoot: ROOT, runtimeRoot: c.candidateRoot });
  const { buildCurrent341TestDerivative, authenticateCurrent341TestDerivative } = await import("./current341-test-derivative.mjs");
  const options = { applicationRoot, implementationRoot: ROOT, candidateRoot: c.candidateRoot, exactTuple: tuple,
    basisManifestFile: path.join(evidenceRoot, "current341-reconciled-0b15faef-C231/manifest.json"),
    basisTupleFile: path.join(evidenceRoot, "current341-reconciled-0b15faef-C231/exact-local-tuple.json"),
    root, at: c.data.descriptor.fixtureAt,
    ...(c.data.descriptor.retainedK2Calendar ? { retainedK2Calendar: c.data.descriptor.retainedK2Calendar } : {}) };
  const result = await buildCurrent341TestDerivative(options), pilot = result.manifest;
  const derivative = await authenticateCurrent341TestDerivative(result.bytes, options);
  const { buildDisposableSelector, buildDisposableContract } = await import("../disposable-governed-tuple.mjs");
  const { bootstrapScopedQualification, stageScopedQualification } = await import("./scoped-qualification-bootstrap.mjs");
    const native = name => import(pathToFileURL(path.join(c.candidateRoot, name)).href);
    const now = new Date(Date.now() - 15000).toISOString();
    const { buildCatalogRecordWatchPlan } = await import("../catalog-record-watch-plan.mjs");
    const { buildPilotBootstrapRecordRelease, pilotGuidance } = await import("../freshness-pilot-bootstrap.mjs");
    const appPlan = await buildCatalogRecordWatchPlan({ root: applicationRoot, generatedAt: now });
    const reconciliationVersion = (await native("lib/record-denominator-reconciliation.mjs")).RECORD_DENOMINATOR_RECONCILIATION_VERSION;
    const { createDisposableNativeRewards } = await import("./disposable-native-rewards.mjs");
    const { provisionedHostTrust } = await import("./provisioned-host-trust.mjs");
    const { validatePilotProofSpec } = await import("../freshness-pilot-proof-spec.mjs");
    const spec = validatePilotProofSpec(JSON.parse(fs.readFileSync(path.join(ROOT, "catalog/pilot-record-proof-spec.json"))));
    let bootstrap;
    const previousTmp = process.env.TMPDIR; process.env.TMPDIR = root;
    let f;
    try { f = await createDisposableNativeRewards({ now, parent: root, selected: pilot.selectedRecords.map(row => row.recordId),
      historicalInventory: false, testReplayVerifier: false, hostTrustFactory: provisionedHostTrust,
      watcherRuntimePackageRootHash: c.productionRuntimeRootHash,
      registrationPages: Object.fromEntries(retained.map(row => [row[0], page(row[1], row[2])])),
      realPages: Object.fromEntries(retained.map(row => [row[0], page(row[3], row[4])])), proofSpecRecords: spec.records,
      planFactory: ({ hashJson }) => { bootstrap = buildPilotBootstrapRecordRelease({ appPlan, manifest: pilot,
        appSnapshotCommit: tuple.application.commit, generatedAt: now, hashJson, reconciliationVersion }); return bootstrap.plan; } });
    } finally { if (previousTmp === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = previousTmp; }
  const scopedOwner = profile ? await prepareScopedRuntimeOwner(root, pilot) : null;
  let cleanupGenerated = () => {}, retainedGenerated = false;
  try {
    const selector = buildDisposableSelector({ source: path.join(ROOT, "scripts/option-b-protected-selection.mjs"),
      rootHash: c.productionRuntimeRootHash, manifestDigest: pilot.manifestDigest, exactTuple: tuple, current341TestCapability: derivative, current341ScopedTestProfile: profile });
    const contract = buildDisposableContract({ source: path.join(ROOT, "scripts/option-b-installation-contract.mjs"),
      rootHash: c.productionRuntimeRootHash, manifestDigest: pilot.manifestDigest, exactTuple: tuple });
    cleanupGenerated = writeCurrent884GeneratedSources(selector.content, contract.content);
    const manifestFile = path.join(root, "anchor-manifest.json");
    fs.writeFileSync(manifestFile, result.bytes, { flag: "wx", mode: 0o600 });
    const qualification = await bootstrapScopedQualification({ implementationRoot: ROOT, applicationRoot,
      candidateRoot: c.candidateRoot, runtimeRootHash: c.productionRuntimeRootHash, manifestDigest: pilot.manifestDigest,
      manifestFile, exactTuple: tuple, current341Test: { basisManifestFile: options.basisManifestFile,
        basisTupleFile: options.basisTupleFile, root, at: options.at,
        ...(options.retainedK2Calendar ? { retainedK2Calendar: options.retainedK2Calendar } : {}) }, scopedTestOwner: scopedOwner });
    const stage = await stageScopedQualification(qualification, { output: path.join(root, "anchor-stage"),
      priorRuntime, fullPlist: path.join(ROOT, "scripts/test-fixtures/qualified-full.plist") });
    const runtimeRoot = path.join(stage.directory, "runtime");
    const { buildGovernedPilotRelease } = await import("./governed-pilot-release.mjs");
    const governedRoot = path.join(root, "anchor-governed"); fs.mkdirSync(governedRoot, { mode: 0o700 });
    const governed = await buildGovernedPilotRelease({ runtime: runtimeRoot, root: governedRoot,
      snapshot: tuple.application.commit, now, lifecycle: "production" });
    const watcherEnvironment = {
      CATALOG_OFFICIAL_HOST_TRUST_STORE_PATH: f.trust.trustPolicy.trustStorePath,
      CATALOG_OFFICIAL_HOST_TRUST_STORE_SHA256: f.trust.trustPolicy.expectedTrustStoreHash,
      CATALOG_WATCHER_TRANSPORT_SIGNING_KEY_PATH: f.transport.context.signingCredential.signingKeyPath,
      CATALOG_WATCHER_TRANSPORT_TRUST_STORE_PATH: f.transport.context.trustStore.trustStorePath,
      CATALOG_WATCHER_TRANSPORT_TRUST_STORE_SHA256: f.transport.context.trustStore.canonicalHash };
    const env = { ...current884RuntimeEnvironment(root), ...watcherEnvironment, CC_REPO: applicationRoot, WATCHER_STATE_DIR: f.stateRoot };
    const { writePilotScopedRecordRelease } = await import("../freshness-pilot-record-release.mjs");
    const records = writePilotScopedRecordRelease(path.join(root, "anchor-bootstrap"), bootstrap.release);
    const trustArgs = ["--release-bundle", governed.bundle, "--release-binding", governed.binding,
      "--expected-app-commit", tuple.application.commit, "--max-bundle-age-seconds", "600"];
    const coverageArgs = [path.join(runtimeRoot, "run.mjs"), "--coverage-sync", ...trustArgs];
    const recordArgs = [path.join(runtimeRoot, "tools/sync-record-release.mjs"), "--release", records,
      "--expected-app-commit", tuple.application.commit, "--max-age-seconds", "600"];
    const verifier = await native("lib/runtime-package-integrity.mjs");
    const invoke = args => {
      if (![coverageArgs, recordArgs].some(expected => sha256Canonical(args) === sha256Canonical(expected))) fail("LOCAL_COMMAND_REFUSED");
      if (verifier.verifyRuntimePackageIntegrity({ root: runtimeRoot }).rootHash !== c.productionRuntimeRootHash) fail("STAGE_CHANGED");
      const before = fs.readFileSync(c.data.descriptor.ledgerPath);
      const executed = spawnSync("/usr/bin/sandbox-exec", ["-p", current884AccountingSandboxProfile(root), process.execPath, ...args],
        { cwd: runtimeRoot, env, encoding: "utf8", timeout: 60000, maxBuffer: 1024 * 1024 });
      if (!fs.readFileSync(c.data.descriptor.ledgerPath).equals(before)) fail("LOCAL_PREPARATION_APPENDED_START");
      return executed;
    };
    const { prepareRegistrationBase } = await import("../freshness-pilot-state-root.mjs");
    const registrationBase = await prepareRegistrationBase({ stateRoot: f.stateRoot, runtimeRoot, ledger: f.ledger, invoke,
      governance: await native("lib/governed-release.mjs"), control: f.control,
      releaseBundle: governed.bundle, releaseBinding: governed.binding, appSnapshotCommit: tuple.application.commit,
      fullCustody: path.join(root, "unused-full-custody"), now: new Date(), maxBundleAgeSeconds: 600 });
    const renewal = path.join(root, "anchor-renewal"); fs.mkdirSync(renewal, { mode: 0o700 });
    const { PILOT_ENVIRONMENT_FILE } = await import("../freshness-pilot-environment.mjs");
    const { ANCHOR_RENEWAL_CONFIG } = await import("../freshness-pilot-anchor-renewal.mjs");
    const specFile = path.join(renewal, "proof-spec.json");
    fs.copyFileSync(path.join(ROOT, "catalog/pilot-record-proof-spec.json"), specFile); fs.chmodSync(specFile, 0o600);
    const descriptor = { schemaVersion: 1, type: "pilot-environment", stateRoot: f.stateRoot, appSnapshotCommit: tuple.application.commit,
      runtime: { root: runtimeRoot, rootHash: c.productionRuntimeRootHash, applicationCheckout: applicationRoot },
      governedRelease: { bundle: governed.bundle, binding: governed.binding, maxBundleAgeSeconds: 600 }, watcherEnvironment,
      cohort: { recordIds: pilot.selectedRecords.map(row => row.recordId).sort(),
        hosts: pilot.sourceGroups.map(group => group.sourceHost.replace(/^www\./u, "")).sort() },
      recordJudge: { credentialRef: "file:" + f.trust.provisioned.judgeSigningCredentialPath,
        credentialId: f.trust.keys[1].credentialId, principalId: f.trust.keys[1].principalId },
      anchors: { stagingDirectory: path.join(f.stateRoot, "pilot-anchors/staging"),
        currentDirectory: path.join(f.stateRoot, "pilot-anchors/current"), maxRecordReleaseAgeSeconds: 600 },
      guidance: pilotGuidance(f.control.hashJson), proofSpec: { file: specFile, sha256: hash(fs.readFileSync(specFile)) },
      capture: { timeoutMs: 60000, boundedPilotManifest: manifestFile, boundedPilotDigest: pilot.manifestDigest },
      scopedRun: { selectionRoot: path.join(root, "unopened-scoped"), selectorModule: path.join(ROOT, "scripts/disposable-option-b-protected-selection.mjs"), timeoutMs: 60000 },
      acceptance: { anchorDayGrant: 4, scopedDayGrant: 20, eligibleRecordCoverageFloor: 2, scope: pilot.preparationQualification.pilotScope } };
    const config = { schemaVersion: 1, type: "pilot-anchor-renewal", activation: "INACTIVE", signingPath: "K1_SUPERVISED",
      stateRoot: f.stateRoot, ledgerPath: c.data.descriptor.ledgerPath, appSnapshotCommit: tuple.application.commit,
      ownerPrincipalId: "TEST-anchor-owner", ownerEpoch: 1, expectedHosts: descriptor.cohort.hosts, expectedSourceCount: 2,
      maximumStarts: 4, environmentModule: path.join(ROOT, "scripts/freshness-pilot-environment.mjs"),
      environmentModuleSha256: hash(fs.readFileSync(path.join(ROOT, "scripts/freshness-pilot-environment.mjs"))), delegation: null, revocation: null };
    const descriptorFile = path.join(renewal, PILOT_ENVIRONMENT_FILE), configFile = path.join(renewal, ANCHOR_RENEWAL_CONFIG);
    for (const [file, value] of [[descriptorFile, descriptor], [configFile, config]]) fs.writeFileSync(file, JSON.stringify(value, null, 2) + "\n", { flag: "wx", mode: 0o600 });
    const pageTable = path.join(renewal, "pages.json"), table = {}, registrationTable = {};
    for (const group of pilot.sourceGroups) {
      const row = retained.find(item => item[0] === group.recordIds[0]), file = path.join(renewal, "daily-" + group.index + ".html");
      fs.writeFileSync(file, page(row[3], row[4]), { flag: "wx", mode: 0o600 }); table[group.sourceUrl] = { file };
      const registrationFile = path.join(renewal, "registration-" + group.index + ".html");
      fs.writeFileSync(registrationFile, page(row[1], row[2]), { flag: "wx", mode: 0o600 });
      registrationTable[group.sourceUrl] = { file: registrationFile };
    }
    fs.writeFileSync(pageTable, JSON.stringify(table) + "\n", { flag: "wx", mode: 0o600 });
    const registrationPageTable = path.join(renewal, "registration-pages.json");
    fs.writeFileSync(registrationPageTable, JSON.stringify(registrationTable) + "\n", { flag: "wx", mode: 0o600 });
    const registrationMetadata = path.join(renewal, "registration-fixture.json");
    fs.writeFileSync(registrationMetadata, JSON.stringify({ now, nativeRoot: f.runtimeRoot, manifest: f.manifest,
      sources: f.sources, recordsBySource: [...f.recordsBySource], rawById: [...f.rawById],
      transport: { directoryPath: path.dirname(f.transport.context.signingCredential.signingKeyPath),
        signingKeyPath: f.transport.context.signingCredential.signingKeyPath, trustStorePath: f.transport.context.trustStore.trustStorePath,
        trustStoreCanonicalHash: f.transport.context.trustStore.canonicalHash },
      trust: { keys: f.trust.keys, provisioned: f.trust.provisioned,
        trustStoreCanonicalHash: f.trust.trustStoreCanonicalHash } }) + "\n", { flag: "wx", mode: 0o600 });
    const artifacts = [];
    const add = file => {
      if (!file.startsWith(root + path.sep) || fs.realpathSync(file) !== file) fail("FIXTURE_ARTIFACT_PATH_REFUSED");
      fs.chmodSync(file, 0o600);
      if (!artifacts.some(item => item.file === file)) artifacts.push({ file, sha256: hash(fs.readFileSync(file)) });
    };
    for (const file of [manifestFile, descriptorFile, configFile, pageTable, registrationPageTable, registrationMetadata, specFile, governed.binding,
      ...Object.entries(f.trust.provisioned).filter(([name]) => name.endsWith("Path") && name !== "directoryPath").map(([, file]) => file),
      ...Object.values(table).map(row => row.file), ...Object.values(registrationTable).map(row => row.file), ...Object.values(watcherEnvironment).filter(value => value.startsWith("/"))]) add(file);
    for (const [name, file] of Object.entries(f.trust.provisioned)) if (name.endsWith("Path") && name !== "directoryPath") fs.chmodSync(file, 0o400);
    const walk = (directory, visit) => {
      for (const item of fs.readdirSync(directory, { withFileTypes: true })) {
        const file = path.join(directory, item.name);
        if (item.isDirectory()) walk(file, visit); else { fs.chmodSync(file, 0o600); visit(file); }
      }
    };
    walk(governed.bundle, add);
    const nativeFiles = []; walk(f.runtimeRoot, file => {
      nativeFiles.push({ path: path.relative(f.runtimeRoot, file), sha256: hash(fs.readFileSync(file)) }); fs.chmodSync(file, 0o400);
    });
    const nativeTestVerifier = { root: f.runtimeRoot, files: nativeFiles, sourceArchiveSha256: hash(fs.readFileSync(path.join(ROOT, "scripts/runtime-patches/base-runtime.json.gz"))),
      registrationPackageSha256: hash(fs.readFileSync(path.join(ROOT, "scripts/runtime-patches/pilot-real-page-candidate-capture.mjs"))),
      closureSha256: sha256Canonical(nativeFiles), domain: "PRODUCTION_NATIVE_INGRESS_WITH_TEST_TRUST_OFFLINE_PAGES" };
    const runOverlay = originalFullTest ? (await import("../freshness-k1-original-full-input-overlays.mjs")).originalFullTestInputOverlayPackage(runtimeRoot).descriptor : null;
    const anchor = { connectedDay, originalStartupTest, originalStartupFault, originalFullTest,
      ...(originalFullRenewalTest ? { originalFullRenewalTest: true } : {}), ...(originalFullSigningTest ? { originalFullSigningTest: true } : {}), ...(originalFullRegistrationTest?{originalFullRegistrationTest:true}:{}), runOverlay, basisManifestFile: options.basisManifestFile, basisTupleFile: options.basisTupleFile, type: "current884-fixed-anchor-fixture", operationalAuthorization: false, authorizedStarts: 0, counted: false,
      applicationCommit: tuple.application.commit, stageDirectory: stage.directory, runtimeRoot, runtimeRootHash: c.productionRuntimeRootHash,
      stateRoot: f.stateRoot, fixtureAt: c.data.descriptor.fixtureAt, ledgerPath: c.data.descriptor.ledgerPath,
      manifestFile, manifestDigest: pilot.manifestDigest, sourceGroupsHash: sha256Canonical(pilot.sourceGroups),
      descriptorFile, configFile, watcherEnvironment, trustDirectory: f.trust.provisioned.directoryPath,
      scopedOwner, selectionHash: stage.selectionHash, boundedPlistSha256: hash(fs.readFileSync(path.join(stage.directory, "bounded-disabled.plist"))), transportIdentityDirectory: path.dirname(f.transport.context.signingCredential.signingKeyPath), registrationPageTable, registrationMetadata, pageTable, pageLog: path.join(renewal, "requests.jsonl"),
      proofPath: path.join(renewal, "accounting-proof.json"), maximumStarts: 4, artifacts, nativeTestVerifier,
      nativeAssembly: { type: "current884-original-native-assembly-test", supervisor: "TEST-native-supervisor-" + path.basename(root),
        operationalAuthorization: false, counted: false } };
    anchor.nullSinkIdentity = authenticateCurrent884AnchorNullSink();
    anchor.boundaryProfileSha256 = hash(Buffer.from(current884AnchorSandboxProfile({ ...c, anchor }, "anchor-driver")));
    const contextBody = { ...prepared.context, anchor }; delete contextBody.contextDigest;
    prepared.context = { ...contextBody, contextDigest: sha256Canonical(contextBody) };
    try { scanGeneratedContent("runtime-context.json", JSON.stringify(prepared.context)); }
    catch {
      // The context contains paths and hashes, never credential bytes. Report no matched text.
      const diagnosticFile = path.join(root, "scan-context-diagnostic.json");
      fs.writeFileSync(diagnosticFile, JSON.stringify(prepared.context), { flag: "wx", mode: 0o600 });
      let status = 0, bytes;
      try { bytes = execFileSync("trestle", ["scan", diagnosticFile, "--skip-vcs-ignored=false",
        "--auto-excludes=false", "--output-format=json"], { stdio: ["ignore", "pipe", "pipe"] }); }
      catch (error) { status = error.status ?? -1; bytes = error.stdout; }
      finally { fs.rmSync(diagnosticFile); }
      let report;
      try { report = JSON.parse(bytes?.toString("utf8") || "{}"); } catch { report = {}; }
      const shape = value => {
        if (typeof value === "number" || typeof value === "boolean" || value === null) return value;
        if (Array.isArray(value)) return value.map(shape);
        if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, shape(item)]));
        return typeof value;
      };
      const reportText = JSON.stringify(report);
      const contextText = JSON.stringify(prepared.context);
      const assignmentName = column => {
        const prefix = contextText.slice(Math.max(0, column - 1000), column - 1);
        const key = /("(?:[^"\\\\]|\\\\.)*")\\s*$/.exec(prefix.slice(0, prefix.lastIndexOf(":")));
        if (!key) return "UNAVAILABLE";
        const name = JSON.parse(key[1]);
        return name.startsWith(root + path.sep) ? path.relative(root, name) : name;
      };
      const safe = { status, summary: report.summary,
        locations: (report.findings || report.diagnostics || []).map(item => ({
          code: item.code, ruleId: item.ruleId, shape: shape(item), assignmentName: assignmentName(item.startColumn),
        })),
        matchedArtifactPaths: prepared.context.anchor.artifacts
          .filter(item => reportText.includes(item.sha256)).map(item => path.relative(root, item.file)),
      };
      fail("ANCHOR_CONTEXT_SCAN_REFUSED:" + JSON.stringify(safe));
    }
    fs.writeFileSync(prepared.contextPath, JSON.stringify(prepared.context, null, 2) + "\n");
    verifyCurrent884AnchorArtifacts(prepared.context);
    const { launchCurrent884Registration } = await import("./current884-runtime-context.mjs");
    const canary = root + "-forbidden.txt"; fs.writeFileSync(canary, "TEST_BOUNDARY_CANARY", { flag: "wx", mode: 0o600 });
    let registration;
    try { registration = launchCurrent884Registration(prepared); } finally { fs.rmSync(canary); }
    const registrationDiagnostics = registration.stdout.split("\n")
      .filter(row => row.startsWith("CURRENT884_REGISTRATION_CONTRACT_DIAGNOSTIC ")).join("\n");
    if (registration.status !== 0) fail("REGISTRATION_PREREQUISITE_REFUSED:" + registrationDiagnostics + "\n" + registration.stderr);
    const { prepareScopedPilotStateRoot } = await import("../freshness-pilot-state-root.mjs");
    const preparation = await prepareScopedPilotStateRoot({ stateRoot: f.stateRoot, runtimeRoot, ledger: f.ledger, invoke,
      governance: await native("lib/governed-release.mjs"), recordControl: await native("lib/record-control.mjs"),
      boundedCampaign: await native("lib/bounded-campaign.mjs"), pilotCohort: await native("lib/pilot-cohort-manifest.mjs"), boundedPilot: pilot,
      releaseBundle: governed.bundle, releaseBinding: governed.binding, recordReleaseDirectory: records,
      appSnapshotCommit: tuple.application.commit, fullCustody: path.join(root, "unused-full-custody"), sources: f.ledger.db.prepare("SELECT registry_json FROM sources WHERE active=1 ORDER BY source_id").all().map(row => JSON.parse(row.registry_json)),
      now: new Date(), maxBundleAgeSeconds: 600, maxRecordReleaseAgeSeconds: 600 });

    f.ledger.close();
    const fixtureResult = { prepared, registrationBase, functionPreparation: preparation.steps,
      registrationReceipt: registration.stdout.trim(), registrationDomain: "PRODUCTION_NATIVE_INGRESS_WITH_TEST_TRUST_OFFLINE_PAGES",
      cleanupGeneratedSources: profile ? cleanupGenerated : null };
    retainedGenerated = Boolean(profile);
    return fixtureResult;
  } finally { if (!retainedGenerated) cleanupGenerated(); }
}

/** The source-pinned production native package root closes every executable byte; context hashes alone confer no trust. */
export async function reconstructCurrent884AnchorNative(context) {
  const expectedRoot = "d8bde86b9f27dbfdbb15ebb1f057852f9225aeaf5be8ed1257bfad11fb30cf13";
  const trustedVerifier = fs.readFileSync(path.join(context.candidateRoot, "lib/runtime-package-integrity.mjs"));
  if (hash(trustedVerifier) !== "7332985025c7a528a2c1aa70cdc4927f10a7eabab61560818039c04f4e9e97bd") fail("NATIVE_VERIFIER_SOURCE_REFUSED");
  const verifier = await import("data:text/javascript;base64," + trustedVerifier.toString("base64"));
  const nativeRoot = context.anchor.nativeTestVerifier.root;
  if (!nativeRoot.startsWith(context.root + path.sep) || fs.realpathSync(nativeRoot) !== nativeRoot
    || verifier.verifyRuntimePackageIntegrity({ root: nativeRoot }).rootHash !== expectedRoot
    || verifier.verifyRuntimePackageIntegrity({ root: path.join(context.anchor.stageDirectory, "native-verifier") }).rootHash !== expectedRoot) fail("NATIVE_COMPLETE_RECONSTRUCTION_REFUSED");
  const files = [];
  const walk = (directory, relative) => {
    for (const item of fs.readdirSync(directory, { withFileTypes: true })) {
      const name = relative ? relative + "/" + item.name : item.name, target = path.join(directory, item.name);
      if (item.isSymbolicLink()) fail("NATIVE_SYMLINK_REFUSED");
      if (item.isDirectory()) walk(target, name); else files.push({ path: name, sha256: hash(fs.readFileSync(target)) });
    }
  };
  walk(nativeRoot, "");
  if (sha256Canonical(files) !== context.anchor.nativeTestVerifier.closureSha256
    || sha256Canonical(files) !== sha256Canonical(context.anchor.nativeTestVerifier.files)) fail("NATIVE_COMPLETE_RECONSTRUCTION_REFUSED");
  return { productionNativeRootHash: expectedRoot, closureSha256: sha256Canonical(files),
    domain: "PRODUCTION_NATIVE_INGRESS_WITH_TEST_TRUST_OFFLINE_PAGES" };
}

const runtimeContexts = new WeakMap();
async function prepareScopedRuntimeOwner(root, pilot) {
  const owner = { profile: "OPAQUE_POSTSTAGE_SCOPED_RUNTIME_ONLY", admissionKeys: {}, executionKeyId: "test-scoped-runtime",
    executionPublicKey: null, owner: "scoped-test-owner", ownerEpoch: 1,
    cohort: pilot.selectedRecords.map(row => row.recordId).sort(),
    offlineTransport: { bodies: Object.fromEntries(pilot.sourceGroups.map(group => {
      const row = retained.find(item => item[0] === group.recordIds[0]);
      if (!row) fail("SCOPED_RETAINED_COHORT_REQUIRED");
      return [group.sourceUrl, page(row[3], row[4]).toString("utf8")];
    })), log: path.join(root, "scoped-dispatches.jsonl") } };
  for (const [name, keyId] of [["admission", "catalog-p256-2026-07-30"], ["execution", owner.executionKeyId]]) {
    const pair = await crypto.webcrypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
    const publicKey = Buffer.from(await crypto.webcrypto.subtle.exportKey("spki", pair.publicKey)).toString("base64url");
    const keyBytes = Buffer.from(await crypto.webcrypto.subtle.exportKey("pkcs8", pair.privateKey));
    fs.writeFileSync(path.join(root, "scoped-" + name + "-test-key.der"), keyBytes, { flag: "wx", mode: 0o400 });
    if (name === "admission") owner.admissionKeys[keyId] = publicKey; else owner.executionPublicKey = publicKey;
  }
  return owner;
}
/** Only the authenticated fixed child reconstructs a native binding; caller paths are never used. */
export async function authenticateCurrent884ScopedRuntime(root) {
  const c = globalThis[Symbol.for("CatalystCash.current884.runtimeTest")];
  if (!c || (c.role !== "scoped-driver" && !(c.role === "native-driver" && c.anchor?.k2ObservedFullRegistration === true
      && c.anchor.k2TestScenario === "SCOPED_REPORT"))
    || c.root !== root || c.anchor?.scopedOwner?.profile !== "OPAQUE_POSTSTAGE_SCOPED_RUNTIME_ONLY"
    || c.anchor.stageDirectory !== path.join(root, "anchor-stage")) fail("SCOPED_FIXED_NATIVE_CHILD_REQUIRED");
  if (c.role === "native-driver") {
    const { readPilotK2ScopedTestHandoff } = await import("../freshness-pilot-day-state.mjs");
    readPilotK2ScopedTestHandoff(c);
  }
  verifyCurrent884AnchorArtifacts(c);
  await reconstructCurrent884AnchorNative(c);
  const { descriptor } = verifyCurrent884AnchorArtifacts(c);
  const native = name => import(pathToFileURL(path.join(c.anchor.nativeTestVerifier.root, name)).href);
  const tooling = await native("lib/authenticated-role-tooling.mjs");
  const receipt = tooling.loadExternalTrustProvisionReceipt(c.anchor.trustDirectory);
  const metadata = JSON.parse(protectedFile(root, c.anchor.registrationMetadata));
  if (receipt.provisioningReceiptCanonicalHash !== metadata.trust.provisioned.provisioningReceiptCanonicalHash)
    fail("SCOPED_ORIGINAL_PROVISION_REQUIRED");
  const binding = { stateRoot: c.anchor.stateRoot, releaseBundle: descriptor.governedRelease.bundle,
    releaseBinding: descriptor.governedRelease.binding, watcherEnvironment: current884AnchorWatcherEnvironment(c) };
  runtimeContexts.set(c, binding);
  return structuredClone(binding);
}

/** Pure original issuance composition under the fixed child's already authenticated DATA overlay. */
export async function produceCurrent884ScopedRuntimePair() {
  const c = globalThis[Symbol.for("CatalystCash.current884.runtimeTest")];
  let phase = "AUTHENTICATE_NATIVE_BINDING";
  try {
  const binding = await authenticateCurrent884ScopedRuntime(c?.root);
  const a = c.anchor, root = c.root, owner = structuredClone(a.scopedOwner), now = new Date();
  const { verifyCurrent884TestLedgerContinuity,verifyCurrent884OriginalFullScopedRuntimeContinuity,readCurrent884OriginalFullScopedBoundary } = await import("./current884-test-ledger-continuity.mjs");
  const originalJoin=a.originalFullRegistrationTest===true;
  const continuity=originalJoin?verifyCurrent884OriginalFullScopedRuntimeContinuity(c):verifyCurrent884TestLedgerContinuity({root,fixtureAt:c.data.descriptor.fixtureAt});
  const fullBoundary=originalJoin?readCurrent884OriginalFullScopedBoundary(c):null;
  const second = c.retainedPhase === "SECOND";
  const baselineStarts=originalJoin?fullBoundary.fullClosingStarts:890,anchorStarts=originalJoin?fullBoundary.fullClosingStarts-fullBoundary.openingStarts:4;
  const active = second ? continuity.retainedDateStarts : { ...continuity.phaseStarts, groupStarts: continuity.groupStarts };
  if(continuity.starts!==baselineStarts||active?.scoped!==0||continuity.phaseStarts.registration!==2
    ||active.anchor!==anchorStarts||active.groupStarts.some(value=>value!==0))fail("SCOPED_GENUINE_FULL_PREFIX_REQUIRED");
  const remainingStarts=1250-baselineStarts-103;
  const prefix = fs.readFileSync(a.ledgerPath), manifest = JSON.parse(protectedFile(root, a.manifestFile));
  const { bootstrapScopedQualification } = await import("./scoped-qualification-bootstrap.mjs");
  const pins = { implementationRoot: ROOT, applicationRoot: c.applicationRoot, candidateRoot: c.candidateRoot,
    runtimeRootHash: c.productionRuntimeRootHash, manifestDigest: a.manifestDigest, manifestFile: a.manifestFile,
    exactTuple: c.tuple, current341Test: { root, at: c.data.descriptor.fixtureAt,
      basisManifestFile: a.basisManifestFile, basisTupleFile: a.basisTupleFile,
      ...(c.data.descriptor.retainedK2Calendar ? { retainedK2Calendar: c.data.descriptor.retainedK2Calendar } : {}) }, scopedTestOwner: owner };
  phase = "REBUILD_PRESTAGE_BOOTSTRAP";
  const qualification = await bootstrapScopedQualification(pins);
  const { selector } = await (await import("./scoped-qualification-bootstrap.mjs")).verifiedScopedQualification(qualification);
  const stage = await selector.verifyExecutableSelection(a.stageDirectory);
  if (stage.selectionHash !== a.selectionHash) fail("SCOPED_STAGE_CHANGED");
  const c339 = c.role === "native-driver";
  for (const directory of c339 ? ["protected-selector", "maintenance"] : ["protected-selector", "maintenance", "scoped-admission-state"]) {
    const directoryPath = path.join(root, directory);
    if (second) {
      const stat = fs.lstatSync(directoryPath);
      if (!stat.isDirectory() || fs.realpathSync(directoryPath) !== directoryPath
        || stat.uid !== process.getuid() || (stat.mode & 0o777) !== 0o700) fail("SCOPED_RETAINED_OWNER_REQUIRED");
    } else fs.mkdirSync(directoryPath, { mode: 0o700 });
  }
  const initializeOwner = async () => {
    phase = "INITIALIZE_ORIGINAL_OWNER";
    const { initializeCalendar } = await import("../freshness-calendar-owner.mjs");
    const { initializeScopedOccurrenceState } = await import("../freshness-scoped-occurrence.mjs");
    initializeCalendar(path.join(root, "maintenance"), { owner: owner.owner, now: now.toISOString() });
    initializeScopedOccurrenceState(path.join(root, "maintenance"), { owner: owner.owner, now: now.toISOString() });
    if (!fs.readFileSync(a.ledgerPath).equals(prefix)) fail("SCOPED_ISSUANCE_APPENDED_START");
  };
  if (c339) {
    phase = "VERIFY_PREBOUND_K2_TEST_PAIR";
    const inputRoot = c339RetainedPhaseRoot(c);
    const [admission, execution, policy] = [
      path.join(inputRoot, "scoped-admission.json"), c339ScopedExecutionPath(c), path.join(inputRoot, "scoped-policy.json"),
    ].map(file => JSON.parse(protectedFile(root, file)));
    const { authenticateScopedAuthorityPair } = await import("./scoped-authority-pair.mjs");
    await authenticateScopedAuthorityPair({ admission, execution, policy, ...owner, harnessRoot: root, now });
    if (!second) await initializeOwner();
    return { qualification, selector, owner, admission, execution, policy, now, prefix };
  }
  const native = name => import(pathToFileURL(path.join(a.runtimeRoot, name)).href);
  const tooling = await native("lib/authenticated-role-tooling.mjs");
  const trustPolicy = { trustStorePath: binding.watcherEnvironment.CATALOG_OFFICIAL_HOST_TRUST_STORE_PATH,
    expectedTrustStoreHash: binding.watcherEnvironment.CATALOG_OFFICIAL_HOST_TRUST_STORE_SHA256 };
  phase = "LOAD_ORIGINAL_ROLE_CONTEXTS";
  const contexts = Object.fromEntries(["reviewer", "judge"].map(role => [role, tooling.loadOfficialHostSigningContext({
    role, credentialPath: path.join(a.trustDirectory, "official-host-" + role + "-signing-credential.json"),
    trustPolicy, stateRoot: a.stateRoot })]));
  const transportCredential = JSON.parse(protectedFile(root, binding.watcherEnvironment.CATALOG_WATCHER_TRANSPORT_SIGNING_KEY_PATH));
  const roles = { appSignerKeyId: "catalog-p256-2026-07-30", reviewerPrincipalId: contexts.reviewer.trustedKey.principalId,
    judgePrincipalId: contexts.judge.trustedKey.principalId, revocationAuthorityId: "test-revocation-authority",
    watcherPrincipalId: transportCredential.principalId };
  const releaseBindingHash = hash(protectedFile(root, binding.releaseBinding)), capacity = c.data.descriptor.testCapacity;
  const allocation = { schemaVersion: 3, type: "a6-pilot-start-allocation", allocationId: "test-scoped-runtime-allocation",
    appSnapshotCommit: c.tuple.application.commit, manifestDigest: a.manifestDigest, runtimeRootHash: c.productionRuntimeRootHash,
    selectionHash: stage.selectionHash, sourceGroupsHash: sha256Canonical(manifest.sourceGroups), releaseBindingHash,
    ledgerPath: a.ledgerPath, ledgerPrefixSha256: hash(prefix), ledgerPrefixRecords: baselineStarts, ledgerPrefixStarts: baselineStarts,
    globalConsumedStarts: baselineStarts, pilotConsumedStarts: 0, groupConsumedStarts: [0, 0], futurePilotStarts: 4, futureGroupStarts: [2, 2],
    choiceARemainingStarts: remainingStarts, reserveStarts: 31, globalCeiling: 1250, capacity };
  const policy = { schemaVersion: 2, type: "a6-bounded-pilot-issuance-policy", scope: manifest.preparationQualification.pilotScope,
    appSnapshotCommit: c.tuple.application.commit, manifestDigest: a.manifestDigest, runtimeRootHash: c.productionRuntimeRootHash,
    selectionHash: stage.selectionHash, sourceGroupsHash: allocation.sourceGroupsHash, releaseBindingHash,
    releaseBindingReceiptCanonicalHash: sha256Canonical(JSON.parse(protectedFile(root, binding.releaseBinding))),
    watcherTrustHash: binding.watcherEnvironment.CATALOG_WATCHER_TRANSPORT_TRUST_STORE_SHA256, watcherPrincipalId: roles.watcherPrincipalId,
    ledgerPath: a.ledgerPath, stateRoot: path.join(root, "scoped-admission-state"), releaseBundle: binding.releaseBundle,
    releaseBinding: binding.releaseBinding, roles, watcherEnvironment: binding.watcherEnvironment, allocation,
    roleKeys: Object.fromEntries(Object.entries(contexts).map(([role, ctx]) => [role, {
      credentialId: ctx.trustedKey.credentialId, principalId: ctx.trustedKey.principalId,
      publicKeySpkiBase64: ctx.trustedKey.publicKey.export({ format: "der", type: "spki" }).toString("base64"),
      trustStoreSha256: ctx.trustStore.canonicalHash, validFrom: new Date(ctx.trustedKey.validFromMs).toISOString(),
      validUntil: new Date(ctx.trustedKey.validUntilMs).toISOString() }])),
    standingPolicy: { pending: true },
    budget: { baselineStarts, choiceARemainingStarts: remainingStarts, globalCeiling: 1250, pilotMaxStarts: 4, sourceGroupMaxStarts: 2, reserveStarts: 31 },
    validity: { authorityMaxSeconds: 3600, clockSkewSeconds: 300, judgeMaxSeconds: 1800, reviewerMaxSeconds: 3600 } };
  const { signTestStandingPolicy } = await import("./a6-standing-test-signer.mjs");
  policy.standingPolicy = await signTestStandingPolicy(policy, { now, owner: owner.owner, windowStart: capacity.effectiveFrom,
    windowEnd: capacity.expiresAt, maxRenewals: 1 });
  const { buildA6AuthorityCore, createA6RolePacket, assembleA6AuthorityRequest } = await import("../a6-authority-issuance.mjs");
  phase = "BUILD_ORIGINAL_AUTHORITY_CORE";
  const core = buildA6AuthorityCore(policy, { now });
  phase = "ORIGINAL_REVIEWER";
  const reviewerPacket = await createA6RolePacket({ policy, authorityCore: core, role: "reviewer", context: contexts.reviewer, now });
  phase = "ORIGINAL_JUDGE";
  const judgePacket = await createA6RolePacket({ policy, authorityCore: core, role: "judge", context: contexts.judge, reviewerPacket, now });
  phase = "ORIGINAL_ASSEMBLY";
  const request = await assembleA6AuthorityRequest({ policy, authorityCore: core, reviewerPacket, judgePacket, now });
  const { signCatalogEnvelope } = await import("../../shared/catalogEnvelopeSignature.js");
  const sign = async (name, keyId, publicPin, value) => {
    const secret = protectedFile(root, path.join(root, "scoped-" + name + "-test-key.der"));
    const privateKey = crypto.createPrivateKey({ key: secret, format: "der", type: "pkcs8" });
    if (crypto.createPublicKey(privateKey).export({ format: "der", type: "spki" }).toString("base64url") !== publicPin)
      fail("SCOPED_PREBOUND_SIGNER_REQUIRED");
    return signCatalogEnvelope(value, { keyId, privateKeyPkcs8: secret.toString("base64url") });
  };
  phase = "SIGN_INDEPENDENT_TEST_PAIR";
  const admission = await sign("admission", roles.appSignerKeyId, owner.admissionKeys[roles.appSignerKeyId], request);
  const execution = await sign("execution", owner.executionKeyId, owner.executionPublicKey, { ...request,
    mode: "OFFLINE_QUALIFICATION", stateRoot: a.stateRoot, roles: { ...roles, appSignerKeyId: owner.executionKeyId },
    offlineTransport: owner.offlineTransport, qualificationPublicKey: owner.executionPublicKey });
  for (const [name, value] of [["admission", admission], ["execution", execution], ["policy", policy]])
    fs.writeFileSync(path.join(root, "scoped-" + name + ".json"), JSON.stringify(value), { flag: "wx", mode: 0o600 });
  phase = "INITIALIZE_ORIGINAL_FLOORS";
  const { initializeA6AuthorityRevocationFloor } = await import("../a6-authority-revocation-floor.mjs");
  for (const authority of [admission, execution])
    await initializeA6AuthorityRevocationFloor({ root: path.join(authority.stateRoot, "a6-authority-revocations"), authority });
  await initializeOwner();
  return { qualification, selector, owner, admission, execution, policy, now, prefix };
  } catch (error) {
    if (error instanceof Error) error.scopedIssuancePhase = phase;
    throw error;
  }
}
