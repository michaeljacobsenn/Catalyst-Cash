// Conditional bytes for the bounded first-FULL TEST path. No files are read/written and no live permission is returned.
import crypto from "node:crypto";
import path from "node:path";
import { canonicalCatalogJson as canonical } from "../shared/catalogEnvelopeSignature.js";
import { copyOriginalFullSqlModelData as copy } from "./freshness-k1-full-sql-tail.mjs";
import { parseOriginalFullInput, parseOriginalFullHttpsTransportProfile, parseOriginalScopedHttpsTransportProfile, ORIGINAL_FULL_HTTPS_PROFILE } from "./freshness-k1-original-full-input-contract.mjs";
const fail = () => { throw new Error("K1_FULL_ARTIFACT_BYTES_REFUSED"); };
const hash = value => crypto.createHash("sha256").update(value).digest("hex");
const equal = (a, b) => canonical(a) === canonical(b);
const exact = (v, keys) => v && typeof v === "object" && !Array.isArray(v) && equal(Object.keys(v).sort(), [...keys].sort());
const iso = v => typeof v === "string" && Number.isFinite(Date.parse(v)) && new Date(v).toISOString() === v;
const freeze = v => { if (v && typeof v === "object") { Object.values(v).forEach(freeze); Object.freeze(v); } return v; };
const models = new WeakSet(), scopedModels = new WeakSet();
const TOTALS = "UNCHANGED CHANGED FLAKY BINDING_MISS BROKEN_SOURCE REQUIRES_AGENT_FETCH FETCH_ERROR RECIPE_THIN NEW_BASELINE".split(" ");
const journalLimits = { requests: 4, concurrency: 2, hostStartIntervalMs: 2000, requestTimeoutMs: 15000, sourceTimeoutMs: 45000, maximumRetries: 3, paidExecution: false };
function retentionBody(attemptId, checkedAt, value) {
  const capture = parseOriginalFullInput("retention-capture-result", value.capture), operational = parseOriginalFullInput("retention-operational-result", value.operational);
  if (!capture || !operational || !iso(checkedAt)
    || [capture.removedAttempts, capture.removedMetadataFiles, capture.removedObjects, capture.missingPins, capture.unsafeEntries,
      operational.removedAttempts, operational.removedDiagnostics, operational.removedGatewayPackets, operational.removedInflight,
      operational.removedRollbackBundles, operational.missingPins, operational.unsafeEntries].some(n => n !== 0)
    || capture.objectPruneDeferred !== false || operational.pruneDeferred !== false
    || Object.values(operational.unresolvedInflight).some(n => n !== 0)
    || capture.quota.status !== "WITHIN_LIMIT" || operational.quota.status !== "WITHIN_LIMIT") fail();
  const body = { schemaVersion: 1, type: "catalog-retention-health", attemptId, checkedAt, issueCodes: [], clean: true, capture, operational };
  return { ...body, reportCanonicalHash: hash(canonical(body)) };
}
/** Data formatting only. The caller must authenticate the signed dispatch and verify the immutable ledger prefix.
 * Rebuild native insertion order: the request's JSON bytes are themselves hashed by native accounting. */
