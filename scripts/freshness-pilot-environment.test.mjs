// The pilot's production environment module, qualified where a disposable fixture can reach it.
//
// What is real here: the environment module itself; the runtime's own custody loader, fed a
// judge credential the runtime's own provisioning wrote (disposable TEST keys); the production
// assembler and the accepted runtime's reader, which must accept a release the production signer
// signed; the runtime's package verifier over a sealed runtime copy; the runtime's verified
// ledger opener. What cannot be reached here — a registered pilot plan needs the governed
// release registration only the exact lane prepares — is qualified end-to-end in
// `freshness-pilot-environment-entry.node-test.mjs`. Nothing here reaches a source, uses a
// production key, or touches the operational ledger.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  PILOT_ENVIRONMENT_FILE, bindAnchorRenewalEnvironment, bindDailyCycleEnvironment, lastJsonDocument,
  normalizePilotCaptureResult, productionCaptureAttempt, productionCaptureCommand, readPilotEnvironmentDescriptor, recordJudgeCustody,
  resolveRecordJudgeCredentialReference, verifiedHostEvidence,
} from "./freshness-pilot-environment.mjs";
import { loadVerifiedEnvironmentModule } from "./freshness-pilot-environment-loader.mjs";
import { ANCHOR_RENEWAL_CONFIG, readAnchorRenewalConfiguration } from "./freshness-pilot-anchor-renewal.mjs";
import { assemblePilotAnchorFromPublishedAttempt } from "./freshness-pilot-anchor-build.mjs";
import { buildCatalogRecordWatchPlan } from "./catalog-record-watch-plan.mjs";
import {
  createDisposableNativeRewards, disposableAnchorAssemblyInputs, prepareDisposableNativeRegistry, publishDisposableFullAttempt,
} from "./test-helpers/disposable-native-rewards.mjs";
import { provisionedHostTrust } from "./test-helpers/provisioned-host-trust.mjs";
import { A6_PILOT_SCOPES } from "../shared/a6PilotScopes.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SNAPSHOT = "e".repeat(39) + "5";
let tmp, f, authority, sealedRuntime, sealedRuntimeHash;

const writeProtected = (file, value) => {
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + "\n", { mode: 0o600 });
  fs.chmodSync(file, 0o600);
};
const seal = (target) => {
  const stat = fs.lstatSync(target);
  if (stat.isDirectory()) {
    for (const child of fs.readdirSync(target)) seal(path.join(target, child));
    fs.chmodSync(target, 0o500);
  } else fs.chmodSync(target, 0o400);
};
const unseal = (target) => {
  if (!fs.existsSync(target)) return;
  const stat = fs.lstatSync(target);
  fs.chmodSync(target, stat.isDirectory() ? 0o700 : 0o600);
  if (stat.isDirectory()) for (const child of fs.readdirSync(target)) unseal(path.join(target, child));
};

beforeAll(async () => {
  tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pilot-environment-")));
  const now = new Date().toISOString();
  // The limited pilot's own two records (an approved scope), served from two example hosts.
  const rotating = (await buildCatalogRecordWatchPlan({ generatedAt: now })).records
    .filter((record) => A6_PILOT_SCOPES.EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY.recordIds.includes(record.recordId));
  f = await createDisposableNativeRewards({ now, snapshot: SNAPSHOT, parent: tmp, hostTrustFactory: provisionedHostTrust,
    selected: rotating.map((record) => record.recordId),
    sourceOverrides: Object.fromEntries(rotating.map((record, index) =>
      [record.recordId, `https://rotating-${index}.example.test/categories`])) });
  authority = await prepareDisposableNativeRegistry(f, now);
  // A sealed copy of the runtime, as the staged selection holds it: the package verifier refuses
  // a runtime with any writable bit, which the fixture's own working copy has.
  sealedRuntime = path.join(tmp, "sealed-runtime");
  fs.cpSync(f.runtimeRoot, sealedRuntime, { recursive: true });
  seal(sealedRuntime);
  sealedRuntimeHash = (await f.native("lib/runtime-package-integrity.mjs")).verifyRuntimePackageIntegrity({ root: sealedRuntime }).rootHash;
}, 180_000);

afterAll(() => {
  unseal(sealedRuntime);
  f?.cleanup();
  if (tmp) { unseal(tmp); fs.rmSync(tmp, { recursive: true, force: true }); }
});

const judge = () => ({ credentialRef: "file:" + f.trust.provisioned.judgeSigningCredentialPath,
  credentialId: f.trust.keys[1].credentialId, principalId: f.trust.keys[1].principalId });
const custodyFor = (overrides = {}) => recordJudgeCustody({ runtimeRoot: f.runtimeRoot, ...judge(),
  trustPolicy: f.trust.trustPolicy, stateRoot: f.stateRoot, appSnapshotCommit: SNAPSHOT, releaseBindingHash: "4".repeat(64), ...overrides });

