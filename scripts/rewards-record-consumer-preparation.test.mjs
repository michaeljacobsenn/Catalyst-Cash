import { afterEach, describe, expect, it, vi } from "vitest";
import { webcrypto } from "node:crypto";
import fs from "node:fs";
import zlib from "node:zlib";
import {
  projectRewardsConsumerReceipt,
  prepareRewardsConsumerPackage,
} from "./rewards-record-consumer-preparation.mjs";
import {
  buildNativeRewardsBridgeCandidate, intakeAuthenticatedNativeRewardsRelease,
  compileAuthenticatedNativeRewardsConsumerReceipt, reconcileNativeRewardsBindings,
  resolveCompiledNativeRecordBindings,
} from "./rewards-native-record-consumer-compiler.mjs";
import { buildTypedRecordProofPolicy } from "./catalog-typed-record-adapters.mjs";
import { buildCatalogRecordWatchPackage } from "./catalog-record-watch-manifest.mjs";
import {
  buildCatalogRecordReceiptBridgeBundle,
  serializeCatalogRecordReceiptBridge,
  validateCatalogRecordReceiptBridgeBundle,
} from "./catalog-record-receipt-bridge.mjs";
import { buildRewardsEvidenceTargets, stableHash } from "./catalog-rewards-evidence-audit.mjs";
import { sha256Bytes, sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";
import {
  getRewardsDecisionBindingFailure, isRewardsCatalogMutationAuthorized,
} from "../src/modules/rewardsCatalogTrust.js";
import {
  SUPPORTED_REWARDS_EVIDENCE_ALGORITHM_VERSION,
  getHomeRewardRuleEvidenceRuntime, getCardAnnualFeeEvidenceRuntime,
  validateRewardsEvidenceReceipt,
} from "../src/modules/rewardsEvidenceRuntime.js";
import {
  signCatalogEnvelope, verifyCatalogEnvelopeSignature, isVerifiedCatalogEnvelope,
} from "../shared/catalogEnvelopeSignature.js";
import {
  DECISION_SECTION_SURFACES, hashCatalogValue,
  isDecisionSectionReleaseAuthorized, getDecisionSectionAuthorizationFailure,
} from "../shared/recordCurrentness.js";
import {
  grantDecisionSectionRuntimeAuthorization,
  revokeAllDecisionSectionRuntimeAuthorizations,
} from "../shared/recordCurrentnessRuntime.js";
import {
  loadAcceptedNativeRewardsExtractor, prepareNativeRewardsSourceAssociation,
} from "./rewards-native-extract-preparation.mjs";
import { injectOTACatalog, getHomeRewardRuleEvidence, getCardAnnualFeeEvidence } from "../src/modules/rewardsCatalog.js";

const NOW = "2026-09-12T11:09:20.408Z";
const OBSERVED = "2026-09-12T11:00:00.000Z";
const EXPIRES = "2026-09-13T11:00:00.000Z";
const CARD = "Alliant Cashback Visa Signature Credit Card";
const RECORD_ID = "rewards-card:alliant-cashback-visa-signature-credit-card";
const CONTRACT_HASH = "a".repeat(64), ADAPTER_HASH = "b".repeat(64);
const surface = JSON.parse(fs.readFileSync(new URL("../catalog/surface-contract.json", import.meta.url)))
  .surfaces.find((row) => row.id === "REWARDS_CATALOG");
const registrySurface = {
  sourcePolicy: { authority: "official-issuer-product-or-program-terms", minimumAuthoritativeSources: 1 },
};
const serialize = (value) => JSON.stringify(value, null, 2) + "\n";
const selfHash = (value, key) => ({ ...value, [key]: sha256Canonical(value) });
const RETAINED_LLBEAN_CAPTURE = new URL("./test-fixtures/retained-evidence/llbean-capture-9.json", import.meta.url);
const RETAINED_LLBEAN_ASSOCIATION = new URL("./test-fixtures/retained-evidence/llbean-current-association.json", import.meta.url);
const APPROVED_LEDGER_FIXTURE = new URL("./test-fixtures/approved-ledger-prefix-429.jsonl", import.meta.url);

// Every value, entity-labelled extract, owner event and key below is disposable
// synthetic evidence. It proves mechanics only and is never operational trust.
function fixture({ mutateBinding, omitHost = false, omitJudge = false } = {}) {
  const rules = {
    currency: "CASH", "catch-all": 2, annualFee: 0,
    source: "https://official.example/terms", lastReviewed: "2026-09-12",
  };
  const catalog = { [CARD]: rules };
  const record = { surfaceId: "REWARDS_CATALOG", recordId: RECORD_ID, value: { cardKey: CARD, ...rules }, tombstone: false };
  const policy = buildTypedRecordProofPolicy(record, { adapterContractHash: ADAPTER_HASH });
  const valueForPath = (fieldPath) => record.value[fieldPath.slice(1)];
  const lines = policy.requiredAssertions.map((assertion) =>
    assertion.fieldPath.slice(1) + ": " + valueForPath(assertion.fieldPath));
  const text = ["entity: " + RECORD_ID, ...lines].join("\n");
  const captureBytes = Buffer.from(JSON.stringify({ text, blocks: [], title: CARD }));
  const contentHash = sha256Bytes(text), captureHash = sha256Bytes(captureBytes);
  const sources = [{
    url: rules.source, finalUrl: rules.source, contentHash, captureHash,
    observedAt: OBSERVED, redirectHosts: ["official.example"],
  }];
  const binding = {
    schemaVersion: 2, adapterId: policy.adapterId, adapterContractHash: ADAPTER_HASH,
    surfaceId: record.surfaceId, recordId: RECORD_ID,
    recordValueHash: sha256Canonical(record.value), proofTargetHash: policy.proofTargetHash,
    observedAt: OBSERVED, expiresAt: EXPIRES, sourceAuthority: registrySurface.sourcePolicy.authority,
    sources,
    assertions: policy.requiredAssertions.map((assertion) => {
      const locator = assertion.fieldPath.slice(1) + ": " + valueForPath(assertion.fieldPath);
      return {
        entityKey: RECORD_ID, fieldPath: assertion.fieldPath, parser: "labelled-line-v1",
        proofUnit: assertion.proofUnit, valueHash: assertion.valueHash,
        sourceIndex: 0, sourceContentHash: contentHash, locator,
        locatorHash: sha256Canonical({ sourceContentHash: contentHash, locator }),
        valueType: assertion.type,
      };
    }).sort((left, right) => left.proofUnit.localeCompare(right.proofUnit)),
    officialHostAttestations: [{
      hostname: "official.example", reviewedBy: "catalog-independent-safety-net",
      approvedBy: "catalog-maintenance-judge", evidenceHash: contentHash,
    }],
  };
  mutateBinding?.(binding);
  const bindingCanonicalHash = sha256Canonical(binding);
  const host = selfHash({
    schemaVersion: 1, type: "catalog-official-host-attestation", surfaceId: record.surfaceId,
    recordId: RECORD_ID, hostname: "official.example",
    reviewedBy: "catalog-independent-safety-net", approvedBy: "catalog-maintenance-judge",
    sourceContentHash: contentHash, sourceCaptureHash: captureHash, bindingCanonicalHash,
    reviewedAt: "2026-09-12T11:01:00.000Z", approvedAt: "2026-09-12T11:02:00.000Z", decision: "APPROVED",
  }, "packetCanonicalHash");
  const ack = selfHash({
    schemaVersion: 1, type: "catalog-record-judge-ack", surfaceId: record.surfaceId, recordId: RECORD_ID,
    recordContractHash: CONTRACT_HASH, bindingCanonicalHash,
    captureHashes: [captureHash], extractHashes: [contentHash],
    hostAttestationPacketHashes: [host.packetCanonicalHash],
    judge: "catalog-maintenance-judge", decision: "APPROVED", approvedAt: "2026-09-12T11:03:00.000Z",
  }, "ackCanonicalHash");
  const bridge = buildCatalogRecordReceiptBridgeBundle(buildCatalogRecordWatchPackage({
    manifestId: "synthetic-rewards-consumer", generatedAt: NOW, recordContractHash: CONTRACT_HASH,
    artifacts: [
      { name: "receipt-bindings.json", kind: "RECORD_BINDINGS", bytes: Buffer.from(serialize([binding])) },
      { name: "host-attestations.json", kind: "HOST_ATTESTATIONS", bytes: Buffer.from(serialize(omitHost ? [] : [host])) },
      { name: "judge-acknowledgements.json", kind: "JUDGE_ACKNOWLEDGEMENTS", bytes: Buffer.from(serialize(omitJudge ? [] : [ack])) },
      { name: "captures/" + captureHash + ".bin", kind: "SOURCE_CAPTURE", bytes: captureBytes },
      { name: "extracts/" + contentHash + ".txt", kind: "SOURCE_EXTRACT", bytes: Buffer.from(text) },
    ],
  }));
  const target = buildRewardsEvidenceTargets({ REWARDS_CATALOG: catalog, PUBLIC_WELCOME_BONUSES: [] }).find((row) => row.cardName === CARD);
  const receipt = {
    schemaVersion: 2, algorithmVersion: "rewards-semantic-evidence-v5",
    generatedAt: NOW, freshnessSlaDays: 1, surfaceContractHash: stableHash(surface),
    rows: { [CARD]: {
      observedAt: OBSERVED, resolvedRow: rules,
      rowFactHash: stableHash({ cardName: CARD, inheritanceChain: [CARD], resolvedRow: rules }),
      claimSetHash: target.claimSetHash, sourcePolicyHash: target.sourcePolicyHash,
      contentHash, evidenceCaptureHash: captureHash, provedClaimIds: ["annual-fee", "rate:catch-all"],
    } },
  };
  return { receipt, catalog, receiptBridge: bridge, adapterContractHash: ADAPTER_HASH,
    recordContractHash: CONTRACT_HASH, registrySurface, surface, asOf: NOW };
}

afterEach(() => {
  revokeAllDecisionSectionRuntimeAuthorizations();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("rewards receipt bridge preparation; synthetic mechanics", () => {
  it("constructs the exact native six-collection package without authority", async () => {
    const collections = Object.fromEntries(["host-approvals.json", "host-attestations.json", "judge-acknowledgements.json",
      "official-host-approval-sets.json", "receipt-bindings.json", "transport-provenance-receipts.json"].map((name) => [name, []]));
    const input = { generatedAt: NOW, recordContractHash: CONTRACT_HASH, manifestId: "synthetic-native-construction",
      provenance: { sourceRegistryCanonicalHash: null, watcherRuntimePackageRootHash: null,
        officialHostRoleTrustStoreCanonicalHash: null, watcherTransportTrustStoreCanonicalHash: null }, collections };
    const bridge = buildNativeRewardsBridgeCandidate(input);
    expect(bridge.schemaVersion).toBe(4);
    expect(bridge.bindingCount).toBe(0);
    expect(bridge.artifacts).toHaveLength(6);
    const { bundleCanonicalHash, ...base } = bridge;
    expect(bundleCanonicalHash).toBe(sha256Canonical(base));
    expect(() => buildNativeRewardsBridgeCandidate({ ...input, provenance: { ...input.provenance, sourceRegistryCanonicalHash: CONTRACT_HASH } })).toThrow("provenance");
    expect(() => buildNativeRewardsBridgeCandidate({ ...input, collections: {} })).toThrow("inputs");
    expect(() => buildNativeRewardsBridgeCandidate({ ...input, contentArtifacts: [{ name: "captures/" + CONTRACT_HASH + ".bin", bytes: Buffer.from("wrong") }] })).toThrow("artifact");
    await expect(compileAuthenticatedNativeRewardsConsumerReceipt({ capability: bridge, asOf: NOW })).rejects.toThrow("authenticated");
    expect(() => resolveCompiledNativeRecordBindings({ type: "authenticated-native-rewards-preparation" }, NOW)).toThrow("authenticated");
    await expect(intakeAuthenticatedNativeRewardsRelease({ asOf: NOW, appSnapshotCommit: "f".repeat(40), ledger: null })).rejects.toThrow("real governed ledger");
  });
  it("reconciles rewards and rotating native bindings against the exact app plan", () => {
    const makeRecord = (surfaceId, recordId) => ({
      surfaceId, recordId, recordValueHash: sha256Canonical({ recordId }),
      adapterId: surfaceId === "REWARDS_CATALOG" ? "rewards-catalog-typed-record-v2" : "rotating-categories-typed-record-v2",
      adapterContractHash: ADAPTER_HASH, proofTargetHash: sha256Canonical({ recordId, proof: true }),
      sourceAuthority: "official-source", minimumAuthoritativeSources: 1, freshnessSlaDays: 1,
      requiredAssertions: [{ proofUnit: "record:/value", fieldPath: "/value", fieldPattern: "/value",
        role: "SOURCE_FACT", type: "string", valueHash: sha256Canonical(recordId) }],
    });
    const records = [
      makeRecord("REWARDS_CATALOG", "rewards-card:synthetic"),
      makeRecord("ROTATING_CATEGORIES", "rotating:synthetic:2026-Q3"),
    ];
    const bindings = records.map((record) => ({
      ...record, assertions: record.requiredAssertions, sources: [{ url: "https://official.example/terms" }],
      observedAt: OBSERVED, expiresAt: EXPIRES,
    }));
    const result = reconcileNativeRewardsBindings({ bindings, plan: { records }, asOf: NOW });
    expect(result.bindings.map((binding) => binding.surfaceId).sort()).toEqual([
      "REWARDS_CATALOG", "ROTATING_CATEGORIES",
    ]);
    expect(result.outcomes.every((row) => row.bindingPrepared)).toBe(true);
    const changed = structuredClone(bindings);
    changed[1].recordValueHash = "e".repeat(64);
    expect(reconcileNativeRewardsBindings({ bindings: changed, plan: { records }, asOf: NOW })
      .bindings.map((binding) => binding.surfaceId)).toEqual(["REWARDS_CATALOG"]);
    expect(reconcileNativeRewardsBindings({ bindings: [...bindings, structuredClone(bindings[1])],
      plan: { records }, asOf: NOW }).bindings.map((binding) => binding.surfaceId)).toEqual(["REWARDS_CATALOG"]);
  });
  it("derives native HTML from accepted retained bytes without inserting entity markers", async () => {
    const extractor = await loadAcceptedNativeRewardsExtractor();
    const capturePackage = JSON.parse(fs.readFileSync(RETAINED_LLBEAN_CAPTURE));
    // The full lane includes writers that exercise canonical catalog replacement.
    // Keep this retained replay tied to the exact accepted target/observation
    // pair instead of racing those intentional filesystem mutation tests.
    const { target, observation } = JSON.parse(fs.readFileSync(RETAINED_LLBEAN_ASSOCIATION));
    const input = { capturePackage, target, observation, extractor,
      ledgerBytes: fs.readFileSync(APPROVED_LEDGER_FIXTURE) };
    const first = prepareNativeRewardsSourceAssociation(input), second = prepareNativeRewardsSourceAssociation(input);
    expect(first).toEqual(second);
    const alternateObservation = structuredClone(observation);
    const normalizedBytes = zlib.gunzipSync(Buffer.from(observation.evidenceCapture.payload, "base64"));
    alternateObservation.evidenceCapture.payload = zlib.gzipSync(normalizedBytes, { level: 1 }).toString("base64");
    expect(alternateObservation.evidenceCapture.payload).not.toBe(observation.evidenceCapture.payload);
    expect(() => prepareNativeRewardsSourceAssociation({ ...input, observation: alternateObservation })).not.toThrow();
    expect(first.operationalAuthorization).toBe(false);
    expect(first.v5NormalizedTextHash).toBe(observation.contentHash);
    expect(first.nativeExtractHash).not.toBe(first.v5NormalizedTextHash);
    expect(Buffer.from(first.nativeExtractBase64, "base64").toString().includes("entity: rewards-card:")).toBe(false);
    const changed = structuredClone(capturePackage);
    changed.captures[0].bodyBase64 = Buffer.from("substituted").toString("base64");
    expect(() => prepareNativeRewardsSourceAssociation({ ...input, capturePackage: changed })).toThrow("bytes drift");
    expect(() => prepareNativeRewardsSourceAssociation({ ...input, observation: { ...observation, observedAt: "invalid" } })).toThrow("timestamp");
    expect(() => prepareNativeRewardsSourceAssociation({ ...input, target: { ...target, sourcePolicyHash: "e".repeat(64) } })).toThrow("association");
    expect(() => prepareNativeRewardsSourceAssociation({ ...input, ledgerBytes: Buffer.from("{}") })).toThrow("ledger incomplete");
    await expect(loadAcceptedNativeRewardsExtractor({ archiveBytes: Buffer.from("changed") })).rejects.toThrow("archive drift");
  });
  it("projects a validated typed binding with distinct typed/semantic targets", () => {
    const result = projectRewardsConsumerReceipt(fixture());
    expect(result.outcomes[0].runtimeBindingPrepared).toBe(true);
    const row = result.receipt.rows[CARD];
    expect(row.recordEvidenceBinding.proofTargetHash).toBe(row.rowFactHash);
    expect(result.outcomes[0].typedProofTargetHash).not.toBe(row.rowFactHash);
    expect(row.recordEvidenceBinding.recordValueHash).toBe(sha256Canonical({ cardKey: CARD, ...row.resolvedRow }));
  });
  it("does not populate a binding without a validated bridge", () => {
    const input = fixture();
    input.receiptBridge = null;
    input.receipt.rows[CARD].recordEvidenceBinding = { forged: true };
    const result = projectRewardsConsumerReceipt(input);
    expect(result.receipt.rows[CARD].recordEvidenceBinding).toBeUndefined();
    expect(result.outcomes[0].reasonCodes).toContain("VALIDATED_TYPED_BINDING_MISSING");
  });
  it("refuses a copied bridge capability and wrong record contract", () => {
    const input = fixture();
    expect(() => projectRewardsConsumerReceipt({ ...input, receiptBridge: structuredClone(input.receiptBridge) })).toThrow("validated");
    expect(() => projectRewardsConsumerReceipt({ ...input, recordContractHash: "e".repeat(64) })).toThrow("record contract");
  });
  it.each(["recordValueHash", "proofTargetHash", "adapterId"])("refuses changed typed %s", (field) => {
    const result = projectRewardsConsumerReceipt(fixture({ mutateBinding: (binding) => {
      binding[field] = field === "adapterId" ? "wrong-version" : "e".repeat(64);
    } }));
    expect(result.outcomes[0].runtimeBindingPrepared).toBe(false);
  });
  it.each(["source", "capture", "value", "future", "stale", "version", "claim-roster", "claim-hash", "policy-hash"])("refuses semantic %s substitution", (kind) => {
    const input = fixture(), row = input.receipt.rows[CARD];
    if (kind === "claim-roster") row.provedClaimIds = ["rate:made-up"];
    if (kind === "claim-hash") row.claimSetHash = "e".repeat(64);
    if (kind === "policy-hash") row.sourcePolicyHash = "e".repeat(64);
    if (kind === "source") row.resolvedRow.source = "https://wrong.example/terms";
    if (kind === "capture") row.evidenceCaptureHash = "e".repeat(64);
    if (kind === "value") row.resolvedRow["catch-all"] = 99;
    if (kind === "future") row.observedAt = "2026-09-13T12:00:00.000Z";
    if (kind === "stale") input.asOf = "2026-09-14T12:00:00.000Z";
    if (kind === "version") input.receipt.algorithmVersion = "rewards-semantic-evidence-v4";
    if (kind === "version") expect(() => projectRewardsConsumerReceipt(input)).toThrow("version");
    else expect(projectRewardsConsumerReceipt(input).outcomes[0].runtimeBindingPrepared).toBe(false);
  });
  it.each(["host", "judge", "self-approval", "wrong-product"])("refuses %s proof closure", (kind) => {
    expect(() => fixture({
      omitHost: kind === "host", omitJudge: kind === "judge",
      mutateBinding: (binding) => {
        if (kind === "self-approval") binding.officialHostAttestations[0].approvedBy = "catalog-independent-safety-net";
        if (kind === "wrong-product") binding.assertions[0].entityKey = "rewards-card:other-product";
      },
    })).toThrow();
  });
  it("refuses a substituted source artifact in a serialized bridge", () => {
    const bundle = serializeCatalogRecordReceiptBridge(fixture().receiptBridge);
    bundle.artifacts.find((artifact) => artifact.kind === "SOURCE_EXTRACT").bytesBase64 = Buffer.from("substituted").toString("base64");
    expect(() => validateCatalogRecordReceiptBridgeBundle(bundle)).toThrow();
  });
});

describe.skipIf(SUPPORTED_REWARDS_EVIDENCE_ALGORITHM_VERSION !== "rewards-semantic-evidence-v5")(
  "isolated consumer candidate; disposable synthetic authority only", () => {
    async function signed(payload) {
      const pair = await webcrypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
      const keyId = "synthetic-consumer-only";
      const envelope = await signCatalogEnvelope(payload, {
        keyId, privateKeyPkcs8: Buffer.from(await webcrypto.subtle.exportKey("pkcs8", pair.privateKey)).toString("base64url"),
        subtle: webcrypto.subtle,
      });
      const pinnedKeys = { [keyId]: Buffer.from(await webcrypto.subtle.exportKey("spki", pair.publicKey)).toString("base64url") };
      expect((await verifyCatalogEnvelopeSignature(envelope, { pinnedKeys, subtle: webcrypto.subtle })).valid).toBe(true);
      return { envelope, pinnedKeys };
    }
    function attachSyntheticNativeAssociation(receipt) {
      const row = receipt.rows[CARD], runtime = row.recordEvidenceBinding;
      const nativeBinding = {
        schemaVersion: 4, surfaceId: "REWARDS_CATALOG", recordId: runtime.recordId,
        recordValueHash: runtime.recordValueHash, proofTargetHash: CONTRACT_HASH,
        observedAt: row.observedAt,
        sources: [{ contentHash: row.contentHash, captureHash: row.evidenceCaptureHash }],
      };
      const collections = Object.fromEntries(["host-approvals.json", "host-attestations.json",
        "judge-acknowledgements.json", "official-host-approval-sets.json", "receipt-bindings.json",
        "transport-provenance-receipts.json"].map((name) => [
        name, name === "receipt-bindings.json" ? [nativeBinding] : [],
      ]));
      const bridge = buildNativeRewardsBridgeCandidate({
        generatedAt: NOW, recordContractHash: CONTRACT_HASH, manifestId: "synthetic-runtime-association",
        provenance: { sourceRegistryCanonicalHash: CONTRACT_HASH, watcherRuntimePackageRootHash: CONTRACT_HASH,
          officialHostRoleTrustStoreCanonicalHash: CONTRACT_HASH,
          watcherTransportTrustStoreCanonicalHash: CONTRACT_HASH },
        collections,
      });
      receipt.nativeRecordProofBridge = bridge;
      row.recordEvidenceProvenance = {
        type: "native-to-v5-derived-provenance", nativeBridgeHash: bridge.bundleCanonicalHash,
        semanticContentHash: row.contentHash, semanticCaptureHash: row.evidenceCaptureHash,
        nativeBindingHash: sha256Canonical(nativeBinding), nativeProofTargetHash: nativeBinding.proofTargetHash,
        runtimeBindingHash: sha256Canonical(runtime), nativeSource: nativeBinding.sources[0],
      };
      return receipt;
    }
    const projected = () => attachSyntheticNativeAssociation(projectRewardsConsumerReceipt(fixture()).receipt);
    function authorizeFixture() {
      expect(grantDecisionSectionRuntimeAuthorization({
        payloadKey: "REWARDS_CATALOG", releaseId: "synthetic-consumer-only",
        payloadValueHash: "a".repeat(64), expiresAt: EXPIRES,
      }, { now: new Date(NOW) })).toBe(true);
    }
    it("delivers cash rules and annual fee through actual injector and consumer entries", async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date(NOW));
      const input = fixture(), receipt = projected();
      const { envelope } = await signed({ REWARDS_CATALOG: input.catalog, REWARDS_EVIDENCE: receipt });
      expect(injectOTACatalog(envelope.REWARDS_CATALOG, null, null, envelope.REWARDS_EVIDENCE, envelope)).toBe(true);
      authorizeFixture(); // Deliberately synthetic section grant, not production currentness.
      expect(getHomeRewardRuleEvidence(CARD, new Date(NOW))).toMatchObject({ eligible: true, currency: "CASH" });
      expect(getCardAnnualFeeEvidence(CARD, new Date(NOW))).toMatchObject({ eligible: true, annualFee: 0 });
    });
    it("requires authenticated native proof for both decision-section surfaces", async () => {
      const { requiresAuthenticatedNativeRecordProof } = await import("./catalog-record-evidence.mjs");
      expect(requiresAuthenticatedNativeRecordProof("REWARDS_CATALOG")).toBe(true);
      expect(requiresAuthenticatedNativeRecordProof("ROTATING_CATEGORIES")).toBe(true);
      expect(requiresAuthenticatedNativeRecordProof("PUBLIC_WELCOME_BONUSES")).toBe(false);
    });
    it("rejects a typed app binding without authenticated native provenance but permits an unbound partial row", () => {
      const input = fixture();
      const unassociated = projectRewardsConsumerReceipt(input).receipt;
      expect(validateRewardsEvidenceReceipt(unassociated, input.catalog)).toBe(false);
      const partial = structuredClone(unassociated);
      delete partial.rows[CARD].recordEvidenceBinding;
      expect(validateRewardsEvidenceReceipt(partial, input.catalog)).toBe(true);
      expect(getRewardsDecisionBindingFailure(CARD, partial.rows[CARD], new Date(NOW))).not.toBeNull();
    });
    it("withholds absent/debt rows and the section when no grant exists", () => {
      const input = fixture(), receipt = projected();
      const common = { referenceDate: new Date(NOW), catalog: input.catalog, receipt,
        resolveCatalogCardKey: (key) => key, resolveCatalogRulesByKey: (key) => input.catalog[key],
        getRewardsDecisionBindingFailure, getCurrentRewardQuarter: () => "2026-Q3" };
      expect(getHomeRewardRuleEvidenceRuntime({ ...common, cardNameOrKey: CARD }).reason).toBe("record_currentness_not_authorized");
      authorizeFixture();
      expect(getHomeRewardRuleEvidenceRuntime({ ...common, cardNameOrKey: "Missing Debt Card" }).eligible).toBe(false);
      expect(getCardAnnualFeeEvidenceRuntime({ ...common, cardNameOrKey: "Missing Debt Card" }).eligible).toBe(false);
    });
    it.each(["value-hash", "wrong-product", "version", "stale", "future", "missing", "self-approval", "source"])(
      "consumer refuses %s binding", (kind) => {
        const row = projected().rows[CARD], binding = row.recordEvidenceBinding;
        if (kind === "value-hash") binding.recordValueHash = "e".repeat(64);
        if (kind === "wrong-product") binding.recordId = "rewards-card:wrong-product";
        if (kind === "version") binding.adapterId = "rewards-semantic-evidence-v4";
        if (kind === "stale") binding.expiresAt = "2026-09-12T11:01:00.000Z";
        if (kind === "future") binding.observedAt = row.observedAt = "2026-09-13T12:00:00.000Z";
        if (kind === "missing") delete row.recordEvidenceBinding;
        if (kind === "self-approval") binding.officialHostAttestations[0].approvedBy = binding.officialHostAttestations[0].reviewedBy;
        if (kind === "source") binding.sources[0].url = "https://wrong.example/terms";
        expect(getRewardsDecisionBindingFailure(CARD, row, new Date(NOW))).not.toBeNull();
      });
    it("rejects wrong receipt versions and changed catalog values", () => {
      const input = fixture(), receipt = projected();
      expect(validateRewardsEvidenceReceipt(receipt, input.catalog)).toBe(true);
      expect(validateRewardsEvidenceReceipt({ ...receipt, algorithmVersion: "rewards-semantic-evidence-v4" }, input.catalog)).toBe(false);
      input.catalog[CARD]["catch-all"] = 3;
      expect(validateRewardsEvidenceReceipt(receipt, input.catalog)).toBe(false);
    });
    it("rejects unsigned, unpinned, cloned and post-verification substituted children", async () => {
      const input = fixture(), receipt = projected();
      const payload = { REWARDS_CATALOG: input.catalog, REWARDS_EVIDENCE: receipt };
      expect(isRewardsCatalogMutationAuthorized(payload, { evidenceReceipt: receipt })).toBe(false);
      const { envelope, pinnedKeys } = await signed(payload);
      expect((await verifyCatalogEnvelopeSignature(structuredClone(envelope), { pinnedKeys: {} })).valid).toBe(false);
      expect(isRewardsCatalogMutationAuthorized(envelope, { evidenceReceipt: structuredClone(envelope.REWARDS_EVIDENCE) })).toBe(false);
      envelope.REWARDS_EVIDENCE.rows[CARD].resolvedRow.source = "https://substituted.example";
      expect(isVerifiedCatalogEnvelope(envelope)).toBe(false);
      expect((await verifyCatalogEnvelopeSignature(envelope, { pinnedKeys })).valid).toBe(false);
      expect(isRewardsCatalogMutationAuthorized(envelope, { evidenceReceipt: envelope.REWARDS_EVIDENCE })).toBe(false);
    });
    it("refuses absent, substituted and unrelated native child associations", async () => {
      const { validateNativeRewardsProofAssociation } = await import("../shared/catalogValueHash.js");
      const receipt = projected(), row = receipt.rows[CARD];
      const typed = fixture();
      const nativeBinding = { schemaVersion: 4, surfaceId: "REWARDS_CATALOG", recordId: RECORD_ID,
        recordValueHash: row.recordEvidenceBinding.recordValueHash,
        proofTargetHash: typed.receiptBridge.bindingSetHash, observedAt: OBSERVED,
        sources: [{ contentHash: "c".repeat(64), captureHash: "d".repeat(64) }] };
      const collections = Object.fromEntries(["host-approvals.json", "host-attestations.json", "judge-acknowledgements.json",
        "official-host-approval-sets.json", "receipt-bindings.json", "transport-provenance-receipts.json"].map((name) => [name, name === "receipt-bindings.json" ? [nativeBinding] : []]));
      const bridge = buildNativeRewardsBridgeCandidate({
        generatedAt: NOW, recordContractHash: CONTRACT_HASH, manifestId: "synthetic-native-association",
        provenance: { sourceRegistryCanonicalHash: CONTRACT_HASH, watcherRuntimePackageRootHash: CONTRACT_HASH,
          officialHostRoleTrustStoreCanonicalHash: CONTRACT_HASH, watcherTransportTrustStoreCanonicalHash: CONTRACT_HASH }, collections,
      });
      // This DTO has no authentic native signatures. Positive assertion below
      // tests child association only, never authenticated native intake.
      row.recordEvidenceProvenance = {
        type: "native-to-v5-derived-provenance", nativeBridgeHash: bridge.bundleCanonicalHash,
        semanticContentHash: row.contentHash, semanticCaptureHash: row.evidenceCaptureHash,
        nativeBindingHash: sha256Canonical(nativeBinding), nativeProofTargetHash: nativeBinding.proofTargetHash,
        runtimeBindingHash: sha256Canonical(row.recordEvidenceBinding),
        nativeSource: nativeBinding.sources[0],
      };
      expect(validateNativeRewardsProofAssociation(receipt, row)).toBe(false);
      receipt.nativeRecordProofBridge = bridge;
      expect(validateNativeRewardsProofAssociation(receipt, row)).toBe(true);
      expect(validateRewardsEvidenceReceipt(receipt, typed.catalog)).toBe(true);
      const originalExpiry = row.recordEvidenceBinding.expiresAt;
      row.recordEvidenceBinding.expiresAt = "2026-09-13T13:01:00.000Z";
      expect(validateRewardsEvidenceReceipt(receipt, typed.catalog)).toBe(false);
      row.recordEvidenceBinding.expiresAt = originalExpiry;
      const originalFinalUrl = row.recordEvidenceBinding.sources[0].finalUrl;
      row.recordEvidenceBinding.sources[0].finalUrl = "https://substituted.example/terms";
      expect(validateRewardsEvidenceReceipt(receipt, typed.catalog)).toBe(false);
      row.recordEvidenceBinding.sources[0].finalUrl = originalFinalUrl;
      expect(validateRewardsEvidenceReceipt(receipt, typed.catalog)).toBe(true);
      row.recordEvidenceProvenance.nativeBindingHash = "e".repeat(64);
      expect(validateRewardsEvidenceReceipt(receipt, typed.catalog)).toBe(false);
      row.recordEvidenceProvenance.nativeBindingHash = sha256Canonical(nativeBinding);
      receipt.nativeRecordProofBridge.artifacts[0].bytesBase64 = "substituted";
      expect(validateRewardsEvidenceReceipt(receipt, typed.catalog)).toBe(false);
    });
    it("qualifies synchronous record hashes against WebCrypto across padding/Unicode boundaries", async () => {
      const { hashCatalogValueSync } = await import("../shared/catalogValueHash.js");
      for (const value of [null, 2, "", { z: ["é", "😀"], a: true }, ...[1,55,56,63,64,65,128,1000].map((length) => "x".repeat(length))]) {
        expect(hashCatalogValueSync(value)).toBe(await hashCatalogValue(value, webcrypto.subtle));
      }
    });
    it("accurately withholds real partial coverage through existing currentness producer", async () => {
      const { buildCatalogRecordEvidence } = await import("./catalog-record-evidence.mjs");
      const { buildRecordCurrentnessPayload } = await import("./catalog-record-currentness-payload.mjs");
      const catalog = JSON.parse(fs.readFileSync(new URL("../public/data/catalog.json", import.meta.url)));
      const evidence = await buildCatalogRecordEvidence({ asOf: NOW });
      const currentness = await buildRecordCurrentnessPayload({
        catalog, evidence, releaseId: "synthetic-real-debt-check",
        appSnapshotCommit: "f".repeat(40), generatedAt: NOW,
      });
      const section = currentness.sections.find((row) => row.payloadKey === "REWARDS_CATALOG");
      expect(section.current).toBe(false);
      expect(section.recordDenominator).toBe(339);
      expect(section.receiptBackedRecordCount).toBe(0);
      expect(section.withheldRecordCount).toBe(339);
      const { envelope } = await signed({ REWARDS_CATALOG: catalog.REWARDS_CATALOG, RECORD_CURRENTNESS: currentness });
      expect(await getDecisionSectionAuthorizationFailure(envelope, "REWARDS_CATALOG", { now: new Date(NOW) })).toBe("decision_section_not_current");
      expect(await isDecisionSectionReleaseAuthorized(envelope, "REWARDS_CATALOG", { now: new Date(NOW) })).toBe(false);
      expect(currentness.sections.map((row) => row.payloadKey)).toEqual(Object.keys(DECISION_SECTION_SURFACES).sort());
    });
    it("prepares actual partial rows with zero fabricated bindings or owner attestations", async () => {
      const readDirectory = fs.readdirSync.bind(fs);
      vi.spyOn(fs, "readdirSync").mockImplementation((directory, ...args) => {
        const name = String(directory);
        if (name.endsWith("/release-evidence-package") || name.endsWith("/captures")) return [];
        return readDirectory(directory, ...args);
      });
      const packet = await prepareRewardsConsumerPackage({ asOf: NOW });
      expect(packet.partialSemanticRowCount).toBe(15);
      expect(packet.projectedBindingCount).toBe(0);
      expect(packet.operationalAuthorization).toBe(false);
      expect(packet.receipt.rows["Upgrade Cash Rewards Visa"]).toBeUndefined();
      expect(packet.prerequisiteRecords.filter((row) => row.semanticReceiptPresent)).toHaveLength(15);
      expect(packet.nativeSourceAssociations).toHaveLength(15);
      expect(packet.nativeSourceAssociations.every((row) => row.prepared === false)).toBe(true);
      expect(packet.nativeSourceAssociations.every(
        (row) => row.reason === "RETAINED_RELEASE_CAPTURE_MISSING",
      )).toBe(true);
    });
  },
);
