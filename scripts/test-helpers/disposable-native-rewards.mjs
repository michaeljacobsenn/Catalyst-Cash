// Disposable native verification fixture; never opens operational state.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { pathToFileURL } from "node:url";
import { buildCatalogRecordWatchPlan } from "../catalog-record-watch-plan.mjs";
import { buildNativeRewardsBridgeCandidate } from "../rewards-native-record-consumer-compiler.mjs";

const ordered = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const key = (r) => r.surfaceId + "\0" + r.recordId;
const sourceBody = (records, rawById) => records.map((r) =>
  `<catalog-scope data-catalog-scope="${r.recordIdentity.canonicalEntityId}">${rawById.get(r.recordId)}</catalog-scope>`).join("\n");
const candidateBody = (records, rawById) => records.map((r) =>
  `[catalog-scope data-catalog-scope=${JSON.stringify(r.recordIdentity.canonicalEntityId)}]${rawById.get(r.recordId).replace(/<[^>]+>/g, " ")}[/catalog-scope]`).join(" ");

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

async function nativePlan(now, selected, hash, sourceOverrides = {}, adapterOverrides = {}) {
  const app = await buildCatalogRecordWatchPlan({ generatedAt: now });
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
    maintainedSurfaceCount: 2, externalSurfaceCount: 2, nonExternalSurfaceCount: 0, recordCount: 339,
    counts: counts(records), surfaceSummaries, records, recordSetHash: hash(records),
    sourceUrlSetHash: hash([...new Set(records.flatMap((r) => r.sourceCandidates.map((s) => s.url)))].sort(ordered)) };
  return { ...base, planCanonicalHash: hash(base) };
}