describe("record-judge signing custody: a credential reference, resolved by the runtime's own loader", () => {
  it("signs every binding of a real anchor, and the accepted reader authenticates the release", async () => {
    const at = new Date().toISOString();
    f.setLedgerNow(at);
    const published = await publishDisposableFullAttempt(f, { now: at, authority, retrievalStaggerMs: 5 });
    const custody = await custodyFor();
    const acknowledgements = [];
    const anchor = await assemblePilotAnchorFromPublishedAttempt({
      ...(await disposableAnchorAssemblyInputs(f, { now: at, published })), appSnapshotCommit: SNAPSHOT,
      directory: path.join(tmp, "release-" + published.attempt.attemptId),
      signRecordJudge: async (request) => {
        const ack = await custody.sign({ ...request, proofAttemptId: published.attempt.attemptId });
        acknowledgements.push(ack);
        return ack;
      },
    });
    expect(anchor.verified).toBeTruthy();
    expect(acknowledgements).toHaveLength(2);
    for (const ack of acknowledgements) {
      expect(ack).toMatchObject({ type: "catalog-record-judge-ack", schemaVersion: 4, judge: "catalog-maintenance-judge",
        decision: "APPROVED", proofAttemptId: published.attempt.attemptId, proofType: "SAME_SOURCE_OBSERVATION" });
      expect(ack.eventId).toMatch(/^pilot-anchor-[a-f0-9]{24}-\d+$/u);
      expect(ack.authenticatedApproverReceipt.credentialId).toBe(f.trust.keys[1].credentialId);
      // The signature is over the acknowledgement: flip one bound field and it no longer verifies.
      const auth = await f.native("lib/official-host-role-auth.mjs");
      const { authenticatedApproverReceipt: receipt, ackCanonicalHash: _hash, ...body } = ack;
      expect(() => auth.verifyCatalogRecordJudgeAuthentication({ authenticatedApproverReceipt: receipt, eventId: ack.eventId,
        eventScopeHash: ack.eventScopeHash, subjectHash: auth.officialHostHashJson({ ...body, recordValueHash: "0".repeat(64) }),
        decision: ack.decision, issuedAt: ack.approvedAt, trustStore: JSON.parse(fs.readFileSync(f.trust.trustPolicy.trustStorePath, "utf8")),
        verificationTime: new Date(ack.approvedAt) })).toThrow();
    }
    // The control packet the judge signs names the governed release, so scoped capture liveness can pin
    // the release to the configured policy: exactly the v2 packet for this release, and not another's.
    const { officialHostHashJson } = await f.native("lib/official-host-role-auth.mjs");
    const packetFor = (releaseBindingHash) => officialHostHashJson({ schemaVersion: 2, type: "scoped-pilot-anchor-renewal-control",
      appSnapshotCommit: SNAPSHOT, stateRoot: f.stateRoot, releaseBindingHash, proofAttemptId: published.attempt.attemptId });
    for (const ack of acknowledgements) {
      expect(ack.controlPacketCanonicalHash).toBe(packetFor("4".repeat(64)));
      expect(ack.controlPacketCanonicalHash).not.toBe(packetFor("5".repeat(64)));
    }
    // The key never appears in what the signer returns.
    const credential = JSON.parse(fs.readFileSync(f.trust.provisioned.judgeSigningCredentialPath, "utf8"));
    expect(JSON.stringify(acknowledgements)).not.toContain(credential.privateKeyPkcs8Base64);
  }, 120_000);

  it("an anchor whose registered plan is past the reader's seven-day limit is refused before anything is signed; six days is fine (review H1)", async () => {
    // Every day's anchor reuses the plan registered at L3b; the accepted reader refuses a release
    // whose plan is more than seven days older than it. Without this check, pilot day 8 would have
    // captured and signed every binding, and only then been refused.
    const at = new Date().toISOString();
    f.setLedgerNow(at);
    const published = await publishDisposableFullAttempt(f, { now: at, authority, retrievalStaggerMs: 5 });
    const inputs = await disposableAnchorAssemblyInputs(f, { now: at, published });
    const aged = (days) => {
      const { planCanonicalHash: _hash, ...base } = inputs.plan;
      const dated = { ...base, generatedAt: new Date(Date.parse(at) - days * 86_400_000).toISOString() };
      return { ...dated, planCanonicalHash: inputs.hashJson(dated) };
    };
    const custody = await custodyFor();
    let signed = 0;
    const sign = (request) => { signed += 1; return custody.sign({ ...request, proofAttemptId: published.attempt.attemptId }); };
    await expect(assemblePilotAnchorFromPublishedAttempt({ ...inputs, plan: aged(8), appSnapshotCommit: SNAPSHOT,
      directory: path.join(tmp, "aged-8-" + published.attempt.attemptId), signRecordJudge: sign }))
      .rejects.toMatchObject({ code: "PILOT_PLAN_REBOOTSTRAP_REQUIRED" });
    expect(signed).toBe(0);
    const six = await assemblePilotAnchorFromPublishedAttempt({ ...inputs, plan: aged(6), appSnapshotCommit: SNAPSHOT,
      directory: path.join(tmp, "aged-6-" + published.attempt.attemptId), signRecordJudge: sign });
    expect(six.verified).toBeTruthy();
    expect(signed).toBeGreaterThan(0);
  }, 120_000);

  it("a signer holding a key outside the fixture's trust store produces a release the reader refuses", async () => {
    // A second, independently provisioned judge: valid under its own trust, not under the pilot's.
    const otherState = fs.mkdtempSync(path.join(tmp, "other-state-"));
    const other = await provisionedHostTrust({ native: f.native, root: path.join(tmp, "other-trust-" + crypto.randomUUID().slice(0, 8)), stateRoot: otherState });
    const foreign = await recordJudgeCustody({ runtimeRoot: f.runtimeRoot, credentialRef: "file:" + other.provisioned.judgeSigningCredentialPath,
      credentialId: other.keys[1].credentialId, principalId: other.keys[1].principalId, trustPolicy: other.trustPolicy,
      stateRoot: otherState, appSnapshotCommit: SNAPSHOT, releaseBindingHash: "4".repeat(64) });
    const at = new Date(Date.now() + 1000).toISOString();
    f.setLedgerNow(at);
    const published = await publishDisposableFullAttempt(f, { now: at, authority, retrievalStaggerMs: 5 });
    await expect(assemblePilotAnchorFromPublishedAttempt({ ...(await disposableAnchorAssemblyInputs(f, { now: at, published })),
      appSnapshotCommit: SNAPSHOT, directory: path.join(tmp, "foreign-" + published.attempt.attemptId),
      signRecordJudge: (request) => foreign.sign({ ...request, proofAttemptId: published.attempt.attemptId }) })).rejects.toThrow();
    other.cleanup();
  }, 120_000);

  it("refuses what the runtime's custody refuses: a reference form it cannot load, the wrong role file, loose permissions, another identity, an expired key", async () => {
    expect(() => resolveRecordJudgeCredentialReference("keychain:catalystcash-record-judge"))
      .toThrow(expect.objectContaining({ code: "RECORD_JUDGE_CREDENTIAL_REFERENCE_UNSUPPORTED" }));
    expect(() => resolveRecordJudgeCredentialReference("file:relative/judge.json"))
      .toThrow(expect.objectContaining({ code: "RECORD_JUDGE_CREDENTIAL_REFERENCE_UNSUPPORTED" }));
    await expect(custodyFor({ credentialRef: "file:" + f.trust.provisioned.reviewerSigningCredentialPath }))
      .rejects.toMatchObject({ code: "RECORD_JUDGE_CUSTODY_REFUSED" });
    await expect(custodyFor({ credentialId: "some-other-credential" })).rejects.toMatchObject({ code: "RECORD_JUDGE_CUSTODY_REFUSED" });
    await expect(custodyFor({ now: new Date(Date.parse(f.trust.keys[1].validUntil) + 1000) })).rejects.toMatchObject({ code: "RECORD_JUDGE_KEY_NOT_LIVE" });
    const file = f.trust.provisioned.judgeSigningCredentialPath;
    const mode = fs.statSync(file).mode & 0o777;
    fs.chmodSync(file, 0o644);
    try { await expect(custodyFor()).rejects.toMatchObject({ code: "RECORD_JUDGE_CUSTODY_REFUSED" }); }
    finally { fs.chmodSync(file, mode); }
    await expect(custodyFor()).resolves.toBeTruthy();
  });
});

/** A renewal root with a configuration and a descriptor that agree, over the fixture's state. */
function renewalRoot({ descriptor: descriptorOverrides = {}, config: configOverrides = {} } = {}) {
  const root = fs.mkdtempSync(path.join(tmp, "renewal-root-"));
  fs.chmodSync(root, 0o700);
  const ledgerPath = path.join(root, "acquisition-ledger.jsonl");
  fs.writeFileSync(ledgerPath, "");
  const config = { schemaVersion: 1, type: "pilot-anchor-renewal", activation: "INACTIVE", signingPath: "K1_SUPERVISED",
    stateRoot: f.stateRoot, ledgerPath, appSnapshotCommit: SNAPSHOT, ownerPrincipalId: "catalystcash-mac-cycle", ownerEpoch: 1,
    expectedHosts: ["rotating-0.example.test", "rotating-1.example.test"], expectedSourceCount: 2, maximumStarts: 4,
    environmentModule: path.join(HERE, "freshness-pilot-environment.mjs"), environmentModuleSha256: "0".repeat(64),
    delegation: null, revocation: null, ...configOverrides };
  const descriptor = { schemaVersion: 1, type: "pilot-environment", stateRoot: f.stateRoot, appSnapshotCommit: SNAPSHOT,
    runtime: { root: sealedRuntime, rootHash: sealedRuntimeHash, applicationCheckout: path.resolve(HERE, "..") },
    governedRelease: { bundle: tmp, binding: config.ledgerPath, maxBundleAgeSeconds: 600 },
    watcherEnvironment: {
      CATALOG_OFFICIAL_HOST_TRUST_STORE_PATH: f.trust.trustPolicy.trustStorePath,
      CATALOG_OFFICIAL_HOST_TRUST_STORE_SHA256: f.trust.trustPolicy.expectedTrustStoreHash,
      CATALOG_WATCHER_TRANSPORT_SIGNING_KEY_PATH: f.transport.context.signingCredential.signingKeyPath,
      CATALOG_WATCHER_TRANSPORT_TRUST_STORE_PATH: f.transport.context.trustStore.trustStorePath,
      CATALOG_WATCHER_TRANSPORT_TRUST_STORE_SHA256: f.transport.context.trustStore.canonicalHash },
    cohort: { recordIds: f.selectedRecords.map((record) => record.recordId), hosts: ["rotating-0.example.test", "rotating-1.example.test"] },
    recordJudge: judge(),
    anchors: { stagingDirectory: path.join(f.stateRoot, "pilot-anchors", "staging"),
      currentDirectory: path.join(f.stateRoot, "pilot-anchors", "current"), maxRecordReleaseAgeSeconds: 600 },
    guidance: { contractVersion: "catalog-record-pilot-guidance-v1", controlContractHash: "1".repeat(64), enforcementBundleHash: "2".repeat(64) },
    proofSpec: writeProofSpec(root),
    capture: { timeoutMs: 60_000, ...writeBoundedPilotManifest(root) },
    scopedRun: { selectionRoot: root, selectorModule: path.join(root, "selector.mjs"), timeoutMs: 30_000 },
    acceptance: { anchorDayGrant: 14, scopedDayGrant: 20, eligibleRecordCoverageFloor: 1, scope: "EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY" },
    ...descriptorOverrides };
  writeProtected(path.join(root, ANCHOR_RENEWAL_CONFIG), config);
  writeProtected(path.join(root, PILOT_ENVIRONMENT_FILE), descriptor);
  return { root, config: readAnchorRenewalConfiguration(root), descriptor, ledgerPath };
}

