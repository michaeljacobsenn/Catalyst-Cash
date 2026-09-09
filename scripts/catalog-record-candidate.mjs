import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { buildCatalogRecordEvidence } from "./catalog-record-evidence.mjs";
import { resolveCatalogRecordReceiptBridge } from "./catalog-record-receipt-bridge.mjs";
import {
  exactKeys,
  isCanonicalIso,
  isHash,
  isPlainObject,
  sha256Canonical,
} from "./catalog-maintenance-adapter-contracts.mjs";
import { buildTypedRecordProofPolicy } from "./catalog-typed-record-adapters.mjs";

const OPERATIONAL_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export const CATALOG_RECORD_CANDIDATE_SCHEMA_VERSION = 1;

const VALIDATED_CANDIDATES = new WeakSet();
const CANDIDATE_INTERNALS = new WeakMap();
const CANDIDATE_KEYS = Object.freeze([
  "schemaVersion",
  "type",
  "status",
  "surfaceId",
  "recordId",
  "recordValueHash",
  "operationalRecordValueHash",
  "proofTargetHash",
  "recordContractHash",
  "evidenceRowsHash",
  "observedAt",
  "expiresAt",
  "sourceUrls",
  "contentHashes",
  "authoritativeCredit",
  "installed",
  "signed",
  "published",
  "scheduled",
  "paidExecution",
]);

function fail(message) {
  throw new Error("catalog record candidate: " + message);
}

function bindingKey(surfaceId, recordId) {
  return String(surfaceId) + "\u0000" + String(recordId);
}

function within(root, candidate) {
  const relative = path.relative(root, candidate);
  return relative === "" || (relative !== ".."
    && !relative.startsWith(".." + path.sep) && !path.isAbsolute(relative));
}

function realDirectory(directory, label) {
  if (typeof directory !== "string" || directory.length === 0) fail(label + " is required");
  const resolved = path.resolve(directory);
  let stat;
  try {
    stat = fs.lstatSync(resolved);
  } catch {
    fail(label + " must be a real directory");
  }
  if (!stat.isDirectory() || stat.isSymbolicLink() || fs.realpathSync(resolved) !== resolved) {
    fail(label + " must be a real non-symlink directory");
  }
  return resolved;
}

function requireCandidateContext(context) {
  if (!isPlainObject(context)
    || !isPlainObject(context.record)
    || !isPlainObject(context.operationalRecord)
    || !Array.isArray(context.proposedRecords)
    || context.proposedRecords.length !== 1) {
    fail("validation requires one selector-derived proposed record context");
  }
  const record = context.record;
  const proposed = context.proposedRecords[0];
  if (proposed.surfaceId !== record.surfaceId || proposed.recordId !== record.recordId
    || sha256Canonical(proposed.value) !== sha256Canonical(record.value)) {
    fail("proposed record context is not closed over the selected record");
  }
  if (bindingKey(record.surfaceId, record.recordId)
    !== bindingKey(context.operationalRecord.surfaceId, context.operationalRecord.recordId)) {
    fail("proposed record identity does not match the selector-derived record");
  }
  if (sha256Canonical(record.value) === sha256Canonical(context.operationalRecord.value)) {
    fail("candidate must change the selector-derived record value");
  }
  return record;
}

function exactObservedEvidence(row) {
  const evidence = row.evidence?.[0];
  if (!evidence || !isCanonicalIso(evidence.observedAt) || !isCanonicalIso(evidence.expiresAt)
    || !Array.isArray(evidence.sourceUrls) || !Array.isArray(evidence.contentHashes)
    || evidence.sourceUrls.length < 1 || evidence.contentHashes.length < 1) {
    fail("verified row has no exact evidence receipt");
  }
  return evidence;
}

function candidatePublicValue({ record, operationalRecord, artifact, row, evidence }) {
  const value = {
    schemaVersion: CATALOG_RECORD_CANDIDATE_SCHEMA_VERSION,
    type: "validated-catalog-record-candidate",
    status: "INACTIVE",
    surfaceId: record.surfaceId,
    recordId: record.recordId,
    recordValueHash: row.recordValueHash,
    operationalRecordValueHash: sha256Canonical(operationalRecord.value),
    proofTargetHash: row.proofTargetHash,
    recordContractHash: artifact.recordContractHash,
    evidenceRowsHash: artifact.evidenceRowsHash,
    observedAt: evidence.observedAt,
    expiresAt: evidence.expiresAt,
    sourceUrls: Object.freeze([...evidence.sourceUrls]),
    contentHashes: Object.freeze([...evidence.contentHashes]),
    authoritativeCredit: "NONE",
    installed: false,
    signed: false,
    published: false,
    scheduled: false,
    paidExecution: false,
  };
  if (!exactKeys(value, CANDIDATE_KEYS) || !isHash(value.recordValueHash)
    || !isHash(value.operationalRecordValueHash) || !isHash(value.proofTargetHash)
    || !isHash(value.recordContractHash) || !isHash(value.evidenceRowsHash)) {
    fail("candidate metadata is not exact and hash-closed");
  }
  return Object.freeze(value);
}

/**
 * Re-evaluate the exact branded bridge against the selector-derived catalog and
 * proposed value. The caller cannot provide a verified flag, extracted value,
 * or row to this function; all eligibility inputs are recomputed here.
 */
