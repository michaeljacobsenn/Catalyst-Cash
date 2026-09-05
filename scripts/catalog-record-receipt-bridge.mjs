#!/usr/bin/env node

import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  exactKeys,
  isCanonicalIso,
  isHash,
  sha256Bytes,
  sha256Canonical,
} from "./catalog-maintenance-adapter-contracts.mjs";
import {
  OFFICIAL_HOST_ATTESTATION_OWNERS,
} from "./catalog-rewards-evidence-audit.mjs";
import {
  PARSER_LOCATOR_APPEARS_VERBATIM,
  extractAssertionValue,
} from "./catalog-record-value-extractors.mjs";
import {
  buildCatalogRecordWatchPackage,
  readCatalogRecordWatchPackage,
  validateCatalogRecordWatchPackage,
} from "./catalog-record-watch-manifest.mjs";

export const CATALOG_RECORD_RECEIPT_BRIDGE_SCHEMA_VERSION = 1;

const BRIDGE_TYPE = "catalog-record-receipt-bridge";
const BRIDGE_KEYS = Object.freeze([
  "schemaVersion",
  "type",
  "generatedAt",
  "recordContractHash",
  "watchManifestCanonicalHash",
  "watchManifest",
  "artifacts",
  "bindingCount",
  "bindingSetHash",
  "bundleCanonicalHash",
]);
const EMBEDDED_ARTIFACT_KEYS = Object.freeze([
  "name",
  "kind",
  "bytesHash",
  "byteLength",
  "encoding",
  "bytesBase64",
]);
const BINDING_KEYS = Object.freeze([
  "schemaVersion",
  "adapterId",
  "adapterContractHash",
  "surfaceId",
  "recordId",
  "recordValueHash",
  "proofTargetHash",
  "observedAt",
  "expiresAt",
  "sourceAuthority",
  "sources",
  "assertions",
  "officialHostAttestations",
]);
const SOURCE_KEYS = Object.freeze([
  "url",
  "finalUrl",
  "contentHash",
  "captureHash",
  "observedAt",
  "redirectHosts",
]);
const ASSERTION_KEYS = Object.freeze([
  "entityKey",
  "fieldPath",
  "parser",
  "proofUnit",
  "valueHash",
  "sourceIndex",
  "sourceContentHash",
  "locator",
  "locatorHash",
  "valueType",
]);
const BINDING_ATTESTATION_KEYS = Object.freeze([
  "hostname",
  "reviewedBy",
  "approvedBy",
  "evidenceHash",
]);
const HOST_PACKET_KEYS = Object.freeze([
  "schemaVersion",
  "type",
  "surfaceId",
  "recordId",
  "hostname",
  "reviewedBy",
  "approvedBy",
  "sourceContentHash",
  "sourceCaptureHash",
  "bindingCanonicalHash",
  "reviewedAt",
  "approvedAt",
  "decision",
  "packetCanonicalHash",
]);
const JUDGE_ACK_KEYS = Object.freeze([
  "schemaVersion",
  "type",
  "surfaceId",
  "recordId",
  "recordContractHash",
  "bindingCanonicalHash",
  "captureHashes",
  "extractHashes",
  "hostAttestationPacketHashes",
  "judge",
  "decision",
  "approvedAt",
  "ackCanonicalHash",
]);
const VALIDATED_BRIDGES = new WeakSet();
const BRIDGE_INTERNALS = new WeakMap();
const MAX_FUTURE_SKEW_MS = 5 * 60 * 1000;
const MAX_ARTIFACT_BYTES = 64 * 1024 * 1024;
const MAX_EMBEDDED_ARTIFACTS = 20_000;
const MAX_EMBEDDED_BYTES = 512 * 1024 * 1024;

function serializeJson(value) {
  return JSON.stringify(value, null, 2) + "\n";
}

function compareCodePoints(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}

function fail(message) {
  throw new Error("catalog record receipt bridge: " + message);
}

