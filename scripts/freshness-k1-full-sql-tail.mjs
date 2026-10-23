// Fixed successful FULL TEST SQL tail. Inputs must come from independently predicted pre-retention SQL and artifact bytes.
// This pure reducer verifies no witness provenance, filesystem or owner continuation.
import crypto from "node:crypto";
import path from "node:path";
import { types } from "node:util";
import { canonicalCatalogJson as canonical } from "../shared/catalogEnvelopeSignature.js";
const fail = () => { throw new Error("K1_FULL_SQL_TAIL_REFUSED"); };
const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const hash = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const exact = (value, names) => value && typeof value === "object" && !Array.isArray(value) && equal(Object.keys(value).sort(), [...names].sort());
const iso = value => typeof value === "string" && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
const uuid = value => typeof value === "string" && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(value);
const TABLES = "artifacts attempts candidate_capture_receipts capture_objects census_checks events manifest_mutation_receipts observation_documents observation_fetch_passes observation_transport_provenance observations remote_deliveries schema_meta source_facts source_probation_attempts source_urls sources surface_checks surface_maintenance surface_slow_review_cycles surfaces verified_packet_evidence verified_packets".split(" ");
const ARTIFACT_NAMES = ["retention-health.json", "source-observations.json", "work-plan.json", "run-summary.json", "request-admission.txt"];
const METHODS = ["buildWorkPlan", "previewAttemptCommitState", ...ARTIFACT_NAMES.flatMap(() => ["writeArtifact", "recordArtifact"]), "commitAttempt", "previewAttemptCommitState", "publish", "markPublished", "upsertRemoteDelivery"];
const models = new WeakSet(), coverageModels = new WeakMap();
const freeze = value => { if (value && typeof value === "object") { Object.values(value).forEach(freeze); Object.freeze(value); } return value; };
export function copyOriginalFullSqlModelData(value) {
  let nodes = 0, bytes = 0;
  const visit = (value, depth) => {
    if (++nodes > 65536 || depth > 20) fail();
    if (value === null || typeof value === "boolean" || typeof value === "number" && Number.isFinite(value)) return value;
    if (typeof value === "string") { bytes += Buffer.byteLength(value); if (bytes > 2 * 1024 ** 2) fail(); return value; }
    if (!value || typeof value !== "object" || types.isProxy(value) || ![Object.prototype, null, Array.prototype].includes(Object.getPrototypeOf(value))) fail();
    const descriptors = Object.getOwnPropertyDescriptors(value), array = Array.isArray(value), output = array ? [] : Object.create(null);
    for (const key of Reflect.ownKeys(descriptors)) {
      if (array && key === "length") continue;
      if (typeof key !== "string" || !descriptors[key].enumerable || !Object.hasOwn(descriptors[key], "value")) fail();
      if (array && (!/^(0|[1-9][0-9]*)$/.test(key) || Number(key) >= value.length)) fail();
      output[key] = visit(descriptors[key].value, depth + 1);
    }
    if (array && Object.keys(output).length !== value.length) fail();
    return output;
  };
  return visit(value, 0);
}
function decode(cell) {
  if (Array.isArray(cell) && cell.length === 1 && cell[0] === "null") return null;
  if (!Array.isArray(cell) || cell.length !== 2) fail();
  if (cell[0] === "text" && typeof cell[1] === "string" && /^(?:[A-F0-9]{2})*$/.test(cell[1])) {
    const value = Buffer.from(cell[1], "hex").toString("utf8");
    if (Buffer.from(value).toString("hex").toUpperCase() !== cell[1]) fail(); return value;
  }
  if (cell[0] === "integer" && typeof cell[1] === "string" && /^-?(?:0|[1-9][0-9]*)$/.test(cell[1]) && Number.isSafeInteger(Number(cell[1])) && String(Number(cell[1])) === cell[1]) return Number(cell[1]);
  fail();
}
const encode = value => value === null ? ["null"] : typeof value === "string" ? ["text", Buffer.from(value).toString("hex").toUpperCase()] : Number.isSafeInteger(value) ? ["integer", String(value)] : fail();
function access(state) {
  if (!exact(state, ["schemaVersion", "type", "pragmas", "schema", "tables"]) || state.schemaVersion !== 1 || state.type !== "complete-pilot-logical-database-state"
    || !Array.isArray(state.tables) || !equal(state.tables.map(t => t.name), TABLES)) fail();
  const table = name => state.tables.find(t => t.name === name);
  for (const t of state.tables) {
    if (t.withoutRowid !== false || t.strict !== true || !Array.isArray(t.columns) || !Array.isArray(t.rows)
      || new Set(t.columns.map(c => c.name)).size !== t.columns.length || t.columns.some(c => c.hidden !== 0)
      || new Set(t.rows.map(row => row[0])).size !== t.rows.length) fail();
    for (const row of t.rows) {
      if (!Array.isArray(row) || row.length !== 2 || typeof row[0] !== "string" || !/^[1-9][0-9]*$/.test(row[0]) || BigInt(row[0]) > 9223372036854775807n
        || !Array.isArray(row[1]) || row[1].length !== t.columns.length) fail();
      row[1].forEach((cell, i) => { const value = decode(cell), column = t.columns[i];
        if (value === null && column.notNull || value !== null && (column.type === "INTEGER" ? !Number.isSafeInteger(value) : column.type !== "TEXT" || typeof value !== "string")) fail(); });
    }
  }
  const rows = name => table(name).rows.map(([id, cells]) => ({ id, value: Object.fromEntries(table(name).columns.map((c, i) => [c.name, decode(cells[i])])) }));
  const update = (name, key, value, changes) => {
    const matches = rows(name).filter(row => row.value[key] === value); if (matches.length !== 1) fail();
    const t = table(name), cells = t.rows.find(row => row[0] === matches[0].id)[1];
    for (const [column, change] of Object.entries(changes)) { const i = t.columns.findIndex(c => c.name === column); if (i < 0) fail(); cells[i] = encode(change); }
  };
  const insert = (name, value) => {
    const t = table(name), id = t.rows.reduce((max, [id]) => BigInt(id) > max ? BigInt(id) : max, 0n) + 1n;
    if (id > 9223372036854775807n || Object.keys(value).some(k => !t.columns.some(c => c.name === k))) fail();
    const cells = t.columns.map(c => { const v = Object.hasOwn(value, c.name) ? value[c.name] : null;
      if (v === null && c.notNull || v !== null && (c.type === "INTEGER" ? !Number.isSafeInteger(v) : typeof v !== "string")) fail(); return encode(v); });
    const primary = t.columns.map((c, i) => c.pk ? i : -1).filter(i => i >= 0);
    if (t.rows.some(([, old]) => primary.every(i => equal(old[i], cells[i])))) fail();
    t.rows.push([String(id), cells]);
  };
  return { rows: name => rows(name).map(row => row.value), update, insert };
}
function method(row, name, clocks, uuids = 0) {
  if (!exact(row, ["index", "method", "arguments", "clocks", "uuids", "returned", "completed"]) || row.method !== name || row.completed !== true
    || !Number.isSafeInteger(row.index) || !Array.isArray(row.arguments) || !Array.isArray(row.clocks) || row.clocks.length !== clocks
    || row.clocks.some((clock, i) => !iso(clock) || i > 0 && clock < row.clocks[i - 1]) || !Array.isArray(row.uuids) || row.uuids.length !== uuids || row.uuids.some(id => !uuid(id))) fail();
}
function prepareCoverage(input) {
  const { stateRoot: root, attemptId: id, trace } = input;
  const expected = input.preRetention, { rows, update, insert } = access(expected);
  const a = rows("attempts"); if (a.length !== 1 || a[0].attempt_id !== id || a[0].run_kind !== "FULL" || a[0].state !== "RUNNING"
    || a[0].published_at !== null || a[0].artifact_path !== null || a[0].completed_at !== null || a[0].summary_json !== null || a[0].error_code !== null) fail();
  if (!iso(a[0].started_at) || a[0].epoch !== a[0].started_at.slice(0, 10) || a[0].registry_source_count !== 2 || a[0].scoped_source_count !== 2) fail();
  const registry = rows("schema_meta").filter(row => row.key === "registry_hash");
  if (registry.length !== 1 || registry[0].value !== a[0].registry_hash) fail(); // Registry drift has a different native probation outcome.
  const attempt = a[0], surfaces = rows("surfaces").filter(row => row.active === 1).sort((a, b) => a.surface_id < b.surface_id ? -1 : 1), sources = rows("sources").filter(row => row.active === 1).sort((a, b) => a.source_id < b.source_id ? -1 : 1);
  if (surfaces.length !== 2 || surfaces.some(row => row.classification_status !== "MIGRATION_REQUIRED") || sources.length !== 2
    || sources.some(row => row.accepted_hash !== null || row.accepted_observation_id !== null || row.last_status !== "NEW_BASELINE" || row.probation_successes !== 0)
    || rows("source_probation_attempts").length !== 0 || rows("remote_deliveries").length !== 0 || rows("artifacts").length !== 3) fail();
  const observations = rows("observations").filter(row => row.attempt_id === id);
  if (observations.length !== 2 || new Set(observations.map(row => row.source_id)).size !== 2
    || observations.some(row => row.status !== "NEW_BASELINE" || !sources.some(source => source.source_id === row.source_id))) fail();
  if (rows("artifacts").some(row => row.attempt_id !== id || row.published_path !== null || !/^governed-(?:surface-[a-f0-9]{24}|census-receipt)\.json$/.test(row.name)
    || row.staged_path !== path.join(root, "artifacts/inflight", id, row.name) || !iso(row.created_at))) fail();
  const plan = trace[0]; method(plan, "buildWorkPlan", 10, 2);
  if (!equal(plan.arguments, [{ discoveredSurfaceIds: surfaces.map(row => row.surface_id), ignoreAttemptId: id }])) fail();
  // The bounded first-FULL case requires no maintenance or ownership renewal event at this original clock.
  const nowMs = Date.parse(plan.clocks[1]);
  for (const surface of surfaces) {
    const manifest = JSON.parse(surface.manifest_json), matches = rows("surface_maintenance").filter(row => row.surface_id === surface.surface_id);
    if (matches.length !== 1) fail(); const maintenance = matches[0];
    for (const [anchor, days, relevant] of [[maintenance.last_expansion_at || maintenance.first_seen_at, manifest.expansionCadenceDays, true],
      [maintenance.last_slow_review_at || maintenance.first_seen_at, manifest.slowSlaDays, manifest.inventoryCount > 0],
      [maintenance.last_lifecycle_review_at || maintenance.first_seen_at, manifest.tightSlaDays, manifest.lifecycleFields.length > 0]])
      if (relevant && (!iso(anchor) || !Number.isInteger(days) || days < 1 || nowMs >= Date.parse(anchor) + days * 86400000)) fail();
  }
  for (const source of sources) for (const attestation of JSON.parse(source.registry_json).metadata?.officialHostAttestations ?? [])
    if (!iso(attestation.expiresAt) || nowMs >= Date.parse(attestation.expiresAt) - 30 * 86400000) fail();
  for (const [i, surface] of surfaces.entries()) {
    const payload = { discoveredSurfaceId: surface.surface_id, reasonCode: surface.classification_status };
    const fingerprint = hash(canonical({ category: "UNOWNED_SURFACE", sourceId: null, factId: null, surfaceId: surface.surface_id, observationHash: null, payload }));
    if (rows("events").some(row => row.fingerprint === fingerprint && ["PENDING", "CLAIMED"].includes(row.status))) fail();
    insert("events", { event_id: "evt-" + plan.uuids[i], fingerprint, category: "UNOWNED_SURFACE", severity: "CRITICAL", source_id: null, fact_id: null,
      surface_id: surface.surface_id, attempt_id: null, observation_hash: null, accepted_hash_at_creation: null, status: "PENDING", payload_json: canonical(payload),
      occurrences: 1, created_at: plan.clocks[2], updated_at: plan.clocks[2] });
  }
  return { expected, rows, update, insert, attempt, surfaces, sources, observations, plan };
}
/** No target SQL or file content is read. preRetention/artifactText provenance remains an independent prerequisite. */
export function predictOriginalFullSqlTail(options) {
  if (arguments.length !== 1) fail();
  const input = copyOriginalFullSqlModelData(options);
  if (!exact(input, ["preRetention", "stateRoot", "attemptId", "trace", "artifactTexts", "startedMs", "summaryMs", "retryClockMs"])) fail();
  const { stateRoot: root, attemptId: id, trace, artifactTexts } = input;
  if (typeof root !== "string" || !path.isAbsolute(root) || path.resolve(root) !== root || typeof id !== "string" || !id.startsWith("full-") || !uuid(id.slice(5))
    || !Array.isArray(trace) || !equal(trace.map(row => row.method), METHODS) || trace.some((row, i) => row.index !== trace[0].index + i)
    || !Array.isArray(artifactTexts) || !equal(artifactTexts.map(row => row.name), ARTIFACT_NAMES) || artifactTexts.some(row => !exact(row, ["name", "text"]) || typeof row.text !== "string")
    || ![input.startedMs, input.summaryMs, input.retryClockMs].every(Number.isSafeInteger) || input.summaryMs < input.startedMs || input.summaryMs - input.startedMs > 7 * 86400000 || input.retryClockMs < input.summaryMs) fail();
  const { expected, rows, update, insert, attempt, surfaces, sources, observations, plan } = prepareCoverage(input);
  const preview = (row) => { method(row, "previewAttemptCommitState", 8); if (!equal(row.arguments, [id, { discoveredSurfaceIds: surfaces.map(row => row.surface_id) }])) fail(); };
  preview(trace[1]); preview(trace[13]); // Both complete native savepoint mutations roll back, including inserted rowids.
  for (const [i, artifact] of artifactTexts.entries()) {
    const write = trace[2 + i * 2], record = trace[3 + i * 2], mediaType = i === 4 ? "text/plain" : "application/json", staged = path.join(root, "artifacts/inflight", id, artifact.name);
    method(write, "writeArtifact", 0, 1); method(record, "recordArtifact", 1);
    const body = i === 4 ? artifact.text : JSON.parse(artifact.text);
    if (i !== 4 && canonical(body) + "\n" !== artifact.text || (i === 4 ? !equal(write.arguments, [id, artifact.name, body, mediaType]) : canonical(write.arguments) !== canonical([id, artifact.name, body]))) fail();
    const value = { name: artifact.name, sha256: hash(artifact.text), byteLength: Buffer.byteLength(artifact.text), mediaType, stagedPath: staged };
    if (!equal(record.arguments, [id, value])) fail();
    insert("artifacts", { attempt_id: id, name: artifact.name, sha256: value.sha256, byte_length: value.byteLength, media_type: mediaType, staged_path: staged, created_at: record.clocks[0] });
  }
  const totals = Object.fromEntries("UNCHANGED CHANGED FLAKY BINDING_MISS BROKEN_SOURCE REQUIRES_AGENT_FETCH FETCH_ERROR RECIPE_THIN NEW_BASELINE".split(" ").map(name => [name, 0]));
  totals.NEW_BASELINE = 2; totals.BINDING_MISS = observations.reduce((sum, row) => sum + JSON.parse(row.evidence_json).bindings.filter(b => !b.ok).length, 0);
  const summary = { durationMs: input.summaryMs - input.startedMs, totals, fullCurrent: false, backlogCount: rows("events").filter(row => ["PENDING", "CLAIMED"].includes(row.status)).length };
  const beforeCommit = structuredClone(expected);
  for (const t of beforeCommit.tables) t.rows.sort((a, b) => JSON.stringify(a) < JSON.stringify(b) ? -1 : JSON.stringify(a) > JSON.stringify(b) ? 1 : 0);
  const commit = trace[12]; method(commit, "commitAttempt", 1); if (!equal(commit.arguments, [id, summary])) fail();
  update("attempts", "attempt_id", id, { state: "COMMITTED", completed_at: commit.clocks[0], summary_json: canonical(summary) });
  const publish = trace[14], mark = trace[15], destination = path.join(root, "artifacts/attempts", id);
  method(publish, "publish", 1, 2); method(mark, "markPublished", 6);
  if (!equal(publish.arguments, [id]) || !equal(mark.arguments, [id, destination, publish.clocks[0]])) fail();
  for (const source of sources) {
    const observation = observations.find(row => row.source_id === source.source_id);
    insert("source_probation_attempts", { attempt_id: id, source_id: source.source_id, epoch: attempt.epoch, outcome: "RESET", observed_hash: observation.observed_hash,
      accepted_hash: null, source_registry_hash: source.registry_hash, recipe_version: source.recipe_version, reason_code: "STATUS_NOT_UNCHANGED", recorded_at: mark.clocks[0] });
    update("sources", "source_id", source.source_id, { probation_successes: 0, updated_at: mark.clocks[0] });
  }
  update("attempts", "attempt_id", id, { published_at: publish.clocks[0], artifact_path: destination });
  for (const artifact of rows("artifacts")) update("artifacts", "name", artifact.name, { published_path: path.join(destination, artifact.name) });
  const remote = trace[16]; method(remote, "upsertRemoteDelivery", 1);
  const delivery = { endpointHash: null, status: "CONFIG_MISSING", httpStatus: null, errorCode: "HEARTBEAT_URL_MISSING", responseHash: null,
    nextRetryAt: new Date(input.retryClockMs + 15 * 60000).toISOString(), deliveredAt: null };
  if (!equal(remote.arguments, [id, delivery]) || Date.parse(remote.clocks[0]) < input.retryClockMs) fail();
  insert("remote_deliveries", { delivery_id: "remote:" + id, attempt_id: id, endpoint_hash: null, status: delivery.status, attempt_count: 1, http_status: null,
    error_code: delivery.errorCode, response_hash: null, next_retry_at: delivery.nextRetryAt, created_at: remote.clocks[0], updated_at: remote.clocks[0], delivered_at: null });
  const sequence = [Date.parse(attempt.started_at), ...plan.clocks.map(Date.parse), ...trace[1].clocks.map(Date.parse), input.summaryMs,
    ...[3, 5, 7, 9, 11].map(i => Date.parse(trace[i].clocks[0])), ...trace[13].clocks.map(Date.parse), Date.parse(commit.clocks[0]),
    Date.parse(publish.clocks[0]), ...mark.clocks.map(Date.parse), input.retryClockMs, Date.parse(remote.clocks[0])];
  if (sequence.some((clock, i) => !Number.isFinite(clock) || i > 0 && clock < sequence[i - 1])) fail();
  for (const t of expected.tables) t.rows.sort((a, b) => JSON.stringify(a) < JSON.stringify(b) ? -1 : JSON.stringify(a) > JSON.stringify(b) ? 1 : 0);
  const model = freeze({ type: "ORIGINAL_FULL_SQL_TAIL_PREDICTION_TEST_ONLY", expected, beforeCommit, summary, stateRoot: root, attemptId: id, recordedCommitPreview: trace[13], completeSqlAndFiles: false,
    preRetentionProvenanceQualified: false, artifactBytesQualified: false, workPlanQualified: false, ownerContinuationAllowed: false, executionAuthority: false, counted: false });
  models.add(model); return model;
}
export function compareOriginalFullSqlTail(model, actual) {
  if (!models.has(model) || !equal(model.expected, copyOriginalFullSqlModelData(actual))) fail();
  return Object.freeze({ type: "ORIGINAL_FULL_SQL_TAIL_TYPED_MATCH_TEST_ONLY", comparedTables: 23, excludedTables: Object.freeze([]),
    completeSqlAndFiles: false, ownerContinuationAllowed: false, executionAuthority: false, counted: false });
}

