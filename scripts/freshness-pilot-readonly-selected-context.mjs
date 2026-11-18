// Structural local inspection only. Public trust pins and caller hashes grant no execution authority.
import {readPilotRenewalCapturePlan} from "./runtime-patches/pilot-anchor/renewal-input-plan.mjs";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { types } from "node:util";
import { inspectPilotReadonlySnapshot } from "./freshness-pilot-readonly-snapshot.mjs";
import { verifyAcceptedNativeRuntimeRoot } from "./rewards-native-record-consumer-compiler.mjs";
import { registeredSources, sourceForRecord, verifiedHostEvidence } from "./freshness-pilot-environment.mjs";
import { isExactA6PilotScope } from "../shared/a6PilotScopes.js";

const SCOPE = "EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY";
const HASH = /^[a-f0-9]{64}$/u;
const fail = code => { throw Object.assign(new Error("pilot readonly selected context: " + code), { code }); };
const sha256 = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const unique = values => [...new Set(values)].sort();
const freeze = value => {
  if (value && typeof value === "object") {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
};
function plainData(value, keys) {
  return value && typeof value === "object" && !types.isProxy(value)
    && Object.getPrototypeOf(value) === Object.prototype
    && JSON.stringify(Reflect.ownKeys(value).sort()) === JSON.stringify([...keys].sort())
    && keys.every(key => Object.hasOwn(Object.getOwnPropertyDescriptor(value, key), "value"));
}
function publicPolicy(policy) {
  if (!plainData(policy, ["expectedTrustStoreHash", "trustStorePath"])
    || typeof policy.trustStorePath !== "string" || typeof policy.expectedTrustStoreHash !== "string"
    || !HASH.test(policy.expectedTrustStoreHash))
    fail("EXPLICIT_PUBLIC_TRUST_POLICY_REQUIRED");
  return Object.freeze({ trustStorePath: policy.trustStorePath, expectedTrustStoreHash: policy.expectedTrustStoreHash });
}

// This is the pinned native getEvent/#eventFromRow projection. The private method cannot be borrowed.
function getEvent(eventId) {
  if (typeof eventId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/u.test(eventId))
    fail("SCHEMA_INVALID");
  const row = this.db.prepare("SELECT * FROM events WHERE event_id = ?").get(eventId);
  return row ? {
    eventId: row.event_id, category: row.category, severity: row.severity, sourceId: row.source_id,
    factId: row.fact_id, surfaceId: row.surface_id, attemptId: row.attempt_id, observationHash: row.observation_hash,
    acceptedHashAtCreation: row.accepted_hash_at_creation, status: row.status,
    payload: row.payload_json ? JSON.parse(row.payload_json) : null, occurrences: row.occurrences,
    createdAt: row.created_at, updatedAt: row.updated_at, leaseOwner: row.lease_owner,
    leaseUntil: row.lease_until, disposition: row.disposition,
  } : null;
}

function readonlyFacade({ db, stateRoot, modules, now, watcherRuntimePackageRootHash, policies }) {
  const forbiddenRoots = ["gateway", "artifacts", "candidate-captures"].map(name => path.join(stateRoot, name));
  const officialHostTrustStore = modules.auth.loadOfficialHostTrustStore({
    trustPolicy: policies.officialHostTrustPolicy, stateRoot, forbiddenRoots,
  });
  const watcherTransportTrustStore = modules.transport.loadWatcherTransportTrustStore({
    trustPolicy: policies.watcherTransportTrustPolicy, stateRoot, forbiddenRoots,
  });
  for (const principal of [officialHostTrustStore.reviewer, officialHostTrustStore.approver]) {
    if (["credentialId", "principalId", "keyFingerprint"]
      .some(field => principal[field] === watcherTransportTrustStore.signer[field]))
      fail("TRANSPORT_TRUST_SEPARATION_REQUIRED");
  }
  const ledger = {
    db, stateRoot, clock: () => new Date(now), officialHostTrustStore, watcherTransportTrustStore,
    watcherTransportRuntimePackageRootHash: watcherRuntimePackageRootHash,
    getEvent,
    // Only the native verifying export reader's structural guard needs this method.
    // The ordinary builder must never treat this limited facade as an audit-capable ledger.
    watcherTransportProvenanceAudit() { fail("READONLY_TRANSPORT_AUDIT_UNSUPPORTED"); },
  };
  for (const name of ["getMeta", "sourceSnapshot", "resolveEvidenceHashes", "verifyRegisteredPacket"])
    ledger[name] = modules.control.CatalogLedger.prototype[name].bind(ledger);
  return Object.freeze(ledger);
}

/**
 * Trusted internal diagnostic. No constructor, migrations, custody loader, acquisition or registration.
 * Native readers verify the original immutable artifact tree against the private DB/WAL snapshot.
 * This facade is neither a native ledger instance nor a sandbox; no authenticated production provider
 * or currentness/authority is established by the supplied watcher runtime hash or public trust policy.
 */
export async function inspectPilotReadonlySelectedContext(inputs) {
  if(arguments.length!==1)fail("EXPLICIT_DATA_INPUTS_REQUIRED");return inspectSelectedContext(inputs,false);
}
/** Source identity for bounded renewal only; no historical eligibility or execution authority. */
export async function inspectPilotReadonlyRenewalContext(inputs) {
  if(arguments.length!==1)fail("EXPLICIT_DATA_INPUTS_REQUIRED");return inspectSelectedContext(inputs,true);
}
async function inspectSelectedContext(inputs,renewalOnly) {
  const keys = ["stateRoot", "nativeRuntimeRoot", "watcherRuntimePackageRootHash", "officialHostTrustPolicy", "watcherTransportTrustPolicy"];
  if (!plainData(inputs, keys)) fail("EXPLICIT_DATA_INPUTS_REQUIRED");
  // Copy every caller-controlled primitive/policy before the first await.
  const { stateRoot, nativeRuntimeRoot, watcherRuntimePackageRootHash, officialHostTrustPolicy, watcherTransportTrustPolicy } = inputs;
  if (typeof stateRoot !== "string" || typeof nativeRuntimeRoot !== "string") fail("EXPLICIT_ROOTS_REQUIRED");
  if (typeof watcherRuntimePackageRootHash !== "string" || !HASH.test(watcherRuntimePackageRootHash))
    fail("EXPLICIT_WATCHER_RUNTIME_HASH_REQUIRED");
  const policies = {
    officialHostTrustPolicy: publicPolicy(officialHostTrustPolicy),
    watcherTransportTrustPolicy: publicPolicy(watcherTransportTrustPolicy),
  };
  const root = verifyAcceptedNativeRuntimeRoot(nativeRuntimeRoot);
  const names = { control: "control-plane", record: "record-control", auth: "official-host-role-auth",
    transport: "watcher-transport-provenance", approvals: "official-host-approval-set", host: "host-attestation" };
  const modules = Object.fromEntries(await Promise.all(Object.entries(names).map(async ([name, file]) =>
    [name, await import(pathToFileURL(path.join(root, "lib", file + ".mjs")).href)])));
  verifyAcceptedNativeRuntimeRoot(root);
  const now = new Date().toISOString();
  const snapshot = await inspectPilotReadonlySnapshot(stateRoot, ({ db }) => {
    const ledger = readonlyFacade({ db, stateRoot, modules, now, watcherRuntimePackageRootHash, policies });
    // No allowRegistryDrift, extended age, empty-closure shortcut or alternate verifier.
    const encoded=renewalOnly?JSON.parse(ledger.getMeta("record-control-summary")):null;
    const renewal=renewalOnly?readPilotRenewalCapturePlan({ledger,recordControl:modules.record,hashJson:modules.control.hashJson,
      expectedAppCommit:encoded?.appSnapshotCommit,now:new Date(now)}):null;
    const registered = renewal?renewal.registered:modules.record.readRegisteredCatalogRecordWatchPlan(ledger, { now: new Date(now) });
    const { plan, summary, manifest } = registered;
    const records = plan.records.filter(record => record.transportEligible === true);
    if (!isExactA6PilotScope(SCOPE, records.map(record => record.recordId))
      || records.some(record => record.surfaceId !== "REWARDS_CATALOG")) fail("SELECTED_PLAN_SCOPE_MISMATCH");
    const sources = registeredSources(ledger);
    const selectedSources = records.map(record => sourceForRecord(sources, record));
    if (JSON.stringify(unique(sources.map(source => source.sourceId)))
      !== JSON.stringify(unique(selectedSources.map(source => source.sourceId)))) fail("REGISTRY_NOT_SELECTED_COHORT");
    const selected = records.map((record, index) => {
      const source = selectedSources[index], registeredSource = ledger.sourceSnapshot(source.sourceId);
      const evidence = verifiedHostEvidence({ ledger, approvals: modules.approvals, host: modules.host, sourceId: source.sourceId });
      return {
        surfaceId: record.surfaceId, recordId: record.recordId, recordValueHash: record.recordValueHash,
        proofTargetHash: record.proofTargetHash, sourceId: source.sourceId, registryEntryHash: registeredSource.registryHash,
        sourceUrls: unique(source.definition.urls.map(entry => entry.url)),
        officialHostApprovalSetCanonicalHash: evidence.set.approvalSetCanonicalHash,
        hostAttestationPacketHashes: evidence.attestations.map(packet => modules.control.hashJson(packet)).sort(),
        hostApprovalPacketHashes: evidence.hostApprovals.map(packet => modules.control.hashJson(packet)).sort(),
        approvedHosts: unique(evidence.set.approvedHosts.map(entry => entry.hostname)),
      };
    }).sort((a, b) => a.recordId.localeCompare(b.recordId));
    verifyAcceptedNativeRuntimeRoot(root);
    return {
      schemaVersion: 1, type: "pilot-readonly-selected-structural-observation", observedAt: now, scope: SCOPE,
      ...(renewal?{renewalAppSnapshotCommit:manifest.appSnapshotCommit,renewalInputPurpose:"CAPTURE_EXACT_COHORT_ONLY",renewalInputBindingHash:renewal.inputBindingHash,
        servingAllowed:false,publicationAllowed:false}:{}),
      nativeRuntimeRoot: root,
      nativeRuntimeManifestSha256: sha256(fs.readFileSync(path.join(root, "runtime-package-manifest-v19.1.json"))),
      suppliedWatcherRuntimePackageRootHash: watcherRuntimePackageRootHash,
      officialHostTrustStoreCanonicalHash: ledger.officialHostTrustStore.canonicalHash,
      watcherTransportTrustStoreCanonicalHash: ledger.watcherTransportTrustStore.canonicalHash,
      registration: {
        releaseId: manifest.releaseId, controlContractHash: manifest.automaticGuidanceControlContractHash,
        enforcementBundleHash: manifest.automaticGuidanceEnforcementBundleHash,
        summaryCanonicalHash: summary.summaryCanonicalHash, manifestBytesHash: registered.manifestBytesHash,
        bundleCanonicalHash: manifest.bundleCanonicalHash, planCanonicalHash: plan.planCanonicalHash,
        watcherRegistryHash: ledger.getMeta("registry_hash"), recordDenominator: plan.recordCount,
        recordCounts: structuredClone(plan.counts), sourceRegistration: structuredClone(summary.sourceRegistration),
      },
      selected, executionAuthority: false, claimAllowed: false, liveCurrentnessQualified: false,
      authenticatedProductionProvider: false, fullK1Qualified: false, workerDeploymentBindingQualified: false,
    };
  });
  verifyAcceptedNativeRuntimeRoot(root);
  const observation = { ...snapshot.value, databaseSnapshot: snapshot.observation };
  return freeze({ ...observation, observationCanonicalHash: modules.control.hashJson(observation) });
}