function recordKey(surfaceId, recordId) {
  return String(surfaceId) + "\u0000" + String(recordId);
}

function exactSorted(values) {
  return Array.isArray(values)
    && new Set(values).size === values.length
    && values.every((value) => isHash(value))
    && JSON.stringify(values) === JSON.stringify([...values].sort(compareCodePoints));
}

function canonicalSelfHash(value, hashField) {
  const copy = { ...value };
  delete copy[hashField];
  return sha256Canonical(copy);
}

function parsedHttps(value, field) {
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== "https:" || parsed.username || parsed.password
      || (parsed.port && parsed.port !== "443")
      || parsed.hostname !== parsed.hostname.toLowerCase()) {
      fail(field + " must be canonical credential-free HTTPS");
    }
    return parsed;
  } catch (error) {
    if (String(error?.message || "").startsWith("catalog record receipt bridge:")) throw error;
    fail(field + " must be canonical credential-free HTTPS");
  }
}

function controlledHostsForSource(source, field) {
  const requested = parsedHttps(source.url, field + ".url");
  const final = parsedHttps(source.finalUrl, field + ".finalUrl");
  if (!Array.isArray(source.redirectHosts)
    || source.redirectHosts.length < 1
    || new Set(source.redirectHosts).size !== source.redirectHosts.length
    || source.redirectHosts.some((host) =>
      typeof host !== "string"
      || host !== host.toLowerCase()
      || host.length < 1
      || host.length > 253)) {
    fail(field + ".redirectHosts is invalid");
  }
  if (source.redirectHosts[0] !== requested.hostname
    || source.redirectHosts.at(-1) !== final.hostname) {
    fail(field + ".redirectHosts does not bind requested and final hosts");
  }
  return new Set([requested.hostname, final.hostname, ...source.redirectHosts]);
}

function parseArtifactJson(artifact, name) {
  if (!artifact) fail(name + " is missing");
  let value;
  try {
    value = JSON.parse(artifact.bytes.toString("utf8"));
  } catch {
    fail(name + " is invalid JSON");
  }
  if (!Array.isArray(value) || serializeJson(value) !== artifact.bytes.toString("utf8")) {
    fail(name + " must be an exact canonical array");
  }
  return value;
}

function artifactMap(packageValue) {
  return new Map(packageValue.artifacts.map((artifact) => [artifact.name, artifact]));
}

function validateBindingShape(binding, index) {
  const field = "receipt-bindings.json[" + index + "]";
  if (!exactKeys(binding, BINDING_KEYS) || binding.schemaVersion !== 2) {
    fail(field + " has an unsupported or inexact binding shape");
  }
  for (const hashField of [
    "adapterContractHash",
    "recordValueHash",
    "proofTargetHash",
  ]) {
    if (!isHash(binding[hashField])) fail(field + "." + hashField + " is invalid");
  }
  if (typeof binding.surfaceId !== "string" || binding.surfaceId.length < 1
    || typeof binding.recordId !== "string" || binding.recordId.length < 1
    || typeof binding.adapterId !== "string" || binding.adapterId.length < 1
    || typeof binding.sourceAuthority !== "string" || binding.sourceAuthority.length < 1) {
    fail(field + " identity is invalid");
  }
  if (!isCanonicalIso(binding.observedAt) || !isCanonicalIso(binding.expiresAt)
    || Date.parse(binding.expiresAt) < Date.parse(binding.observedAt)) {
    fail(field + " lifecycle is invalid");
  }
  if (!Array.isArray(binding.sources) || binding.sources.length < 1
    || !Array.isArray(binding.assertions) || binding.assertions.length < 1
    || !Array.isArray(binding.officialHostAttestations)
    || binding.officialHostAttestations.length < 1) {
    fail(field + " proof closure is incomplete");
  }
}

