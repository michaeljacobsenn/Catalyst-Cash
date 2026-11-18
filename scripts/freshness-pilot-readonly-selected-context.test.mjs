// Genuine disposable native registration and signed closure; no operational state or credentials.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { verifiedHostEvidence } from "./freshness-pilot-environment.mjs";
import { readPilotRenewalCapturePlan } from "./runtime-patches/pilot-anchor/renewal-input-plan.mjs";
import { inspectPilotReadonlySelectedContext, inspectPilotReadonlyRenewalContext } from "./freshness-pilot-readonly-selected-context.mjs";
import { createDisposableNativeRewards, completeDisposableNativeRelease, prepareDisposableNativeRegistry } from "./test-helpers/disposable-native-rewards.mjs";
import { buildGovernedPilotRelease } from "./test-helpers/governed-pilot-release.mjs";
import { A6_PILOT_SCOPES } from "../shared/a6PilotScopes.js";

const SCOPE = "EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY";
const IDS = A6_PILOT_SCOPES[SCOPE].recordIds;
const SNAPSHOT = "e".repeat(39) + "7";
const hash = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
let tmp, f, release, recordControl, inputs, governance, governedBundle;
const restore = [];
function replace(file, bytes) {
  const previous = fs.readFileSync(file), mode = fs.statSync(file).mode & 0o777;
  restore.push(() => { fs.chmodSync(file, 0o600); fs.writeFileSync(file, previous); fs.chmodSync(file, mode); });
  fs.chmodSync(file, 0o600); fs.writeFileSync(file, bytes); fs.chmodSync(file, mode);
}
function tree(directory) {
  return fs.readdirSync(directory).sort().flatMap(name => {
    const file = path.join(directory, name), stat = fs.lstatSync(file);
    return [[file, stat.mode, stat.ino, stat.nlink, stat.size, stat.mtimeMs, stat.ctimeMs,
      stat.isFile() ? hash(fs.readFileSync(file)) : null], ...(stat.isDirectory() ? tree(file) : [])];
  });
}
const run = overrides => inspectPilotReadonlySelectedContext({ ...inputs, ...overrides });

beforeAll(async () => {
  tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pilot-readonly-native-TEST-")));
  const now = new Date(Date.now() - 15_000).toISOString();
  f = await createDisposableNativeRewards({ now, snapshot: SNAPSHOT, parent: tmp, selected: IDS });
  // The legacy synthetic proposals bind their original coverage before governed registration.
  const authority = await prepareDisposableNativeRegistry(f, now);
  const governed = await buildGovernedPilotRelease({ root: path.join(tmp, "governed"), snapshot: SNAPSHOT, now });
  governance = await f.native("lib/governed-release.mjs");
  governedBundle = governance.readGovernedReleaseBundle({ bundleRoot: governed.bundle, bindingReceiptPath: governed.binding,
    expectedAppCommit: SNAPSHOT, trustedNow: new Date(), maxBundleAgeMs: 600_000 });
  f.manifest = { ...governance.buildGovernedWatcherManifest(governedBundle).manifest, sources: f.sources };
  f.ledger.syncManifest(f.manifest);
  governance.registerGovernedRelease(f.ledger, governedBundle);
  release = await completeDisposableNativeRelease(f, { now, snapshot: SNAPSHOT, authority });
  recordControl = await f.native("lib/record-control.mjs");
  recordControl.registerCatalogRecordRelease({ ledger: f.ledger, directory: release.directory,
    expectedAppCommit: SNAPSHOT, now: new Date(now) });
  inputs = {
    stateRoot: f.stateRoot, nativeRuntimeRoot: f.runtimeRoot,
    watcherRuntimePackageRootHash: f.ledger.watcherTransportRuntimePackageRootHash,
    officialHostTrustPolicy: { ...f.trust.trustPolicy },
    watcherTransportTrustPolicy: {
      trustStorePath: f.transport.context.trustStore.trustStorePath,
      expectedTrustStoreHash: f.transport.context.trustStore.canonicalHash,
    },
  };
}, 180_000);
afterEach(() => {
  vi.restoreAllMocks();
  for (const task of restore.splice(0).reverse()) task();
});
afterAll(() => { f?.cleanup(); if (tmp) fs.rmSync(tmp, { recursive: true, force: true }); });

