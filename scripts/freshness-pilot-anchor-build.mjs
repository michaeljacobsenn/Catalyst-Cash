// Production caller for the pilot-scope record-release assembler.
//
// The assembler (`freshness-pilot-record-release.mjs`) turns a plan, a bridge and signed
// bindings into a release. Everything upstream of it — reading a published FULL attempt's
// transport receipts out of the pilot ledger, deriving each record's HTML proof from the bytes
// that attempt actually captured, and closing the binding set — lived only inside the
// disposable fixture. This module is that sequence as production code, so a cycle's anchor is
// built by shipped bytes and the exact lane qualifies them.
//
// Two things it deliberately does not do:
//
//   * **It does not sign.** Official-host reviewer/judge approvals and the record-judge
//     acknowledgement arrive as inputs (`signRecordJudge` is injected). Production signing is
//     Michael's; the harness passes TEST signers. Approval never becomes something this module
//     can mint.
//   * **It does not capture.** The FULL-mode attempt that produces the receipts runs
//     separately, because that is where the acquisition happens and where it must be metered —
//     see `assertAnchorCaptureMetered` below and `09-CAPTURE-INDEPENDENCE-…` §1c.
import { createHash } from "node:crypto";
import { copyOriginalFullSqlModelData as copyReceiptData } from "./freshness-k1-full-sql-tail.mjs";
const originalAnchorReceipts=new WeakMap();
/** Read-only original producer identity and exact private data snapshot; no receipt grants authority. */
export function assertOriginalPilotAnchorReceipt(receipt){
  const original=originalAnchorReceipts.get(receipt);
  if(!original||sha256Hex(JSON.stringify(copyReceiptData(receipt)))!==original)fail("ORIGINAL_ANCHOR_RECEIPT_CHANGED");
  return Object.freeze({originalReceiptDataUnchanged:true,executionAuthority:false});
}
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { assemblePilotScopedRecordRelease, writePilotScopedRecordRelease } from "./freshness-pilot-record-release.mjs";
import { buildNativeRewardsBridgeCandidate } from "./rewards-native-record-consumer-compiler.mjs";
import { readAcquisitionLedger } from "./acquisition-grant-ledger.mjs";
import { assertPilotPlanUsableAt } from "./freshness-pilot-plan-projection.mjs";
import {
  PILOT_PROOF_BASES, assertPilotProofSpecCovers, pilotProofSpecRecord, readPilotPageFact,
} from "./freshness-pilot-proof-spec.mjs";

/** The anchor's own acquisition campaign, distinct from the scoped cycle's group campaigns. */
export const PILOT_ANCHOR_CAMPAIGN = "pilot-record-anchor-capture";
const HTML_EXTRACTION_ALGORITHM = "SOURCE_VISIBLE_STRUCTURAL_SCOPE_V2";
// Rendered locators: the accepted proof's version that reads an issuer page as issued, and binds
// the reviewed identity aliases it was built under to the source they were reviewed on.
const RENDERED_LOCATOR_VERSION = 5;
const DAY_MS = 86_400_000;

const fail = (code, detail) => {
  throw Object.assign(new TypeError("pilot anchor build: " + code + (detail ? ": " + detail : "")), { code });
};
const sha256Hex = (bytes) => createHash("sha256").update(bytes).digest("hex");
const recordKey = (row) => row.surfaceId + "\u0000" + row.recordId;
const ordered = (left, right) => left < right ? -1 : left > right ? 1 : 0;

/**
 * Refuse an anchor whose capture was not accounted for.
 *
 * Ledger admission inside the runtime is SCOPED-only (`lib/request-admission.mjs:78`), so a
 * FULL-mode attempt fetches without appending anything. That is unmetered acquisition, and the
 * only honest way to run an anchor capture is with `installAcquisitionAccounting` active in the
 * process that fetches. This checks the outcome rather than trusting the setup: the ledger must
 * have grown by at least one row per source, every appended row must name this campaign, and
 * the retained prefix must be byte-identical.
 */
/**
 * Byte offset just past the retained prefix, or -1.
 *
 * An earlier version rebuilt candidate prefixes by re-joining parsed lines, which silently
 * dropped blank lines — so a ledger with blanks injected into its retained region hashed the
 * same and passed as un-rewritten. Real byte slices at real newline boundaries cannot do that.
 *
 * A second version hashed each candidate prefix from offset zero, which is quadratic: measured
 * at 7.5 s over a 20,000-line file, and the daily snapshot is the worst case. One running hash,
 * copied at each boundary, makes the whole scan linear in the file's length.
 */
export function retainedPrefixBoundary(bytes, expectedSha256) {
  const running = createHash("sha256");
  let offset = 0;
  for (;;) {
    if (running.copy().digest("hex") === expectedSha256) return offset;
    const next = bytes.indexOf(10, offset);
    const end = next < 0 ? bytes.length : next + 1;
    if (end === offset) break;
    running.update(bytes.subarray(offset, end));
    offset = end;
    if (next < 0) break;
  }
  return running.copy().digest("hex") === expectedSha256 ? offset : -1;
}

