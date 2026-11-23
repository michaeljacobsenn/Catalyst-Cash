// Read-only original first-FULL TEST witness verification using the pinned native verifiers.
// Caller-owned before/trace/provider/trust bindings still require the private owner connection; this returns no authority.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {pathToFileURL} from "node:url";
import {copyOriginalFullSqlModelData as copy} from "./freshness-k1-full-sql-tail.mjs";
import { inspectOriginalFullHttpsInputTrace } from "./freshness-k1-original-full-input-contract.mjs";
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
function readAbsolute(file,maximum=8*1024*1024){
  if(typeof file!=="string"||!path.isAbsolute(file)||path.resolve(file)!==file)refuse();
  return read(canonicalRoot(path.dirname(file)),path.basename(file),maximum);
}
const eventFromRow = row => ({ eventId: row.event_id, category: row.category, severity: row.severity, sourceId: row.source_id,
  factId: row.fact_id, surfaceId: row.surface_id, attemptId: row.attempt_id, observationHash: row.observation_hash,
  acceptedHashAtCreation: row.accepted_hash_at_creation, status: row.status, payload: JSON.parse(row.payload_json),
  occurrences: row.occurrences, createdAt: row.created_at, updatedAt: row.updated_at, leaseOwner: row.lease_owner,
  leaseUntil: row.lease_until, disposition: row.disposition });
