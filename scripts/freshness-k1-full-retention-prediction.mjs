// Conservative first-FULL TEST retention prediction. No deletion allowance or execution authority.
import crypto from "node:crypto";
import path from "node:path";
import { copyOriginalFullInputData, parseOriginalFullInput } from "./freshness-k1-original-full-input-contract.mjs";
import {copyOriginalFullSqlModelData} from "./freshness-k1-full-sql-tail.mjs";
const fail = () => { throw new Error("K1_FULL_FRESH_RETENTION_PREDICTION_REFUSED"); };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const sha = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const DAY = 86400000, SAFE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/;
const METADATA = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}\.[a-f0-9]{64}\.json$/;
const GATEWAY = ["verified", "verified-control", "proposals", "verified-host-attestations", "verified-host-approvals", "verified-host-approval-sets", "verified-research"];
const models = new WeakSet();
const freeze = value => { if (value && typeof value === "object") { Object.values(value).forEach(freeze); Object.freeze(value); } return value; };
function quota(total, input) {
  const status = total > input.hardQuotaBytes ? "HARD_EXCEEDED" : total > input.softQuotaBytes ? "SOFT_EXCEEDED" : "WITHIN_LIMIT";
  return { status, softQuotaBytes: input.softQuotaBytes, hardQuotaBytes: input.hardQuotaBytes,
    overageBytes: Math.max(0, total - (status === "HARD_EXCEEDED" ? input.hardQuotaBytes : input.softQuotaBytes)) };
}
/** Inputs come from the future private owned before/retention boundary; expected pins must be derived from predicted SQL. */
export function predictOriginalFullFreshRetention(options) {
  if (arguments.length !== 1 || !options || Object.keys(options).sort().join() !== "captureInput,expectedPins,inventory,metadata,operationalInput,stateRoot") fail();
  return predictFreshRetention(options, null);
}
/** Closed zero-deletion SCOPED variant; the private caller supplies its already-qualified immutable FULL pointer. */
export function predictOriginalScopedFreshRetention(options) {
  if (arguments.length !== 1) fail();
  return predictWithPriorPointer(options,false);
}
/** Retained finite native state uses the existing 2 MiB SQL-model data bound, with identical
 * inventory, freshness, pin, no-deletion and quota rules. It grants no filesystem allowance. */
