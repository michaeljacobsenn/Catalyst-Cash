// A disposable state in which an evidence-category incident can actually be
// acknowledged.
//
// The A3 slice records legacy capture documents, so its observations are never
// promotable and its `NEW_BASELINE` rows refuse at
// `TRANSPORT_PROVENANCE_UNAVAILABLE`. Three things are missing, and all three
// are fixture configuration rather than runtime behaviour: a watcher transport
// identity the ledger trusts, a fact contract with something substantive to
// prove, and a document whose extract carries the scope that contract anchors
// on. This module supplies all three for one throwaway state.
//
// EXPLICITLY SYNTHETIC, AND EXPLICITLY EPHEMERAL. The signing identity is an
// Ed25519 key generated per fixture in a temporary directory outside this
// checkout, outside the QA evidence tree and outside any production trust
// store; it is trusted by exactly one disposable ledger, for the lifetime of
// one test, and is removed with it. It is never printed, never written into
// state artifacts and never committed. No operational signing authority, owner
// adoption or production trust change is created, requested or implied here.
//
// ZERO AUTHORITATIVE CREDIT. The document is fabricated at the transport
// fixture boundary. Signing it proves the bytes are the bytes the admitted
// transport returned; it does not make the content true, and the accepted
// baseline this produces exists only inside the disposable ledger.

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

export const EVIDENCE_SOURCE_ID = "synthetic-scoped-evidence-fixture";
export const EVIDENCE_SURFACE_ID = "REWARDS_CATALOG_SCOPED_EVIDENCE";
export const EVIDENCE_FACT_ID = "rewards-card:synthetic-scoped-evidence";
export const EVIDENCE_FIELD = "everydayEarnRate";
export const EVIDENCE_UNIT = "percent";
export const EVIDENCE_SOURCE_ROLE = "PRIMARY";
export const EVIDENCE_RECIPE_VERSION = "scoped-evidence-fixture-v1";

const SYNTHETIC_NOTICE = "SYNTHETIC FIXTURE DOCUMENT - NOT AN AUTHORITATIVE SOURCE."
  + " Fabricated by the CatalystCash qualification harness, carrying zero"
  + " authoritative credit, and not published by, endorsed by or attributable"
  + " to any issuer.";

const temporaryIdentities = [];

/** The runtime modules this fixture reads, from the sealed package. */
export async function loadEvidenceRuntime(runtime) {
  const load = (relative) => import(pathToFileURL(path.join(runtime.root, relative)).href);
  const [provenance, integrity, gateway, content] = await Promise.all([
    load("lib/watcher-transport-provenance.mjs"),
    load("lib/runtime-package-integrity.mjs"),
    load("lib/gateway.mjs"),
    load("lib/content.mjs"),
  ]);
  return Object.freeze({
    WATCHER_CAPTURE_KINDS: provenance.WATCHER_CAPTURE_KINDS,
    canonicalWatcherTransportJson: provenance.canonicalWatcherTransportJson,
    deriveWatcherTransportExtract: provenance.deriveWatcherTransportExtract,
    loadWatcherTransportProvenanceContext: provenance.loadWatcherTransportProvenanceContext,
    persistWatcherTransportReceipt: provenance.persistWatcherTransportReceipt,
    watcherTransportSha256Hex: provenance.watcherTransportSha256Hex,
    watcherTransportTrustStoreCanonicalHash: provenance.watcherTransportTrustStoreCanonicalHash,
    WATCHER_TRANSPORT_SIGNER_ACTOR: provenance.WATCHER_TRANSPORT_SIGNER_ACTOR,
    WATCHER_TRANSPORT_SIGNER_PURPOSE: provenance.WATCHER_TRANSPORT_SIGNER_PURPOSE,
    verifyRuntimePackageIntegrity: integrity.verifyRuntimePackageIntegrity,
    submitEvidencePacket: gateway.submitEvidencePacket,
    normalizeHtml: content.normalizeHtml,
    classifyObservation: content.classifyObservation,
  });
}

/**
 * The verified identity of the sealed candidate runtime.
 *
 * This is the hash the ledger will insist on: `verifiedRuntimeLedgerOptions`
 * overwrites whatever a caller supplies with the integrity check's own result,
 * so a receipt signed against a placeholder would be rejected at the first
 * observation. It is measured from the package, never written down.
 */
