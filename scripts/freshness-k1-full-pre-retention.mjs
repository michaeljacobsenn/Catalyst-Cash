// Bounded first-FULL TEST pre-retention reduction. Caller data is conditional input, never authenticated provenance or authority.
import crypto from "node:crypto";
import path from "node:path";
import { canonicalCatalogJson as canonical } from "../shared/catalogEnvelopeSignature.js";
import { copyOriginalFullSqlModelData as copy } from "./freshness-k1-full-sql-tail.mjs";
const sha = value => crypto.createHash("sha256").update(value).digest("hex");
const hashJson = value => sha(canonical(value));
const fail = () => { throw new Error("K1_FULL_PRE_RETENTION_REFUSED"); };
const models = new WeakSet();
const equal = (a, b) => canonical(a) === canonical(b);
const iso = value => typeof value === "string" && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
const uuid = value => typeof value === "string" && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(value);
const TABLES = "artifacts attempts candidate_capture_receipts capture_objects census_checks events manifest_mutation_receipts observation_documents observation_fetch_passes observation_transport_provenance observations remote_deliveries schema_meta source_facts source_probation_attempts source_urls sources surface_checks surface_maintenance surface_slow_review_cycles surfaces verified_packet_evidence verified_packets".split(" ");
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
  if (value[0] === "text" && value.length === 2 && typeof value[1] === "string" && /^(?:[A-F0-9]{2})*$/.test(value[1])) {
    const text = Buffer.from(value[1], "hex").toString("utf8");
    if (Buffer.from(text).toString("hex").toUpperCase() !== value[1]) fail(); return text;
  }
  if (value[0] === "integer" && value.length === 2 && typeof value[1] === "string" && Number.isSafeInteger(Number(value[1])) && String(Number(value[1])) === value[1]) return Number(value[1]);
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
/** Pure checkpoint projection reused by retained FULL replay after signed release verification. */
export function deriveOriginalFullGovernedCheckpoints(release, completedAt) {
  if(arguments.length!==2||!iso(completedAt))fail();
  return checkpoints(copy(release),completedAt,canonical);
}

