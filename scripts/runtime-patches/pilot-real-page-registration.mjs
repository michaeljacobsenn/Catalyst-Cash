// A reviewed alternative to an issuer-authored canonical scope marker for source registration.
// The proposal gateway calls this only for its explicit schema-2 registration route, after
// readVerifiedCandidateCapture has bound the citation to controlled capture ingress.
import crypto from "node:crypto";
import fs from "node:fs";
import { canonicalJson } from "./control-plane.mjs";
import {
  deriveCatalogRecordHtmlProofExtract, renderedCatalogRecordHtmlProofScope,
} from "./catalog-record-html-proof.mjs";
import {
  assertPilotProofSpecCovers, readPilotPageFact, validatePilotProofSpec,
} from "./pilot-proof-spec.mjs";

const POLICY_SHA256 = "89070ae6a3a51643a2cf0edd449bc3c7a7ac67b788e5f1b478312062d9cc9523";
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
  if (policy.schemaVersion !== 1 || policy.type !== "reviewed-real-page-source-registration"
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
  return reviewed;
}

/** The controlled network ingress may retain HTML only for this exact reviewed source. */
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
  return reviewed.historicalExample.rawSha256;
}

function productHeading(bytes, expectedName) {
  const html = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  const normalized = (value) => value.replace(/[®™℠]/gu, "").replace(/\s+/gu, " ").trim();
  const titles = [...html.matchAll(/<title(?:\s[^>]*)?>([^<]*)<\/title>/giu)].map((match) => normalized(match[1]));
  const headings = [...html.matchAll(/<h1(?:\s[^>]*)?>([^<]*)<\/h1>/giu)].map((match) => normalized(match[1]));
  const name = normalized(expectedName);
  if (titles.length !== 1 || headings.length !== 1 || headings[0] !== name
    || !titles[0].startsWith(name + ":")) fail("REGISTRATION_PRODUCT_IDENTITY_UNPROVEN");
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
    || receipt.contentHash !== reviewed.historicalExample.rawSha256
    || (receipt.receiptType === "TEST_RETAINED_PACKAGE_REPLAY"
      && (receipt.retrievedAt !== reviewed.historicalExample.retrievedAt
        || receipt.replayPackageSha256 !== reviewed.historicalExample.retainedPackageSha256))) {
    fail("REGISTRATION_BINDING_MISMATCH");
  }
  const record = { surfaceId: reviewed.surfaceId, recordId: reviewed.recordId,
    requiredAssertions: reviewed.requiredAssertions,
    sourceSiblingRosters: [{ url: reviewed.sourceUrl, siblings: [] }] };
  assertPilotProofSpecCovers(reviewed.proofSpec, record, reviewed.sourceUrl);
  productHeading(bytes, reviewed.requiredAssertions.find((row) => row.fieldPath === "/cardKey")?.value);
  const extractText = deriveCatalogRecordHtmlProofExtract({ captureBytes: bytes }).toString("utf8");
  const scoped = renderedCatalogRecordHtmlProofScope({ extractText,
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
