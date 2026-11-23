// Operator association only. The original recorded issuer owns every START and hard stop.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { types } from "node:util";
import { fileURLToPath } from "node:url";
import { createProspectiveIntegrationCapture, createProspectiveIntegrationCaptureUnder } from "./acquisition-grant-ledger.mjs";
import { PROSPECTIVE_TRANSPORT_POLICY, prospectiveTransportTarget, cancellationCompletionTransportPolicy } from "./acquisition-prospective-transport-policy.mjs";
import { C260_WIX_URL, isCompletionSourceWindow } from "./acquisition-cancellation-completion-policy.mjs";
import { RECORDED_PROSPECTIVE_ACQUISITION_WINDOWS } from "./acquisition-prospective-window.mjs";
import { inspectSettledCancellationCompletion, inspectC265ScopedRenewalSettlement } from "./acquisition-prospective-integration.mjs";
import { assertCancellationSourceRenewalMatches, inspectCancellationRenewalArtifact } from "./cancellation-source-renewal.mjs";
import { APPROVED_ACQUISITION_LEDGER } from "./acquisition-approved-extension.mjs";
import { A6_C265_FINITE_SOURCE, a6C265RenewedFiniteCapacity } from "../shared/a6FreshnessCapacity.js";
import { isC327SourceSuccessor, isC328SourceSuccessor, isPartialSourceSuccessor, partialSourceCapacity, partialSourcePredecessor,
  partialSourceTransport } from "./acquisition-c323-source-successor-policy.mjs";
import { c265ScopedRenewalTransport, isC265ScopedRenewal } from "./acquisition-c265-renewal-policy.mjs";
import { hashCatalogValueSync } from "../shared/catalogValueHash.js";
import { BARKBOX_DIAGNOSTIC_POLICY } from "./acquisition-barkbox-diagnostic-policy.mjs";
import { cancellationLinksHash, groupCancellationLinks, classifyHttpStatus, redactCancellationObservationUrl,
  validateObservationArtifact, writeCancellationObservationArtifactAtomically } from "./catalog-cancellation-link-audit.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// Exact URL/alias map from the preserved source intake, distinct from the URL-only policy hash.
const LINKS_HASH = "7775e5ccacfe80dadcb3ee8aa2b2d957b1aad1b4c841365f680f7021e56bcd7c";
const hash = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const refuse = message => { throw new Error("prospective cancellation refresh: " + message); };
const completionOperators = new WeakMap();
const policyFor = window => (isPartialSourceSuccessor(window) ? partialSourceTransport(window)
  : isC265ScopedRenewal(window) ? c265ScopedRenewalTransport(window)
  : cancellationCompletionTransportPolicy(window)) ?? PROSPECTIVE_TRANSPORT_POLICY;

