// SCOPED signed receipt derivation; no target SQL or target artifact output is an expected-state oracle.
// Caller-owned before/trace/provider/trust bindings still require the private owner connection; this returns no authority.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {pathToFileURL} from "node:url";
import {copyOriginalFullSqlModelData as copy} from "./freshness-k1-full-sql-tail.mjs";
import { inspectOriginalScopedHttpsInputTrace } from "./freshness-k1-original-full-input-contract.mjs";
const sha=bytes=>crypto.createHash("sha256").update(bytes).digest("hex");
const refuse=()=>{throw new Error("K1_FULL_OBSERVED_WITNESS_REFUSED");};
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const frozen=value=>{if(value&&typeof value==="object"){Object.values(value).forEach(frozen);Object.freeze(value);}return value;};
const PINS={runtime:"0064defb59ff94a3c1768bac59cde1f53f08114e1a4660f8c77093b718075d86",verifier:"7332985025c7a528a2c1aa70cdc4927f10a7eabab61560818039c04f4e9e97bd",
  provider:"c0c29c0c92874af5fa5cb9cf991c3f136ee308ea75fd00c0f254a140e38be8e0"};
function canonicalRoot(root) {
  if (typeof root !== "string" || !path.isAbsolute(root) || path.resolve(root) !== root
    || fs.realpathSync(root) !== root || !fs.lstatSync(root).isDirectory()) refuse();
  return root;
}
function read(root, relative, maximum = 8 * 1024 * 1024) {
  if (typeof relative !== "string" || path.isAbsolute(relative) || path.normalize(relative) !== relative
    || relative.split(path.sep).some(part => !part || part === "..")) refuse();
  const file = path.join(root, relative), stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.size > maximum
    || fs.realpathSync(file) !== file) refuse();
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try {
    const opened = fs.fstatSync(fd), bytes = fs.readFileSync(fd), after = fs.lstatSync(file);
    for (const field of ["dev", "ino", "size", "mtimeMs", "ctimeMs", "nlink"])
      if (opened[field] !== stat[field] || after[field] !== stat[field]) refuse();
    if (bytes.length !== stat.size) refuse();
    return bytes;
  } finally { fs.closeSync(fd); }
}
function beforeRows(before, name) {
  const tables = before.tables.filter(table => table.name === name);
  if (tables.length !== 1) refuse();
  const table = tables[0];
  return table.rows.map(([, cells]) => Object.fromEntries(table.columns.map((column, i) => {
    const cell = cells[i]; let value;
    if (cell[0] === "null" && cell.length === 1) value = null;
    else if (cell[0] === "text" && cell.length === 2 && /^(?:[A-F0-9]{2})*$/.test(cell[1])) {
      const bytes = Buffer.from(cell[1], "hex"); value = bytes.toString("utf8");
      if (!Buffer.from(value).equals(bytes)) refuse();
    } else if (cell[0] === "integer" && cell.length === 2 && /^-?(?:0|[1-9][0-9]*)$/.test(cell[1])) {
      value = Number(cell[1]); if (!Number.isSafeInteger(value)) refuse();
    } else refuse();
    return [column.name, value];
  })));
}
function instant(value) {
  const time = Date.parse(value);
  if (!Number.isFinite(time) || new Date(time).toISOString() !== value) refuse();
  return time;
}
function derivedDocument(receipt, source) {
  const url = source.urls[0], raw = receipt.capture, extract = receipt.extraction;
  if (source.urls.length !== 1 || url.role !== "PRIMARY" || receipt.phase !== "FIRST_PASS"
    || receipt.requestedUrl !== new URL(url.url).href || receipt.sourceRole !== url.role
    || extract.selectorRef !== url.selector || extract.derivationStatus !== "EVIDENCE_DEBT"
    || extract.debtReason !== "SURFACE_PARSER_UNAVAILABLE") refuse();
  return { automaticBindingEligible: false, byteLength: extract.byteLength, captureKind: raw.kind,
    contentHash: extract.contentHash, extractAlgorithm: extract.algorithm, extractContractHash: extract.contractHash,
    objectHash: extract.objectHash, phase: "FIRST_PASS", provenanceDebtReason: extract.debtReason,
    rawByteLength: raw.byteLength, rawContentHash: raw.contentHash, rawObjectHash: raw.objectHash,
    receiptByteLength: 0, receiptCanonicalHash: receipt.receiptCanonicalHash, receiptContentHash: "",
    receiptObjectHash: "", receiptSchemaHash: receipt.schemaHash, retrievedAt: receipt.retrievedAt,
    role: "PRIMARY", selectorRef: extract.selectorRef, signerFingerprint: receipt.signer.keyFingerprint,
    trustStoreCanonicalHash: receipt.signer.trustStoreCanonicalHash };
}
import {readOriginalFullRegistrationBaseline} from "./freshness-k1-full-native-views.mjs";
import {types} from "node:util";
const scopedWitnesses=new WeakMap();
/** Verify native signed witness data against a branded independently predicted registration baseline. */
export async function verifyOriginalScopedObservedWitnesses(options){
  if(arguments.length!==1||!options||typeof options!=="object"||types.isProxy(options)||![Object.prototype,null].includes(Object.getPrototypeOf(options)))refuse();
  const descriptors=Object.getOwnPropertyDescriptors(options);
  if(Reflect.ownKeys(descriptors).sort().join()!=="frame,registration"||Object.values(descriptors).some(d=>!d.enumerable||!Object.hasOwn(d,"value")))refuse();
  const registration=descriptors.registration.value,baseline=readOriginalFullRegistrationBaseline(registration),frame=copy(descriptors.frame.value);
  const finiteHttps=baseline.nativeContext.finiteHttps===true;
  const input={before:baseline.expectedSql,stateRoot:baseline.stateRoot,runtimeRoot:baseline.nativeContext.runtimeRoot,
    runtimeRootHash:baseline.nativeContext.runtimeRootHash,watcherTransportTrustPolicy:baseline.nativeContext.policies.watcherTransportTrustPolicy,
    completedAt:frame.completedAt??frame.pausedAt,attemptId:frame.attempt?.attemptId??frame.attemptId,
    provider:{inputTrace:frame.inputTrace,prefix:frame.inputPrefix},terminal:frame.type==="K1_ORIGINAL_SCOPED_OBSERVATION_PRODUCTION"};
  if(!["K1_ORIGINAL_SCOPED_OBSERVATION_PRODUCTION","K1_ORIGINAL_SCOPED_RETENTION_PAUSE_PRODUCTION"].includes(frame.type)
    ||frame.atRestRuntimeRootHash!==input.runtimeRootHash||typeof input.runtimeRootHash!=="string"||!/^[a-f0-9]{64}$/.test(input.runtimeRootHash))refuse();
  const runtimeRoot=canonicalRoot(input.runtimeRoot),runtimeRootHash=input.runtimeRootHash,stateRoot=canonicalRoot(input.stateRoot);
  instant(input.completedAt);frame.completedAt=input.completedAt;
  let httpsProfile;
  const verifierBytes = read(runtimeRoot, "lib/runtime-package-integrity.mjs");
  if (sha(verifierBytes) !== PINS.verifier) refuse();
  const integrity = await import(pathToFileURL(path.join(runtimeRoot, "lib/runtime-package-integrity.mjs")).href);
  if (integrity.verifyRuntimePackageIntegrity({ root: runtimeRoot }).rootHash !== runtimeRootHash) refuse();
  const transport = await import(pathToFileURL(path.join(runtimeRoot, "lib/watcher-transport-provenance.mjs")).href);
  const capture = await import(pathToFileURL(path.join(runtimeRoot, "lib/capture-integrity.mjs")).href);
  const content = await import(pathToFileURL(path.join(runtimeRoot, "lib/content.mjs")).href);
  const canonical = transport.canonicalWatcherTransportJson, hashJson = transport.watcherTransportHashJson;
  const trustStore = transport.loadWatcherTransportTrustStore({ stateRoot,
    trustPolicy: { ...input.watcherTransportTrustPolicy } });
  const meta = Object.fromEntries(beforeRows(input.before, "schema_meta").map(row => [row.key, row.value]));
  const sources = beforeRows(input.before, "sources");
  const calls = frame.trace.filter(row => row.method === "recordObservation");
  const start = frame.trace.find(row => row.method === "beginAttempt");
  if (sources.length !== 2 || calls.length !== 2 || start.uuids.length !== 1 || start.clocks.length !== 1) refuse();
  const attemptId = "scoped-" + start.uuids[0], startedAt = start.clocks[0];
  const expectedAttempt = { attemptId, runKind: "SCOPED", epoch: startedAt.slice(0, 10), startedAt,
    registryHash: meta.registry_hash, surfaceHash: meta.surface_hash, registrySourceCount: 2, scopedSourceCount: 2 };
  if (canonical(start.returned) !== canonical(expectedAttempt) || attemptId !== input.attemptId
    || !same(start.arguments[0].sourceIds, sources.map(row => row.source_id))) refuse();
  {
    const replay = inspectOriginalScopedHttpsInputTrace({ inputTrace: input.provider.inputTrace, prefix: input.provider.prefix,
      trace: frame.trace, attemptId, stateRoot: input.stateRoot, terminal: input.terminal, starts: null,
      bindings: sources.map(row => ({ sourceId: row.source_id, url: JSON.parse(row.registry_json).urls[0].url })) });
    httpsProfile = replay.transportProfile;
  }
  let previousClock = instant(startedAt);
  const observations = [], receipts = [], objectData = new Map();
  for (const [i, call] of calls.entries()) {
    const row = sources[i], source = JSON.parse(row.registry_json), asserted = call.arguments[1];
    if (row.active !== 1 || row.accepted_hash !== null || source.sourceId !== row.source_id
      || hashJson(source) !== row.registry_hash || source.facts.length !== 1 || source.fetchMode !== "HTTP"
      || call.arguments.length !== 2 || call.arguments[0] !== attemptId || asserted.sourceId !== row.source_id
      || call.clocks.length !== 1 || ![2,3].includes(call.uuids.length) || !call.completed) refuse();
    if (call.returned.observationId !== attemptId + ":" + row.source_id || typeof call.returned.captureMetadataHash !== "string") refuse();
    const metadataHash = call.returned.captureMetadataHash;
    const relativePath = "untrusted/attempts/" + attemptId + "/" + row.source_id + "." + metadataHash + ".json";
    const bound = capture.readVerifiedCaptureMetadata(stateRoot, { attemptId, sourceId: row.source_id, metadataHash, relativePath });
    if (bound.metadata.schemaVersion !== 4 || bound.metadata.captures.length !== 1) refuse();
    const document = bound.metadata.captures[0];
    const reference = { contentHash: document.receiptContentHash, objectHash: document.receiptObjectHash, byteLength: document.receiptByteLength };
    const verified = transport.readVerifiedWatcherTransportReceipt({ stateRoot, receiptReference: reference, trustStore,
      runtimePackageRootHash: runtimeRootHash, verificationTime: new Date(call.clocks[0]), expected: {
        attemptId, sourceId: row.source_id, sourceRegistryHash: meta.registry_hash, sourceRegistryEntryHash: row.registry_hash,
        sourceRegistryEntry: source, sourceUrlEntry: source.urls[0], sourceRole: "PRIMARY", phase: "FIRST_PASS",
      } });
    const receipt = verified.receipt, derived = derivedDocument(receipt, source);
    Object.assign(derived, { receiptByteLength: verified.receiptObject.byteLength,
      receiptContentHash: verified.receiptObject.contentHash, receiptObjectHash: verified.receiptObject.objectHash });
    if (canonical(derived) !== canonical(document)) refuse();
    const retrieved = instant(receipt.retrievedAt), observed = instant(asserted.observedAt), clock = instant(call.clocks[0]);
    if (retrieved < previousClock || observed < retrieved || clock < observed || clock > instant(frame.completedAt)) refuse();
    previousClock = clock;
    const observedHash = hashJson([{ role: "PRIMARY", contentType: source.urls[0].contentType, contentHash: verified.extract.contentHash }]);
    const bindings = content.evaluateFactBindings(source, [{ ok: true, role: "PRIMARY",
      contentHash: verified.extract.contentHash, extract: verified.extract.bytes.toString("utf8") }]);
    const status = content.classifyObservation(row.accepted_hash, observedHash);
    const url = source.urls[0].url;
    {
      const response = httpsProfile.records.find(record => record.sourceId === row.source_id);
      if (!response || response.requestedUrl !== url || response.rawFinalUrl !== receipt.finalUrl
        || receipt.requestedUrl !== url || receipt.httpStatus !== 200
        || canonical(receipt.transportMetadata) !== canonical({ attempts: 1, cacheOutcome: finiteHttps?"MISS_UNCACHEABLE":"MISS_UNSTORED", conditionalRequest: false,
          retryCount: 0, retryDelayMs: 0, retryEvents: [], revalidationStatus: null })
        || response.rawBodyHash !== verified.raw.contentHash || response.rawBodyByteLength !== verified.raw.byteLength
        || response.headers["content-type"] !== receipt.mediaType
        || !same(response.rawRedirectHosts.map(host => host.replace(/^www\./, "")), receipt.redirectHosts)) refuse();
    }
    receipts.push(receipt);
    for (const object of [verified.raw, verified.extract, verified.receiptObject]) {
      const bytes = object.bytes;
      if (!Buffer.isBuffer(bytes) || sha(bytes) !== object.objectHash || object.contentHash !== object.objectHash || bytes.length !== object.byteLength) refuse();
      objectData.set(object.objectHash, { contentHash: object.contentHash, bytesBase64: bytes.toString("base64") });
    }
    const redirects = [...httpsProfile.records.find(record => record.sourceId === row.source_id).rawRedirectHosts];
    if (canonical(redirects.map(host => host.replace(/^www\./, ""))) !== canonical(receipt.redirectHosts)) refuse();
    const evidence = { extractHash: observedHash, finalHost: new URL(receipt.finalUrl).hostname.replace(/^www\./, ""),
      httpStatus: receipt.httpStatus, contentType: source.urls[0].contentType, recipeVersion: source.recipe.version,
      redirectHosts: [...redirects], documents: [derived], bindings,
      passes: [{ phase: "FIRST_PASS", retrievedAt: receipt.retrievedAt, observedHash, outcome: "SUCCESS", failures: [] }] };
    const queueItems = [{ category: "WATCHER_MISS", severity: "HIGH", sourceId: row.source_id, factId: null, surfaceId: null,
      payload: { reasonCode: receipt.extraction.debtReason, unavailableReasonCode: null, role: "PRIMARY", phase: "FIRST_PASS",
        receiptCanonicalHash: receipt.receiptCanonicalHash } }];
    const observation = { sourceId: row.source_id, status, observedHash, observedAt: asserted.observedAt, evidence, queueItems };
    if (status !== "NEW_BASELINE" || canonical(observation) !== canonical(asserted)) refuse();
    if (call.returned.captureMetadataHash !== metadataHash || call.returned.observationId !== attemptId + ":" + row.source_id
      || call.returned.captureMetadataPath !== path.join(input.stateRoot, relativePath)) refuse();
    observations.push({ observation, metadataHash, metadataRelativePath: relativePath, ledgerClock: call.clocks[0],
      originalUuids: [...call.uuids], raw: { ...receipt.capture }, extract: { ...receipt.extraction }, receipt: reference,
      extractText: verified.extract.bytes.toString("utf8") });
  }
  if(integrity.verifyRuntimePackageIntegrity({root:runtimeRoot}).rootHash!==runtimeRootHash)refuse();
  const result=frozen({type:"ORIGINAL_SCOPED_NATIVE_WITNESS_DERIVATION_CONDITIONAL_ONLY",verified:{runtimeRootHash,attempt:expectedAttempt,observations},
    ...(finiteHttps?{finiteHttps:true}:{}),receipts,objects:[...objectData.values()],providerProfile:httpsProfile,executionAuthority:false,ownerContinuationAllowed:false,counted:false});
  scopedWitnesses.set(result,{registration,baseline});return result;
}
/** Brand association only; copying a validated public result cannot create a reference input. */
export function readOriginalScopedVerifiedWitnesses(result,registration){
  const stored=scopedWitnesses.get(result);if(arguments.length!==2||!stored||stored.registration!==registration)refuse();return result;
}