export function predictOriginalRetainedFreshRetention(options){
  if(arguments.length!==1)fail();return predictWithPriorPointer(options,true);
}
function predictWithPriorPointer(options,retained){
  const input=(retained?copyOriginalFullSqlModelData:copyOriginalFullInputData)(options);
  if (!input || Object.keys(input).sort().join() !== "captureInput,expectedPins,inventory,metadata,operationalInput,priorLatestText,stateRoot") fail();
  const { priorLatestText, ...body } = input;
  if (typeof priorLatestText !== "string") fail();
  return predictFreshRetention(body, priorLatestText,retained);
}
function predictFreshRetention(options, priorLatestText,retained=false) {
  const input=(retained?copyOriginalFullSqlModelData:copyOriginalFullInputData)(options),root=input.stateRoot;
  const capture = parseOriginalFullInput("retention-capture-input", input.captureInput);
  const operational = parseOriginalFullInput("retention-operational-input", input.operationalInput);
  if (typeof root !== "string" || !path.isAbsolute(root) || path.resolve(root) !== root || capture.stateRoot !== root || operational.stateRoot !== root
    || !Number.isSafeInteger(capture.nowMs) || !Number.isSafeInteger(operational.nowMs) || operational.nowMs < capture.nowMs
    || capture.captureRetentionDays !== 45 || operational.attemptRetentionDays !== 400 || operational.diagnosticRetentionDays !== 90
    || operational.inflightRetentionDays !== 7 || operational.gatewayRetentionDays !== 400 || operational.rollbackRetentionDays !== 90
    || capture.softQuotaBytes !== 2 * 1024 ** 3 || capture.hardQuotaBytes !== 4 * 1024 ** 3
    || operational.softQuotaBytes !== 1024 ** 3 || operational.hardQuotaBytes !== 2 * 1024 ** 3
    || !same(capture.pins, input.expectedPins) || !same(operational.pins, input.expectedPins)
    || !Array.isArray(operational.activeAttemptIds) || operational.activeAttemptIds.length !== 1 || !SAFE.test(operational.activeAttemptIds[0])) fail();
  if (!Array.isArray(input.inventory) || input.inventory.length > 2048 || !Array.isArray(input.metadata)) fail();
  const entries = new Map();
  for (const row of input.inventory) {
    if (!Array.isArray(row) || row.length !== 2 || typeof row[0] !== "string" || path.resolve(row[0]) !== row[0]
      || row[0] !== root && !row[0].startsWith(root + path.sep) || entries.has(row[0])) fail();
    const entry = row[1], keys = Object.keys(entry).sort().join();
    if (!["directory", "file"].includes(entry.kind) || keys !== (entry.kind === "file" ? "identity,kind,sha256" : "identity,kind")
      || !Array.isArray(entry.identity) || entry.identity.length !== 8 || entry.identity.some(v => typeof v !== "string" || !/^[0-9]{1,30}$/.test(v))
      || BigInt(entry.identity[3]) & 0o022n || (BigInt(entry.identity[3]) & 0o170000n) !== (entry.kind === "file" ? 0o100000n : 0o040000n)
      || entry.kind === "file" && (entry.identity[4] !== "1" || !/^[a-f0-9]{64}$/.test(entry.sha256))) fail();
    entries.set(row[0], entry);
  }
  if (entries.get(root)?.kind !== "directory") fail();
  const allFileBytes = [...entries.values()].filter(entry => entry.kind === "file").reduce((sum, entry) => sum + BigInt(entry.identity[5]), 0n);
  if (allFileBytes > 256n * 1024n * 1024n) fail();
  const uid = entries.get(root).identity[2];
  for (const [file, entry] of entries) if (entry.identity[2] !== uid || file !== root && entries.get(path.dirname(file))?.kind !== "directory") fail();
  for (const directory of ["untrusted", "untrusted/attempts", "untrusted/objects", "artifacts", "artifacts/attempts", "artifacts/diagnostics", "artifacts/inflight", "gateway", ...GATEWAY.map(name => "gateway/" + name), "rollback"])
    if (entries.has(path.join(root, directory)) && entries.get(path.join(root, directory)).kind !== "directory") fail();
  if (entries.get(path.join(root, "catalog-control.sqlite"))?.kind !== "file" || entries.has(path.join(root, "catalog-control.sqlite-journal"))
    || entries.has(path.join(root, "catalog-control.sqlite-wal")) !== entries.has(path.join(root, "catalog-control.sqlite-shm"))) fail();
  for (const suffix of ["-wal", "-shm"]) if (entries.has(path.join(root, "catalog-control.sqlite" + suffix)) && entries.get(path.join(root, "catalog-control.sqlite" + suffix)).kind !== "file") fail();
  if (entries.get(path.join(root, "artifacts/inflight", operational.activeAttemptIds[0]))?.kind !== "directory") fail();
  const latestPath = path.join(root, "artifacts/latest-complete.json");
  let latestAttempt = null;
  if (priorLatestText === null) { if (entries.has(latestPath)) fail(); } // First FULL remains unchanged.
  else {
    const entry = entries.get(latestPath), value = JSON.parse(priorLatestText);
    if (!entry || entry.kind !== "file" || entry.sha256 !== sha(priorLatestText) || entry.identity[5] !== String(Buffer.byteLength(priorLatestText))
      || Object.keys(value).sort().join() !== "artifactManifestHash,artifactPath,attemptId,completedAt,epoch,registryHash,schemaVersion,surfaceHash"
      || value.schemaVersion !== 1 || typeof value.attemptId !== "string" || !/^full-[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(value.attemptId)
      || typeof value.completedAt !== "string" || !Number.isFinite(Date.parse(value.completedAt)) || new Date(value.completedAt).toISOString() !== value.completedAt
      || value.completedAt.slice(0, 10) !== value.epoch || Date.parse(value.completedAt) > capture.nowMs
      || value.artifactPath !== path.join(root, "artifacts/attempts", value.attemptId) || entries.get(value.artifactPath)?.kind !== "directory"
      || [value.artifactManifestHash,value.registryHash,value.surfaceHash].some(v => typeof v !== "string" || !/^[a-f0-9]{64}$/.test(v))) fail();
    latestAttempt = value.attemptId;
  }
  const children = directory => [...entries].filter(([file]) => path.dirname(file) === directory);
  const below = (file, directory) => file.startsWith(directory + path.sep);
  const usage = directory => [...entries].filter(([file, entry]) => entry.kind === "file" && below(file, directory)).reduce((sum, [, entry]) => sum + Number(entry.identity[5]), 0);
  const fresh = (file, now, days) => { if (BigInt(entries.get(file).identity[6]) < BigInt(now - days * DAY) * 1000000n) fail(); };
  const at = relative => path.join(root, relative), pins = input.expectedPins;
  if (!pins || Object.keys(pins).sort().join() !== "artifactPaths,attemptIds,captureMetadataPaths,captureObjectHashes,packetPaths"
    || Object.values(pins).some(value => !Array.isArray(value) || value.some(item => typeof item !== "string"))
    || pins.artifactPaths.length !== 0) fail();
  if (latestAttempt !== null && !pins.attemptIds.includes(latestAttempt)) fail();
  const attempts = new Set(pins.attemptIds), objectPins = new Set(pins.captureObjectHashes), metadataPins = new Set(pins.captureMetadataPaths), packets = new Set(pins.packetPaths);
  if ([...attempts].some(id => !SAFE.test(id)) || [...objectPins].some(hash => !/^[a-f0-9]{64}$/.test(hash))) fail();
  const metadataFiles = new Map();
  for (const item of input.metadata) {
    if (!item || Object.keys(item).sort().join() !== "path,text" || typeof item.path !== "string" || typeof item.text !== "string" || metadataFiles.has(item.path)) fail();
    const entry = entries.get(item.path), bytes = Buffer.from(item.text);
    if (!entry || entry.kind !== "file" || Number(entry.identity[5]) !== bytes.length || entry.sha256 !== sha(bytes)) fail();
    metadataFiles.set(item.path, JSON.parse(item.text));
  }
  let metadataCount = 0;
  for (const [directory, entry] of children(at("untrusted/attempts"))) {
    if (entry.kind !== "directory" || !SAFE.test(path.basename(directory))) fail(); fresh(directory, capture.nowMs, 45);
    for (const [file, metadataEntry] of children(directory)) {
      if (metadataEntry.kind !== "file" || !METADATA.test(path.basename(file)) || Number(metadataEntry.identity[5]) > 4 * 1024 * 1024) fail();
      fresh(file, capture.nowMs, 45); const metadata = metadataFiles.get(file);
      if (!metadata || ![3, 4].includes(metadata.schemaVersion) || !Array.isArray(metadata.captures)) fail();
      for (const item of metadata.captures) if (!item || typeof item.objectHash !== "string" || !/^[a-f0-9]{64}$/.test(item.objectHash)
        || metadata.schemaVersion === 4 && (typeof item.rawObjectHash !== "string" || !/^[a-f0-9]{64}$/.test(item.rawObjectHash)
          || item.receiptObjectHash !== null && (typeof item.receiptObjectHash !== "string" || !/^[a-f0-9]{64}$/.test(item.receiptObjectHash)))) fail();
      metadataCount++;
    }
  }
  if (metadataFiles.size !== metadataCount) fail();
  for (const file of metadataPins) {
    const relative = path.relative(at("untrusted/attempts"), file).split(path.sep);
    if (relative.length !== 2 || !SAFE.test(relative[0]) || !METADATA.test(relative[1]) || !metadataFiles.has(file)) fail();
  }
  for (const [file, entry] of children(at("untrusted/objects"))) {
    if (entry.kind !== "file" || !/^[a-f0-9]{64}\.gz$/.test(path.basename(file))) fail(); fresh(file, capture.nowMs, 45);
  }
  for (const hash of objectPins) if (entries.get(at("untrusted/objects/" + hash + ".gz"))?.kind !== "file") fail();
  for (const [name, days] of [["attempts", 400], ["diagnostics", 90], ["inflight", 7]]) {
    for (const [directory, entry] of children(at("artifacts/" + name))) {
      if (entry.kind !== "directory") fail(); fresh(directory, operational.nowMs, days);
      if (name === "inflight" && path.basename(directory) !== operational.activeAttemptIds[0]) fail();
    }
  }
  for (const id of attempts) if (!["attempts", "diagnostics", "inflight"].some(name => entries.get(at("artifacts/" + name + "/" + id))?.kind === "directory")) fail();
  for (const namespace of GATEWAY) for (const [file, entry] of children(at("gateway/" + namespace))) {
    if (entry.kind !== "file" || !path.basename(file).endsWith(".json") || !SAFE.test(path.basename(file).slice(0, -5))) fail(); fresh(file, operational.nowMs, 400);
  }
  for (const file of packets) if (!GATEWAY.some(namespace => below(file, at("gateway/" + namespace))) || entries.get(file)?.kind !== "file") fail();
  const rollback = children(at("rollback"));
  for (const [file, entry] of rollback) { if (entry.kind !== "file" || !path.basename(file).endsWith(".sqlite")) fail(); fresh(file, operational.nowMs, 90); }
  const captureBytes = { attemptMetadata: usage(at("untrusted/attempts")), captureObjects: usage(at("untrusted/objects")) };
  captureBytes.total = captureBytes.attemptMetadata + captureBytes.captureObjects;
  const operationalBytes = { attemptArtifacts: usage(at("artifacts/attempts")), diagnostics: usage(at("artifacts/diagnostics")),
    inflight: usage(at("artifacts/inflight")), gatewayPackets: GATEWAY.reduce((sum, namespace) => sum + usage(at("gateway/" + namespace)), 0),
    rollbackBundles: usage(at("rollback")), sqlite: ["", "-wal", "-shm"].reduce((sum, suffix) => sum + Number(entries.get(at("catalog-control.sqlite" + suffix))?.identity[5] ?? 0), 0) };
  operationalBytes.total = Object.values(operationalBytes).reduce((sum, value) => sum + value, 0);
  if (![...Object.values(captureBytes), ...Object.values(operationalBytes)].every(Number.isSafeInteger)) fail();
  const expected = { capture: { removedAttempts: 0, removedMetadataFiles: 0, removedObjects: 0,
    retainedPins: { metadataFiles: metadataPins.size, objectHashes: objectPins.size }, missingPins: 0, unsafeEntries: 0, objectPruneDeferred: false, retainedBytes: captureBytes, quota: quota(captureBytes.total, capture) },
    operational: { removedAttempts: 0, removedDiagnostics: 0, removedInflight: 0, removedGatewayPackets: 0, removedRollbackBundles: 0,
      retainedPins: { attemptIds: attempts.size, gatewayPackets: packets.size, rollbackBundles: rollback.length ? 1 : 0 }, missingPins: 0,
      unresolvedInflight: { namespaces: 0, associationInvalid: 0, journalUnreadable: 0, lifecycleInvalid: 0, openRequests: 0, schemaUnsupported: 0 },
      unsafeEntries: 0, pruneDeferred: false, retainedBytes: operationalBytes, quota: quota(operationalBytes.total, operational) } };
  const model = freeze({ type: priorLatestText === null ? "FIRST_FULL_FRESH_RETENTION_PREDICTION_TEST_ONLY" : "SCOPED_FRESH_RETENTION_PREDICTION_CONDITIONAL_ONLY", expected,
    inventorySha256: sha(JSON.stringify(input.inventory)), zeroDeletionPredicted: true, completeSqlAndFiles: false,
    executionAuthority: false, captureAllowed: false, counted: false });
  models.add(model); return model;
}
/** Comparison of the independent prediction still grants no SQLite/file/owner continuation allowance. */
export function compareOriginalFullFreshRetention(model, actual) {
  if (!models.has(model) || !same(model.expected, copyOriginalFullInputData(actual))) fail();
  return Object.freeze({ type: "FIRST_FULL_FRESH_RETENTION_REPORT_MATCH_TEST_ONLY", zeroDeletionPredicted: true,
    completeSqlAndFiles: false, ownerContinuationAllowed: false, executionAuthority: false, counted: false });
}