export function assertAnchorCaptureMetered({
  ledgerPath, beforeBytesSha256, expectedSourceCount, expectedHosts = [],
  campaign = PILOT_ANCHOR_CAMPAIGN, maximumStarts = null,
}) {
  if (typeof ledgerPath !== "string" || !ledgerPath) fail("ANCHOR_LEDGER_PATH_REQUIRED");
  if (!/^[a-f0-9]{64}$/u.test(beforeBytesSha256 || "")) fail("ANCHOR_LEDGER_PREFIX_REQUIRED");
  if (!Number.isSafeInteger(expectedSourceCount) || expectedSourceCount < 1) fail("ANCHOR_SOURCE_COUNT_REQUIRED");
  const bareHost = value => typeof value === "string" ? value.trim().toLowerCase().replace(/^www\./u, "") : null;
  if (!Array.isArray(expectedHosts) || expectedHosts.some(value => !bareHost(value))) fail("ANCHOR_HOST_POLICY_INVALID");
  const approvedHosts = new Set(expectedHosts.map(bareHost));
  const resolved = fs.realpathSync(ledgerPath);
  const bytes = fs.readFileSync(resolved);
  const ledger = readAcquisitionLedger(resolved);
  if (ledger.malformed > 0) fail("ANCHOR_LEDGER_UNREADABLE");
  const boundary = retainedPrefixBoundary(bytes, beforeBytesSha256);
  if (boundary < 0) fail("ANCHOR_LEDGER_PREFIX_NOT_RETAINED");
  const appended = bytes.subarray(boundary).toString("utf8").split("\n").filter(Boolean).map((line) => {
    try { return JSON.parse(line); } catch { return fail("ANCHOR_LEDGER_APPENDED_ROW_INVALID"); }
  });
  const prefixLines = bytes.subarray(0, boundary).toString("utf8").split("\n").filter(Boolean).length;
  if (appended.length < expectedSourceCount) fail("ANCHOR_CAPTURE_NOT_METERED");
  // A total is not coverage. Redirect or retry inflation on a few sources reaches the total while
  // others were never fetched through a counted transport at all — which is what an uncounted
  // browser page load would look like from here. `expectedHosts` is the cohort's own host list,
  // so every source must be represented. Counting *distinct* hosts instead would be wrong for
  // this cohort: two of the ten pilot cards are Costco cards served from the same citi.com host.
  const appendedHosts = appended.map(row => bareHost(row?.host));
  const observedHosts = new Set(appendedHosts.filter(Boolean));
  const missingHosts = [...new Set(expectedHosts.map(bareHost).filter(Boolean))]
    .filter((host) => !observedHosts.has(host));
  if (missingHosts.length > 0) {
    fail("ANCHOR_CAPTURE_SOURCE_COVERAGE_INCOMPLETE");
  }
  if (maximumStarts !== null && appended.length > maximumStarts) fail("ANCHOR_CAPTURE_EXCEEDED_ALLOWANCE");
  if (appended.some((row) => row?.type !== "START" || row?.campaign !== campaign)) {
    fail("ANCHOR_CAPTURE_CAMPAIGN_MISMATCH");
  }
  if (approvedHosts.size > 0 && appendedHosts.some(host => !approvedHosts.has(host))) {
    fail("ANCHOR_CAPTURE_UNEXPECTED_HOST");
  }
  return Object.freeze({ campaign, appendedStarts: appended.length, prefixLines, totalStarts: ledger.starts,
    observedHosts: Object.freeze([...observedHosts].sort()) });
}

/**
 * Per-record evidence lifetime, from the surface's own declared freshness SLA.
 *
 * `expiresAt` is the one binding field the accepted reader tests against the read clock, so this
 * is what decides how long an anchor stays usable — and therefore how often it must be rebuilt.
 * Taking it from `freshnessSlaDays` rather than a constant keeps the cadence tied to the data's
 * declared freshness. The assembler independently refuses anything longer.
 */
export function surfaceEvidenceLifetimeMs(plan, surfaceId) {
  const surface = plan?.surfaceSummaries?.find((entry) => entry.surfaceId === surfaceId);
  if (!surface || !Number.isSafeInteger(surface.freshnessSlaDays) || surface.freshnessSlaDays < 1) {
    fail("ANCHOR_SURFACE_FRESHNESS_SLA_REQUIRED");
  }
  return surface.freshnessSlaDays * DAY_MS;
}

/**
 * Build one receipt binding per selected record from a published FULL attempt's exported
 * artifact set.
 *
 * The proof extract is derived from the **bytes the attempt captured** (the exported
 * `captures/<hash>.bin`), not from any text the caller supplies — the accepted reader
 * re-derives it the same way from the embedded capture, so anything else would be refused at
 * read time with a hash difference instead of here with a cause.
 */