export async function createDisposableNativeRewards({ now, snapshot: _snapshot,
  selected = ["rewards-card:quicksilver-cash-rewards"], texts = {}, sourceOverrides = {},
  recordExpiryOffsetsMs = {}, watcherRuntimePackageRootHash, adapterOverrides = {}, parent = os.tmpdir() }) {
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
  const native = async (name) => import(pathToFileURL(path.join(runtimeRoot, name)).href);
  const control = await native("lib/control-plane.mjs");
  const html = await native("lib/catalog-record-html-proof.mjs");
  const captures = await native("lib/capture-integrity.mjs");
  const transportHelper = await native("test/helpers/watcher-transport-fixture.mjs");
  const hostHelper = await native("test/helpers/official-host-auth.mjs");
  const host = await native("lib/host-attestation.mjs");
  const approvals = await native("lib/official-host-approval-set.mjs");
  const exporter = await native("lib/watcher-transport-export.mjs");
  const releaseHelper = await native("test/helpers/record-release-v2.mjs");
  const cleanupTasks = [];
  const transport = transportHelper.createWatcherTransportFixture({ after: (f) => cleanupTasks.push(f) }, stateRoot,
    watcherRuntimePackageRootHash ? { runtimePackageRootHash: watcherRuntimePackageRootHash } : {});
  // The host trust lives inside this fixture's own root, so a harness that pins its roots
  // can name it and so its cleanup is the fixture's cleanup.
  const trust = hostHelper.createOfficialHostTestTrust({ root: path.join(root, "host-trust") });
  cleanupTasks.push(trust.cleanup);
  const ledger = new control.CatalogLedger(path.join(stateRoot, "catalog-control.sqlite"), {
    clock: () => new Date(now), officialHostTrustPolicy: trust.trustPolicy, ...transport.ledgerOptions });
  const hash = control.hashJson;
  const plan = await nativePlan(now, selected, hash, sourceOverrides, adapterOverrides);
  const recordControl = await native("lib/record-control.mjs");
  try {
    recordControl.validateCatalogRecordWatchPlan(plan);
  } catch (error) {
    const match = String(error?.message || "").match(/records\[(\d+)\]/u);
    const record = match ? plan.records[Number(match[1])] : null;
    throw new TypeError(`${error.message}${record ? `:${record.surfaceId}:${record.recordId}:${record.sourceAuthority}` : ""}`, { cause: error });
  }
  const selectedRecords = plan.records.filter((r) => selected.includes(r.recordId));
  const rawById = new Map(selectedRecords.map((r) => {
    const identity = r.requiredAssertions.find((assertion) => assertion.fieldPath === "/cardKey");
    const facts = r.requiredAssertions.filter((assertion) => assertion !== identity)
      .map((a) => `${a.fieldPath} ${JSON.stringify(a.value)}`).join(" ");
    const text = texts[r.recordId] || "Earn unlimited 1.5% cash back on every purchase.";
    return [r.recordId, `<main>${identity ? `<h1>${identity.value}</h1>` : ""}${r.sourceCandidates[0].url} ${facts} ${text}</main>`];
  }));
  const recordsByUrl = Map.groupBy(selectedRecords, (record) => record.sourceCandidates[0].url);
  const recordsBySource = new Map();
  const sources = [...recordsByUrl].map(([url, sourceRecords], index) => {
    const transportHostname = new globalThis.URL(url).hostname;
    const authorityHostname = transportHostname.replace(/^www\./u, "");
    const candidateText = candidateBody(sourceRecords, rawById);
    const capture = captures.persistCaptureObject(stateRoot, Buffer.from(candidateText));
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
  return { root, runtimeRoot, stateRoot, ledger, plan, selectedRecords, rawById, recordsBySource, sources, transport, trust,
    recordExpiryOffsetsMs,
    native, control, html, captures, hostHelper, host, approvals, exporter, releaseHelper, manifest,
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

export async function prepareDisposableNativeRegistry(f, now) {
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
  fs.mkdirSync(manifestRoot);
  const manifestPath = path.join(manifestRoot, "catalog-control.json");
  fs.writeFileSync(manifestPath, canonicalJson(manifest) + "\n");
  const proposal = await f.native("lib/proposal-gateway.mjs"), mutation = await f.native("lib/manifest-mutation.mjs");
  for (const [index, source] of f.sources.entries()) {
    const coverage = publishCoverage();
    const mutationAt = new Date(Date.parse(now) + index + 1).toISOString();
    const records = f.recordsBySource.get(source.sourceId);
    const candidateText = candidateBody(records, f.rawById);
    const raw = recordCapture(Buffer.from(candidateText));
    const sourceUrl = source.urls[0];
    const hostname = new URL(sourceUrl.url).hostname.replace(/^www\./u, "");
    const receiptAllowedHosts = sourceUrl.allowedHosts.map((host) => host.replace(/^www\./u, ""));
    const registryHash = hash(source);
    const receipt = { schemaVersion: 2, receiptType: "CANDIDATE_PINNED_FETCH", sourceId: source.sourceId,
      sourceRegistryHash: registryHash, sourceRole: "PRIMARY", requestedUrl: sourceUrl.url, finalUrl: sourceUrl.url,
      finalHost: hostname, allowedHosts: receiptAllowedHosts, redirectHosts: [hostname], sourceFetchMode: "HTTP",
      transport: "PINNED_HTTPS", httpStatus: 200, contentType: "text/html", selectorRef: null,
      contentHash: raw.contentHash, objectHash: raw.objectHash, byteLength: raw.byteLength, retrievedAt: now };
    const rr = recordCapture(Buffer.from(canonicalJson(receipt) + "\n"));
    ledger.db.prepare(`INSERT INTO candidate_capture_receipts(receipt_hash,source_id,source_registry_hash,source_role,requested_url,final_url,
      final_host,allowed_hosts_json,redirect_hosts_json,fetch_mode,http_status,content_type,selector_ref,content_object_hash,content_hash,byte_length,retrieved_at,created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(rr.objectHash, source.sourceId, registryHash, "PRIMARY", sourceUrl.url, sourceUrl.url,
      hostname, canonicalJson(receiptAllowedHosts), canonicalJson([hostname]), "HTTP", 200, "text/html", null, raw.objectHash, raw.contentHash, raw.byteLength, now, now);
    const citation = { sourceId: source.sourceId, sourceRole: "PRIMARY", requestedUrl: sourceUrl.url, finalUrl: sourceUrl.url,
      contentHash: raw.contentHash, objectHash: raw.objectHash, byteLength: raw.byteLength, retrievedAt: now, selectorRef: null, receiptHash: rr.objectHash };
    const packet = { schemaVersion: 1, packetType: "DISCOVERY_PROPOSAL", proposalId: "disposable-proposal-" + index, generatedAt: mutationAt,
      actor: "catalog-weekly-expansion", kind: "EXPANSION_CANDIDATE", targetEventId: null, observationRef: null,
      mutation: { operation: "ADD_SOURCE", sourceId: source.sourceId, replacesSourceId: null, source,
        expectedManifestHash: f.control.sha256Hex(fs.readFileSync(manifestPath)), nextCatalogVersion: now.slice(0, 10) + "." + (index + 2) },
      contractEvidenceHashes: [...new Set(records.map((r) => coverage.surfaceHashes.get(r.surfaceId))), coverage.censusHash], findings: source.facts.map((fact) => ({ factId: fact.factId, surfaceId: fact.surfaceId,
        claims: fact.assertions.map((a) => ({ ...a, qualifiers: {} })), citations: [citation] })) };
    const submitted = proposal.submitDiscoveryProposal(ledger, packet);
    mutation.applyManifestProposal({ ledger, eventId: submitted.event.eventId, proposalHash: submitted.packetHash,
      manifestRoot, manifestPath, actor: "catalog-sole-writer", now: new Date(mutationAt) });
  }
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

export async function completeDisposableNativeRelease(f, { now, snapshot, executeCapture, authority = null, activeSources = null }) {
  authority ??= await prepareDisposableNativeRegistry(f, now);
  const { ledger, control: { hashJson: hash, AttemptPublisher, sha256Hex }, stateRoot, plan } = f;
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
  for (const source of fullSources) {
    const records = f.recordsBySource.get(source.sourceId) ?? [];
    const sourceText = records.length ? sourceBody(records, f.rawById)
      : `<main>discovery-only observation ${source.urls[0].url}</main>`;
    const docs = executeCapture ? await executeCapture({ source, sourceRegistryHash: attempt.registryHash,
      attemptId: attempt.attemptId, phase: 'FIRST_PASS', retrievedAt: now, sourceText }) : f.transport.documents({ source, sourceRegistryHash: attempt.registryHash,
      attemptId: attempt.attemptId, phase: "FIRST_PASS", retrievedAt: now,
      valuesByRole: { PRIMARY: sourceText } });
    const observedHash = hash(docs.map((d) => ({ role: d.role, contentType: "HTML", contentHash: d.contentHash })));
    const recorded = ledger.recordObservation(attempt.attemptId, { sourceId: source.sourceId, status: "NEW_BASELINE", observedHash, observedAt: now,
      evidence: { extractHash: observedHash, finalHost: source.urls[0].allowedHosts[0], httpStatus: 200, contentType: "HTML", recipeVersion: source.recipe.version,
        redirectHosts: source.urls[0].allowedHosts, documents: docs,
        bindings: source.facts.map((fact) => ({ factId: fact.factId, ok: true, missingAssertions: [] })),
        passes: [{ phase: "FIRST_PASS", retrievedAt: now, observedHash, outcome: "SUCCESS", failures: [] }] }, queueItems: [] });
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
  const exported = f.exporter.buildCandidateWatcherTransportBridgeArtifactSet({ ledger, receiptCanonicalHashes: selectedReceiptHashes });
  const receipts = JSON.parse(exported.artifacts.find((a) => a.name === "transport-provenance-receipts.json").bytes);
  const contentArtifacts = exported.artifacts.filter((a) => a.name !== "transport-provenance-receipts.json");
  const bindings = [];
  for (const record of f.selectedRecords) {
    const sourceEntry = f.sources.find((source) =>
      f.recordsBySource.get(source.sourceId).some((candidate) => key(candidate) === key(record)));
    const receipt = receipts.find((row) => row.sourceId === sourceEntry.sourceId);
    const sourceText = sourceBody(f.recordsBySource.get(sourceEntry.sourceId), f.rawById);
    const extract = f.html.deriveCatalogRecordHtmlProofExtract({ captureBytes: Buffer.from(sourceText) });
    const contentHash = sha256Hex(extract);
    const extractName = "record-extracts/" + contentHash + ".txt";
    if (!contentArtifacts.some((artifact) => artifact.name === extractName)) {
      contentArtifacts.push({ name: extractName, bytes: extract });
    }
    const source = { sourceId: receipt.sourceId, sourceRole: receipt.sourceRole, registryEntryHash: receipt.sourceRegistryEntryHash,
      url: receipt.requestedUrl, finalUrl: receipt.finalUrl, contentHash, captureHash: receipt.capture.contentHash,
      captureKind: receipt.capture.kind, captureMediaType: receipt.mediaTypeEssence, extractionAlgorithm: "SOURCE_VISIBLE_STRUCTURAL_SCOPE_V2",
      extractionContractHash: f.html.hashCatalogRecordHtmlProofContract(), provenanceReceiptHash: receipt.receiptCanonicalHash,
      officialHostApprovalHash: authority.sets.find((s) => s.sourceId === receipt.sourceId).approvalSetCanonicalHash,
      observedAt: now, redirectHosts: receipt.redirectHosts };
    const siblings = record.sourceSiblingRosters[0].siblings.map((s) => plan.records.find((r) => key(r) === key(s)).recordIdentity);
    const assertions = record.requiredAssertions.map((a) => {
      const identityValue = a.fieldPath === "/cardKey";
      const valueText = identityValue ? a.value : JSON.stringify(a.value);
      const locator = f.html.buildCatalogRecordHtmlProofLocator({ sourcePointer: a.fieldPath,
        context: identityValue ? a.value : `${a.fieldPath} ${valueText}`, valueText,
        valueEncoding: identityValue ? "EXACT_STRING" : "CANONICAL_JSON_SCALAR",
        recordIdentity: record.recordIdentity, siblingRecordIdentities: siblings });
      const resolved = f.html.resolveCatalogRecordHtmlProof({ extractText: extract.toString("utf8"), locator,
        fieldPath: a.fieldPath, expectedRecordIdentity: record.recordIdentity,
        expectedSiblingRecordIdentities: siblings, expectedCanonicalEntityId: record.recordIdentity.canonicalEntityId });
      if (resolved.errors.length) {
        throw new TypeError(`${record.recordId}:${a.fieldPath}:${resolved.errors.join(",")}:${JSON.stringify({
          anchors: record.recordIdentity.scopeAnchorFields.map((anchor) => anchor.value),
          siblingAnchors: siblings.map((sibling) => sibling.scopeAnchorFields.map((anchor) => anchor.value)),
          extract: extract.toString("utf8"),
        })}`);
      }
      const base = { schemaVersion: 3, ...a, sourceIndex: 0, sourceContentHash: contentHash, locator };
      const { schemaVersion: _schemaVersion, ...assertion } = base;
      return { ...assertion, locatorHash: hash(base) };
    });
    bindings.push({ schemaVersion: 4, adapterId: record.adapterId, adapterContractHash: record.adapterContractHash,
      surfaceId: record.surfaceId, recordId: record.recordId, recordValueHash: record.recordValueHash, proofTargetHash: record.proofTargetHash,
      observedAt: now,
      expiresAt: new Date(Date.parse(now) + (f.recordExpiryOffsetsMs[record.recordId] ?? 30 * 60_000)).toISOString(),
      sourceAuthority: record.sourceAuthority, sources: [source], assertions });
  }
  const collections = { "host-approvals.json": authority.hostApprovals, "host-attestations.json": authority.attestations,
    "judge-acknowledgements.json": [], "official-host-approval-sets.json": authority.sets,
    "receipt-bindings.json": bindings, "transport-provenance-receipts.json": receipts };
  const provenance = { sourceRegistryCanonicalHash: ledger.getMeta("registry_hash"), watcherRuntimePackageRootHash: ledger.watcherTransportRuntimePackageRootHash,
    officialHostRoleTrustStoreCanonicalHash: ledger.officialHostTrustStore.canonicalHash,
    watcherTransportTrustStoreCanonicalHash: ledger.watcherTransportTrustStore.canonicalHash };
  const bridgeArgs = { generatedAt: now, recordContractHash: plan.recordContractHash, manifestId: "disposable-native-bridge", provenance, collections, contentArtifacts };
  const unsigned = buildNativeRewardsBridgeCandidate(bridgeArgs);
  const embedded = new Map(unsigned.artifacts.map((a) => [a.name, { ...a, bytes: Buffer.from(a.bytesBase64, "base64") }]));
  const proof = await f.native("lib/record-release-proof-auth.mjs");
  collections["judge-acknowledgements.json"] = bindings.map((binding, index) => f.hostHelper.signedCatalogRecordJudgeAcknowledgement({
    binding, recordContractHash: plan.recordContractHash, approvedAt: now, trust: f.trust,
    eventId: "disposable-record-judge-" + index, nonce: "disposable-record-nonce-" + index,
    proofAttemptId: attempt.attemptId, judgeProofPackageCanonicalHash: proof.hashCatalogRecordJudgeProofPackage(
      { binding, recordContractHash: plan.recordContractHash, bridge: { document: unsigned, embedded } }) }));
  const bridge = buildNativeRewardsBridgeCandidate(bridgeArgs), n = bindings.length, denominator = plan.recordCount;
  const percent = (a, b) => b ? Number((a / b * 100).toFixed(2)) : 100;
  const candidateSafeServing = { scope: "AUTOMATIC_MONETARY_GUIDANCE", candidateEnforced: true, numerator: denominator, denominator, percent: 100,
    receiptBacked: n, controlledUnverified: denominator - n, uncontrolled: 0, controlSurfaceCount: 2, controlSurfaceDenominator: 2,
    controlContractHash: hash("disposable-control"), enforcementBundleHash: hash("disposable-enforcement"), bindingErrors: [],
    surfaceSummaries: plan.surfaceSummaries.map((s) => ({ surfaceId: s.surfaceId, controlMode: "USER_CONFIRMATION_BOUNDARY", active: true,
      denominator: s.recordDenominator, receiptBacked: bindings.filter((b) => b.surfaceId === s.surfaceId).length,
      controlledUnverified: s.recordDenominator - bindings.filter((b) => b.surfaceId === s.surfaceId).length, uncontrolled: 0 })) };
  const governedReleaseId = ledger.getMeta("governed_release_id") || "disposable-native-release";
  const release = f.releaseHelper.buildRecordReleaseFixture({ plan, candidateSafeServing, appSnapshotCommit: snapshot, releaseId: governedReleaseId, generatedAt: now });
  const evidence = release.documents["record-evidence.json"];
  for (const row of evidence.rows) {
    const binding = bindings.find((b) => key(b) === key(row));
    if (!binding) continue;
    row.state = "VERIFIED"; row.reasonCodes = []; row.servingDisposition = "RECEIPT_BACKED";
    row.evidence = [{ adapterId: binding.adapterId, adapterContractHash: binding.adapterContractHash, observedAt: binding.observedAt,
      expiresAt: binding.expiresAt, sourceUrls: binding.sources.map((s) => s.url).sort(), contentHashes: binding.sources.map((s) => s.contentHash).sort(), assertedFieldCount: binding.assertions.length }];
  }
  evidence.evidenceRowsHash = hash({ schemaVersion: 1, type: "catalog-record-evidence-state", generatedAt: now, rows: evidence.rows });
  evidence.rawEvidence = { numerator: n, denominator, percent: percent(n, denominator), fullCurrent: n === denominator };
  Object.assign(evidence.serving, { receiptBacked: n, withheld: denominator - n, safeServingNumerator: n, safeServingPercent: percent(n, denominator) });
  evidence.evidenceStateCounts.VERIFIED = n; evidence.evidenceStateCounts.EVIDENCE_DEBT = denominator - n;
  evidence.automaticMonetaryGuidance.verifiedButIneligible = n; evidence.automaticMonetaryGuidance.withheldUnverified = denominator - n;
  for (const s of evidence.surfaceSummaries) {
    s.verified = bindings.filter((b) => b.surfaceId === s.surfaceId).length; s.evidenceDebt = s.denominator - s.verified; s.rawBreadthPercent = percent(s.verified, s.denominator);
  }
  release.documents["receipt-bridge.json"] = bridge;
  Object.assign(release.manifest, provenance, { rawEvidenceBreadth: evidence.rawEvidence, receiptBridgeBundleCanonicalHash: bridge.bundleCanonicalHash, watchManifestCanonicalHash: bridge.watchManifestCanonicalHash });
  release.manifest.artifacts = release.manifest.artifacts.map((a) => {
    const bytes = Buffer.from(JSON.stringify(release.documents[a.name], null, 2) + "\n"); release.encoded[a.name] = bytes;
    return { name: a.name, canonicalHash: hash(release.documents[a.name]), bytesHash: sha256Hex(bytes), byteLength: bytes.length };
  });
  const { bundleCanonicalHash: _oldHash, ...base } = release.manifest;
  release.manifest.bundleCanonicalHash = hash(base);
  const directory = path.join(f.root, "release"); f.releaseHelper.writeRecordReleaseFixture(directory, release);
  if (!ledger.getMeta("governed_release_id")) ledger.setMeta("governed_release_id", governedReleaseId);
  const recordControl = await f.native("lib/record-control.mjs");
  const verified = recordControl.readCatalogRecordRelease({ ledger, directory, expectedAppCommit: snapshot, now: new Date(now) });
  return { directory, release, verified, bindings };
}