/**
 * The bounded pilot manifest the anchor capture runs over (G3): exactly the fixture's cohort, one
 * group per source, canonical under the runtime's own `hashJson`, as the successor tool writes it.
 */
function boundedPilotManifestBody({ records = f.selectedRecords, snapshot = SNAPSHOT } = {}) {
  const url = (record) => f.sources.find((source) => source.facts.some((fact) => fact.factId === record.recordId)).urls[0].url;
  const selectedRecords = records.map((record) => ({ recordId: record.recordId, surfaceId: record.surfaceId, sourceUrl: url(record),
    sourceHost: new URL(url(record)).hostname }));
  return { schemaVersion: 1, type: "option-b-supervised-pilot-package", applicationSnapshotCommit: snapshot,
    policy: { globalRecordDenominator: 339, selectedTargetCount: selectedRecords.length, currentEligibleRecordCount: 0,
      currentUnavailableRecordCount: 339, rotatingDemonstration: "WITHHELD" }, operationallyReady: false, selectedRecords,
    sourceGroups: selectedRecords.map((record, index) => ({ index, sourceUrl: record.sourceUrl, sourceHost: record.sourceHost,
      recordIds: [record.recordId], nominalStarts: 1, maximumStarts: 2 })) };
}
function writeBoundedPilotManifest(root, body = boundedPilotManifestBody(), name = "bounded-pilot-manifest.json") {
  const manifest = { ...body, manifestDigest: f.control.hashJson(body) };
  const file = path.join(root, name);
  fs.writeFileSync(file, JSON.stringify(manifest, null, 2) + "\n", { mode: 0o600 });
  return { boundedPilotManifest: file, boundedPilotDigest: manifest.manifestDigest };
}

/** The fixture's own reviewed-for-its-wording spec, written where a descriptor can pin it. */
function writeProofSpec(root) {
  const file = path.join(root, "pilot-record-proof-spec.json");
  const bytes = Buffer.from(JSON.stringify(f.proofSpec, null, 2) + "\n");
  fs.writeFileSync(file, bytes);
  return { file, sha256: crypto.createHash("sha256").update(bytes).digest("hex") };
}

const spent = (space) => ({ ledger: fs.readFileSync(space.ledgerPath, "utf8"),
  journal: fs.existsSync(path.join(f.stateRoot, "pilot-anchor-renewal", "anchor-days")),
  staging: fs.existsSync(path.join(f.stateRoot, "pilot-anchors")) });
const NOTHING_SPENT = { ledger: "", journal: false, staging: false };