export function buildPilotAnchorReceiptBindings({
  html, hashJson, plan, records, exported, receipts, approvalSetBySourceId, sourceIdForRecord, proofSpec,
  evidenceLifetimeMsFor = (record) => surfaceEvidenceLifetimeMs(plan, record.surfaceId),
}) {
  if (!html || typeof hashJson !== "function" || !plan || !Array.isArray(records) || !records.length) {
    fail("ANCHOR_BINDING_INPUTS_REQUIRED");
  }
  // Where each fact is printed is a reviewed input, never derived from the value being proven.
  if (!proofSpec || !Array.isArray(proofSpec.records)) fail("ANCHOR_PROOF_SPEC_REQUIRED");
  const planIdentities = plan.records.map((candidate) => candidate.recordIdentity);
  if (!Array.isArray(receipts) || !receipts.length) fail("ANCHOR_RECEIPTS_REQUIRED");
  const contentArtifacts = exported.artifacts
    .filter((artifact) => artifact.name !== "transport-provenance-receipts.json")
    .map((artifact) => ({ ...artifact, bytes: Buffer.from(artifact.bytes) }));
  const captureByHash = new Map(contentArtifacts
    .filter((artifact) => artifact.name.startsWith("captures/"))
    .map((artifact) => [artifact.name.slice("captures/".length, -".bin".length), artifact.bytes]));
  const receiptBySourceId = new Map(receipts.map((receipt) => [receipt.sourceId, receipt]));
  const extractionContractHash = html.hashCatalogRecordHtmlProofContract();
  const bindings = [];
  // What the resolver actually said, per binding, so a signer that decides on it (the K-2 gate)
  // reads the resolver's answer rather than an assumed clean one. The accepted resolver returns
  // `{ errors, value }` and has no warning channel, so `warnings` is always empty — stated here
  // rather than implied, because a gate that checks warnings is only as strong as the resolver
  // that could report one. Any resolver error still refuses the whole build before a signer is asked.
  const resolutions = [];
  for (const record of [...records].sort((left, right) => ordered(recordKey(left), recordKey(right)))) {
    const sourceId = sourceIdForRecord(record);
    const receipt = receiptBySourceId.get(sourceId);
    if (!receipt) fail("ANCHOR_RECEIPT_MISSING_FOR_RECORD");
    const captureBytes = captureByHash.get(receipt.capture.contentHash);
    if (!captureBytes) fail("ANCHOR_CAPTURE_ARTIFACT_MISSING");
    const extract = html.deriveCatalogRecordHtmlProofExtract({ captureBytes });
    const contentHash = sha256Hex(extract);
    const extractName = "record-extracts/" + contentHash + ".txt";
    if (!contentArtifacts.some((artifact) => artifact.name === extractName)) {
      contentArtifacts.push({ name: extractName, bytes: extract });
    }
    const approvalSet = approvalSetBySourceId.get(sourceId);
    if (!approvalSet) fail("ANCHOR_OFFICIAL_HOST_APPROVAL_MISSING");
    // The observation instant is the receipt's own retrieval time, per record. The accepted reader
    // requires `source.observedAt === receipt.retrievedAt` exactly, so a single instant supplied by
    // the caller is only right when every source happened to be fetched at that instant — true of
    // the fixture, false of a real FULL attempt, where each source is fetched at its own moment.
    const observedAt = receipt.retrievedAt;
    if (typeof observedAt !== "string" || !Number.isFinite(Date.parse(observedAt))
      || new Date(Date.parse(observedAt)).toISOString() !== observedAt) fail("ANCHOR_RECEIPT_RETRIEVAL_TIME_INVALID");
    const source = {
      sourceId: receipt.sourceId, sourceRole: receipt.sourceRole,
      registryEntryHash: receipt.sourceRegistryEntryHash, url: receipt.requestedUrl,
      finalUrl: receipt.finalUrl, contentHash, captureHash: receipt.capture.contentHash,
      captureKind: receipt.capture.kind, captureMediaType: receipt.mediaTypeEssence,
      extractionAlgorithm: HTML_EXTRACTION_ALGORITHM, extractionContractHash,
      provenanceReceiptHash: receipt.receiptCanonicalHash,
      officialHostApprovalHash: approvalSet.approvalSetCanonicalHash,
      observedAt, redirectHosts: receipt.redirectHosts,
    };
    // The roster of the source this binding actually captured, found by URL: a record may list
    // other catalog sources ahead of its registered one, and the reader looks the roster up by
    // `source.url` (review L3). A missing roster refuses here, before anything is signed.
    const roster = record.sourceSiblingRosters?.find((candidate) => candidate.url === receipt.requestedUrl);
    if (!roster) fail("ANCHOR_SIBLING_ROSTER_MISSING", `${record.recordId}: ${receipt.requestedUrl}`);
    const siblings = roster.siblings.map((sibling) => {
      const match = plan.records.find((candidate) => recordKey(candidate) === recordKey(sibling));
      if (!match) fail("ANCHOR_SIBLING_OUTSIDE_PLAN");
      return match.recordIdentity;
    });
    const extractText = extract.toString("utf8");
    const spec = pilotProofSpecRecord(proofSpec, record);
    assertPilotProofSpecCovers(spec, record, receipt.requestedUrl);
    const competing = html.catalogRecordHtmlProofCompetingIdentities(planIdentities, record.recordIdentity.canonicalEntityId);
    if (!competing) fail("ANCHOR_COMPETING_IDENTITIES_INVALID", record.recordId);
    // Facts are read from the scope the reader itself will resolve: the whole page when the
    // record's identity dominates a dedicated source, the one container of a shared source.
    // An identity the page does not establish refuses here, before any fact is read.
    // A reviewed identity alias applies only to a capture requested from, and finally served from, the
    // source it was reviewed on: the receipt's URL, which the accepted reader is given again at
    // verification under the same rule. A redirected capture applies no alias.
    const aliasSourceUrl = receipt.finalUrl === receipt.requestedUrl ? receipt.requestedUrl : null;
    const scoped = html.renderedCatalogRecordHtmlProofScope({ extractText, captureBytes, recordIdentity: record.recordIdentity,
      siblingRecordIdentities: siblings, competingRecordIdentities: competing, sourceUrl: aliasSourceUrl });
    if (scoped.errors.length) {
      throw Object.assign(new TypeError(`pilot anchor build: ANCHOR_RECORD_IDENTITY_UNRESOLVED:${record.recordId}:${scoped.errors.join(",")}`),
        { code: "ANCHOR_RECORD_IDENTITY_UNRESOLVED", recordId: record.recordId, errors: scoped.errors });
    }
    const scopeText = scoped.scope;
    const resolutionErrors = [];
    const facts = [];
    const assertions = record.requiredAssertions.map((assertion) => {
      const entry = spec.assertions.find((candidate) => candidate.fieldPath === assertion.fieldPath);
      let locator;
      if (entry.basis === PILOT_PROOF_BASES.TRANSPORT_RECEIPT) {
        locator = JSON.stringify({ kind: "TRANSPORT_SOURCE_FIELD", sourcePointer: assertion.fieldPath, target: "REQUESTED_URL" });
        facts.push(Object.freeze({ fieldPath: assertion.fieldPath, basis: entry.basis, target: "REQUESTED_URL" }));
      } else if (entry.basis === PILOT_PROOF_BASES.INTERNAL_REVIEW_METADATA) {
        locator = JSON.stringify({ kind: "INTERNAL_RECORD_METADATA", metadataClass: "INTERNAL_REVIEW_DATE", sourcePointer: assertion.fieldPath });
        facts.push(Object.freeze({ fieldPath: assertion.fieldPath, basis: entry.basis }));
      } else {
        const fact = readPilotPageFact({ entry, assertion, scopeText, recordId: record.recordId });
        facts.push(fact.evidence);
        locator = html.buildCatalogRecordHtmlProofLocator({
          locatorVersion: RENDERED_LOCATOR_VERSION, sourcePointer: assertion.fieldPath, ...fact.locatorInputs,
          recordIdentity: record.recordIdentity, siblingRecordIdentities: siblings, competingRecordIdentities: competing,
          sourceUrl: aliasSourceUrl,
        });
        const resolved = html.resolveCatalogRecordHtmlProof({
          extractText, captureBytes, locator, fieldPath: assertion.fieldPath,
          expectedRecordIdentity: record.recordIdentity, expectedSiblingRecordIdentities: siblings,
          expectedCanonicalEntityId: record.recordIdentity.canonicalEntityId, expectedCompetingRecordIdentities: competing,
          sourceUrl: aliasSourceUrl,
        });
        resolutionErrors.push(...resolved.errors);
        if (!resolved.errors.length && hashJson(resolved.value) !== assertion.valueHash) {
          resolved.errors.push("ANCHOR_RESOLVED_VALUE_DIFFERS");
        }
        if (resolved.errors.length) {
          throw Object.assign(new TypeError("pilot anchor build: ANCHOR_RECORD_PROOF_UNRESOLVED:"
            + `${record.recordId}:${assertion.fieldPath}:${resolved.errors.join(",")}`),
          { code: "ANCHOR_RECORD_PROOF_UNRESOLVED", recordId: record.recordId, fieldPath: assertion.fieldPath });
        }
      }
      const base = { schemaVersion: 3, ...assertion, sourceIndex: 0, sourceContentHash: contentHash, locator };
      const { schemaVersion: _schemaVersion, ...rest } = base;
      return { ...rest, locatorHash: hashJson(base) };
    });
    const lifetimeMs = evidenceLifetimeMsFor(record);
    if (!Number.isSafeInteger(lifetimeMs) || lifetimeMs < 1) fail("ANCHOR_EVIDENCE_LIFETIME_INVALID");
    resolutions.push(Object.freeze({ errors: Object.freeze([...resolutionErrors]), warnings: Object.freeze([]),
      resolvedAssertions: assertions.length, facts: Object.freeze(facts) }));
    bindings.push({
      schemaVersion: 4, adapterId: record.adapterId, adapterContractHash: record.adapterContractHash,
      surfaceId: record.surfaceId, recordId: record.recordId,
      recordValueHash: record.recordValueHash, proofTargetHash: record.proofTargetHash,
      observedAt, expiresAt: new Date(Date.parse(observedAt) + lifetimeMs).toISOString(),
      sourceAuthority: record.sourceAuthority, sources: [source], assertions,
    });
  }
  return { bindings, contentArtifacts, resolutions };
}

