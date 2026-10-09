import path from "node:path";

import {
  persistCaptureObject,
  readVerifiedCaptureObject,
} from "./capture-integrity.mjs";
import { isThinExtract, looksBlocked, normalizeHtml } from "./content.mjs";
import {
  ControlPlaneError,
  canonicalJson,
  hashJson,
  validateSource,
} from "./control-plane.mjs";
import {
  MAX_RESPONSE_BYTES,
  contentTypeMatches,
  fetchPinnedHttps,
} from "./secure-transport.mjs";
import { assertReviewedRawCaptureRequest } from "./pilot-real-page-registration.mjs";

const HASH_PATTERN = /^[a-f0-9]{64}$/;
const ROLES = new Set(["PRIMARY", "CONFIRMATION", "TERMS", "ASSET", "METHODOLOGY"]);

function fail(code, message) {
  throw new ControlPlaneError(code, message);
}

function exactKeys(value, expected, field) {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype) {
    fail("SCHEMA_INVALID", field + " must be a plain object");
  }
  const actual = Object.keys(value).sort();
  const wanted = [...expected].sort();
  if (actual.length !== wanted.length || actual.some((key, index) => key !== wanted[index])) {
    fail("SCHEMA_INVALID", field + " shape is invalid");
  }
}

function normalizedHost(value) {
  return String(value).toLowerCase().replace(/^www\./, "");
}

function normalizedUrl(value, field) {
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    fail("CANDIDATE_URL_UNSAFE", field + " is not a URL");
  }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password || (parsed.port && parsed.port !== "443")) {
    fail("CANDIDATE_URL_UNSAFE", field + " must be credential-free HTTPS on the standard port");
  }
  parsed.hash = "";
  return parsed;
}

export function translateCandidateTransportError(error) {
  const code = String(error?.message || error || "");
  if (code.includes("FETCH_SSRF_BLOCKED")) {
    fail("CANDIDATE_SSRF_BLOCKED", "candidate hostname is not public");
  }
  if (code.includes("FETCH_DNS_FAILED")) {
    fail("CANDIDATE_DNS_FAILED", "candidate hostname did not resolve safely");
  }
  if (code.includes("RESPONSE_TOO_LARGE")) {
    fail("CANDIDATE_RESPONSE_TOO_LARGE", "candidate response exceeds the byte limit");
  }
  if (
    code.includes("FETCH_REDIRECT_LIMIT") ||
    code.includes("FETCH_REDIRECT_INVALID") ||
    code.includes("FETCH_HOST_NOT_ALLOWED")
  ) {
    fail("CANDIDATE_REDIRECT_UNSAFE", "candidate redirect is outside the exact transport policy");
  }
  if (
    code.includes("FETCH_ALLOWLIST_MISSING") ||
    code.includes("FETCH_URL_INVALID") ||
    code.includes("FETCH_URL_UNSAFE")
  ) {
    fail("CANDIDATE_URL_UNSAFE", "candidate URL violates the exact transport policy");
  }
  fail("CANDIDATE_FETCH_FAILED", "candidate transport failed closed");
}

// Every attempt of every hop runs inside the caller's request scheduler, which admits it (for a
// registration capture: durably, against the acquisition ledger) before DNS or a socket. One
// attempt per hop, so a capture spends at most 1 + 5 redirects = 6 starts, the reviewed allowance.
export const CANDIDATE_CAPTURE_ATTEMPTS_PER_HOP = 1;
async function controlledCandidateFetch(sourceUrl, requestScheduler) {
  try {
    return await fetchPinnedHttps(sourceUrl.url, sourceUrl, {
      timeoutMs: 45000,
      maximumBytes: MAX_RESPONSE_BYTES,
      requestScheduler,
      retryOptions: { maximumAttempts: CANDIDATE_CAPTURE_ATTEMPTS_PER_HOP },
    });
  } catch (error) {
    translateCandidateTransportError(error);
  }
}