describe("C107 structural selected context through unchanged native readers and private SQLite copy", () => {
  it("rechecks genuine signed nonzero closure and both registered host sets without changing the original tree", async () => {
    expect(release.bindings.map(row => row.recordId).sort()).toEqual([...IDS]);
    expect(release.verified.receiptProof.rawEvidenceNumerator).toBe(2);
    const before = tree(f.stateRoot), result = await run();
    expect(tree(f.stateRoot)).toEqual(before);
    expect(result).toMatchObject({
      type: "pilot-readonly-selected-structural-observation", scope: SCOPE,
      registration: { recordDenominator: 341, planCanonicalHash: f.plan.planCanonicalHash },
      executionAuthority: false, claimAllowed: false, liveCurrentnessQualified: false,
      authenticatedProductionProvider: false, fullK1Qualified: false,
    });
    expect(result.selected.map(row => row.recordId)).toEqual([...IDS]);
    for (const row of result.selected) {
      expect(row.officialHostApprovalSetCanonicalHash).toMatch(/^[a-f0-9]{64}$/u);
      expect(row.hostAttestationPacketHashes).toHaveLength(1);
      expect(row.hostApprovalPacketHashes).toHaveLength(1);
      expect(row.approvedHosts).toHaveLength(1);
      expect(Object.isFrozen(row.sourceUrls)).toBe(true);
    }
    expect(result.databaseSnapshot).toMatchObject({ executionAuthority: false, claimAllowed: false, liveCurrentnessQualified: false });
    expect(result.databaseSnapshot.walSha256).toMatch(/^[a-f0-9]{64}$/u);
    const { observationCanonicalHash, ...body } = result;
    expect(observationCanonicalHash).toBe(f.control.hashJson(body));
    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.isFrozen(result.registration.sourceRegistration)).toBe(true);
    expect(() => { result.selected[0].recordId = "substitute"; }).toThrow();
  });

  it("reports all six native-verified local release bindings without claiming deployed Worker identity", async () => {
    const native = recordControl.readRegisteredCatalogRecordWatchPlan(f.ledger, { now: new Date() });
    const before = tree(f.stateRoot);
    const result = await run();
    expect(tree(f.stateRoot)).toEqual(before);
    expect(result.registration).toMatchObject({
      releaseId: native.manifest.releaseId,
      bundleCanonicalHash: native.manifest.bundleCanonicalHash,
      manifestBytesHash: native.manifestBytesHash,
      planCanonicalHash: native.plan.planCanonicalHash,
      controlContractHash: native.manifest.automaticGuidanceControlContractHash,
      enforcementBundleHash: native.manifest.automaticGuidanceEnforcementBundleHash,
    });
    expect(result.registration.releaseId).toBeTruthy();
    for (const key of ["controlContractHash", "enforcementBundleHash"])
      expect(result.registration[key]).toMatch(/^[a-f0-9]{64}$/u);
    expect(result.workerDeploymentBindingQualified).toBe(false);
    expect(result.authenticatedProductionProvider).toBe(false);
    expect(result.claimAllowed).toBe(false);
    expect(Object.hasOwn(result.registration, "publicCatalogCanonicalHash")).toBe(false);
    expect(Object.isFrozen(result.registration)).toBe(true);
  });

  it("keeps an explicit non-native facade, exact native event projection, SQL refusal, and unsupported ordinary builder", async () => {
    const original = f.control.CatalogLedger.prototype.getMeta;
    let checked = false, copyPath;
    vi.spyOn(f.control.CatalogLedger.prototype, "getMeta").mockImplementation(function (key) {
      if (!checked) {
        checked = true; copyPath = this.db.location();
        expect(this).not.toBeInstanceOf(f.control.CatalogLedger);
        expect(this.stateRoot).toBe(f.stateRoot);
        expect(copyPath).not.toBe(path.join(f.stateRoot, "catalog-control.sqlite"));
        expect(Object.hasOwn(this, "setMeta")).toBe(false);
        const eventId = this.db.prepare("SELECT event_id FROM events WHERE category='OFFICIAL_HOST_ATTESTATION' LIMIT 1").get().event_id;
        expect(this.getEvent(eventId)).toEqual(f.ledger.getEvent(eventId));
        expect(() => this.db.exec("DELETE FROM schema_meta")).toThrow();
        expect(() => this.db.exec("CREATE TEMP TABLE forbidden(value)")).toThrow();
        expect(() => f.exporter.buildWatcherTransportBridgeArtifactSet({ ledger: this }))
          .toThrow("READONLY_TRANSPORT_AUDIT_UNSUPPORTED");
      }
      return original.call(this, key);
    });
    await run();
    expect(checked).toBe(true);
    expect(fs.existsSync(path.dirname(copyPath))).toBe(false);
  });

  it("refuses an attempted SQL write by a borrowed reader and removes its TEMP copy on failure", async () => {
    const before = tree(f.stateRoot); let copyPath;
    vi.spyOn(f.control.CatalogLedger.prototype, "getMeta").mockImplementation(function () {
      copyPath = this.db.location();
      return this.db.exec("UPDATE schema_meta SET value='forbidden'");
    });
    await expect(run()).rejects.toThrow(/readonly|read.only/iu);
    expect(tree(f.stateRoot)).toEqual(before);
    expect(fs.existsSync(path.dirname(copyPath))).toBe(false);
  });

  it("refuses altered bytes in a registered immutable artifact", async () => {
    const summary = JSON.parse(f.ledger.getMeta("record-control-summary"));
    const file = path.join(f.stateRoot, path.dirname(summary.manifestArtifactRelativePath), "receipt-bridge.json");
    replace(file, Buffer.concat([fs.readFileSync(file), Buffer.from("\n")]));
    await expect(run()).rejects.toMatchObject({ code: "RECORD_CONTROL_NOT_READY" });
  });


  it("reports the native verified approval-set packet despite a subsequent file substitution", async () => {
    const approvals = await f.native("lib/official-host-approval-set.mjs");
    const host = await f.native("lib/host-attestation.mjs");
    const sourceId = f.sources[0].sourceId;
    let verified;
    const wrapped = { readVerifiedOfficialHostApprovalSet(...args) {
      verified = approvals.readVerifiedOfficialHostApprovalSet(...args);
      const forged = structuredClone(verified.packet);
      forged.approvalSetCanonicalHash = "0".repeat(64);
      forged.approvedHosts[0].hostname = "unverified.example.test";
      replace(verified.path, Buffer.from(JSON.stringify(forged)));
      return verified;
    } };
    const result = verifiedHostEvidence({ ledger: f.ledger, approvals: wrapped, host, sourceId });
    expect(result.set).toBe(verified.packet);
    expect(result.set.approvalSetCanonicalHash).not.toBe("0".repeat(64));
    expect(result.set.approvedHosts[0].hostname).not.toBe("unverified.example.test");
    expect(JSON.parse(fs.readFileSync(verified.path)).approvalSetCanonicalHash).toBe("0".repeat(64));
  });

  it("refuses a changed registered host attestation packet", async () => {
    const file = f.ledger.db.prepare("SELECT packet_path FROM verified_packets WHERE packet_type='HOST_ATTESTATION' LIMIT 1").get().packet_path;
    replace(file, Buffer.concat([fs.readFileSync(file), Buffer.from("\n")]));
    await expect(run()).rejects.toMatchObject({ code: "RECORD_CONTROL_NOT_READY" });
  });

  it.each([["officialHostTrustPolicy", "HOST_TRUST_PIN_MISMATCH"], ["watcherTransportTrustPolicy", "TRANSPORT_PROVENANCE_TRUST_PIN_MISMATCH"]])("refuses a mismatched public trust pin: %s", async (policy, code) => {
    await expect(run({ [policy]: { ...inputs[policy], expectedTrustStoreHash: "0".repeat(64) } }))
      .rejects.toMatchObject({ code });
  });


  it.each(["credentialId", "principalId", "publicKeySpkiBase64"])("refuses a watcher sharing the reviewer %s even under a matching public pin", async field => {
    const transport = await f.native("lib/watcher-transport-provenance.mjs");
    const host = JSON.parse(fs.readFileSync(inputs.officialHostTrustPolicy.trustStorePath));
    const original = JSON.parse(fs.readFileSync(inputs.watcherTransportTrustPolicy.trustStorePath));
    const core = { schemaVersion: original.schemaVersion, type: original.type,
      signer: { ...original.signer, [field]: host.keys[0][field] } };
    const trustStoreCanonicalHash = transport.watcherTransportTrustStoreCanonicalHash(core);
    const file = path.join(tmp, "colliding-watcher-" + field + ".json");
    fs.writeFileSync(file, transport.canonicalWatcherTransportJson({ ...core, trustStoreCanonicalHash }) + "\n", { mode: 0o600 });
    await expect(run({ watcherTransportTrustPolicy: { trustStorePath: file, expectedTrustStoreHash: trustStoreCanonicalHash } }))
      .rejects.toMatchObject({ code: "TRANSPORT_TRUST_SEPARATION_REQUIRED" });
  });

  it("refuses a genuine native registered one-record closure under the exact two-record scope", async () => {
    const now = f.ledger.clock().toISOString();
    const probe = await createDisposableNativeRewards({ now, snapshot: SNAPSHOT, parent: tmp, selected: [IDS[0]] });
    try {
      const authority = await prepareDisposableNativeRegistry(probe, now);
      probe.manifest = { ...governance.buildGovernedWatcherManifest(governedBundle).manifest, sources: probe.sources };
      probe.ledger.syncManifest(probe.manifest);
      governance.registerGovernedRelease(probe.ledger, governedBundle);
      const anchor = await completeDisposableNativeRelease(probe, { now, snapshot: SNAPSHOT, authority });
      const reader = await probe.native("lib/record-control.mjs");
      reader.registerCatalogRecordRelease({ ledger: probe.ledger, directory: anchor.directory,
        expectedAppCommit: SNAPSHOT, now: new Date(now) });
      expect(reader.readRegisteredCatalogRecordWatchPlan(probe.ledger).summary.ready).toBe(true);
      await expect(run({ stateRoot: probe.stateRoot, nativeRuntimeRoot: probe.runtimeRoot,
        watcherRuntimePackageRootHash: probe.ledger.watcherTransportRuntimePackageRootHash,
        officialHostTrustPolicy: { ...probe.trust.trustPolicy }, watcherTransportTrustPolicy: {
          trustStorePath: probe.transport.context.trustStore.trustStorePath,
          expectedTrustStoreHash: probe.transport.context.trustStore.canonicalHash,
        } })).rejects.toMatchObject({ code: "SELECTED_PLAN_SCOPE_MISMATCH" });
    } finally { probe.cleanup(); }
  });

  it("refuses registry drift under the unchanged native registration comparison", async () => {
    const registry = f.ledger.getMeta("registry_hash");
    restore.push(() => f.ledger.setMeta("registry_hash", registry));
    f.ledger.setMeta("registry_hash", "0".repeat(64));
    await expect(run()).rejects.toThrow("WATCHER_REGISTRY_CHANGED_SINCE_RECORD_SYNC");
  });

  it("refuses source-row drift even if the registry metadata itself is unchanged", async () => {
    const sourceId = f.sources[0].sourceId;
    restore.push(() => f.ledger.db.prepare("UPDATE sources SET active=1 WHERE source_id=?").run(sourceId));
    f.ledger.db.prepare("UPDATE sources SET active=0 WHERE source_id=?").run(sourceId);
    await expect(run()).rejects.toMatchObject({ code: "RECORD_CONTROL_NOT_READY" });
  });

  it("snapshots caller policies, paths and hashes before its first await", async () => {
    const mutable = structuredClone(inputs), pending = inspectPilotReadonlySelectedContext(mutable);
    mutable.stateRoot = path.join(tmp, "does-not-exist");
    mutable.nativeRuntimeRoot = path.join(tmp, "does-not-exist");
    mutable.watcherRuntimePackageRootHash = "0".repeat(64);
    mutable.officialHostTrustPolicy.expectedTrustStoreHash = "0".repeat(64);
    mutable.watcherTransportTrustPolicy.trustStorePath = path.join(tmp, "does-not-exist");
    const result = await pending;
    expect(result.suppliedWatcherRuntimePackageRootHash).toBe(inputs.watcherRuntimePackageRootHash);
    expect(result.officialHostTrustStoreCanonicalHash).toBe(inputs.officialHostTrustPolicy.expectedTrustStoreHash);
  });

  it("rejects accessors, proxies, ambient trust, and a signing policy before using them", async () => {
    let called = 0;
    const accessor = { ...inputs.officialHostTrustPolicy };
    Object.defineProperty(accessor, "trustStorePath", { enumerable: true, get() { called++; return "never"; } });
    await expect(run({ officialHostTrustPolicy: accessor })).rejects.toThrow("EXPLICIT_PUBLIC_TRUST_POLICY_REQUIRED");
    await expect(run({ officialHostTrustPolicy: new Proxy(inputs.officialHostTrustPolicy, {}) }))
      .rejects.toThrow("EXPLICIT_PUBLIC_TRUST_POLICY_REQUIRED");
    await expect(inspectPilotReadonlySelectedContext(new Proxy(inputs, {}))).rejects.toThrow("EXPLICIT_DATA_INPUTS_REQUIRED");
    await expect(run({ officialHostTrustPolicy: undefined })).rejects.toThrow("EXPLICIT_PUBLIC_TRUST_POLICY_REQUIRED");
    await expect(run({ watcherTransportTrustPolicy: { ...inputs.watcherTransportTrustPolicy, signingKeyPath: "/never-read" } }))
      .rejects.toThrow("EXPLICIT_PUBLIC_TRUST_POLICY_REQUIRED");
    expect(called).toBe(0);
  });

  it("rechecks native bytes after imports and again after the snapshot inspection callback", async () => {
    const file = path.join(f.runtimeRoot, "lib", "host-attestation.mjs"), bytes = fs.readFileSync(file);
    replace(file, Buffer.concat([bytes, Buffer.from("\n// TEST drift\n")]));
    await expect(run()).rejects.toThrow(/native verifier bytes drift/u);
    restore.pop()();
    const open = fs.openSync.bind(fs); let changed = false;
    vi.spyOn(fs, "openSync").mockImplementation((target, ...args) => {
      const fd = open(target, ...args);
      if (!changed && target === path.join(f.stateRoot, "catalog-control.sqlite")) {
        changed = true; replace(file, Buffer.concat([bytes, Buffer.from("\n// TEST in-flight drift\n")]));
      }
      return fd;
    });
    await expect(run()).rejects.toThrow(/native verifier bytes drift/u);
    expect(changed).toBe(true);
  });
});