function validateSourceArtifacts(binding, artifacts) {
  const field = "binding " + recordKey(binding.surfaceId, binding.recordId);
  const sourceIdentities = new Set();
  const captureHashes = new Set();
  const extractHashes = new Set();
  const extracts = [];
  const controlledHosts = new Map();
  binding.sources.forEach((source, sourceIndex) => {
    const sourceField = field + ".sources[" + sourceIndex + "]";
    if (!exactKeys(source, SOURCE_KEYS)
      || !isHash(source.contentHash)
      || !isHash(source.captureHash)
      || !isCanonicalIso(source.observedAt)
      || source.observedAt !== binding.observedAt) {
      fail(sourceField + " is invalid");
    }
    const sourceIdentity = [
      source.url,
      source.finalUrl,
      source.contentHash,
      source.captureHash,
    ].join("\u0000");
    if (sourceIdentities.has(sourceIdentity)) fail(sourceField + " duplicates another source");
    sourceIdentities.add(sourceIdentity);
    const capture = artifacts.get("captures/" + source.captureHash + ".bin");
    const extract = artifacts.get("extracts/" + source.contentHash + ".txt");
    if (!capture || capture.kind !== "SOURCE_CAPTURE"
      || sha256Bytes(capture.bytes) !== source.captureHash) {
      fail(sourceField + " does not resolve its exact capture bytes");
    }
    if (!extract || extract.kind !== "SOURCE_EXTRACT"
      || sha256Bytes(extract.bytes) !== source.contentHash) {
      fail(sourceField + " does not resolve its exact normalized extract");
    }
    let extractText;
    try {
      extractText = new TextDecoder("utf-8", { fatal: true }).decode(extract.bytes);
    } catch {
      fail(sourceField + " normalized extract is not valid UTF-8");
    }
    captureHashes.add(source.captureHash);
    extractHashes.add(source.contentHash);
    extracts[sourceIndex] = extractText;
    for (const hostname of controlledHostsForSource(source, sourceField)) {
      const candidates = controlledHosts.get(hostname) || [];
      candidates.push({
        contentHash: source.contentHash,
        captureHash: source.captureHash,
      });
      controlledHosts.set(hostname, candidates);
    }
  });
  if (new Set(binding.sources.map((source) => source.url)).size !== binding.sources.length) {
    fail(field + " contains duplicate requested source URLs");
  }
  return { captureHashes, extractHashes, extracts, controlledHosts };
}

function validateAssertions(binding, sourceProof) {
  const field = "binding " + recordKey(binding.surfaceId, binding.recordId);
  const proofUnits = new Set();
  for (const [index, assertion] of binding.assertions.entries()) {
    const assertionField = field + ".assertions[" + index + "]";
    if (!exactKeys(assertion, ASSERTION_KEYS)
      || typeof assertion.proofUnit !== "string"
      || assertion.proofUnit.length < 1
      || proofUnits.has(assertion.proofUnit)
      || !isHash(assertion.valueHash)
      || !Number.isInteger(assertion.sourceIndex)
      || assertion.sourceIndex < 0
      || assertion.sourceIndex >= binding.sources.length
      || !isHash(assertion.sourceContentHash)
      || assertion.sourceContentHash !== binding.sources[assertion.sourceIndex].contentHash
      || typeof assertion.locator !== "string"
      || assertion.locator.trim() !== assertion.locator
      || assertion.locator.length < 1
      || assertion.locator.length > 1024
      || !isHash(assertion.locatorHash)
      || assertion.locatorHash !== sha256Canonical({
        sourceContentHash: assertion.sourceContentHash,
        locator: assertion.locator,
      })) {
      fail(assertionField + " is invalid or unresolved");
    }
    // Presence applies only to parsers whose locator is literal text. A
    // positional locator reads "row 3, column 2", which no ordinary table
    // contains, so demanding it appear verbatim would make positional locators
    // unusable through the bridge even though the parser resolves them.
    if (PARSER_LOCATOR_APPEARS_VERBATIM[assertion.parser] !== false
      && !sourceProof.extracts[assertion.sourceIndex].includes(assertion.locator)) {
      fail(assertionField + " locator is absent from the exact source extract");
    }
    // The assertion must name the entity the binding is about, so a capture
    // describing a different product cannot satisfy it.
    if (assertion.entityKey !== binding.recordId) {
      fail(assertionField + " entity key does not match the bound record");
    }
    // Presence of the locator is not the proof. A supported parser must resolve
    // the locator against the exact source bytes and read a value whose hash
    // equals the one the record requires. Without this, an extract stating a
    // different figure verified fine as long as its locator quoted that figure.
    const extraction = extractAssertionValue({
      parser: assertion.parser,
      valueType: assertion.valueType,
      locator: assertion.locator,
      extractText: sourceProof.extracts[assertion.sourceIndex],
      fieldPath: assertion.fieldPath,
      entityKey: assertion.entityKey,
    });
    if (!extraction.ok) {
      fail(assertionField + " extraction is unsupported or ambiguous: " + extraction.reason);
    }
    if (sha256Canonical(extraction.value) !== assertion.valueHash) {
      fail(assertionField + " source region does not carry the asserted value");
    }
    proofUnits.add(assertion.proofUnit);
  }
  if (JSON.stringify(binding.assertions.map((assertion) => assertion.proofUnit))
    !== JSON.stringify([...proofUnits].sort(compareCodePoints))) {
    fail(field + " assertions must be sorted by unique proof unit");
  }
}

