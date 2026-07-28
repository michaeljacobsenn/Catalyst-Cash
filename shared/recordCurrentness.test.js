import { describe, expect, it } from "vitest";

import {
  signCatalogEnvelope,
  verifyCatalogEnvelopeSignature,
} from "./catalogEnvelopeSignature.js";
import {
  DECISION_SECTION_SURFACES,
  getDecisionSectionAuthorizationFailure,
  hashCatalogValue,
  isDecisionSectionReleaseAuthorized,
  validateRecordCurrentnessEnvelopeBinding,
  validateRecordCurrentnessPayload,
} from "./recordCurrentness.js";

const NOW = new Date("2026-07-28T12:00:00.000Z");
const HASH_A = "a".repeat(64);
const HASH_B = "b".repeat(64);
const HASH_C = "c".repeat(64);

function toBase64Url(bytes) {
  return Buffer.from(bytes).toString("base64url");
}

async function verifiedEnvelope(payload) {
  const pair = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  );
  const keyId = "test-record-currentness";
  const signed = await signCatalogEnvelope(payload, {
    keyId,
    privateKeyPkcs8: toBase64Url(
      await crypto.subtle.exportKey("pkcs8", pair.privateKey),
    ),
  });
  const result = await verifyCatalogEnvelopeSignature(signed, {
    pinnedKeys: {
      [keyId]: toBase64Url(
        await crypto.subtle.exportKey("spki", pair.publicKey),
      ),
    },
  });
  if (!result.valid) throw new Error(result.reason);
  return signed;
}

function payloadSections() {
  return Object.fromEntries(Object.keys(DECISION_SECTION_SURFACES).map((payloadKey, index) => [
    payloadKey,
    { payloadKey, version: index + 1 },
  ]));
}

async function currentnessFor(payloads) {
  const sections = [];
  for (const payloadKey of Object.keys(DECISION_SECTION_SURFACES).sort()) {
    const descriptors = DECISION_SECTION_SURFACES[payloadKey];
    const surfaceStates = descriptors.map((descriptor, index) => {
      const external = descriptor.maintenanceClass === "EXTERNAL_RECORD";
      return {
        surfaceId: descriptor.surfaceId,
        maintenanceClass: descriptor.maintenanceClass,
        current: true,
        verifiedRecords: external ? 1 : 0,
        recordDenominator: external ? 1 : 0,
        evidenceHash: index % 2 === 0 ? HASH_A : HASH_B,
      };
    });
    const recordDenominator = surfaceStates.reduce(
      (sum, state) => sum + state.recordDenominator,
      0,
    );
    const receiptBackedRecordCount = surfaceStates.reduce(
      (sum, state) => sum + state.verifiedRecords,
      0,
    );
    sections.push({
      payloadKey,
      payloadPresent: true,
      payloadValueHash: await hashCatalogValue(payloads[payloadKey]),
      surfaceStates,
      recordDenominator,
      receiptBackedRecordCount,
      withheldRecordCount: recordDenominator - receiptBackedRecordCount,
      current: true,
    });
  }
  return {
    schemaVersion: 1,
    type: "catalog-record-currentness",
    recordMetricVersion: "catalog-external-records-v2",
    releaseId: "catalog-record-currentness-test",
    appSnapshotCommit: "d".repeat(40),
    generatedAt: "2026-07-28T11:00:00.000Z",
    expiresAt: "2026-07-29T11:00:00.000Z",
    recordContractHash: HASH_A,
    evidenceRowsHash: HASH_B,
    nonExternalMaintenanceContractHash: HASH_C,
    sections,
  };
}