describe("C291 expired record evidence is renewal input, never serving eligibility",()=>{
  it("reads the same signed plan after its binding expiry without making the current reader ready",async()=>{
    const expiry=Math.min(...release.bindings.map(binding=>Date.parse(binding.expiresAt)));
    const future=new Date(expiry+1000),changes=f.ledger.db.prepare("SELECT total_changes() AS n").get().n;
    expect(()=>recordControl.readRegisteredCatalogRecordWatchPlan(f.ledger,{now:future})).toThrow();
    const read=readPilotRenewalCapturePlan({ledger:f.ledger,recordControl,hashJson:f.control.hashJson,expectedAppCommit:SNAPSHOT,now:future});
    expect(read).toMatchObject({historical:true,executionAuthority:false,servingAllowed:false,publicationAllowed:false});
    expect(read.registered.plan.planCanonicalHash).toBe(f.plan.planCanonicalHash);
    const later=readPilotRenewalCapturePlan({ledger:f.ledger,recordControl,hashJson:f.control.hashJson,expectedAppCommit:SNAPSHOT,now:new Date(future.getTime()+5000)});
    expect(later.inputBindingHash).toBe(read.inputBindingHash);
    expect(f.ledger.db.prepare("SELECT total_changes() AS n").get().n).toBe(changes);
    const before=tree(f.stateRoot);
    vi.useFakeTimers({toFake:["Date"]});vi.setSystemTime(future);
    try{
      const observed=await inspectPilotReadonlyRenewalContext(inputs);
      expect(observed).toMatchObject({renewalAppSnapshotCommit:SNAPSHOT,renewalInputPurpose:"CAPTURE_EXACT_COHORT_ONLY",
        executionAuthority:false,servingAllowed:false,publicationAllowed:false,liveCurrentnessQualified:false});
      expect(observed.selected.map(row=>row.recordId)).toEqual([...IDS]);
      await expect(run()).rejects.toThrow();
    }finally{vi.useRealTimers();}
    expect(tree(f.stateRoot)).toEqual(before);
  });
  it("refuses a foreign application and a plan beyond the original seven-day native limit",()=>{
    const generated=JSON.parse(f.ledger.getMeta("record-control-summary")).releaseGeneratedAt;
    expect(()=>readPilotRenewalCapturePlan({ledger:f.ledger,recordControl,hashJson:f.control.hashJson,
      expectedAppCommit:"1".repeat(40),now:new Date()})).toThrow("PILOT_RENEWAL_INPUT_PLAN_REFUSED");
    expect(()=>readPilotRenewalCapturePlan({ledger:f.ledger,recordControl,hashJson:f.control.hashJson,
      expectedAppCommit:SNAPSHOT,now:new Date(Date.parse(generated)+7*86400000+1)})).toThrow("PILOT_RENEWAL_INPUT_PLAN_REFUSED");
  });
  it("cannot recover a tampered registered plan through historical verification",()=>{
    const summary=JSON.parse(f.ledger.getMeta("record-control-summary"));
    const file=path.join(f.stateRoot,summary.planArtifactRelativePath);replace(file,Buffer.from("{}\n"));
    expect(()=>readPilotRenewalCapturePlan({ledger:f.ledger,recordControl,hashJson:f.control.hashJson,
      expectedAppCommit:SNAPSHOT,now:new Date(Date.parse(summary.releaseGeneratedAt)+86400000+1000)})).toThrow();
  });
});