describe("binding refuses a missing or mismatched input before anything is claimed, captured or signed", () => {
  it("an absent, unprotected or malformed descriptor", async () => {
    const space = renewalRoot();
    fs.rmSync(path.join(space.root, PILOT_ENVIRONMENT_FILE));
    await expect(bindAnchorRenewalEnvironment({ config: space.config, root: space.root })).rejects.toMatchObject({ code: "PILOT_ENVIRONMENT_MISSING" });
    writeProtected(path.join(space.root, PILOT_ENVIRONMENT_FILE), { ...space.descriptor, extra: true });
    await expect(bindAnchorRenewalEnvironment({ config: space.config, root: space.root })).rejects.toMatchObject({ code: "PILOT_ENVIRONMENT_INVALID" });
    writeProtected(path.join(space.root, PILOT_ENVIRONMENT_FILE), space.descriptor);
    fs.chmodSync(path.join(space.root, PILOT_ENVIRONMENT_FILE), 0o644);
    await expect(bindAnchorRenewalEnvironment({ config: space.config, root: space.root })).rejects.toMatchObject({ code: "PROTECTED_FILE_REQUIRED" });
    for (const overrides of [{ anchors: { ...space.descriptor.anchors, stagingDirectory: path.join(tmp, "outside") } },
      { cohort: { ...space.descriptor.cohort, recordIds: [] } }, { watcherEnvironment: { ...space.descriptor.watcherEnvironment, EXTRA: "x" } },
      { acceptance: { ...space.descriptor.acceptance, eligibleRecordCoverageFloor: 3 } },
      // Nested anchor directories: promotion would move one inside the other (review F5/E17).
      { anchors: { ...space.descriptor.anchors, currentDirectory: path.join(space.descriptor.anchors.stagingDirectory, "current") } },
      { anchors: { ...space.descriptor.anchors, stagingDirectory: path.join(space.descriptor.anchors.currentDirectory, "staging") } }]) {
      writeProtected(path.join(space.root, PILOT_ENVIRONMENT_FILE), { ...space.descriptor, ...overrides });
      expect(() => readPilotEnvironmentDescriptor(space.root)).toThrow(expect.objectContaining({ code: "PILOT_ENVIRONMENT_INVALID" }));
    }
    expect(spent(space)).toEqual(NOTHING_SPENT);
  });

  it("a descriptor that disagrees with the configuration names every field that differs", async () => {
    const scopeIds = [...A6_PILOT_SCOPES.EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY.recordIds];
    const space = renewalRoot({ descriptor: { appSnapshotCommit: "f".repeat(40), cohort: { recordIds: scopeIds, hosts: ["elsewhere.example.test"] } },
      config: { maximumStarts: 15 } });
    await expect(bindAnchorRenewalEnvironment({ config: space.config, root: space.root })).rejects.toMatchObject({
      code: "PILOT_ENVIRONMENT_CONFIGURATION_MISMATCH",
      message: expect.stringMatching(/appSnapshotCommit, expectedHosts, maximumStarts exceeds the anchor day grant/u) });
    expect(spent(space)).toEqual(NOTHING_SPENT);
  });

  it("a cohort that is not exactly the named scope, or an unnamed or unknown scope", async () => {
    const scopeIds = [...A6_PILOT_SCOPES.EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY.recordIds];
    for (const override of [{ cohort: { recordIds: scopeIds.slice(0, 1), hosts: ["rotating-0.example.test"] } },
      { cohort: { recordIds: [...scopeIds, "rewards-card:t-mobile-visa"], hosts: ["rotating-0.example.test"] } },
      { acceptance: { anchorDayGrant: 14, scopedDayGrant: 20, eligibleRecordCoverageFloor: 1 } },
      { acceptance: { anchorDayGrant: 14, scopedDayGrant: 20, eligibleRecordCoverageFloor: 1, scope: "EXACT_TEN_RECORD_CAPTURE" } },
      { acceptance: { anchorDayGrant: 14, scopedDayGrant: 20, eligibleRecordCoverageFloor: 3, scope: "EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY" } }]) {
      const space = renewalRoot({ descriptor: override });
      await expect(bindAnchorRenewalEnvironment({ config: space.config, root: space.root })).rejects.toMatchObject({ message: expect.stringMatching(/PILOT_ENVIRONMENT_INVALID: (cohort|acceptance)/u) });
      expect(spent(space)).toEqual(NOTHING_SPENT);
    }
  });

  it("a runtime that is not the pinned, sealed package", async () => {
    await expect(bindAnchorRenewalEnvironment({ ...renewalRoot({ descriptor: { runtime: { root: f.runtimeRoot, rootHash: sealedRuntimeHash,
      applicationCheckout: path.resolve(HERE, "..") } } }) })).rejects.toMatchObject({ code: "PILOT_RUNTIME_UNVERIFIED" });
    const space = renewalRoot({ descriptor: { runtime: { root: sealedRuntime, rootHash: "0".repeat(64), applicationCheckout: path.resolve(HERE, "..") } } });
    await expect(bindAnchorRenewalEnvironment({ config: space.config, root: space.root })).rejects.toMatchObject({ code: "PILOT_RUNTIME_UNVERIFIED" });
    expect(spent(space)).toEqual(NOTHING_SPENT);
  });

  it("a missing trust file, governed release or pilot ledger", async () => {
    const space = renewalRoot({ descriptor: { watcherEnvironment: { ...renewalRoot().descriptor.watcherEnvironment,
      CATALOG_WATCHER_TRANSPORT_SIGNING_KEY_PATH: path.join(tmp, "absent-key") } } });
    await expect(bindAnchorRenewalEnvironment({ config: space.config, root: space.root })).rejects.toMatchObject({ code: "PILOT_ENVIRONMENT_INPUT_MISSING" });
    const noBundle = renewalRoot({ descriptor: { governedRelease: { bundle: path.join(tmp, "absent-bundle"), binding: space.ledgerPath, maxBundleAgeSeconds: 600 } } });
    await expect(bindAnchorRenewalEnvironment({ config: noBundle.config, root: noBundle.root })).rejects.toMatchObject({ code: "PILOT_ENVIRONMENT_INPUT_MISSING" });
    const emptyState = fs.mkdtempSync(path.join(tmp, "empty-state-"));
    const noLedger = renewalRoot({ descriptor: { stateRoot: emptyState, anchors: { stagingDirectory: path.join(emptyState, "a", "staging"),
      currentDirectory: path.join(emptyState, "a", "current"), maxRecordReleaseAgeSeconds: 600 } }, config: { stateRoot: emptyState } });
    await expect(bindAnchorRenewalEnvironment({ config: noLedger.config, root: noLedger.root })).rejects.toMatchObject({ code: "PILOT_ENVIRONMENT_INPUT_MISSING" });
    // Refusing an absent ledger must not have created one.
    expect(fs.existsSync(path.join(emptyState, "catalog-control.sqlite"))).toBe(false);
    expect(spent(space)).toEqual(NOTHING_SPENT);
  });

  it("a capture manifest that is not the pinned, canonical, snapshot-bound manifest of exactly the cohort (G3)", async () => {
    const base = renewalRoot();
    const refused = async (capture, code) => {
      const space = renewalRoot({ descriptor: { capture: { ...base.descriptor.capture, ...capture } } });
      await expect(bindAnchorRenewalEnvironment({ config: space.config, root: space.root })).rejects.toMatchObject({ code });
      expect(spent(space)).toEqual(NOTHING_SPENT);
    };
    await refused({ boundedPilotDigest: "d".repeat(64) }, "PILOT_CAPTURE_MANIFEST_UNVERIFIED");
    await refused({ boundedPilotManifest: path.join(base.root, "absent.json") }, "PILOT_CAPTURE_MANIFEST_UNVERIFIED");
    // Edited after its digest was taken.
    const edited = path.join(base.root, "edited.json");
    fs.writeFileSync(edited, JSON.stringify({ ...JSON.parse(fs.readFileSync(base.descriptor.capture.boundedPilotManifest, "utf8")), operationallyReady: true }));
    await refused({ boundedPilotManifest: edited }, "PILOT_CAPTURE_MANIFEST_UNVERIFIED");
    // A symlink to the real manifest is not the manifest.
    const linked = path.join(base.root, "linked.json");
    fs.symlinkSync(base.descriptor.capture.boundedPilotManifest, linked);
    await refused({ boundedPilotManifest: linked }, "PILOT_CAPTURE_MANIFEST_UNVERIFIED");
    await refused(writeBoundedPilotManifest(base.root, boundedPilotManifestBody({ snapshot: "f".repeat(40) }), "other-snapshot.json"),
      "PILOT_CAPTURE_MANIFEST_UNVERIFIED");
    // A canonical, pinned manifest of another cohort is refused against the registered cohort, which
    // this fixture root has not got; that case runs in the exact lane's environment entry test.
  });

  it("a state root with no registered pilot plan: the verified runtime opens the ledger and refuses before custody or capture", async () => {
    const space = renewalRoot();
    const ledgerBefore = fs.readFileSync(path.join(f.stateRoot, "catalog-control.sqlite"));
    await expect(bindAnchorRenewalEnvironment({ config: space.config, root: space.root })).rejects.toMatchObject({ code: "PILOT_PLAN_NOT_REGISTERED" });
    expect(spent(space)).toEqual(NOTHING_SPENT);
    expect(fs.readFileSync(path.join(f.stateRoot, "catalog-control.sqlite")).length).toBe(ledgerBefore.length);
  });
});

describe("official-host evidence is read back through the runtime's verifying readers (review F5/E21)", () => {
  it("returns exactly the approval set, attestations and approvals the runtime verified, and refuses when they cannot be verified", async () => {
    const modules = { approvals: await f.native("lib/official-host-approval-set.mjs"), host: await f.native("lib/host-attestation.mjs") };
    for (const source of f.sources) {
      const evidence = verifiedHostEvidence({ ledger: f.ledger, ...modules, sourceId: source.sourceId });
      expect(authority.sets).toContainEqual(evidence.set);
      for (const packet of evidence.attestations) expect(authority.attestations).toContainEqual(packet);
      for (const packet of evidence.hostApprovals) expect(authority.hostApprovals).toContainEqual(packet);
      expect(evidence.attestations.length).toBe(evidence.set.approvedHosts.length);
    }
    const gateway = path.join(f.stateRoot, "gateway");
    const sets = path.join(gateway, "verified-host-approval-sets");
    fs.renameSync(sets, sets + ".aside");
    try {
      expect(() => verifiedHostEvidence({ ledger: f.ledger, ...modules, sourceId: f.sources[0].sourceId }))
        .toThrow(expect.objectContaining({ code: "PILOT_HOST_APPROVAL_SET_UNAVAILABLE" }));
    } finally { fs.renameSync(sets + ".aside", sets); }
    // The set's own verification reads its approval and attestation packets, so a missing packet
    // already refuses the set; the per-packet reads guard only a change between the two.
    for (const directory of ["verified-host-attestations", "verified-host-approvals"]) {
      const target = path.join(gateway, directory);
      fs.renameSync(target, target + ".aside");
      try {
        expect(() => verifiedHostEvidence({ ledger: f.ledger, ...modules, sourceId: f.sources[0].sourceId }))
          .toThrow(expect.objectContaining({ code: "PILOT_HOST_APPROVAL_SET_UNAVAILABLE" }));
      } finally { fs.renameSync(target + ".aside", target); }
    }
  });
});