function method(row, name, clocks, uuids) {
  if (!row || row.method !== name || row.completed !== true || !Number.isSafeInteger(row.index) || !Array.isArray(row.arguments)
    || !Array.isArray(row.clocks) || row.clocks.length !== clocks || row.clocks.some(c => !iso(c))
    || !Array.isArray(row.uuids) || row.uuids.length !== uuids || row.uuids.some(u => !uuid(u))) fail();
}
function observationProfile(input, source, before) {
  const o = input.observation, e = o?.evidence;
  if (!o || !equal(Object.keys(o).sort(), ["evidence", "observedAt", "observedHash", "queueItems", "sourceId", "status"])
    || !e || !equal(Object.keys(e).sort(), ["bindings", "contentType", "documents", "extractHash", "finalHost", "httpStatus", "passes", "recipeVersion", "redirectHosts"])
    || ![e.documents, e.passes, e.bindings, o.queueItems].every(a => Array.isArray(a) && a.length === 1)) fail();
  const document = e.documents[0], pass = e.passes[0], binding = e.bindings[0], queue = o.queueItems[0];
  const facts = rows(before.tables.find(t => t.name === "source_facts")).filter(f => f.source_id === source.source_id);
  const registry = JSON.parse(source.registry_json);
  if (facts.length !== 1 || binding.factId !== facts[0].fact_id || binding.ok !== false || !equal(binding.missingAssertions, ["scopeAnchor"])
    || registry.urls.length !== 1 || registry.urls[0].role !== "PRIMARY" || registry.fetchMode !== "HTTP"
    || document.role !== "PRIMARY" || document.phase !== "FIRST_PASS" || document.captureKind !== "WATCHER_RAW_RESPONSE_BYTES"
    || document.automaticBindingEligible !== false || document.provenanceDebtReason !== "SURFACE_PARSER_UNAVAILABLE"
    || document.selectorRef !== null || document.contentHash !== document.objectHash || e.httpStatus !== 200 || e.contentType !== "HTML"
    || e.recipeVersion !== registry.recipe.version || e.extractHash !== o.observedHash
    || pass.phase !== "FIRST_PASS" || pass.outcome !== "SUCCESS" || pass.observedHash !== o.observedHash
    || pass.retrievedAt !== document.retrievedAt || !equal(pass.failures, [])
    || queue.category !== "WATCHER_MISS" || queue.severity !== "HIGH" || queue.sourceId !== o.sourceId || queue.factId !== null || queue.surfaceId !== null
    || !equal(queue.payload, { reasonCode: "SURFACE_PARSER_UNAVAILABLE", unavailableReasonCode: null, role: "PRIMARY", phase: "FIRST_PASS", receiptCanonicalHash: document.receiptCanonicalHash })) fail();
  for (const [reference, prefix] of [[input.extract, ""], [input.raw, "raw"], [input.receipt, "receipt"]]) {
    const key = name => prefix ? prefix + name[0].toUpperCase() + name.slice(1) : name;
    if (reference.objectHash !== document[key("objectHash")] || reference.contentHash !== document[key("contentHash")]
      || reference.byteLength !== document[key("byteLength")]) fail();
  }
}
function prepare(options, full) {
  const input = copy(options), { before, verified, stateRoot: root } = input;
  if (!equal(Object.keys(input).sort(), ["before", "release", "stateRoot", "trace", "verified"])
    || typeof root !== "string" || !path.isAbsolute(root) || path.resolve(root) !== root || root === path.parse(root).root
    || !before || !equal(Object.keys(before).sort(), ["pragmas", "schema", "schemaVersion", "tables", "type"])
    || !Array.isArray(before.schema) || before.schema.length === 0 || !before.pragmas
    || !equal(Object.keys(before.pragmas).sort(), ["application_id", "encoding", "schema_version", "user_version"])
    || before.pragmas.encoding !== "UTF-8" || ["application_id", "schema_version", "user_version"].some(k => !Number.isSafeInteger(before.pragmas[k]) || before.pragmas[k] < 0)
    || before.schemaVersion !== 1 || before.type !== "complete-pilot-logical-database-state"
    || !Array.isArray(before.tables) || !equal(before.tables.map(t => t.name), TABLES)) fail();
  for (const t of before.tables) {
    if (t.withoutRowid !== false || t.strict !== true || !Array.isArray(t.columns) || !Array.isArray(t.rows)
      || new Set(t.columns.map(c => c.name)).size !== t.columns.length || t.columns.some(c => c.hidden !== 0)
      || new Set(t.rows.map(r => r[0])).size !== t.rows.length) fail();
    for (const r of t.rows) {
      if (!Array.isArray(r) || r.length !== 2 || typeof r[0] !== "string" || !/^[1-9][0-9]*$/.test(r[0]) || BigInt(r[0]) > 9223372036854775807n
        || !Array.isArray(r[1]) || r[1].length !== t.columns.length) fail();
      r[1].forEach((v, i) => { const value = decode(v), column = t.columns[i];
        if (value === null && column.notNull || value !== null && (column.type === "INTEGER" ? !Number.isSafeInteger(value) : column.type !== "TEXT" || typeof value !== "string")) fail(); });
    }
  }
  const names = ["acquire", "beginAttempt", "begin", "recordObservation", "recordObservation", "writeArtifact",
    ...(full ? ["recordArtifact"] : []), "recordSurfaceCheckpoint", "writeArtifact", ...(full ? ["recordArtifact"] : []),
    "recordSurfaceCheckpoint", "writeArtifact", ...(full ? ["recordArtifact"] : []), "recordCensus"];
  const boundary = input.trace.findIndex(row => row.method === "retentionPins"), trace = input.trace.slice(0, boundary);
  if (boundary !== names.length || !equal(trace.map(r => r.method), names) || trace.some((r, i) => r.index !== i || !r.completed)) fail();
  const start = trace[1], a = verified.attempt;
  method(start, "beginAttempt", 1, 1);
  if (!a || !equal(start.returned, a) || a.attemptId !== "full-" + start.uuids[0] || a.runKind !== "FULL" || a.startedAt !== start.clocks[0]
    || a.epoch !== a.startedAt.slice(0, 10) || a.registrySourceCount !== 2 || a.scopedSourceCount !== 2 || verified.observations.length !== 2) fail();
  for (const name of ["artifacts", "attempts", "census_checks", "observation_documents", "observation_fetch_passes", "observation_transport_provenance", "observations", "remote_deliveries", "source_probation_attempts", "surface_checks"])
    if (before.tables.find(t => t.name === name).rows.length) fail();
  const sources = rows(before.tables.find(t => t.name === "sources"));
  if (sources.length !== 2 || sources.some(s => s.active !== 1 || s.accepted_hash !== null || s.accepted_observation_id !== null || s.probation_successes !== 0)
    || !equal(start.arguments, [{ runKind: "FULL", epoch: a.epoch, sourceIds: sources.map(s => s.source_id) }])) fail();
  const meta = Object.fromEntries(rows(before.tables.find(t => t.name === "schema_meta")).map(r => [r.key, r.value]));
  if (a.registryHash !== meta.registry_hash || a.surfaceHash !== meta.surface_hash) fail();
  const surfaces = rows(before.tables.find(t => t.name === "surfaces"));
  if (surfaces.length !== 2 || surfaces.some(s => s.active !== 1 || s.classification_status !== "MIGRATION_REQUIRED")
    || !input.release || !Array.isArray(input.release.surfaces) || input.release.surfaces.length !== 2 || input.release.surfaceCount !== 2
    || !equal(input.release.surfaces.map(s => s.surfaceId), surfaces.map(s => s.surface_id))) fail();
  let prior = a.startedAt;
  for (const [i, o] of verified.observations.entries()) {
    observationProfile(o, sources[i], before);
    const call = trace[3 + i]; method(call, "recordObservation", 1, 3);
    if (!equal(call.arguments, [a.attemptId, o.observation]) || !equal(call.uuids, o.originalUuids) || call.clocks[0] !== o.ledgerClock
      || o.observation.sourceId !== sources[i].source_id || o.observation.status !== "NEW_BASELINE" || !iso(o.observation.observedAt)
      || !iso(o.observation.evidence.documents[0].retrievedAt) || o.observation.evidence.documents[0].retrievedAt < prior
      || o.observation.observedAt < o.observation.evidence.documents[0].retrievedAt || o.ledgerClock < o.observation.observedAt) fail();
    prior = o.ledgerClock;
  }
  return { input, trace, prior };
}
function reduce(options, full) {
  let { input, trace, prior } = prepare(options, full);
  const { verified, release, stateRoot: root } = input;
  const expected = structuredClone(input.before);
  const table = name => { const found = expected.tables.filter(t => t.name === name); if (found.length !== 1) fail(); return found[0]; };
  const meta = Object.fromEntries(rows(table("schema_meta")).map(row => [row.key, row.value]));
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
  if (!iso(completedAt) || completedAt < prior) fail();
  const derived = checkpoints(release, completedAt, canonical), artifactCalls = trace.filter(row => row.method === "writeArtifact");
  if (artifactCalls.length !== 3 || release.contractCanonicalHash !== meta.surface_contract_hash || release.censusBytesHash !== meta.component_census_hash) fail();
  for (const [i, artifact] of derived.artifacts.entries()) {
    const call = artifactCalls[i];
    if (canonical(call.arguments) !== canonical([attemptId, artifact.name, artifact.body]) || call.returned.sha256 !== sha(artifact.bytes)
      || call.returned.byteLength !== artifact.bytes.length) fail();
    method(call, "writeArtifact", 0, 1);
    const stagedPath = path.join(root, "artifacts/inflight", attemptId, artifact.name);
    if (!equal(call.returned, { name: artifact.name, sha256: sha(artifact.bytes), byteLength: artifact.bytes.length, path: stagedPath })) fail();
    if (full) {
      const record = trace[trace.indexOf(call) + 1]; method(record, "recordArtifact", 1, 0);
      if (record.returned !== null || record.clocks[0] < prior || record.clocks[0] < completedAt
        || !equal(record.arguments, [attemptId, { name: artifact.name, sha256: sha(artifact.bytes), byteLength: artifact.bytes.length,
          mediaType: "application/json", stagedPath }])) fail();
      prior = record.clocks[0];
      insert(table("artifacts"), { attempt_id: attemptId, name: artifact.name, sha256: sha(artifact.bytes), byte_length: artifact.bytes.length,
        media_type: "application/json", staged_path: stagedPath, created_at: record.clocks[0] });
    }
  }
  for (const [i, check] of derived.checks.entries()) {
    const call = surfaceCalls[i], surface = rows(table("surfaces")).find(row => row.surface_id === check.surfaceId);
    method(call, "recordSurfaceCheckpoint", 0, 1);
    if (!surface || !surface.active || surface.inventory_hash !== check.inventoryHash || canonical(call.arguments) !== canonical([attemptId, check]) || call.uuids.length !== 1) fail();
    insert(table("surface_checks"), { check_id: attemptId + ":" + check.surfaceId, attempt_id: attemptId, surface_id: check.surfaceId,
      inventory_hash: check.inventoryHash, adapter_version: check.adapterVersion, status: check.status, completed_at: check.completedAt,
      evidence_hash: check.evidenceHash, discovered_count: check.discoveredCount });
    enqueue(call.uuids[0], { category: "SURFACE_UPKEEP_FAILED", severity: "CRITICAL", surfaceId: check.surfaceId, timestamp: completedAt,
      payload: { reasonCode: "ADAPTER_BLOCKED", adapterVersion: check.adapterVersion, evidenceHash: check.evidenceHash } });
  }
  const census = derived.census, censusCall = censusCalls[0];
  method(censusCall, "recordCensus", 0, 1);
  if (canonical(censusCall.arguments) !== canonical([attemptId, census]) || censusCall.uuids.length !== 1) fail();
  insert(table("census_checks"), { attempt_id: attemptId, surface_contract_hash: census.surfaceContractHash, component_census_hash: census.componentCensusHash,
    surfaces_discovered: census.surfacesDiscovered, components_discovered: census.componentsDiscovered, unowned_surfaces: census.unownedSurfaces,
    unowned_components: census.unownedComponents, evidence_hash: census.evidenceHash, completed_at: completedAt });
  enqueue(censusCall.uuids[0], { category: "UNOWNED_SURFACE", severity: "CRITICAL", timestamp: completedAt,
    payload: { reasonCode: "CENSUS_UNOWNED_SURFACES", count: 2 } });
  if (!full) expected.tables = expected.tables.filter(t => t.name !== "artifacts");
  for (const t of expected.tables) t.rows.sort((a, b) => JSON.stringify(a) < JSON.stringify(b) ? -1 : JSON.stringify(a) > JSON.stringify(b) ? 1 : 0);
  return { expected, artifacts: derived.artifacts.map(a => ({ name: a.name, text: a.bytes.toString("utf8") })) };
}
/** Historical helper only: excluding artifacts remains explicit, and this output cannot pass the full comparator. */
export function derivePartialOriginalFullPreRetentionSql(options) {
  const result = reduce(options, false);
  return freeze({ ...result, excludedTables: ["artifacts"], completeSqlAndFiles: false, inputProvenanceQualified: false, executionAuthority: false });
}
export function predictOriginalFullPreRetentionSql(options) {
  if (arguments.length !== 1) fail();
  const result = reduce(options, true), model = freeze({ type: "ORIGINAL_FULL_PRE_RETENTION_SQL_TEST_ONLY", ...result,
    excludedTables: [], completeSqlAndFiles: false, inputProvenanceQualified: false, zeroPruningQualified: false,
    ownerContinuationAllowed: false, executionAuthority: false, captureAllowed: false, counted: false });
  models.add(model); return model;
}
export function compareOriginalFullPreRetentionSql(model, actual) {
  if (!models.has(model) || JSON.stringify(model.expected) !== JSON.stringify(copy(actual))) fail();
  return freeze({ type: "ORIGINAL_FULL_PRE_RETENTION_23_TABLE_MATCH_TEST_ONLY", comparedTables: 23, excludedTables: [],
    completeSqlAndFiles: false, inputProvenanceQualified: false, zeroPruningQualified: false, ownerContinuationAllowed: false,
    executionAuthority: false, captureAllowed: false, counted: false });
}

/** A private brand check exposes predicted data only; this is never original-owner provenance or a permit. */
export function readOriginalFullPreRetentionSql(model) {
  if (!models.has(model)) fail(); return model.expected;
}
