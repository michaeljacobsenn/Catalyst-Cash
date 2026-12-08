#!/usr/bin/env node
// G1: register the pilot cohort's sources on the pilot state root (G1-R design, "G1 command").
//
//   template       derive each cohort record's capture template from the pinned registration
//                  policy (`freshness-pilot-registration-source.mjs`) and pre-flight everything the
//                  capture does not decide: the runtime's own reviewed-request check, and that the
//                  root is a governed registration base (G2a) whose release is current.
//   (Q1)           the registration capture, `freshness-pilot-registration-capture.mjs`, run by a
//                  person inside a written grant. G1 never captures and has no network access.
//   register       for each template: the one completed P3b outcome that captured it, the source
//                  completed with the captured bytes' hash (R0) and held to the runtime receipt's
//                  registry hash, then the schema-2 proposal (R3' contract evidence) through the
//                  runtime's own `submit-proposal` and `apply-proposal` tools, then `claim-work` for
//                  the official-host events. Idempotent: a source already active is skipped.
//   host-attest    submit the reviewer's signed attestation (`submit-host-attestation`).
//   host-approve   acknowledge the judge's signed approval (`acknowledge-event`), which publishes the
//                  approval set, and read it back through the runtime's verifying readers.
//
// The signatures are made by the people who hold the role credentials, with the runtime's own
// `sign-official-host`; G1 never reads a credential. Every runtime step is a child of the native
// verifier runtime (the one with the reviewed registration route): in production the stage's
// `native-verifier/`, whose root must be the qualified one. A TEST replay verifier is accepted only
// on a disposable state root (under the OS temporary directory), so TEST trust and TEST replay
// authority cannot register into a production root.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import {
  PILOT_REGISTRATION_POLICY_SHA256, completePilotRegistrationSource, derivePilotRegistrationTemplate, readPilotRegistrationPolicy,
} from "./freshness-pilot-registration-source.mjs";
import { assertIsolatedFromFullCustody, CANONICAL_MANIFEST_RELATIVE } from "./freshness-pilot-state-root.mjs";
import { inspectFiniteBootstrapRegistration } from "./acquisition-prospective-integration.mjs";
import { readC341AdoptedProgramme } from "./freshness-k1-pilot-purpose.mjs";
import { readK1PrivateReleaseFile } from "./worker-k1-release-permit.mjs";

export const SOURCE_REGISTRATION_TYPE = "pilot-source-registration-receipt";
export const TEMPLATE_TYPE = "pilot-registration-template";
/** The configured proposal and writer actors (the runtime's `roles.mjs`). */
export const PROPOSAL_ACTOR = "catalog-weekly-expansion";
export const WRITER_ACTOR = "catalog-sole-writer";
export const HOST_REVIEWER = "catalog-independent-safety-net";
export const HOST_JUDGE = "catalog-maintenance-judge";
const CHILD_TIMEOUT_MS = 120_000;
const HASH = /^[a-f0-9]{64}$/u;

const fail = (code, detail) => {
  throw Object.assign(new TypeError("pilot source registration: " + code + (detail ? ": " + detail : "")), { code });
};
const sha256 = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");
const canonical = (value) => Array.isArray(value) ? "[" + value.map(canonical).join(",") + "]"
  : value && typeof value === "object"
    ? "{" + Object.keys(value).sort().map((key) => JSON.stringify(key) + ":" + canonical(value[key])).join(",") + "}"
    : JSON.stringify(value);
const within = (child, parent) => {
  const relative = path.relative(parent, child);
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
};
const writeExclusive = (file, value) => {
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + "\n", { mode: 0o600, flag: "wx" });
  return file;
};
const readJson = (file, code) => {
  try {
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.isSymbolicLink()) throw new Error("not a regular file");
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (error) { return fail(code, `${file}: ${String(error?.message || error).slice(0, 200)}`); }
};

/** The template's identity: what the P3b intent records and what `register` re-derives. */
export const templateSha256 = (template) => sha256(canonical(template));

/**
 * Which native runtime may register into which root. The qualified production verifier anywhere it
 * is staged; anything else (the TEST replay variant) only on a disposable root.
 */