export async function validateCatalogRecordCandidate({
  context,
  receiptBridge,
  asOf,
  expectedSurfaceId,
  expectedRecordId,
} = {}) {
  const record = requireCandidateContext(context);
  if (expectedSurfaceId !== undefined && record.surfaceId !== expectedSurfaceId) {
    fail("selected surface is outside the candidate fixture");
  }
  if (expectedRecordId !== undefined && record.recordId !== expectedRecordId) {
    fail("selected record is outside the candidate fixture");
  }
  const bridge = resolveCatalogRecordReceiptBridge(receiptBridge);
  if (bridge.bindingCount !== 1) fail("exactly one validated receipt binding is required");
  const artifact = await buildCatalogRecordEvidence({
    root: context.root,
    asOf,
    proposedRecords: context.proposedRecords,
    receiptBridge,
  });
  if (artifact.errors.length > 0) fail("catalog contract is not healthy: " + artifact.errors.join(","));
  const row = artifact.rows.find((entry) =>
    entry.surfaceId === record.surfaceId && entry.recordId === record.recordId);
  if (!row || row.state !== "VERIFIED" || row.servingDisposition !== "RECEIPT_BACKED"
    || row.automaticMonetaryGuidanceEligible !== true
    || row.monetaryProofUnitCount < 1) {
    fail("candidate record did not reach verified monetary eligibility");
  }
  if (bridge.recordContractHash !== artifact.recordContractHash
    || row.recordValueHash !== sha256Canonical(record.value)) {
    fail("candidate bridge and row hashes are not closed over the proposed value");
  }
  const proofPolicy = buildTypedRecordProofPolicy(record, {
    adapterContractHash: artifact.typedAdapterContractHash,
  });
  if (proofPolicy.errors.length > 0 || row.proofTargetHash !== proofPolicy.proofTargetHash) {
    fail("candidate proof policy is not closed over the proposed value");
  }
  const evidence = exactObservedEvidence(row);
  const publicValue = candidatePublicValue({
    record,
    operationalRecord: context.operationalRecord,
    artifact,
    row,
    evidence,
  });
  const capability = Object.freeze({ ...publicValue });
  VALIDATED_CANDIDATES.add(capability);
  CANDIDATE_INTERNALS.set(capability, {
    root: path.resolve(context.root),
    record: structuredClone(record),
    metadata: structuredClone(publicValue),
  });
  return capability;
}

function serializeJson(value) {
  return JSON.stringify(value, null, 2) + "\n";
}

/**
 * The exact bytes a branded candidate writes, keyed by file name.
 *
 * This is the single definition of what a candidate on disk is. The writer
 * below produces these bytes and nothing else, so a verifier can compare a
 * directory against them without a second implementation and without reading
 * any claim out of the files it is checking. It needs the same branded
 * capability the writer needs: bytes cannot be derived from an unvalidated
 * candidate any more than they can be written from one.
 */
export function catalogRecordCandidateDocuments(validation) {
  if (!VALIDATED_CANDIDATES.has(validation)) {
    throw new TypeError("validation must be a branded catalog record candidate capability");
  }
  const internal = CANDIDATE_INTERNALS.get(validation);
  return Object.freeze({
    "candidate.json": serializeJson({
      ...internal.metadata,
      record: internal.record,
    }),
    "status.json": serializeJson({
      schemaVersion: 1,
      type: "catalog-record-candidate-status",
      status: "INACTIVE",
      active: false,
      installed: false,
      published: false,
      scheduled: false,
      paidExecution: false,
    }),
  });
}

/**
 * Write only a branded, independently re-evaluated candidate. The destination
 * is newly allocated outside the operational checkout and every file is
 * exclusive; this function cannot publish, install, schedule, or overwrite.
 *
 * `onAllocated` fires immediately after the exclusive `mkdir` and before any
 * document is written. That instant is the only moment at which this process
 * knows it, and nobody else, created the path, so it is where a caller records
 * an ownership claim. `onFileWritten` fires after each document, so
 * qualification can interrupt the writer between its real file writes; a
 * partially written directory is a state this system has to survive, and
 * neither hook can be simulated from outside.
 */
export function writeCatalogRecordCandidate({
  directory,
  validation,
  onAllocated = null,
  onFileWritten = null,
} = {}) {
  if (!VALIDATED_CANDIDATES.has(validation)) {
    throw new TypeError("validation must be a branded catalog record candidate capability");
  }
  if (typeof directory !== "string" || directory.length === 0) {
    fail("candidate directory is required");
  }
  for (const [name, hook] of [["onAllocated", onAllocated], ["onFileWritten", onFileWritten]]) {
    if (hook !== null && typeof hook !== "function") fail(name + " must be a function");
  }
  const internal = CANDIDATE_INTERNALS.get(validation);
  const resolved = path.resolve(directory);
  const resolvedParent = realDirectory(path.dirname(resolved), "candidate parent");
  if (resolved === resolvedParent || resolved.split(path.sep).includes("Prompts")
    || within(internal.root, resolved) || within(OPERATIONAL_ROOT, resolved) || fs.existsSync(resolved)) {
    fail("candidate output must be new and outside the operational checkout and Prompts");
  }
  fs.mkdirSync(resolved, { mode: 0o700 });
  onAllocated?.(resolved);
  const documents = catalogRecordCandidateDocuments(validation);
  for (const [name, body] of Object.entries(documents)) {
    fs.writeFileSync(path.join(resolved, name), body, { flag: "wx", mode: 0o600 });
    onFileWritten?.(name);
  }
  return {
    directory: resolved,
    files: Object.keys(documents),
    status: "INACTIVE",
    recordValueHash: validation.recordValueHash,
    evidenceRowsHash: validation.evidenceRowsHash,
  };
}