function validateHostPacket(packet, binding, sourceProof, generatedAt, index) {
  const field = "host-attestations.json[" + index + "]";
  if (!exactKeys(packet, HOST_PACKET_KEYS)
    || packet.schemaVersion !== 1
    || packet.type !== "catalog-official-host-attestation"
    || packet.surfaceId !== binding.surfaceId
    || packet.recordId !== binding.recordId
    || packet.reviewedBy !== OFFICIAL_HOST_ATTESTATION_OWNERS.reviewer
    || packet.approvedBy !== OFFICIAL_HOST_ATTESTATION_OWNERS.approver
    || packet.reviewedBy === packet.approvedBy
    || packet.decision !== "APPROVED"
    || !isHash(packet.sourceContentHash)
    || !isHash(packet.sourceCaptureHash)
    || !isHash(packet.bindingCanonicalHash)
    || packet.bindingCanonicalHash !== sha256Canonical(binding)
    || !isCanonicalIso(packet.reviewedAt)
    || !isCanonicalIso(packet.approvedAt)
    || Date.parse(packet.reviewedAt) < Date.parse(binding.observedAt)
    || Date.parse(packet.approvedAt) < Date.parse(packet.reviewedAt)
    || Date.parse(packet.approvedAt) > Date.parse(generatedAt) + MAX_FUTURE_SKEW_MS
    || !isHash(packet.packetCanonicalHash)
    || packet.packetCanonicalHash !== canonicalSelfHash(packet, "packetCanonicalHash")) {
    fail(field + " is invalid or not independently owned");
  }
  const candidates = sourceProof.controlledHosts.get(packet.hostname);
  if (!candidates || !candidates.some((candidate) =>
    candidate.contentHash === packet.sourceContentHash
    && candidate.captureHash === packet.sourceCaptureHash)) {
    fail(field + " does not bind a controlled host to exact source bytes");
  }
  return packet.packetCanonicalHash;
}