// Only the fixed operator creates a context. The issuer checks it under the ledger lock before each START.
export function requireRecordedCompletionOperatorContext(context) {
  const operator = completionOperators.get(context);
  if (!operator) refuse("recorded completion requires the fixed writer");
  return () => {
    if (completionOperators.get(context) !== operator || !operator.checkBeforeStart)
      refuse("recorded completion writer is not bound to validated inputs");
    operator.checkBeforeStart();
  };
}
function readRegular(file) {
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try {
    const before = fs.fstatSync(fd);
    if (!before.isFile() || before.nlink !== 1 || before.size > 2 * 1024 * 1024) refuse("bounded regular input required");
    const bytes = fs.readFileSync(fd), after = fs.fstatSync(fd);
    if (before.dev !== after.dev || before.ino !== after.ino || before.size !== after.size
      || before.mtimeMs !== after.mtimeMs) refuse("input changed during read");
    return bytes;
  } finally { fs.closeSync(fd); }
}
function testRoot(root) {
  if (typeof root !== "string" || !path.isAbsolute(root) || path.resolve(root) !== root
    || !root.startsWith(fs.realpathSync(os.tmpdir()) + path.sep)
    || !path.basename(root).startsWith("prospective-integration-TEST-") || fs.realpathSync(root) !== root)
    refuse("canonical disposable TEST root required");
  const stat = fs.lstatSync(root);
  if (!stat.isDirectory() || stat.uid !== process.getuid() || (stat.mode & 0o777) !== 0o700)
    refuse("private owned TEST root required");
  return { dev: stat.dev, ino: stat.ino };
}
function verifyCompletionObservation(observation, settled, observedNow) {
  if (!observation || observation.httpStatus !== settled.status || observation.method !== settled.method
    || observation.reachability !== classifyHttpStatus(settled.status) || observation.cancellationFlowProof !== "NOT_REVIEWED"
    || observation.finalUrl !== (settled.finalUrl === null ? null : redactCancellationObservationUrl(settled.finalUrl))
    || observation.finalHost !== settled.finalHost || observation.redirectCount !== settled.redirectCount
    || observation.privateProvenanceSha256 !== settled.privateProvenanceSha256
    || JSON.stringify(observation.redirectHosts) !== JSON.stringify(settled.redirectHosts))
    refuse("completion observation differs from accounted settlement");
  const at = Date.parse(observation.observedAt);
  if (!Number.isFinite(at) || new Date(at).toISOString() !== observation.observedAt
    || at < Date.parse(settled.settledAt) || at >= Date.parse(settled.windowExpiresAt) || at > observedNow)
    refuse("completion observation clock differs from accounted settlement");
}

function projectBarkBoxObservation(group, settled) {
  return { url: group.url, aliases: [...group.aliases], observedAt: settled.settledAt, method: settled.method,
    reachability: classifyHttpStatus(settled.status), cancellationFlowProof: "NOT_REVIEWED", httpStatus: settled.status,
    finalUrl: redactCancellationObservationUrl(settled.finalUrl), finalHost: settled.finalHost,
    redirectCount: settled.redirectCount, redirectHosts: [...settled.redirectHosts] };
}

function readCancellationInputs(catalogBytes, contractBytes) {
  const links = JSON.parse(catalogBytes).CANCELLATION_LINKS;
  const groups = groupCancellationLinks(links);
  if (cancellationLinksHash(links) !== LINKS_HASH
    || hash(JSON.stringify(groups.map(group => group.url).sort())) !== PROSPECTIVE_TRANSPORT_POLICY.cancellationUrlSetSha256)
    refuse("catalog target/alias binding changed");
  const contract = JSON.parse(contractBytes);
  const freshnessSlaDays = contract.surfaces?.find(surface => surface.id === "CANCELLATION_LINKS")?.freshness?.tightDays;
  if (!Number.isFinite(freshnessSlaDays) || freshnessSlaDays <= 0) refuse("positive existing freshness SLA required");
  return { links, groups, freshnessSlaDays };
}

/** Read-only verification of the complete ledger-bound artifact. Pilot adoption is separate. */
export function verifySettledCancellationUnion({ records, ledgerBytes, journalPath, catalogBytes, contractBytes,
  artifactBytes, observedNow = Date.now() }) {
  const { links, groups, freshnessSlaDays } = readCancellationInputs(catalogBytes, contractBytes);
  const artifact = JSON.parse(artifactBytes), observations = new Map(artifact.observations.map(item => [item.url, item]));
  if (!Number.isSafeInteger(observedNow)) refuse("completion verification clock invalid");
  const checked = validateObservationArtifact(artifact, links, groups, { requireComplete: true, enforceFreshness: true,
    enforceHealth: true, freshnessSlaDays, now: new Date(observedNow) });
  if (checked.errors.length) refuse("complete cancellation artifact is not current and healthy");
  const proof = inspectSettledCancellationCompletion(records, ledgerBytes, journalPath);
  for (const settled of proof.observations) {
    const observation = observations.get(settled.initialUrl);
    verifyCompletionObservation(observation, settled, observedNow);
    if (settled.initialUrl === BARKBOX_DIAGNOSTIC_POLICY.initialUrl && observation.observedAt !== settled.settledAt)
      refuse("diagnostic occurrence clock differs");
  }
  return Object.freeze({ type: "settled-cancellation-completion-union", artifactSha256: hash(artifactBytes),
    recordSha256: proof.recordSha256, ledgerSha256: proof.ledgerSha256, journalSha256: proof.journalSha256,
    baselineStarts: proof.baselineStarts, sourceStarts: proof.sourceStarts, targetCount: proof.observations.length,
    executionAuthority: false });
}