function capturedBytes(source, sourceUrl, response) {
  if (!contentTypeMatches(sourceUrl.contentType, response.contentType)) {
    fail("CANDIDATE_CONTENT_TYPE_MISMATCH", "candidate response content type differs from the source contract");
  }
  if (response.status < 200 || response.status >= 300) {
    fail("CANDIDATE_FETCH_FAILED", "candidate response is not successful");
  }
  if (sourceUrl.selector !== null || source.recipe.selectors.length > 0) {
    fail("CANDIDATE_RECIPE_UNSUPPORTED", "candidate provenance intake does not silently bypass configured selectors");
  }
  if (["PDF", "IMAGE"].includes(sourceUrl.contentType)) return response.bytes;
  const body = new TextDecoder("utf-8", { fatal: false }).decode(response.bytes);
  if (looksBlocked(response.status, body)) fail("CANDIDATE_FETCH_BLOCKED", "candidate response is a block or challenge page");
  if (sourceUrl.contentType === "HTML") {
    const extract = normalizeHtml(body, source.recipe);
    if (isThinExtract(extract, source.recipe)) fail("CANDIDATE_RECIPE_THIN", "candidate extract is below the recipe floor");
    return Buffer.from(extract);
  }
  if (sourceUrl.contentType === "JSON") {
    try {
      return Buffer.from(canonicalJson(JSON.parse(body)));
    } catch {
      fail("CANDIDATE_CONTENT_INVALID", "candidate JSON response is invalid");
    }
  }
  const extract = body.replace(/\s+/g, " ").trim();
  if (Buffer.byteLength(extract) < source.recipe.minChars) fail("CANDIDATE_RECIPE_THIN", "candidate text is below the recipe floor");
  return Buffer.from(extract);
}

function registerCaptureRow(ledger, reference, createdAt) {
  const verified = readVerifiedCaptureObject(ledger.stateRoot, reference);
  const relativePath = path.relative(ledger.stateRoot, verified.path);
  if (!relativePath || relativePath.startsWith(".." + path.sep) || path.isAbsolute(relativePath)) {
    fail("CAPTURE_PATH_UNSAFE", "candidate capture escapes the state root");
  }
  ledger.db.prepare(`
    INSERT INTO capture_objects(object_hash, content_hash, byte_length, relative_path, created_at)
    VALUES (?, ?, ?, ?, ?) ON CONFLICT(object_hash) DO NOTHING
  `).run(reference.objectHash, reference.contentHash, reference.byteLength, relativePath, createdAt);
  const row = ledger.db.prepare("SELECT * FROM capture_objects WHERE object_hash=?").get(reference.objectHash);
  if (!row || row.content_hash !== reference.contentHash || Number(row.byte_length) !== reference.byteLength || row.relative_path !== relativePath) {
    fail("CAPTURE_TAMPERED", "candidate capture conflicts with its immutable ledger row");
  }
}

