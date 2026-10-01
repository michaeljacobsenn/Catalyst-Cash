// A reviewed alternative to an issuer-authored canonical scope marker for source registration.
// The proposal gateway calls this only for its explicit schema-2 registration route, after
// readVerifiedCandidateCapture has bound the citation to controlled capture ingress.
import crypto from "node:crypto";
import fs from "node:fs";
import { canonicalJson } from "./control-plane.mjs";
import {
  catalogRecordHtmlProofReviewedIdentityAliases, interpretCatalogRecordHtmlDocument, renderedCatalogRecordHtmlProofScope,
} from "./catalog-record-html-proof.mjs";
import {
  assertPilotProofSpecCovers, readPilotPageFact, validatePilotProofSpec,
} from "./pilot-proof-spec.mjs";
import { loadCoverageRoster } from "./governed-release.mjs";

const POLICY_SHA256 = "6b3d95ce0986bf74ccaf742a8d2518de43ecfa0342b77faabd40d2ce02c22ebf";
const HASH = /^[a-f0-9]{64}$/u;
const sha256 = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");
const fail = (code) => { throw Object.assign(new TypeError("real-page registration: " + code), { code }); };
const equal = (left, right) => canonicalJson(left) === canonicalJson(right);

// G1-R: the one source shape a reviewed registration may register under — the production
// derivation in scripts/freshness-pilot-registration-source.mjs — pinned so the route accepts no
// other id, recipe, probation, exception or metadata.
const SOURCE_ID_PREFIX = "pilot-registration:";
const REGISTRATION_RECIPE = Object.freeze({ version: "pilot-real-page-registration-v1", minChars: 1, selectors: [],
  dropPatterns: [], attributeAllowlist: [], expectedContentType: "HTML" });
const REGISTRATION_PROBATION = Object.freeze({ requiredSuccesses: 1, successfulNights: 0 });
const HOST_REVIEWER = "catalog-independent-safety-net";
const HOST_APPROVER = "catalog-maintenance-judge";
// The governed release a registration binds to is at most as old as the governed bundle may be.
const MAX_GOVERNED_RELEASE_AGE_MS = 7 * 86_400_000;
const CLOCK_SKEW_MS = 5 * 60_000;

function readPinnedJson(name, expectedHash) {
  const bytes = fs.readFileSync(new URL(name, import.meta.url));
  if (sha256(bytes) !== expectedHash) fail("REGISTRATION_POLICY_DRIFT");
  return JSON.parse(bytes);
}

// The reviewed record for one requested source URL. Every record in the pinned policy is checked
// against the pinned manifest and spec before any is used; a URL no record names is refused with the
// caller's code. A record is registered only for its own source, on its own host.
function reviewedPolicy(packet, requestedUrl, unmatchedCode) {
  if (packet.schemaVersion !== 2 || packet.registrationPolicyHash !== POLICY_SHA256
    || packet.kind !== "EXPANSION_CANDIDATE" || packet.mutation?.operation !== "ADD_SOURCE") {
    fail("REGISTRATION_POLICY_MISMATCH");
  }
  const policy = readPinnedJson("./pilot-registration-policy.json", POLICY_SHA256);
  if (policy.schemaVersion !== 3 || policy.type !== "reviewed-real-page-source-registration"
    || !Array.isArray(policy.records) || policy.records.length < 1
    || new Set(policy.records.map((row) => row.sourceUrl)).size !== policy.records.length
    || new Set(policy.records.map((row) => row.surfaceId + "\u0000" + row.recordId)).size !== policy.records.length) {
    fail("REGISTRATION_POLICY_INVALID");
  }
  const manifest = readPinnedJson("./pilot-manifest.json", policy.reviewedPilotManifestSha256);
  const spec = validatePilotProofSpec(readPinnedJson("./pilot-record-proof-spec.json", policy.reviewedProofSpecSha256));
  for (const reviewed of policy.records) {
    const selected = manifest.selectedRecords.find((row) => row.surfaceId === reviewed.surfaceId && row.recordId === reviewed.recordId);
    const specEntry = spec.records.find((row) => row.surfaceId === reviewed.surfaceId && row.recordId === reviewed.recordId);
    if (!selected || !specEntry || !equal(specEntry, reviewed.proofSpec)
      || selected.sourceUrl !== reviewed.sourceUrl || selected.recordValueHash !== reviewed.recordValueHash
      || selected.proofTargetHash !== reviewed.proofTargetHash
      || selected.sourceHost !== new URL(reviewed.sourceUrl).hostname
      || !equal(selected.allowedHosts, [selected.sourceHost]) || reviewed.pageShape !== "SINGLE_PRODUCT") {
      fail("REGISTRATION_POLICY_INVALID");
    }
    reviewedBytePolicy(reviewed);
  }
  const reviewed = policy.records.find((row) => row.sourceUrl === requestedUrl);
  if (!reviewed) fail(unmatchedCode);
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
    || !HASH.test(bytePolicy.proofExtractSha256) || !reviewedProductHeading(reviewed, bytePolicy.productHeading)) {
    fail("REGISTRATION_POLICY_INVALID");
  }
  if (sha256(fs.readFileSync(new URL("./catalog-record-html-proof.mjs", import.meta.url))) !== bytePolicy.proofReaderSha256
    || sha256(fs.readFileSync(new URL("./source-visible-html.mjs", import.meta.url))) !== bytePolicy.interpreterSha256) {
    fail("REGISTRATION_POLICY_READER_MISMATCH");
  }
  return bytePolicy;
}

