import { beforeAll, describe, expect, it } from "vitest";
import { signCatalogEnvelope } from "../shared/catalogEnvelopeSignature.js";
import { sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";
import { STANDING_POLICY_ID, validateStandingMandate, resolveStandingMandate,
  requireStandingBaseline } from "./catalog-standing-policy.mjs";

const NOW = "2026-09-08T12:00:00.000Z";
const HASH = "a".repeat(64);
let signing;
let pinnedKeys;
beforeAll(async () => {
  // Ephemeral fixture authority; no operational key or owner identity.
  const keys = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" },
    true, ["sign", "verify"]);
  signing = { keyId: "synthetic-owner-fixture",
    privateKeyPkcs8: Buffer.from(await crypto.subtle.exportKey("pkcs8", keys.privateKey)).toString("base64url") };
  pinnedKeys = { [signing.keyId]: Buffer.from(
    await crypto.subtle.exportKey("spki", keys.publicKey)).toString("base64url") };
});
function candidate() {
  return { schemaVersion: 1, type: "catalog-standing-maintenance-mandate",
    version: 1, status: "INACTIVE", policyId: STANDING_POLICY_ID,
    baselines: [{ surfaceId: "ISSUER_CARD_PICKER", maintenanceClass: "EDITORIAL_OR_BUSINESS",
      maintainedValueHash: HASH, gateContractHash: HASH, artifactHash: HASH }],
    sourceAuthorityHash: HASH, parserSetHash: HASH, destinations: [],
    rollbackPolicyHash: HASH, permittedTransformations: ["UNCHANGED_BASELINE_EVALUATION"],
    limits: { requestsPerRun: 40, requestsPerDay: 200, requestsPerMonth: 6000,
      concurrency: 2, hostIntervalMs: 2000, requestTimeoutMs: 15000,
      sourceDeadlineMs: 45000, retries: 3, paidExecutionCents: 0 } };
}
async function fixture(change = {}) {
  const mandate = candidate();
  const authority = await signCatalogEnvelope({
    schemaVersion: 1, type: "catalog-owner-policy-adoption",
    mandateHash: validateStandingMandate(mandate), mandateVersion: 1, revision: 1,
    ownerId: "synthetic-fixture-owner", adoptedAt: "2026-09-08T00:00:00.000Z",
    validUntil: "2026-10-08T00:00:00.000Z", revoked: false, ...change,
  }, signing);
  return { candidate: mandate, authority, pinnedKeys,
    expectedAuthorityHash: sha256Canonical(authority), now: NOW };
}
function baselineRequest(capability, input) {
  return { capability, expectedAuthorityHash: input.expectedAuthorityHash,
    ...input.candidate.baselines[0], now: NOW };
}
describe("standing owner policy authority", () => {
  it("accepts exact synthetic signed adoption without changing candidate or adoption time", async () => {
    const input = await fixture();
    const capability = await resolveStandingMandate(input);
    expect(requireStandingBaseline(baselineRequest(capability, input))).toEqual(input.candidate.baselines[0]);
    expect(input.candidate.status).toBe("INACTIVE");
    expect(capability.adoptedAt).toBe(input.authority.adoptedAt);
  });
  it("does not accept a JSON capability or candidate as authority", async () => {
    const input = await fixture();
    const capability = await resolveStandingMandate(input);
    expect(() => requireStandingBaseline(baselineRequest({ ...capability }, input)))
      .toThrow("AUTHORITY_NOT_CURRENT");
    await expect(resolveStandingMandate({ ...input, authority: input.candidate }))
      .rejects.toThrow("AUTHORITY_BINDING");
  });
  it.each([
    ["revoked", { revoked: true }],
    ["expired", { validUntil: NOW }],
    ["future", { adoptedAt: "2026-09-09T00:00:00.000Z" }],
    ["wrong version", { mandateVersion: 2 }],
    ["wrong hash", { mandateHash: "b".repeat(64) }],
    ["wrong purpose", { type: "catalog-data-release" }],
  ])("rejects %s even with a valid signature", async (_, change) => {
    await expect(resolveStandingMandate(await fixture(change))).rejects.toThrow("AUTHORITY_BINDING");
  });
  it("rejects unsigned, tampered and unpinned authority", async () => {
    const input = await fixture();
    await expect(resolveStandingMandate({ ...input, pinnedKeys: {} })).rejects.toThrow("AUTHORITY_SIGNATURE");
    const tampered = { ...input.authority, ownerId: "synthetic-other" };
    await expect(resolveStandingMandate({ ...input, authority: tampered,
      expectedAuthorityHash: sha256Canonical(tampered) })).rejects.toThrow("AUTHORITY_SIGNATURE");
    const unsigned = { ...input.authority, signature: null };
    await expect(resolveStandingMandate({ ...input, authority: unsigned,
      expectedAuthorityHash: sha256Canonical(unsigned) })).rejects.toThrow("AUTHORITY_SIGNATURE");
  });
  it("rejects an old signed state when protected release authority advances", async () => {
    const input = await fixture();
    const capability = await resolveStandingMandate(input);
    await expect(resolveStandingMandate({ ...input, expectedAuthorityHash: "b".repeat(64) }))
      .rejects.toThrow("AUTHORITY_BINDING");
    expect(() => requireStandingBaseline({ ...baselineRequest(capability, input),
      expectedAuthorityHash: "b".repeat(64) })).toThrow("AUTHORITY_NOT_CURRENT");
  });
  it.each(["artifactHash", "maintainedValueHash", "gateContractHash", "surfaceId",
    "maintenanceClass"])("refuses changed %s without adopting a new baseline", async (key) => {
    const input = await fixture();
    const capability = await resolveStandingMandate(input);
    expect(() => requireStandingBaseline({ ...baselineRequest(capability, input),
      [key]: "b".repeat(64) })).toThrow("BASELINE_CHANGED_OR_ABSENT");
  });
  it("does not retain mutable caller-owned authority or baseline objects", async () => {
    const input = await fixture();
    const capability = await resolveStandingMandate(input);
    const request = baselineRequest(capability, input);
    input.candidate.baselines[0].artifactHash = "b".repeat(64);
    input.authority.validUntil = "2099-01-01T00:00:00.000Z";
    expect(requireStandingBaseline(request).artifactHash).toBe(HASH);
    expect(() => requireStandingBaseline({ ...request, now: "2026-10-08T00:00:00.000Z" }))
      .toThrow("AUTHORITY_NOT_CURRENT");
  });
  it("refuses operational flags, duplicate baselines and paid execution in candidate schema", () => {
    const active = candidate(); active.status = "ACTIVE";
    expect(() => validateStandingMandate(active)).toThrow("MANDATE_SCHEMA");
    const duplicate = candidate(); duplicate.baselines.push({ ...duplicate.baselines[0] });
    expect(() => validateStandingMandate(duplicate)).toThrow("BASELINE_BINDING");
    const paid = candidate(); paid.limits.paidExecutionCents = 1;
    expect(() => validateStandingMandate(paid)).toThrow("LIMITS");
    const expanded = candidate(); expanded.permittedTransformations.push("PUBLISH");
    expect(() => validateStandingMandate(expanded)).toThrow("TRANSFORMATIONS");
    const invented = candidate(); invented.ownerId = "synthetic-fixture-owner";
    expect(() => validateStandingMandate(invented)).toThrow("MANDATE_SCHEMA");
  });
});