function receiptShape(receipt) {
  exactKeys(receipt, [
    "schemaVersion", "receiptType", "sourceId", "sourceRegistryHash", "sourceRole", "requestedUrl",
    "finalUrl", "finalHost", "allowedHosts", "redirectHosts", "sourceFetchMode", "transport", "httpStatus",
    "contentType", "selectorRef", "contentHash", "objectHash", "byteLength", "retrievedAt",
  ], "candidate receipt");
  if (receipt.schemaVersion !== 2 || receipt.receiptType !== "CANDIDATE_PINNED_FETCH" ||
    !HASH_PATTERN.test(receipt.sourceRegistryHash) || !HASH_PATTERN.test(receipt.contentHash) ||
    receipt.contentHash !== receipt.objectHash || !ROLES.has(receipt.sourceRole) ||
    receipt.transport !== "PINNED_HTTPS") {
    fail("CANDIDATE_RECEIPT_INVALID", "candidate receipt identity is invalid");
  }
  if (!Number.isSafeInteger(receipt.byteLength) || receipt.byteLength < 0 || receipt.byteLength > MAX_RESPONSE_BYTES ||
    !Number.isSafeInteger(receipt.httpStatus) || receipt.httpStatus < 200 || receipt.httpStatus >= 300) {
    fail("CANDIDATE_RECEIPT_INVALID", "candidate receipt bounds are invalid");
  }
  if (!Array.isArray(receipt.allowedHosts) || receipt.allowedHosts.length === 0 ||
    receipt.allowedHosts.some((host) => typeof host !== "string" || host !== normalizedHost(host)) ||
    new Set(receipt.allowedHosts).size !== receipt.allowedHosts.length) {
    fail("CANDIDATE_RECEIPT_INVALID", "candidate receipt host allowlist is invalid");
  }
  if (!Array.isArray(receipt.redirectHosts) || receipt.redirectHosts.length < 1 || receipt.redirectHosts.length > 6 ||
    receipt.redirectHosts.some((host) => typeof host !== "string" || host !== normalizedHost(host)) ||
    new Set(receipt.redirectHosts).size !== receipt.redirectHosts.length ||
    receipt.redirectHosts[0] !== normalizedHost(new URL(receipt.requestedUrl).hostname) ||
    receipt.redirectHosts.at(-1) !== receipt.finalHost ||
    receipt.redirectHosts.some((host) => !receipt.allowedHosts.includes(host))) {
    fail("CANDIDATE_RECEIPT_INVALID", "candidate redirect chain is invalid or outside the exact allowlist");
  }
  const retrievedAt = Date.parse(receipt.retrievedAt);
  if (!Number.isFinite(retrievedAt) || new Date(retrievedAt).toISOString() !== receipt.retrievedAt) {
    fail("CANDIDATE_RECEIPT_INVALID", "candidate receipt time is invalid");
  }
  return receipt;
}

// A registration capture cannot know its bytes before it fetches them, and a live issuer page's
// raw bytes differ on every fetch. So the source's official-host attestation intent names no
// content yet (`evidenceHash: null`); after the page passes the reviewed-page check, the intent is
// completed with the exact captured object hash and the receipt binds that completed source. The
// registered source, the gateway's intent-to-capture equality, the host attestation and the
// approval set then all bind the bytes actually captured (G1-R R0).
const DERIVED_EVIDENCE_SHAPE = "0".repeat(64);

function withAttestationEvidence(source, evidenceHash) {
  return {
    ...source,
    metadata: {
      ...source.metadata,
      officialHostAttestations: source.metadata.officialHostAttestations.map((intent) => ({ ...intent, evidenceHash })),
    },
  };
}

function registrationTemplate(source) {
  const intents = source?.metadata?.officialHostAttestations;
  if (!Array.isArray(intents) || intents.length < 1
    || intents.some((intent) => !intent || typeof intent !== "object" || intent.evidenceHash !== null)) {
    fail("REGISTRATION_EVIDENCE_HASH_MUST_BE_DERIVED", "a registration capture's attestation intent must leave evidenceHash null");
  }
  return source;
}