/**
 * The whole anchor tail: exported receipts -> bindings -> unsigned bridge -> record-judge
 * acknowledgements -> signed bridge -> release -> written -> read back by the accepted runtime's
 * own reader **with the pilot ledger**, which is the only thing that can authenticate evidence.
 *
 * `signRecordJudge` receives each binding and the unsigned bridge and returns that binding's
 * acknowledgement. It is the one step this module cannot perform, by design.
 */
export async function assemblePilotAnchorFromPublishedAttempt({
  ledger, exporter, html, recordControl, hashJson, plan: registeredPlan, records,
  selectedReceiptCanonicalHashes, sourceIdForRecord, proofSpec,
  hostAttestations, hostApprovals, approvalSets, signRecordJudge,
  appSnapshotCommit, releaseId, generatedAt,
  guidance, reconciliationVersion, directory, evidenceLifetimeMsFor,
  approvalRoles = ["catalog-independent-safety-net", "catalog-maintenance-judge"], observedTestOwner = null,
}) {
  if (!ledger || !exporter || !html || !recordControl) fail("ANCHOR_RUNTIME_INPUTS_REQUIRED");
  if (typeof signRecordJudge !== "function") fail("ANCHOR_RECORD_JUDGE_SIGNER_REQUIRED");
  // The registered plan, as registered: its age limit is checked before anything is exported or
  // signed — the reader would otherwise refuse only after every binding was signed (review H1).
  const plan = registeredPlan;
  assertPilotPlanUsableAt(plan, generatedAt);
  if (!Array.isArray(selectedReceiptCanonicalHashes) || !selectedReceiptCanonicalHashes.length) {
    fail("ANCHOR_RECEIPT_SELECTION_REQUIRED");
  }
  const exported = exporter.buildCandidateWatcherTransportBridgeArtifactSet({
    ledger, receiptCanonicalHashes: selectedReceiptCanonicalHashes,
  });
  const receiptArtifact = exported.artifacts.find((artifact) => artifact.name === "transport-provenance-receipts.json");
  if (!receiptArtifact) fail("ANCHOR_RECEIPT_EXPORT_UNAVAILABLE");
  let receipts;
  try { receipts = JSON.parse(Buffer.from(receiptArtifact.bytes).toString("utf8")); }
  catch { fail("ANCHOR_RECEIPT_EXPORT_INVALID"); }
  const approvalSetBySourceId = new Map(approvalSets.map((set) => [set.sourceId, set]));
  const { bindings, contentArtifacts, resolutions } = buildPilotAnchorReceiptBindings({
    html, hashJson, plan, records, exported, receipts, approvalSetBySourceId, sourceIdForRecord, proofSpec,
    ...(evidenceLifetimeMsFor ? { evidenceLifetimeMsFor } : {}),
  });
  const provenance = {
    sourceRegistryCanonicalHash: ledger.getMeta("registry_hash"),
    watcherRuntimePackageRootHash: ledger.watcherTransportRuntimePackageRootHash,
    officialHostRoleTrustStoreCanonicalHash: ledger.officialHostTrustStore.canonicalHash,
    watcherTransportTrustStoreCanonicalHash: ledger.watcherTransportTrustStore.canonicalHash,
  };
  const collections = {
    "host-approvals.json": hostApprovals, "host-attestations.json": hostAttestations,
    "judge-acknowledgements.json": [], "official-host-approval-sets.json": approvalSets,
    "receipt-bindings.json": bindings, "transport-provenance-receipts.json": receipts,
  };
  const bridgeArgs = { generatedAt, recordContractHash: plan.recordContractHash,
    manifestId: "catalog-record-pilot-anchor-bridge", provenance, collections, contentArtifacts };
  // The acknowledgements are bound to the bridge as it stands *without* them, which is why the
  // unsigned bridge is built first and the signed one rebuilt afterwards.
  const unsigned = buildNativeRewardsBridgeCandidate(bridgeArgs);
  const embedded = new Map(unsigned.artifacts.map((artifact) =>
    [artifact.name, { ...artifact, bytes: Buffer.from(artifact.bytesBase64, "base64") }]));
  collections["judge-acknowledgements.json"] = await Promise.all(bindings.map((binding, index) =>
    signRecordJudge({ binding, index, recordContractHash: plan.recordContractHash,
      bridge: { document: unsigned, embedded }, approvedAt: generatedAt, resolution: resolutions[index] })));
  const receiptBridge = buildNativeRewardsBridgeCandidate(bridgeArgs);
  const release = assemblePilotScopedRecordRelease({
    plan, appSnapshotCommit, releaseId, generatedAt, receiptBridge, bindings,
    guidance, reconciliationVersion, hashJson, approvalRoles,
  });
  const observation = observedTestOwner === null ? null : await import("./freshness-pilot-day-state.mjs");
  const operation = observation?.preparePilotTestObservedSignedRelease(observedTestOwner, release, directory) ?? null;
  let written;
  try {
    written = writePilotScopedRecordRelease(directory, release, operation !== null);
    if (operation !== null) observation.completePilotTestObservedSignedRelease(operation);
  } catch (error) { observation?.abortPilotTestObservedSigningOperation(operation); throw error; }
  const verified = recordControl.readCatalogRecordRelease({
    ledger, directory: written, expectedAppCommit: appSnapshotCommit, now: new Date(generatedAt),
  });
  return Object.freeze({ directory: written, release, verified, bindings, exported, receipts });
}

