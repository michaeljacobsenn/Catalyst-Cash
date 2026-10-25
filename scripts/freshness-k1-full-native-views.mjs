// TEST-only native policy evaluation over isolated predicted SQL. Original witness namespace is read-only.
// No target database is opened; no FULL, publisher, acquisition, signing, delivery or owner method runs.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { types } from "node:util";
import { pathToFileURL } from "node:url";
import { copyOriginalFullSqlModelData as copy, readOriginalFullCoverageSql, readOriginalFullBeforeCommitSql } from "./freshness-k1-full-sql-tail.mjs";
import { readOriginalFullPreRetentionSql } from "./freshness-k1-full-pre-retention.mjs";
const fail = () => { throw new Error("K1_FULL_PREDICTED_NATIVE_VIEWS_REFUSED"); };
const normalRenewalResults = new WeakMap();
const hash = value => crypto.createHash("sha256").update(value).digest("hex");
const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const freeze = value => { if (value && typeof value === "object") { Object.values(value).forEach(freeze); Object.freeze(value); } return value; };
const RUNTIME = "0064defb59ff94a3c1768bac59cde1f53f08114e1a4660f8c77093b718075d86";
const VERIFIER = "7332985025c7a528a2c1aa70cdc4927f10a7eabab61560818039c04f4e9e97bd";
const quote = value => '"' + value.replaceAll('"', '""') + '"';
const iso = value => typeof value === "string" && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
function parameters(value, handleName, fields) {
  if (!value || typeof value !== "object" || types.isProxy(value) || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) fail();
  const descriptors = Object.getOwnPropertyDescriptors(value), keys = Reflect.ownKeys(descriptors);
  if (Object.hasOwn(descriptors, "runtimeRootHash")) fields = [...fields, "runtimeRootHash"];
  if (!equal([...keys].sort(), [...fields, handleName].sort()) || keys.some(key => !descriptors[key].enumerable || !Object.hasOwn(descriptors[key], "value"))) fail();
  return { handle: descriptors[handleName].value, data: copy(Object.fromEntries(fields.map(key => [key, descriptors[key].value]))) };
}
function clockVector(value, count) {
  if (!Array.isArray(value) || value.length !== count || value.some((at, i) => !iso(at) || i > 0 && at < value[i - 1])) fail();
}
function previewInput(call, id, surfaces) {
  if (!call || call.method !== "previewAttemptCommitState" || call.completed !== true || !Array.isArray(call.uuids) || call.uuids.length
    || !equal(call.arguments, [id, { discoveredSurfaceIds: surfaces }])) fail();
  clockVector(call.clocks, 8);
}
function decode(cell) {
  if (equal(cell, ["null"])) return null;
  if (cell[0] === "integer" && typeof cell[1] === "string" && Number.isSafeInteger(Number(cell[1])) && String(Number(cell[1])) === cell[1]) return Number(cell[1]);
  if (cell[0] === "text" && typeof cell[1] === "string" && /^(?:[A-F0-9]{2})*$/.test(cell[1])) { const value = Buffer.from(cell[1], "hex").toString("utf8"); if (Buffer.from(value).toString("hex").toUpperCase() === cell[1]) return value; }
  fail();
}
function seed(db, state) {
  const actual = db.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map(row => row.name);
  if (!equal(actual, state.tables.map(table => table.name))) fail();
  db.exec("PRAGMA foreign_keys=OFF; BEGIN IMMEDIATE");
  try {
    for (const table of state.tables) {
      const columns = db.prepare("SELECT name,type FROM pragma_table_xinfo(?) ORDER BY cid").all(table.name);
      if (!equal(columns.map(row => [row.name, row.type]), table.columns.map(column => [column.name, column.type]))) fail();
      db.exec("DELETE FROM " + quote(table.name));
      const statement = db.prepare("INSERT INTO " + quote(table.name) + "(rowid," + table.columns.map(column => quote(column.name)).join(",") + ") VALUES (" + Array(table.columns.length + 1).fill("?").join(",") + ")");
      for (const [rowid, cells] of table.rows) statement.run(BigInt(rowid), ...cells.map(decode));
    }
    db.exec("COMMIT; PRAGMA foreign_keys=ON");
    if (db.prepare("PRAGMA foreign_key_check").all().length) fail();
  } catch (error) { try { db.exec("ROLLBACK"); } catch { /* Preserve refusal after an already committed seed. */ } throw error; }
}
function sqlDigest(db, tables) {
  const rows = tables.map(table => { const statement = db.prepare("SELECT rowid AS __modelRowid,* FROM " + quote(table.name) + " ORDER BY rowid"); statement.setReadBigInts(true); return [table.name, statement.all()]; });
  const schema = db.prepare("SELECT rowid,rootpage,type,name,tbl_name,sql FROM sqlite_schema ORDER BY rowid").all();
  const pragmas = ["schema_version", "user_version", "application_id", "encoding"].map(name => [name, db.prepare("PRAGMA " + name).get()]);
  return hash(JSON.stringify([rows, schema, pragmas], (key, value) => typeof value === "bigint" ? ["integer", String(value)] : value));
}
async function withModel(state, context, namespace, operation) {
  const root = context.runtimeRoot, original = namespace;
  const runtimeRootHash = Object.hasOwn(context, "runtimeRootHash") ? context.runtimeRootHash : RUNTIME;
  if (typeof runtimeRootHash !== "string" || !/^[a-f0-9]{64}$/.test(runtimeRootHash)) fail();
  for (const folder of [root, original]) {
    if (typeof folder !== "string" || !path.isAbsolute(folder) || path.resolve(folder) !== folder || fs.realpathSync(folder) !== folder
      || !folder.startsWith(fs.realpathSync(os.tmpdir()) + path.sep)) fail();
    const stat = fs.lstatSync(folder); if (!stat.isDirectory() || stat.isSymbolicLink() || stat.uid !== process.getuid() || stat.mode & 0o077) fail();
  }
  if (root === original || !context.policies || !equal(Object.keys(context.policies).sort(), ["officialHostTrustPolicy", "watcherTransportTrustPolicy"])) fail();
  const verifier = path.join(root, "lib/runtime-package-integrity.mjs");
  if (hash(fs.readFileSync(verifier)) !== VERIFIER) fail();
  const integrity = await import(pathToFileURL(verifier).href);
  if (integrity.verifyRuntimePackageIntegrity({ root }).rootHash !== runtimeRootHash) fail();
  const native = await import(pathToFileURL(path.join(root, "lib/control-plane.mjs")).href);
  const policies = {};
  for (const key of ["officialHostTrustPolicy", "watcherTransportTrustPolicy"]) {
    const policy = context.policies[key];
    if (!policy || !equal(Object.keys(policy).sort(), ["expectedTrustStoreHash", "trustStorePath"]) || typeof policy.trustStorePath !== "string"
      || typeof policy.expectedTrustStoreHash !== "string" || !/^[a-f0-9]{64}$/.test(policy.expectedTrustStoreHash)) fail();
    policies[key] = { ...policy }; // Native APIs require ordinary plain policy objects, not descriptor-copy null prototypes.
  }
  const authentication = await import(pathToFileURL(path.join(root, "lib/official-host-role-auth.mjs")).href);
  const transport = await import(pathToFileURL(path.join(root, "lib/watcher-transport-provenance.mjs")).href);
  const forbiddenRoots = ["gateway", "artifacts", "candidate-captures"].map(name => path.join(original, name));
  authentication.loadOfficialHostTrustStore({ stateRoot: original, forbiddenRoots, trustPolicy: policies.officialHostTrustPolicy });
  transport.loadWatcherTransportTrustStore({ stateRoot: original, forbiddenRoots, trustPolicy: policies.watcherTransportTrustPolicy });
  const scratch = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "original-full-predicted-sql-"));
  let ledger, vector = [], index = 0, active = false;
  const clock = () => { if (!active || index >= vector.length) fail(); return new Date(vector[index++]); };
  try {
    ledger = new native.CatalogLedger(path.join(scratch, "catalog-control.sqlite"), { ...policies, watcherTransportRuntimePackageRootHash: runtimeRootHash, clock });
    seed(ledger.db, state);
    // db/dbPath stay exclusively in our new scratch root. This changes only the read namespace used by native public-witness verifiers.
    ledger.stateRoot = original;
    const sample = (clocks, run) => {
      if (active) fail(); vector = clocks; index = 0; active = true;
      const before = sqlDigest(ledger.db, state.tables);
      try { const result = run(); if (result?.then || index !== vector.length || sqlDigest(ledger.db, state.tables) !== before) fail(); return copy(result); }
      finally { active = false; vector = []; }
    };
    const before = sqlDigest(ledger.db, state.tables);
    if (context.assemblyClocks) { vector = context.assemblyClocks; index = 0; active = true; }
    let result;
    try {
      result = await operation(ledger, native, sample);
      if (context.assemblyClocks && index !== vector.length || sqlDigest(ledger.db, state.tables) !== before) fail();
    } finally { active = false; vector = []; }
    if (integrity.verifyRuntimePackageIntegrity({ root }).rootHash !== runtimeRootHash) fail();
    return freeze({ ...result, atRestRuntimeRootHash: runtimeRootHash, nativePolicyEvaluation: true, predictedSqlOnly: true,
      preRetentionProvenanceQualified: false, completeSqlAndFiles: false, ownerContinuationAllowed: false, executionAuthority: false, counted: false });
  } finally {
    try { ledger?.close(); } finally { fs.rmSync(scratch, { recursive: true, force: true }); }
  }
}
/** Scheduled and exported views differ: exported currentness/fallback come from the first native preview. */
export async function deriveOriginalFullPredictedWorkPlan(options) {
  if (arguments.length !== 1) fail();
  const { handle, data } = parameters(options, "coverageModel", ["runtimeRoot", "policies", "previewCall"]);
  const state = readOriginalFullCoverageSql(handle), id = handle.attemptId, surfaces = handle.discoveredSurfaceIds;
  clockVector(handle.planClocks, 10); previewInput(data.previewCall, id, surfaces);
  if (data.previewCall.clocks[0] < handle.planClocks[9]) fail();
  return withModel(state, data, handle.stateRoot, (ledger, native, sample) => {
    const sources = ledger.db.prepare("SELECT source_id FROM sources WHERE active=1 ORDER BY source_id").all().map(row => row.source_id);
    const events = ledger.listEvents({ statuses: ["PENDING", "CLAIMED"] });
    const severity = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3 };
    events.sort((a, b) => severity[a.severity] - severity[b.severity] || (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : a.eventId < b.eventId ? -1 : a.eventId > b.eventId ? 1 : 0));
    const categoryCounts = Object.fromEntries(native.QUEUE_CATEGORIES.map(category => [category, 0]));
    for (const event of events) { if (!Object.hasOwn(categoryCounts, event.category)) fail(); categoryCounts[event.category]++; }
    const coverage = { discovered: surfaces.length, missing: [], blocked: [...surfaces], complete: false };
    const scheduledParts = sample(handle.planClocks.slice(3, 9), () => ({
      aiTightFallback: sources.map(source => ledger.evaluateSourceEligibility(source)).filter(value => !value.eligible),
      currentness: ledger.evaluateCurrentness({ discoveredSurfaceIds: surfaces, precomputedCoverage: coverage, ignoreAttemptId: id }),
    }));
    const scheduled = { schemaVersion: native.SCHEMA_VERSION, generatedAt: handle.planClocks[9], registryHash: ledger.getMeta("registry_hash"), surfaceHash: ledger.getMeta("surface_hash"), categoryCounts, events, ...scheduledParts };
    const preview = sample(data.previewCall.clocks, () => ledger.previewAttemptCommitState(id, { discoveredSurfaceIds: surfaces }));
    return { type: "ORIGINAL_FULL_PREDICTED_WORKPLAN_TEST_ONLY", scheduled, preview,
      workPlan: { ...scheduled, aiTightFallback: preview.aiTightFallback, currentness: preview.currentness }, originalClockInputs: 18, previewDurableSqlUnchanged: true };
  });
}
export async function deriveOriginalFullPredictedCommitPreview(options) {
  if (arguments.length !== 1) fail();
  const { handle, data } = parameters(options, "tailModel", ["runtimeRoot", "policies"]);
  const state = readOriginalFullBeforeCommitSql(handle), id = handle.attemptId;
  const surfaces = state.tables.find(table => table.name === "surfaces");
  const ids = surfaces.rows.map(([, cells]) => Object.fromEntries(surfaces.columns.map((column, i) => [column.name, decode(cells[i])]))).filter(row => row.active === 1).map(row => row.surface_id).sort();
  previewInput(handle.recordedCommitPreview, id, ids);
  return withModel(state, data, handle.stateRoot, (ledger, native, sample) => ({ type: "ORIGINAL_FULL_PREDICTED_COMMIT_PREVIEW_TEST_ONLY",
    preview: sample(handle.recordedCommitPreview.clocks, () => ledger.previewAttemptCommitState(id, { discoveredSurfaceIds: ids })), originalClockInputs: 8, previewDurableSqlUnchanged: true }));
}