describe("signed record-currentness authorization", () => {
  it("validates complete exact section and surface closure", async () => {
    const payloads = payloadSections();
    const currentness = await currentnessFor(payloads);
    expect(validateRecordCurrentnessPayload(currentness, { now: NOW })).toEqual([]);
    expect(currentness.sections.map((section) => section.payloadKey))
      .toEqual(Object.keys(DECISION_SECTION_SURFACES).sort());
  });

  it("authorizes only the exact child of a cryptographically verified envelope", async () => {
    const payloads = payloadSections();
    const currentness = await currentnessFor(payloads);
    const envelope = await verifiedEnvelope({
      ...payloads,
      RECORD_CURRENTNESS: currentness,
    });
    expect(await isDecisionSectionReleaseAuthorized(
      envelope,
      "REWARDS_CATALOG",
      { now: NOW },
    )).toBe(true);
    expect(await getDecisionSectionAuthorizationFailure(
      envelope,
      "REWARDS_CATALOG",
      { now: NOW },
    )).toBeNull();
  });

  it("rejects a signed payload whose exact section value differs from the authorization hash", async () => {
    const payloads = payloadSections();
    const currentness = await currentnessFor(payloads);
    const envelope = await verifiedEnvelope({
      ...payloads,
      REWARDS_CATALOG: { payloadKey: "REWARDS_CATALOG", version: 999 },
      RECORD_CURRENTNESS: currentness,
    });
    expect(await getDecisionSectionAuthorizationFailure(
      envelope,
      "REWARDS_CATALOG",
      { now: NOW },
    )).toBe("decision_section_payload_hash_mismatch");
  });

  it("withholds a section when any governing surface has evidence debt", async () => {
    const payloads = payloadSections();
    const currentness = await currentnessFor(payloads);
    const section = currentness.sections.find((row) => row.payloadKey === "REWARDS_CATALOG");
    section.surfaceStates[1] = {
      ...section.surfaceStates[1],
      current: false,
      verifiedRecords: 0,
      evidenceHash: null,
    };
    section.receiptBackedRecordCount -= 1;
    section.withheldRecordCount += 1;
    section.current = false;
    const envelope = await verifiedEnvelope({
      ...payloads,
      RECORD_CURRENTNESS: currentness,
    });
    expect(validateRecordCurrentnessPayload(currentness, { now: NOW })).toEqual([]);
    expect(await getDecisionSectionAuthorizationFailure(
      envelope,
      "REWARDS_CATALOG",
      { now: NOW },
    )).toBe("decision_section_not_current");
  });

  it("rejects expired authorization independently from transport signature freshness", async () => {
    const payloads = payloadSections();
    const currentness = await currentnessFor(payloads);
    const envelope = await verifiedEnvelope({
      ...payloads,
      RECORD_CURRENTNESS: currentness,
    });
    expect(await getDecisionSectionAuthorizationFailure(
      envelope,
      "PUBLIC_OFFERS",
      { now: new Date("2026-07-29T11:00:00.000Z") },
    )).toBe("record_currentness_expired");
    expect(await getDecisionSectionAuthorizationFailure(
      envelope,
      "PUBLIC_OFFERS",
      { now: new Date("2026-07-29T11:00:00.001Z") },
    )).toBe("record_currentness_expired");
  });

  it("rejects missing decision-section closure and non-external record inflation", async () => {
    const payloads = payloadSections();
    const currentness = await currentnessFor(payloads);
    currentness.sections.pop();
    expect(validateRecordCurrentnessPayload(currentness, { now: NOW }))
      .toContain("record_currentness_section_closure_invalid");

    const full = await currentnessFor(payloads);
    const deterministic = full.sections.find((row) =>
      row.payloadKey === "MERCHANT_IDENTITY_RULES");
    deterministic.surfaceStates[0].recordDenominator = 1;
    deterministic.surfaceStates[0].verifiedRecords = 1;
    deterministic.recordDenominator = 1;
    deterministic.receiptBackedRecordCount = 1;
    expect(validateRecordCurrentnessPayload(full, { now: NOW })).toContain(
      "record_currentness_section:MERCHANT_IDENTITY_RULES:non_external_record_counts_forbidden:MERCHANT_IDENTITY_RULES",
    );
  });

  it("validates every decision child before a Worker may sign the envelope", async () => {
    const payloads = payloadSections();
    const currentness = await currentnessFor(payloads);
    expect(await validateRecordCurrentnessEnvelopeBinding({
      ...payloads,
      RECORD_CURRENTNESS: currentness,
    }, { now: NOW })).toEqual([]);

    const missing = { ...payloads, RECORD_CURRENTNESS: currentness };
    delete missing.PUBLIC_OFFERS;
    expect(await validateRecordCurrentnessEnvelopeBinding(missing, { now: NOW }))
      .toContain("record_currentness_envelope:PUBLIC_OFFERS:presence_mismatch");

    const changed = {
      ...payloads,
      PUBLIC_OFFERS: { payloadKey: "PUBLIC_OFFERS", version: 999 },
      RECORD_CURRENTNESS: currentness,
    };
    expect(await validateRecordCurrentnessEnvelopeBinding(changed, { now: NOW }))
      .toContain("record_currentness_envelope:PUBLIC_OFFERS:payload_hash_mismatch");
  });

  it("forbids signing a present decision payload whose governing evidence is not current", async () => {
    const payloads = payloadSections();
    const currentness = await currentnessFor(payloads);
    const section = currentness.sections.find((row) => row.payloadKey === "PUBLIC_OFFERS");
    section.surfaceStates[0] = {
      ...section.surfaceStates[0],
      current: false,
      verifiedRecords: 0,
      evidenceHash: null,
    };
    section.receiptBackedRecordCount = 0;
    section.withheldRecordCount = 1;
    section.current = false;
    expect(await validateRecordCurrentnessEnvelopeBinding({
      ...payloads,
      RECORD_CURRENTNESS: currentness,
    }, { now: NOW })).toContain(
      "record_currentness_envelope:PUBLIC_OFFERS:uncurrent_payload_forbidden",
    );
  });

  it("does not trust an unsigned object even when every embedded count says current", async () => {
    const payloads = payloadSections();
    const currentness = await currentnessFor(payloads);
    expect(await getDecisionSectionAuthorizationFailure(
      { ...payloads, RECORD_CURRENTNESS: currentness },
      "PUBLIC_OFFERS",
      { now: NOW },
    )).toBe("catalog_envelope_not_verified");
  });
});