/**
 * The receipt an anchor build leaves behind: what was captured, what it cost, what was signed,
 * and until when the result is usable. Written by the caller; never a substitute for the
 * release itself.
 */
export function pilotAnchorReceipt({ release, verified, bindings, metering, stateRoot, directory, generatedAt }) {
  // A build that captured has metering evidence or it is not a build we will describe. Accepting
  // `null` here is how an unmetered capture would have become a receipt that looked fine.
  if (!metering || typeof metering.campaign !== "string" || !Number.isSafeInteger(metering.appendedStarts)) {
    fail("ANCHOR_RECEIPT_METERING_EVIDENCE_REQUIRED");
  }
  if (!release?.manifest?.releaseId || !release.manifest.appSnapshotCommit) fail("ANCHOR_RECEIPT_RELEASE_REQUIRED");
  if (!Array.isArray(bindings) || bindings.length === 0) fail("ANCHOR_RECEIPT_BINDINGS_REQUIRED");
  const expiries = bindings.map((binding) => Date.parse(binding.expiresAt));
  if (expiries.some((value) => !Number.isFinite(value))) fail("ANCHOR_RECEIPT_BINDING_EXPIRY_INVALID");
  const receipt=Object.freeze({
    schemaVersion: 1, type: "scoped-pilot-anchor-build-receipt", generatedAt,
    stateRoot, directory,
    releaseId: release.manifest.releaseId,
    appSnapshotCommit: release.manifest.appSnapshotCommit,
    bundleCanonicalHash: release.manifest.bundleCanonicalHash,
    receiptBridgeBundleCanonicalHash: release.manifest.receiptBridgeBundleCanonicalHash,
    rawEvidence: { ...release.manifest.rawEvidenceBreadth },
    bindingCount: bindings.length,
    evidenceUsableUntil: new Date(Math.min(...expiries)).toISOString(),
    readerAccepted: Boolean(verified),
    acquisition: { ...metering },
    registration: {
      command: ["node", "<candidate runtime>/tools/sync-record-release.mjs", "--release", directory,
        "--expected-app-commit", release.manifest.appSnapshotCommit, "--max-age-seconds", "604800"],
      note: "registration is the runtime's own tool; this build neither registers nor promotes",
    },
  });
  originalAnchorReceipts.set(receipt,sha256Hex(JSON.stringify(receipt)));return receipt;
}