// Where the page names its product: the one document title starts with the name and its reviewed
// separator, and the one rendered h1 either is that name ("NAME") or, as reviewed, names no product
// ("UNNAMED"). The name is the record's catalog value, or a reviewed alias the accepted reader applies
// to this record for this very source; nothing else may name the product.
function reviewedProductHeading(reviewed, heading) {
  if (!heading || typeof heading !== "object" || Array.isArray(heading)
    || JSON.stringify(Object.keys(heading).sort()) !== JSON.stringify(["h1", "name", "titleSeparator"])
    || typeof heading.name !== "string" || ![":", " |"].includes(heading.titleSeparator)
    || !["NAME", "UNNAMED"].includes(heading.h1)) return false;
  const catalogName = reviewed.requiredAssertions?.find((row) => row.fieldPath === "/cardKey")?.value;
  if (heading.name === catalogName) return true;
  const entry = (catalogRecordHtmlProofReviewedIdentityAliases() || []).find((candidate) =>
    candidate.canonicalEntityId === reviewed.recordIdentity?.canonicalEntityId && candidate.fieldPath === "/cardKey");
  return Boolean(entry) && entry.value === catalogName && entry.sourceUrl === reviewed.sourceUrl
    && entry.aliases.includes(heading.name);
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
    recordIdentity: reviewed.recordIdentity, siblingRecordIdentities: [], competingRecordIdentities: reviewed.competingRecordIdentities,
    sourceUrl: reviewed.sourceUrl });
  return scoped.errors.length === 0 && scoped.scopeMode === bytePolicy.reviewedScopeMode;
}

/** The deterministic id a reviewed record registers under. */
export function reviewedRegistrationSourceId(reviewed) {
  // The record and URL only: the policy version is bound separately by registrationPolicyHash.
  return SOURCE_ID_PREFIX + sha256(canonicalJson({ recordId: reviewed.recordId, sourceUrl: reviewed.sourceUrl })).slice(0, 48);
}

// The capture takes the template (attestation evidence not yet known); the gateway sees the
// source completed with the captured bytes' hash (G1-R R0).
function assertReviewedSourceShape(source, reviewed, { template }) {
  const intents = source.metadata?.officialHostAttestations;
  if (source.sourceId !== reviewedRegistrationSourceId(reviewed) || !equal(source.recipe, REGISTRATION_RECIPE)
    || !equal(source.probation, REGISTRATION_PROBATION) || source.singleSourceException !== null || source.active !== true
    || !equal(Object.keys(source.metadata || {}).sort(), ["officialHostAttestations"]) || !Array.isArray(intents)
    || !equal(intents.map((intent) => intent?.hostname).sort(), reviewed.allowedRedirectHosts)
    || intents.some((intent) => intent.reviewedBy !== HOST_REVIEWER || intent.approvedBy !== HOST_APPROVER
      || (template ? intent.evidenceHash !== null : !HASH.test(intent.evidenceHash || "")))) {
    fail("REGISTRATION_SOURCE_SHAPE_UNREVIEWED");
  }
}

/**
 * G1-R R1: a schema-2 fact that is exactly the pinned policy's reviewed fact proves the record's
 * identity at its reviewed URL and nothing else; the surface's lifecycle fields stay governed by
 * the catalog record and its release. Such a registered fact is never eligible for surface
 * maintenance (MISSING_LIFECYCLE); the pilot path proves values through its own anchor.
 */