export function verifiedRuntimeRootHash(evidenceRuntime, runtime) {
  return evidenceRuntime.verifyRuntimePackageIntegrity({ root: runtime.root }).rootHash;
}

/**
 * One ephemeral watcher transport identity, outside every tracked tree.
 *
 * The private key exists only in a `mkdtemp` directory under the OS temporary
 * root, written 0600 and removed by `discardEphemeralIdentities`. Nothing
 * returned from here contains private material: the caller receives the trust
 * policy the ledger needs and the signing context the receipt writer needs, and
 * neither is ever serialised into the state, the report or the evidence tree.
 */
export function createEphemeralWatcherIdentity(evidenceRuntime, { stateRoot, runtimePackageRootHash }) {
  const externalRoot = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "catalyst-ephemeral-watcher-identity-")));
  temporaryIdentities.push(externalRoot);
  const pair = crypto.generateKeyPairSync("ed25519");
  const publicSpki = pair.publicKey.export({ format: "der", type: "spki" });
  const privatePkcs8 = pair.privateKey.export({ format: "der", type: "pkcs8" });
  const signer = {
    credentialId: "ephemeral-qualification-watcher-key",
    principalId: "ephemeral-qualification-watcher-principal",
    actor: evidenceRuntime.WATCHER_TRANSPORT_SIGNER_ACTOR,
    capabilities: [evidenceRuntime.WATCHER_TRANSPORT_SIGNER_PURPOSE],
    algorithm: "Ed25519",
    publicKeySpkiBase64: publicSpki.toString("base64"),
    validFrom: "2025-01-01T00:00:00.000Z",
    validUntil: "2029-12-31T00:00:00.000Z",
  };
  const core = { schemaVersion: 1, type: "catalog-watcher-transport-trust-store", signer };
  const trustStore = {
    ...core,
    trustStoreCanonicalHash: evidenceRuntime.watcherTransportTrustStoreCanonicalHash(core),
  };
  const trustStorePath = path.join(externalRoot, "watcher-transport-trust.json");
  const signingKeyPath = path.join(externalRoot, "watcher-transport-key.json");
  const write = (target, value) => fs.writeFileSync(
    target, evidenceRuntime.canonicalWatcherTransportJson(value) + "\n", { mode: 0o600 });
  write(trustStorePath, trustStore);
  write(signingKeyPath, {
    schemaVersion: 1,
    type: "catalog-watcher-transport-signing-credential",
    credentialId: signer.credentialId,
    principalId: signer.principalId,
    algorithm: "Ed25519",
    privateKeyPkcs8Base64: privatePkcs8.toString("base64"),
    publicKeySpkiSha256: evidenceRuntime.watcherTransportSha256Hex(publicSpki),
  });
  const context = evidenceRuntime.loadWatcherTransportProvenanceContext({
    environment: {
      CATALOG_WATCHER_TRANSPORT_TRUST_STORE_PATH: trustStorePath,
      CATALOG_WATCHER_TRANSPORT_TRUST_STORE_SHA256: trustStore.trustStoreCanonicalHash,
      CATALOG_WATCHER_TRANSPORT_SIGNING_KEY_PATH: signingKeyPath,
    },
    stateRoot,
    forbiddenRoots: [
      path.join(stateRoot, "gateway"),
      path.join(stateRoot, "artifacts"),
      path.join(stateRoot, "candidate-captures"),
    ],
    runtimePackageRootHash,
  });
  if (!context.available) throw new Error(context.reasonCode || "EPHEMERAL_WATCHER_IDENTITY_UNAVAILABLE");
  return Object.freeze({
    context,
    externalRoot,
    // Exactly the two fields `loadWatcherTransportTrustStore` accepts for a
    // public policy: the ledger verifies receipts and never signs.
    ledgerOptions: Object.freeze({
      watcherTransportTrustPolicy: Object.freeze({
        trustStorePath,
        expectedTrustStoreHash: trustStore.trustStoreCanonicalHash,
      }),
      watcherTransportRuntimePackageRootHash: runtimePackageRootHash,
    }),
  });
}

