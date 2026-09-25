// A reviewed alternative to an issuer-authored canonical scope marker for source registration.
// The proposal gateway calls this only for its explicit schema-2 registration route, after
// readVerifiedCandidateCapture has bound the citation to controlled capture ingress.
import crypto from "node:crypto";
import fs from "node:fs";
import { canonicalJson } from "./control-plane.mjs";
import {
  interpretCatalogRecordHtmlDocument, renderedCatalogRecordHtmlProofScope,
} from "./catalog-record-html-proof.mjs";
import {
  assertPilotProofSpecCovers, readPilotPageFact, validatePilotProofSpec,
} from "./pilot-proof-spec.mjs";

const POLICY_SHA256 = "f22fc599d8c351076200b63e80d05dd802d72a421301b3fe424b3a2ce8d80994";
const HASH = /^[a-f0-9]{64}$/u;
const sha256 = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");
const fail = (code) => { throw Object.assign(new TypeError("real-page registration: " + code), { code }); };
const equal = (left, right) => canonicalJson(left) === canonicalJson(right);

function readPinnedJson(name, expectedHash) {
  const bytes = fs.readFileSync(new URL(name, import.meta.url));
  if (sha256(bytes) !== expectedHash) fail("REGISTRATION_POLICY_DRIFT");
  return JSON.parse(bytes);
}

function reviewedPolicy(packet) {
  if (packet.schemaVersion !== 2 || packet.registrationPolicyHash !== POLICY_SHA256
    || packet.kind !== "EXPANSION_CANDIDATE" || packet.mutation?.operation !== "ADD_SOURCE") {
    fail("REGISTRATION_POLICY_MISMATCH");
  }
  const policy = readPinnedJson("./pilot-registration-policy.json", POLICY_SHA256);
  if (policy.schemaVersion !== 3 || policy.type !== "reviewed-real-page-source-registration"
    || policy.records.length !== 1) fail("REGISTRATION_POLICY_INVALID");
  const manifest = readPinnedJson("./pilot-manifest.json", policy.reviewedPilotManifestSha256);
  const spec = validatePilotProofSpec(readPinnedJson("./pilot-record-proof-spec.json", policy.reviewedProofSpecSha256));
  const reviewed = policy.records[0];
  const selected = manifest.selectedRecords.find((row) => row.surfaceId === reviewed.surfaceId && row.recordId === reviewed.recordId);
  const specEntry = spec.records.find((row) => row.surfaceId === reviewed.surfaceId && row.recordId === reviewed.recordId);
  if (!selected || !specEntry || !equal(specEntry, reviewed.proofSpec)
    || selected.sourceUrl !== reviewed.sourceUrl || selected.recordValueHash !== reviewed.recordValueHash
    || selected.proofTargetHash !== reviewed.proofTargetHash || selected.sourceHost !== "www.paypal.com"
    || !equal(selected.allowedHosts, ["www.paypal.com"]) || reviewed.pageShape !== "SINGLE_PRODUCT") {
    fail("REGISTRATION_POLICY_INVALID");
  }
  reviewedBytePolicy(reviewed);
  return reviewed;
}

// Registration byte policy v3 (S3b). Live issuer pages differ per response in scripts and
// nonces, so what is reviewed is the page as the shared HTML5 interpretation reads it (the same
// interpretation every daily capture is read through): the exact proof extract, derived by the
// pinned reader and interpreter, the one document title, and the exact set of disclosure panels
// read. Where a browser would place text (before, after or around the body) is decided by the
// parser, so no frame rule is needed. Script, noscript, CSS-generated and attribute content is
// retained as provenance, never reviewed or read. The raw page stays the retained capture.
function reviewedBytePolicy(reviewed) {
  const bytePolicy = reviewed.registrationBytePolicy;
  if (!bytePolicy || bytePolicy.mode !== "REVIEWED_PROOF_EXTRACT_EXACT_V1"
    || bytePolicy.proofReaderPath !== "lib/catalog-record-html-proof.mjs"
    || bytePolicy.interpreterPath !== "lib/source-visible-html.mjs"
    || bytePolicy.proofMode !== "SOURCE_VISIBLE_STRUCTURAL_SCOPE_V2"
    || bytePolicy.reviewedScopeMode !== "DEDICATED_SOURCE_DOMINANT_IDENTITY"
    || bytePolicy.documentInterpretation !== "SOURCE_VISIBLE_HTML5_DOM_V3"
    || typeof bytePolicy.reviewedTitle !== "string" || bytePolicy.reviewedTitle.length < 1
    || !Array.isArray(bytePolicy.reviewedDisclosedIds)
    || !bytePolicy.reviewedDisclosedIds.every((id) => typeof id === "string" && id.length > 0)
    || !HASH.test(bytePolicy.proofReaderSha256) || !HASH.test(bytePolicy.interpreterSha256)
    || !HASH.test(bytePolicy.proofExtractSha256)) {
    fail("REGISTRATION_POLICY_INVALID");
  }
  if (sha256(fs.readFileSync(new URL("./catalog-record-html-proof.mjs", import.meta.url))) !== bytePolicy.proofReaderSha256
    || sha256(fs.readFileSync(new URL("./source-visible-html.mjs", import.meta.url))) !== bytePolicy.interpreterSha256) {
    fail("REGISTRATION_POLICY_READER_MISMATCH");
  }
  return bytePolicy;
}