export function assertRegistrationRuntimeAllowed({ runtimeRootHash, qualifiedRootHash, stateRoot, temporaryRoot = os.tmpdir() }) {
  if (!HASH.test(runtimeRootHash || "") || !HASH.test(qualifiedRootHash || "")) fail("REGISTRATION_RUNTIME_UNVERIFIED");
  if (runtimeRootHash === qualifiedRootHash) return "PRODUCTION";
  const root = fs.realpathSync(stateRoot);
  if (!within(root, fs.realpathSync(temporaryRoot))) {
    fail("REGISTRATION_TEST_RUNTIME_ON_PRODUCTION_ROOT", "a TEST replay verifier registers only into a disposable root");
  }
  return "TEST";
}

/** The cohort records the stage's bounded manifest selects, held to the descriptor's cohort. */
export function cohortRecords({ descriptor, boundedPilot }) {
  const records = boundedPilot.selectedRecords.map((record) => ({ recordId: record.recordId, surfaceId: record.surfaceId,
    sourceUrl: record.sourceUrl }));
  const ids = records.map((record) => record.recordId).sort();
  if (JSON.stringify(ids) !== JSON.stringify([...descriptor.cohort.recordIds].sort())) {
    fail("REGISTRATION_RECORD_OUTSIDE_COHORT", "the bounded manifest's records are not the descriptor's cohort");
  }
  return records;
}

/**
 * The governed registration base (G2a) as the reviewed route will read it: a current governed
 * release, its canonical manifest file, and no fact-bearing source yet other than cohort sources.
 */
function assertGovernedBase({ ledger, registration, stateRoot, surfaceIds, now }) {
  const manifestPath = path.join(stateRoot, CANONICAL_MANIFEST_RELATIVE);
  if (!fs.existsSync(manifestPath)) fail("REGISTRATION_BASE_MISSING", "lay the governed registration base (G2a) first");
  const evidence = governedContractEvidence(ledger, surfaceIds);
  try { registration.verifyGovernedRegistrationContract(ledger, surfaceIds, evidence, now); }
  catch (error) { fail("REGISTRATION_BASE_NOT_CURRENT", String(error?.message || error).slice(0, 300)); }
  return { manifestPath, evidence };
}

/** R3': the registered governed release's coverage rosters for the cited surfaces, and its census. */
export function governedContractEvidence(ledger, surfaceIds) {
  return [...new Set([...surfaceIds.map((surfaceId) => ledger.surfaceReviewPolicy(surfaceId)?.coverageRosterArtifactHash),
    ledger.getMeta("component_census_hash")])];
}

/**
 * `template`: one template per cohort record, written 0600 and never overwritten, each pre-flighted
 * with the runtime's own reviewed-request check. Returns the template files and their hashes.
 */
export function writeRegistrationTemplates({ descriptor, boundedPilot, ledger, registration, directory, verifiedAt,
  policy = readPilotRegistrationPolicy(), now = new Date() }) {
  const records = cohortRecords({ descriptor, boundedPilot });
  assertGovernedBase({ ledger, registration, stateRoot: descriptor.stateRoot, surfaceIds: [...new Set(records.map((r) => r.surfaceId))], now });
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const written = [];
  for (const record of records) {
    const template = derivePilotRegistrationTemplate({ policy, cohortRecord: record, verifiedAt });
    try {
      registration.assertReviewedRawCaptureRequest({ source: template, sourceUrl: template.urls[0],
        registrationPolicyHash: PILOT_REGISTRATION_POLICY_SHA256 });
    } catch (error) { fail("REGISTRATION_TEMPLATE_REFUSED", `${record.recordId}: ${String(error?.message || error).slice(0, 200)}`); }
    const file = path.join(directory, template.sourceId.replace(/[^a-z0-9-]/giu, "_") + ".template.json");
    writeExclusive(file, { schemaVersion: 1, type: TEMPLATE_TYPE, recordId: record.recordId, templateSha256: templateSha256(template), template });
    written.push({ recordId: record.recordId, sourceId: template.sourceId, url: template.urls[0].url, file, templateSha256: templateSha256(template) });
  }
  return written;
}