function verifyScopedRenewalArtifact({ records, catalogBytes, contractBytes, previousArtifactBytes, replacementBytes, observedNow }, settled) {
  if (!Number.isSafeInteger(observedNow)) refuse("scoped renewal clock invalid");
  const window = records.at(-1), predecessor = isPartialSourceSuccessor(window) ? partialSourcePredecessor(window) : null;
  const partial = predecessor !== null;
  const plan = partial ? window.partialPlan : window?.renewalPlan;
  if (observedNow > Date.parse(plan?.requiredThrough)) refuse("scoped renewal horizon elapsed");
  const artifact = JSON.parse(replacementBytes);
  let scoped;
  if (isC327SourceSuccessor(window) || isC328SourceSuccessor(window)) {
    const baseline = records[11].renewalPlan.baseline;
    if (hash(previousArtifactBytes) !== baseline.artifactSha256 || hash(catalogBytes) !== baseline.catalogSha256
      || hash(contractBytes) !== baseline.contractSha256) refuse("exact original source artifact inputs changed");
    const { links, groups, freshnessSlaDays } = readCancellationInputs(catalogBytes, contractBytes);
    const checked = validateObservationArtifact(artifact, links, groups, { requireComplete: true, enforceFreshness: true,
      enforceHealth: true, freshnessSlaDays, now: new Date(plan.requiredThrough) });
    if (checked.errors.length || settled.observations.length !== 137 || artifact.observations.length !== 137)
      refuse("replacement is not current, healthy and complete");
    // The journal validates each exact target, redirect and retained predecessor before this projection.
    scoped = { replacementSha256: hash(replacementBytes), retainedCount: settled.retainedSourceCount,
      refreshedCount: settled.acquiredSourceCount };
  } else {
    scoped = inspectCancellationRenewalArtifact({ catalogBytes, contractBytes, artifactBytes: previousArtifactBytes },
      plan?.requiredThrough, replacementBytes);
  }
  const generatedAt = Date.parse(artifact.generatedAt);
  if (generatedAt !== Math.max(...settled.observations.map(row => Date.parse(row.settledAt)))
    || new Date(generatedAt).toISOString() !== artifact.generatedAt || generatedAt > observedNow)
    refuse("scoped renewal generation clock differs");
  const next = new Map(artifact.observations.map(row => [row.url, row]));
  for (const row of settled.observations) {
    const observation = next.get(row.initialUrl);
    if (observation?.observedAt !== row.settledAt) refuse("scoped renewal observation clock differs from settlement");
    verifyCompletionObservation(observation, row, observedNow);
  }
  const sourceStarts = partial ? settled.baselineStarts - A6_C265_FINITE_SOURCE.starts : settled.sourceStarts;
  const maximumSourceStarts = partial
    ? predecessor.starts - A6_C265_FINITE_SOURCE.starts + partialSourceCapacity(window).integrationMaximum
    : plan.accounting.maximumStarts;
  const sourceBasis = Object.freeze({ recordSha256: settled.recordSha256, artifactSha256: scoped.replacementSha256,
    ledgerSha256: settled.ledgerSha256, ledgerBytes: settled.ledgerByteLength, journalSha256: settled.journalSha256,
    journalBytes: settled.journalByteLength, starts: settled.baselineStarts,
    journalRequests: A6_C265_FINITE_SOURCE.journalRequests + sourceStarts,
    maximumSourceStarts, lastSettledAt: artifact.generatedAt,
    ...(partial ? { diagnosticRecordSha256: predecessor.recordSha256 } : {}),
    requiredThrough: plan.requiredThrough });
  a6C265RenewedFiniteCapacity(sourceBasis);
  return Object.freeze({ type: partial ? "c323-partial-source-union-closeout" : "c265-scoped-renewal-union-closeout",
    planSha256: partial ? hashCatalogValueSync(plan) : plan.planSha256, sourceBasis,
    artifactSha256: scoped.replacementSha256, targetCount: scoped.retainedCount + scoped.refreshedCount,
    retainedCount: partial ? settled.retainedSourceCount : scoped.retainedCount,
    refreshedCount: partial ? settled.acquiredSourceCount : scoped.refreshedCount,
    recordSha256: settled.recordSha256, ledgerSha256: settled.ledgerSha256, journalSha256: settled.journalSha256,
    ledgerByteLength: settled.ledgerByteLength, journalByteLength: settled.journalByteLength,
    baselineStarts: settled.baselineStarts, sourceStarts: settled.sourceStarts,
    lastSettledAt: artifact.generatedAt, executionAuthority: false });
}