function validateHostProofs(binding, sourceProof, hostPackets, generatedAt) {
  const field = "binding " + recordKey(binding.surfaceId, binding.recordId);
  const bindingHash = sha256Canonical(binding);
  const packets = hostPackets.filter((packet) =>
    packet?.surfaceId === binding.surfaceId && packet?.recordId === binding.recordId);
  const packetByHost = new Map();
  const packetHashes = [];
  packets.forEach((packet, index) => {
    const packetHash = validateHostPacket(packet, binding, sourceProof, generatedAt, index);
    if (packetByHost.has(packet.hostname)) fail(field + " has duplicate host attestation packets");
    packetByHost.set(packet.hostname, packet);
    packetHashes.push(packetHash);
  });
  const bindingHosts = new Set();
  for (const [index, attestation] of binding.officialHostAttestations.entries()) {
    const attestationField = field + ".officialHostAttestations[" + index + "]";
    if (!exactKeys(attestation, BINDING_ATTESTATION_KEYS)
      || attestation.reviewedBy !== OFFICIAL_HOST_ATTESTATION_OWNERS.reviewer
      || attestation.approvedBy !== OFFICIAL_HOST_ATTESTATION_OWNERS.approver
      || attestation.reviewedBy === attestation.approvedBy
      || !isHash(attestation.evidenceHash)
      || bindingHosts.has(attestation.hostname)) {
      fail(attestationField + " is invalid");
    }
    const packet = packetByHost.get(attestation.hostname);
    if (!packet
      || packet.bindingCanonicalHash !== bindingHash
      || packet.reviewedBy !== attestation.reviewedBy
      || packet.approvedBy !== attestation.approvedBy
      || packet.sourceContentHash !== attestation.evidenceHash) {
      fail(attestationField + " does not resolve an exact host review packet");
    }
    bindingHosts.add(attestation.hostname);
  }
  const controlled = [...sourceProof.controlledHosts.keys()].sort(compareCodePoints);
  if (JSON.stringify([...bindingHosts].sort(compareCodePoints)) !== JSON.stringify(controlled)
    || JSON.stringify(binding.officialHostAttestations.map((item) => item.hostname))
      !== JSON.stringify([...bindingHosts].sort(compareCodePoints))
    || packets.length !== bindingHosts.size) {
    fail(field + " host attestation closure is incomplete");
  }
  return {
    packetHashes: packetHashes.sort(compareCodePoints),
    latestApprovedAt: packets
      .map((packet) => packet.approvedAt)
      .sort(compareCodePoints)
      .at(-1),
  };
}

function validateJudgeAck(ack, binding, sourceProof, hostProof, recordContractHash, generatedAt) {
  const field = "judge acknowledgement " + recordKey(binding.surfaceId, binding.recordId);
  if (!exactKeys(ack, JUDGE_ACK_KEYS)
    || ack.schemaVersion !== 1
    || ack.type !== "catalog-record-judge-ack"
    || ack.surfaceId !== binding.surfaceId
    || ack.recordId !== binding.recordId
    || ack.recordContractHash !== recordContractHash
    || ack.bindingCanonicalHash !== sha256Canonical(binding)
    || !exactSorted(ack.captureHashes)
    || !exactSorted(ack.extractHashes)
    || !exactSorted(ack.hostAttestationPacketHashes)
    || JSON.stringify(ack.captureHashes)
      !== JSON.stringify([...sourceProof.captureHashes].sort(compareCodePoints))
    || JSON.stringify(ack.extractHashes)
      !== JSON.stringify([...sourceProof.extractHashes].sort(compareCodePoints))
    || JSON.stringify(ack.hostAttestationPacketHashes)
      !== JSON.stringify(hostProof.packetHashes)
    || ack.judge !== OFFICIAL_HOST_ATTESTATION_OWNERS.approver
    || ack.decision !== "APPROVED"
    || !isCanonicalIso(ack.approvedAt)
    || Date.parse(ack.approvedAt) < Date.parse(hostProof.latestApprovedAt)
    || Date.parse(ack.approvedAt) > Date.parse(generatedAt) + MAX_FUTURE_SKEW_MS
    || !isHash(ack.ackCanonicalHash)
    || ack.ackCanonicalHash !== canonicalSelfHash(ack, "ackCanonicalHash")) {
    fail(field + " is invalid or not proof-ready");
  }
}