/**
 * One anchor renewal: capture, prove it was metered, assemble, describe.
 *
 * This is the production entry point, and the only place the metering guard is enforced —
 * assembly on its own is deliberately pure so the qualification harness can drive it with
 * fixture captures that never touch an acquisition ledger. Anything that captures for real goes
 * through here, and a capture that appended nothing is refused **before** a release is built, so
 * an unmetered fetch can never become an anchor.
 *
 * `captureAttempt` runs the FULL-mode attempt (in production, a child spawned with this module
 * preloaded via `--import`, so accounting is installed inside the process that actually fetches).
 * `assemble` is `assemblePilotAnchorFromPublishedAttempt`, pre-bound by the operator to the
 * runtime modules and signing this environment provides.
 */
export async function renewPilotAnchor({
  ledgerPath, expectedSourceCount, expectedHosts = [], maximumStarts = null,
  campaign = PILOT_ANCHOR_CAMPAIGN, captureAttempt, assemble, stateRoot, generatedAt = null,
}) {
  if (typeof captureAttempt !== "function" || typeof assemble !== "function") fail("ANCHOR_RENEWAL_STEPS_REQUIRED");
  // Coverage is opt-in on the low-level guard so a caller can check a total alone; at the
  // production entry it is required, because an absent cohort list silently disables the only
  // check that notices a source nobody fetched.
  if (!Array.isArray(expectedHosts) || expectedHosts.length === 0) fail("ANCHOR_EXPECTED_HOSTS_REQUIRED");
  if (typeof ledgerPath !== "string" || !ledgerPath) fail("ANCHOR_LEDGER_PATH_REQUIRED");
  const resolved = fs.realpathSync(ledgerPath);
  const beforeBytesSha256 = sha256Hex(fs.readFileSync(resolved));
  const capture = await captureAttempt();
  if (capture?.status !== 0) {
    fail("ANCHOR_CAPTURE_FAILED", String(capture?.stderr || "").trim().slice(0, 400));
  }
  // Metering first. A release assembled from an unaccounted capture would be indistinguishable
  // from a good one afterwards.
  const metering = assertAnchorCaptureMetered({
    ledgerPath: resolved, beforeBytesSha256, expectedSourceCount, expectedHosts, campaign, maximumStarts,
  });
  const anchor = await assemble();
  // A caller that assembles at the moment the capture has finished (the production renewal does,
  // so a long capture cannot push its observations past the release instant) leaves `generatedAt`
  // to the release itself; the receipt then describes the instant the release actually carries.
  const receiptGeneratedAt = generatedAt ?? anchor?.release?.manifest?.generatedAt;
  if (typeof receiptGeneratedAt !== "string" || !receiptGeneratedAt) fail("ANCHOR_RECEIPT_GENERATED_AT_REQUIRED");
  return Object.freeze({
    ...anchor,
    metering,
    receipt: pilotAnchorReceipt({
      release: anchor.release, verified: anchor.verified, bindings: anchor.bindings,
      metering, stateRoot, directory: anchor.directory, generatedAt: receiptGeneratedAt,
    }),
  });
}