/** Read-only closeout of the same stale-row plan against the actual settled journal. */
export function verifyC265ScopedRenewalUnion({ records, ledgerBytes, journalPath, catalogBytes, contractBytes,
  previousArtifactBytes, replacementBytes, observedNow = Date.now() }) {
  const settled = inspectC265ScopedRenewalSettlement(records, ledgerBytes, journalPath);
  return verifyScopedRenewalArtifact({ records, catalogBytes, contractBytes, previousArtifactBytes, replacementBytes, observedNow }, settled);
}

/** Reconstruct exact public bytes after an interrupted final write, with no capture or mutation. */
export function recoverC265ScopedRenewalUnion({ records, ledgerBytes, journalPath, catalogBytes, contractBytes,
  previousArtifactBytes, observedNow = Date.now() }) {
  const settled = inspectC265ScopedRenewalSettlement(records, ledgerBytes, journalPath);
  const current = JSON.parse(previousArtifactBytes);
  const updated = new Map(settled.observations.map(row => [row.initialUrl, row]));
  const observations = current.observations.map(old => {
    const row = updated.get(old.url);
    if (!row) return old;
    const finalUrl = row.finalUrl === null ? null : redactCancellationObservationUrl(row.finalUrl);
    return { url: old.url, aliases: [...old.aliases], observedAt: row.settledAt, method: row.method,
      reachability: classifyHttpStatus(row.status), cancellationFlowProof: "NOT_REVIEWED",
      httpStatus: row.status, finalUrl, finalHost: row.finalHost,
      redirectCount: row.redirectCount, redirectHosts: [...row.redirectHosts],
      ...(row.privateProvenanceSha256 ? { privateProvenanceSha256: row.privateProvenanceSha256 } : {}) };
  });
  const generatedAt = new Date(Math.max(...settled.observations.map(row => Date.parse(row.settledAt)))).toISOString();
  const reachability = Object.fromEntries([...new Set(observations.map(row => row.reachability))].sort()
    .map(value => [value, observations.filter(row => row.reachability === value).length]));
  const artifact = { ...current, generatedAt, observations,
    summary: { reachability, cancellationFlowProof: { NOT_REVIEWED: observations.length } } };
  const replacementBytes = Buffer.from(JSON.stringify(artifact, null, 2) + "\n");
  const proof = verifyScopedRenewalArtifact({ records, catalogBytes, contractBytes, previousArtifactBytes, replacementBytes, observedNow }, settled);
  return { replacementBytes, proof };
}