function verifyProofClosure(packageValue) {
  const artifacts = artifactMap(packageValue);
  const bindings = parseArtifactJson(artifacts.get("receipt-bindings.json"), "receipt-bindings.json");
  const hostPackets = parseArtifactJson(artifacts.get("host-attestations.json"), "host-attestations.json");
  const judgeAcks = parseArtifactJson(
    artifacts.get("judge-acknowledgements.json"),
    "judge-acknowledgements.json",
  );
  const keys = new Set();
  const consumedHostHashes = new Set();
  const consumedAckHashes = new Set();
  const usedContentArtifacts = new Set();
  let priorKey = null;
  for (const [index, binding] of bindings.entries()) {
    validateBindingShape(binding, index);
    const key = recordKey(binding.surfaceId, binding.recordId);
    if (keys.has(key) || (priorKey !== null && compareCodePoints(priorKey, key) >= 0)) {
      fail("receipt bindings must have unique, sorted record identities");
    }
    keys.add(key);
    priorKey = key;
    const sourceProof = validateSourceArtifacts(binding, artifacts);
    validateAssertions(binding, sourceProof);
    const hostProof = validateHostProofs(
      binding,
      sourceProof,
      hostPackets,
      packageValue.manifest.generatedAt,
    );
    hostProof.packetHashes.forEach((hash) => consumedHostHashes.add(hash));
    const matchingAcks = judgeAcks.filter((ack) =>
      ack?.surfaceId === binding.surfaceId && ack?.recordId === binding.recordId);
    if (matchingAcks.length !== 1) fail("each binding requires exactly one Judge acknowledgement");
    validateJudgeAck(
      matchingAcks[0],
      binding,
      sourceProof,
      hostProof,
      packageValue.manifest.recordContractHash,
      packageValue.manifest.generatedAt,
    );
    consumedAckHashes.add(matchingAcks[0].ackCanonicalHash);
    sourceProof.captureHashes.forEach((hash) => usedContentArtifacts.add("captures/" + hash + ".bin"));
    sourceProof.extractHashes.forEach((hash) => usedContentArtifacts.add("extracts/" + hash + ".txt"));
  }
  if (hostPackets.length !== consumedHostHashes.size) {
    fail("unbound or duplicate host attestation packet exists");
  }
  if (judgeAcks.length !== consumedAckHashes.size) {
    fail("unbound or duplicate Judge acknowledgement exists");
  }
  const actualContentArtifacts = packageValue.artifacts
    .filter((artifact) => ["SOURCE_CAPTURE", "SOURCE_EXTRACT"].includes(artifact.kind))
    .map((artifact) => artifact.name)
    .sort(compareCodePoints);
  if (JSON.stringify(actualContentArtifacts)
    !== JSON.stringify([...usedContentArtifacts].sort(compareCodePoints))) {
    fail("source capture and extract artifact closure is not exact");
  }
  return bindings;
}

function embeddedArtifacts(packageValue) {
  return packageValue.artifacts.map((artifact) => ({
    name: artifact.name,
    kind: artifact.kind,
    bytesHash: sha256Bytes(artifact.bytes),
    byteLength: artifact.bytes.length,
    encoding: "base64",
    bytesBase64: artifact.bytes.toString("base64"),
  }));
}

function packageFromBridgeDocument(bundle) {
  if (!Array.isArray(bundle.artifacts)
    || bundle.artifacts.length < 3
    || bundle.artifacts.length > MAX_EMBEDDED_ARTIFACTS) {
    fail("embedded artifact set is invalid");
  }
  let totalBytes = 0;
  const artifacts = bundle.artifacts.map((artifact) => {
    if (!exactKeys(artifact, EMBEDDED_ARTIFACT_KEYS)
      || artifact.encoding !== "base64"
      || !isHash(artifact.bytesHash)
      || !Number.isSafeInteger(artifact.byteLength)
      || artifact.byteLength < 1
      || artifact.byteLength > MAX_ARTIFACT_BYTES
      || typeof artifact.bytesBase64 !== "string"
      || artifact.bytesBase64.length !== 4 * Math.ceil(artifact.byteLength / 3)) {
      fail("embedded artifact shape is invalid");
    }
    const bytes = Buffer.from(artifact.bytesBase64, "base64");
    if (bytes.toString("base64") !== artifact.bytesBase64
      || bytes.length !== artifact.byteLength
      || sha256Bytes(bytes) !== artifact.bytesHash) {
      fail("embedded artifact bytes are invalid");
    }
    totalBytes += bytes.length;
    return {
      name: artifact.name,
      kind: artifact.kind,
      bytes,
    };
  });
  if (totalBytes > MAX_EMBEDDED_BYTES) fail("embedded artifact bytes exceed the limit");
  return validateCatalogRecordWatchPackage({
    manifest: bundle.watchManifest,
    artifacts,
    expectedRecordContractHash: bundle.recordContractHash,
  });
}

