// The Apple Card A3 slice with the source actually connected.
//
// `apple-card-rewards-pilot.mjs` proved the validator, evaluator and candidate
// writer refuse everything they should. It could not prove the proposal comes
// from a source, because it set the changed value first and then produced bytes
// that agreed with it. This module removes that shortcut. A synthetic response
// is supplied at the runtime's own transport fixture boundary; the runtime's
// admission gate, pinned HTTPS transport and candidate capture path fetch and
// persist it; and the proposed record value is read back out of the verified
// capture bytes with the existing exact extractor. Nothing in this file knows
// what the value should be, and there is no constant it can fall back to.
//
// ZERO AUTHORITATIVE CREDIT. The response bytes are fabricated, the clock the
// binding observes at is pinned to the record's own artifact date, and the
// declared source URL is requested only so the transport, capture and proof
// policy agree about which document is being read. Importing this module
// replaces the process network with the runtime's controlled fixture, and it is
// meant to be run inside the kernel network-denial launcher on top of that.
// None of this is evidence about Apple Card, Apple, Goldman Sachs or Chase.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import {
  loadPilotContext,
  pilotClock,
  runIsolatedPilot,
} from "./pilot-evidence-cycle.mjs";
import { buildCatalogRecordReceiptBridgeBundle } from "./catalog-record-receipt-bridge.mjs";
import {
  validateCatalogRecordCandidate,
  writeCatalogRecordCandidate,
} from "./catalog-record-candidate.mjs";
import {
  CAPTURED_RECORD_LINE_SEPARATOR,
  deriveRecordValueFromCapturedExtract,
  restoreCapturedRecordLines,
} from "./catalog-record-captured-source.mjs";
import { APPLE_CARD_PILOT } from "./apple-card-rewards-pilot.mjs";
import { sha256Bytes, sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// The qualified runtime is the sealed candidate-7 package. It is read, never
// written, and never rebuilt here; if it is absent this harness fails rather
// than substituting a copy of its modules.
export const DEFAULT_QUALIFIED_RUNTIME_ROOT = path.join(
  path.dirname(ROOT),
  "..",
  "..",
  "CatalystCash Docs",
  "Testing and QA",
  "standing-policy-a2-discovery-integration-20260908",
  "candidate-7",
  "runtime",
);

export const CONNECTED_CAPTURE_CREDIT_NOTICE = Object.freeze({
  authoritativeCredit: "NONE",
  reason: "SYNTHETIC_FIXTURE_RESPONSE_AND_PINNED_BINDING_CLOCK",
  detail: "The response is supplied at the runtime transport fixture boundary and"
    + " the binding's observation time is pinned to the record's artifact date."
    + " This run demonstrates that a proposal is derived from captured bytes; it"
    + " is not evidence about any real card program.",
});

export const CONNECTED_CAPTURE_OUTCOMES = Object.freeze({
  VERIFIED_CANDIDATE: "VERIFIED_CANDIDATE",
  UNCHANGED_NO_CANDIDATE: "UNCHANGED_NO_CANDIDATE",
  WITHHELD_TRANSPORT: "WITHHELD_TRANSPORT",
  QUARANTINED_EXTRACTION: "QUARANTINED_EXTRACTION",
  WITHHELD_EVIDENCE: "WITHHELD_EVIDENCE",
});

export const SYNTHETIC_SOURCE_ID = "synthetic-apple-card-rewards-fixture";
const SYNTHETIC_NOTICE_PREFIX = "SYNTHETIC FIXTURE RESPONSE - NOT AN AUTHORITATIVE SOURCE";
const SYNTHETIC_NOTICE_SUFFIX = "This document is fabricated by the connected-path"
  + " qualification harness for CatalystCash and carries zero authoritative credit."
  + " It is not published by, endorsed by, or attributable to any issuer.";

export function resolveQualifiedRuntimeRoot(root = process.env.CC_QUALIFIED_RUNTIME
  || DEFAULT_QUALIFIED_RUNTIME_ROOT) {
  const resolved = path.resolve(root);
  for (const relative of [
    "lib/request-admission.mjs",
    "lib/candidate-capture.mjs",
    "lib/runtime-ledger.mjs",
    "test/fixtures/admission-network.mjs",
  ]) {
    if (!fs.existsSync(path.join(resolved, relative))) {
      throw new Error(`qualified runtime is missing ${relative} at ${resolved}`);
    }
  }
  return resolved;
}

/**
 * Load the runtime's real admission, transport-backed capture and fixture
 * boundary. Importing the fixture replaces `https.request` and `dns.lookup` for
 * this process, so no code path below can reach a real host even before the
 * kernel boundary is applied.
 */
export async function loadQualifiedRuntime(root = resolveQualifiedRuntimeRoot()) {
  // File URLs, so a bundler-backed test runner resolves modules that live
  // outside this checkout the same way plain Node does.
  const load = (relative) => import(pathToFileURL(path.join(root, relative)).href);
  const [admission, capture, ledger, fixture] = await Promise.all([
    load("lib/request-admission.mjs"),
    load("lib/candidate-capture.mjs"),
    load("lib/runtime-ledger.mjs"),
    load("test/fixtures/admission-network.mjs"),
  ]);
  return {
    root,
    createRequestAdmissionControl: admission.createRequestAdmissionControl,
    validateAdmissionJournalText: admission.validateAdmissionJournalText,
    captureCandidateSource: capture.captureCandidateSource,
    readVerifiedCandidateCapture: capture.readVerifiedCandidateCapture,
    openVerifiedRuntimeLedger: ledger.openVerifiedRuntimeLedger,
    installControlledNetwork: fixture.installControlledNetwork,
    defaultFixtureBody: fixture.DEFAULT_BODY,
  };
}

/**
 * Compose the fixture response for a run. The defaults restate the operational
 * record, so a scenario changes exactly the fields it names and nothing else —
 * which is what makes "only the response value changed" a testable claim.
 *
 * This is fixture input. It is handed to the transport boundary and to nothing
 * else; the derivation never sees these arguments.
 */
export async function buildSyntheticFixtureBody({
  root = ROOT,
  context = null,
  entity = null,
  overrides = {},
  extraFields = [],
} = {}) {
  const loaded = context || await loadPilotContext({ root, pilot: APPLE_CARD_PILOT });
  const record = loaded.operationalRecord;
  const fields = { entity: entity ?? record.recordId };
  for (const assertion of loaded.proofPolicy.requiredAssertions) {
    const name = assertion.fieldPath.replace(/^\//, "");
    const value = Object.hasOwn(overrides, name) ? overrides[name] : record.value[name];
    if (value === null) continue;
    fields[name] = String(value);
  }
  const lines = [
    SYNTHETIC_NOTICE_PREFIX,
    ...Object.entries(fields).map(([name, value]) => `${name}: ${value}`),
    ...extraFields,
    SYNTHETIC_NOTICE_SUFFIX,
  ];
  return lines.join(CAPTURED_RECORD_LINE_SEPARATOR);
}

/**
 * A source registry entry the runtime's own validator accepts, bound to one
 * declared URL and one role, with no selectors and no facts. `DISCOVERY_ONLY`
 * is deliberate: this entry authorizes a controlled capture and asserts nothing
 * about the document it retrieves.
 */
export function syntheticAppleCardSource(url, { sourceId = SYNTHETIC_SOURCE_ID } = {}) {
  const hostname = new URL(url).hostname;
  return {
    sourceId,
    fetchMode: "HTTP",
    recipe: {
      version: "connected-capture-synthetic-v1",
      minChars: 200,
      selectors: [],
      dropPatterns: [],
      attributeAllowlist: [],
      expectedContentType: "HTML",
    },
    urls: [{ url, role: "PRIMARY", allowedHosts: [hostname], selector: null, contentType: "HTML" }],
    facts: [],
    probation: { requiredSuccesses: 1, successfulNights: 0 },
    singleSourceException: null,
    metadata: { verificationMode: "DISCOVERY_ONLY", synthetic: true },
    active: true,
  };
}

/**
 * The gate's own journal, read back as measured accounting. Nothing here
 * decides whether the accounting settled: that judgement is the runtime's
 * `validateAdmissionJournalText`, over the exact bytes that were read.
 */
export function readAdmissionAccounting(runtime, journalPath) {
  const text = fs.readFileSync(journalPath, "utf8");
  const lines = text.split("\n").filter(Boolean);
  const records = [];
  let malformedLines = 0;
  for (const line of lines) {
    try {
      records.push(JSON.parse(line));
    } catch {
      // A torn append is exactly what the validator is for. Reading it as far
      // as it goes must never turn into an exception that hides the reason.
      malformedLines += 1;
    }
  }
  const started = records.filter((record) => record.type === "STARTED");
  const settled = records.filter((record) => record.type === "SETTLED");
  return {
    journalPath,
    unresolvedReason: runtime.validateAdmissionJournalText(text),
    limits: records.find((record) => record.type === "LIMITS") || null,
    malformedLines,
    startedCount: started.length,
    settledCount: settled.length,
    requests: started.map((start) => {
      const close = settled.find((record) => record.id === start.id) || null;
      return {
        id: start.id,
        url: start.url,
        sourceId: start.sourceId,
        at: start.at ?? null,
        outcome: close?.outcome ?? null,
        status: close?.status ?? null,
        bodyHash: close?.bodyHash ?? null,
        capturedByteLength: close?.capturedByteLength ?? null,
        error: close?.error ?? null,
      };
    }),
  };
}

/**
 * Run one controlled capture through the runtime's real admission gate,
 * transport and candidate capture path, then read the persisted bytes back
 * through the runtime's own verification. Every request is journalled by the
 * gate; the journal is returned as measured accounting, not as a claim.
 */
export async function captureThroughAdmission({
  runtime,
  ledger,
  admission,
  source,
  url,
  role = "PRIMARY",
  // The label the admission journal records this request under. It defaults to
  // the registry source, and exists because the two answer different questions:
  // the registry says which document is being fetched, while the journal has to
  // say which authorization the request was started under. Tying them together
  // would force a new registry entry per authorization and churn the manifest.
  journalSourceId = null,
} = {}) {
  let citation = null;
  let transportError = null;
  let verified = null;
  try {
    citation = await admission.source(journalSourceId ?? source.sourceId, () =>
      runtime.captureCandidateSource(ledger, source, { role, url }));
    verified = runtime.readVerifiedCandidateCapture(ledger, source, citation);
  } catch (error) {
    transportError = { code: error?.code || null, message: String(error?.message || error) };
  }
  return {
    source,
    citation,
    transportError,
    receipt: verified?.receipt ?? null,
    bytes: verified?.bytes ?? null,
    accounting: readAdmissionAccounting(runtime, admission.journalPath),
  };
}

/**
 * One controlled capture in a throwaway workspace, for callers that do not own
 * a durable attempt. The durable lifecycle passes its own attempt-bound ledger
 * and gate to `captureThroughAdmission` instead.
 */
export async function captureSyntheticSource({
  runtime,
  workspace,
  url,
  sourceId = SYNTHETIC_SOURCE_ID,
} = {}) {
  const source = syntheticAppleCardSource(url, { sourceId });
  const stateRoot = path.join(workspace, "state");
  const namespace = path.join(workspace, "inflight");
  fs.mkdirSync(stateRoot, { recursive: true, mode: 0o700 });
  fs.mkdirSync(namespace, { recursive: true, mode: 0o700 });
  // Opening the ledger verifies the sealed runtime package before anything is
  // fetched or written, so a run against a modified runtime cannot start.
  const { ledger } = runtime.openVerifiedRuntimeLedger(
    path.join(stateRoot, "catalog-control.sqlite"),
    { runtimePackageRoot: runtime.root },
  );
  try {
    const admission = runtime.createRequestAdmissionControl(namespace, {
      kind: "DIAGNOSTIC",
      captureRoot: path.join(workspace, "admission-captures"),
    });
    return await captureThroughAdmission({ runtime, ledger, admission, source, url });
  } finally {
    ledger.close();
  }
}

export function captureProvenance(capture) {
  const receipt = capture.receipt;
  return {
    sourceId: receipt.sourceId,
    sourceRegistryHash: receipt.sourceRegistryHash,
    sourceRole: receipt.sourceRole,
    requestedUrl: receipt.requestedUrl,
    finalUrl: receipt.finalUrl,
    finalHost: receipt.finalHost,
    allowedHosts: receipt.allowedHosts,
    redirectHosts: receipt.redirectHosts,
    transport: receipt.transport,
    httpStatus: receipt.httpStatus,
    contentType: receipt.contentType,
    selectorRef: receipt.selectorRef,
    contentHash: receipt.contentHash,
    objectHash: receipt.objectHash,
    byteLength: receipt.byteLength,
    retrievedAt: receipt.retrievedAt,
    receiptHash: capture.citation.receiptHash,
  };
}

/**
 * The whole connected path for one run: capture, derive, evaluate, validate,
 * and — only when all of that holds — write one inactive candidate.
 *
 * Every early return is a refusal with a reason. There is no branch that
 * produces a candidate from anything other than a value the extractor read out
 * of the verified capture bytes.
 */
export async function runConnectedAppleCardCapture({
  root = ROOT,
  runtime,
  workspace,
  directory,
  fixtureBody = null,
  sourceId = SYNTHETIC_SOURCE_ID,
} = {}) {
  const loaded = runtime || await loadQualifiedRuntime();
  const cleanups = [];
  // Always take the transport boundary for the duration of the run, even when
  // the caller supplies no body. `installControlledNetwork` restores the real
  // modules afterwards, so a run that merely inherited the fixture's
  // module-load install would leave the next one on the live network.
  const fixtureCalls = loaded.installControlledNetwork(
    { after: (fn) => cleanups.push(fn) },
    { body: fixtureBody ?? process.env.ADMISSION_NETWORK_BODY ?? loaded.defaultFixtureBody },
  );
  try {
    const operationalContext = await loadPilotContext({ root, pilot: APPLE_CARD_PILOT });
    const declaredSourceUrl = operationalContext.proofPolicy.sourceUrlValues[0];
    const capture = await captureSyntheticSource({
      runtime: loaded,
      workspace,
      url: declaredSourceUrl,
      sourceId,
    });
    const base = {
      credit: CONNECTED_CAPTURE_CREDIT_NOTICE,
      pilot: APPLE_CARD_PILOT,
      declaredSourceUrl,
      accounting: capture.accounting,
      fixtureCalls: fixtureCalls.map((call) => ({ host: call.host, path: call.path })),
      operationalRecordValueHash: sha256Canonical(operationalContext.operationalRecord.value),
    };
    if (!capture.citation || !capture.bytes) {
      return {
        ...base,
        outcome: CONNECTED_CAPTURE_OUTCOMES.WITHHELD_TRANSPORT,
        reason: capture.transportError?.code || "CANDIDATE_CAPTURE_UNAVAILABLE",
        transportError: capture.transportError,
        capture: null,
        written: null,
      };
    }
    return {
      ...base,
      ...await evaluateCapturedRecord({ root, operationalContext, capture, directory }),
    };
  } finally {
    for (const cleanup of cleanups) cleanup();
  }
}

/**
 * Everything that happens after bytes exist: restore the extract, derive the
 * proposal, evaluate it, validate the candidate capability, and write the
 * inactive candidate. Callers that own a durable attempt pass the same capture
 * here rather than repeating any of this.
 */
export async function evaluateCapturedRecord({
  root = ROOT,
  operationalContext,
  capture,
  directory,
} = {}) {
  {
    const operationalRecordValueHash = sha256Canonical(operationalContext.operationalRecord.value);
    const base = { operationalRecordValueHash };
    const provenance = captureProvenance(capture);
    const capturedExtractHash = sha256Bytes(capture.bytes);
    if (capturedExtractHash !== provenance.contentHash) {
      throw new Error("verified capture bytes do not hash to the receipt content hash");
    }
    let extractText;
    try {
      extractText = restoreCapturedRecordLines(capture.bytes);
    } catch (error) {
      return {
        ...base,
        outcome: CONNECTED_CAPTURE_OUTCOMES.QUARANTINED_EXTRACTION,
        reason: "CAPTURED_EXTRACT_UNREADABLE",
        detail: String(error?.message || error),
        capture: provenance,
        written: null,
      };
    }
    const derivation = deriveRecordValueFromCapturedExtract({
      operationalValue: operationalContext.operationalRecord.value,
      requiredAssertions: operationalContext.proofPolicy.requiredAssertions,
      entityKey: operationalContext.operationalRecord.recordId,
      extractText,
    });
    if (!derivation.ok) {
      return {
        ...base,
        outcome: CONNECTED_CAPTURE_OUTCOMES.QUARANTINED_EXTRACTION,
        reason: derivation.reason,
        fieldPath: derivation.fieldPath,
        capture: provenance,
        written: null,
      };
    }
    const derivedValueHash = sha256Canonical(derivation.value);
    if (derivedValueHash === base.operationalRecordValueHash) {
      // The source says exactly what the catalog already stores. There is
      // nothing to propose, and manufacturing a candidate here would be the
      // same defect this module exists to remove.
      return {
        ...base,
        outcome: CONNECTED_CAPTURE_OUTCOMES.UNCHANGED_NO_CANDIDATE,
        reason: "CAPTURED_VALUE_MATCHES_OPERATIONAL_RECORD",
        derived: {
          value: derivation.value,
          recordValueHash: derivedValueHash,
          derivedFields: derivation.derivedFields,
          carriedFields: derivation.carriedFields,
        },
        capture: provenance,
        written: null,
      };
    }
    const context = await loadPilotContext({ root, pilot: APPLE_CARD_PILOT, proposedValue: derivation.value });
    const clock = pilotClock(context);
    const capturedSource = {
      requestedUrl: provenance.requestedUrl,
      finalUrl: provenance.finalUrl,
      // The binding keeps the requested URL's host form, which the capture
      // receipt records in normalized form; both are reported so the two views
      // can be compared rather than conflated.
      redirectHosts: [new URL(provenance.requestedUrl).hostname],
      captureBytes: capture.bytes,
      extractText,
      locators: derivation.locators,
    };
    let built;
    const result = await runIsolatedPilot(context, {
      capturedSource,
      asOf: clock.asOf,
      onBuilt(packet) { built = packet; },
    });
    const derived = {
      value: derivation.value,
      recordValueHash: derivedValueHash,
      derivedFields: derivation.derivedFields,
      carriedFields: derivation.carriedFields,
      locators: derivation.locators,
      capturedExtractHash,
      bindingObservedAt: clock.observedAt,
      captureRetrievedAt: provenance.retrievedAt,
      bindingClockPinned: true,
    };
    if (result.bridgeError || !built || result.pilotRow?.state !== "VERIFIED"
      || result.applied.verified !== 1) {
      return {
        ...base,
        outcome: CONNECTED_CAPTURE_OUTCOMES.WITHHELD_EVIDENCE,
        reason: result.bridgeError || result.pilotRow?.state || "EVIDENCE_NOT_VERIFIED",
        reasonCodes: result.pilotRow?.reasonCodes ?? [],
        capture: provenance,
        derived,
        result,
        written: null,
      };
    }
    const bridge = buildCatalogRecordReceiptBridgeBundle(built.packet);
    const binding = built.binding;
    if (binding.sources[0].captureHash !== provenance.contentHash) {
      throw new Error("binding capture hash is not the verified capture object hash");
    }
    const validation = await validateCatalogRecordCandidate({
      context,
      receiptBridge: bridge,
      asOf: clock.asOf,
      expectedSurfaceId: APPLE_CARD_PILOT.surfaceId,
      expectedRecordId: APPLE_CARD_PILOT.recordId,
    });
    const written = directory === undefined || directory === null
      ? null
      : writeCatalogRecordCandidate({ directory, validation });
    return {
      ...base,
      outcome: CONNECTED_CAPTURE_OUTCOMES.VERIFIED_CANDIDATE,
      reason: null,
      capture: provenance,
      derived,
      binding: {
        recordValueHash: binding.recordValueHash,
        proofTargetHash: binding.proofTargetHash,
        observedAt: binding.observedAt,
        expiresAt: binding.expiresAt,
        sourceUrl: binding.sources[0].url,
        finalUrl: binding.sources[0].finalUrl,
        captureHash: binding.sources[0].captureHash,
        contentHash: binding.sources[0].contentHash,
        locators: binding.assertions.map((assertion) => assertion.locator),
      },
      result,
      validation,
      context,
      built,
      bridge,
      written,
    };
  }
}

function reportable(value) {
  const { result, context, built, bridge, validation, ...rest } = value;
  return {
    ...rest,
    applied: result?.applied ?? null,
    baseline: result?.baseline ?? null,
    pilotRow: result?.pilotRow ?? null,
    validation: validation ? { ...validation } : null,
  };
}

function argumentValue(args, flag) {
  const index = args.indexOf(flag);
  if (index < 0) return null;
  const value = args[index + 1];
  if (!value || value.startsWith("--")) throw new Error(`${flag} requires a value`);
  return value;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const workspace = argumentValue(args, "--workspace")
    || fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "apple-card-connected-")));
  const directory = argumentValue(args, "--candidate") ?? undefined;
  // `--fixture` names the response this run serves at the transport boundary.
  // With no flag the fixture module's own environment-driven body is used, so
  // a forced-failure run needs no special support here.
  const fixtureArgument = argumentValue(args, "--fixture");
  const fixtureBody = fixtureArgument === null
    ? null
    : await buildSyntheticFixtureBody({ overrides: JSON.parse(fixtureArgument) });
  const result = await runConnectedAppleCardCapture({ workspace, directory, fixtureBody });
  process.stdout.write(JSON.stringify(reportable(result), null, 2) + "\n");
  process.stdout.write("\nCONNECTED SYNTHETIC CAPTURE. Authoritative credit: NONE.\n");
}