async function refresh({ catalogPath, observationPath, contractPath, capture, firstCapture, firstUrl, now, qualification, checkIdentity,
  completionContext = null }) {
  checkIdentity();
  const catalogBytes = readRegular(catalogPath), contractBytes = readRegular(contractPath);
  const { links, groups, freshnessSlaDays } = readCancellationInputs(catalogBytes, contractBytes);
  let priorBytes = readRegular(observationPath), artifact = JSON.parse(priorBytes);
  const checkBoundInputBytes = () => {
    checkIdentity();
    if (!readRegular(catalogPath).equals(catalogBytes) || !readRegular(contractPath).equals(contractBytes)
      || !readRegular(observationPath).equals(priorBytes)) refuse("input changed; preserve settled response for reconciliation");
  };
  const initial = validateObservationArtifact(artifact, links, groups, { requireComplete: true, freshnessSlaDays });
  if (initial.errors.length) refuse("existing observation artifact is not structurally valid");
  const previous = new Map(artifact.observations.map(observation => [observation.url, observation]));
  const eligibility = firstCapture.eligibility ? firstCapture.eligibility() : { settledTargets: [] };
  const completion = eligibility.completion;
  if (completion) {
    if (!eligibility.settledTargets.length && !qualification && hash(priorBytes) !== completion.priorArtifactSha256)
      refuse("approved original partial artifact differs");
    const observedNow = now();
    for (const retained of completion.retained) {
      const observation = previous.get(retained.initialUrl);
      verifyCompletionObservation(observation, retained, observedNow);
      if (observedNow - Date.parse(observation.observedAt) > freshnessSlaDays * 86400000)
        refuse("retained completion observation expired");
    }
    if (observedNow - Date.parse(completion.barkBox.settledAt) > freshnessSlaDays * 86400000)
      refuse("BarkBox completion observation expired");
    const barkBoxGroup = groups.find(group => group.url === completion.barkBox.initialUrl);
    if (eligibility.settledTargets.length) {
      const observation = previous.get(barkBoxGroup.url);
      verifyCompletionObservation(observation, completion.barkBox, observedNow);
      if (observation.observedAt !== completion.barkBox.settledAt) refuse("diagnostic occurrence clock differs");
    } else {
      previous.set(barkBoxGroup.url, projectBarkBoxObservation(barkBoxGroup, completion.barkBox));
    }
  }
  const skipped = new Set();
  for (const settled of eligibility.settledTargets) {
    const observation = previous.get(settled.initialUrl);
    if (completion) verifyCompletionObservation(observation, settled, now());
    else if (!observation || observation.httpStatus !== settled.status || observation.method !== settled.method
      || observation.finalUrl !== (settled.finalUrl === null ? null : redactCancellationObservationUrl(settled.finalUrl))
      || observation.cancellationFlowProof !== "NOT_REVIEWED" || Date.parse(observation.observedAt) < Date.parse(settled.settledAt))
      refuse("settled response observation missing; reconciliation required before another request");
    skipped.add(settled.initialUrl);
  }
  if (completionContext) {
    if (!completion) refuse("recorded completion writer selected a different window");
    completionOperators.get(completionContext).checkBeforeStart = checkBoundInputBytes;
  }
  let attempted = 0, startsAdmitted = 0, stopped = null;
  const orderedGroups = completion?.wixLast
    ? groups.filter(group => group.url !== C260_WIX_URL).concat(groups.filter(group => group.url === C260_WIX_URL)) : groups;
  const completionPolicy = completion ? cancellationCompletionTransportPolicy(completion) : null;
  for (const group of orderedGroups) {
    if (skipped.has(group.url) || (completion && !completion.targetUrls.includes(group.url))) continue;
    if (completion && startsAdmitted >= completion.remainingStarts) { stopped = "EXHAUSTED"; break; }
    checkIdentity();
    const permit = group.url === firstUrl ? firstCapture : await capture(group.url);
    if (completion) checkBoundInputBytes();
    const result = await permit.run(), observedAt = now();
    const target = completion ? completionPolicy.targets.find(row => row.initialUrl === group.url)
      : { method: permit.method, maximumStarts: prospectiveTransportTarget({ phase: "integration", initialUrl: group.url }).maximumStarts };
    if (result.actualSourceAuthority !== !qualification || result.method !== target.method
      || !Number.isInteger(result.status) || result.status < 100 || result.status > 599
      || !Number.isSafeInteger(result.startsAdmitted) || result.startsAdmitted < 1
      || result.startsAdmitted > target.maximumStarts || result.redirectCount !== result.startsAdmitted - 1
      || !Array.isArray(result.redirectHosts) || result.redirectHosts.length !== result.startsAdmitted
      || !Number.isSafeInteger(observedAt)) refuse("issuer result or occurrence clock is invalid");
    const finalUrl = result.finalUrl === null ? null : redactCancellationObservationUrl(result.finalUrl);
    previous.set(group.url, { url: group.url, aliases: [...group.aliases], observedAt: new Date(observedAt).toISOString(),
      method: result.method, reachability: classifyHttpStatus(result.status), cancellationFlowProof: "NOT_REVIEWED",
      httpStatus: result.status, finalUrl, finalHost: finalUrl === null ? result.finalHost : new URL(finalUrl).hostname,
      redirectCount: result.redirectCount, redirectHosts: [...result.redirectHosts],
      ...(result.privateProvenanceSha256 ? { privateProvenanceSha256: result.privateProvenanceSha256 } : {}) });
    const observations = artifact.observations.map(item => previous.get(item.url));
    const reachability = Object.fromEntries([...new Set(observations.map(item => item.reachability))].sort()
      .map(value => [value, observations.filter(item => item.reachability === value).length]));
    artifact = { ...artifact, generatedAt: new Date(observedAt).toISOString(),
      policy: { ...artifact.policy, acquisitionMode: qualification ? "TEST_NO_SOURCE_AUTHORITY" : "RECORDED_ACCOUNTED_SOURCE",
        concurrency: 1, timeoutMs: 20000, freshnessSlaDays, successPolicy: "HTTP status only; authenticated cancellation flow NOT_REVIEWED" },
      summary: { reachability, cancellationFlowProof: { NOT_REVIEWED: observations.length } }, observations };
    checkBoundInputBytes();
    // No next target after a failed durable write. The original journal retains the consumed claim.
    writeCancellationObservationArtifactAtomically(observationPath, artifact);
    priorBytes = readRegular(observationPath);
    if (completion && !priorBytes.equals(Buffer.from(JSON.stringify(artifact, null, 2) + "\n"))) refuse("artifact readback changed");
    attempted += 1; startsAdmitted += result.startsAdmitted;
    if (result.stopScope === "WINDOW" || ([403, 429].includes(result.status) && result.stopScope !== "TARGET")) { stopped = result.status; break; }
  }
  const validation = validateObservationArtifact(artifact, links, groups,
    { requireComplete: true, enforceFreshness: true, enforceHealth: true, freshnessSlaDays, now: new Date(now()) });
  if (completion && !stopped && attempted + skipped.size !== completion.targetUrls.length)
    refuse("completion target coverage unresolved");
  return { state: stopped ? "STOPPED_WHOLE_WINDOW_" + stopped : validation.errors.length ? "INCOMPLETE" : "COMPLETE",
    acquisitionMode: qualification ? "TEST_NO_SOURCE_AUTHORITY" : "RECORDED_ACCOUNTED_SOURCE",
    attempted, startsAdmitted, validation };
}