export function isReviewedRegistrationFact(packet, source, fact) {
  if (packet?.schemaVersion !== 2) return false;
  const reviewed = reviewedPolicy(packet, source?.urls?.[0]?.url, "REGISTRATION_BINDING_MISMATCH");
  return Array.isArray(source.facts) && source.facts.length === 1 && equal(fact, reviewed.sourceFact);
}

/**
 * G1-R R3': for a schema-2 registration the contract evidence is the registered governed release
 * itself, verified here from the ledger: it is the current one, no older than the governed bundle
 * may be, its contract and census are what the ledger is synchronized to, and each cited surface's
 * coverage roster reads back byte-exact. `contractEvidenceHashes` must echo exactly those rosters
 * and the census hash, binding the proposer to the release it saw. They are not resolved as
 * durable ledger evidence (a roster is a release file; the census bytes live in the bundle).
 * Dropped relative to a coverage attempt: the attempt-time registry binding, the census 24 h and
 * surface SLA windows, the unowned-count check and the inventory recount; the release was checked
 * against its signed binding at coverage-sync, and apply serializes mutations by manifest hash.
 */
export function verifyGovernedRegistrationContract(ledger, surfaceIds, contractEvidenceHashes, now = ledger.clock()) {
  const releaseId = ledger.getMeta("governed_release_id");
  const generatedAtMs = Date.parse(ledger.getMeta("governed_release_generated_at") || "");
  const nowMs = now.getTime();
  if (!releaseId || !Number.isFinite(generatedAtMs) || generatedAtMs > nowMs + CLOCK_SKEW_MS
    || nowMs - generatedAtMs > MAX_GOVERNED_RELEASE_AGE_MS) {
    fail("REGISTRATION_GOVERNED_RELEASE_NOT_CURRENT");
  }
  const contractHash = ledger.getMeta("surface_contract_hash");
  const censusHash = ledger.getMeta("component_census_hash");
  if (!HASH.test(contractHash || "") || contractHash !== ledger.getMeta("governed_release_contract_canonical_hash")
    || !HASH.test(censusHash || "") || censusHash !== ledger.getMeta("governed_release_census_bytes_hash")) {
    fail("REGISTRATION_GOVERNED_RELEASE_NOT_CURRENT");
  }
  const expected = [];
  for (const surfaceId of surfaceIds) {
    const surface = ledger.surfaceSnapshot(surfaceId);
    const policy = ledger.surfaceReviewPolicy(surfaceId);
    // `surfaceSnapshot` returns only an active surface's row, with its activity in the manifest.
    if (!surface || surface.manifest?.active !== true || !policy || policy.releaseId !== releaseId || policy.contractCanonicalHash !== contractHash
      || surface.manifest?.inventoryHash !== policy.coverageUnitHash) {
      fail("REGISTRATION_GOVERNED_RELEASE_NOT_CURRENT");
    }
    loadCoverageRoster({ stateRoot: ledger.stateRoot, releaseId, surfaceId, artifactHash: policy.coverageRosterArtifactHash,
      coverageUnitCount: policy.coverageUnitCount, coverageUnitHash: policy.coverageUnitHash });
    expected.push(policy.coverageRosterArtifactHash);
  }
  expected.push(censusHash);
  const unique = [...new Set(expected)].sort();
  if (!Array.isArray(contractEvidenceHashes) || contractEvidenceHashes.length !== unique.length
    || !equal([...contractEvidenceHashes].sort(), unique)) {
    fail("REGISTRATION_CONTRACT_EVIDENCE_MISMATCH");
  }
  return Object.freeze({ releaseId, rosterHashes: expected.slice(0, -1), censusHash });
}

/** The controlled network ingress may retain raw HTML only for this exact reviewed source,
 * and only when its server-rendered source-visible text is the reviewed one. */