/** Exact native pin reads over the branded pre-retention prediction, using its original read-only witness namespace. */
export async function deriveOriginalFullPredictedRetentionPins(options) {
  if (arguments.length !== 1) fail();
  const { handle, data } = parameters(options, "preRetentionModel", ["stateRoot", "runtimeRoot", "policies"]);
  const state = readOriginalFullPreRetentionSql(handle);
  return withModel(state, data, data.stateRoot, (ledger, _native, sample) => ({
    type: "ORIGINAL_FULL_PREDICTED_RETENTION_PINS_TEST_ONLY", pins: sample([], () => ledger.retentionPins()), originalClockInputs: 0,
  }));
}

/** Fixed conditional assembly over the compared predicted SQL, never a live-owner continuation or signer. */
export async function deriveOriginalFullComparedUnsignedAssembly(options) {
  if (arguments.length !== 1) fail();
  const { handle, data: copied } = parameters(options, "comparison", ["generatedAt", "evaluationClocks", "proofSpec", "guidance", "stagingDirectory"]);
  if (Object.hasOwn(copied, "runtimeRootHash")) fail();
  const data = JSON.parse(JSON.stringify(copied));
  const { readOriginalFullComparedModel } = await import("./freshness-k1-full-prediction-connection.mjs");
  const compared = readOriginalFullComparedModel(handle), root = compared.stateRoot;
  if (!iso(data.generatedAt) || data.generatedAt < compared.completedAt
    || Date.parse(data.generatedAt) - Date.parse(compared.completedAt) > 60000
    || typeof data.stagingDirectory !== "string" || !path.isAbsolute(data.stagingDirectory)
    || path.resolve(data.stagingDirectory) !== data.stagingDirectory || !data.stagingDirectory.startsWith(root + path.sep)) fail();
  clockVector(data.evaluationClocks, 12);
  if (data.evaluationClocks.some(at => at < compared.completedAt || at > data.generatedAt)) fail();
  const { A6_PILOT_SCOPES, isExactA6PilotScope } = await import("../shared/a6PilotScopes.js");
  const { buildPilotEnvironmentAssemblyInputs, registeredSources, sourceForRecord } = await import("./freshness-pilot-environment.mjs");
  const { validatePilotProofSpec } = await import("./freshness-pilot-proof-spec.mjs");
  const { PILOT_GUIDANCE_CONTRACT_VERSION } = await import("./freshness-pilot-bootstrap.mjs");
  const { snapshotRecordJudgeSigningRequest } = await import("./freshness-record-signing-reservation.mjs");
  const { assemblePilotAnchorFromPublishedAttempt } = await import("./freshness-pilot-anchor-build.mjs");
  const proofSpec = validatePilotProofSpec(data.proofSpec), scope = "EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY";
  const recordIds = A6_PILOT_SCOPES[scope].recordIds;
  return withModel(compared.sqlModel.expected, { ...compared.nativeContext, assemblyClocks: data.evaluationClocks }, root, async (ledger, control) => {
    ledger.db.exec("PRAGMA query_only=ON");
    const load = name => import(pathToFileURL(path.join(compared.nativeContext.runtimeRoot, "lib", name)).href);
    const modules = { control, recordControl: await load("record-control.mjs"), exporter: await load("watcher-transport-export.mjs"),
      html: await load("catalog-record-html-proof.mjs"), approvals: await load("official-host-approval-set.mjs"),
      host: await load("host-attestation.mjs"), reconciliation: await load("record-denominator-reconciliation.mjs") };
    const registered = modules.recordControl.readRegisteredCatalogRecordWatchPlan(ledger, { now: new Date(data.generatedAt) });
    // This fixed first-FULL profile has no prior release proof bindings; native closure verifies the matching zero bridge count.
    if (registered.manifest.rawEvidenceBreadth.numerator !== 0 || registered.plan.recordCount !== 341
      || data.guidance?.contractVersion !== PILOT_GUIDANCE_CONTRACT_VERSION
      || registered.manifest.automaticGuidanceControlContractHash !== data.guidance.controlContractHash
      || registered.manifest.automaticGuidanceEnforcementBundleHash !== data.guidance.enforcementBundleHash) fail();
    const plan = registered.plan, records = plan.records.filter(record => recordIds.includes(record.recordId));
    if (records.length !== 2 || !isExactA6PilotScope(scope, plan.records.filter(record => record.transportEligible).map(record => record.recordId))) fail();
    const sources = registeredSources(ledger), sourceByRecord = new Map(records.map(record => [record.surfaceId + "\u0000" + record.recordId, sourceForRecord(sources, record)]));
    const cohortSourceIds = [...new Set([...sourceByRecord.values()].map(source => source.sourceId))].sort();
    if (sources.length !== 2 || cohortSourceIds.length !== 2 || !equal(sources.map(source => source.sourceId), cohortSourceIds)) fail();
    const inputs = buildPilotEnvironmentAssemblyInputs({ ledger, modules, plan, records, cohortSourceIds, sourceByRecord,
      descriptor: { anchors: { stagingDirectory: data.stagingDirectory }, guidance: data.guidance }, proofSpec,
      meteredAttemptId: compared.attemptId, releaseDate: data.generatedAt.slice(0, 10) });
    const requests = [], promises = [], holdCode = "K1_FULL_UNSIGNED_ASSEMBLY_TEST_HELD";
    const signRecordJudge = request => {
      const pending = (async () => { requests.push(snapshotRecordJudgeSigningRequest(request));
        throw Object.assign(new Error(holdCode), { code: holdCode }); })();
      promises.push(pending); return pending;
    };
    let held = false, settled;
    try {
      await assemblePilotAnchorFromPublishedAttempt({ ...inputs, appSnapshotCommit: compared.appSnapshotCommit,
        generatedAt: data.generatedAt, signRecordJudge });
    } catch (error) { if (error.code !== holdCode) throw error; held = true; }
    finally { settled = await Promise.allSettled(promises); }
    if (!held || requests.length !== 2 || settled.length !== 2 || settled.some(result => result.status !== "rejected" || result.reason?.code !== holdCode)) fail();
    requests.sort((a, b) => a.index - b.index);
    const bridgeHash = hash(JSON.stringify(requests[0].bridge.document));
    if (!equal(requests.map(request => request.index), [0, 1])
      || !equal(requests.map(request => request.binding.recordId).sort(), [...recordIds].sort())
      || requests.some(request => request.binding.surfaceId !== "REWARDS_CATALOG" || request.recordContractHash !== plan.recordContractHash
        || request.approvedAt !== data.generatedAt || hash(JSON.stringify(request.bridge.document)) !== bridgeHash
        || request.resolution.errors.length || request.resolution.warnings.length
        || request.resolution.resolvedAssertions !== request.binding.assertions.length
        || request.binding.sources.length !== 1 || !cohortSourceIds.includes(request.binding.sources[0].sourceId))) fail();
    return { type: "ORIGINAL_FULL_CONDITIONAL_UNSIGNED_ASSEMBLY_HELD_TEST_ONLY", attemptId: compared.attemptId,
      nativeAssemblyReached: true, unsignedBindings: 2, recordIds: [...recordIds].sort(), unsignedBridgeHash: bridgeHash,
      evaluationClockInputs: 12, heldBeforeSigningReservation: true, signingReservations: 0, signatures: 0, releaseWritten: false,
      completeSqlAndFiles: false, inputOwnerProvenanceQualified: false, ownerContinuationAllowed: false, captureAllowed: false };
  });
}