// The existing recorded binder creates every permit and writes the same
// journal. Keep the previous public artifact intact until the entire scoped
// union is independently reconstructible from that journal.
async function refreshScopedRenewal({ records, catalogPath, contractPath, observationPath, ledgerPath, journalPath,
  closeoutPath, adoptionPath, firstCapture, capture, context, now, qualification, checkIdentity }) {
  checkIdentity();
  const catalogBytes = readRegular(catalogPath), contractBytes = readRegular(contractPath);
  const previousArtifactBytes = readRegular(observationPath);
  if (fs.lstatSync(ledgerPath + ".lock", { throwIfNoEntry: false })) refuse("scoped renewal ledger busy");
  const window = records.at(-1), partial = isPartialSourceSuccessor(window);
  const ledgerAtOpen = readRegular(ledgerPath), journalAtOpen = readRegular(journalPath);
  let plan;
  if (partial) {
    const prior = partialSourcePredecessor(window), baseline = records[11].renewalPlan.baseline;
    if (hash(ledgerAtOpen) !== prior.ledgerSha256 || hash(journalAtOpen) !== prior.journalSha256
      || hash(previousArtifactBytes) !== baseline.artifactSha256 || hash(catalogBytes) !== baseline.catalogSha256
      || hash(contractBytes) !== baseline.contractSha256)
      refuse("partial successor exact recorded inputs changed");
    plan = window.partialPlan;
  } else {
    plan = assertCancellationSourceRenewalMatches(window.renewalPlan, { catalogBytes, contractBytes,
      artifactBytes: previousArtifactBytes, ledgerBytes: ledgerAtOpen, journalBytes: journalAtOpen,
      closeoutBytes: readRegular(closeoutPath), adoptionBytes: readRegular(adoptionPath),
    }, now());
  }
  const checkBoundInputs = () => {
    checkIdentity();
    if (now() >= Date.parse(plan.requiredThrough)) refuse("scoped renewal horizon elapsed");
    if (!readRegular(catalogPath).equals(catalogBytes) || !readRegular(contractPath).equals(contractBytes)
      || !readRegular(observationPath).equals(previousArtifactBytes)) refuse("scoped renewal inputs changed");
  };
  if (context) completionOperators.get(context).checkBeforeStart = checkBoundInputs;
  for (const [index, target] of plan.targets.entries()) {
    checkBoundInputs();
    const permit = index === 0 ? firstCapture : await capture(target.initialUrl);
    const response = await permit.run();
    if (response.actualSourceAuthority !== !qualification || response.method !== target.method || response.stopScope === "WINDOW") {
      refuse("scoped source is stopped or response provenance is unresolved");
    }
  }
  if (fs.lstatSync(ledgerPath + ".lock", { throwIfNoEntry: false })) refuse("settled scoped renewal ledger busy");
  const ledgerBytes = readRegular(ledgerPath);
  const { replacementBytes, proof } = recoverC265ScopedRenewalUnion({ records, ledgerBytes, journalPath, catalogBytes,
    contractBytes, previousArtifactBytes, observedNow: now() });
  checkBoundInputs();
  if (!readRegular(ledgerPath).equals(ledgerBytes) || hash(readRegular(journalPath)) !== proof.journalSha256
    || fs.lstatSync(ledgerPath + ".lock", { throwIfNoEntry: false })) refuse("scoped closeout changed before write");
  writeCancellationObservationArtifactAtomically(observationPath, JSON.parse(replacementBytes));
  if (!readRegular(observationPath).equals(replacementBytes)) refuse("scoped renewal readback differs");
  return { state: "COMPLETE", acquisitionMode: qualification ? "TEST_ONLY" : "RECORDED_ACCOUNTED_SOURCE", proof };
}