/** The one completed P3b outcome for a template: cited, error-free, its intent naming this template. */
export function capturedOutcomeFor({ journalDirectory, template }) {
  const expected = templateSha256(template);
  const outcomes = fs.readdirSync(journalDirectory).filter((name) => name.endsWith(".outcome.json")).map((name) => {
    const outcome = readJson(path.join(journalDirectory, name), "REGISTRATION_JOURNAL_UNREADABLE");
    const intent = readJson(path.join(journalDirectory, name.replace(/\.outcome\.json$/u, ".intent.json")), "REGISTRATION_JOURNAL_UNREADABLE");
    return { outcome, intent };
  }).filter(({ intent }) => intent.sourceId === template.sourceId);
  const completed = outcomes.filter(({ outcome }) => outcome.error === null && outcome.citation && outcome.citation.sourceId === template.sourceId);
  if (completed.length !== 1) fail("REGISTRATION_CAPTURE_NOT_COMPLETED", `${template.sourceId}: ${completed.length} completed outcomes`);
  const [{ outcome, intent }] = completed;
  if (intent.templateSha256 !== expected) fail("REGISTRATION_CAPTURE_NOT_THIS_TEMPLATE", template.sourceId);
  if (intent.url !== template.urls[0].url || intent.registrationPolicyHash !== PILOT_REGISTRATION_POLICY_SHA256) {
    fail("REGISTRATION_CAPTURE_NOT_THIS_TEMPLATE", `${template.sourceId}: URL or policy`);
  }
  return outcome;
}

/** Bind the two settled metered attempts to receipts in the actual intake database. */
export function verifyC341RegistrationIntake({ ledger, ingress, templates, records, ledgerBytes, journalPath }) {
  const settled = inspectFiniteBootstrapRegistration(records, ledgerBytes, journalPath);
  const policy = readPilotRegistrationPolicy();
  const captures = new Map();
  if (!Array.isArray(templates) || templates.length !== settled.length) fail("C341_REGISTRATION_COHORT_MISMATCH");
  for (const entry of templates) {
    const template = entry?.template;
    const reviewed = policy.records.find(row => row.recordId === entry?.recordId);
    const verifiedAt = template?.metadata?.officialHostAttestations?.[0]?.verifiedAt;
    if (!reviewed || entry.schemaVersion !== 1 || entry.type !== TEMPLATE_TYPE
      || canonical(template) !== canonical(derivePilotRegistrationTemplate({ policy, cohortRecord: reviewed, verifiedAt }))
      || entry.templateSha256 !== templateSha256(template) || captures.has(template.sourceId)) fail("C341_REGISTRATION_TEMPLATE_MISMATCH");
    const outcome = settled.find(item => item.initialUrl === reviewed.sourceUrl);
    if (!outcome) fail("C341_REGISTRATION_OUTCOME_MISSING");
    const row = ledger.db.prepare("SELECT source_id, source_role, requested_url, final_url, content_object_hash, content_hash, byte_length, retrieved_at, selector_ref FROM candidate_capture_receipts WHERE receipt_hash = ?").get(outcome.receiptHash);
    if (!row || row.source_id !== template.sourceId || row.requested_url !== reviewed.sourceUrl
      || row.content_hash !== outcome.contentHash || row.byte_length !== outcome.byteLength)
      fail("C341_REGISTRATION_NATIVE_RECEIPT_MISMATCH");
    const citation = Object.freeze({ receiptHash: outcome.receiptHash, sourceId: row.source_id, sourceRole: row.source_role,
      requestedUrl: row.requested_url, finalUrl: row.final_url, contentHash: row.content_hash, objectHash: row.content_object_hash,
      byteLength: row.byte_length, retrievedAt: row.retrieved_at, selectorRef: row.selector_ref });
    const verified = ingress.readVerifiedCandidateCapture(ledger, completePilotRegistrationSource(template, citation.objectHash), citation);
    if (verified.receiptHash !== outcome.receiptHash || sha256(verified.bytes) !== outcome.contentHash)
      fail("C341_REGISTRATION_NATIVE_RECEIPT_MISMATCH");
    captures.set(template.sourceId, { templateSha256: entry.templateSha256, citation });
  }
  return captures;
}