/** Fixed zero-clock read of the compared prediction through the existing capture normalizer. */
export async function normalizeOriginalFullComparedCapture(options) {
  if (arguments.length !== 1) fail();
  const { handle, data } = parameters(options, "comparison", ["result", "latestBefore"]);
  if (Object.hasOwn(data, "runtimeRootHash")) fail();
  const { readOriginalFullComparedModel } = await import("./freshness-k1-full-prediction-connection.mjs");
  const compared = readOriginalFullComparedModel(handle);
  const { normalizePilotCaptureResult } = await import("./freshness-pilot-environment.mjs");
  return withModel(compared.sqlModel.expected, compared.nativeContext, compared.stateRoot, ledger => {
    ledger.db.exec("PRAGMA query_only=ON");
    const captureResult = normalizePilotCaptureResult(data.result, { ledger, latestBefore: data.latestBefore });
    if (captureResult.status !== 0 || captureResult.runtimeExitCode !== 4
      || !captureResult.proof || captureResult.proofError || captureResult.timedOut) fail();
    return { captureResult };
  });
}
/** Fixed custody around the normal renewal closure; no caller SQL or callback is accepted. */
export async function runOriginalFullComparedRenewalAssembly(options) {
  if (arguments.length !== 1 || !options || typeof options !== "object" || types.isProxy(options)
    || Object.getPrototypeOf(options) !== Object.prototype) fail();
  const descriptors = Object.getOwnPropertyDescriptors(options);
  if (!equal(Reflect.ownKeys(descriptors).sort(), ["comparison", "evaluationClocks", "generatedAt", "ticket"])
    || Object.values(descriptors).some(item => !item.enumerable || !Object.hasOwn(item, "value"))) fail();
  const comparison = descriptors.comparison.value, ticket = descriptors.ticket.value;
  const data = copy({ generatedAt: descriptors.generatedAt.value, evaluationClocks: descriptors.evaluationClocks.value });
  const { readOriginalFullComparedModel } = await import("./freshness-k1-full-prediction-connection.mjs");
  const compared = readOriginalFullComparedModel(comparison);
  if (!iso(data.generatedAt) || data.generatedAt < compared.completedAt
    || Date.parse(data.generatedAt) - Date.parse(compared.completedAt) > 60000) fail();
  const { readOriginalFullRenewalEvaluationCount } = await import("./freshness-pilot-anchor-renewal.mjs");
  clockVector(data.evaluationClocks, readOriginalFullRenewalEvaluationCount(ticket, comparison));
  if (data.evaluationClocks.some(at => at < compared.completedAt || at > data.generatedAt)) fail();
  const { consumeOriginalFullRenewalTicket } = await import("./freshness-pilot-anchor-renewal.mjs");
  const result = await withModel(compared.sqlModel.expected, { ...compared.nativeContext, assemblyClocks: data.evaluationClocks },
    compared.stateRoot, async ledger => {
      ledger.db.exec("PRAGMA query_only=ON");
      return consumeOriginalFullRenewalTicket({ ticket, comparison, ledger });
    });
  // A brand exists only after SQL/runtime verification and scratch cleanup have completed.
  normalRenewalResults.set(result, comparison);
  return result;
}
/** Association only; a clone or caller-shaped diagnostic never proves the fixed operation completed. */
export function assertOriginalFullNormalRenewalResult(result, comparison) {
  if (!normalRenewalResults.has(result) || normalRenewalResults.get(result) !== comparison) fail();
}