describe("the production capture and the composed day's bound steps", () => {
  it("exit 4 is a published capture only when the FULL run recorded exactly the missing pilot heartbeat", async () => {
    const queries = () => f.ledger.db.prepare("SELECT attempt_id FROM attempts WHERE run_kind='FULL' AND state='COMMITTED' AND published_at IS NOT NULL ORDER BY started_at DESC, attempt_id DESC LIMIT 1").get()?.attempt_id;
    const latestBefore = queries();
    const at = new Date(Date.now() + 5000).toISOString();
    f.setLedgerNow(at);
    const published = await publishDisposableFullAttempt(f, { now: at, authority });
    const attemptId = published.attempt.attemptId;
    const deliver = (status, errorCode) => f.ledger.upsertRemoteDelivery(attemptId, { endpointHash: null, status, httpStatus: null,
      errorCode, responseHash: null, nextRetryAt: at, deliveredAt: null });
    deliver("CONFIG_MISSING", "HEARTBEAT_URL_MISSING");
    expect(normalizePilotCaptureResult({ status: 4, stderr: "", proof: { pid: 1 } }, { ledger: f.ledger, latestBefore })).toMatchObject({ status: 0, runtimeExitCode: 4 });
    // No new attempt since the capture began: still a failure.
    expect(normalizePilotCaptureResult({ status: 4, proof: { pid: 1 } }, { ledger: f.ledger, latestBefore: attemptId }).status).toBe(4);
    // Any other exit is untouched.
    expect(normalizePilotCaptureResult({ status: 1 }, { ledger: f.ledger, latestBefore }).status).toBe(1);
    // The launcher's own refusals stand whatever the runtime recorded (review F1).
    for (const refused of [{ status: 4, proof: null, proofError: "ANCHOR_ACCOUNTING_PROOF_ABSENT" },
      { status: 4, proof: null }, { status: 4, proof: { pid: 1 }, timedOut: true }]) {
      expect(normalizePilotCaptureResult(refused, { ledger: f.ledger, latestBefore }).status).toBe(4);
    }
    deliver("CONFIG_MISSING", "HEARTBEAT_TOKEN_FILE_MISSING");
    expect(normalizePilotCaptureResult({ status: 4, proof: { pid: 1 } }, { ledger: f.ledger, latestBefore }).status).toBe(4);
    deliver("FAILED", "HEARTBEAT_URL_MISSING");
    expect(normalizePilotCaptureResult({ status: 4, proof: { pid: 1 } }, { ledger: f.ledger, latestBefore }).status).toBe(4);
  });

  it("the production capture launches the staged runtime's FULL run with the governed release, pinned trust and accounting — never the FULL heartbeat (review F3)", async () => {
    // A recording runtime: its run.mjs writes down exactly what it was given; its accounting
    // module is the real one, so the launcher's preload must install it and leave a proof.
    const runtime = fs.mkdtempSync(path.join(tmp, "recording-runtime-"));
    fs.mkdirSync(path.join(runtime, "lib"));
    fs.writeFileSync(path.join(runtime, "lib/acquisition-grant-ledger.mjs"),
      `export { installAcquisitionAccounting } from ${JSON.stringify(pathToFileURL(path.join(HERE, "acquisition-grant-ledger.mjs")).href)};\n`);
    const record = path.join(runtime, "recorded.json");
    fs.writeFileSync(path.join(runtime, "run.mjs"), `import fs from "node:fs";
const pick = (names) => Object.fromEntries(names.map((name) => [name, process.env[name] ?? null]));
fs.writeFileSync(${JSON.stringify(record)}, JSON.stringify({ argv: process.argv.slice(2), cwd: process.cwd(),
  env: pick(["CATALOG_CONTROL_HEARTBEAT_URL", "CATALOG_CONTROL_HEARTBEAT_TOKEN_FILE", "CC_REPO", "WATCHER_STATE_DIR",
    "CC_ACQUISITION_LEDGER", "CATALYST_ANCHOR_CAMPAIGN", "CATALYST_ANCHOR_MAXIMUM_STARTS", "CATALOG_OFFICIAL_HOST_TRUST_STORE_PATH", "CATALOG_OFFICIAL_HOST_TRUST_STORE_SHA256",
    "CATALOG_WATCHER_TRANSPORT_SIGNING_KEY_PATH", "CATALOG_WATCHER_TRANSPORT_TRUST_STORE_PATH", "CATALOG_WATCHER_TRANSPORT_TRUST_STORE_SHA256"]) }));
process.exitCode = Number(process.env.RECORDING_EXIT || 0);\n`);
    const space = renewalRoot({ descriptor: { runtime: { root: runtime, rootHash: sealedRuntimeHash, applicationCheckout: path.resolve(HERE, "..") } } });
    const previous = { url: process.env.CATALOG_CONTROL_HEARTBEAT_URL, token: process.env.CATALOG_CONTROL_HEARTBEAT_TOKEN_FILE };
    process.env.CATALOG_CONTROL_HEARTBEAT_URL = "https://heartbeat.example.test/full";
    process.env.CATALOG_CONTROL_HEARTBEAT_TOKEN_FILE = path.join(tmp, "heartbeat-token");
    try {
      const journalRoot = path.join(space.root, "proofs");
      const result = await productionCaptureAttempt({ descriptor: space.descriptor, config: space.config, ledger: f.ledger, journalRoot })();
      expect(result.status, result.stderr).toBe(0);
      expect(result.proof).toMatchObject({ type: "anchor-child-accounting-proof" });
      const seen = JSON.parse(fs.readFileSync(record, "utf8"));
      // G3: the bounded anchor FULL over exactly the cohort manifest, with the configuration's allowance.
      expect(seen.argv).toEqual(["--release-bundle", space.descriptor.governedRelease.bundle, "--release-binding", space.descriptor.governedRelease.binding,
        "--expected-app-commit", SNAPSHOT, "--max-bundle-age-seconds", "600",
        "--pilot-anchor-manifest", space.descriptor.capture.boundedPilotManifest, "--pilot-anchor-digest", space.descriptor.capture.boundedPilotDigest,
        "--maximum-starts", "4"]);
      expect(seen.argv).toEqual([...productionCaptureCommand({ descriptor: space.descriptor, config: space.config })]);
      expect(fs.realpathSync(seen.cwd)).toBe(fs.realpathSync(runtime));
      expect(seen.env).toEqual({ CATALOG_CONTROL_HEARTBEAT_URL: null, CATALOG_CONTROL_HEARTBEAT_TOKEN_FILE: null,
        CC_REPO: space.descriptor.runtime.applicationCheckout, WATCHER_STATE_DIR: f.stateRoot, CC_ACQUISITION_LEDGER: space.ledgerPath,
        CATALYST_ANCHOR_CAMPAIGN: "pilot-record-anchor-capture", CATALYST_ANCHOR_MAXIMUM_STARTS: "4", ...space.descriptor.watcherEnvironment });
      // A FULL run that exits 4 without publishing anything new stays a failed capture.
      process.env.RECORDING_EXIT = "4";
      const four = await productionCaptureAttempt({ descriptor: space.descriptor, config: space.config, ledger: f.ledger, journalRoot })();
      expect(four.status).toBe(4);
    } finally {
      delete process.env.RECORDING_EXIT;
      if (previous.url === undefined) delete process.env.CATALOG_CONTROL_HEARTBEAT_URL; else process.env.CATALOG_CONTROL_HEARTBEAT_URL = previous.url;
      if (previous.token === undefined) delete process.env.CATALOG_CONTROL_HEARTBEAT_TOKEN_FILE; else process.env.CATALOG_CONTROL_HEARTBEAT_TOKEN_FILE = previous.token;
    }
  });

  it("registers before it promotes: a refused registration moves nothing; an accepted one supersedes, never deletes (review F4)", async () => {
    const state = fs.realpathSync(fs.mkdtempSync(path.join(tmp, "promotion-state-")));
    const runtime = fs.mkdtempSync(path.join(tmp, "registration-runtime-"));
    fs.mkdirSync(path.join(runtime, "tools"));
    const calls = path.join(runtime, "calls.jsonl");
    fs.writeFileSync(path.join(runtime, "tools/sync-record-release.mjs"), `import fs from "node:fs";
fs.appendFileSync(${JSON.stringify(calls)}, JSON.stringify(process.argv.slice(2)) + "\\n");
process.exitCode = Number(fs.readFileSync(${JSON.stringify(path.join(runtime, "exit"))}, "utf8"));\n`);
    const anchors = { stagingDirectory: path.join(state, "pilot-anchors", "staging"), currentDirectory: path.join(state, "pilot-anchors", "current"),
      maxRecordReleaseAgeSeconds: 600 };
    const space = renewalRoot({ descriptor: { stateRoot: state, anchors, runtime: { root: runtime, rootHash: sealedRuntimeHash,
      applicationCheckout: path.resolve(HERE, "..") } }, config: { stateRoot: state } });
    const day = bindDailyCycleEnvironment({ config: space.config, root: space.root });
    const stage = (name) => {
      const directory = path.join(anchors.stagingDirectory, name);
      fs.mkdirSync(directory, { recursive: true });
      fs.writeFileSync(path.join(directory, "manifest.json"), JSON.stringify({ name }));
      return { directory, receipt: { directory } };
    };
    fs.mkdirSync(anchors.currentDirectory, { recursive: true });
    fs.writeFileSync(path.join(anchors.currentDirectory, "manifest.json"), JSON.stringify({ name: "yesterday" }));
    fs.writeFileSync(path.join(runtime, "exit"), "1");
    const refused = stage("attempt-refused");
    expect(await day.registerAnchor({ anchor: refused })).toMatchObject({ status: 1, promotedTo: null });
    expect(fs.existsSync(refused.directory)).toBe(true);
    expect(JSON.parse(fs.readFileSync(path.join(anchors.currentDirectory, "manifest.json"), "utf8")).name).toBe("yesterday");
    fs.writeFileSync(path.join(runtime, "exit"), "0");
    const accepted = stage("attempt-accepted");
    const outcome = await day.registerAnchor({ anchor: accepted });
    expect(outcome).toMatchObject({ status: 0, promotedTo: anchors.currentDirectory, stagedAt: accepted.directory });
    expect(JSON.parse(fs.readFileSync(path.join(anchors.currentDirectory, "manifest.json"), "utf8")).name).toBe("attempt-accepted");
    expect(JSON.parse(fs.readFileSync(path.join(outcome.supersededTo, "manifest.json"), "utf8")).name).toBe("yesterday");
    // Registration authenticated the STAGED directory, before anything moved.
    const argv = fs.readFileSync(calls, "utf8").trim().split("\n").map((line) => JSON.parse(line));
    expect(argv.map((call) => call[1])).toEqual([refused.directory, accepted.directory]);
    expect(argv[1]).toEqual(["--release", accepted.directory, "--expected-app-commit", SNAPSHOT, "--max-age-seconds", "600"]);
  });

  it("registration refuses an anchor this environment did not stage, and moves nothing", async () => {
    const space = renewalRoot();
    const day = bindDailyCycleEnvironment({ config: space.config, root: space.root });
    const foreign = fs.mkdtempSync(path.join(tmp, "foreign-anchor-"));
    await expect(day.registerAnchor({ anchor: { directory: foreign, receipt: { directory: foreign } } }))
      .rejects.toMatchObject({ code: "ANCHOR_NOT_FROM_THIS_ENVIRONMENT" });
    expect(fs.existsSync(foreign)).toBe(true);
    expect(fs.existsSync(space.descriptor.anchors.currentDirectory)).toBe(false);
    expect(day.allocation).toEqual(space.descriptor.acceptance);
  });

  it("the scoped run refuses before spawning when its protected configuration names another anchor directory", async () => {
    const space = renewalRoot();
    const marker = path.join(space.root, "selector-ran");
    fs.writeFileSync(space.descriptor.scopedRun.selectorModule, `import fs from "node:fs"; fs.writeFileSync(${JSON.stringify(marker)}, "ran");\n`);
    writeProtected(path.join(space.root, "scoped-run.json"), { nativeReleaseDirectory: path.join(tmp, "somewhere-else") });
    const day = bindDailyCycleEnvironment({ config: space.config, root: space.root });
    await expect(day.runScoped({})).rejects.toMatchObject({ code: "SCOPED_RUN_ANCHOR_MISMATCH" });
    expect(fs.existsSync(marker)).toBe(false);
    // Pointed at this environment's anchor, the selector is the scheduler's own target and its
    // receipt is the last JSON document it prints.
    writeProtected(path.join(space.root, "scoped-run.json"), { nativeReleaseDirectory: space.descriptor.anchors.currentDirectory });
    fs.writeFileSync(space.descriptor.scopedRun.selectorModule, `import fs from "node:fs"; fs.writeFileSync(${JSON.stringify(marker)}, process.argv.slice(2).join(" "));
console.log("{\\n  \\"mode\\": \\"PRODUCTION_SCOPED_RUN\\",\\n  \\"code\\": 78\\n}"); process.exitCode = 78;\n`);
    expect(await day.runScoped({})).toEqual({ mode: "PRODUCTION_SCOPED_RUN", code: 78 });
    expect(fs.readFileSync(marker, "utf8")).toBe(`--supervised ${space.root}`);
    fs.writeFileSync(space.descriptor.scopedRun.selectorModule, "process.stderr.write('refused'); process.exitCode = 78;\n");
    await expect(day.runScoped({})).rejects.toMatchObject({ code: "SCOPED_RUN_RECEIPT_UNREADABLE" });
  });

  it("reads the selector's receipt as the last complete JSON document", () => {
    expect(lastJsonDocument('log line\n{"a":1}\n{\n "mode": "PRODUCTION_SCOPED_RUN", "nested": {"b": 2}\n}\n')).toEqual({ mode: "PRODUCTION_SCOPED_RUN", nested: { b: 2 } });
    expect(lastJsonDocument("no json here")).toBeNull();
    expect(lastJsonDocument("[1,2]")).toBeNull();
  });
});

