// Fixed historical TEST host signatures/evidence only. Never current eligibility, a live grant or execution permission.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
const sha = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const fail = () => { throw new Error("C149_HOST_PACKET_WITNESS_REFUSED"); };
const PINS = Object.freeze({
  "diagnostic": "dcca395a692302d1338b02bc06ade908d9aab7606b2371775a29a8ecee968de9",
  "manifest": "212646a9fa71a68fa541bd525239d0209eea7ba5ca06d65d23cb1e54fb6c972f",
  "trustFile": "fa242d8fa2004bc0d375af2919e78cb9b8f776bb20fe9f98ce9f848088bb06a3",
  "trustCanonical": "85532b0c2d6e32f245f9115c6d759d653849654f05201dce4ee72b06f6df14c6",
  "runtime": "0064defb59ff94a3c1768bac59cde1f53f08114e1a4660f8c77093b718075d86",
  "verifier": "7332985025c7a528a2c1aa70cdc4927f10a7eabab61560818039c04f4e9e97bd"
});
function root(value) {
  if (typeof value !== "string" || !path.isAbsolute(value) || path.resolve(value) !== value
    || fs.realpathSync(value) !== value || !fs.lstatSync(value).isDirectory()) fail();
  return value;
}
function read(base, relative, expected = null, maximum = 4 * 1024 * 1024) {
  if (typeof relative !== "string" || path.isAbsolute(relative) || path.normalize(relative) !== relative
    || relative.split(path.sep).some(part => !part || part === "..")) fail();
  const target = path.join(base, relative), before = fs.lstatSync(target);
  if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1 || before.size > maximum || fs.realpathSync(target) !== target) fail();
  const fd = fs.openSync(target, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try {
    const opened = fs.fstatSync(fd), bytes = fs.readFileSync(fd), after = fs.lstatSync(target);
    if (["dev", "ino", "size", "mtimeMs", "ctimeMs", "nlink"].some(key => before[key] !== opened[key] || before[key] !== after[key])
      || bytes.length !== before.size || expected !== null && sha(bytes) !== expected) fail();
    return bytes;
  } finally { fs.closeSync(fd); }
}
function rows(before, name) {
  const tables = before.tables.filter(table => table.name === name); if (tables.length !== 1) fail();
  const table = tables[0];
  return table.rows.map(([, cells]) => Object.fromEntries(table.columns.map((column, index) => {
    const cell = cells[index]; let value;
    if (cell[0] === "null" && cell.length === 1) value = null;
    else if (cell[0] === "text" && cell.length === 2 && /^(?:[A-F0-9]{2})*$/.test(cell[1])) {
      const bytes = Buffer.from(cell[1], "hex"); value = bytes.toString("utf8"); if (!Buffer.from(value).equals(bytes)) fail();
    } else if (cell[0] === "integer" && cell.length === 2 && /^-?(?:0|[1-9][0-9]*)$/.test(cell[1])) {
      value = Number(cell[1]); if (!Number.isSafeInteger(value)) fail();
    } else fail();
    return [column.name, value];
  })));
}
const eventFromRow = row => ({ eventId: row.event_id, category: row.category, severity: row.severity, sourceId: row.source_id,
  factId: row.fact_id, surfaceId: row.surface_id, attemptId: row.attempt_id, observationHash: row.observation_hash,
  acceptedHashAtCreation: row.accepted_hash_at_creation, status: row.status, payload: JSON.parse(row.payload_json),
  occurrences: row.occurrences, createdAt: row.created_at, updatedAt: row.updated_at, leaseOwner: row.lease_owner,
  leaseUntil: row.lease_until, disposition: row.disposition });