/** No paths, timestamps, authority records, response substitutes or transport overrides from a caller. */
export async function refreshRecordedCancellationObservations() {
  let completionContext;
  try {
    if (arguments.length) refuse("production accepts no overrides");
    const selected = RECORDED_PROSPECTIVE_ACQUISITION_WINDOWS.at(-1);
    const scopedRenewal = isC265ScopedRenewal(selected) || isPartialSourceSuccessor(selected);
    const completion = isCompletionSourceWindow(selected) || scopedRenewal;
    const policy = policyFor(selected);
    const first = policy.targets.find(target => target.phase === "integration").initialUrl;
    if (completion) {
      completionContext = Object.freeze({});
      completionOperators.set(completionContext, { checkBeforeStart: null });
    }
    const capture = initialUrl => createProspectiveIntegrationCapture(completion ? { initialUrl, completionContext } : { initialUrl });
    const firstCapture = await capture(first);
    if (scopedRenewal) {
      const ledgerPath = APPROVED_ACQUISITION_LEDGER;
      const archive = path.resolve(path.dirname(ledgerPath), "../automated-freshness-resume-20261011");
      return await refreshScopedRenewal({ records: RECORDED_PROSPECTIVE_ACQUISITION_WINDOWS,
        catalogPath: path.join(ROOT, "public/data/catalog.json"), contractPath: path.join(ROOT, "catalog/surface-contract.json"),
        observationPath: path.join(ROOT, "catalog/evidence/cancellation-link-observations.json"),
        ledgerPath, journalPath: ledgerPath + ".prospective-integration-attempts.jsonl",
        closeoutPath: path.join(archive, "C265-EXACT-SOURCE-POSTRUN-RECONCILIATION.json"),
        adoptionPath: path.join(archive, "C265-EXACT-POPULATED-SOURCE-ADOPTION.json"),
        firstCapture, capture, context: completionContext, now: Date.now, qualification: false, checkIdentity() {} });
    }
    return await refresh({ catalogPath: path.join(ROOT, "public/data/catalog.json"),
      observationPath: path.join(ROOT, "catalog/evidence/cancellation-link-observations.json"),
      contractPath: path.join(ROOT, "catalog/surface-contract.json"), firstCapture, firstUrl: first,
      capture, now: () => Date.now(), completionContext, qualification: false, checkIdentity() {} });
  } catch {
    // Parser/network/filesystem errors can carry private URLs, headers or paths.
    // Do not attach the original cause; the issuer retains its durable pending state.
    throw Object.assign(new Error("prospective cancellation refresh: held; reconcile private accounting before another request"),
      { code: "ACQUISITION_REFRESH_HELD" });
  } finally { if (completionContext) completionOperators.delete(completionContext); }
}

