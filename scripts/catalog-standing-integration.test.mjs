import fs from "node:fs";
import path from "node:path";
import { beforeAll, afterAll, afterEach, describe, expect, it } from "vitest";
import { signCatalogEnvelope } from "../shared/catalogEnvelopeSignature.js";
import { sha256Bytes, sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";
import { validateStandingMandate, STANDING_POLICY_ID } from "./catalog-standing-policy.mjs";
import { loadProtectedStandingAuthority, STANDING_RELEASE_CONFIG } from "./catalog-standing-release.mjs";
import { versionedClassPolicies } from "./catalog-maintenance-authority-modes.mjs";
import { buildNonExternalMaintenanceContract, evaluateNonExternalMaintenance } from "./catalog-non-external-maintenance.mjs";
import { buildNonExternalMaintenanceTargetSet, describeNonExternalMaintenanceProofRequirements,
  buildNonExternalMaintenanceAssertionBridge, serializeNonExternalMaintenanceProofBridge } from "./catalog-non-external-maintenance-proof.mjs";
import { ASSERTION_PRODUCERS, buildProducedProofDocuments } from "./maintenance-proof-producers.mjs";
import { deriveTestBindings, executionInputs, runBoundTests } from "./maintenance-binding-registry.mjs";

const ROOT = process.cwd();
const NOW = "2026-09-08T12:00:00.000Z";
const LATER = "2026-09-09T12:00:00.000Z";
const HASH = "a".repeat(64);
const originals = { readFileSync: fs.readFileSync, realpathSync: fs.realpathSync, statSync: fs.statSync };
const read = fs.readFileSync.bind(fs);
let policy, targetSet, requirements, capability, protectedConfig, context, authority;
let originalConfig;
const virtual = new Map();
function config(value) { virtual.set(path.join(ROOT, STANDING_RELEASE_CONFIG), JSON.stringify(value)); }
function makeDocuments(assertions = ["ADOPTED_BASELINE_INTEGRITY", "SCHEDULED_MACHINE_EVALUATION"]) {
  return assertions.map((assertion) => {
    const requirement = requirements.find((row) => row.surfaceId === "ISSUER_CARD_PICKER" && row.assertion === assertion);
    const outcome = ASSERTION_PRODUCERS[assertion]({ ...context, target: { ...context.target, ...requirement } });
    expect(outcome.status, outcome.reason || outcome.summary).toBe("PRODUCED");
    const [proof] = buildProducedProofDocuments({ coverage: { observedAt: NOW, targetSetHash: requirement.targetSetHash,
      assertions: [{ ...requirement, ...outcome, requiresHumanAttribution: false }] }, observedAt: NOW });
    return Buffer.from(JSON.stringify({ schemaVersion: 1,
      type: "catalog-non-external-maintenance-assertion-proof",
      surfaceId: requirement.surfaceId, maintenanceClass: requirement.maintenanceClass,
      policyId: requirement.policyId, gateContractHash: requirement.gateContractHash,
      targetKind: requirement.targetKind, maintainedValueHash: requirement.maintainedValueHash,
      assertion, decision: "PASS", observedAt: NOW, reviewer: null, approval: null,
      evidence: { mediaType: "application/json", body: JSON.stringify(proof.body, null, 2) + "\n" },
    }, null, 2) + "\n");
  });
}
function bridge(proofDocuments = makeDocuments()) {
  return buildNonExternalMaintenanceAssertionBridge({ targetSet, generatedAt: NOW, proofDocuments });
}
function evaluate(receipts, asOf = NOW) {
  return evaluateNonExternalMaintenance({ root: ROOT, policy, receipts, asOf });
}

beforeAll(async () => {
  const realpath = fs.realpathSync.bind(fs);
  const stat = fs.statSync.bind(fs);
  // Only the protected release files are synthetic. Catalog, producer, census,
  // bound test execution, bridge and evaluator read the actual checkout.
  fs.realpathSync = (file, ...args) =>
    virtual.has(String(file)) ? String(file) : realpath(file, ...args);
  fs.statSync = (file, ...args) =>
    virtual.has(String(file)) ? { isFile: () => true } : stat(file, ...args);
  fs.readFileSync = (file, encoding) => {
    const value = virtual.get(String(file));
    return value === undefined ? read(file, encoding) : encoding ? value : Buffer.from(value);
  };
  policy = JSON.parse(read(path.join(ROOT, "catalog/non-external-maintenance-policies.json"), "utf8"));
  policy.schemaVersion = 2;
  policy.contractVersion = "synthetic-standing-v2";
  policy.classPolicies = versionedClassPolicies(policy.classPolicies);
  for (const row of policy.surfaces) {
    const classPolicy = policy.classPolicies[row.maintenanceClass];
    row.policyId = classPolicy.policyId;
    if (!classPolicy.reviewerApproverRequired) row.reviewerRole = row.approverRole = null;
  }
  const contract = buildNonExternalMaintenanceContract({ root: ROOT, policy });
  expect(contract.errors).toEqual([]);
  const initial = buildNonExternalMaintenanceTargetSet({ root: ROOT, policyContract: contract, policy });
  requirements = describeNonExternalMaintenanceProofRequirements(initial);
  const target = requirements.find((row) => row.surfaceId === "ISSUER_CARD_PICKER");
  const candidate = { schemaVersion: 1, type: "catalog-standing-maintenance-mandate",
    version: 1, status: "INACTIVE", policyId: STANDING_POLICY_ID,
    permittedTransformations: ["UNCHANGED_BASELINE_EVALUATION"],
    baselines: [{ surfaceId: target.surfaceId, maintenanceClass: target.maintenanceClass,
      maintainedValueHash: target.maintainedValueHash, gateContractHash: target.gateContractHash,
      artifactHash: target.standingArtifactHash }],
    sourceAuthorityHash: HASH, parserSetHash: HASH, rollbackPolicyHash: HASH, destinations: [],
    limits: { requestsPerRun: 40, requestsPerDay: 200, requestsPerMonth: 6000, concurrency: 2,
      hostIntervalMs: 2000, requestTimeoutMs: 15000, sourceDeadlineMs: 45000, retries: 3, paidExecutionCents: 0 } };
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const keyId = "synthetic-standing-integration";
  authority = await signCatalogEnvelope({ schemaVersion: 1, type: "catalog-owner-policy-adoption",
    mandateHash: validateStandingMandate(candidate), mandateVersion: 1, revision: 1,
    ownerId: "synthetic-fixture-owner", adoptedAt: "2026-09-01T00:00:00.000Z",
    validUntil: LATER, revoked: false }, { keyId,
    privateKeyPkcs8: Buffer.from(await crypto.subtle.exportKey("pkcs8", pair.privateKey)).toString("base64url") });
  protectedConfig = { schemaVersion: 1, status: "ADOPTED",
    pinnedKeys: { [keyId]: Buffer.from(await crypto.subtle.exportKey("spki", pair.publicKey)).toString("base64url") },
    currentAuthorityHash: sha256Canonical(authority),
    mandatePath: "shared/synthetic-standing-mandate.json", adoptionPath: "shared/synthetic-standing-adoption.json" };
  virtual.set(path.join(ROOT, protectedConfig.mandatePath), JSON.stringify(candidate));
  virtual.set(path.join(ROOT, protectedConfig.adoptionPath), JSON.stringify(authority));
  config(protectedConfig);
  originalConfig = JSON.stringify(protectedConfig);
  capability = await loadProtectedStandingAuthority({ root: ROOT, now: NOW });
  targetSet = buildNonExternalMaintenanceTargetSet({ root: ROOT, policyContract: contract, policy, standingAuthority: capability });
  requirements = describeNonExternalMaintenanceProofRequirements(targetSet);
  const origins = ["catalog/sections/issuer-card-picker.json", "src/modules/issuerCardPickerCatalog.js"];
  const binding = deriveTestBindings({ root: ROOT, surfaceId: "ISSUER_CARD_PICKER", origins });
  const before = executionInputs(ROOT, { origins, testFiles: binding.testFiles });
  const results = runBoundTests({ root: ROOT, testFiles: binding.testFiles });
  const after = executionInputs(ROOT, { origins, testFiles: binding.testFiles });
  const relativePath = "catalog/sections/issuer-card-picker.json";
  context = { root: ROOT, standingAuthority: capability, observedAt: NOW,
    target: { ...target, fileBindings: [{ relativePath, bytesHash: sha256Bytes(read(path.join(ROOT, relativePath))) }] },
    testBinding: binding, testResults: results, inputSetHash: before.hash,
    inputSetHashAfterRun: after.hash, inputClosure: before };
}, 300_000);
afterEach(() => config(JSON.parse(originalConfig)));
afterAll(() => Object.assign(fs, originals));

describe("standing producer to bridge to evaluator", () => {
  it("validates only real picker assertions, without receipts or unrelated fake proofs", () => {
    const observed = bridge();
    const report = evaluate(observed);
    expect(report.verifiedAssertionObservations).toHaveLength(2);
    expect(report.currentSurfaceCount).toBe(0);
    expect(report.surfaceCount).toBe(22);
    expect(() => serializeNonExternalMaintenanceProofBridge(observed)).toThrow("not a receipt bundle");
    const doc = JSON.parse(makeDocuments()[0]);
    const evidence = JSON.parse(doc.evidence.body);
    expect(evidence.ownerAdoptedAt).toBe("2026-09-01T00:00:00.000Z");
    expect(doc.observedAt).toBe(NOW);
    expect(evidence).not.toHaveProperty("sourceVerifiedAt");
  });
  it("blocks missing protected configuration even when a proof carries authority claims", async () => {
    const docs = makeDocuments();
    config({ ...protectedConfig, status: "INACTIVE" });
    await expect(loadProtectedStandingAuthority({ root: ROOT, now: NOW })).rejects.toThrow("CONFIGURATION_MISSING");
    expect(() => bridge(docs)).toThrow("CONFIGURATION_MISSING");
  });
  it("rejects revocation after generation at actual evaluator consumption", () => {
    const observed = bridge();
    config({ ...protectedConfig, currentAuthorityHash: "b".repeat(64) });
    const report = evaluate(observed);
    expect(report.verifiedAssertionObservations).toEqual([]);
    expect(report.currentSurfaceCount).toBe(0);
    expect(report.surfaces[0].errors).toContain("UNTRUSTED_MAINTENANCE_PROOF_PACKAGE");
  });
  it("rejects expired authority at consumption", () => {
    expect(evaluate(bridge(), LATER).verifiedAssertionObservations).toEqual([]);
  });
  it("refuses changed baseline and forged capability in the real producer", () => {
    const target = { ...context.target, assertion: "ADOPTED_BASELINE_INTEGRITY" };
    expect(ASSERTION_PRODUCERS.ADOPTED_BASELINE_INTEGRITY({ ...context,
      target: { ...target, maintainedValueHash: HASH } }).status).toBe("BLOCKED");
    expect(ASSERTION_PRODUCERS.ADOPTED_BASELINE_INTEGRITY({ ...context,
      target, standingAuthority: { ...capability } }).status).toBe("BLOCKED");
  });
  it("rejects self-hashed forged authority fields and old-policy proof documents", () => {
    for (const mode of ["authority", "old-policy"]) {
      const doc = JSON.parse(makeDocuments()[0]);
      if (mode === "authority") {
        const body = JSON.parse(doc.evidence.body);
        body.authorityHash = HASH;
        delete body.artifactHash;
        doc.evidence.body = JSON.stringify({ ...body, artifactHash: sha256Canonical(body) }, null, 2) + "\n";
      } else doc.policyId = "editorial-business-approval-v1";
      expect(() => bridge([Buffer.from(JSON.stringify(doc, null, 2) + "\n")])).toThrow();
    }
  });
  it("assigns asset byte checks to machines and source/identity decisions to the mandate", () => {
    expect(requirements.filter((row) => row.maintenanceClass === "ASSET" && row.assertion === "ASSET_BYTE_HASH")
      .every((row) => row.authorityMode === "MACHINE" && !row.reviewerApproverRequired)).toBe(true);
    expect(requirements.filter((row) => row.maintenanceClass === "ASSET" && row.assertion === "ASSET_IDENTITY")
      .every((row) => row.authorityMode === "STANDING_MANDATE")).toBe(true);
  });
});