/** Where the capturing child records that it installed accounting. */
export const ACCOUNTING_PROOF_VARIABLE = "CATALYST_ANCHOR_ACCOUNTING_PROOF";
/** The capture's start allowance (G3): the child refuses start N+1 before it is admitted or sent. */
export const MAXIMUM_STARTS_VARIABLE = "CATALYST_ANCHOR_MAXIMUM_STARTS";
/** The run gate's own ceiling; an anchor allowance can only be at or below it. */
export const ANCHOR_MAXIMUM_STARTS_CEILING = 40;
/** Cap refusals are appended beside the proof, so every process of the child can record one. */
export const capRefusalPath = (proofPath) => path.resolve(proofPath) + ".refusals.jsonl";
/** The launch's start lock, beside the proof. */
export const capLockPath = (proofPath) => path.resolve(proofPath) + ".lock";

export function parseAnchorMaximumStarts(value) {
  const text = String(value ?? "");
  const starts = /^[1-9]\d*$/u.test(text) ? Number(text) : NaN;
  if (!Number.isSafeInteger(starts) || starts > ANCHOR_MAXIMUM_STARTS_CEILING) fail("ANCHOR_MAXIMUM_STARTS_INVALID");
  return starts;
}

/**
 * The second, process-wide pre-spend layer (G3). Installed over the runtime's accounting, so it is
 * the outermost wrapper of every HTTP entry point: a start beyond the allowance is refused here,
 * before the accounting appends a START and before any socket, DNS lookup, redirect hop or retry.
 *
 * The count is the ledger's own, re-read at each start, less the opening count the child's first
 * process recorded in its proof; so a worker thread or a `node` grandchild shares one allowance
 * with the entry process instead of starting a fresh one. The run gate's journaled request limit
 * is the first layer; this one also covers anything that reaches the network outside that gate.
 */