function brandBridge(bundle, bindings) {
  const publicValue = Object.freeze({
    schemaVersion: CATALOG_RECORD_RECEIPT_BRIDGE_SCHEMA_VERSION,
    type: "validated-catalog-record-receipt-bridge",
    generatedAt: bundle.generatedAt,
    recordContractHash: bundle.recordContractHash,
    watchManifestCanonicalHash: bundle.watchManifestCanonicalHash,
    bindingCount: bundle.bindingCount,
    bindingSetHash: bundle.bindingSetHash,
    bundleCanonicalHash: bundle.bundleCanonicalHash,
  });
  VALIDATED_BRIDGES.add(publicValue);
  BRIDGE_INTERNALS.set(publicValue, {
    bundle: structuredClone(bundle),
    bindings: structuredClone(bindings),
  });
  return publicValue;
}

export function validateCatalogRecordReceiptBridgeBundle(bundle, { asOf } = {}) {
  if (!exactKeys(bundle, BRIDGE_KEYS)
    || bundle.schemaVersion !== CATALOG_RECORD_RECEIPT_BRIDGE_SCHEMA_VERSION
    || bundle.type !== BRIDGE_TYPE
    || !isCanonicalIso(bundle.generatedAt)
    || !isHash(bundle.recordContractHash)
    || !isHash(bundle.watchManifestCanonicalHash)
    || !Number.isSafeInteger(bundle.bindingCount)
    || bundle.bindingCount < 0
    || !isHash(bundle.bindingSetHash)
    || !isHash(bundle.bundleCanonicalHash)
    || bundle.bundleCanonicalHash !== canonicalSelfHash(bundle, "bundleCanonicalHash")) {
    fail("bundle header, shape, or self hash is invalid");
  }
  if (asOf !== undefined && (!isCanonicalIso(asOf)
    || Date.parse(bundle.generatedAt) > Date.parse(asOf) + MAX_FUTURE_SKEW_MS)) {
    fail("bundle generatedAt is outside the accepted release window");
  }
  const packageValue = packageFromBridgeDocument(bundle);
  if (packageValue.manifest.generatedAt !== bundle.generatedAt
    || packageValue.manifest.recordContractHash !== bundle.recordContractHash
    || packageValue.manifest.manifestCanonicalHash !== bundle.watchManifestCanonicalHash) {
    fail("bundle does not bind its exact watch manifest");
  }
  const expectedEmbedded = embeddedArtifacts(packageValue);
  if (JSON.stringify(expectedEmbedded) !== JSON.stringify(bundle.artifacts)) {
    fail("bundle embedded artifact order or metadata is invalid");
  }
  const bindings = verifyProofClosure(packageValue);
  if (bundle.bindingCount !== bindings.length
    || bundle.bindingSetHash !== sha256Canonical(bindings)) {
    fail("bundle binding count or hash is invalid");
  }
  return brandBridge(bundle, bindings);
}