/** The coverage snapshot is derived from the initial predicted SQL, not from a work-plan return or target database. */
export function predictOriginalFullCoverageSql(options) {
  const input = copyOriginalFullSqlModelData(options);
  if (arguments.length !== 1 || !exact(input, ["preRetention", "stateRoot", "attemptId", "buildCall"])
    || typeof input.stateRoot !== "string" || !path.isAbsolute(input.stateRoot) || path.resolve(input.stateRoot) !== input.stateRoot
    || typeof input.attemptId !== "string" || !input.attemptId.startsWith("full-") || !uuid(input.attemptId.slice(5))) fail();
  const result = prepareCoverage({ ...input, trace: [input.buildCall] });
  for (const t of result.expected.tables) t.rows.sort((a, b) => JSON.stringify(a) < JSON.stringify(b) ? -1 : JSON.stringify(a) > JSON.stringify(b) ? 1 : 0);
  const handle = freeze({ type: "ORIGINAL_FULL_COVERAGE_SQL_PREDICTION_TEST_ONLY", stateRoot: input.stateRoot, attemptId: input.attemptId, planClocks: input.buildCall.clocks, discoveredSurfaceIds: input.buildCall.arguments[0].discoveredSurfaceIds, completeSqlAndFiles: false, executionAuthority: false, counted: false });
  coverageModels.set(handle, freeze(result.expected)); return handle;
}
export function readOriginalFullCoverageSql(handle) {
  if (!coverageModels.has(handle)) fail(); return coverageModels.get(handle);
}
export function readOriginalFullBeforeCommitSql(model) {
  if (!models.has(model)) fail(); return model.beforeCommit;
}
