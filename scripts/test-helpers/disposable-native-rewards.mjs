// Disposable native verification fixture; never opens operational state.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { pathToFileURL } from "node:url";
import { buildCatalogRecordWatchPlan, validateCatalogRecordWatchPlan } from "../catalog-record-watch-plan.mjs";
import { historicalPilotInventoryPlan } from "./historical-pilot-inventory.mjs";
import { assemblePilotAnchorFromPublishedAttempt } from "../freshness-pilot-anchor-build.mjs";
import { pilotGuidance } from "../freshness-pilot-bootstrap.mjs";
import { validatePilotProofSpec } from "../freshness-pilot-proof-spec.mjs";
import { applyRecordProofRenderedPatch } from "../runtime-patches/record-proof-rendered.mjs";
import { applySourceVisibleHtmlLayer } from "../runtime-patches/source-visible-html-layer.mjs";
import { applyPilotRealPageRegistrationPatch } from "../runtime-patches/pilot-real-page-registration-package.mjs";
import { applyPilotRealPageTestReplayPatch } from "../runtime-patches/pilot-real-page-test-replay-package.mjs";
import { completePilotRegistrationSource, derivePilotRegistrationTemplate, readPilotRegistrationPolicy } from "../freshness-pilot-registration-source.mjs";

const ordered = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const key = (r) => r.surfaceId + "\0" + r.recordId;
// A record captured from authentic retained bytes is served exactly as retained: never wrapped,
// re-encoded or edited into the fixture's own page shape.
const realPage = (records, realPages) => records.length === 1 && realPages?.[records[0].recordId]
  ? realPages[records[0].recordId].toString("utf8") : null;
const sourceBody = (records, rawById, realPages) => realPage(records, realPages) ?? records.map((r) =>
  `<catalog-scope data-catalog-scope="${r.recordIdentity.canonicalEntityId}">${rawById.get(r.recordId)}</catalog-scope>`).join("\n");
const candidateBody = (records, rawById) => records.map((r) =>
  `[catalog-scope data-catalog-scope=${JSON.stringify(r.recordIdentity.canonicalEntityId)}]${rawById.get(r.recordId).replace(/<[^>]+>/g, " ")}[/catalog-scope]`).join(" ");

/**
 * The proof spec for this fixture's own synthetic page, which prints each fact as
 * `<fieldPath> <JSON value>` after an `<h1>Card name: …</h1>`. It is authored for that wording
 * exactly as a reviewer authors a real page's spec for its wording; production never derives a
 * spec from the value it proves.
 */
export function syntheticProofSpecRecord(record, sourceUrl) {
  const siblings = record.sourceSiblingRosters?.find((roster) => roster.url === sourceUrl)?.siblings ?? [];
  return { surfaceId: record.surfaceId, recordId: record.recordId, sourceUrl, pageShape: siblings.length ? "SHARED" : "SINGLE_PRODUCT",
    authoredAgainst: { retainedPackage: "disposable-native-rewards synthetic page", rawSha256: "0".repeat(64),
      retrievedAt: "2026-01-01T00:00:00.000Z", finalUrl: sourceUrl },
    assertions: record.requiredAssertions.map((assertion) => {
      if (assertion.role === "SOURCE_URL" && assertion.value === sourceUrl) {
        return { fieldPath: assertion.fieldPath, basis: "TRANSPORT_RECEIPT" };
      }
      if (["/lastReviewed", "/verifiedAt"].includes(assertion.fieldPattern)) {
        return { fieldPath: assertion.fieldPath, basis: "INTERNAL_REVIEW_METADATA" };
      }
      if (assertion.fieldPath === "/cardKey") {
        return { fieldPath: "/cardKey", basis: "ISSUER_STATED", encoding: "EXACT_STRING",
          templates: ["Card name: {value} " + sourceUrl] };
      }
      return typeof assertion.value === "string"
        ? { fieldPath: assertion.fieldPath, basis: "ISSUER_STATED", encoding: "EXACT_STRING",
          templates: [`${assertion.fieldPath} "{value}"`] }
        : { fieldPath: assertion.fieldPath, basis: "ISSUER_STATED", encoding: "CANONICAL_JSON_SCALAR",
          templates: [`${assertion.fieldPath} {value}`] };
    }) };
}

function counts(records) {
  const number = (fn) => records.filter(fn).length;
  const assertions = records.flatMap((r) => r.requiredAssertions);
  return { watchableRecordCount: number((r) => r.deterministicExtractionEligible),
    deterministicExtractionEligibleRecordCount: number((r) => r.deterministicExtractionEligible),
    sourceCandidateRecordCount: number((r) => r.sourceCandidates.length > 0),
    sourceDiscoveryDebtCount: number((r) => r.watchState === "SOURCE_DISCOVERY_REQUIRED"),
    sourceDescriptorDebtRecordCount: number((r) => r.watchState === "SOURCE_DESCRIPTOR_REQUIRED"),
    fieldBindingDebtRecordCount: 0, evidenceDebtRecordCount: number((r) => r.evidenceDebtReasonCodes.length > 0),
    automaticMonetaryGuidanceEligibleRecordCount: 0, tombstoneCount: number((r) => r.tombstone),
    requiredAssertionCount: assertions.length,
    monetaryAssertionCount: assertions.filter((a) => a.role === "MONETARY_FACT").length,
    lifecycleAssertionCount: assertions.filter((a) => a.role === "LIFECYCLE_SOURCE").length,
    sourceCandidateCount: records.flatMap((r) => r.sourceCandidates).length,
    uniqueSourceUrlCount: new Set(records.flatMap((r) => r.sourceCandidates.map((s) => s.url))).size };
}

