// Operator association only. The original recorded issuer owns every START and hard stop.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { types } from "node:util";
import { fileURLToPath } from "node:url";
import { createProspectiveIntegrationCapture, createProspectiveIntegrationCaptureUnder } from "./acquisition-grant-ledger.mjs";
import { C260_TRANSPORT_POLICY, C261_TRANSPORT_POLICY, PROSPECTIVE_TRANSPORT_POLICY, prospectiveTransportTarget } from "./acquisition-prospective-transport-policy.mjs";
import { C260_COMPLETION_SCHEMA, C260_WIX_URL, C261_COMPLETION_SCHEMA, isCompletionSourceWindow } from "./acquisition-cancellation-completion-policy.mjs";
import { RECORDED_PROSPECTIVE_ACQUISITION_WINDOWS } from "./acquisition-prospective-window.mjs";
import { inspectSettledCancellationCompletion } from "./acquisition-prospective-integration.mjs";
import { BARKBOX_DIAGNOSTIC_POLICY } from "./acquisition-barkbox-diagnostic-policy.mjs";
import { cancellationLinksHash, groupCancellationLinks, classifyHttpStatus, redactCancellationObservationUrl,
  validateObservationArtifact, writeCancellationObservationArtifactAtomically } from "./catalog-cancellation-link-audit.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// Exact URL/alias map from the preserved source intake, distinct from the URL-only policy hash.
const LINKS_HASH = "7775e5ccacfe80dadcb3ee8aa2b2d957b1aad1b4c841365f680f7021e56bcd7c";
const hash = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const refuse = message => { throw new Error("prospective cancellation refresh: " + message); };
const completionOperators = new WeakMap();
const policyFor = window => window?.schemaVersion === C261_COMPLETION_SCHEMA ? C261_TRANSPORT_POLICY
  : window?.schemaVersion === C260_COMPLETION_SCHEMA ? C260_TRANSPORT_POLICY : PROSPECTIVE_TRANSPORT_POLICY;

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
  const completionPolicy = completion?.wixLast ? C261_TRANSPORT_POLICY : C260_TRANSPORT_POLICY;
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

/** No paths, timestamps, authority records, response substitutes or transport overrides from a caller. */
export async function refreshRecordedCancellationObservations() {
  let completionContext;
  try {
    if (arguments.length) refuse("production accepts no overrides");
    const selected = RECORDED_PROSPECTIVE_ACQUISITION_WINDOWS.at(-1), completion = isCompletionSourceWindow(selected);
    const policy = policyFor(selected);
    const first = policy.targets.find(target => target.phase === "integration").initialUrl;
    if (completion) {
      completionContext = Object.freeze({});
      completionOperators.set(completionContext, { checkBeforeStart: null });
    }
    const capture = initialUrl => createProspectiveIntegrationCapture(completion ? { initialUrl, completionContext } : { initialUrl });
    const firstCapture = await capture(first);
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
  return refresh({ catalogPath: path.join(root, "TEST-catalog.json"),
    observationPath: path.join(root, "TEST-cancellation-observations.json"),
    contractPath: path.join(root, "TEST-surface-contract.json"), firstCapture, firstUrl: first, capture, now: clock,
    qualification: true, checkIdentity() {
      const current = testRoot(root);
      if (current.dev !== identity.dev || current.ino !== identity.ino) refuse("TEST root replaced");
    } });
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