function nextCatalogVersion(current, at) {
  const day = at.toISOString().slice(0, 10);
  const match = /^(\d{4}-\d{2}-\d{2})\.(\d+)$/u.exec(current || "");
  if (!match) fail("REGISTRATION_MANIFEST_VERSION_INVALID", String(current));
  return match[1] === day ? `${day}.${Number(match[2]) + 1}` : `${day}.1`;
}

/** Run one runtime tool and parse its JSON stdout; any non-zero exit refuses. */
function runTool(invoke, args, code) {
  const result = invoke(args);
  if (result?.status !== 0) {
    // The tool's own refusal, without the runtime's experimental-feature warnings around it.
    const detail = String(result?.stderr || result?.error || "").split("\n")
      .filter((line) => line.trim() && !/ExperimentalWarning|--trace-warnings/u.test(line));
    fail(code, (detail.find((line) => /^\s*[A-Za-z]*Error\b.*:/u.test(line)) || detail.join(" ")).trim().slice(0, 400));
  }
  try { return JSON.parse(result.stdout || "null"); } catch { return null; }
}

/**
 * `register`: each captured template becomes a registered source through the runtime's own tools.
 * `invoke(args)` runs a native-runtime tool (`tools/<name>.mjs`) with the pilot root's environment.
 */