async function nativePlan(now, selected, hash, sourceOverrides = {}, adapterOverrides = {}, historicalInventory = false) {
  const current = await buildCatalogRecordWatchPlan({ generatedAt: now });
  // Only an explicitly historical fixture uses the pinned predecessor roster.
  const app = historicalInventory ? historicalPilotInventoryPlan(current, validateCatalogRecordWatchPlan) : current;
  const records = app.records.filter((r) => ["REWARDS_CATALOG", "ROTATING_CATEGORIES"].includes(r.surfaceId))
    .map((r) => {
      const ready = selected.includes(r.recordId);
      const anchors = r.requiredAssertions.filter((a) => ["/cardKey", "/quarter", "/currency"].includes(a.fieldPath))
        .map(({ role: _role, ...a }) => a);
      const canonicalEntityId = r.surfaceId + ":" + r.recordId;
      const recordIdentity = { mode: "STRUCTURAL_SCOPE_V1", canonicalEntityId,
        identityProofUnit: "identity:canonicalEntityId",
        runtimeAssertion: { field: "canonicalEntityId", operator: "IDENTITY", value: canonicalEntityId, unit: null, scope: canonicalEntityId },
        scopeAnchorFields: anchors, datasetRowIdentity: null, htmlStructuralScopeRequired: true,
        deterministicDatasetRowIdentity: false, identityPolicyHash: hash(["disposable-identity", canonicalEntityId]), errors: [] };
      const requiredBindingProofUnits = [...r.requiredAssertions.map((a) => a.proofUnit), "identity:canonicalEntityId"].sort(ordered);
      const sourceSeeds = sourceOverrides[r.recordId] ? [{ url: sourceOverrides[r.recordId],
        hostname: new globalThis.URL(sourceOverrides[r.recordId]).hostname }]
        : r.sourceCandidates;
      const sourceCandidates = sourceSeeds.map((s) => ({ ...s, descriptorAvailable: ready,
        extractionAlgorithm: ready ? "SOURCE_VISIBLE_STRUCTURAL_SCOPE_V2" : null,
        captureKind: ready ? "WATCHER_RAW_RESPONSE_BYTES" : null, captureMediaType: ready ? "text/html" : null,
        watcherExtractionAlgorithm: ready ? "WATCHER_SOURCE_VISIBLE_STRUCTURAL_SCOPE_V2" : null,
        descriptorSupported: ready, watcherCompatible: ready, assertionBindingSupported: ready,
        capabilityReasonCode: ready ? null : "SOURCE_CAPTURE_DESCRIPTOR_REQUIRED",
        coveredProofUnits: ready ? requiredBindingProofUnits : [] }));
      const present = sourceCandidates.length > 0;
      return { ...r, ...(adapterOverrides[r.recordId] ? { adapterId: adapterOverrides[r.recordId] } : {}), requiredFieldPolicy: "surface-contract-lifecycle-schema", recordIdentity, requiredBindingProofUnits,
        sourceCandidates, sourceSiblingRosters: [], sourcePresenceState: present ? "URL_PRESENT" : "SOURCE_DISCOVERY_REQUIRED",
        watchState: ready ? "DETERMINISTIC_EXTRACTION_READY" : present ? "SOURCE_DESCRIPTOR_REQUIRED" : "SOURCE_DISCOVERY_REQUIRED",
        controlRoute: ready ? "DETERMINISTIC_WATCHER" : present ? "SOURCE_CAPABILITY_QUEUE" : "SOURCE_DISCOVERY_QUEUE",
        transportEligible: ready, deterministicExtractionEligible: ready, automaticMonetaryGuidanceEligible: false,
        evidenceDebtReasonCodes: ready ? ["RECEIPT_MISSING"] : [present ? "SOURCE_DESCRIPTOR_REQUIRED" : "SOURCE_DISCOVERY_REQUIRED"] };
    }).sort((a, b) => ordered(key(a), key(b)));
  for (const r of records) r.sourceSiblingRosters = r.sourceCandidates.map((s) => ({ url: s.url,
    siblings: records.filter((other) => other !== r && other.sourceCandidates.some((source) => source.url === s.url))
      .map((other) => ({ surfaceId: other.surfaceId, recordId: other.recordId, canonicalEntityId: other.recordIdentity.canonicalEntityId })) }));
  const surfaceSummaries = ["REWARDS_CATALOG", "ROTATING_CATEGORIES"].map((surfaceId) => {
    const rows = records.filter((r) => r.surfaceId === surfaceId), c = counts(rows), first = rows[0];
    return { surfaceId, sourceAuthority: first.sourceAuthority, minimumAuthoritativeSources: 1,
      additionalSourceRule: first.additionalSourceRule, requiredFieldPolicy: "surface-contract-lifecycle-schema", freshnessSlaDays: 1,
      recordDenominator: rows.length, watchableRecords: c.watchableRecordCount,
      deterministicExtractionEligibleRecords: c.deterministicExtractionEligibleRecordCount,
      sourceCandidateRecords: c.sourceCandidateRecordCount, sourceDiscoveryDebt: c.sourceDiscoveryDebtCount,
      sourceDescriptorDebt: c.sourceDescriptorDebtRecordCount, fieldBindingDebt: 0, evidenceDebtRecords: rows.length,
      automaticMonetaryGuidanceEligibleRecords: 0, requiredAssertionCount: c.requiredAssertionCount,
      monetaryAssertionCount: c.monetaryAssertionCount, lifecycleAssertionCount: c.lifecycleAssertionCount,
      sourceCandidateCount: c.sourceCandidateCount, emptyActiveFrontier: false, weeklyExpansionRequired: false, expansionGateState: "NOT_APPLICABLE" };
  });
  const base = { schemaVersion: 2, type: app.type, generatedAt: now, recordMetricVersion: app.recordMetricVersion,
    registryVersion: app.registryVersion, recordContractHash: app.recordContractHash, typedAdapterContractHash: app.typedAdapterContractHash,
    maintainedSurfaceCount: 2, externalSurfaceCount: 2, nonExternalSurfaceCount: 0, recordCount: records.length,
    counts: counts(records), surfaceSummaries, records, recordSetHash: hash(records),
    sourceUrlSetHash: hash([...new Set(records.flatMap((r) => r.sourceCandidates.map((s) => s.url)))].sort(ordered)) };
  return { ...base, planCanonicalHash: hash(base) };
}

