// Disposable schema15 authority for the mounted native TEST. No live credential or authority.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { spawn, spawnSync } from "node:child_process";
import { disposableAnchorAssemblyInputs, disposableRecordJudgeSigner } from "./disposable-native-rewards.mjs";
import { assemblePilotAnchorFromPublishedAttempt } from "../freshness-pilot-anchor-build.mjs";
import { inspectC265FinitePilotAccounting } from "../acquisition-prospective-integration.mjs";
import { assertFiniteJournalContinuation } from "../freshness-pilot-protected-context.mjs";
import { assertK1OriginalFiniteStart } from "../freshness-k1-full-starts.mjs";
import { inspectOriginalScopedHttpsInputTrace } from "../freshness-k1-original-full-input-contract.mjs";
import { createLocalRoleAuthority } from "./scoped-role-authority.mjs";
import { signTestStandingPolicy } from "./a6-standing-test-signer.mjs";
import { initializeA6AuthorityRevocationFloor } from "../a6-authority-revocation-floor.mjs";
import { signCatalogEnvelope } from "../../shared/catalogEnvelopeSignature.js";
import { A6_C265_FINITE_CAPACITY as capacity, A6_C265_FINITE_SOURCE as source } from "../../shared/a6FreshnessCapacity.js";

const hash = bytes => crypto.createHash("sha256").update(bytes).digest("hex");

export async function prepareFiniteScopedFixture({ root, native, packaged, pilot, records, baseline, ledgerPath, release }) {
  assert.ok(root.split(path.sep).some(name => name.startsWith("bounded-offline-")));
  assert.equal(hash(baseline), source.ledgerSha256);
  const control = await import(pathToFileURL(path.join(packaged.runtimeRoot, "lib/control-plane.mjs")).href);
  const key = crypto.generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const releaseBindingHash = hash(fs.readFileSync(release.binding));
  const binding = {
    manifestDigest: pilot.manifestDigest,
    appSnapshotCommit: pilot.applicationSnapshotCommit,
    runtimeRootHash: packaged.runtimeRootHash,
    selectionHash: "e".repeat(64),
    sourceGroupsHash: control.hashJson(pilot.sourceGroups),
    releaseBindingHash,
    policyHash: "f".repeat(64),
    releaseBundle: release.bundle,
    releaseBinding: release.binding,
    validFrom: new Date(Date.now() - 5000).toISOString(),
    validUntil: new Date(Date.now() + 600000).toISOString(),
    scope: capacity.scope,
    lifecycleId: "a6-" + releaseBindingHash,
    authorityEpoch: 1,
    authorityId: "a6-" + releaseBindingHash + "-e1",
  };
  const roles = await createLocalRoleAuthority(packaged.runtimeRoot, root, binding, { hostTrust: native.trust });
  const environment = {
    CATALOG_OFFICIAL_HOST_TRUST_STORE_PATH: roles.trustStorePath,
    CATALOG_OFFICIAL_HOST_TRUST_STORE_SHA256: roles.trustStoreCanonicalHash,
    CATALOG_WATCHER_TRANSPORT_SIGNING_KEY_PATH: native.transport.context.signingCredential.signingKeyPath,
    CATALOG_WATCHER_TRANSPORT_TRUST_STORE_PATH: native.transport.context.trustStore.trustStorePath,
    CATALOG_WATCHER_TRANSPORT_TRUST_STORE_SHA256: native.transport.context.trustStore.canonicalHash,
  };
  const allocation = {
    schemaVersion: 6,
    type: "a6-pilot-start-allocation",
    allocationId: "TEST-C287-FINITE",
    ...Object.fromEntries(["manifestDigest", "appSnapshotCommit", "runtimeRootHash", "selectionHash", "sourceGroupsHash",
      "releaseBindingHash"].map(name => [name, binding[name]])),
    ledgerPath: capacity.ledgerPath,
    ledgerPrefixSha256: source.ledgerSha256,
    ledgerPrefixRecords: 1367,
    ledgerPrefixStarts: 1367,
    globalConsumedStarts: 1367,
    pilotConsumedStarts: 0,
    groupConsumedStarts: [0, 0],
    futurePilotStarts: 20,
    futureGroupStarts: [10, 10],
    choiceARemainingStarts: 44,
    reserveStarts: 31,
    globalCeiling: 1514,
    capacity,
    acquisitionWindow: records[11],
  };
  const unsigned = {
    schemaVersion: 3,
    type: "governed-bounded-pilot-authorization",
    mode: "OFFLINE_QUALIFICATION",
    ...binding,
    supersedes: null,
    closedAggregates: true,
    revoked: false,
    selectionAllowed: true,
    ledgerPath,
    stateRoot: native.stateRoot,
    allocation,
    watcherTrustHash: native.transport.context.trustStore.canonicalHash,
    watcherPrincipalId: native.transport.context.signingCredential.principalId,
    watcherEnvironment: environment,
    qualificationPublicKey: key.publicKey.export({ type: "spki", format: "der" }).toString("base64url"),
    roles: {
      ...roles.roles,
      watcherPrincipalId: native.transport.context.signingCredential.principalId,
      revocationAuthorityId: "test-revocation-authority",
      appSignerKeyId: "test-C287-signer",
    },
    roleAuthorizations: roles.roleAuthorizations,
    revocationAuthorization: roles.revocationAuthorization,
    offlineTransport: {},
  };
  unsigned.standingPolicy = await signTestStandingPolicy(unsigned, {
    now: new Date(),
    owner: "test-C287-owner",
    windowStart: binding.validFrom,
    windowEnd: binding.validUntil,
  });
  const authority = await signCatalogEnvelope(unsigned, {
    keyId: "test-C287-signer",
    privateKeyPkcs8: key.privateKey.export({ type: "pkcs8", format: "der" }).toString("base64url"),
  });
  const authorityFile = path.join(root, "authority.json");
  const authorityBytes = Buffer.from(JSON.stringify(authority) + "\n");
  fs.writeFileSync(authorityFile, authorityBytes, { mode: 0o600, flag: "wx" });
  await initializeA6AuthorityRevocationFloor({ root: path.join(native.stateRoot, "a6-authority-revocations"), authority });
  const occurrence = {
    occurrence: "daily:" + new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date()),
    claimToken: "test-C287-claim",
    owner: "test-C287-owner",
    ownerEpoch: 1,
    authorityHash: hash(Buffer.from(JSON.stringify(authority))),
    authorityEpoch: 1,
    cohortHash: hash(Buffer.from(JSON.stringify(pilot.selectedRecords.map(row => row.recordId).sort()))),
    selectionHash: authority.selectionHash,
  };
  const contextRoot = fs.mkdtempSync(path.join(native.stateRoot, ".scoped-context-"));
  fs.chmodSync(contextRoot, 0o700);
  const contextFile = path.join(contextRoot, "context.json");
  fs.writeFileSync(contextFile, JSON.stringify(occurrence), { mode: 0o600, flag: "wx" });
  return {
    authorityFile,
    authority,
    scoped: { authorityFile, pilot, releaseBindingHash, sources: native.sources, scopedContext: occurrence, nativeCampaign: true },
    occurrence,
    contextFile,
    environment: { ...environment, CATALOG_BOUNDED_PILOT_AUTHORIZATION_PATH: authorityFile,
      CATALOG_SCOPED_OCCURRENCE_CONTEXT_PATH: contextFile },
  };
}