export async function captureCandidateSource(ledger, source, { role, url, registrationPolicyHash = null, requestScheduler = null }) {
  // No capture in this runtime starts a transport unadmitted. This catches accidental unscheduled
  // use only; the accounted entrypoint is what binds a scheduler to the acquisition ledger.
  if (typeof requestScheduler !== "function") {
    fail("CANDIDATE_REQUEST_ADMISSION_REQUIRED", "a candidate capture needs an admitting request scheduler");
  }
  // Shape-check the source as it will be registered (every field but the derived hash) before any transport.
  const template = registrationPolicyHash === null ? source : registrationTemplate(source);
  validateSource(registrationPolicyHash === null ? source : withAttestationEvidence(template, DERIVED_EVIDENCE_SHAPE), "candidate source");
  if (!ROLES.has(role)) fail("SCHEMA_INVALID", "candidate source role is invalid");
  const matching = source.urls.filter((item) => item.role === role && normalizedUrl(item.url, "source URL").href === normalizedUrl(url, "requested URL").href);
  if (matching.length !== 1) fail("CANDIDATE_URL_UNSAFE", "candidate request must identify one exact source URL and role");
  if (!source.active || source.probation.successfulNights !== 0) fail("SCHEMA_INVALID", "candidate source must be active and start at zero probation");
  const sourceUrl = matching[0];
  const allowedHosts = new Set(sourceUrl.allowedHosts.map(normalizedHost));
  // The reviewed-registration request is checked before any transport, so a misconfigured
  // request spends nothing.
  const reviewedPage = registrationPolicyHash === null ? null
    : assertReviewedRawCaptureRequest({ source, sourceUrl, registrationPolicyHash });
  const response = await controlledCandidateFetch(sourceUrl, requestScheduler);
  const finalUrl = normalizedUrl(response.finalUrl, "final URL");
  if (!allowedHosts.has(normalizedHost(finalUrl.hostname))) fail("CANDIDATE_REDIRECT_UNSAFE", "candidate final host is outside the exact allowlist");
  const ordinaryBytes = capturedBytes(source, sourceUrl, response);
  let bytes = ordinaryBytes;
  if (registrationPolicyHash !== null) {
    bytes = response.bytes;
    if (!reviewedPage.pageMatches(bytes, response.responseContentType)) {
      fail("REGISTRATION_CAPTURE_EXTRACT_UNREVIEWED", "raw issuer page's source-visible text differs from the reviewed page");
    }
  }
  const retrievedAt = new Date().toISOString();
  const contentReference = persistCaptureObject(ledger.stateRoot, bytes);
  const boundSource = registrationPolicyHash === null ? source : withAttestationEvidence(template, contentReference.objectHash);
  validateSource(boundSource, "candidate source");
  const receipt = receiptShape({
    schemaVersion: 2,
    receiptType: "CANDIDATE_PINNED_FETCH",
    sourceId: source.sourceId,
    sourceRegistryHash: hashJson(boundSource),
    sourceRole: role,
    requestedUrl: normalizedUrl(sourceUrl.url, "source URL").href,
    finalUrl: finalUrl.href,
    finalHost: normalizedHost(finalUrl.hostname),
    allowedHosts: [...allowedHosts].sort(),
    redirectHosts: [...new Set(response.redirectHosts.map(normalizedHost))],
    sourceFetchMode: source.fetchMode,
    transport: "PINNED_HTTPS",
    httpStatus: response.status,
    contentType: response.contentType,
    selectorRef: null,
    contentHash: contentReference.contentHash,
    objectHash: contentReference.objectHash,
    byteLength: contentReference.byteLength,
    retrievedAt,
  });
  const receiptReference = persistCaptureObject(ledger.stateRoot, Buffer.from(canonicalJson(receipt) + "\n"));
  ledger.db.exec("BEGIN IMMEDIATE");
  try {
    registerCaptureRow(ledger, contentReference, retrievedAt);
    registerCaptureRow(ledger, receiptReference, retrievedAt);
    ledger.db.prepare(`
      INSERT INTO candidate_capture_receipts(
        receipt_hash, source_id, source_registry_hash, source_role, requested_url, final_url,
        final_host, allowed_hosts_json, redirect_hosts_json, fetch_mode, http_status, content_type, selector_ref,
        content_object_hash, content_hash, byte_length, retrieved_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(receipt_hash) DO NOTHING
    `).run(
      receiptReference.objectHash,
      receipt.sourceId,
      receipt.sourceRegistryHash,
      receipt.sourceRole,
      receipt.requestedUrl,
      receipt.finalUrl,
      receipt.finalHost,
      canonicalJson(receipt.allowedHosts),
      canonicalJson(receipt.redirectHosts),
      receipt.sourceFetchMode,
      receipt.httpStatus,
      receipt.contentType,
      receipt.selectorRef,
      receipt.objectHash,
      receipt.contentHash,
      receipt.byteLength,
      receipt.retrievedAt,
      retrievedAt,
    );
    ledger.db.exec("COMMIT");
  } catch (error) {
    try {
      ledger.db.exec("ROLLBACK");
    } catch {
      // Preserve the original registration error.
    }
    throw error;
  }
  return {
    sourceId: source.sourceId,
    sourceRole: role,
    requestedUrl: receipt.requestedUrl,
    finalUrl: receipt.finalUrl,
    contentHash: receipt.contentHash,
    objectHash: receipt.objectHash,
    byteLength: receipt.byteLength,
    retrievedAt: receipt.retrievedAt,
    selectorRef: receipt.selectorRef,
    receiptHash: receiptReference.objectHash,
  };
}

