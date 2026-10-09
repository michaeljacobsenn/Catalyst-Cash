// One complete evidence-to-client cycle, replayed in isolation.
//
// F3 asks for a demonstrable 0 -> 1: a real record from the real catalog moving
// from withheld to verified through the real validators, with every adversarial
// variant staying at zero. This harness does that with **synthetic bytes**, and
// that distinction is the whole point of the file.
//
// ZERO AUTHORITATIVE CREDIT. Nothing here is evidence that any stored value is
// true. The capture bytes are fabricated by this module, the clock is pinned to
// the record's own artifact date so the freshness SLA can be satisfied at all,
// and no release, signature, or delivery is produced. It proves the pipeline can
// carry a proof end to end and refuses the things it should refuse. It does not
// prove the FDIC published anything.
//
// What it is for: exercising crash points, idempotency, and the adversarial
// matrix cheaply and repeatedly, so that when capture authority does arrive the
// only new variable is the bytes.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { OFFICIAL_HOST_ATTESTATION_OWNERS } from "./catalog-rewards-evidence-audit.mjs";
import { buildCatalogRecordEvidence } from "./catalog-record-evidence.mjs";
import { buildCatalogRecordReceiptBridgeBundle } from "./catalog-record-receipt-bridge.mjs";
import { buildCatalogRecordWatchPackage } from "./catalog-record-watch-manifest.mjs";
import {
  extractCatalogRecordSelectors,
  validateCatalogRecordResults,
} from "./catalog-record-census.mjs";
import {
  buildTypedRecordAdapterAudit,
  buildTypedRecordProofPolicy,
} from "./catalog-typed-record-adapters.mjs";
import { sha256Bytes, sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";
import { evaluateInactiveCatalogRecordCandidateBridge } from "./catalog-record-candidate.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const POINTER_ESCAPE_PATTERN = /~(?![01])/;

export const PILOT_CREDIT_NOTICE = Object.freeze({
  authoritativeCredit: "NONE",
  reason: "SYNTHETIC_CAPTURE_BYTES_AND_PINNED_CLOCK",
  detail: "This packet is fabricated by the pilot harness. It demonstrates pipeline"
    + " behavior only and must never be counted as evidence about a real source.",
});

// A small official-product surface with identity, a monetary fact, a lifecycle
// date, and a declared source URL: enough to exercise every assertion role
// without dragging in a 300-record cohort.
export const DEFAULT_PILOT = Object.freeze({
  surfaceId: "IDLE_CASH_RATE_POLICY",
  recordId: "deposit-insurance:US:FDIC",
});

function serializeJson(value) {
  return JSON.stringify(value, null, 2) + "\n";
}

function withSelfHash(value, field) {
  return { ...value, [field]: sha256Canonical(value) };
}

function isoAtOffset(baseIso, minutes) {
  return new Date(Date.parse(baseIso) + minutes * 60_000).toISOString();
}

export function resolveJsonPointerValue(value, fieldPath) {
  if (typeof fieldPath !== "string" || !fieldPath.startsWith("/")) {
    throw new TypeError("fieldPath must be an absolute record pointer");
  }
  if (POINTER_ESCAPE_PATTERN.test(fieldPath)) {
    throw new TypeError("fieldPath contains an invalid pointer escape");
  }
  if (fieldPath === "/") return { found: true, value };
  let current = value;
  for (const encodedSegment of fieldPath.slice(1).split("/")) {
    const segment = encodedSegment.replace(/~1/g, "/").replace(/~0/g, "~");
    if (current === null || typeof current !== "object" || !Object.hasOwn(current, segment)) {
      return { found: false, value: undefined };
    }
    current = current[segment];
  }
  return { found: true, value: current };
}

// Resolve the real record, its real proof policy, and the real adapter contract
// hash. Anything less and the packet would be proving something about a fixture
// rather than about the catalog.
export async function loadPilotContext({ root = ROOT, pilot = DEFAULT_PILOT, proposedValue } = {}) {
  const extraction = await extractCatalogRecordSelectors({ root });
  const contract = JSON.parse(fs.readFileSync(path.join(root, "catalog/surface-contract.json"), "utf8"));
  const validation = validateCatalogRecordResults({
    root,
    registry: extraction.registry,
    contract,
    selectorResults: extraction.selectorResults,
  });
  const pins = JSON.parse(fs.readFileSync(
    path.join(root, extraction.registry.typedRecordAdapterPinsPath), "utf8"));
  const externalSurfaceIds = extraction.registry.surfaces
    .filter((surface) => surface.maintenanceClass === "EXTERNAL_RECORD")
    .map((surface) => surface.surfaceId);
  const adapterAudit = buildTypedRecordAdapterAudit({
    records: validation.rows,
    pins,
    externalSurfaceIds,
  });
  const operationalRecord = validation.rows.find((row) =>
    row.surfaceId === pilot.surfaceId && row.recordId === pilot.recordId);
  if (!operationalRecord) throw new Error(`pilot record ${pilot.surfaceId}/${pilot.recordId} is not in the catalog`);
  const record = proposedValue === undefined
    ? operationalRecord
    : {
      surfaceId: operationalRecord.surfaceId,
      recordId: operationalRecord.recordId,
      value: structuredClone(proposedValue),
      lifecycle: structuredClone(operationalRecord.lifecycle || {}),
      tombstone: operationalRecord.tombstone === true,
    };
  if (!record.value || typeof record.value !== "object" || Array.isArray(record.value)) {
    throw new TypeError("proposedValue must be a record value object");
  }
  const registrySurface = extraction.registry.surfaces
    .find((surface) => surface.surfaceId === pilot.surfaceId);
  const contractSurface = contract.surfaces.find((surface) => surface.id === pilot.surfaceId);
  const proofPolicy = buildTypedRecordProofPolicy(record, {
    adapterContractHash: adapterAudit.contractHash,
  });
  if (proofPolicy.errors.length > 0) {
    throw new Error(`pilot record proof policy is invalid: ${proofPolicy.errors.join(", ")}`);
  }
  return {
    root,
    record,
    operationalRecord,
    proposedRecords: proposedValue === undefined ? [] : [{
      surfaceId: record.surfaceId,
      recordId: record.recordId,
      value: structuredClone(record.value),
    }],
    proofPolicy,
    registrySurface,
    contractSurface,
    adapterContractHash: adapterAudit.contractHash,
    recordDenominator: validation.rows.length,
    surfaceRecordCount: validation.rows.filter((row) => row.surfaceId === pilot.surfaceId).length,
  };
}

// The clock is pinned to the record's own artifact date because the surface's
// tight SLA is one day and the record's `asOf` is fixed. Pinning is honest here
// and is precisely why the run earns no credit; a real capture would carry a
// real observation time.
export function pilotClock(context) {
  const artifactDate = context.proofPolicy.artifactDateFields?.[0]?.value;
  const observedAt = artifactDate
    ? `${artifactDate}T12:00:00.000Z`
    : "2026-07-22T12:00:00.000Z";
  const slaDays = context.contractSurface.freshness.tightDays;
  return {
    observedAt,
    reviewedAt: isoAtOffset(observedAt, 10),
    approvedAt: isoAtOffset(observedAt, 20),
    judgeApprovedAt: isoAtOffset(observedAt, 30),
    generatedAt: isoAtOffset(observedAt, 40),
    asOf: isoAtOffset(observedAt, 60),
    expiresAt: isoAtOffset(observedAt, slaDays * 24 * 60),
  };
}

function valueForAssertion(record, assertion, overrides) {
  const overrideKey = assertion.fieldPath.replace(/^\//, "");
  if (Object.hasOwn(overrides, overrideKey)) return overrides[overrideKey];
  const resolved = resolveJsonPointerValue(record.value, assertion.fieldPath);
  if (!resolved.found) {
    throw new Error(`record field is absent for ${assertion.fieldPath}`);
  }
  return resolved.value;
}

function extractTextFor(proofPolicy, record, overrides = {}, extraLines = []) {
  // The extract must literally contain every locator, so it is generated from
  // the record's own field values rather than hand-written. A borrowed or
  // fabricated value therefore cannot find a locator to hide behind.
  const lines = proofPolicy.requiredAssertions.map((assertion) => {
    const fieldName = assertion.fieldPath.replace(/^\//, "");
    const value = valueForAssertion(record, assertion, overrides);
    return `${fieldName}: ${String(value)}`;
  });
  // The capture declares which entity it describes. Two rows carrying the same
  // number for different products are otherwise indistinguishable.
  return `entity: ${record.recordId}\n${[...lines, ...extraLines].join("\n")}\n`;
}

/**
 * Build one complete, hash-closed proof packet for the pilot record.
 * Every `mutate*` hook exists so an adversarial variant can corrupt exactly one
 * link in the chain and nothing else.
 */
export function buildPilotPacket(context, {
  clock = pilotClock(context),
  capturedSource = null,
  extractOverrides = {},
  extraExtractLines = [],
  mutateBinding = null,
  mutateHostPacket = null,
  mutateCaptureBytes = null,
  parserOverride = null,
  tamperCaptureArtifact = null,
  tamperExtractArtifact = null,
  omitJudgeAck = false,
  hostname = null,
} = {}) {
  const { record, proofPolicy } = context;
  const sourceUrl = proofPolicy.sourceUrlValues[0];
  const url = new URL(sourceUrl);
  const boundHostname = hostname || url.hostname;

  // Two mutually exclusive origins for the proof bytes. Without `capturedSource`
  // the harness fabricates an extract from the record, which is what the
  // adversarial matrix needs and is why that mode earns no credit. With it, the
  // bytes are whatever a controlled capture returned and the record was derived
  // from them, so nothing here may regenerate or override them.
  if (capturedSource
    && (Object.keys(extractOverrides).length > 0 || extraExtractLines.length > 0)) {
    throw new Error("captured source bytes cannot be overridden by the caller");
  }
  const extractText = capturedSource
    ? capturedSource.extractText
    : extractTextFor(proofPolicy, record, extractOverrides, extraExtractLines);
  if (capturedSource && capturedSource.requestedUrl !== sourceUrl) {
    throw new Error("captured source URL is not the record's declared source URL");
  }
  const finalUrl = capturedSource ? capturedSource.finalUrl : sourceUrl;
  const redirectHosts = capturedSource ? [...capturedSource.redirectHosts] : [boundHostname];
  const extractBytes = Buffer.from(extractText, "utf8");
  let captureBytes = capturedSource
    ? Buffer.from(capturedSource.captureBytes)
    : Buffer.from(`<html><body><pre>${extractText}</pre></body></html>`, "utf8");
  if (mutateCaptureBytes) captureBytes = mutateCaptureBytes(captureBytes);
  const contentHash = sha256Bytes(extractBytes);
  const captureHash = sha256Bytes(captureBytes);

  const assertions = proofPolicy.requiredAssertions
    .map((assertion) => {
      const fieldName = assertion.fieldPath.replace(/^\//, "");
      // A captured binding cites the exact line the extractor resolved when the
      // proposal was derived, so the locator is read from the source rather
      // than composed from the value it is supposed to evidence.
      const locator = capturedSource
        ? capturedSource.locators[assertion.fieldPath]
        : `${fieldName}: ${String(valueForAssertion(record, assertion, extractOverrides))}`;
      if (typeof locator !== "string" || locator.length === 0) {
        throw new Error(`captured source has no resolved locator for ${assertion.fieldPath}`);
      }
      return {
        // The parser is named in the binding. The bridge re-derives the value
        // from the source bytes with it, so the locator can no longer stand in
        // for the value it supposedly evidences.
        entityKey: record.recordId,
        fieldPath: assertion.fieldPath,
        parser: parserOverride || "labelled-line-v1",
        proofUnit: assertion.proofUnit,
        valueHash: assertion.valueHash,
        sourceIndex: 0,
        sourceContentHash: contentHash,
        locator,
        locatorHash: sha256Canonical({ sourceContentHash: contentHash, locator }),
        valueType: assertion.type === "number" ? "number" : "string",
      };
    })
    .sort((left, right) => (left.proofUnit < right.proofUnit ? -1 : left.proofUnit > right.proofUnit ? 1 : 0));

  const binding = {
    schemaVersion: 2,
    adapterId: proofPolicy.adapterId,
    adapterContractHash: proofPolicy.adapterContractHash,
    surfaceId: record.surfaceId,
    recordId: record.recordId,
    recordValueHash: sha256Canonical(record.value),
    proofTargetHash: proofPolicy.proofTargetHash,
    observedAt: clock.observedAt,
    expiresAt: clock.expiresAt,
    sourceAuthority: context.registrySurface.sourcePolicy.authority,
    sources: [{
      url: sourceUrl,
      finalUrl,
      contentHash,
      captureHash,
      observedAt: clock.observedAt,
      redirectHosts,
    }],
    assertions,
    officialHostAttestations: [{
      hostname: boundHostname,
      reviewedBy: OFFICIAL_HOST_ATTESTATION_OWNERS.reviewer,
      approvedBy: OFFICIAL_HOST_ATTESTATION_OWNERS.approver,
      evidenceHash: contentHash,
    }],
  };
  mutateBinding?.(binding);
  const bindingCanonicalHash = sha256Canonical(binding);

  let hostPacket = withSelfHash({
    schemaVersion: 1,
    type: "catalog-official-host-attestation",
    surfaceId: binding.surfaceId,
    recordId: binding.recordId,
    hostname: binding.officialHostAttestations[0].hostname,
    reviewedBy: OFFICIAL_HOST_ATTESTATION_OWNERS.reviewer,
    approvedBy: OFFICIAL_HOST_ATTESTATION_OWNERS.approver,
    sourceContentHash: binding.sources[0].contentHash,
    sourceCaptureHash: binding.sources[0].captureHash,
    bindingCanonicalHash,
    reviewedAt: clock.reviewedAt,
    approvedAt: clock.approvedAt,
    decision: "APPROVED",
  }, "packetCanonicalHash");
  if (mutateHostPacket) {
    const { packetCanonicalHash: _ignored, ...packetBase } = hostPacket;
    mutateHostPacket(packetBase);
    hostPacket = withSelfHash(packetBase, "packetCanonicalHash");
  }

  const judgeAck = withSelfHash({
    schemaVersion: 1,
    type: "catalog-record-judge-ack",
    surfaceId: binding.surfaceId,
    recordId: binding.recordId,
    recordContractHash: context.recordContractHash,
    bindingCanonicalHash,
    captureHashes: [binding.sources[0].captureHash],
    extractHashes: [binding.sources[0].contentHash],
    hostAttestationPacketHashes: [hostPacket.packetCanonicalHash],
    judge: OFFICIAL_HOST_ATTESTATION_OWNERS.approver,
    decision: "APPROVED",
    approvedAt: clock.judgeApprovedAt,
  }, "ackCanonicalHash");

  return {
    clock,
    binding,
    packet: buildCatalogRecordWatchPackage({
      manifestId: "catalog-record-isolated-pilot",
      generatedAt: clock.generatedAt,
      recordContractHash: context.recordContractHash,
      artifacts: [
        { name: "receipt-bindings.json", kind: "RECORD_BINDINGS", bytes: Buffer.from(serializeJson([binding])) },
        { name: "host-attestations.json", kind: "HOST_ATTESTATIONS", bytes: Buffer.from(serializeJson([hostPacket])) },
        {
          name: "judge-acknowledgements.json",
          kind: "JUDGE_ACKNOWLEDGEMENTS",
          bytes: Buffer.from(serializeJson(omitJudgeAck ? [] : [judgeAck])),
        },
        // Tampering happens after hashing on purpose: altered bytes must be
        // caught by the hash the binding already committed to, not by
        // recomputing a fresh hash over whatever arrived.
        {
          name: `captures/${binding.sources[0].captureHash}.bin`,
          kind: "SOURCE_CAPTURE",
          bytes: tamperCaptureArtifact ? tamperCaptureArtifact(captureBytes) : captureBytes,
        },
        {
          name: `extracts/${binding.sources[0].contentHash}.txt`,
          kind: "SOURCE_EXTRACT",
          bytes: tamperExtractArtifact ? tamperExtractArtifact(extractBytes) : extractBytes,
        },
      ],
    }),
  };
}

/**
 * Run the pilot through the real evidence evaluator and report the delta.
 * The caller gets the raw numerator, the surviving debt, monetary eligibility,
 * the delivered hashes, and the expiry — the exact things F3 requires proving.
 */
export async function runIsolatedPilot(context, options = {}) {
  const evidenceOptions = {
    root: context.root,
    asOf: options.asOf || pilotClock(context).asOf,
    proposedRecords: context.proposedRecords || [],
  };
  const baseline = await buildCatalogRecordEvidence(evidenceOptions);
  let bridge = null;
  let bridgeError = null;
  try {
    const built = buildPilotPacket({ ...context, recordContractHash: baseline.recordContractHash }, options);
    bridge = buildCatalogRecordReceiptBridgeBundle(built.packet);
    options.onBuilt?.(built);
  } catch (error) {
    // A packet the bridge refuses to brand never reaches the evaluator. That is
    // the correct outcome for most adversarial variants and is reported as
    // zero credit, not as a harness failure.
    bridgeError = String(error?.message || error);
  }
  let applied = baseline;
  let preparation = null;
  if (!bridgeError && context.record.surfaceId === "REWARDS_CATALOG") {
    preparation = await evaluateInactiveCatalogRecordCandidateBridge({
      context,
      receiptBridge: bridge,
      asOf: evidenceOptions.asOf,
    });
  } else if (!bridgeError) {
    applied = await buildCatalogRecordEvidence({ ...evidenceOptions, receiptBridge: bridge });
  }
  const preparationAccepted = preparation?.accepted === true;
  const row = preparationAccepted
    ? preparation.row
    : applied.rows.find((entry) =>
      entry.surfaceId === context.record.surfaceId && entry.recordId === context.record.recordId);
  const surface = applied.surfaceSummaries.find((entry) => entry.surfaceId === context.record.surfaceId);
  const appliedVerified = applied.rawEvidence.numerator + (preparationAccepted ? 1 : 0);
  const appliedMonetaryEligible = applied.automaticMonetaryGuidance.eligible
    + (preparationAccepted ? 1 : 0);
  return {
    credit: PILOT_CREDIT_NOTICE,
    bridgeError,
    baseline: {
      verified: baseline.rawEvidence.numerator,
      denominator: baseline.rawEvidence.denominator,
      withheld: baseline.serving.withheld,
      monetaryEligible: baseline.automaticMonetaryGuidance.eligible,
      currentSurfaceCount: baseline.evidenceCurrentness.currentSurfaceCount,
    },
    applied: {
      verified: appliedVerified,
      denominator: applied.rawEvidence.denominator,
      withheld: applied.serving.withheld - (preparationAccepted ? 1 : 0),
      monetaryEligible: appliedMonetaryEligible,
      currentSurfaceCount: applied.evidenceCurrentness.currentSurfaceCount,
      // releaseBound can never be set by this builder. If it were ever true
      // here, the isolation guarantee would be broken.
      releaseBound: applied.serving.releaseBound,
      safeServingNumerator: preparationAccepted ? 0 : applied.serving.safeServingNumerator,
    },
    pilotRow: row
      ? {
        state: row.state,
        recordValueHash: row.recordValueHash,
        proofTargetHash: row.proofTargetHash,
        adapterId: row.adapterId,
        servingDisposition: row.servingDisposition,
        // Expiry and delivered source hashes live on the accepted evidence
        // entry, so they are only present when a binding actually validated.
        observedAt: row.evidence[0]?.observedAt ?? null,
        expiresAt: row.evidence[0]?.expiresAt ?? null,
        deliveredContentHashes: row.evidence[0]?.contentHashes ?? [],
        deliveredSourceUrls: row.evidence[0]?.sourceUrls ?? [],
        assertedFieldCount: row.evidence[0]?.assertedFieldCount ?? 0,
        monetaryProofUnitCount: row.monetaryProofUnitCount,
        automaticMonetaryGuidanceEligible: row.automaticMonetaryGuidanceEligible,
        reasonCodes: row.reasonCodes,
      }
      : null,
    pilotSurface: surface
      ? {
        surfaceId: surface.surfaceId,
        verified: surface.verified + (preparationAccepted ? 1 : 0),
        denominator: surface.denominator,
        fullyCurrent: surface.fullyCurrent,
      }
      : null,
    validatorErrors: preparation?.reasonCodes || applied.errors,
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const context = await loadPilotContext();
  const result = await runIsolatedPilot(context);
  process.stdout.write(JSON.stringify(result, null, 2) + "\n");
  process.stdout.write("\nISOLATED REPLAY. Authoritative credit: NONE.\n");
}