export function buildCatalogRecordReceiptBridgeBundle(packageValue) {
  const validatedPackage = validateCatalogRecordWatchPackage(packageValue);
  const bindings = verifyProofClosure(validatedPackage);
  const artifacts = embeddedArtifacts(validatedPackage);
  const base = {
    schemaVersion: CATALOG_RECORD_RECEIPT_BRIDGE_SCHEMA_VERSION,
    type: BRIDGE_TYPE,
    generatedAt: validatedPackage.manifest.generatedAt,
    recordContractHash: validatedPackage.manifest.recordContractHash,
    watchManifestCanonicalHash: validatedPackage.manifest.manifestCanonicalHash,
    watchManifest: validatedPackage.manifest,
    artifacts,
    bindingCount: bindings.length,
    bindingSetHash: sha256Canonical(bindings),
  };
  const bundle = {
    ...base,
    bundleCanonicalHash: sha256Canonical(base),
  };
  return validateCatalogRecordReceiptBridgeBundle(bundle);
}

export function loadCatalogRecordReceiptBridge({
  directory,
  expectedRecordContractHash,
  asOf,
} = {}) {
  const packageValue = readCatalogRecordWatchPackage({
    directory,
    expectedRecordContractHash,
  });
  const bridge = buildCatalogRecordReceiptBridgeBundle(packageValue);
  if (asOf !== undefined) {
    return validateCatalogRecordReceiptBridgeBundle(
      serializeCatalogRecordReceiptBridge(bridge),
      { asOf },
    );
  }
  return bridge;
}

export function createEmptyCatalogRecordReceiptBridge({
  recordContractHash,
  generatedAt,
  manifestId = "catalog-record-empty-bridge",
}) {
  const emptyArray = Buffer.from(serializeJson([]));
  const packageValue = buildCatalogRecordWatchPackage({
    manifestId,
    generatedAt,
    recordContractHash,
    artifacts: [
      { name: "receipt-bindings.json", kind: "RECORD_BINDINGS", bytes: emptyArray },
      { name: "host-attestations.json", kind: "HOST_ATTESTATIONS", bytes: emptyArray },
      { name: "judge-acknowledgements.json", kind: "JUDGE_ACKNOWLEDGEMENTS", bytes: emptyArray },
    ],
  });
  return buildCatalogRecordReceiptBridgeBundle(packageValue);
}

export function resolveCatalogRecordReceiptBridge(bridge) {
  if (!bridge) {
    return {
      bindings: [],
      recordContractHash: null,
      bindingCount: 0,
      bindingSetHash: sha256Canonical([]),
      bundleCanonicalHash: null,
    };
  }
  if (!VALIDATED_BRIDGES.has(bridge)) {
    throw new TypeError("receiptBridge must be a validated hash-closed bridge capability");
  }
  const internal = BRIDGE_INTERNALS.get(bridge);
  return {
    bindings: structuredClone(internal.bindings),
    recordContractHash: bridge.recordContractHash,
    bindingCount: bridge.bindingCount,
    bindingSetHash: bridge.bindingSetHash,
    bundleCanonicalHash: bridge.bundleCanonicalHash,
  };
}

export function serializeCatalogRecordReceiptBridge(bridge) {
  if (!VALIDATED_BRIDGES.has(bridge)) {
    throw new TypeError("receiptBridge must be a validated hash-closed bridge capability");
  }
  return structuredClone(BRIDGE_INTERNALS.get(bridge).bundle);
}

function parseArgs(argv) {
  const result = {};
  const allowed = new Set(["directory", "record-contract-hash", "as-of"]);
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (!token.startsWith("--")) fail("unexpected argument: " + token);
    const key = token.slice(2);
    const value = argv[++index];
    if (!allowed.has(key) || Object.hasOwn(result, key)
      || typeof value !== "string" || value.length < 1 || value.startsWith("--")) {
      fail("unexpected argument: " + token);
    }
    result[key] = value;
  }
  return result;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = parseArgs(process.argv.slice(2));
  if (!args.directory) fail("--directory is required");
  const bridge = loadCatalogRecordReceiptBridge({
    directory: args.directory,
    expectedRecordContractHash: args["record-contract-hash"],
    asOf: args["as-of"],
  });
  process.stdout.write(serializeJson(bridge));
}