export function assertReviewedRawCaptureRequest({ source, sourceUrl, registrationPolicyHash }) {
  const reviewed = reviewedPolicy({ schemaVersion: 2, registrationPolicyHash,
    kind: "EXPANSION_CANDIDATE", mutation: { operation: "ADD_SOURCE" } }, sourceUrl?.url, "REGISTRATION_RAW_CAPTURE_UNAUTHORIZED");
  if (source.fetchMode !== "HTTP" || source.urls.length !== 1 || source.facts.length !== 1
    || !equal(source.facts[0], reviewed.sourceFact) || sourceUrl.url !== reviewed.sourceUrl
    || sourceUrl.role !== "PRIMARY" || sourceUrl.contentType !== "HTML" || sourceUrl.selector !== null
    || !equal(sourceUrl.allowedHosts.map((host) => host.replace(/^www\./u, "")).sort(), reviewed.allowedHosts)
    || source.recipe.selectors.length !== 0 || source.recipe.dropPatterns.length !== 0) {
    fail("REGISTRATION_RAW_CAPTURE_UNAUTHORIZED");
  }
  // Checked before any transport, so a template the gateway would later refuse spends nothing.
  assertReviewedSourceShape(source, reviewed, { template: true });
  const bytePolicy = reviewedBytePolicy(reviewed);
  return Object.freeze({
    pageMatches: (bytes, responseContentType) => responseCharsetIsUtf8(responseContentType)
      && reviewedPageMatches(reviewed, bytePolicy, bytes),
  });
}

function specAliasesApplied(entry, reviewed, scoped) {
  const table = (catalogRecordHtmlProofReviewedIdentityAliases() || []).find((candidate) =>
    candidate.canonicalEntityId === reviewed.recordIdentity.canonicalEntityId && candidate.fieldPath === entry.fieldPath);
  return Boolean(table) && table.sourceUrl === reviewed.sourceUrl
    && (scoped.identityAliasBindings || []).some((binding) => binding.fieldPath === entry.fieldPath && binding.sourceUrl === reviewed.sourceUrl)
    && Object.entries(entry.aliases).every(([alias, value]) => table.aliases.includes(alias) && value === table.value);
}

// The product is the page's one document title and its one rendered h1, as the interpretation
// reads them from the tree (a heading's markup, hidden headings and template titles are not read).
function productHeading(document, heading) {
  const normalized = (value) => value.replace(/[®™℠]/gu, "").replace(/\s+/gu, " ").trim();
  const name = normalized(heading.name);
  if (document.titleElementCount !== 1 || typeof document.title !== "string" || document.h1.length !== 1
    || (heading.h1 === "NAME" && normalized(document.h1[0]) !== name)
    || !normalized(document.title).startsWith(name + heading.titleSeparator)) {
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
  const reviewed = reviewedPolicy(packet, source.urls?.[0]?.url, "REGISTRATION_BINDING_MISMATCH");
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
  assertReviewedSourceShape(source, reviewed, { template: false });
  const record = { surfaceId: reviewed.surfaceId, recordId: reviewed.recordId,
    requiredAssertions: reviewed.requiredAssertions,
    sourceSiblingRosters: [{ url: reviewed.sourceUrl, siblings: [] }] };
  assertPilotProofSpecCovers(reviewed.proofSpec, record, reviewed.sourceUrl);
  const document = interpretCatalogRecordHtmlDocument({ captureBytes: bytes });
  productHeading(document, reviewed.registrationBytePolicy.productHeading);
  const extractText = document.extract.toString("utf8");
  const scoped = renderedCatalogRecordHtmlProofScope({ extractText, captureBytes: bytes,
    recordIdentity: reviewed.recordIdentity, siblingRecordIdentities: [],
    competingRecordIdentities: reviewed.competingRecordIdentities, sourceUrl: reviewed.sourceUrl });
  if (scoped.errors.length !== 0) fail("REGISTRATION_PRODUCT_IDENTITY_UNPROVEN");
  for (const assertion of reviewed.requiredAssertions) {
    const entry = reviewed.proofSpec.assertions.find((row) => row.fieldPath === assertion.fieldPath);
    if (entry.basis === "TRANSPORT_RECEIPT") {
      if (assertion.value !== receipt.requestedUrl) fail("REGISTRATION_SOURCE_PROOF_MISMATCH");
    } else if (entry.basis === "INTERNAL_REVIEW_METADATA") {
      if (assertion.fieldPath !== "/lastReviewed") fail("REGISTRATION_METADATA_BASIS_INVALID");
    } else {
      // A spec may read the product name only through aliases the accepted reader itself applied to
      // this record for this source (the same entry the daily locator will bind).
      if (entry.basis === "ISSUER_STATED_REVIEWED_ALIAS" && !specAliasesApplied(entry, reviewed, scoped)) {
        fail("REGISTRATION_IDENTITY_ALIAS_UNREVIEWED");
      }
      readPilotPageFact({ entry, assertion, scopeText: scoped.scope, recordId: reviewed.recordId });
    }
  }
  return Object.freeze({ policyHash: POLICY_SHA256, sourceId: source.sourceId,
    recordId: reviewed.recordId, captureHash: sha256(bytes), receiptHash: capture.receiptHash });
}