export function readVerifiedCandidateCapture(ledger, source, citation) {
  if (!HASH_PATTERN.test(String(citation?.receiptHash || ""))) fail("CANDIDATE_RECEIPT_REQUIRED", "candidate citation lacks a verified fetch receipt");
  const row = ledger.db.prepare("SELECT * FROM candidate_capture_receipts WHERE receipt_hash=?").get(citation.receiptHash);
  if (!row) fail("CANDIDATE_RECEIPT_REQUIRED", "candidate citation is not registered by the controlled fetch ingress");
  const receiptObject = readVerifiedCaptureObject(ledger.stateRoot, {
    contentHash: row.receipt_hash,
    objectHash: row.receipt_hash,
    byteLength: Number(ledger.db.prepare("SELECT byte_length FROM capture_objects WHERE object_hash=?").get(row.receipt_hash)?.byte_length),
  });
  let receipt;
  try {
    receipt = receiptShape(JSON.parse(receiptObject.bytes.toString("utf8")));
  } catch (error) {
    if (error instanceof ControlPlaneError) throw error;
    fail("CANDIDATE_RECEIPT_INVALID", "candidate receipt JSON is invalid");
  }
  if (canonicalJson(receipt) + "\n" !== receiptObject.bytes.toString("utf8")) fail("CANDIDATE_RECEIPT_INVALID", "candidate receipt is not canonical");
  const sourceUrl = source.urls.find((item) => item.role === citation.sourceRole &&
    normalizedUrl(item.url, "source URL").href === normalizedUrl(citation.requestedUrl, "citation requested URL").href);
  if (!sourceUrl || source.sourceId !== citation.sourceId || receipt.sourceRegistryHash !== hashJson(source) ||
    receipt.sourceId !== source.sourceId || receipt.sourceRole !== citation.sourceRole ||
    receipt.requestedUrl !== normalizedUrl(citation.requestedUrl, "citation requested URL").href ||
    receipt.finalUrl !== normalizedUrl(citation.finalUrl, "citation final URL").href ||
    receipt.finalHost !== normalizedHost(new URL(citation.finalUrl).hostname) ||
    !sourceUrl.allowedHosts.map(normalizedHost).includes(receipt.finalHost) ||
    receipt.contentHash !== citation.contentHash || receipt.objectHash !== citation.objectHash ||
    receipt.byteLength !== citation.byteLength || receipt.retrievedAt !== citation.retrievedAt ||
    receipt.selectorRef !== citation.selectorRef || row.source_id !== receipt.sourceId ||
    row.source_registry_hash !== receipt.sourceRegistryHash || row.source_role !== receipt.sourceRole ||
    row.requested_url !== receipt.requestedUrl || row.final_url !== receipt.finalUrl || row.final_host !== receipt.finalHost ||
    row.allowed_hosts_json !== canonicalJson(receipt.allowedHosts) ||
    row.redirect_hosts_json !== canonicalJson(receipt.redirectHosts) || row.fetch_mode !== receipt.sourceFetchMode ||
    Number(row.http_status) !== receipt.httpStatus || row.content_type !== receipt.contentType ||
    row.selector_ref !== receipt.selectorRef || row.content_object_hash !== receipt.objectHash ||
    row.content_hash !== receipt.contentHash || Number(row.byte_length) !== receipt.byteLength || row.retrieved_at !== receipt.retrievedAt) {
    fail("CANDIDATE_RECEIPT_MISMATCH", "candidate citation differs from its exact source-bound fetch receipt");
  }
  const content = readVerifiedCaptureObject(ledger.stateRoot, citation);
  return { receipt, bytes: content.bytes, receiptHash: citation.receiptHash };
}
