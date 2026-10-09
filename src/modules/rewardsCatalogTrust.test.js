import { describe, expect, it } from "vitest";

import {
  signCatalogEnvelope,
  verifyCatalogEnvelopeSignature,
} from "../../shared/catalogEnvelopeSignature.js";

import {
  getRewardsDecisionBindingFailure,
  isRewardsCatalogMutationAuthorized,
} from "./rewardsCatalogTrust.js";
import { hashCatalogValueSync } from "../../shared/catalogValueHash.js";

const HASH_A = "a".repeat(64);
const HASH_B = "b".repeat(64);
const HASH_C = "c".repeat(64);
const CARD_NAME = "Alliant Cashback Visa Signature Credit Card";
const REFERENCE_DATE = new Date("2026-07-27T12:00:00.000Z");

function toBase64Url(bytes) {
  return Buffer.from(bytes).toString("base64url");
}

async function verifiedEnvelope(payload) {
  const pair = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  );
  const keyId = "test-rewards-binding";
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

function receiptRow() {
  const observedAt = "2026-07-27T11:00:00.000Z";
  return {
    provedClaimIds: ["rate:catch-all"],
    rowFactHash: HASH_A,
    contentHash: HASH_B,
    evidenceCaptureHash: HASH_C,
    observedAt,
    resolvedRow: { source: "https://official.example/terms" },
    recordEvidenceBinding: {
      schemaVersion: 1,
      adapterId: "rewards-semantic-evidence-v5",
      surfaceId: "REWARDS_CATALOG",
      recordId: "rewards-card:alliant-cashback-visa-signature-credit-card",
      recordValueHash: hashCatalogValueSync({
        cardKey: CARD_NAME,
        source: "https://official.example/terms",
      }),
      proofTargetHash: HASH_A,
      observedAt,
      expiresAt: "2026-07-28T11:00:00.000Z",
      sourceAuthority: "official-card-issuer",
      sources: [{
        url: "https://official.example/terms",
        finalUrl: "https://official.example/terms",
        contentHash: HASH_B,
        captureHash: HASH_C,
        observedAt,
        redirectHosts: ["official.example"],
      }],
      coveredProofUnits: [
        "claim:rate:catch-all",
        "identity:product",
        "receipt:observedAt",
        "receipt:sourceAuthority",
        "receipt:sourcePolicy",
      ],
      officialHostAttestations: [{
        hostname: "official.example",
        reviewedBy: "catalog-independent-safety-net",
        approvedBy: "catalog-maintenance-judge",
        evidenceHash: HASH_B,
      }],
    },
  };
}

describe("Rewards decision record binding", () => {
  it("accepts a complete proof-unit and host-attestation binding", () => {
    expect(getRewardsDecisionBindingFailure(
      CARD_NAME,
      receiptRow(),
      REFERENCE_DATE,
    )).toBeNull();
  });

  it("keeps the current partial receipt format explicitly ineligible", () => {
    const row = receiptRow();
    delete row.recordEvidenceBinding;
    expect(getRewardsDecisionBindingFailure(
      CARD_NAME,
      row,
      REFERENCE_DATE,
    )).toBe("record_evidence_binding_missing");
  });

  it("rejects a binding whose official source drifts from the resolved catalog row", () => {
    const row = receiptRow();
    row.recordEvidenceBinding.sources[0].url = "https://other.example/terms";
    expect(getRewardsDecisionBindingFailure(
      CARD_NAME,
      row,
      REFERENCE_DATE,
    )).toBe("record_evidence_sources_invalid");
  });

  it("rejects a binding missing any required risk-critical claim", () => {
    const row = receiptRow();
    row.recordEvidenceBinding.coveredProofUnits =
      row.recordEvidenceBinding.coveredProofUnits.filter(
        (unit) => unit !== "claim:rate:catch-all",
      );
    expect(getRewardsDecisionBindingFailure(
      CARD_NAME,
      row,
      REFERENCE_DATE,
    )).toBe("required_risk_fields_incomplete");
  });

  it("rejects reviewer and approver ownership overlap", () => {
    const row = receiptRow();
    row.recordEvidenceBinding.officialHostAttestations[0].approvedBy =
      "catalog-independent-safety-net";
    expect(getRewardsDecisionBindingFailure(
      CARD_NAME,
      row,
      REFERENCE_DATE,
    )).toBe("official_host_attestation_incomplete");
  });

  it("rejects stale bindings independently from transport freshness", () => {
    const row = receiptRow();
    row.recordEvidenceBinding.expiresAt = "2026-07-27T11:30:00.000Z";
    expect(getRewardsDecisionBindingFailure(
      CARD_NAME,
      row,
      REFERENCE_DATE,
    )).toBe("record_evidence_binding_stale");
  });

  it("does not authorize an arbitrary unsigned mutation object", () => {
    expect(isRewardsCatalogMutationAuthorized({ signature: "self-asserted" }))
      .toBe(false);
  });

  it("binds authorization to the exact child objects in the signed envelope", async () => {
    const catalog = { "Test Card": { currency: "CASH", "catch-all": 2 } };
    const valuations = { CASH: 1 };
    const envelope = await verifiedEnvelope({
      REWARDS_CATALOG: catalog,
      VALUATIONS: valuations,
    });

    expect(isRewardsCatalogMutationAuthorized(envelope, {
      catalog: envelope.REWARDS_CATALOG,
      valuations: envelope.VALUATIONS,
    })).toBe(true);
    expect(isRewardsCatalogMutationAuthorized(envelope, {
      catalog: structuredClone(envelope.REWARDS_CATALOG),
      valuations: envelope.VALUATIONS,
    })).toBe(false);
    expect(isRewardsCatalogMutationAuthorized(envelope, {
      catalog: envelope.REWARDS_CATALOG,
      valuations: { CASH: 2 },
    })).toBe(false);
  });
});