export function installAnchorStartCap({ installation, maximumStarts, openingStarts, proofPath }) {
  if (!installation || typeof installation.state !== "function") fail("ANCHOR_START_CAP_ACCOUNTING_REQUIRED");
  if (!Number.isSafeInteger(openingStarts) || openingStarts < 0) fail("ANCHOR_START_CAP_OPENING_INVALID");
  const allowance = parseAnchorMaximumStarts(maximumStarts);
  const refusals = capRefusalPath(proofPath), lockPath = capLockPath(proofPath);
  const refuse = (code, detail) => {
    // Durable before the refusal is raised: appended and synced, one line per refused start.
    const fd = fs.openSync(refusals, "a", 0o600);
    try { fs.writeSync(fd, JSON.stringify({ type: "ANCHOR_START_CAP_REFUSED", code, at: new Date().toISOString(), pid: process.pid, ...detail }) + "\n"); fs.fsyncSync(fd); }
    finally { fs.closeSync(fd); }
    throw Object.assign(new Error(`anchor start cap: ${code}: ${detail.message}`), { code });
  };
  // The check and the accounting's own admission (which appends the START synchronously inside the
  // wrapped call, before it returns) run under one exclusive lock shared by every process of this
  // launch, so two processes can never both spend the last start. The lock names its owner's pid; a
  // lock left by a killed process is never broken: the rest of the launch refuses at once (fail
  // closed), and the next launch has its own.
  const ownerAlive = () => {
    let owner;
    try { owner = Number(fs.readFileSync(lockPath, "utf8")); } catch { return true; }
    // An empty lock is one being written this instant: treated as held.
    if (!Number.isSafeInteger(owner) || owner <= 0) return true;
    try { process.kill(owner, 0); return true; } catch (error) { return error?.code !== "ESRCH"; }
  };
  const locked = (transport, call) => {
    const waitUntil = Date.now() + 30_000;
    for (;;) {
      try { fs.writeFileSync(lockPath, String(process.pid), { flag: "wx", mode: 0o600 }); break; } catch (error) {
        if (error?.code !== "EEXIST") throw error;
        // A lock whose owner died is never broken: the launch refuses at once (its START, if any, is on the ledger).
        if (!ownerAlive()) refuse("ANCHOR_START_CAP_LOCK_ORPHANED", { transport, message: "the launch's start lock was left by a process that died" });
        if (Date.now() > waitUntil) refuse("ANCHOR_START_CAP_LOCK_TIMEOUT", { transport, message: "the launch's start lock was not released" });
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
      }
    }
    try {
      const spent = installation.state().starts - openingStarts;
      if (spent >= allowance) {
        refuse("ANCHOR_START_CAP_REACHED", { transport, spent, maximumStarts: allowance,
          message: `start ${spent + 1} exceeds the allowance of ${allowance}` });
      }
      return call();
    } finally { fs.rmSync(lockPath, { force: true }); }
  };
  for (const [scheme, module] of [["https", https], ["http", http]]) {
    const accountedRequest = module.request, accountedGet = module.get;
    module.request = function cappedRequest(...args) { return locked(`${scheme}.request`, () => accountedRequest.apply(module, args)); };
    module.get = function cappedGet(...args) { return locked(`${scheme}.get`, () => accountedGet.apply(module, args)); };
  }
  const accountedFetch = globalThis.fetch;
  // Not async: the accounted fetch admits synchronously when called, so the lock is held across that.
  globalThis.fetch = function cappedFetch(...args) {
    try { return locked("fetch", () => accountedFetch.apply(globalThis, args)); } catch (error) { return Promise.reject(error); }
  };
  return Object.freeze({ maximumStarts: allowance, openingStarts });
}

/**
 * Write the proof that accounting was installed, at install time.
 *
 * `wx`: a proof that already exists means a second install into a namespace that claimed one
 * exclusively, which the launcher must see rather than overwrite.
 */
export function writeAccountingProof(proofPath, detail) {
  const target = path.resolve(proofPath);
  fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
  fs.writeFileSync(target, JSON.stringify({
    schemaVersion: 1, type: "anchor-child-accounting-proof",
    installedAt: new Date().toISOString(), pid: process.pid, ...detail,
  }, null, 2) + "\n", { mode: 0o600, flag: "wx" });
  return target;
}

/**
 * Preload entry point for the capturing child process.
 *
 * `installAcquisitionAccounting` wraps the HTTP entry points **for one process**, and the
 * anchor's FULL-mode attempt runs as a child of the orchestrator, so accounting installed in the
 * parent would not reach it. Passing this module through `--import` installs it inside the child
 * using the runtime's own bundled accounting module, and refuses to let the child run at all if
 * the ledger or the module is not named.
 */
export async function installChildAcquisitionAccounting(env = process.env, { requireOwnedFullAttempt = false } = {}) {
  if (typeof requireOwnedFullAttempt !== "boolean") fail("ANCHOR_CHILD_ACCOUNTING_MODE_INVALID");
  const modulePath = env.CATALYST_ANCHOR_ACCOUNTING_MODULE;
  const ledgerPath = env.CC_ACQUISITION_LEDGER;
  const campaign = env.CATALYST_ANCHOR_CAMPAIGN || PILOT_ANCHOR_CAMPAIGN;
  if (!modulePath || !ledgerPath) fail("ANCHOR_CHILD_ACCOUNTING_UNCONFIGURED");
  const resolved = path.resolve(modulePath);
  if (!fs.existsSync(resolved) || !fs.lstatSync(resolved).isFile()) fail("ANCHOR_ACCOUNTING_MODULE_MISSING");
  const accounting = await import(pathToFileURL(resolved).href);
  if (typeof accounting.installAcquisitionAccounting !== "function") fail("ANCHOR_ACCOUNTING_MODULE_INVALID");
  return accounting.installAcquisitionAccounting({ ledgerPath, campaign, ...(requireOwnedFullAttempt ? { requireOwnedFullAttempt: true } : {}) });
}