export function discardEphemeralIdentities() {
  for (const root of temporaryIdentities.splice(0)) {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

/**
 * The synthetic document body.
 *
 * A fragment, not a whole page: the runtime's controlled transport fixture
 * wraps whatever it is given in `<html><body>…</body></html>`, so returning a
 * full document here would nest one page inside another and pull the outer
 * head into the extract.
 *
 * `data-catalog-scope` survives `normalizeHtml` on its own merit — it matches
 * the runtime's finance-data attribute rule, so no attribute allowlist entry is
 * needed to keep it — and `section` is one of the runtime's scope container
 * tags. The extract therefore reads
 * `[section data-catalog-scope="…"] … [/section]`, which is exactly the anchor
 * `scopedExtracts` looks for. The rate is written with its per-cent sign
 * immediately after the number, which is what the `percent` unit rule requires.
 */
export function scopedEvidenceHtml({ value = "2.25", entity = EVIDENCE_FACT_ID } = {}) {
  return `<main>
  <p>${SYNTHETIC_NOTICE}</p>
  <section data-catalog-scope="${entity}">
    <h2>${entity}</h2>
    <p>Everyday earn rate: ${value}% back on eligible everyday purchases, with no
       category to select and no quarterly activation step.</p>
    <p>This paragraph exists so the normalised extract clears the recipe's minimum
       length without repeating the scoped figure anywhere else in the document,
       which would make the identity anchor ambiguous.</p>
  </section>
</main>`;
}

/**
 * The source registry entry and its one fact contract.
 *
 * The contract carries the identity anchor the runtime demands plus one
 * substantive assertion — `EQUALS`, in `percent`, scoped to the same identity,
 * required from the `PRIMARY` role. An identity-only contract can never satisfy
 * `assertionsMatchExactScope`, which is why the A3 entry cannot be used here.
 */
export function scopedEvidenceSource(url, { value = "2.25", sourceId = EVIDENCE_SOURCE_ID } = {}) {
  const hostname = new URL(url).hostname;
  return {
    sourceId,
    fetchMode: "HTTP",
    recipe: {
      version: EVIDENCE_RECIPE_VERSION,
      minChars: 200,
      selectors: [],
      // Left empty on purpose: the scope attribute is preserved by the
      // runtime's own finance-data rule, not by anything this fixture asks for.
      dropPatterns: [],
      attributeAllowlist: [],
      expectedContentType: "HTML",
    },
    urls: [{
      url,
      role: EVIDENCE_SOURCE_ROLE,
      allowedHosts: [hostname],
      selector: null,
      contentType: "HTML",
    }],
    facts: [{
      factId: EVIDENCE_FACT_ID,
      surfaceId: EVIDENCE_SURFACE_ID,
      assertions: [
        {
          field: "canonicalEntityId",
          operator: "IDENTITY",
          value: EVIDENCE_FACT_ID,
          unit: null,
          scope: EVIDENCE_FACT_ID,
        },
        {
          field: EVIDENCE_FIELD,
          operator: "EQUALS",
          value,
          unit: EVIDENCE_UNIT,
          scope: EVIDENCE_FACT_ID,
        },
      ],
      requiredSourceRoles: [EVIDENCE_SOURCE_ROLE],
      lifecycleFields: [],
    }],
    probation: { requiredSuccesses: 1, successfulNights: 0 },
    singleSourceException: null,
    metadata: { synthetic: true },
    active: true,
  };
}

export function scopedEvidenceManifest(runtime, source, { generatedAt } = {}) {
  return {
    schemaVersion: 1,
    generatedAt: generatedAt || "2026-07-10T12:00:00.000Z",
    catalogVersion: "a5-scoped-evidence-fixture",
    inventoryOriginHash: runtime.sha256Hex("a5-scoped-evidence-inventory"),
    surfaceContractHash: runtime.sha256Hex("a5-scoped-evidence-surface-contract"),
    componentCensusHash: runtime.sha256Hex("a5-scoped-evidence-census"),
    componentsDiscovered: 1,
    surfaces: [{
      surfaceId: EVIDENCE_SURFACE_ID,
      inventoryVersion: "synthetic",
      inventoryHash: runtime.hashJson({ entries: [EVIDENCE_FACT_ID] }),
      inventoryCount: 1,
      evidenceClass: "FINANCIAL",
      maintenanceAdapter: "rewards-adapter",
      expansionCadenceDays: 7,
      tightSlaDays: 1,
      slowSlaDays: 7,
      owner: "catalog-writer",
      lifecycleFields: [],
      sourcePolicy: {
        requiredOfficialSources: 1,
        officialOnly: true,
        allowSingleSourceException: false,
      },
      classificationStatus: "MIGRATION_REQUIRED",
      active: true,
    }],
    sources: [source],
  };
}

/**
 * The raw bytes the admitted transport actually returned for one request.
 *
 * Read back from the gate's own capture root and checked against the digest the
 * gate journalled, so extraction and the receipt are derived from the response
 * rather than from whatever the fixture believed it was serving.
 */
export function admittedResponseBytes(accounting, captureRoot) {
  const settled = accounting.requests.filter((request) => request.outcome === "FINISHED");
  if (settled.length !== 1) {
    throw new Error(`expected exactly one settled admitted request, saw ${settled.length}`);
  }
  const request = settled[0];
  const file = path.join(captureRoot, `${request.id}.bin`);
  const bytes = fs.readFileSync(file);
  const digest = crypto.createHash("sha256").update(bytes).digest("hex");
  if (digest !== request.bodyHash || bytes.length !== request.capturedByteLength) {
    throw new Error("admitted capture bytes differ from the gate's own journal");
  }
  return { bytes, request };
}

/**
 * One transport-provenance observation document, signed over the admitted
 * bytes.
 *
 * `retrievedAt` is the receipt's own chronology and comes from the transport
 * receipt of the capture, never from the cycle's scheduling clock: how long
 * bytes have existed and when work was due are different questions, and the
 * signer key window is checked against the former.
 */
export function signedTransportDocument(evidenceRuntime, {
  // The *manifest* registry hash the attempt was opened under, not the source
  // entry's own hash: `verifyTransportObservationDocument` checks the receipt
  // against `attempt.registry_hash`, and derives the entry hash itself.
  context, stateRoot, source, sourceRegistryHash, attemptId, phase = "FIRST_PASS",
  retrievedAt, captureBytes, httpStatus = 200,
}) {
  const sourceUrl = source.urls[0];
  const mediaType = "text/html; charset=utf-8";
  const extraction = evidenceRuntime.deriveWatcherTransportExtract({
    captureBytes,
    captureKind: evidenceRuntime.WATCHER_CAPTURE_KINDS.RAW_RESPONSE,
    mediaType,
    expectedContentType: sourceUrl.contentType,
    recipe: source.recipe,
  });
  const persisted = evidenceRuntime.persistWatcherTransportReceipt({
    context,
    stateRoot,
    source,
    sourceRegistryHash,
    sourceUrl,
    attemptId,
    phase,
    retrievedAt,
    requestedUrl: sourceUrl.url,
    finalUrl: sourceUrl.url,
    redirectHosts: [new URL(sourceUrl.url).hostname],
    transportMode: "http",
    httpStatus,
    mediaType,
    transportMetadata: {
      cacheOutcome: "MISS_STORED",
      conditionalRequest: false,
      revalidationStatus: null,
      attempts: 1,
      retryCount: 0,
      retryDelayMs: 0,
      retryEvents: [],
    },
    captureKind: evidenceRuntime.WATCHER_CAPTURE_KINDS.RAW_RESPONSE,
    captureBytes,
    extraction,
    selectorRef: null,
    selectorSet: [],
  });
  if (!persisted.available) throw new Error(persisted.reasonCode || "TRANSPORT_RECEIPT_UNAVAILABLE");
  return {
    document: {
      role: sourceUrl.role,
      phase,
      contentHash: persisted.extractReference.contentHash,
      objectHash: persisted.extractReference.objectHash,
      byteLength: persisted.extractReference.byteLength,
      retrievedAt,
      selectorRef: null,
      captureKind: evidenceRuntime.WATCHER_CAPTURE_KINDS.RAW_RESPONSE,
      rawContentHash: persisted.rawReference.contentHash,
      rawObjectHash: persisted.rawReference.objectHash,
      rawByteLength: persisted.rawReference.byteLength,
      extractAlgorithm: extraction.algorithm,
      extractContractHash: extraction.contractHash,
      automaticBindingEligible: persisted.automaticBindingEligible,
      provenanceDebtReason: persisted.reasonCode,
      receiptContentHash: persisted.receiptReference.contentHash,
      receiptObjectHash: persisted.receiptReference.objectHash,
      receiptByteLength: persisted.receiptReference.byteLength,
      receiptCanonicalHash: persisted.receipt.receiptCanonicalHash,
      receiptSchemaHash: persisted.receipt.schemaHash,
      signerFingerprint: persisted.receipt.signer.keyFingerprint,
      trustStoreCanonicalHash: persisted.receipt.signer.trustStoreCanonicalHash,
    },
    extraction,
    persisted,
  };
}

/** The nine observation statuses the runtime's commit check totals. */
const OBSERVATION_STATUS_NAMES = Object.freeze([
  "UNCHANGED", "CHANGED", "FLAKY", "BINDING_MISS", "BROKEN_SOURCE",
  "REQUIRES_AGENT_FETCH", "FETCH_ERROR", "RECIPE_THIN", "NEW_BASELINE",
]);

export function observationTotals(status, bindings = []) {
  return Object.fromEntries(OBSERVATION_STATUS_NAMES.map((name) => [
    name,
    name === status ? 1 : (name === "BINDING_MISS" ? bindings.filter((binding) => !binding.ok).length : 0),
  ]));
}

/**
 * One complete scoped-evidence cycle against the disposable state.
 *
 * Capture through the real admission gate, the exact admitted bytes read back
 * and checked against the gate's journal, extraction and a signed receipt
 * derived from those bytes, an observation carrying the transport document, and
 * the runtime's own commit and publish.
 *
 * `scheduledFor` is the cycle's scheduling identity and is recorded on the
 * result only. It never reaches the receipt, whose `retrievedAt` is the
 * transport's own chronology, nor the attempt, whose clock is the ledger's.
 */
export async function runScopedEvidenceCycle({
  runtime, evidenceRuntime, captureThroughAdmission, identity, state, source, url,
  scheduledFor = null,
}) {
  const registryHash = state.ledger.getMeta("registry_hash");
  const snapshot = state.ledger.sourceSnapshot(source.sourceId);
  const attempt = state.ledger.beginAttempt({
    runKind: "DIAGNOSTIC",
    epoch: new Date().toISOString().slice(0, 10),
    sourceIds: [source.sourceId],
  });
  const namespace = state.publisher.begin(attempt.attemptId);
  const captureRoot = path.join(state.stateRoot, "diagnostic-http", attempt.attemptId);
  fs.mkdirSync(path.dirname(captureRoot), { recursive: true, mode: 0o700 });
  const admission = runtime.createRequestAdmissionControl(namespace, {
    kind: "DIAGNOSTIC", captureRoot,
  });
  const capture = await captureThroughAdmission({
    runtime, ledger: state.ledger, admission, source, url,
  });
  const recipeThin = capture.transportError?.code === "CANDIDATE_RECIPE_THIN";
  if (capture.transportError && !recipeThin) throw new Error(capture.transportError.message);
  // The runtime accounting validator judges the exact journal bytes the gate
  // wrote into this attempt namespace. Nothing below runs on unsettled accounting.
  const accounting = runtime.assertResolvedRequestAccounting({
    ledger: state.ledger, attempt, attemptNamespace: namespace,
  });
  const admitted = recipeThin ? null : admittedResponseBytes(capture.accounting, captureRoot);
  const signed = recipeThin ? null : signedTransportDocument(evidenceRuntime, {
    context: identity.context,
    stateRoot: state.stateRoot,
    source,
    sourceRegistryHash: registryHash,
    attemptId: attempt.attemptId,
    retrievedAt: capture.receipt.retrievedAt,
    captureBytes: admitted.bytes,
    httpStatus: capture.receipt.httpStatus,
  });
  const status = recipeThin
    ? "RECIPE_THIN"
    : evidenceRuntime.classifyObservation(snapshot.acceptedHash ?? null, signed.document.contentHash);
  const bindings = [{
    factId: EVIDENCE_FACT_ID,
    ok: !recipeThin,
    missingAssertions: recipeThin ? ["recipeThin"] : [],
  }];
  const observedAt = new Date().toISOString();
  const observation = {
    sourceId: source.sourceId,
    status,
    observedHash: recipeThin ? null : signed.document.contentHash,
    observedAt,
    evidence: {
      extractHash: recipeThin ? null : signed.document.contentHash,
      finalHost: recipeThin ? null : new URL(url).hostname,
      httpStatus: recipeThin ? 0 : capture.receipt.httpStatus,
      contentType: recipeThin ? "UNKNOWN" : "HTML",
      recipeVersion: source.recipe.version,
      redirectHosts: recipeThin ? [] : capture.receipt.redirectHosts,
      documents: recipeThin ? [] : [signed.document],
      bindings,
      passes: [{
        phase: "FIRST_PASS",
        retrievedAt: recipeThin ? attempt.startedAt : signed.document.retrievedAt,
        observedHash: recipeThin ? null : signed.document.contentHash,
        outcome: recipeThin ? "FAILED" : "SUCCESS",
        failures: recipeThin ? [{
          role: source.urls[0].role,
          code: capture.transportError.code,
          httpStatus: 0,
          finalHost: null,
        }] : [],
      }],
    },
    queueItems: [],
  };
  state.ledger.recordObservation(attempt.attemptId, observation);
  // The two artifacts publication requires, written from the runtime's own
  // work plan rather than invented.
  const workPlan = state.ledger.buildWorkPlan({
    discoveredSurfaceIds: [EVIDENCE_SURFACE_ID],
    ignoreAttemptId: attempt.attemptId,
  });
  // The runtime's own view of currentness at this moment, read the way the A3
  // lifecycle reads it: the commit check compares the summary against durable
  // state as it stands now, not as it stood when the attempt began.
  const preview = state.ledger.previewAttemptCommitState(attempt.attemptId, {
    discoveredSurfaceIds: [EVIDENCE_SURFACE_ID],
  });
  state.publisher.writeArtifact(attempt.attemptId, "work-plan.json", {
    ...workPlan, currentness: preview.currentness,
  });
  state.publisher.writeArtifact(attempt.attemptId, "run-summary.json", {
    status, observedHash: observation.observedHash, scheduledFor,
  });
  state.publisher.writeArtifact(
    attempt.attemptId, runtime.REQUEST_JOURNAL_NAME, accounting.text, "text/plain");
  state.ledger.commitAttempt(attempt.attemptId, {
    durationMs: 1,
    totals: observationTotals(status, bindings),
    fullCurrent: preview.currentness.fullyCurrent,
    backlogCount: preview.currentness.openEventCount,
  });
  const published = state.publisher.publish(attempt.attemptId);
  return { attempt, status, observation, capture, admitted, signed, published, scheduledFor };
}

/**
 * The evidence packet for one open row, built from durable state and one
 * caller-read value.
 *
 * The value is the reviewer's reading of the capture; the runtime proves it
 * against the stored extract through `assertionsMatchExactScope` before the
 * packet can be registered, so a value that is not in the bytes is refused.
 */
export function scopedEvidencePacket(state, event, { reviewer, decision, value, generatedAt }) {
  const source = state.ledger.sourceSnapshot(event.sourceId);
  const fact = source.registry.facts.find((entry) => entry.factId === EVIDENCE_FACT_ID);
  const documents = state.ledger.observationDocuments(event.attemptId, event.sourceId);
  return {
    schemaVersion: 1,
    packetId: event.eventId,
    generatedAt,
    attemptId: event.attemptId,
    sourceId: event.sourceId,
    reviewer,
    observationHash: event.observationHash,
    decision,
    facts: [{
      factId: fact.factId,
      surfaceId: fact.surfaceId,
      claims: fact.assertions.map((assertion) => ({
        field: assertion.field,
        operator: assertion.operator,
        value: assertion.operator === "IDENTITY" ? assertion.value : value,
        unit: assertion.unit,
        scope: assertion.scope,
        qualifiers: {},
      })),
      citations: documents
        .filter((document) => fact.requiredSourceRoles.includes(document.role))
        .map((document) => ({
          sourceId: event.sourceId,
          sourceRole: document.role,
          phase: document.phase,
          contentHash: document.contentHash,
          objectHash: document.objectHash,
          byteLength: document.byteLength,
          retrievedAt: document.retrievedAt,
          selectorRef: document.selectorRef ?? null,
        })),
    }],
  };
}