export function copyOriginalScopedCumulativeReceipt(value, expected) {
  if (arguments.length !== 2) fail();
  const c = copy(value), e = copy(expected), r = c?.request;
  if (!exact(e, ["attemptId", "sourceId", "url"]) || !exact(c, ["ledgerPath", "offset", "recordHash", "request"])
    || typeof c.ledgerPath !== "string" || !path.isAbsolute(c.ledgerPath) || path.resolve(c.ledgerPath) !== c.ledgerPath
    || c.ledgerPath === path.parse(c.ledgerPath).root || !Number.isSafeInteger(c.offset) || c.offset < 0
    || typeof c.recordHash !== "string" || !/^[a-f0-9]{64}$/.test(c.recordHash)
    || !exact(r, ["requestId", "sourceId", "url", "attemptId", "manifestDigest", "appSnapshotCommit"])
    || typeof r.requestId !== "string" || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(r.requestId)
    || typeof r.sourceId !== "string" || r.sourceId.length < 1 || r.sourceId.length > 256 || r.sourceId !== e.sourceId
    || typeof r.attemptId !== "string" || !/^scoped-[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(r.attemptId)
    || r.attemptId !== e.attemptId || typeof r.url !== "string" || r.url !== e.url
    || typeof r.manifestDigest !== "string" || !/^[a-f0-9]{64}$/.test(r.manifestDigest)
    || typeof r.appSnapshotCommit !== "string" || !/^[a-f0-9]{40}$/.test(r.appSnapshotCommit)) fail();
  const url = new URL(r.url);
  if (url.protocol !== "https:" || url.username || url.password || url.hash || url.href !== r.url) fail();
  return freeze({ ledgerPath: c.ledgerPath, offset: c.offset, recordHash: c.recordHash,
    request: { requestId: r.requestId, sourceId: r.sourceId, url: r.url, attemptId: r.attemptId,
      manifestDigest: r.manifestDigest, appSnapshotCommit: r.appSnapshotCommit } });
}
/** Inputs must be independently verified by the private caller. This source only predicts exact bytes for one closed profile. */
export function predictOriginalFullArtifactBytes(options) {
  if (arguments.length !== 1) fail();
  const { finiteHttps = false, priorCacheText = null, ...body } = copy(options);
  if (typeof finiteHttps !== "boolean") fail();
  return predictArtifactBytes(body, "FULL", priorCacheText, null, finiteHttps);
}
/** Closed SCOPED prediction only. Its input provenance and private owner remain separate requirements. */
export function predictOriginalScopedArtifactBytes(options) {
  if (arguments.length !== 1) fail();
  const input = copy(options);
  if (!exact(input, [...["attempt", "observations", "receipts", "preArtifacts", "workPlan", "retention", "clocks", "schedulerStats", "stateRoot", "completedAt", "publishedAt", "providerProfile"], "priorCacheText", ...(Object.hasOwn(input,"finiteHttps")?["finiteHttps"]:[]), ...(Object.hasOwn(input, "cumulativeReceipts") ? ["cumulativeReceipts"] : [])])) fail();
  const { priorCacheText, cumulativeReceipts = null, finiteHttps = false, ...body } = input;
  if(typeof finiteHttps!=="boolean")fail();
  if (cumulativeReceipts !== null && (!Array.isArray(cumulativeReceipts) || cumulativeReceipts.length !== 2)) fail();
  return predictArtifactBytes(body, "SCOPED", priorCacheText, cumulativeReceipts, finiteHttps);
}
function predictArtifactBytes(options, kind, priorCacheText, cumulativeReceipts = null, finiteHttps = false) {
  const input = copy(options), full = kind === "FULL";
  if (!exact(input, ["attempt", "observations", "receipts", "preArtifacts", "workPlan", "retention", "clocks", "schedulerStats", "stateRoot", "completedAt", "publishedAt", "providerProfile"])) fail();
  const { attempt: a, observations, receipts, preArtifacts, workPlan, retention, clocks, schedulerStats, stateRoot, completedAt, publishedAt, providerProfile } = input;
  if (typeof stateRoot !== "string" || !path.isAbsolute(stateRoot) || path.resolve(stateRoot) !== stateRoot || stateRoot === path.parse(stateRoot).root
    || !iso(completedAt) || !a || a.runKind !== kind || !new RegExp("^" + (full ? "full" : "scoped") + "-[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$").test(a.attemptId)
    || !iso(a.startedAt) || a.epoch !== a.startedAt.slice(0, 10) || a.registrySourceCount !== 2 || a.scopedSourceCount !== 2
    || ![a.registryHash, a.surfaceHash].every(v => typeof v === "string" && /^[a-f0-9]{64}$/.test(v))
    || !Array.isArray(observations) || observations.length !== 2 || !Array.isArray(receipts) || receipts.length !== 2
    || !Array.isArray(preArtifacts) || preArtifacts.length !== 3 || new Set(preArtifacts.map(a => a.name)).size !== 3
    || (full ? preArtifacts.filter(a => a.name === "governed-census-receipt.json").length !== 1
      || preArtifacts.filter(a => /^governed-surface-[a-f0-9]{24}\.json$/.test(a.name)).length !== 2
      : !equal(preArtifacts.map(a => a.name).sort(), ["bounded-scoped-attempt-binding.json",
        "bounded-dispatch-bindings.json", "bounded-scoped-provenance-references.json"].sort()))) fail();
  if (!exact(clocks, ["runStartedMs", "summaryMs", "cachePersistMs", "healthCheckedAt", "journalTimes"])
    || [clocks.runStartedMs, clocks.summaryMs, clocks.cachePersistMs].some(v => !Number.isSafeInteger(v) || v <= 0)
    || !Array.isArray(clocks.journalTimes) || clocks.journalTimes.length !== 5 || clocks.journalTimes.some(v => !iso(v)) || !iso(publishedAt)
    || !iso(clocks.healthCheckedAt)) fail();
  const sequence = [clocks.runStartedMs, Date.parse(a.startedAt), ...clocks.journalTimes.map(Date.parse), clocks.cachePersistMs, Date.parse(clocks.healthCheckedAt), clocks.summaryMs, Date.parse(completedAt), Date.parse(publishedAt)];
  if (sequence.some((v, i) => i > 0 && v < sequence[i - 1])) fail();
  if (!exact(schedulerStats, ["requests", "waitCount", "totalWaitMs", "cooldownDeferrals", "cooldownWaits", "totalCooldownWaitMs", "maximumObservedCooldownMs", "activeHostQueues", "activeHostCooldowns"])
    || schedulerStats.requests !== 2 || !Number.isSafeInteger(schedulerStats.waitCount) || schedulerStats.waitCount < 0
    || typeof schedulerStats.totalWaitMs !== "number" || schedulerStats.totalWaitMs < 0
    || ["cooldownDeferrals", "cooldownWaits", "totalCooldownWaitMs", "maximumObservedCooldownMs", "activeHostQueues", "activeHostCooldowns"].some(k => schedulerStats[k] !== 0)) fail();
  if (!workPlan || workPlan.registryHash !== a.registryHash || workPlan.surfaceHash !== a.surfaceHash || !iso(workPlan.generatedAt)
    || Date.parse(workPlan.generatedAt) < Date.parse(clocks.healthCheckedAt) || Date.parse(workPlan.generatedAt) > clocks.summaryMs
    || workPlan.currentness?.fullyCurrent !== false || !Array.isArray(workPlan.events)) fail();
  // This names an additional original configured-provider fact: receipt cache metadata alone cannot prove absent raw headers.
  // The private caller must authenticate this code pin, exact file-only URL entries and sole response header before using the model.
  const httpsProfile = providerProfile?.profile === ORIGINAL_FULL_HTTPS_PROFILE
    ? (full ? parseOriginalFullHttpsTransportProfile(providerProfile) : parseOriginalScopedHttpsTransportProfile(providerProfile)) : null;
  if ((!full || finiteHttps) && !httpsProfile) fail();
  if (httpsProfile) {
    if (httpsProfile.attemptId !== a.attemptId || !equal(httpsProfile.records.map(record => record.requestedUrl).sort(), receipts.map(receipt => receipt.requestedUrl).sort())) fail();
  } else if (!exact(providerProfile, ["sourceSha256", "headers", "fileOnlyUrls"])
    || providerProfile.sourceSha256 !== "c0c29c0c92874af5fa5cb9cf991c3f136ee308ea75fd00c0f254a140e38be8e0"
    || !equal(providerProfile.headers, { "content-type": "text/html; charset=utf-8" })
    || !Array.isArray(providerProfile.fileOnlyUrls) || providerProfile.fileOnlyUrls.length !== 2 || new Set(providerProfile.fileOnlyUrls).size !== 2
    || !equal([...providerProfile.fileOnlyUrls].sort(), receipts.map(r => r.requestedUrl).sort())) fail();
  let loaded = { loadStatus: "ABSENT", loadedPayloadHash: null, loadedStoredAt: null };
  if (priorCacheText !== null) {
    if (typeof priorCacheText !== "string" || Buffer.byteLength(priorCacheText) > 4096) fail();
    const prior = JSON.parse(priorCacheText), { payloadHash: priorHash, ...priorBody } = prior;
    if (!exact(prior, ["schemaVersion", "runtimeVersion", "cacheFormat", "storedAt", "entries", "payloadHash"])
      || prior.schemaVersion !== 2 || prior.runtimeVersion !== "19.1.0" || prior.cacheFormat !== "sha256-url-keyed-body-v2"
      || !Array.isArray(prior.entries) || prior.entries.length !== 0 || !iso(prior.storedAt)
      || priorCacheText !== JSON.stringify(prior) + "\n" || typeof priorHash !== "string"
      || priorHash !== hash(JSON.stringify(priorBody)) || Date.parse(prior.storedAt) > clocks.runStartedMs
      || clocks.cachePersistMs - Date.parse(prior.storedAt) >= 604800000) fail();
    // All possible original cache-load clocks are between attempt start and persist.
    // The empty snapshot is valid throughout that interval; no missing lexical clock is invented.
    loaded = { loadStatus: "LOADED", loadedPayloadHash: priorHash, loadedStoredAt: prior.storedAt };
  }
  const payload = { schemaVersion: 2, runtimeVersion: "19.1.0", cacheFormat: "sha256-url-keyed-body-v2", storedAt: new Date(clocks.cachePersistMs).toISOString(), entries: [] };
  const payloadHash = hash(JSON.stringify(payload)), cacheText = JSON.stringify({ ...payload, payloadHash }) + "\n";
  const cacheOutcome = finiteHttps ? "MISS_UNCACHEABLE" : "MISS_UNSTORED";
  const cacheAttempts = finiteHttps ? 0 : 2;
  const activity = { lookups: cacheAttempts, hits: 0, misses: cacheAttempts, writes: 0, rejections: cacheAttempts, evictions: 0, deletes: 0, restoredEntries: 0, revalidationNotModified: 0, revalidationModified: 0 };
  const conditionalCache = { schemaVersion: 1, storage: { ...loaded, loadErrorCode: null, loadedEntries: 0, maximumAgeMs: 604800000, persisted: true, persistedEntries: 0, persistedPayloadHash: payloadHash,
    persistedAt: payload.storedAt, persistedBytes: Buffer.byteLength(cacheText) }, state: { entries: 0, totalBytes: 0 }, activity };
  const transport = { schemaVersion: 1, runtimeVersion: "19.1.0", conditionalCache, hostScheduler: schedulerStats };
  const journal = [{ type: "LIMITS", kind, ...journalLimits, ...(full ? {} : { requests: 40 }), at: clocks.journalTimes[0] }], results = [];
  const sourceIds = new Set(), urls = new Set();
  for (const [i, v] of observations.entries()) {
    const o = v.observation, r = receipts[i], document = o?.evidence?.documents?.[0];
    if (!o || o.status !== "NEW_BASELINE" || !document || o.evidence.documents.length !== 1 || o.evidence.bindings.length !== 1
      || document.automaticBindingEligible !== false || document.provenanceDebtReason !== "SURFACE_PARSER_UNAVAILABLE"
      || !r || r.sourceId !== o.sourceId || r.attemptId !== a.attemptId || r.sourceRegistryHash !== a.registryHash
      || r.capture.objectHash !== v.raw.objectHash || r.capture.contentHash !== v.raw.contentHash || r.capture.byteLength !== v.raw.byteLength
      || r.httpStatus !== 200 || r.requestedUrl !== r.finalUrl || new URL(r.requestedUrl).protocol !== "https:"
      || r.mediaType !== "text/html; charset=utf-8" || r.mediaTypeEssence !== "text/html"
      || !equal(r.transportMetadata, { attempts: 1, cacheOutcome, conditionalRequest: false, retryCount: 0, retryDelayMs: 0, retryEvents: [], revalidationStatus: null })
      || sourceIds.has(o.sourceId) || urls.has(r.requestedUrl) || o.evidence.bindings[0].ok !== false
      || v.metadataRelativePath !== "untrusted/attempts/" + a.attemptId + "/" + o.sourceId + "." + v.metadataHash + ".json" || typeof v.metadataHash !== "string" || !/^[a-f0-9]{64}$/.test(v.metadataHash)) fail();
    if (httpsProfile) {
      const raw = httpsProfile.records[i];
      if (raw.sourceId !== o.sourceId || raw.requestedUrl !== r.requestedUrl || raw.rawFinalUrl !== r.finalUrl
        || raw.rawBodyHash !== r.capture.contentHash || raw.rawBodyByteLength !== r.capture.byteLength
        || raw.headers["content-type"] !== r.mediaType || !equal(raw.rawRedirectHosts, o.evidence.redirectHosts)
        || !equal(raw.rawRedirectHosts.map(host => host.replace(/^www\./, "")), r.redirectHosts)) fail();
    }
    sourceIds.add(o.sourceId); urls.add(r.requestedUrl);
    const id = i + 1, atStart = clocks.journalTimes[1 + i * 2], atEnd = clocks.journalTimes[2 + i * 2];
    if (!iso(r.retrievedAt) || !iso(o.observedAt) || Date.parse(r.retrievedAt) < Date.parse(atEnd) || o.observedAt < r.retrievedAt) fail();
    const cumulative = cumulativeReceipts === null ? {} : { cumulative: copyOriginalScopedCumulativeReceipt(cumulativeReceipts[i],
      { attemptId: a.attemptId, sourceId: o.sourceId, url: r.requestedUrl }) };
    journal.push({ type: "STARTED", id, sourceId: o.sourceId, url: r.requestedUrl, active: 1, ...cumulative, at: atStart });
    journal.push({ type: "SETTLED", id, sourceId: o.sourceId, url: r.requestedUrl, ...cumulative, outcome: "FINISHED", status: 200,
      response: { status: 200, redirect: null, contentType: "text/html", responseContentType: r.mediaType, etag: null, lastModified: null, retryAfter: null },
      bodyHash: r.capture.contentHash, capturedByteLength: r.capture.byteLength, error: null, at: atEnd });
    results.push({ sourceId: o.sourceId, status: o.status, observedHash: o.observedHash, bindingMisses: 1, evidenceHash: hash(canonical(o.evidence)),
      captureMetadataHash: v.metadataHash, captureMetadataPath: path.join(stateRoot, v.metadataRelativePath),
      provenanceDocuments: o.evidence.documents, transport: { schemaVersion: 1, documentCount: 1, documentsWithTransport: 1, networkAttempts: 1,
        retryCount: 0, retryDelayMs: 0, conditionalRequests: 0, revalidation304: 0, cacheOutcomes: { [cacheOutcome]: 1 }, retryReasons: {} } });
  }
  const totals = Object.fromEntries(TOTALS.map(k => [k, 0])); totals.NEW_BASELINE = 2; totals.BINDING_MISS = 2;
  const summary = { durationMs: clocks.summaryMs - clocks.runStartedMs, totals, fullCurrent: false, backlogCount: workPlan.events.length, transport };
  const artifacts = preArtifacts.map(a => { if (!exact(a, ["name", "text"]) || typeof a.text !== "string" || canonical(JSON.parse(a.text)) + "\n" !== a.text) fail(); return a; });
  for (const [name, body] of [["retention-health.json", retentionBody(a.attemptId, clocks.healthCheckedAt, retention)],
    ["source-observations.json", { schemaVersion: 3, runtimeVersion: "19.1.0", transport, results }], ["work-plan.json", workPlan], ["run-summary.json", summary]]) artifacts.push({ name, text: canonical(body) + "\n" });
  artifacts.push({ name: "request-admission.txt", text: journal.map(r => JSON.stringify(r) + "\n").join("") });
  const artifactManifestHash = hash(canonical(artifacts.map(a => ({ name: a.name, sha256: hash(a.text) })).sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0)));
  const current = { schemaVersion: 1, attemptId: a.attemptId, epoch: a.epoch, completedAt,
    artifactPath: path.join(stateRoot, "artifacts/attempts", a.attemptId), artifactManifestHash, registryHash: a.registryHash, surfaceHash: a.surfaceHash };
  const heartbeat = { schemaVersion: 1, attemptId: a.attemptId, epoch: a.epoch, completedAt, publishedAt, registryHash: a.registryHash, surfaceHash: a.surfaceHash,
    fullCurrent: summary.fullCurrent, backlogCount: summary.backlogCount, totals, artifactManifestHash };
  const model = freeze({ type: full ? "ORIGINAL_FULL_ARTIFACT_BYTES_TEST_ONLY" : "ORIGINAL_SCOPED_ARTIFACT_BYTES_CONDITIONAL_ONLY", artifacts, cacheText,
    latestText: full ? canonical(current) + "\n" : null, heartbeatText: full ? canonical(heartbeat) + "\n" : null,
    ...(full ? {} : { artifactPath: path.join(stateRoot, "artifacts/diagnostics", a.attemptId), currentUpdated: false, heartbeatUpdated: false }),
    completeSqlAndFiles: false, inputProvenanceQualified: false, zeroPruningQualified: false, ownerContinuationAllowed: false, executionAuthority: false, captureAllowed: false, counted: false });
  (full ? models : scopedModels).add(model); return model;
}
export function compareOriginalFullArtifactBytes(model, actual) {
  if (!models.has(model) || !equal(copy(actual), { artifacts: model.artifacts, cacheText: model.cacheText, latestText: model.latestText, heartbeatText: model.heartbeatText })) fail();
  return Object.freeze({ type: "ORIGINAL_FULL_ARTIFACT_BYTES_MATCH_TEST_ONLY", artifactCount: 8, completeSqlAndFiles: false, inputProvenanceQualified: false,
    zeroPruningQualified: false, ownerContinuationAllowed: false, executionAuthority: false, captureAllowed: false, counted: false });
}

/** Exact conditional bytes only; this cannot provide an original owner or execution allowance. */
export function compareOriginalScopedArtifactBytes(model, actual) {
  if (arguments.length !== 2 || !scopedModels.has(model) || !equal(copy(actual), {
    artifacts: model.artifacts, cacheText: model.cacheText, latestText: null, heartbeatText: null })) fail();
  return Object.freeze({ type: "ORIGINAL_SCOPED_ARTIFACT_BYTES_MATCH_CONDITIONAL_ONLY", artifactCount: 8,
    completeSqlAndFiles: false, inputProvenanceQualified: false, zeroPruningQualified: false,
    ownerContinuationAllowed: false, executionAuthority: false, captureAllowed: false, counted: false });
}