/** Native receipt/capture/signature/content derivation, no target SQL or published artifacts read. */
export async function verifyOriginalFullObservedWitnesses(options){
  if(arguments.length!==1)refuse();return verifyFullObservedWitnesses(options,false);
}
/** Retained replay mechanics only; original first-FULL profile remains exactly three UUIDs. */
export async function verifyOriginalRetainedFullObservedWitnesses(options){
  if(arguments.length!==1)refuse();return verifyFullObservedWitnesses(options,true);
}
async function verifyFullObservedWitnesses(options,retained){
  const input=copy(options),runtimeRootHash=Object.hasOwn(input,"runtimeRootHash")?input.runtimeRootHash:PINS.runtime;
  if(typeof runtimeRootHash!=="string"||!/^[a-f0-9]{64}$/.test(runtimeRootHash))refuse();
  const fields="attemptId,before,completedAt,gatewayWitnessRoot,governedBundleRoot,governedReceiptPath,officialHostTrustPolicy,provider,runtimeRoot,stateRoot,trace,watcherTransportTrustPolicy,witnessRoot".split(",");
  if(Object.hasOwn(input,"runtimeRootHash"))fields.push("runtimeRootHash");
  if(retained){fields.push("maxBundleAgeSeconds");if(!Number.isSafeInteger(input.maxBundleAgeSeconds)||input.maxBundleAgeSeconds<1||input.maxBundleAgeSeconds>604800)refuse();}
  const expectedAppCommit = Object.hasOwn(input, "expectedAppCommit")
    ? input.expectedAppCommit : "9c344bf93cc6e9bd0c1e6bf2f7045dce48d576c8";
  if (Object.hasOwn(input, "expectedAppCommit")) fields.push("expectedAppCommit");
  if (typeof expectedAppCommit !== "string" || !/^[a-f0-9]{40}$/.test(expectedAppCommit)) refuse();
  if(Object.keys(input).sort().join()!==fields.sort().join())refuse();
  const runtimeRoot=canonicalRoot(input.runtimeRoot),stateRoot=canonicalRoot(input.witnessRoot),packetRoot=canonicalRoot(input.gatewayWitnessRoot);
  if(typeof input.stateRoot!=="string"||!path.isAbsolute(input.stateRoot)||path.resolve(input.stateRoot)!==input.stateRoot)refuse();
  const frame={trace:input.trace,completedAt:input.completedAt};instant(frame.completedAt);
  const finiteHttpsProvider = input.provider?.kind === "ORIGINAL_FINITE_HTTPS_PREWRITE_INPUTS";
  const httpsProvider = finiteHttpsProvider || input.provider?.kind === "ORIGINAL_HTTPS_PREWRITE_INPUTS";
  const expectedCacheOutcome = finiteHttpsProvider ? "MISS_UNCACHEABLE" : "MISS_UNSTORED";
  let pageTable = null, httpsProfile = null;
  if (httpsProvider) {
    if (Object.keys(input.provider).sort().join() !== "inputTrace,kind,prefix") refuse();
  } else {
  if(!input.provider||Object.keys(input.provider).sort().join()!=="pageTablePath,pageTableSha256,sourceFile"||typeof input.provider.pageTableSha256!=="string"
    ||!/^[a-f0-9]{64}$/.test(input.provider.pageTableSha256))refuse();
  const providerBytes=readAbsolute(input.provider.sourceFile,16384),pageBytes=readAbsolute(input.provider.pageTablePath,16384);
  if(sha(providerBytes)!==PINS.provider||sha(pageBytes)!==input.provider.pageTableSha256)refuse();
  pageTable=JSON.parse(pageBytes);
  if(Object.keys(pageTable).length!==2||Object.values(pageTable).some(v=>!v||Object.keys(v).join()!=="file"||typeof v.file!=="string"))refuse();
  }
  const verifierBytes = read(runtimeRoot, "lib/runtime-package-integrity.mjs");
  if (sha(verifierBytes) !== PINS.verifier) refuse();
  const integrity = await import(pathToFileURL(path.join(runtimeRoot, "lib/runtime-package-integrity.mjs")).href);
  if (integrity.verifyRuntimePackageIntegrity({ root: runtimeRoot }).rootHash !== runtimeRootHash) refuse();
  const transport = await import(pathToFileURL(path.join(runtimeRoot, "lib/watcher-transport-provenance.mjs")).href);
  const capture = await import(pathToFileURL(path.join(runtimeRoot, "lib/capture-integrity.mjs")).href);
  const content = await import(pathToFileURL(path.join(runtimeRoot, "lib/content.mjs")).href);
  const canonical = transport.canonicalWatcherTransportJson, hashJson = transport.watcherTransportHashJson;
  const trustStore = transport.loadWatcherTransportTrustStore({ stateRoot,
    trustPolicy: input.watcherTransportTrustPolicy });
  const meta = Object.fromEntries(beforeRows(input.before, "schema_meta").map(row => [row.key, row.value]));
  const sources = beforeRows(input.before, "sources");
  const calls = frame.trace.filter(row => row.method === "recordObservation");
  const start = frame.trace.find(row => row.method === "beginAttempt");
  if (sources.length !== 2 || calls.length !== 2 || start.uuids.length !== 1 || start.clocks.length !== 1) refuse();
  const attemptId = "full-" + start.uuids[0], startedAt = start.clocks[0];
  const expectedAttempt = { attemptId, runKind: "FULL", epoch: startedAt.slice(0, 10), startedAt,
    registryHash: meta.registry_hash, surfaceHash: meta.surface_hash, registrySourceCount: 2, scopedSourceCount: 2 };
  if (canonical(start.returned) !== canonical(expectedAttempt) || attemptId !== input.attemptId
    || !same(start.arguments[0].sourceIds, sources.map(row => row.source_id))) refuse();
  if (httpsProvider) {
    const replay = inspectOriginalFullHttpsInputTrace({ inputTrace: input.provider.inputTrace, prefix: input.provider.prefix,
      trace: frame.trace, attemptId, stateRoot: input.stateRoot, terminal: !retained, starts: null,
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
      || call.clocks.length !== 1 || (retained ? ![2,3].includes(call.uuids.length) : call.uuids.length !== 3) || !call.completed) refuse();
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
    if (httpsProvider) {
      const response = httpsProfile.records.find(record => record.sourceId === row.source_id);
      if (!response || response.requestedUrl !== url || response.rawFinalUrl !== receipt.finalUrl
        || receipt.requestedUrl !== url || receipt.httpStatus !== 200
        || canonical(receipt.transportMetadata) !== canonical({ attempts: 1, cacheOutcome: expectedCacheOutcome, conditionalRequest: false,
          retryCount: 0, retryDelayMs: 0, retryEvents: [], revalidationStatus: null })
        || response.rawBodyHash !== verified.raw.contentHash || response.rawBodyByteLength !== verified.raw.byteLength
        || response.headers["content-type"] !== receipt.mediaType
        || !same(response.rawRedirectHosts.map(host => host.replace(/^www\./, "")), receipt.redirectHosts)) refuse();
    } else {
      // The legacy pinned closed TEST provider proves exact file bytes and absence of raw validators.
      const response = pageTable[url];
      if (!response || Object.keys(response).join() !== "file" || typeof response.file !== "string" || receipt.requestedUrl !== url || receipt.finalUrl !== url || receipt.httpStatus !== 200) refuse();
      const providerBody = readAbsolute(response.file, 2 * 1024 * 1024);
      if (!providerBody.equals(verified.raw.bytes)) refuse();
    }
    receipts.push(receipt);
    for (const object of [verified.raw, verified.extract, verified.receiptObject]) {
      const bytes = object.bytes;
      if (!Buffer.isBuffer(bytes) || sha(bytes) !== object.objectHash || object.contentHash !== object.objectHash || bytes.length !== object.byteLength) refuse();
      objectData.set(object.objectHash, { contentHash: object.contentHash, bytesBase64: bytes.toString("base64") });
    }
    const redirects = httpsProvider ? [...httpsProfile.records.find(record => record.sourceId === row.source_id).rawRedirectHosts] : [new URL(url).hostname];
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
  const authentication=await import(pathToFileURL(path.join(runtimeRoot,"lib/official-host-role-auth.mjs")).href);
  const officialTrust=authentication.loadOfficialHostTrustStore({stateRoot,trustPolicy:{...input.officialHostTrustPolicy}});
  const captures=capture;
  const registered = beforeRows(input.before, "verified_packets"), events = beforeRows(input.before, "events");
  const references = beforeRows(input.before, "verified_packet_evidence"), objects = beforeRows(input.before, "capture_objects");
  const packetRows=registered.filter(r=>["HOST_ATTESTATION","HOST_APPROVAL"].includes(r.packet_type));
  if(packetRows.length!==4)refuse();
  const packets=packetRows.map(row=>{
    const relative=path.relative(input.stateRoot,row.packet_path);
    if(!relative.startsWith("gateway/")||path.isAbsolute(relative)||relative.split(path.sep).includes(".."))refuse();
    const body=read(packetRoot,relative,256*1024);
    if(sha(body)!==row.packet_hash||body.length!==row.byte_length)refuse();
    return {entry:{sha256:row.packet_hash,eventId:row.event_id,packetType:row.packet_type},row,packet:JSON.parse(body)};
  });
  if (new Set(packets.map(item => item.entry.sha256)).size !== 4) refuse();
  const pairs = [], captureObjects = new Set();
  for (const reviewer of packets.filter(item => item.entry.packetType === "HOST_ATTESTATION")) {
    const approvals = packets.filter(item => item.entry.packetType === "HOST_APPROVAL" && item.entry.eventId === reviewer.entry.eventId);
    const eventRows = events.filter(row => row.event_id === reviewer.entry.eventId);
    if (approvals.length !== 1 || eventRows.length !== 1) refuse();
    const approval = approvals[0], event = eventFromRow(eventRows[0]);
    if (event.category !== "OFFICIAL_HOST_ATTESTATION" || event.status !== "ACKNOWLEDGED"
      || Object.keys(reviewer.packet).sort().join() !== "candidateReceiptHash,decision,eventId,eventScope,evidenceHash,generatedAt,hostname,manifestReceiptHash,packetType,redirectChainHash,reviewer,reviewerAuth,schemaVersion,sourceId,sourceRegistryHash"
      || reviewer.packet.schemaVersion !== 3 || reviewer.packet.packetType !== "HOST_ATTESTATION") refuse();
    for (const item of [reviewer, approval]) if (item.packet.sourceId !== event.sourceId || item.packet.eventId !== event.eventId
      || item.packet.decision !== item.row.decision) refuse();
    if (reviewer.row.actor !== reviewer.packet.reviewer || approval.row.actor !== approval.packet.approver
      || approval.row.disposition !== approval.packet.disposition || approval.row.resolution_code !== approval.packet.resolutionCode) refuse();
    const review = authentication.verifyOfficialHostReviewerAuthentication({ packet: reviewer.packet, event, trustStore:officialTrust, verificationTime: null });
    const judge = authentication.verifyOfficialHostJudgeAuthentication({ approval: approval.packet, event, reviewerPacket: reviewer.packet,
      reviewerPacketHash: reviewer.entry.sha256, trustStore:officialTrust, verificationTime: null });
    for (const item of [reviewer, approval]) {
      const evidence = references.filter(row => row.packet_hash === item.entry.sha256);
      if (evidence.length !== 3 || new Set(evidence.map(row => row.evidence_hash)).size !== 3) refuse();
      for (const reference of evidence) {
        const matching = objects.filter(row => row.object_hash === reference.evidence_hash);
        if (reference.evidence_kind !== "CAPTURE_OBJECT" || matching.length !== 1) refuse();
        const object = matching[0], verified = captures.verifyCaptureReference(stateRoot, {
          contentHash: object.content_hash, objectHash: object.object_hash, byteLength: object.byte_length });
        if (path.relative(stateRoot, verified.path) !== object.relative_path) refuse();
        captureObjects.add(object.object_hash);
      }
    }
    pairs.push(Object.freeze({ eventId: event.eventId, sourceId: event.sourceId, hostname: reviewer.packet.hostname,
      reviewerPacketHash: reviewer.entry.sha256, approvalPacketHash: approval.entry.sha256,
      reviewerKeyFingerprint: review.keyFingerprint, approverKeyFingerprint: judge.keyFingerprint,
      eventScopeHash: review.eventScopeHash, referencesVerifiedPerPacket: 3 }));
  }
  if (pairs.length !== 2 || new Set(pairs.map(pair => pair.sourceId)).size !== 2 || captureObjects.size !== 6) refuse();
  if(pairs.some(pair=>!sources.some(s=>s.source_id===pair.sourceId)))refuse();
  const governed=await import(pathToFileURL(path.join(runtimeRoot,"lib/governed-release.mjs")).href);
  const surfaceCalls=frame.trace.filter(r=>r.method==="recordSurfaceCheckpoint");if(surfaceCalls.length!==2)refuse();
  const release=governed.readGovernedReleaseBundle({bundleRoot:canonicalRoot(input.governedBundleRoot),bindingReceiptPath:input.governedReceiptPath,
    expectedAppCommit,maxBundleAgeMs:retained?input.maxBundleAgeSeconds*1000:600000,trustedNow:new Date(surfaceCalls[0].arguments[1].completedAt)});
  const bindings={releaseId:"id",appSnapshotCommit:"app_commit",promotionManifestCanonicalHash:"promotion_manifest_canonical_hash",promotedManifestBytesHash:"promoted_manifest_bytes_hash",
    contractCanonicalHash:"contract_canonical_hash",contractBytesHash:"contract_bytes_hash",censusCanonicalHash:"census_canonical_hash",censusBytesHash:"census_bytes_hash",
    compactCensusProjectionCanonicalHash:"compact_projection_canonical_hash",compactCensusProjectionBytesHash:"compact_projection_bytes_hash",compactCensusReceiptCanonicalHash:"compact_receipt_canonical_hash",compactCensusReceiptBytesHash:"compact_receipt_bytes_hash",
    coverageExportCanonicalHash:"coverage_export_canonical_hash",coverageExportBytesHash:"coverage_export_bytes_hash",ledgerResolutionCanonicalHash:"ledger_resolution_canonical_hash",ledgerResolutionBytesHash:"ledger_resolution_bytes_hash",
    adapterResolutionCanonicalHash:"adapter_resolution_canonical_hash",adapterResolutionBytesHash:"adapter_resolution_bytes_hash",bundleCanonicalHash:"bundle_canonical_hash",bundleManifestBytesHash:"manifest_bytes_hash",
    artifactIndexCanonicalHash:"artifact_index_canonical_hash",releaseBindingReceiptCanonicalHash:"binding_receipt_canonical_hash",artifactCount:"artifact_count",componentCount:"component_count",generatedAt:"generated_at",checkedAt:"checked_at",verifiedAt:"verified_at",
    graphInventoryCount:"graph_inventory_count",graphInventoryHash:"graph_inventory_hash",graphReachabilityHash:"graph_reachability_hash",coverageUnitCount:"coverage_unit_count",coverageUnitHash:"coverage_unit_hash",factUnitCount:"fact_unit_count",factUnitHash:"fact_unit_hash",assetUnitCount:"asset_unit_count",assetUnitHash:"asset_unit_hash",surfaceCount:"surface_count",status:"status"};
  for(const [key,suffix]of Object.entries(bindings))if(String(release[key])!==meta["governed_release_"+suffix])refuse();
  if(release.current!==false||release.surfaces.length!==2||release.surfaceCount!==2||!same((httpsProvider?httpsProfile.records.map(record=>record.requestedUrl):Object.keys(pageTable)).sort(),sources.map(s=>JSON.parse(s.registry_json).urls[0].url).sort())||objectData.size!==6)refuse();
  if((!httpsProvider&&(sha(readAbsolute(input.provider.sourceFile,16384))!==PINS.provider||sha(readAbsolute(input.provider.pageTablePath,16384))!==input.provider.pageTableSha256))
    ||integrity.verifyRuntimePackageIntegrity({root:runtimeRoot}).rootHash!==runtimeRootHash)refuse();
  return frozen({type:"ORIGINAL_FULL_NATIVE_WITNESS_DERIVATION_TEST_ONLY",verified:{type:"ORIGINAL_FULL_VERIFIED_RECEIPT_INPUTS_TEST_ONLY",runtimeRootHash,attempt:expectedAttempt,observations},
    receipts,objects:[...objectData.values()],release,hostPackets:{pairs,packetsVerified:4,uniqueCaptureObjectsVerified:6},
    providerProfile:httpsProvider?httpsProfile:{sourceSha256:PINS.provider,headers:{"content-type":"text/html; charset=utf-8"},fileOnlyUrls:Object.keys(pageTable)},
    completeSqlAndFiles:false,inputOwnerProvenanceQualified:false,currentSourceEligibilityQualified:false,ownerContinuationAllowed:false,executionAuthority:false,captureAllowed:false,counted:false});
}