// The reviewed page, and nothing more: the same extract, the one title, the same disclosure panels,
// and the record's identity still dominating once every rival name the page carries is counted
// (hidden or not), exactly as the gateway and the daily reader will count it.
function reviewedPageMatches(reviewed, bytePolicy, bytes) {
  let document;
  try {
    document = interpretCatalogRecordHtmlDocument({ captureBytes: bytes });
  } catch {
    return false;
  }
  if (!(document.titleElementCount === 1 && document.title === bytePolicy.reviewedTitle
    && equal(document.report.disclosedIds, bytePolicy.reviewedDisclosedIds)
    && sha256(document.extract) === bytePolicy.proofExtractSha256)) return false;
  const scoped = renderedCatalogRecordHtmlProofScope({ extractText: document.extract.toString("utf8"), captureBytes: bytes,
    recordIdentity: reviewed.recordIdentity, siblingRecordIdentities: [], competingRecordIdentities: reviewed.competingRecordIdentities });
  return scoped.errors.length === 0 && scoped.scopeMode === bytePolicy.reviewedScopeMode;
}

/** The controlled network ingress may retain raw HTML only for this exact reviewed source,
 * and only when its server-rendered source-visible text is the reviewed one. */
export function assertReviewedRawCaptureRequest({ source, sourceUrl, registrationPolicyHash }) {
  const reviewed = reviewedPolicy({ schemaVersion: 2, registrationPolicyHash,
    kind: "EXPANSION_CANDIDATE", mutation: { operation: "ADD_SOURCE" } });
  if (source.fetchMode !== "HTTP" || source.urls.length !== 1 || source.facts.length !== 1
    || !equal(source.facts[0], reviewed.sourceFact) || sourceUrl.url !== reviewed.sourceUrl
    || sourceUrl.role !== "PRIMARY" || sourceUrl.contentType !== "HTML" || sourceUrl.selector !== null
    || !equal(sourceUrl.allowedHosts.map((host) => host.replace(/^www\./u, "")).sort(), reviewed.allowedHosts)
    || source.recipe.selectors.length !== 0 || source.recipe.dropPatterns.length !== 0) {
    fail("REGISTRATION_RAW_CAPTURE_UNAUTHORIZED");
  }
  const bytePolicy = reviewedBytePolicy(reviewed);
  return Object.freeze({
    pageMatches: (bytes, responseContentType) => responseCharsetIsUtf8(responseContentType)
      && reviewedPageMatches(reviewed, bytePolicy, bytes),
  });
}

// The product is the page's one document title and its one rendered h1, as the interpretation
// reads them from the tree (a heading's markup, hidden headings and template titles are not read).
function productHeading(document, expectedName) {
  const normalized = (value) => value.replace(/[®™℠]/gu, "").replace(/\s+/gu, " ").trim();
  const name = normalized(expectedName);
  if (document.titleElementCount !== 1 || typeof document.title !== "string" || document.h1.length !== 1
    || normalized(document.h1[0]) !== name || !normalized(document.title).startsWith(name + ":")) {
    fail("REGISTRATION_PRODUCT_IDENTITY_UNPROVEN");
  }
}