export function registerCapturedSources({ descriptor, boundedPilot, ledger, registration, hashJson, invoke, runtimeRoot,
  templateFiles, journalDirectory, workDirectory, reregisterGovernedRelease, settledCaptures = null, now = new Date() }) {
  // Applying a registration re-synchronises the ledger's manifest, which clears the surfaces' review
  // policies; the next schema-2 registration's contract evidence (R3') reads them. So the governed
  // release is registered again after each apply, exactly as the preparation does after every sync.
  if (typeof reregisterGovernedRelease !== "function") fail("REGISTRATION_GOVERNED_REREGISTRATION_REQUIRED");
  const records = cohortRecords({ descriptor, boundedPilot });
  const surfaceIds = [...new Set(records.map((record) => record.surfaceId))];
  // The governed release this root was laid with (G2a) is the only one G1 ever re-registers: re-registered
  // first (idempotent; it restores the review policies an interrupted earlier run left cleared) and held
  // unchanged after every apply.
  const releaseId = ledger.getMeta("governed_release_id");
  if (!releaseId) fail("REGISTRATION_BASE_MISSING", "lay the governed registration base (G2a) first");
  const reregister = () => {
    reregisterGovernedRelease(releaseId);
    if (ledger.getMeta("governed_release_id") !== releaseId
      || surfaceIds.some((surfaceId) => ledger.surfaceReviewPolicy(surfaceId)?.releaseId !== releaseId)) {
      fail("REGISTRATION_GOVERNED_RELEASE_CHANGED", "the registered governed release is not the root's own after re-registration");
    }
  };
  reregister();
  const { manifestPath, evidence } = assertGovernedBase({ ledger, registration, stateRoot: descriptor.stateRoot, surfaceIds, now });
  fs.mkdirSync(workDirectory, { recursive: true, mode: 0o700 });
  const registered = [];
  for (const [index, file] of templateFiles.entries()) {
    const entry = readJson(file, "REGISTRATION_TEMPLATE_UNREADABLE");
    if (entry?.type !== TEMPLATE_TYPE || templateSha256(entry.template) !== entry.templateSha256) fail("REGISTRATION_TEMPLATE_UNREADABLE", file);
    const template = entry.template;
    const record = records.find((candidate) => candidate.recordId === entry.recordId);
    if (!record || template.urls[0].url !== record.sourceUrl) fail("REGISTRATION_RECORD_OUTSIDE_COHORT", entry.recordId);
    const outcome = settledCaptures ? settledCaptures.get(template.sourceId) : capturedOutcomeFor({ journalDirectory, template });
    if (settledCaptures && (!outcome || outcome.templateSha256 !== entry.templateSha256))
      fail("C341_REGISTRATION_TEMPLATE_CHANGED");
    const { citation } = outcome;
    // R0: the source registered is the template completed with the captured bytes' hash, and it
    // is exactly the source the runtime's capture receipt was bound to.
    const source = completePilotRegistrationSource(template, citation.objectHash);
    const active = ledger.db.prepare("SELECT registry_hash FROM sources WHERE source_id=? AND active=1").get(template.sourceId);
    if (active) {
      // Idempotent only for exactly this source: an active source under the same id from another policy
      // version or another capture is stale, never "already registered".
      if (active.registry_hash !== hashJson(source)) fail("REGISTRATION_SOURCE_STALE", template.sourceId);
      registered.push({ sourceId: template.sourceId, recordId: record.recordId, status: "ALREADY_REGISTERED" });
      continue;
    }
    const receipt = ledger.db.prepare("SELECT source_registry_hash, content_object_hash FROM candidate_capture_receipts WHERE receipt_hash=?")
      .get(citation.receiptHash);
    if (!receipt || receipt.source_registry_hash !== hashJson(source) || receipt.content_object_hash !== citation.objectHash) {
      fail("REGISTRATION_RECEIPT_MISMATCH", template.sourceId);
    }
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    const generatedAt = new Date(Math.max(now.getTime(), Date.parse(manifest.generatedAt) + 1) + index).toISOString();
    const packet = { schemaVersion: 2, registrationPolicyHash: PILOT_REGISTRATION_POLICY_SHA256,
      packetType: "DISCOVERY_PROPOSAL", proposalId: "pilot-registration-" + template.sourceId.slice(-16), generatedAt,
      actor: PROPOSAL_ACTOR, kind: "EXPANSION_CANDIDATE", targetEventId: null, observationRef: null,
      mutation: { operation: "ADD_SOURCE", sourceId: source.sourceId, replacesSourceId: null, source,
        expectedManifestHash: sha256(fs.readFileSync(manifestPath)), nextCatalogVersion: nextCatalogVersion(manifest.catalogVersion, new Date(generatedAt)) },
      contractEvidenceHashes: evidence,
      findings: source.facts.map((fact) => ({ factId: fact.factId, surfaceId: fact.surfaceId,
        claims: fact.assertions.map((assertion) => ({ ...assertion, qualifiers: {} })), citations: [citation] })) };
    const packetFile = writeExclusive(path.join(workDirectory, `proposal-${template.sourceId.slice(-16)}.json`), packet);
    const submitted = runTool(invoke, [path.join(runtimeRoot, "tools/submit-proposal.mjs"), "--input", packetFile], "REGISTRATION_SUBMIT_FAILED");
    const eventId = submitted?.event?.eventId ?? submitted?.eventId;
    const proposalHash = submitted?.packetHash;
    if (!eventId || !HASH.test(proposalHash || "")) fail("REGISTRATION_SUBMIT_FAILED", "the tool reported no event or packet hash");
    runTool(invoke, [path.join(runtimeRoot, "tools/apply-proposal.mjs"), "--event", eventId, "--proposal-hash", proposalHash,
      "--manifest-root", path.dirname(manifestPath), "--manifest", manifestPath, "--actor", WRITER_ACTOR], "REGISTRATION_APPLY_FAILED");
    reregister();
    registered.push({ sourceId: source.sourceId, recordId: record.recordId, status: "REGISTERED", eventId, proposalHash,
      receiptHash: citation.receiptHash, registryHash: hashJson(source) });
  }
  // The official-host events the registrations raised, claimed by the reviewer role for signing.
  const claimed = runTool(invoke, [path.join(runtimeRoot, "tools/claim-work.mjs"), "--owner", HOST_REVIEWER,
    "--categories", "OFFICIAL_HOST_ATTESTATION", "--lease-seconds", "7200"], "REGISTRATION_CLAIM_FAILED");
  return Object.freeze({ schemaVersion: 1, type: SOURCE_REGISTRATION_TYPE, stateRoot: descriptor.stateRoot, registered,
    hostEvents: (claimed?.events || []).map((event) => ({ eventId: event.eventId, sourceId: event.sourceId })),
    acquisition: "NONE", signatures: "NONE (the role holders sign with sign-official-host)" });
}

/** `host-attest`: submit the reviewer's signed attestation packet for one claimed event. */
export function submitHostAttestation({ invoke, runtimeRoot, eventId, packetFile }) {
  return runTool(invoke, [path.join(runtimeRoot, "tools/submit-host-attestation.mjs"), "--event", eventId, "--input", packetFile],
    "REGISTRATION_HOST_ATTESTATION_FAILED");
}