/** Existing accounted TEST issuer only; never supplies a production record or synthetic result. */
export async function refreshTestCancellationObservations(input) {
  const recordKey = Object.hasOwn(input || {}, "records") ? "records" : "record";
  const keys = ["root", recordKey, "clock", "wait"];
  if (!input || types.isProxy(input) || Object.getPrototypeOf(input) !== Object.prototype
    || Reflect.ownKeys(input).length !== keys.length || !keys.every(key => {
      const descriptor = Object.getOwnPropertyDescriptor(input, key);
      return descriptor?.enumerable && Object.hasOwn(descriptor, "value");
    })) refuse("exact plain TEST inputs required");
  const { root, clock, wait } = input, identity = testRoot(root);
  if (typeof clock !== "function" || typeof wait !== "function") refuse("TEST clock/wait required");
  const capture = initialUrl => createProspectiveIntegrationCaptureUnder({ root, [recordKey]: input[recordKey], initialUrl, clock, wait });
  const policy = policyFor(input.records?.at(-1));
  const first = policy.targets.find(target => target.phase === "integration").initialUrl;
  const firstCapture = await capture(first);
  const checkIdentity = () => {
    const current = testRoot(root);
    if (current.dev !== identity.dev || current.ino !== identity.ino) refuse("TEST root replaced");
  };
  const paths = { catalogPath: path.join(root, "TEST-catalog.json"), contractPath: path.join(root, "TEST-surface-contract.json"),
    observationPath: path.join(root, "TEST-cancellation-observations.json") };
  if (isC265ScopedRenewal(input.records?.at(-1)) || isPartialSourceSuccessor(input.records?.at(-1))) {
    return refreshScopedRenewal({ ...paths, records: input.records, firstCapture, capture, now: clock,
      qualification: true, checkIdentity, ledgerPath: path.join(root, "TEST-acquisition-ledger.jsonl"),
      journalPath: path.join(root, "TEST-integration-attempts.jsonl"),
      closeoutPath: path.join(root, "TEST-source-closeout.json"), adoptionPath: path.join(root, "TEST-source-adoption.json") });
  }
  return refresh({ ...paths, firstCapture, firstUrl: first, capture, now: clock, qualification: true, checkIdentity });
}

async function main() {
  try {
    if (process.argv.length !== 2) refuse("no CLI overrides allowed");
    const result = await refreshRecordedCancellationObservations();
    console.log(JSON.stringify(result, null, 2));
    if (result.state !== "COMPLETE") process.exitCode = 1;
  } catch {
    console.error(JSON.stringify({ state: "HELD", code: "ACQUISITION_REFRESH_HELD", reconciliationRequired: true }));
    process.exitCode = 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