export async function createDisposableNativeRewards({ now, snapshot: _snapshot,
  selected = ["rewards-card:quicksilver-cash-rewards"], texts = {}, sourceOverrides = {},
  recordExpiryOffsetsMs = {}, watcherRuntimePackageRootHash, adapterOverrides = {}, parent = os.tmpdir(), hostTrustFactory = null,
  planFactory = null, realPages = {}, registrationPages = {}, proofSpecRecords = [], testReplayVerifier = true, historicalInventory = false }) {
  // A caller-owned parent keeps the state root inside a harness root that pins it; the
  // owner-only mode is what the paired TEST authority helper requires of an execution floor.
  const root = fs.realpathSync(fs.mkdtempSync(path.join(parent, "option-b-native-proof-")));
  const runtimeRoot = path.join(root, "accepted-runtime"), stateRoot = path.join(root, "state");
  fs.mkdirSync(stateRoot, { mode: 0o700 });
  const archive = JSON.parse(zlib.gunzipSync(fs.readFileSync("scripts/runtime-patches/base-runtime.json.gz")));
  for (const [name, encoded] of archive) {
    const target = path.join(runtimeRoot, name);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, Buffer.from(encoded, "base64"));
  }
  // The accepted verifier as production prepares it: the archive plus the pinned rendered
  // record-proof patch.
  applyRecordProofRenderedPatch(runtimeRoot);
  await applySourceVisibleHtmlLayer(runtimeRoot);
  await applyPilotRealPageRegistrationPatch(runtimeRoot);
  // `testReplayVerifier: false` keeps the production registration variant (no TEST replay
  // adapter), so registration can go through the production candidate ingress itself.
  if (testReplayVerifier) await applyPilotRealPageTestReplayPatch(runtimeRoot);
  const native = async (name) => import(pathToFileURL(path.join(runtimeRoot, name)).href);
  const control = await native("lib/control-plane.mjs");
  const html = await native("lib/catalog-record-html-proof.mjs");
  const captures = await native("lib/capture-integrity.mjs");
  const transportHelper = await native("test/helpers/watcher-transport-fixture.mjs");
  const hostHelper = await native("test/helpers/official-host-auth.mjs");
  const host = await native("lib/host-attestation.mjs");
  const approvals = await native("lib/official-host-approval-set.mjs");
  const exporter = await native("lib/watcher-transport-export.mjs");
  const cleanupTasks = [];
  const transport = transportHelper.createWatcherTransportFixture({ after: (f) => cleanupTasks.push(f) }, stateRoot,
    watcherRuntimePackageRootHash ? { runtimePackageRootHash: watcherRuntimePackageRootHash } : {});
  // The host trust lives inside this fixture's own root, so a harness that pins its roots
  // can name it and so its cleanup is the fixture's cleanup.
  // `hostTrustFactory` provisions the trust instead (e.g. through the runtime's own provisioning,
  // so production custody can load its keys from real credential files).
  const trust = hostTrustFactory ? await hostTrustFactory({ native, root: path.join(root, "host-trust"), stateRoot })
    : hostHelper.createOfficialHostTestTrust({ root: path.join(root, "host-trust") });
  cleanupTasks.push(trust.cleanup);
  // The ledger's clock is fixed at `now` unless a caller advances it: a caller that publishes
  // several FULL attempts on one fixture must, because attempt ids are random and "latest" is
  // ordered by start time first.
  const clockState = { now };
  const ledger = new control.CatalogLedger(path.join(stateRoot, "catalog-control.sqlite"), {
    clock: () => new Date(clockState.now), officialHostTrustPolicy: trust.trustPolicy, ...transport.ledgerOptions });
  const hash = control.hashJson;
  // `planFactory` supplies the plan from production code (the L3b projection over the real
  // catalog plan) instead of this fixture's own; the fixture then only captures and signs.
  const plan = planFactory ? await planFactory({ now, hashJson: hash })
    : await nativePlan(now, selected, hash, sourceOverrides, adapterOverrides, historicalInventory);
  const recordControl = await native("lib/record-control.mjs");
  try {
    recordControl.validateCatalogRecordWatchPlan(plan);
  } catch (error) {
    const match = String(error?.message || "").match(/records\[(\d+)\]/u);
    const record = match ? plan.records[Number(match[1])] : null;
    throw new TypeError(`${error.message}${record ? `:${record.surfaceId}:${record.recordId}:${record.sourceAuthority}` : ""}`, { cause: error });
  }
  const selectedRecords = plan.records.filter((r) => selected.includes(r.recordId));
  // The source a selected record is captured from: the one its plan gives a descriptor, which need
  // not be its first catalog source.
  const capturedSource = (r) => r.sourceCandidates.find((s) => s.descriptorAvailable) ?? r.sourceCandidates[0];
  const rawById = new Map(selectedRecords.map((r) => {
    const identity = r.requiredAssertions.find((assertion) => assertion.fieldPath === "/cardKey");
    const facts = r.requiredAssertions.filter((assertion) => assertion !== identity)
      .map((a) => `${a.fieldPath} ${JSON.stringify(a.value)}`).join(" ");
    const text = texts[r.recordId] || "Earn unlimited 1.5% cash back on every purchase.";
    return [r.recordId, `<main>${identity ? `<h1>Card name: ${identity.value}</h1>` : ""}${capturedSource(r).url} ${facts} ${text}</main>`];
  }));
  const recordsByUrl = Map.groupBy(selectedRecords, (record) => capturedSource(record).url);
  const recordsBySource = new Map();
  const sources = [...recordsByUrl].map(([url, sourceRecords], index) => {
    const transportHostname = new globalThis.URL(url).hostname;
    const authorityHostname = transportHostname.replace(/^www\./u, "");
    const candidateText = sourceRecords.length === 1 && registrationPages[sourceRecords[0].recordId]
      ? registrationPages[sourceRecords[0].recordId] : Buffer.from(candidateBody(sourceRecords, rawById));
    const capture = captures.persistCaptureObject(stateRoot, candidateText);
    // A reviewed real page registers only under the production source shape (G1-R), derived from
    // the pinned policy exactly as the production command derives it; the fixture completes the
    // attestation intent with the known page bytes, as the ingress would when it captures them.
    if (sourceRecords.length === 1 && registrationPages[sourceRecords[0].recordId]) {
      const [record] = sourceRecords;
      const template = derivePilotRegistrationTemplate({ policy: readPilotRegistrationPolicy(),
        cohortRecord: { recordId: record.recordId, surfaceId: record.surfaceId, sourceUrl: url }, verifiedAt: now });
      const source = completePilotRegistrationSource(template, capture.objectHash);
      recordsBySource.set(source.sourceId, sourceRecords);
      return source;
    }
    const sourceId = "disposable-native-source-" + index;
    recordsBySource.set(sourceId, sourceRecords);
    return { sourceId, fetchMode: "HTTP",
      recipe: { version: "disposable-html-v2", minChars: 1, selectors: [], dropPatterns: [], attributeAllowlist: [], expectedContentType: "HTML" },
      urls: [{ url, role: "PRIMARY", allowedHosts: [transportHostname], selector: null, contentType: "HTML" }],
      facts: sourceRecords.map((r) => ({ factId: r.recordId, surfaceId: r.surfaceId,
        assertions: [r.recordIdentity.runtimeAssertion,
          { field: "sourceUrl", operator: "CONTAINS", value: url, unit: null, scope: r.recordIdentity.canonicalEntityId }],
        requiredSourceRoles: ["PRIMARY"], lifecycleFields: [] })),
      probation: { requiredSuccesses: 1, successfulNights: 0 }, singleSourceException: null,
      metadata: { officialHostAttestations: [{ hostname: authorityHostname, reviewedBy: "catalog-independent-safety-net", approvedBy: "catalog-maintenance-judge",
        verifiedAt: now, expiresAt: "2027-07-28T04:00:00.000Z", evidenceHash: capture.objectHash }] }, active: true };
  });
  const manifest = { schemaVersion: 1, generatedAt: new Date(Date.parse(now) - 60_000).toISOString(), catalogVersion: now.slice(0, 10) + ".1",
    inventoryOriginHash: hash("inventory"), surfaceContractHash: hash("contract"), componentCensusHash: hash("census"), componentsDiscovered: 2,
    surfaces: plan.surfaceSummaries.map((s) => ({ surfaceId: s.surfaceId, inventoryVersion: "disposable-v1", inventoryHash: hash({ surfaceId: s.surfaceId, entries: [s.surfaceId] }),
      inventoryCount: 1, evidenceClass: "FINANCIAL", maintenanceAdapter: "disposable-html-v2", expansionCadenceDays: 7,
      tightSlaDays: 1, slowSlaDays: 7, owner: "catalog-writer", lifecycleFields: [],
      sourcePolicy: { requiredOfficialSources: 1, officialOnly: true, allowSingleSourceException: false }, classificationStatus: "OWNED", active: true })), sources: [] };
  ledger.syncManifest(manifest);
  // Remaining setup is kept in the same disposable ledger. The fixed verifier
  // will replay its immutable captures and real distinct-role signatures.
  // Synthetic pages get a spec authored for their own synthetic wording; a record captured from
  // real bytes must bring the reviewed spec written against those bytes.
  const proofSpec = validatePilotProofSpec({ schemaVersion: 1, type: "catalog-record-pilot-proof-spec",
    records: selectedRecords.map((r) => proofSpecRecords.find((entry) => entry.recordId === r.recordId && entry.surfaceId === r.surfaceId)
      ?? (realPages[r.recordId] ? null : syntheticProofSpecRecord(r, capturedSource(r).url))).filter(Boolean) });
  return { root, runtimeRoot, stateRoot, ledger, plan, selectedRecords, rawById, recordsBySource, sources, transport, trust,
    recordExpiryOffsetsMs, realPages, registrationPages, proofSpec,
    native, control, html, captures, hostHelper, host, approvals, exporter, manifest,
    setLedgerNow(value) { clockState.now = value; },
    cleanup() {
      ledger.close(); for (const f of cleanupTasks) f();
      // A harness root that owns this fixture may already have removed it.
      if (!fs.existsSync(root)) return;
      const writable = (target) => {
        fs.chmodSync(target, fs.statSync(target).isDirectory() ? 0o700 : 0o600);
        if (fs.statSync(target).isDirectory()) for (const child of fs.readdirSync(target)) writable(path.join(target, child));
      };
      writable(root); fs.rmSync(root, { recursive: true, force: true });
    } };
}