function journalSnapshot(file) {
  const stat = fs.lstatSync(file, { bigint: true }), bytes = fs.readFileSync(file);
  return { path: file, bytes, sha256: hash(bytes),
    identity: ["dev", "ino", "size", "mtimeNs", "ctimeNs", "mode", "uid", "nlink"].map(key => String(stat[key])).join("|") };
}

export async function completeFiniteNativeScoped(input) {
  const { root, native, packaged, pilot, pilotFile, records, ledgerPath, journal, release, snapshot,
    registrationAuthority, fullFrame, observedPages } = input;
  // Use the existing native anchor assembler and disposable judge, retaining the completed FULL state.
  native.ledger = new native.control.CatalogLedger(path.join(native.stateRoot, "catalog-control.sqlite"), {
    officialHostTrustPolicy: native.trust.trustPolicy,
    ...native.transport.ledgerOptions,
    watcherTransportRuntimePackageRootHash: packaged.runtimeRootHash,
  });
  try {
    const generatedAt = new Date().toISOString();
    const selectedReceiptHashes = fullFrame.trace.filter(row => row.method === "recordObservation")
      .flatMap(row => row.arguments[1].evidence.documents.map(document => document.receiptCanonicalHash));
    const inputs = await disposableAnchorAssemblyInputs(native, { now: generatedAt, published: {
      attempt: fullFrame.attempt, authority: registrationAuthority, selectedReceiptHashes,
    } });
    const anchor = await assemblePilotAnchorFromPublishedAttempt({
      ...inputs, appSnapshotCommit: snapshot,
      signRecordJudge: await disposableRecordJudgeSigner(native, { attemptId: fullFrame.attempt.attemptId }),
    });
    const env = {
      ...process.env, HOME: root, WATCHER_STATE_DIR: native.stateRoot,
      CATALOG_OFFICIAL_HOST_TRUST_STORE_PATH: native.trust.trustPolicy.trustStorePath,
      CATALOG_OFFICIAL_HOST_TRUST_STORE_SHA256: native.trust.trustPolicy.expectedTrustStoreHash,
      CATALOG_WATCHER_TRANSPORT_TRUST_STORE_PATH: native.transport.context.trustStore.trustStorePath,
      CATALOG_WATCHER_TRANSPORT_TRUST_STORE_SHA256: native.transport.context.trustStore.canonicalHash,
      CATALOG_WATCHER_TRANSPORT_SIGNING_KEY_PATH: native.transport.context.signingCredential.signingKeyPath,
    };
    const registration = spawnSync(process.execPath, [
      path.join(packaged.runtimeRoot, "tools/sync-record-release.mjs"), "--release", anchor.directory,
      "--expected-app-commit", snapshot, "--max-age-seconds", "600",
    ], { cwd: packaged.runtimeRoot, env, encoding: "utf8", timeout: 30000 });
    fs.writeFileSync(path.join(root, "C287-anchor-intake.log"), registration.stdout + registration.stderr, { mode: 0o600 });
    assert.equal(registration.status, 0, registration.stderr);
  } finally { native.ledger.close(); }
  const fixture = await prepareFiniteScopedFixture(input);
  const openingBytes = fs.readFileSync(ledgerPath), beforeJournal = journalSnapshot(journal);
  const descriptor = path.join(root, "C287-scoped-descriptor.json");
  const networkLog = path.join(root, "C287-scoped-network.jsonl");
  fs.writeFileSync(descriptor, JSON.stringify({
    root, records, packaged, ledgerPath, networkLog, pages: observedPages, scoped: fixture.scoped,
    substitutionsFile: path.join(root, "C287-scoped-TEST-substitutions"),
  }), { mode: 0o600, flag: "wx" });
  const request = {
    schemaVersion: 1, domain: "ORIGINAL_SCOPED_PRODUCTION_OBSERVATION_V1",
    runtimeRoot: packaged.runtimeRoot, runtimeRootHash: packaged.runtimeRootHash,
    stateRoot: native.stateRoot, ledgerPath,
    sourceIds: native.sources.map(row => row.sourceId).sort(),
    sourceUrls: native.sources.map(row => ({ sourceId: row.sourceId, url: row.urls[0].url })),
    nonce: crypto.randomBytes(32).toString("hex"), openingStarts: 1369,
    observationProtocolHash: packaged.observationProtocolHash,
    scopedOccurrence: fixture.occurrence, canonicalClaimSha256: hash(Buffer.from("C287 TEST claim placeholder")),
  };
  const preload = new URL("./c285-finite-full-preload.mjs", import.meta.url);
  const consumer = new URL("../freshness-scoped-accounting-preload.mjs", import.meta.url);
  const args = ["--import", preload.pathname, path.join(packaged.runtimeRoot, "tools/run-bounded-pilot.mjs"),
    "--pilot-manifest", pilotFile, "--pilot-manifest-digest", pilot.manifestDigest,
    "--release-bundle", release.bundle, "--release-binding", release.binding,
    "--expected-app-commit", snapshot, "--max-bundle-age-seconds", "600"];
  const env = {
    ...process.env, ...fixture.environment, HOME: root, WATCHER_STATE_DIR: native.stateRoot,
    CC_ACQUISITION_LEDGER: ledgerPath, CC_K1_ORIGINAL_SCOPED_PRODUCTION: JSON.stringify(request),
    CATALYST_K1_SCOPED_ACCOUNTING_PRELOAD: consumer.pathname, C285_FINITE_FULL_DESCRIPTOR: descriptor,
  };
  delete env.NODE_TEST_CONTEXT; delete env.NODE_OPTIONS;
  const child = spawn(process.execPath, args, { cwd: packaged.runtimeRoot, env, stdio: ["ignore", "pipe", "pipe", "ipc"] });
  const output = fs.createWriteStream(path.join(root, "C287-scoped-native-child.log"), { flags: "wx", mode: 0o600 });
  child.stdout.pipe(output, { end: false }); child.stderr.pipe(output, { end: false });
  let nativePid = null, pause = null, terminal = null, protocolError = null, acks = 0;
  let chain = Promise.resolve();
  const timer = setTimeout(() => { protocolError ??= new Error("C287 SCOPED timeout"); child.kill("SIGTERM"); }, 60000);
  child.on("message", (frame, handle) => {
    chain = chain.then(async () => {
      assert.equal(handle, undefined); assert.equal(frame.nonce, request.nonce);
      assert.equal(frame.atRestRuntimeRootHash, packaged.runtimeRootHash);
      assert.equal(frame.observationProtocolHash, packaged.observationProtocolHash);
      if (frame.type === "K1_ORIGINAL_SCOPED_NATIVE_CHILD_PRODUCTION") {
        assert.equal(nativePid, null); assert.equal(frame.pid, child.pid); assert.equal(frame.ppid, process.pid);
        nativePid = frame.childPid; return;
      }
      assert.equal(frame.pid, nativePid); assert.equal(frame.ppid, child.pid);
      if (frame.type === "K1_ORIGINAL_SCOPED_RETENTION_PAUSE_PRODUCTION") {
        assert.equal(pause, null); pause = frame;
        const suffix = fs.readFileSync(ledgerPath).subarray(openingBytes.length).toString("utf8").trimEnd().split("\n").map(JSON.parse);
        assert.equal(suffix.length, 2);
        const window = records.slice(11).find(row => row.windowId === suffix[0].acquisition.windowId);
        const recordedWindow = { status: "RECORDED_WINDOW_BOUND_METADATA", window,
          recordSha256: suffix[0].acquisition.recordSha256 };
        for (const row of suffix) assertK1OriginalFiniteStart(row, {
          recordedWindow, phase: "scoped", initialUrl: row.acquisition.initialUrl,
        });
        const documents = frame.trace.filter(row => row.method === "recordObservation").map(row => ({
          sourceId: row.arguments[1].sourceId,
          documents: row.arguments[1].evidence.documents.map(document => ({
            phase: document.phase, bodySha256: document.rawContentHash,
            byteLength: document.rawByteLength, receiptSha256: document.receiptCanonicalHash,
          })),
        }));
        assertFiniteJournalContinuation(beforeJournal, journalSnapshot(journal), {
          phase: "scoped", windowId: window.windowId, attemptId: frame.attemptId, pausedAt: frame.pausedAt,
          starts: suffix, sources: request.sourceUrls, nativeDocuments: documents,
        });
        inspectOriginalScopedHttpsInputTrace({ inputTrace: frame.inputTrace, trace: frame.trace,
          attemptId: frame.attemptId, stateRoot: native.stateRoot, prefix: frame.inputPrefix,
          terminal: false, starts: suffix, bindings: request.sourceUrls });
        assert.equal(fs.existsSync(ledgerPath + ".lock"), false);
        acks++;
        child.send({ schemaVersion: 1, type: "K1_ORIGINAL_SCOPED_RETENTION_OBSERVED_PRODUCTION",
          nonce: request.nonce, attemptId: frame.attemptId });
      } else {
        assert.equal(frame.type, "K1_ORIGINAL_SCOPED_OBSERVATION_PRODUCTION");
        assert.equal(terminal, null); terminal = frame;
      }
    }).catch(error => { protocolError ??= error; child.kill("SIGTERM"); });
  });
  const exit = await new Promise((resolve, reject) => {
    child.once("error", reject); child.once("close", (code, signal) => resolve({ code, signal }));
  });
  clearTimeout(timer); await chain; output.end();
  fs.writeFileSync(path.join(root, "C287-private-scoped-frames.json"),
    JSON.stringify({ pause, terminal, exit, error: protocolError?.stack ?? null }), { mode: 0o600, flag: "wx" });
  assert.equal(protocolError, null, protocolError?.stack);
  assert.equal(exit.code, 0); assert.equal(exit.signal, null);
  assert.ok(pause); assert.ok(terminal); assert.equal(acks, 1);
  assert.equal(terminal.diagnosticError, null); assert.equal(terminal.ledgerClosed, true);
  assert.equal(terminal.retentionAcknowledgments, 1);
  const accounting = inspectC265FinitePilotAccounting(records, fs.readFileSync(ledgerPath), journal);
  assert.equal(accounting.programmeStarts, 4); assert.equal(accounting.scopedStarts, 2);
  assert.equal(accounting.pending, false); assert.equal(accounting.unsettledClaims, 0);
  assert.equal(hash(fs.readFileSync(capacity.ledgerPath)), source.ledgerSha256);
  const result = { type: "C287_MOUNTED_FINITE_SCOPED_TEST", attemptId: terminal.attempt.attemptId,
    sourceResults: 2, totalCopiedSTARTs: 1371, scopedSTARTs: 2, acknowledgments: acks,
    nativeLineage: true, bodyJournalBeforeAck: true, actualSTARTs: 0, actualNetworkCalls: 0,
    canonicalDayOwnerQualified: false, counted: false };
  fs.writeFileSync(path.join(root, "C287-scoped-result.json"), JSON.stringify(result), { mode: 0o600, flag: "wx" });
  return result;
}