describe("the loader proves the checkout is the configured snapshot before importing the environment (review L4 / N-1)", () => {
  const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", env: { ...process.env, GIT_AUTHOR_NAME: "q", GIT_AUTHOR_EMAIL: "q@example.test",
    GIT_COMMITTER_NAME: "q", GIT_COMMITTER_EMAIL: "q@example.test" } }).trim();
  const sha = (file) => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
  function repository() {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(tmp, "snapshot-")));
    git(root, "init", "-q");
    fs.mkdirSync(path.join(root, "scripts"));
    // A locked, installed dependency tree: the pilot path imports jsdom and typescript.
    const packages = { "node_modules/jsdom": { version: "1.0.0", integrity: "sha512-jsdom" },
      "node_modules/typescript": { version: "5.0.0", integrity: "sha512-typescript" },
      "node_modules/fsevents": { version: "2.0.0", integrity: "sha512-fsevents", optional: true } };
    fs.writeFileSync(path.join(root, "package-lock.json"), JSON.stringify({ lockfileVersion: 3, packages: { "": {}, ...packages } }));
    fs.writeFileSync(path.join(root, ".gitignore"), "node_modules/\n");
    fs.mkdirSync(path.join(root, "node_modules", "jsdom"), { recursive: true });
    fs.mkdirSync(path.join(root, "node_modules", "typescript"));
    fs.writeFileSync(path.join(root, "node_modules", ".package-lock.json"), JSON.stringify({ lockfileVersion: 3,
      packages: { "node_modules/jsdom": packages["node_modules/jsdom"], "node_modules/typescript": packages["node_modules/typescript"] } }));
    fs.writeFileSync(path.join(root, "node_modules", "jsdom", "package.json"), JSON.stringify({ version: "1.0.0" }));
    fs.writeFileSync(path.join(root, "node_modules", "typescript", "package.json"), JSON.stringify({ version: "5.0.0" }));
    fs.writeFileSync(path.join(root, "scripts", "dependency.mjs"), "export const VALUE = 'reviewed';\n", { mode: 0o644 });
    fs.writeFileSync(path.join(root, "scripts", "environment.mjs"),
      "import { VALUE } from './dependency.mjs';\nexport const loaded = VALUE;\nexport function bindAnchorRenewalEnvironment() { return {}; }\n", { mode: 0o644 });
    git(root, "add", "-A");
    git(root, "commit", "-q", "-m", "snapshot");
    const commit = git(root, "rev-parse", "HEAD");
    const module = path.join(root, "scripts", "environment.mjs");
    return { root, commit, module, config: { appSnapshotCommit: commit, environmentModule: module, environmentModuleSha256: sha(module) } };
  }

  it("imports the pinned module from a clean checkout at the configured commit", async () => {
    const repo = repository();
    const loaded = await loadVerifiedEnvironmentModule(repo.config, { checkoutRoot: repo.root });
    expect(loaded.module.loaded).toBe("reviewed");
    expect(loaded.checkout).toMatchObject({ root: repo.root, commit: repo.commit });
  });

  it("an edited dependency of the pinned module refuses — the closure is pinned, not only the entry file", async () => {
    const repo = repository();
    fs.writeFileSync(path.join(repo.root, "scripts", "dependency.mjs"), "export const VALUE = 'substituted';\n");
    await expect(loadVerifiedEnvironmentModule(repo.config, { checkoutRoot: repo.root })).rejects.toMatchObject({ code: "PILOT_CHECKOUT_NOT_SNAPSHOT" });
  });

  it("a drifted install refuses: an unlocked package, a missing locked one, or a pilot-path package at another version (review F2)", async () => {
    const hidden = (repo) => path.join(repo.root, "node_modules", ".package-lock.json");
    const drift = [
      (repo) => { const d = JSON.parse(fs.readFileSync(hidden(repo))); d.packages["node_modules/jsdom"].version = "1.0.1"; fs.writeFileSync(hidden(repo), JSON.stringify(d)); },
      (repo) => { const d = JSON.parse(fs.readFileSync(hidden(repo))); d.packages["node_modules/left-pad"] = { version: "1.0.0" }; fs.writeFileSync(hidden(repo), JSON.stringify(d)); },
      (repo) => { const d = JSON.parse(fs.readFileSync(hidden(repo))); delete d.packages["node_modules/typescript"]; fs.writeFileSync(hidden(repo), JSON.stringify(d)); },
      (repo) => fs.writeFileSync(path.join(repo.root, "node_modules", "typescript", "package.json"), JSON.stringify({ version: "5.9.9" })),
      (repo) => fs.rmSync(hidden(repo)),
    ];
    for (const mutate of drift) {
      const repo = repository();
      mutate(repo);
      await expect(loadVerifiedEnvironmentModule(repo.config, { checkoutRoot: repo.root })).rejects.toMatchObject({ code: "PILOT_DEPENDENCIES_NOT_LOCKED" });
    }
    // An optional package the platform did not install is not drift.
    const repo = repository();
    await expect(loadVerifiedEnvironmentModule(repo.config, { checkoutRoot: repo.root })).resolves.toMatchObject({ checkout: { dependencies: expect.stringMatching(/^[a-f0-9]{64}$/u) } });
  });

  it("a stray untracked file, another commit, or a module outside the checkout refuses", async () => {
    const repo = repository();
    fs.writeFileSync(path.join(repo.root, "scripts", "stray.mjs"), "export {};\n");
    await expect(loadVerifiedEnvironmentModule(repo.config, { checkoutRoot: repo.root })).rejects.toMatchObject({ code: "PILOT_CHECKOUT_NOT_SNAPSHOT" });
    fs.rmSync(path.join(repo.root, "scripts", "stray.mjs"));
    await expect(loadVerifiedEnvironmentModule({ ...repo.config, appSnapshotCommit: "a".repeat(40) }, { checkoutRoot: repo.root }))
      .rejects.toMatchObject({ code: "PILOT_CHECKOUT_NOT_SNAPSHOT" });
    const outside = path.join(tmp, "outside-environment.mjs");
    fs.writeFileSync(outside, fs.readFileSync(repo.module));
    await expect(loadVerifiedEnvironmentModule({ ...repo.config, environmentModule: outside, environmentModuleSha256: sha(outside) }, { checkoutRoot: repo.root }))
      .rejects.toMatchObject({ code: "RENEWAL_ENVIRONMENT_MODULE_UNPINNED" });
    await expect(loadVerifiedEnvironmentModule({ ...repo.config, environmentModuleSha256: "0".repeat(64) }, { checkoutRoot: repo.root }))
      .rejects.toMatchObject({ code: "RENEWAL_ENVIRONMENT_MODULE_UNPINNED" });
    fs.chmodSync(repo.module, 0o666);
    await expect(loadVerifiedEnvironmentModule(repo.config, { checkoutRoot: repo.root })).rejects.toMatchObject({ code: "RENEWAL_ENVIRONMENT_MODULE_UNPINNED" });
  });

  it("a checkout that changes while the module is being imported refuses after the import", async () => {
    const repo = repository();
    // The module's own top-level code edits a tracked file: the second capture sees it.
    fs.writeFileSync(repo.module, `import fs from "node:fs";\nfs.appendFileSync(${JSON.stringify(path.join(repo.root, "scripts", "dependency.mjs"))}, "// changed\\n");\nexport function bindAnchorRenewalEnvironment() { return {}; }\n`);
    git(repo.root, "commit", "-q", "-am", "self-editing");
    const commit = git(repo.root, "rev-parse", "HEAD");
    await expect(loadVerifiedEnvironmentModule({ appSnapshotCommit: commit, environmentModule: repo.module, environmentModuleSha256: sha(repo.module) },
      { checkoutRoot: repo.root })).rejects.toMatchObject({ code: "PILOT_CHECKOUT_CHANGED_DURING_LOAD" });
  });

  it("both production command lines HOLD before checkout loading or claiming a day", () => {
    const space = renewalRoot({ config: { activation: "ACTIVE", environmentModuleSha256: sha(path.join(HERE, "freshness-pilot-environment.mjs")) } });
    for (const entry of ["freshness-pilot-anchor-renewal.mjs", "freshness-pilot-daily-cycle.mjs"]) {
      const run = spawnSync(process.execPath, [path.join(HERE, entry), "--root", space.root, "--supervised-by", "michael-supervising"],
        { encoding: "utf8", timeout: 60_000 });
      expect(run.status, run.stdout).toBe(78);
      const receipt = JSON.parse(run.stdout);
      if (entry === "freshness-pilot-anchor-renewal.mjs") {
        expect(receipt).toMatchObject({ code: 78, status: "REFUSED",
          preclaim: { status: "HOLD", launchAllowed: false, claimCreated: false,
            qualification: "NOT_OPERATIONAL_QUALIFICATION", scopedAuthorityAndFloor: "NOT_QUALIFIED" } });
      } else {
        // C219's stricter root-only entry refuses a caller-supplied supervisor before preclaim.
        expect(receipt).toMatchObject({ code: 78, counted: false,
          stoppedAt: "PILOT_PRODUCTION_ROOT_ONLY", completedSteps: [] });
      }
      // Keep unexpected stderr fatal; admit only Node's exact known SQLite warning.
      const stderr = run.stderr.replace(/\(node:\d+\) ExperimentalWarning: SQLite is an experimental feature and might change at any time\n\(Use `node --trace-warnings \.\.\.` to show where the warning was created\)\n/g, "");
      expect(stderr).toBe("");
    }
    expect(spent(space)).toEqual(NOTHING_SPENT);
  });
});