/** A registration capture's source as the ingress takes it: the attestation intent names no content yet (G1-R R0). */
export { completePilotRegistrationSource };

export function registrationCaptureTemplate(source) {
  return { ...source, metadata: { ...source.metadata,
    officialHostAttestations: source.metadata.officialHostAttestations.map((intent) => ({ ...intent, evidenceHash: null })) } };
}

/** The source the ingress bound its receipt to: the template completed with the captured object hash. */
export function completedRegistrationSource(source, objectHash) {
  return { ...source, metadata: { ...source.metadata,
    officialHostAttestations: source.metadata.officialHostAttestations.map((intent) => ({ ...intent, evidenceHash: objectHash })) } };
}

export async function prepareDisposableNativeRegistry(f, now, { mutateRegistrationBytes = null,
  mutateRegistrationReceipt = null, mutateRegistrationPacket = null, registrationIngress = null } = {}) {
  const { ledger, control: { hashJson: hash, canonicalJson, AttemptPublisher }, captures, manifest, stateRoot } = f;
  const recordCapture = (bytes) => {
    const ref = captures.persistCaptureObject(stateRoot, bytes);
    const verified = captures.readVerifiedCaptureObject(stateRoot, ref);
    ledger.db.prepare("INSERT INTO capture_objects(object_hash,content_hash,byte_length,relative_path,created_at) VALUES (?,?,?,?,?) ON CONFLICT(object_hash) DO NOTHING")
      .run(ref.objectHash, ref.contentHash, ref.byteLength, path.relative(stateRoot, verified.path), now);
    return ref;
  };
  const publishCoverage = () => {
    const attempt = ledger.beginAttempt({ runKind: "DIAGNOSTIC", epoch: now.slice(0, 10), sourceIds: [] });
    const publisher = new AttemptPublisher(path.join(stateRoot, "artifacts"), ledger, { clock: () => new Date(now) });
    publisher.begin(attempt.attemptId);
    const surfaceHashes = new Map();
    for (const s of manifest.surfaces) {
      const body = { schemaVersion: 1, attemptId: attempt.attemptId, surfaceId: s.surfaceId,
        inventory: { surfaceId: s.surfaceId, entries: [s.surfaceId] }, inventoryHash: s.inventoryHash,
        discoveredCount: 1, adapterVersion: s.maintenanceAdapter, status: "PASS", completedAt: now };
      const artifact = publisher.writeArtifact(attempt.attemptId, "surface-" + s.surfaceId + ".json", body);
      ledger.recordSurfaceCheckpoint(attempt.attemptId, { surfaceId: s.surfaceId, inventoryHash: s.inventoryHash,
        adapterVersion: s.maintenanceAdapter, status: "PASS", completedAt: now, evidenceHash: artifact.sha256, discoveredCount: 1 });
      surfaceHashes.set(s.surfaceId, artifact.sha256);
    }
    const censusBody = { schemaVersion: 1, attemptId: attempt.attemptId, surfaceContractHash: manifest.surfaceContractHash,
      componentCensusHash: manifest.componentCensusHash, surfacesDiscovered: 2, componentsDiscovered: 2,
      unownedSurfaces: 0, unownedComponents: 0, errors: [], summary: { status: "PASS" }, completedAt: now };
    const census = publisher.writeArtifact(attempt.attemptId, "census.json", censusBody);
    ledger.recordCensus(attempt.attemptId, { ...Object.fromEntries(Object.entries(censusBody).filter(([k]) => !["schemaVersion", "attemptId", "errors", "summary"].includes(k))), evidenceHash: census.sha256 });
    const workPlan = ledger.buildWorkPlan({ discoveredSurfaceIds: manifest.surfaces.map((s) => s.surfaceId) });
    const summary = { durationMs: 0, totals: {}, fullCurrent: false, backlogCount: workPlan.events.length };
    publisher.writeArtifact(attempt.attemptId, "work-plan.json", workPlan);
    publisher.writeArtifact(attempt.attemptId, "run-summary.json", summary);
    ledger.commitAttempt(attempt.attemptId, summary); publisher.publish(attempt.attemptId);
    return { surfaceHashes, censusHash: census.sha256 };
  };
  const manifestRoot = path.join(stateRoot, "operations");
  const manifestPath = path.join(manifestRoot, "catalog-control.json");
  // On a governed registration base (G2a), the production base already wrote the canonical manifest
  // and the contract evidence is the registered governed release itself (G1-R R3'); no coverage
  // attempt is published. The legacy synthetic root keeps its own manifest and coverage attempts.
  const governed = Boolean(ledger.getMeta("governed_release_id"));
  if (!governed) {
    fs.mkdirSync(manifestRoot);
    fs.writeFileSync(manifestPath, canonicalJson(manifest) + "\n");
  }
  const governedEvidence = (records) => [...new Set(records.map((r) => ledger.surfaceReviewPolicy(r.surfaceId)?.coverageRosterArtifactHash)),
    ledger.getMeta("component_census_hash")];
  const proposal = await f.native("lib/proposal-gateway.mjs"), mutation = await f.native("lib/manifest-mutation.mjs");
  for (const [index, listedSource] of f.sources.entries()) {
    let source = listedSource;
    const sourceIndex = index;
    const coverage = governed ? null : publishCoverage();
    const mutationAt = new Date(Date.parse(now) + index + 1).toISOString();
    const records = f.recordsBySource.get(source.sourceId);
    // This fixture's candidate receipt is TEST transport, not historical network authentication.
    // The reviewed schema-2 route receives unchanged retained bytes; legacy fixtures keep schema 1.
    const reviewedRealPage = records.length === 1 && f.registrationPages[records[0].recordId];
    const candidateBytes = reviewedRealPage
      ? f.registrationPages[records[0].recordId] : Buffer.from(candidateBody(records, f.rawById));
    const policyHash = "6b3d95ce0986bf74ccaf742a8d2518de43ecfa0342b77faabd40d2ce02c22ebf";
    let citation;
    if (reviewedRealPage && registrationIngress) {
      // The caller's ingress (e.g. the production candidate capture) records the capture and its receipt.
      // It takes the template and binds the receipt to the source completed with the captured bytes'
      // hash, which is the source registered from here on (served bytes need not be the known ones).
      citation = await registrationIngress({ source: registrationCaptureTemplate(source), sourceUrl: source.urls[0], registrationPolicyHash: policyHash });
      source = completedRegistrationSource(source, citation.objectHash);
      f.sources[sourceIndex] = source;
    } else {
      const raw = recordCapture(reviewedRealPage && mutateRegistrationBytes
        ? mutateRegistrationBytes(candidateBytes) : candidateBytes);
      const sourceUrl = source.urls[0];
      const hostname = new URL(sourceUrl.url).hostname.replace(/^www\./u, "");
      const receiptAllowedHosts = sourceUrl.allowedHosts.map((host) => host.replace(/^www\./u, ""));
      const registryHash = hash(source);
      // The older synthetic fixture retains its established receipt contract because the
      // downstream production reader verifies it. Only retained real HTML uses replay authority.
      const receiptType = reviewedRealPage ? "TEST_RETAINED_PACKAGE_REPLAY" : "CANDIDATE_PINNED_FETCH";
      const receipt = { schemaVersion: 2, receiptType, sourceId: source.sourceId,
        sourceRegistryHash: registryHash, sourceRole: "PRIMARY", requestedUrl: sourceUrl.url, finalUrl: sourceUrl.url,
        finalHost: hostname, allowedHosts: receiptAllowedHosts, redirectHosts: [hostname], sourceFetchMode: "HTTP",
        transport: reviewedRealPage ? receiptType : "PINNED_HTTPS", httpStatus: 200, contentType: "text/html", selectorRef: null,
        ...(reviewedRealPage ? { replayPackageSha256: "acef0256b094e7ea3c6842ca8c2794dd869514d1e83ed1e06abf90d486599e4b" } : {}),
        contentHash: raw.contentHash, objectHash: raw.objectHash, byteLength: raw.byteLength, retrievedAt: now };
      if (reviewedRealPage) mutateRegistrationReceipt?.(receipt);
      const rr = recordCapture(Buffer.from(canonicalJson(receipt) + "\n"));
      ledger.db.prepare(`INSERT INTO candidate_capture_receipts(receipt_hash,source_id,source_registry_hash,source_role,requested_url,final_url,
        final_host,allowed_hosts_json,redirect_hosts_json,fetch_mode,http_status,content_type,selector_ref,content_object_hash,content_hash,byte_length,retrieved_at,created_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(rr.objectHash, source.sourceId, registryHash, "PRIMARY", sourceUrl.url, sourceUrl.url,
        hostname, canonicalJson(receiptAllowedHosts), canonicalJson([hostname]), "HTTP", 200, "text/html", null, raw.objectHash, raw.contentHash, raw.byteLength, now, now);
      citation = { sourceId: source.sourceId, sourceRole: "PRIMARY", requestedUrl: sourceUrl.url, finalUrl: sourceUrl.url,
        contentHash: raw.contentHash, objectHash: raw.objectHash, byteLength: raw.byteLength, retrievedAt: now, selectorRef: null, receiptHash: rr.objectHash };
    }
    const packet = { schemaVersion: reviewedRealPage ? 2 : 1,
      ...(reviewedRealPage ? { registrationPolicyHash: policyHash } : {}),
      packetType: "DISCOVERY_PROPOSAL", proposalId: "disposable-proposal-" + index, generatedAt: mutationAt,
      actor: "catalog-weekly-expansion", kind: "EXPANSION_CANDIDATE", targetEventId: null, observationRef: null,
      mutation: { operation: "ADD_SOURCE", sourceId: source.sourceId, replacesSourceId: null, source,
        expectedManifestHash: f.control.sha256Hex(fs.readFileSync(manifestPath)), nextCatalogVersion: now.slice(0, 10) + "." + (index + 2) },
      contractEvidenceHashes: governed ? governedEvidence(records)
        : [...new Set(records.map((r) => coverage.surfaceHashes.get(r.surfaceId))), coverage.censusHash], findings: source.facts.map((fact) => ({ factId: fact.factId, surfaceId: fact.surfaceId,
        claims: fact.assertions.map((a) => ({ ...a, qualifiers: {} })), citations: [citation] })) };
    if (reviewedRealPage) mutateRegistrationPacket?.(packet);
    const submitted = proposal.submitDiscoveryProposal(ledger, packet);
    mutation.applyManifestProposal({ ledger, eventId: submitted.event.eventId, proposalHash: submitted.packetHash,
      manifestRoot, manifestPath, actor: "catalog-sole-writer", now: new Date(mutationAt) });
  }
  // On a governed base the registered state is the manifest the writer applied; later fixture
  // attempts checkpoint its (governed) surfaces.
  if (governed) f.manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  ledger.claimPending({ owner: "catalog-independent-safety-net", categories: ["OFFICIAL_HOST_ATTESTATION"], leaseSeconds: 7200 });
  const attestations = [], hostApprovals = [], sets = [];
  for (const event of ledger.listEvents({ statuses: ["CLAIMED"] }).filter((e) => e.category === "OFFICIAL_HOST_ATTESTATION")) {
    const packet = f.hostHelper.signedHostReviewerPacket({ event, decision: "OFFICIAL_HOST_CONFIRMED", generatedAt: now, trust: f.trust, nonce: "disposable-review-" + event.eventId });
    f.host.submitHostAttestationPacket(ledger, path.join(stateRoot, "gateway"), event.eventId, packet);
    const approval = f.hostHelper.signedHostJudgeApproval({ event, reviewerPacket: packet, generatedAt: now, trust: f.trust, nonce: "disposable-host-judge-" + event.eventId });
    f.host.acknowledgeVerifiedHostAttestationPacket(ledger, path.join(stateRoot, "gateway"), event.eventId, approval);
    const set = f.approvals.publishOfficialHostApprovalSet(ledger, path.join(stateRoot, "gateway"), event.sourceId, event.eventId);
    attestations.push(packet); hostApprovals.push(approval); sets.push(JSON.parse(fs.readFileSync(set.path, "utf8")));
  }
  return { attestations, hostApprovals, sets };
}

// The FULL attempt and the anchor assembly are separate steps so a production caller can run the
// first inside its own metered capture and the second through its own signing path. The composed
// helper below keeps the original one-call shape for every existing fixture.
export async function publishDisposableFullAttempt(f, { now, executeCapture, authority = null, activeSources = null,
  retrievalStaggerMs = 0, retrievedAtFor = null }) {
  authority ??= await prepareDisposableNativeRegistry(f, now);
  const { ledger, control: { hashJson: hash, AttemptPublisher }, stateRoot } = f;
  const fullSources = activeSources ?? f.sources;
  const registeredActiveSourceIds = ledger.db.prepare("SELECT source_id FROM sources WHERE active=1 ORDER BY source_id").all()
    .map((row) => row.source_id);
  const fullSourceIds = fullSources.map((source) => source.sourceId).sort();
  if (fullSourceIds.length !== registeredActiveSourceIds.length || new Set(fullSourceIds).size !== fullSourceIds.length
    || fullSourceIds.some((sourceId, index) => sourceId !== registeredActiveSourceIds[index])) {
    throw new TypeError("FULL native fixture requires every active registered source exactly once");
  }
  const attempt = ledger.beginAttempt({ runKind: "FULL", epoch: now.slice(0, 10), sourceIds: fullSources.map((source) => source.sourceId) });
  const publisher = new AttemptPublisher(path.join(stateRoot, "artifacts"), ledger, { clock: () => new Date(now) });
  publisher.begin(attempt.attemptId);
  const documents = [], selectedDocuments = [];
  const selectedSourceIds = new Set(f.sources.map((source) => source.sourceId));
  for (const [sourceIndex, source] of fullSources.entries()) {
    // A real FULL attempt fetches each source at its own instant; a caller may ask for that
    // shape instead of the single shared instant the fixtures otherwise use.
    // A retained real page keeps the instant it was actually retrieved (`retrievedAtFor`).
    const retrievedAt = retrievedAtFor?.(source) ?? (retrievalStaggerMs
      ? new Date(Date.parse(now) + sourceIndex * retrievalStaggerMs).toISOString() : now);
    const records = f.recordsBySource.get(source.sourceId) ?? [];
    const sourceText = records.length ? sourceBody(records, f.rawById, f.realPages)
      : `<main>discovery-only observation ${source.urls[0].url}</main>`;
    const docs = executeCapture ? await executeCapture({ source, sourceRegistryHash: attempt.registryHash,
      attemptId: attempt.attemptId, phase: 'FIRST_PASS', retrievedAt, sourceText }) : f.transport.documents({ source, sourceRegistryHash: attempt.registryHash,
      attemptId: attempt.attemptId, phase: "FIRST_PASS", retrievedAt,
      valuesByRole: { PRIMARY: sourceText } });
    const observedHash = hash(docs.map((d) => ({ role: d.role, contentType: "HTML", contentHash: d.contentHash })));
    // A staggered retrieval is observed at its own instant, with the ledger's clock there too.
    if (retrievalStaggerMs || retrievedAtFor) f.setLedgerNow(retrievedAt);
    const recorded = ledger.recordObservation(attempt.attemptId, { sourceId: source.sourceId, status: "NEW_BASELINE", observedHash, observedAt: retrievedAt,
      evidence: { extractHash: observedHash, finalHost: source.urls[0].allowedHosts[0], httpStatus: 200, contentType: "HTML", recipeVersion: source.recipe.version,
        redirectHosts: source.urls[0].allowedHosts, documents: docs,
        bindings: source.facts.map((fact) => ({ factId: fact.factId, ok: true, missingAssertions: [] })),
        passes: [{ phase: "FIRST_PASS", retrievedAt, observedHash, outcome: "SUCCESS", failures: [] }] }, queueItems: [] });
    ledger.db.prepare("UPDATE sources SET accepted_hash=?,accepted_at=?,accepted_observation_id=?,updated_at=? WHERE source_id=?")
      .run(observedHash, now, recorded.observationId, now, source.sourceId);
    documents.push(...docs);
    if (selectedSourceIds.has(source.sourceId)) selectedDocuments.push(...docs);
  }
  for (const s of f.manifest.surfaces) ledger.recordSurfaceCheckpoint(attempt.attemptId, { surfaceId: s.surfaceId,
    inventoryHash: s.inventoryHash, adapterVersion: s.maintenanceAdapter, status: "PASS", completedAt: now,
    evidenceHash: hash(["disposable-checkpoint", s.surfaceId]), discoveredCount: 1 });
  ledger.recordCensus(attempt.attemptId, { surfaceContractHash: f.manifest.surfaceContractHash, componentCensusHash: f.manifest.componentCensusHash,
    surfacesDiscovered: 2, componentsDiscovered: 2, unownedSurfaces: 0, unownedComponents: 0, evidenceHash: hash("disposable-census"), completedAt: now });
  const workPlan = ledger.buildWorkPlan({ discoveredSurfaceIds: f.manifest.surfaces.map((s) => s.surfaceId) });
  const summary = { durationMs: 0, totals: { NEW_BASELINE: fullSources.length }, fullCurrent: workPlan.currentness.fullyCurrent, backlogCount: workPlan.events.length };
  publisher.writeArtifact(attempt.attemptId, "work-plan.json", workPlan);
  publisher.writeArtifact(attempt.attemptId, "run-summary.json", summary);
  if (executeCapture) {
    const journalPath = path.join(stateRoot, "artifacts", "inflight", attempt.attemptId, "request-admission.txt");
    publisher.writeArtifact(attempt.attemptId, "request-admission.txt", fs.readFileSync(journalPath, "utf8"), "text/plain");
  }
  ledger.commitAttempt(attempt.attemptId, summary); publisher.publish(attempt.attemptId);
  const selectedReceiptHashes = selectedDocuments.map((document) => document.receiptCanonicalHash);
  return { attempt, authority, selectedReceiptHashes };
}

/**
 * Everything the production assembler needs except the signer and the snapshot a caller pins.
 * The fixture supplies only what production cannot: the captured bytes (its own transport) and
 * the official-host role packets.
 */
export async function disposableAnchorAssemblyInputs(f, { now, published }) {
  const { ledger, control: { hashJson: hash }, plan } = f;
  const recordControl = await f.native("lib/record-control.mjs");
  return {
    ledger, exporter: f.exporter, html: f.html, recordControl, hashJson: hash, plan, proofSpec: f.proofSpec,
    records: f.selectedRecords, selectedReceiptCanonicalHashes: published.selectedReceiptHashes,
    sourceIdForRecord: (record) => f.sources.find((source) =>
      f.recordsBySource.get(source.sourceId).some((candidate) => key(candidate) === key(record))).sourceId,
    hostAttestations: published.authority.attestations, hostApprovals: published.authority.hostApprovals,
    approvalSets: published.authority.sets,
    releaseId: ledger.getMeta("governed_release_id") || "disposable-native-release", generatedAt: now,
    guidance: pilotGuidance(hash),
    reconciliationVersion: (await f.native("lib/record-denominator-reconciliation.mjs")).RECORD_DENOMINATOR_RECONCILIATION_VERSION,
    // Each completed FULL anchor gets its own directory, so a caller that builds more than one
    // never depends on an earlier call having failed before its write.
    directory: path.join(f.root, "release-" + published.attempt.attemptId),
    // The fixture's short-lived evidence keeps the disposable clock tight; production derives
    // the lifetime from the surface's own freshness SLA.
    evidenceLifetimeMsFor: (record) => f.recordExpiryOffsetsMs[record.recordId] ?? 30 * 60_000,
  };
}

/** The TEST record-judge signer: the fixture's own judge key, never a production credential. */
export async function disposableRecordJudgeSigner(f, { attemptId }) {
  const proof = await f.native("lib/record-release-proof-auth.mjs");
  return ({ binding, index, recordContractHash, bridge, approvedAt }) =>
    f.hostHelper.signedCatalogRecordJudgeAcknowledgement({
      binding, recordContractHash, approvedAt, trust: f.trust,
      eventId: "disposable-record-judge-" + index, nonce: "disposable-record-nonce-" + index,
      proofAttemptId: attemptId,
      judgeProofPackageCanonicalHash: proof.hashCatalogRecordJudgeProofPackage({ binding, recordContractHash, bridge }) });
}

export async function completeDisposableNativeRelease(f, { now, snapshot, executeCapture, authority = null, activeSources = null }) {
  const published = await publishDisposableFullAttempt(f, { now, executeCapture, authority, activeSources });
  const inputs = await disposableAnchorAssemblyInputs(f, { now, published });
  // Everything from here is the production anchor build.
  const anchor = await assemblePilotAnchorFromPublishedAttempt({ ...inputs, appSnapshotCommit: snapshot,
    signRecordJudge: await disposableRecordJudgeSigner(f, { attemptId: published.attempt.attemptId }) });
  const { directory, release, verified, bindings } = anchor;
  if (!f.ledger.getMeta("governed_release_id")) f.ledger.setMeta("governed_release_id", inputs.releaseId);
  return { directory, release, verified, bindings };
}