/** Fixed accepted public before-state plus four recovered immutable packets. No caller-selected pins, packet or verification time. */
export async function verifyRetainedC149HostPackets(options) {
  if (arguments.length !== 1 || !options || Object.keys(options).sort().join() !== "evidenceRoot,runtimeRoot") fail();
  const evidence = root(options.evidenceRoot), runtime = root(options.runtimeRoot);
  const packetRoot = root(path.join(evidence, "C157-recovered-public-gateway"));
  const witness = root(path.join(evidence, "C149-public-witnesses-v8"));
  const diagnostic = JSON.parse(read(evidence, "C149-original-full-public-diagnostic-v8.json", PINS.diagnostic));
  const manifest = JSON.parse(read(packetRoot, "MANIFEST.json", PINS.manifest, 128 * 1024));
  if (diagnostic.executionAuthority !== false || diagnostic.counted !== false || diagnostic.sqlAndFilesExact !== false
    || manifest.type !== "UNQUALIFIED_RECOVERED_C149_PUBLIC_OFFICIAL_HOST_PACKETS" || manifest.executionAuthority !== false
    || manifest.counted !== false || manifest.entries.length !== 4) fail();
  read(witness, "public-trust/official-host.json", PINS.trustFile);
  read(runtime, "lib/runtime-package-integrity.mjs", PINS.verifier);
  const integrity = await import(pathToFileURL(path.join(runtime, "lib/runtime-package-integrity.mjs")).href);
  if (integrity.verifyRuntimePackageIntegrity({ root: runtime }).rootHash !== PINS.runtime) fail();
  const authentication = await import(pathToFileURL(path.join(runtime, "lib/official-host-role-auth.mjs")).href);
  const captures = await import(pathToFileURL(path.join(runtime, "lib/capture-integrity.mjs")).href);
  const trustStore = authentication.loadOfficialHostTrustStore({ stateRoot: path.join(witness, "state"),
    trustPolicy: { trustStorePath: path.join(witness, "public-trust/official-host.json"), expectedTrustStoreHash: PINS.trustCanonical } });
  const before = diagnostic.diagnostic.logicalBefore, registered = rows(before, "verified_packets"), events = rows(before, "events");
  const references = rows(before, "verified_packet_evidence"), objects = rows(before, "capture_objects");
  const priorFiles = new Map(diagnostic.diagnostic.filesBefore), stateRoot = diagnostic.diagnostic.request.stateRoot;
  const packets = manifest.entries.map(entry => {
    const body = read(packetRoot, entry.path, entry.sha256, 256 * 1024), target = path.join(stateRoot, entry.path);
    const matches = registered.filter(row => row.packet_hash === entry.sha256 && row.packet_path === target);
    if (body.length !== entry.bytes || matches.length !== 1 || priorFiles.get(target)?.sha256 !== entry.sha256
      || matches[0].byte_length !== body.length || matches[0].event_id !== entry.eventId || matches[0].packet_type !== entry.packetType
      || !["HOST_ATTESTATION", "HOST_APPROVAL"].includes(entry.packetType)) fail();
    return { entry, row: matches[0], packet: JSON.parse(body) };
  });
  if (new Set(packets.map(item => item.entry.sha256)).size !== 4) fail();
  const pairs = [], captureObjects = new Set();
  for (const reviewer of packets.filter(item => item.entry.packetType === "HOST_ATTESTATION")) {
    const approvals = packets.filter(item => item.entry.packetType === "HOST_APPROVAL" && item.entry.eventId === reviewer.entry.eventId);
    const eventRows = events.filter(row => row.event_id === reviewer.entry.eventId);
    if (approvals.length !== 1 || eventRows.length !== 1) fail();
    const approval = approvals[0], event = eventFromRow(eventRows[0]);
    if (event.category !== "OFFICIAL_HOST_ATTESTATION" || event.status !== "ACKNOWLEDGED"
      || Object.keys(reviewer.packet).sort().join() !== "candidateReceiptHash,decision,eventId,eventScope,evidenceHash,generatedAt,hostname,manifestReceiptHash,packetType,redirectChainHash,reviewer,reviewerAuth,schemaVersion,sourceId,sourceRegistryHash"
      || reviewer.packet.schemaVersion !== 3 || reviewer.packet.packetType !== "HOST_ATTESTATION") fail();
    for (const item of [reviewer, approval]) if (item.packet.sourceId !== event.sourceId || item.packet.eventId !== event.eventId
      || item.packet.decision !== item.row.decision) fail();
    if (reviewer.row.actor !== reviewer.packet.reviewer || approval.row.actor !== approval.packet.approver
      || approval.row.disposition !== approval.packet.disposition || approval.row.resolution_code !== approval.packet.resolutionCode) fail();
    const review = authentication.verifyOfficialHostReviewerAuthentication({ packet: reviewer.packet, event, trustStore, verificationTime: null });
    const judge = authentication.verifyOfficialHostJudgeAuthentication({ approval: approval.packet, event, reviewerPacket: reviewer.packet,
      reviewerPacketHash: reviewer.entry.sha256, trustStore, verificationTime: null });
    for (const item of [reviewer, approval]) {
      const evidence = references.filter(row => row.packet_hash === item.entry.sha256);
      if (evidence.length !== 3 || new Set(evidence.map(row => row.evidence_hash)).size !== 3) fail();
      for (const reference of evidence) {
        const matching = objects.filter(row => row.object_hash === reference.evidence_hash);
        if (reference.evidence_kind !== "CAPTURE_OBJECT" || matching.length !== 1) fail();
        const object = matching[0], verified = captures.verifyCaptureReference(path.join(witness, "state"), {
          contentHash: object.content_hash, objectHash: object.object_hash, byteLength: object.byte_length });
        if (path.relative(path.join(witness, "state"), verified.path) !== object.relative_path) fail();
        captureObjects.add(object.object_hash);
      }
    }
    pairs.push(Object.freeze({ eventId: event.eventId, sourceId: event.sourceId, hostname: reviewer.packet.hostname,
      reviewerPacketHash: reviewer.entry.sha256, approvalPacketHash: approval.entry.sha256,
      reviewerKeyFingerprint: review.keyFingerprint, approverKeyFingerprint: judge.keyFingerprint,
      eventScopeHash: review.eventScopeHash, referencesVerifiedPerPacket: 3 }));
  }
  if (pairs.length !== 2 || new Set(pairs.map(pair => pair.sourceId)).size !== 2 || captureObjects.size !== 6) fail();
  // Recheck byte associations after all native imports/reads. Historical signature validity renews no authority.
  read(evidence, "C149-original-full-public-diagnostic-v8.json", PINS.diagnostic); read(packetRoot, "MANIFEST.json", PINS.manifest);
  read(witness, "public-trust/official-host.json", PINS.trustFile);
  for (const entry of manifest.entries) read(packetRoot, entry.path, entry.sha256);
  for (const hash of captureObjects) {
    const object = objects.find(row => row.object_hash === hash);
    captures.verifyCaptureReference(path.join(witness, "state"), { contentHash: object.content_hash, objectHash: hash, byteLength: object.byte_length });
  }
  if (integrity.verifyRuntimePackageIntegrity({ root: runtime }).rootHash !== PINS.runtime) fail();
  return Object.freeze({ type: "C149_HISTORICAL_HOST_SIGNATURES_VERIFIED_TEST_ONLY", pairs: Object.freeze(pairs), packetsVerified: 4,
    uniqueCaptureObjectsVerified: 6, historicalAuthenticationOnly: true, currentSourceEligibilityQualified: false,
    completeSqlAndFiles: false, executionAuthority: false, captureAllowed: false, counted: false });
}