it("C188 failed native comparison closes admission even when reference cleanup throws",async()=>{
  // Original environment/CLI/catch path; the owner-phase seam is component injected.
  const state=fs.realpathSync(fs.mkdtempSync(path.join(tmp,"cleanup-state-TEST-"))),runtime=fs.mkdtempSync(path.join(tmp,"cleanup-runtime-TEST-"));
  fs.mkdirSync(path.join(runtime,"tools"));fs.writeFileSync(path.join(runtime,"tools/sync-record-release.mjs"),"process.stdout.write('{}');\n");
  const anchors={stagingDirectory:path.join(state,"pilot-anchors/staging"),currentDirectory:path.join(state,"pilot-anchors/current"),maxRecordReleaseAgeSeconds:600};
  const space=renewalRoot({descriptor:{stateRoot:state,anchors,runtime:{root:runtime,rootHash:sealedRuntimeHash,applicationCheckout:path.resolve(HERE,"..")}},config:{stateRoot:state}});
  const directory=path.join(anchors.stagingDirectory,"original-attempt");fs.mkdirSync(directory,{recursive:true,mode:0o700});fs.writeFileSync(path.join(directory,"manifest.json"),"{}\n");
  const operation=Object.freeze({}),owner=Object.freeze({});let closed=false,cleanupCalls=0;
  vi.doMock("./freshness-pilot-day-state.mjs",async()=>({...await vi.importActual("./freshness-pilot-day-state.mjs"),
    preparePilotTestObservedNativeRegistration:async()=>operation,
    completePilotTestObservedNativeRegistration:async()=>{throw Object.assign(new Error("TEST native comparison failure"),{code:"TEST_NATIVE_COMPARE_FAILURE"});},
    preservePilotTestOriginalRegistrationExecution:async()=>{},
    abortPilotTestObservedSigningOperation:()=>{cleanupCalls++;throw Object.assign(new Error("TEST cleanup denied"),{code:"EACCES"});},
    failPilotTestObservedSigning:()=>{closed=true;},
  }));
  try{
    const day=bindDailyCycleEnvironment({config:space.config,root:space.root,dayOwnership:owner});let failure;
    try{await day.registerAnchor({anchor:{directory,receipt:{directory}}});}catch(error){failure=error;}
    expect(closed).toBe(true);expect(cleanupCalls).toBeGreaterThan(0);
    expect(failure.code).toBe("TEST_NATIVE_COMPARE_FAILURE");expect(failure.cleanupFailure.code).toBe("EACCES");
    expect(fs.existsSync(directory)).toBe(true);expect(fs.existsSync(anchors.currentDirectory)).toBe(false);
  }finally{vi.doUnmock("./freshness-pilot-day-state.mjs");}
});


