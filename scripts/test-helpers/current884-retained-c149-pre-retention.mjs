// Fixed historical TEST prediction, with the whole artifacts table withheld. Never an authority gate.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { verifyRetainedC149Witnesses } from "./current884-retained-c149-witnesses.mjs";
const sha = value => crypto.createHash("sha256").update(value).digest("hex");
const fail = () => { throw new Error("C149_PRE_RETENTION_PREDICTION_REFUSED"); };
const models = new WeakSet();
const freeze = value => {
  if (value && typeof value === "object") { for (const item of Object.values(value)) freeze(item); Object.freeze(value); }
  return value;
};
function cell(value) {
  if (value === null) return ["null"];
  if (typeof value === "string") return ["text", Buffer.from(value).toString("hex").toUpperCase()];
  if (Number.isSafeInteger(value)) return ["integer", String(value)];
  fail();
}
function decode(value) {
  if (value[0] === "null" && value.length === 1) return null;
  if (value[0] === "text" && value.length === 2) return Buffer.from(value[1], "hex").toString("utf8");
  if (value[0] === "integer" && value.length === 2 && Number.isSafeInteger(Number(value[1]))) return Number(value[1]);
  fail();
}
function rows(table) { return table.rows.map(([, values]) => Object.fromEntries(table.columns.map((c, i) => [c.name, decode(values[i])]))); }
function insert(table, values) {
  if (table.withoutRowid || Object.keys(values).some(name => !table.columns.some(c => c.name === name))) fail();
  const maximum = table.rows.reduce((maximum, [id]) => BigInt(id) > maximum ? BigInt(id) : maximum, 0n);
  if (maximum >= 9223372036854775807n) fail();
  const cells = table.columns.map(column => {
    const value = Object.hasOwn(values, column.name) ? values[column.name] : null;
    if (value === null && column.notNull || value !== null && (column.type === "INTEGER" ? !Number.isSafeInteger(value) : typeof value !== "string")) fail();
    return cell(value);
  });
  const primary = table.columns.map((c, i) => c.pk ? i : -1).filter(i => i !== -1);
  if (primary.length && table.rows.some(([, old]) => primary.every(i => JSON.stringify(old[i]) === JSON.stringify(cells[i])))) fail();
  table.rows.push([String(maximum + 1n), cells]);
}
function replace(table, key, value, updates) {
  const index = table.columns.findIndex(column => column.name === key);
  const matching = table.rows.filter(([, cells]) => decode(cells[index]) === value);
  if (matching.length !== 1) fail();
  for (const [name, update] of Object.entries(updates)) {
    const column = table.columns.findIndex(column => column.name === name); if (column < 0) fail();
    matching[0][1][column] = cell(update);
  }
}
function checkpoints(release, completedAt, canonical) {
  const artifacts = [], checks = [];
  for (const surface of release.surfaces) {
    if (surface.status !== "MIGRATION_REQUIRED" || surface.current || surface.executable) fail();
    const body = { schemaVersion: 1, type: "governed-maintenance-adapter-checkpoint", releaseId: release.releaseId,
      appSnapshotCommit: release.appSnapshotCommit, adapterResolutionCanonicalHash: release.adapterResolutionCanonicalHash,
      surfaceId: surface.surfaceId, adapter: surface.adapter, adapterStatus: surface.status, adapterCurrent: surface.current,
      adapterExecutable: surface.executable, adapterEvidenceHash: surface.evidenceHash };
    for (const key of ["graphInventoryCount", "graphInventoryHash", "coverageUnitCount", "coverageUnitHash", "factUnitCount",
      "factUnitHash", "assetUnitCount", "assetUnitHash", "frontierHash"]) body[key] = surface[key];
    Object.assign(body, { checkpointStatus: "BLOCKED", completedAt });
    const name = "governed-surface-" + sha(canonical(surface.surfaceId)).slice(0, 24) + ".json";
    const bytes = Buffer.from(canonical(body) + "\n"), evidenceHash = sha(bytes);
    artifacts.push({ name, body, bytes });
    checks.push({ surfaceId: surface.surfaceId, inventoryHash: surface.coverageUnitHash, adapterVersion: surface.adapter,
      status: "BLOCKED", completedAt, evidenceHash, discoveredCount: surface.coverageUnitCount });
  }
  const body = { schemaVersion: 1, type: "governed-compact-census-checkpoint", releaseId: release.releaseId,
    appSnapshotCommit: release.appSnapshotCommit };
  for (const key of ["releaseBindingReceiptCanonicalHash", "contractCanonicalHash", "contractBytesHash", "censusCanonicalHash",
    "censusBytesHash", "compactCensusProjectionCanonicalHash", "compactCensusProjectionBytesHash", "compactCensusReceiptCanonicalHash",
    "compactCensusReceiptBytesHash", "graphInventoryCount", "graphInventoryHash", "coverageUnitCount", "coverageUnitHash",
    "surfaceCount", "componentCount"]) body[key] = release[key];
  Object.assign(body, { blockedSurfaceCount: checks.length, checkedAt: release.checkedAt, verifiedAt: release.verifiedAt, completedAt });
  const bytes = Buffer.from(canonical(body) + "\n"); artifacts.push({ name: "governed-census-receipt.json", body, bytes });
  return { artifacts, checks, census: { surfaceContractHash: release.contractCanonicalHash, componentCensusHash: release.censusBytesHash,
    surfacesDiscovered: release.surfaceCount, componentsDiscovered: release.componentCount, unownedSurfaces: checks.length,
    unownedComponents: 0, evidenceHash: sha(bytes), completedAt } };
}
/** Fixed before-state plus verified public witnesses and original operation inputs only. No target SQL is read here. */
export async function predictRetainedC149PreRetention(options) {
  const verified = await verifyRetainedC149Witnesses(options);
  const bytes = fs.readFileSync(path.join(options.evidenceRoot, "C149-original-full-public-diagnostic-v8.json"));
  if (sha(bytes) !== "dcca395a692302d1338b02bc06ade908d9aab7606b2371775a29a8ecee968de9") fail();
  const diagnostic = JSON.parse(bytes).diagnostic, trace = diagnostic.frame.trace;
  const expected = structuredClone(diagnostic.logicalBefore);
  const table = name => { const found = expected.tables.filter(t => t.name === name); if (found.length !== 1) fail(); return found[0]; };
  const meta = Object.fromEntries(rows(table("schema_meta")).map(row => [row.key, row.value]));
  const transport = await import(pathToFileURL(path.join(options.runtimeRoot, "lib/watcher-transport-provenance.mjs")).href);
  const governed = await import(pathToFileURL(path.join(options.runtimeRoot, "lib/governed-release.mjs")).href);
  const canonical = transport.canonicalWatcherTransportJson, hashJson = transport.watcherTransportHashJson;
  const a = verified.attempt, attemptId = a.attemptId;
  insert(table("attempts"), { attempt_id: attemptId, run_kind: a.runKind, epoch: a.epoch, state: "RUNNING", started_at: a.startedAt,
    registry_hash: a.registryHash, surface_hash: a.surfaceHash, registry_source_count: a.registrySourceCount, scoped_source_count: a.scopedSourceCount });
  const enqueue = (uuid, { category, severity, sourceId = null, factId = null, surfaceId = null, observationHash = null, payload, timestamp }) => {
    const fingerprint = hashJson({ category, sourceId, factId, surfaceId, observationHash, payload });
    if (rows(table("events")).some(row => row.fingerprint === fingerprint && ["PENDING", "CLAIMED"].includes(row.status))) fail();
    if (!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(uuid)) fail();
    insert(table("events"), { event_id: "evt-" + uuid, fingerprint, category, severity, source_id: sourceId, fact_id: factId,
      surface_id: surfaceId, attempt_id: attemptId, observation_hash: observationHash, accepted_hash_at_creation: null,
      status: "PENDING", payload_json: canonical(payload), occurrences: 1, created_at: timestamp, updated_at: timestamp });
  };
  for (const input of verified.observations) {
    const o = input.observation, document = o.evidence.documents[0], pass = o.evidence.passes[0];
    const source = rows(table("sources")).find(row => row.source_id === o.sourceId);
    const sourceEntry = JSON.parse(source.registry_json), observationId = attemptId + ":" + o.sourceId;
    insert(table("observations"), { observation_id: observationId, attempt_id: attemptId, source_id: o.sourceId, status: o.status,
      observed_hash: o.observedHash, observed_at: o.observedAt, evidence_json: canonical(o.evidence), capture_metadata_hash: input.metadataHash,
      capture_metadata_path: input.metadataRelativePath });
    insert(table("observation_fetch_passes"), { observation_id: observationId, capture_phase: pass.phase, retrieved_at: pass.retrievedAt,
      observed_hash: pass.observedHash, outcome: pass.outcome, failures_json: canonical(pass.failures) });
    for (const reference of [input.extract, input.raw, input.receipt]) {
      const relativePath = "untrusted/objects/" + reference.objectHash + ".gz";
      const existing = rows(table("capture_objects")).find(row => row.object_hash === reference.objectHash);
      if (existing) {
        if (existing.content_hash !== reference.contentHash || existing.byte_length !== reference.byteLength || existing.relative_path !== relativePath) fail();
      } else insert(table("capture_objects"), { object_hash: reference.objectHash, content_hash: reference.contentHash,
        byte_length: reference.byteLength, relative_path: relativePath, created_at: document.retrievedAt });
    }
    insert(table("observation_documents"), { observation_id: observationId, ordinal: 0, role: document.role, capture_phase: document.phase,
      content_hash: document.contentHash, object_hash: document.objectHash, byte_length: document.byteLength,
      retrieved_at: document.retrievedAt, selector_ref: document.selectorRef });
    const provenance = { observation_id: observationId, ordinal: 0, capture_kind: document.captureKind,
      raw_content_hash: document.rawContentHash, raw_object_hash: document.rawObjectHash, raw_byte_length: document.rawByteLength,
      extract_algorithm: document.extractAlgorithm, extract_contract_hash: document.extractContractHash,
      receipt_content_hash: document.receiptContentHash, receipt_object_hash: document.receiptObjectHash, receipt_byte_length: document.receiptByteLength,
      receipt_canonical_hash: document.receiptCanonicalHash, receipt_schema_hash: document.receiptSchemaHash,
      source_registry_hash: a.registryHash, source_registry_entry_hash: source.registry_hash,
      source_url_entry_hash: hashJson(sourceEntry.urls[0]), runtime_package_root_hash: verified.runtimeRootHash,
      signer_fingerprint: document.signerFingerprint, trust_store_canonical_hash: document.trustStoreCanonicalHash,
      automatic_binding_eligible: 0, provenance_debt_reason: document.provenanceDebtReason };
    insert(table("observation_transport_provenance"), provenance);
    replace(table("sources"), "source_id", o.sourceId, { latest_observed_hash: o.observedHash, latest_observed_at: o.observedAt,
      last_status: "NEW_BASELINE", probation_successes: 0, updated_at: input.ledgerClock });
    const common = { sourceId: o.sourceId, observationHash: o.observedHash, timestamp: o.observedAt };
    enqueue(input.originalUuids[0], { ...common, category: "NEW_BASELINE", severity: "MEDIUM",
      payload: { reasonCode: "NEW_BASELINE", evidenceHash: hashJson(o.evidence) } });
    enqueue(input.originalUuids[1], { ...common, ...o.queueItems[0] });
    const binding = o.evidence.bindings[0], fact = rows(table("source_facts")).find(row => row.source_id === o.sourceId && row.fact_id === binding.factId);
    if (!fact || binding.ok || canonical(binding.missingAssertions) !== canonical(["scopeAnchor"])) fail();
    enqueue(input.originalUuids[2], { ...common, category: "BINDING_MISS", severity: "HIGH", factId: binding.factId, surfaceId: fact.surface_id,
      payload: { reasonCode: "ASSERTIONS_MISSING", missingAssertions: binding.missingAssertions } });
  }
  const surfaceCalls = trace.filter(row => row.method === "recordSurfaceCheckpoint"), censusCalls = trace.filter(row => row.method === "recordCensus");
  if (surfaceCalls.length !== 2 || censusCalls.length !== 1) fail();
  const completedAt = surfaceCalls[0].arguments[1].completedAt;
  const release = governed.readGovernedReleaseBundle({ bundleRoot: path.join(options.evidenceRoot, "C149-public-witnesses-v8/governed/bundle"),
    bindingReceiptPath: path.join(options.evidenceRoot, "C149-public-witnesses-v8/governed/binding.json"),
    expectedAppCommit: "9c344bf93cc6e9bd0c1e6bf2f7045dce48d576c8", maxBundleAgeMs: 86400000, trustedNow: new Date(completedAt) });
  const derived = checkpoints(release, completedAt, canonical), artifactCalls = trace.slice(0, 11).filter(row => row.method === "writeArtifact");
  if (artifactCalls.length !== 3 || release.contractCanonicalHash !== meta.surface_contract_hash || release.censusBytesHash !== meta.component_census_hash) fail();
  for (const [i, artifact] of derived.artifacts.entries()) {
    const call = artifactCalls[i];
    if (canonical(call.arguments) !== canonical([attemptId, artifact.name, artifact.body]) || call.returned.sha256 !== sha(artifact.bytes)
      || call.returned.byteLength !== artifact.bytes.length) fail();
    const published = fs.readFileSync(path.join(options.evidenceRoot, "C149-public-witnesses-v8/state/artifacts/attempts", attemptId, artifact.name));
    if (!published.equals(artifact.bytes)) fail();
  }
  for (const [i, check] of derived.checks.entries()) {
    const call = surfaceCalls[i], surface = rows(table("surfaces")).find(row => row.surface_id === check.surfaceId);
    if (!surface || !surface.active || surface.inventory_hash !== check.inventoryHash || canonical(call.arguments) !== canonical([attemptId, check]) || call.uuids.length !== 1) fail();
    insert(table("surface_checks"), { check_id: attemptId + ":" + check.surfaceId, attempt_id: attemptId, surface_id: check.surfaceId,
      inventory_hash: check.inventoryHash, adapter_version: check.adapterVersion, status: check.status, completed_at: check.completedAt,
      evidence_hash: check.evidenceHash, discovered_count: check.discoveredCount });
    enqueue(call.uuids[0], { category: "SURFACE_UPKEEP_FAILED", severity: "CRITICAL", surfaceId: check.surfaceId, timestamp: completedAt,
      payload: { reasonCode: "ADAPTER_BLOCKED", adapterVersion: check.adapterVersion, evidenceHash: check.evidenceHash } });
  }
  const census = derived.census, censusCall = censusCalls[0];
  if (canonical(censusCall.arguments) !== canonical([attemptId, census]) || censusCall.uuids.length !== 1) fail();
  insert(table("census_checks"), { attempt_id: attemptId, surface_contract_hash: census.surfaceContractHash, component_census_hash: census.componentCensusHash,
    surfaces_discovered: census.surfacesDiscovered, components_discovered: census.componentsDiscovered, unowned_surfaces: census.unownedSurfaces,
    unowned_components: census.unownedComponents, evidence_hash: census.evidenceHash, completed_at: completedAt });
  enqueue(censusCall.uuids[0], { category: "UNOWNED_SURFACE", severity: "CRITICAL", timestamp: completedAt,
    payload: { reasonCode: "CENSUS_UNOWNED_SURFACES", count: 2 } });
  expected.tables = expected.tables.filter(table => table.name !== "artifacts");
  for (const t of expected.tables) t.rows.sort((a, b) => JSON.stringify(a) < JSON.stringify(b) ? -1 : JSON.stringify(a) > JSON.stringify(b) ? 1 : 0);
  const model = { type: "C149_FIXED_PARTIAL_PRE_RETENTION_MODEL_TEST_ONLY", expected,
    excludedTables: ["artifacts"], exclusionReason: "ORIGINAL_RECORD_ARTIFACT_PREWRITE_CLOCK_MISSING",
    completeSqlAndFiles: false, executionAuthority: false, captureAllowed: false, counted: false };
  models.add(model); return freeze(model);
}
/** Human diagnostic only: the missing artifacts table can never become a wildcard success or authorize continuation. */
export function compareRetainedC149PreRetention(model, actual) {
  if (!models.has(model) || !actual || !Array.isArray(actual.tables) || actual.tables.length !== model.expected.tables.length + 1
    || actual.tables.filter(table => table.name === "artifacts").length !== 1) fail();
  const reduced = { ...actual, tables: actual.tables.filter(table => table.name !== "artifacts") };
  if (JSON.stringify(reduced) !== JSON.stringify(model.expected)) fail();
  return freeze({ type: "C149_PARTIAL_PRE_RETENTION_DIAGNOSTIC_MATCH", comparedTables: model.expected.tables.map(table => table.name),
    excludedTables: ["artifacts"], exclusionReason: model.exclusionReason, completeSqlAndFiles: false,
    zeroPruningQualified: false, ownerContinuationAllowed: false, executionAuthority: false, captureAllowed: false, counted: false });
}