/** `host-approve`: acknowledge the judge's signed approval, which publishes the approval set. */
export function acknowledgeHostApproval({ invoke, runtimeRoot, eventId, approvalFile }) {
  const approval = readJson(approvalFile, "REGISTRATION_HOST_APPROVAL_UNREADABLE");
  const result = runTool(invoke, [path.join(runtimeRoot, "tools/acknowledge-event.mjs"), "--event", eventId,
    "--packet-type", "host-attestation", "--actor", approval.approver, "--approval", approvalFile,
    "--resolution-code", approval.resolutionCode], "REGISTRATION_HOST_APPROVAL_FAILED");
  if (!HASH.test(result?.officialHostApprovalHash || "")) fail("REGISTRATION_APPROVAL_SET_NOT_PUBLISHED", eventId);
  return result;
}

/** The child environment: the descriptor's watcher trust, the pilot root, nothing inherited beyond PATH/HOME. */
export function registrationEnvironment(descriptor) {
  return { PATH: "/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin", HOME: process.env.HOME ?? "",
    ...descriptor.watcherEnvironment, CC_REPO: descriptor.runtime.applicationCheckout, WATCHER_STATE_DIR: descriptor.stateRoot };
}

async function main(args) {
  const [command, ...rest] = args;
  const option = (name) => rest.find((argument) => argument.startsWith(`--${name}=`))?.slice(name.length + 3);
  const { readPilotEnvironmentDescriptor, trustPolicies, verifiedHostEvidence } = await import("./freshness-pilot-environment.mjs");
  const { QUALIFIED_RECORD_PROOF_VERIFIER_ROOT } = await import("./record-proof-native-verifier.mjs");
  const { verifyRuntime } = await import("./option-b-installation-contract.mjs");
  const { FULL_RECORD_RELEASE_CUSTODY } = await import("./freshness-record-release-candidate.mjs");
  const renewalRoot = option("renewal-root"), stage = option("stage");
  if (!["template", "register", "host-attest", "host-approve"].includes(command) || !renewalRoot || !stage) {
    fail("REGISTRATION_USAGE", "template|register|host-attest|host-approve --renewal-root=<dir> --stage=<inactive stage dir> …");
  }
  const descriptor = readPilotEnvironmentDescriptor(renewalRoot);
  assertIsolatedFromFullCustody(descriptor.stateRoot, FULL_RECORD_RELEASE_CUSTODY);
  const runtimeRoot = path.join(stage, "native-verifier");
  const load = (name) => import(pathToFileURL(path.join(runtimeRoot, name)).href);
  // The sealed package's root, then the rule for which root may register where.
  const { rootHash } = (await load("lib/runtime-package-integrity.mjs")).verifyRuntimePackageIntegrity({ root: runtimeRoot });
  await verifyRuntime(runtimeRoot, rootHash);
  assertRegistrationRuntimeAllowed({ runtimeRootHash: rootHash, qualifiedRootHash: QUALIFIED_RECORD_PROOF_VERIFIER_ROOT,
    stateRoot: descriptor.stateRoot });
  const env = registrationEnvironment(descriptor);
  const invoke = (toolArgs) => spawnSync(process.execPath, toolArgs, { cwd: runtimeRoot, env, encoding: "utf8", timeout: CHILD_TIMEOUT_MS });
  // The bounded manifest exactly as the runtime reads it (digest over its canonical body, snapshot, closed cohort).
  let boundedPilot;
  try {
    boundedPilot = (await import(pathToFileURL(path.join(descriptor.runtime.root, "lib/bounded-pilot.mjs")).href))
      .readBoundedPilotManifest(descriptor.capture.boundedPilotManifest, descriptor.capture.boundedPilotDigest, descriptor.appSnapshotCommit);
  } catch (error) { fail("REGISTRATION_MANIFEST_UNVERIFIED", String(error?.message || error).slice(0, 300)); }
  let output;
  if (command === "host-attest") {
    output = submitHostAttestation({ invoke, runtimeRoot, eventId: option("event"), packetFile: path.resolve(option("packet") || "") });
  } else if (command === "host-approve") {
    output = acknowledgeHostApproval({ invoke, runtimeRoot, eventId: option("event"), approvalFile: path.resolve(option("approval") || "") });
  } else {
    const { openVerifiedRuntimeLedger } = await load("lib/runtime-ledger.mjs");
    const registration = await load("lib/pilot-real-page-registration.mjs");
    const control = await load("lib/control-plane.mjs");
    const { ledger } = openVerifiedRuntimeLedger(path.join(descriptor.stateRoot, "catalog-control.sqlite"),
      { runtimePackageRoot: runtimeRoot, ledgerOptions: trustPolicies(descriptor.watcherEnvironment) });
    try {
      if (command === "template") {
        output = writeRegistrationTemplates({ descriptor, boundedPilot, ledger, registration, directory: path.resolve(option("out-dir") || ""),
          verifiedAt: option("verified-at") });
      } else {
        const templateDirectory = path.resolve(option("templates") || "");
        const templateFiles = fs.readdirSync(templateDirectory).filter(name => name.endsWith(".template.json")).sort()
          .map(name => path.join(templateDirectory, name));
        const programme = readC341AdoptedProgramme();
        let settledCaptures = null;
        if (programme) {
          if (templateDirectory !== path.join(renewalRoot, "registration-templates")
            || templateDirectory !== fs.realpathSync(templateDirectory) || option("journal-dir"))
            fail("C341_REGISTRATION_FIXED_PATH_REQUIRED");
          const { readC341RegistrationBasis } = await import("./freshness-pilot-protected-context.mjs");
          const basis = await readC341RegistrationBasis(renewalRoot);
          if (basis.descriptor.descriptorSha256 !== descriptor.descriptorSha256 || ledger.getMeta("governed_release_id") !== basis.releaseId)
            fail("C341_REGISTRATION_BASE_CHANGED");
          settledCaptures = verifyC341RegistrationIntake({ ledger, ingress: await load("lib/candidate-capture.mjs"),
            templates: templateFiles.map(file => JSON.parse(readK1PrivateReleaseFile(file, 64 * 1024))),
            records: programme.records, ledgerBytes: readK1PrivateReleaseFile(basis.ledgerPath, 2 * 1024 * 1024),
            journalPath: basis.ledgerPath + ".prospective-integration-attempts.jsonl" });
          basis.verify();
        }
        // The governed release, read and registered by the descriptor's (candidate) runtime, as G2a and G2 do,
        // and only when the bundle is still the release this root was laid with.
        const governance = await import(pathToFileURL(path.join(descriptor.runtime.root, "lib/governed-release.mjs")).href);
        const reregisterGovernedRelease = (expectedReleaseId) => {
          const release = governance.readGovernedReleaseBundle({ bundleRoot: descriptor.governedRelease.bundle,
            bindingReceiptPath: descriptor.governedRelease.binding, expectedAppCommit: descriptor.appSnapshotCommit,
            maxBundleAgeMs: descriptor.governedRelease.maxBundleAgeSeconds * 1000, trustedNow: new Date() });
          if (release.releaseId !== expectedReleaseId) fail("REGISTRATION_GOVERNED_RELEASE_CHANGED", `bundle ${release.releaseId}`);
          governance.registerGovernedRelease(ledger, release);
        };
        output = registerCapturedSources({ descriptor, boundedPilot, ledger, registration, hashJson: control.hashJson, invoke, runtimeRoot, reregisterGovernedRelease,
          templateFiles, journalDirectory: path.resolve(option("journal-dir") || ""), settledCaptures,
          workDirectory: path.resolve(option("work-dir") || "") });
        const approvals = await load("lib/official-host-approval-set.mjs"), host = await load("lib/host-attestation.mjs");
        output = { ...output, verifiedEvidence: output.registered.filter((entry) => entry.status === "ALREADY_REGISTERED").map((entry) => {
          try { verifiedHostEvidence({ ledger, approvals, host, sourceId: entry.sourceId }); return { sourceId: entry.sourceId, verified: true }; }
          catch (error) { return { sourceId: entry.sourceId, verified: false, code: error?.code || null }; }
        }) };
      }
    } finally { ledger.close(); }
  }
  process.stdout.write(JSON.stringify(output, null, 2) + "\n");
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  main(process.argv.slice(2)).catch((error) => { console.error(error.message); process.exitCode = 1; });
}
