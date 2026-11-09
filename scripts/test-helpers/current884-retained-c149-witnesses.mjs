// Fixed retained C149 TEST evidence verification only; never a production gate or complete SQL/file proof.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { pathToFileURL } from "node:url";
const sha = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const refuse = () => { throw new Error("C149_RETAINED_WITNESS_REFUSED"); };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const frozen = value => {
  if (value && typeof value === "object") { for (const item of Object.values(value)) frozen(item); Object.freeze(value); }
  return value;
};
const PINS = Object.freeze({
  provider: "6004051fc88f6e4d29f24a5310364bb8f8fe092a798919c43049b4e2b4db0c9b",
  diagnostic: "dcca395a692302d1338b02bc06ade908d9aab7606b2371775a29a8ecee968de9",
  manifest: "c2d25fbd64a82db7a1446b984d85dd623a5e41810d9a5c55aa3e136982a46422",
  runtime: "0064defb59ff94a3c1768bac59cde1f53f08114e1a4660f8c77093b718075d86",
  verifier: "7332985025c7a528a2c1aa70cdc4927f10a7eabab61560818039c04f4e9e97bd",
  trust: "eb452582092f86e5bde7ee005bcc039a437a1b61aea7a00acff65ea608319a5b",
});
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
/** Reuses pinned native public verifiers. Fixed historical pins cannot be supplied or overridden by callers. */
export async function verifyRetainedC149Witnesses(options) {
  if (!options || Object.keys(options).sort().join() !== "evidenceRoot,runtimeRoot") refuse();
  const evidenceRoot = canonicalRoot(options.evidenceRoot), runtimeRoot = canonicalRoot(options.runtimeRoot);
  const witnessRoot = canonicalRoot(path.join(evidenceRoot, "C149-public-witnesses-v8"));
  const diagnosticBytes = read(evidenceRoot, "C149-original-full-public-diagnostic-v8.json", 4 * 1024 * 1024);
  const manifestBytes = read(witnessRoot, "MANIFEST.json", 128 * 1024);
  if (sha(diagnosticBytes) !== PINS.diagnostic || sha(manifestBytes) !== PINS.manifest) refuse();
  const providerBytes = read(evidenceRoot, "C151-public-fixed-provider-proof.json", 128 * 1024);
  if (sha(providerBytes) !== PINS.provider) refuse();
  const provider = JSON.parse(providerBytes);
  const value = JSON.parse(diagnosticBytes), diagnostic = value.diagnostic, frame = diagnostic.frame;
  const manifest = JSON.parse(manifestBytes), stateRoot = path.join(witnessRoot, "state");
  if (value.status !== "DIAGNOSTIC_RETAINED_HELD" || !value.ownerClosed || value.sqlAndFilesExact !== false
    || value.executionAuthority !== false || value.captureAllowed !== false || value.counted !== false
    || manifest.executionAuthority !== false || manifest.counted !== false || manifest.entries.length !== 45
    || value.atRestRuntimeRootHash !== PINS.runtime || frame.atRestRuntimeRootHash !== PINS.runtime) refuse();
  const entries = new Map();
  for (const entry of manifest.entries) {
    if (entries.has(entry.path)) refuse();
    const bytes = read(witnessRoot, entry.path);
    if (sha(bytes) !== entry.sha256 || bytes.length !== entry.bytes) refuse();
    const plain = entry.path.endsWith(".gz") ? zlib.gunzipSync(bytes, { maxOutputLength: 8 * 1024 * 1024 }) : bytes;
    if (plain.length !== entry.decompressedBytes || sha(plain) !== entry.decompressedSha256) refuse();
    entries.set(entry.path, entry);
  }
  const verifierBytes = read(runtimeRoot, "lib/runtime-package-integrity.mjs");
  if (sha(verifierBytes) !== PINS.verifier) refuse();
  const integrity = await import(pathToFileURL(path.join(runtimeRoot, "lib/runtime-package-integrity.mjs")).href);
  if (integrity.verifyRuntimePackageIntegrity({ root: runtimeRoot }).rootHash !== PINS.runtime) refuse();
  const transport = await import(pathToFileURL(path.join(runtimeRoot, "lib/watcher-transport-provenance.mjs")).href);
  const capture = await import(pathToFileURL(path.join(runtimeRoot, "lib/capture-integrity.mjs")).href);
  const content = await import(pathToFileURL(path.join(runtimeRoot, "lib/content.mjs")).href);
  const canonical = transport.canonicalWatcherTransportJson, hashJson = transport.watcherTransportHashJson;
  const trustStore = transport.loadWatcherTransportTrustStore({ stateRoot,
    trustPolicy: { trustStorePath: path.join(witnessRoot, "public-trust/watcher-transport.json"), expectedTrustStoreHash: PINS.trust } });
  const meta = Object.fromEntries(beforeRows(diagnostic.logicalBefore, "schema_meta").map(row => [row.key, row.value]));
  const sources = beforeRows(diagnostic.logicalBefore, "sources");
  const calls = frame.trace.filter(row => row.method === "recordObservation");
  const start = frame.trace.find(row => row.method === "beginAttempt");
  if (sources.length !== 2 || calls.length !== 2 || start.uuids.length !== 1 || start.clocks.length !== 1) refuse();
  const attemptId = "full-" + start.uuids[0], startedAt = start.clocks[0];
  const expectedAttempt = { attemptId, runKind: "FULL", epoch: startedAt.slice(0, 10), startedAt,
    registryHash: meta.registry_hash, surfaceHash: meta.surface_hash, registrySourceCount: 2, scopedSourceCount: 2 };
  if (canonical(start.returned) !== canonical(expectedAttempt) || attemptId !== value.attemptId
    || manifest.attemptId !== attemptId || !same(start.arguments[0].sourceIds, sources.map(row => row.source_id))) refuse();
  let previousClock = instant(startedAt);
  const observations = [];
  for (const [i, call] of calls.entries()) {
    const row = sources[i], source = JSON.parse(row.registry_json), asserted = call.arguments[1];
    if (row.active !== 1 || row.accepted_hash !== null || source.sourceId !== row.source_id
      || hashJson(source) !== row.registry_hash || source.facts.length !== 1 || source.fetchMode !== "HTTP"
      || call.arguments.length !== 2 || call.arguments[0] !== attemptId || asserted.sourceId !== row.source_id
      || call.clocks.length !== 1 || call.uuids.length !== 3 || !call.completed) refuse();
    const metadataEntries = manifest.entries.filter(entry => entry.path.startsWith("state/untrusted/attempts/" + attemptId + "/" + row.source_id + "."));
    if (metadataEntries.length !== 1) refuse();
    const relativePath = metadataEntries[0].path.slice("state/".length);
    const metadataHash = path.basename(relativePath).slice(row.source_id.length + 1, -5);
    const bound = capture.readVerifiedCaptureMetadata(stateRoot, { attemptId, sourceId: row.source_id, metadataHash, relativePath });
    if (bound.metadata.schemaVersion !== 4 || bound.metadata.captures.length !== 1) refuse();
    const document = bound.metadata.captures[0];
    const reference = { contentHash: document.receiptContentHash, objectHash: document.receiptObjectHash, byteLength: document.receiptByteLength };
    const verified = transport.readVerifiedWatcherTransportReceipt({ stateRoot, receiptReference: reference, trustStore,
      runtimePackageRootHash: PINS.runtime, verificationTime: new Date(call.clocks[0]), expected: {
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
    // Reviewed fixed provider returns exactly these pinned bytes with HTTP 200 and no Location.
    // This spelling proof is limited to the historical TEST provider; signed normalized hosts alone are insufficient.
    const url = source.urls[0].url, bodies = provider.bodies.filter(body => body.url === url);
    const response = provider.pageTable.entries[url];
    if (provider.bodies.length !== 2 || bodies.length !== 1 || !response || Object.keys(response).join() !== "file"
      || response.file !== bodies[0].sourceFile || bodies[0].sha256 !== verified.raw.contentHash
      || bodies[0].bytes !== verified.raw.byteLength || bodies[0].retainedRawObject !== "state/untrusted/objects/" + verified.raw.objectHash + ".gz"
      || receipt.requestedUrl !== url || receipt.finalUrl !== url || receipt.httpStatus !== 200) refuse();
    const redirects = [new URL(url).hostname];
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
      || call.returned.captureMetadataPath !== path.join(diagnostic.request.stateRoot, relativePath)) refuse();
    observations.push({ observation, metadataHash, metadataRelativePath: relativePath, ledgerClock: call.clocks[0],
      originalUuids: [...call.uuids], raw: { ...receipt.capture }, extract: { ...receipt.extraction }, receipt: reference,
      extractText: verified.extract.bytes.toString("utf8") });
  }
  // Recheck identities after imports and all native reads; no retained evidence or native package is mutated.
  if (sha(read(evidenceRoot, "C149-original-full-public-diagnostic-v8.json")) !== PINS.diagnostic
    || sha(read(witnessRoot, "MANIFEST.json")) !== PINS.manifest
    || sha(read(evidenceRoot, "C151-public-fixed-provider-proof.json")) !== PINS.provider
    || integrity.verifyRuntimePackageIntegrity({ root: runtimeRoot }).rootHash !== PINS.runtime) refuse();
  for (const entry of entries.values()) if (sha(read(witnessRoot, entry.path)) !== entry.sha256) refuse();
  return frozen({ type: "C149_RETAINED_VERIFIED_WITNESS_INPUTS_TEST_ONLY", runtimeRootHash: PINS.runtime,
    attempt: expectedAttempt, observations, witnessFilesVerified: entries.size,
    completeSqlAndFiles: false, artifactCreatedAtQualified: false, redirectHostSpellingQualified: true, zeroPruningQualified: false,
    fixedHistoricalTestProviderOnly: true, providerProofSha256: PINS.provider,
    historicalEvidenceOnly: true, executionAuthority: false, captureAllowed: false, counted: false });
}