it("C190 persists the native exit before failed cleanup and preserves the primary refusal",async()=>{
  const state=fs.realpathSync(fs.mkdtempSync(path.join(tmp,"primary-state-TEST-"))),runtime=fs.mkdtempSync(path.join(tmp,"primary-runtime-TEST-"));
  fs.mkdirSync(path.join(runtime,"tools"));fs.writeFileSync(path.join(runtime,"tools/sync-record-release.mjs"),"process.stderr.write('TEST_PRIMARY_NATIVE_FAILURE');process.exitCode=9;\n");
  const anchors={stagingDirectory:path.join(state,"pilot-anchors/staging"),currentDirectory:path.join(state,"pilot-anchors/current"),maxRecordReleaseAgeSeconds:600};
  const space=renewalRoot({descriptor:{stateRoot:state,anchors,runtime:{root:runtime,rootHash:sealedRuntimeHash,applicationCheckout:path.resolve(HERE,"..")}},config:{stateRoot:state}});
  const directory=path.join(anchors.stagingDirectory,"original-attempt");fs.mkdirSync(directory,{recursive:true,mode:0o700});
  const operation=Object.freeze({}),owner=Object.freeze({}),order=[];let saved=null,closed=false;
  vi.doMock("./freshness-pilot-day-state.mjs",async()=>({...await vi.importActual("./freshness-pilot-day-state.mjs"),
    preparePilotTestObservedNativeRegistration:async()=>operation,
    preservePilotTestOriginalRegistrationExecution:async(token,result)=>{expect(token).toBe(operation);order.push("preserve");saved={...result};},
    abortPilotTestObservedSigningOperation:()=>{order.push("cleanup");throw Object.assign(new Error("TEST cleanup denied"),{code:"EACCES"});},
    failPilotTestObservedSigning:()=>{closed=true;order.push("close");},
  }));
  try{
    const day=bindDailyCycleEnvironment({config:space.config,root:space.root,dayOwnership:owner});
    const result=await day.registerAnchor({anchor:{directory,receipt:{directory}}});
    expect(saved.status).toBe(9);expect(saved.stderr).toContain("TEST_PRIMARY_NATIVE_FAILURE");
    expect(result.status).toBe(9);expect(result.stderr).toContain("TEST_PRIMARY_NATIVE_FAILURE");expect(result.cleanupFailure).toBe("EACCES");
    expect(closed).toBe(true);expect(order).toEqual(["preserve","cleanup","close"]);
    expect(fs.existsSync(directory)).toBe(true);expect(fs.existsSync(anchors.currentDirectory)).toBe(false);
  }finally{vi.doUnmock("./freshness-pilot-day-state.mjs");}
});


it.each([9,0])("C190 native exit%s survives diagnostic write refusal with admission closed",async(status)=>{
  const state=fs.realpathSync(fs.mkdtempSync(path.join(tmp,"evidence-state-TEST-"))),runtime=fs.mkdtempSync(path.join(tmp,"evidence-runtime-TEST-"));
  fs.mkdirSync(path.join(runtime,"tools"));fs.writeFileSync(path.join(runtime,"tools/sync-record-release.mjs"),"process.stderr.write('TEST_PRIMARY_NATIVE_FAILURE');process.exitCode="+status+";\n");
  const anchors={stagingDirectory:path.join(state,"pilot-anchors/staging"),currentDirectory:path.join(state,"pilot-anchors/current"),maxRecordReleaseAgeSeconds:600};
  const space=renewalRoot({descriptor:{stateRoot:state,anchors,runtime:{root:runtime,rootHash:sealedRuntimeHash,applicationCheckout:path.resolve(HERE,"..")}},config:{stateRoot:state}});
  const directory=path.join(anchors.stagingDirectory,"original-attempt");fs.mkdirSync(directory,{recursive:true,mode:0o700});
  const operation=Object.freeze({}),owner=Object.freeze({}),order=[];let closed=false;
  vi.doMock("./freshness-pilot-day-state.mjs",async()=>({...await vi.importActual("./freshness-pilot-day-state.mjs"),
    preparePilotTestObservedNativeRegistration:async()=>operation,
    preservePilotTestOriginalRegistrationExecution:async()=>{order.push("preserve");throw Object.assign(new Error("TEST evidence disk full"),{code:"ENOSPC"});},
    abortPilotTestObservedSigningOperation:()=>{order.push("cleanup");throw Object.assign(new Error("TEST cleanup denied"),{code:"EACCES"});},
    failPilotTestObservedSigning:()=>{closed=true;order.push("close");},
  }));
  try{
    const day=bindDailyCycleEnvironment({config:space.config,root:space.root,dayOwnership:owner});
    if(status!==0){
      const result=await day.registerAnchor({anchor:{directory,receipt:{directory}}});
      expect(result.status).toBe(status);expect(result.stderr).toContain("TEST_PRIMARY_NATIVE_FAILURE");
      expect(result.evidenceFailure).toBe("ENOSPC");expect(result.cleanupFailure).toBe("EACCES");
    }else{
      await expect(day.registerAnchor({anchor:{directory,receipt:{directory}}})).rejects.toMatchObject({code:"ENOSPC",cleanupFailure:{code:"EACCES"}});
    }
    expect(closed).toBe(true);expect(order).toEqual(["preserve","cleanup","close"]);
    expect(fs.existsSync(directory)).toBe(true);expect(fs.existsSync(anchors.currentDirectory)).toBe(false);
  }finally{vi.doUnmock("./freshness-pilot-day-state.mjs");}
});