// A response's HTTP charset outranks any in-page declaration in a browser: it must be UTF-8 or
// absent. The receipt keeps only the media type, so this is checked at the ingress, on the response.
function responseCharsetIsUtf8(contentType) {
  if (contentType === undefined || contentType === null) return true;
  if (typeof contentType !== "string") return false;
  const charset = /;\s*charset\s*=\s*["']?([^"';\s]+)/iu.exec(contentType);
  return !charset || ["utf-8", "utf8"].includes(charset[1].toLowerCase());
}

/** Verify one candidate finding against the exact reviewed policy and the verified capture. */
export function verifyReviewedRealPageFinding({ packet, source, finding, citation, capture }) {
  const reviewed = reviewedPolicy(packet);
  const { receipt, bytes } = capture;
  const [sourceUrl] = source.urls;
  if (source.facts.length !== 1 || !equal(source.facts[0], reviewed.sourceFact)
    || source.urls.length !== 1 || source.fetchMode !== "HTTP" || !sourceUrl
    || sourceUrl.url !== reviewed.sourceUrl || sourceUrl.role !== "PRIMARY"
    || sourceUrl.contentType !== "HTML" || sourceUrl.selector !== null
    || !equal(sourceUrl.allowedHosts.map((host) => host.replace(/^www\./u, "")).sort(), reviewed.allowedHosts)
    || source.recipe.selectors.length !== 0 || source.recipe.dropPatterns.length !== 0
    || finding.factId !== reviewed.recordId || finding.surfaceId !== reviewed.surfaceId
    || citation.sourceRole !== "PRIMARY" || citation.sourceId !== source.sourceId
    || !(["CANDIDATE_PINNED_FETCH", "TEST_RETAINED_PACKAGE_REPLAY"].includes(receipt.receiptType))
    || !(["PINNED_HTTPS", "TEST_RETAINED_PACKAGE_REPLAY"].includes(receipt.transport))
    || (receipt.receiptType === "CANDIDATE_PINNED_FETCH") !== (receipt.transport === "PINNED_HTTPS")
    || receipt.requestedUrl !== reviewed.sourceUrl || !reviewed.allowedFinalUrls.includes(receipt.finalUrl)
    || !equal(receipt.allowedHosts, reviewed.allowedHosts)
    || !equal(receipt.redirectHosts, reviewed.allowedRedirectHosts)
    || receipt.contentHash !== sha256(bytes) || receipt.byteLength !== bytes.length
    || !reviewedPageMatches(reviewed, reviewedBytePolicy(reviewed), bytes)
    || (receipt.receiptType === "TEST_RETAINED_PACKAGE_REPLAY"
      && (receipt.contentHash !== reviewed.historicalExample.rawSha256
        || receipt.retrievedAt !== reviewed.historicalExample.retrievedAt
        || receipt.replayPackageSha256 !== reviewed.historicalExample.retainedPackageSha256))) {
    fail("REGISTRATION_BINDING_MISMATCH");
  }
  const record = { surfaceId: reviewed.surfaceId, recordId: reviewed.recordId,
    requiredAssertions: reviewed.requiredAssertions,
    sourceSiblingRosters: [{ url: reviewed.sourceUrl, siblings: [] }] };
  assertPilotProofSpecCovers(reviewed.proofSpec, record, reviewed.sourceUrl);
  const document = interpretCatalogRecordHtmlDocument({ captureBytes: bytes });
  productHeading(document, reviewed.requiredAssertions.find((row) => row.fieldPath === "/cardKey")?.value);
  const extractText = document.extract.toString("utf8");
  const scoped = renderedCatalogRecordHtmlProofScope({ extractText, captureBytes: bytes,
    recordIdentity: reviewed.recordIdentity, siblingRecordIdentities: [],
    competingRecordIdentities: reviewed.competingRecordIdentities });
  if (scoped.errors.length !== 0) fail("REGISTRATION_PRODUCT_IDENTITY_UNPROVEN");
  for (const assertion of reviewed.requiredAssertions) {
    const entry = reviewed.proofSpec.assertions.find((row) => row.fieldPath === assertion.fieldPath);
    if (entry.basis === "TRANSPORT_RECEIPT") {
      if (assertion.value !== receipt.requestedUrl) fail("REGISTRATION_SOURCE_PROOF_MISMATCH");
    } else if (entry.basis === "INTERNAL_REVIEW_METADATA") {
      if (assertion.fieldPath !== "/lastReviewed") fail("REGISTRATION_METADATA_BASIS_INVALID");
    } else {
      readPilotPageFact({ entry, assertion, scopeText: scoped.scope, recordId: reviewed.recordId });
    }
  }
  return Object.freeze({ policyHash: POLICY_SHA256, sourceId: source.sourceId,
    recordId: reviewed.recordId, captureHash: sha256(bytes), receiptHash: capture.receiptHash });
}
