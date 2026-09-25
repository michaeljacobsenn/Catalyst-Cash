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

const POLICY_SHA256 = "cab42a132a0e71754d170aaae8f06d8679244296930f692c3354b6871ffb6f2b";
const HASH = /^[a-f0-9]{64}$/u;
const HEAD_TAGS = new Set(["!doctype", "html", "head", "meta", "link", "base", "noscript"]);
// Markup on which these regular expressions (and the pinned reader's) and an HTML parser end a
// comment, raw-text element or tag at different places, so text a browser renders could hide
// from both. A reviewed page carries none of it; a page that does is refused whole.
const PARSER_DIVERGENCE = [
  /<!---?>|--!>/u,
  /<\/(?:script|style|template|title|noscript|textarea|xmp|iframe|noembed|noframes|plaintext)(?!\s*>)/iu,
  /<plaintext[\s/>]|<!\[CDATA\[|<\?|<!(?!--|doctype[\s>])/iu,
];
const HEAD_TAG = /<(\/?)(!doctype|[a-z][a-z0-9-]*)(?=[\s/>])[^>]*>/giu;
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
  if (policy.schemaVersion !== 2 || policy.type !== "reviewed-real-page-source-registration"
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

// Registration byte policy v2 (R-2). Live issuer pages differ per response in scripts and
// nonces, so what is reviewed is the page's server-rendered source-visible text: the exact
// proof extract this runtime's reader derives from the raw page (bound to that reader's
// bytes), the exact <title>, and a page frame with nothing after its one </body>. Script,
// noscript, CSS-generated and attribute content is retained as provenance, never reviewed
// or read here. The raw page stays the retained capture and its hash the capture identity.
function reviewedBytePolicy(reviewed) {
  const bytePolicy = reviewed.registrationBytePolicy;
  if (!bytePolicy || bytePolicy.mode !== "REVIEWED_PROOF_EXTRACT_EXACT_V1"
    || bytePolicy.proofReaderPath !== "lib/catalog-record-html-proof.mjs"
    || bytePolicy.proofMode !== "SOURCE_VISIBLE_STRUCTURAL_SCOPE_V2"
    || bytePolicy.reviewedScopeMode !== "DEDICATED_SOURCE_DOMINANT_IDENTITY"
    || bytePolicy.pageFrame !== "ONE_BODY_NOTHING_AFTER_BODY_BUT_HTML_CLOSE"
    || typeof bytePolicy.reviewedTitle !== "string" || bytePolicy.reviewedTitle.length < 1
    || !HASH.test(bytePolicy.proofReaderSha256) || !HASH.test(bytePolicy.proofExtractSha256)) {
    fail("REGISTRATION_POLICY_INVALID");
  }
  if (sha256(fs.readFileSync(new URL("./catalog-record-html-proof.mjs", import.meta.url))) !== bytePolicy.proofReaderSha256) {
    fail("REGISTRATION_POLICY_READER_MISMATCH");
  }
  return bytePolicy;
}

function reviewedPageMatches(bytePolicy, bytes) {
  let html, extract;
  try {
    html = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    extract = deriveCatalogRecordHtmlProofExtract({ captureBytes: bytes });
  } catch {
    return false;
  }
  // The reader keeps only the first body, while browsers and the downstream evaluator also render
  // flow content found before it or after it. So the reviewed frame admits, before the first
  // <body, only head elements (script, style, template and title content opaque; no text), and
  // after the first </body> only </html>. Titles are counted as parsers see them (<title/> too).
  const open = html.search(/<body[\s>]/iu);
  const close = html.search(/<\/body\s*>/iu);
  if (open < 0 || (html.match(/<body[\s>]/giu) || []).length !== 1
    || PARSER_DIVERGENCE.some((pattern) => pattern.test(html))) return false;
  // Raw-text elements first (a "<!--" inside a script is script text), then comments.
  const head = html.slice(0, open).replace(/<(script|style|template|title)(?=[\s/>])[^>]*>[\s\S]*?<\/\1\s*>/giu, "")
    .replace(/<!--[\s\S]*?-->/gu, "");
  const headTags = [...head.matchAll(HEAD_TAG)].map((match) => match[2].toLowerCase());
  const titles = [...html.matchAll(/<title(?:\s[^>]*)?>([^<]*)<\/title>/giu)].map((match) => match[1]);
  return headTags.every((tag) => HEAD_TAGS.has(tag)) && /^\s*$/u.test(head.replace(HEAD_TAG, ""))
    && /^<\/body\s*>\s*(?:<\/html\s*>\s*)?$/iu.test(html.slice(close))
    && (html.match(/<title[\s/>]/giu) || []).length === 1 && titles.length === 1 && titles[0] === bytePolicy.reviewedTitle
    && sha256(extract) === bytePolicy.proofExtractSha256;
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
  return Object.freeze({ pageMatches: (bytes) => reviewedPageMatches(bytePolicy, bytes) });
}

function productHeading(bytes, expectedName) {
  const html = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  const normalized = (value) => value.replace(/[®™℠]/gu, "").replace(/\s+/gu, " ").trim();
  const titles = [...html.matchAll(/<title(?:\s[^>]*)?>([^<]*)<\/title>/giu)].map((match) => normalized(match[1]));
  const headings = [...html.matchAll(/<h1(?:\s[^>]*)?>([^<]*)<\/h1>/giu)].map((match) => normalized(match[1]));
  const name = normalized(expectedName);
  if (titles.length !== 1 || (html.match(/<title[\s/>]/giu) || []).length !== 1 || headings.length !== 1 || headings[0] !== name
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
    || !reviewedPageMatches(reviewedBytePolicy(reviewed), bytes)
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
