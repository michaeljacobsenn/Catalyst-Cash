import {
  describe,
  expect,
  it,
} from "vitest";

import {
  OFFICIAL_HOST_ATTESTATION_OWNERS,
} from "./catalog-rewards-evidence-audit.mjs";
import {
  buildCatalogRecordReceiptBridgeBundle,
  createEmptyCatalogRecordReceiptBridge,
  resolveCatalogRecordReceiptBridge,
  serializeCatalogRecordReceiptBridge,
  validateCatalogRecordReceiptBridgeBundle,
} from "./catalog-record-receipt-bridge.mjs";
import { buildCatalogRecordWatchPackage } from "./catalog-record-watch-manifest.mjs";
import { buildCatalogRecordEvidence } from "./catalog-record-evidence.mjs";
import {
  buildCatalogRecordRelease,
  parseCatalogRecordReleaseArgs,
} from "./catalog-record-release.mjs";
import {
  sha256Bytes,
  sha256Canonical,
} from "./catalog-maintenance-adapter-contracts.mjs";

const GENERATED_AT = "2026-07-28T04:00:00.000Z";
const OBSERVED_AT = "2026-07-28T03:00:00.000Z";
const RECORD_CONTRACT_HASH = "a".repeat(64);
const ADAPTER_CONTRACT_HASH = "b".repeat(64);

function serializeJson(value) {
  return JSON.stringify(value, null, 2) + "\n";
}

function withSelfHash(value, field) {
  return {
    ...value,
    [field]: sha256Canonical(value),
  };
}

function fixturePackage({
  mutateBinding,
  mutateHostPacket,
  omitJudge = false,
  positional = false,
  judgeApprovedAt = "2026-07-28T03:30:00.000Z",
} = {}) {
  const captureBytes = Buffer.from("<html><body>official pricing evidence</body></html>");
  // Labelled lines so a supported parser can resolve each locator to the exact
  // value it is asserting. A locator no parser can read is evidence debt now.
  const extractText = positional
    ? [
      "entity: ai-price:test-model",
      "modelId | inputPerMillion | outputPerMillion",
      "test-model | 0.25 | 2",
    ].join("\n")
    : [
      "entity: ai-price:test-model",
      "modelId: test-model",
      "inputPerMillion: 0.25",
      "outputPerMillion: 2",
    ].join("\n");
  const extractBytes = Buffer.from(extractText);
  const captureHash = sha256Bytes(captureBytes);
  const contentHash = sha256Bytes(extractBytes);
  const locators = positional
    ? {
      "/inputPerMillion": "row 2, column 2",
      "/modelId": "row 2, column 1",
      "/outputPerMillion": "row 2, column 3",
    }
    : {
      "/inputPerMillion": "inputPerMillion: 0.25",
      "/modelId": "modelId: test-model",
      "/outputPerMillion": "outputPerMillion: 2",
    };
  const valueTypes = {
    "/inputPerMillion": "number",
    "/modelId": "string",
    "/outputPerMillion": "number",
  };
  const values = {
    "/inputPerMillion": 0.25,
    "/modelId": "test-model",
    "/outputPerMillion": 2,
  };
  const assertions = Object.keys(locators).sort().map((proofUnit) => ({
    entityKey: "ai-price:test-model",
    fieldPath: proofUnit,
    parser: positional ? "positional-cell-v1" : "labelled-line-v1",
    proofUnit,
    valueHash: sha256Canonical(values[proofUnit]),
    sourceIndex: 0,
    sourceContentHash: contentHash,
    locator: locators[proofUnit],
    locatorHash: sha256Canonical({
      sourceContentHash: contentHash,
      locator: locators[proofUnit],
    }),
    valueType: valueTypes[proofUnit],
  }));
  const binding = {
    schemaVersion: 2,
    adapterId: "ai-provider-and-pricing-catalog-typed-record-v2",
    adapterContractHash: ADAPTER_CONTRACT_HASH,
    surfaceId: "AI_PROVIDER_AND_PRICING_CATALOG",
    recordId: "ai-price:test-model",
    recordValueHash: sha256Canonical({
      modelId: "test-model",
      inputPerMillion: 0.25,
      outputPerMillion: 2,
    }),
    proofTargetHash: sha256Canonical({
      surfaceId: "AI_PROVIDER_AND_PRICING_CATALOG",
      recordId: "ai-price:test-model",
      assertions,
    }),
    observedAt: OBSERVED_AT,
    expiresAt: "2026-07-29T03:00:00.000Z",
    sourceAuthority: "official-provider-pricing",
    sources: [{
      url: "https://official.example/pricing",
      finalUrl: "https://official.example/pricing",
      contentHash,
      captureHash,
      observedAt: OBSERVED_AT,
      redirectHosts: ["official.example"],
    }],
    assertions,
    officialHostAttestations: [{
      hostname: "official.example",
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
    hostname: "official.example",
    reviewedBy: OFFICIAL_HOST_ATTESTATION_OWNERS.reviewer,
    approvedBy: OFFICIAL_HOST_ATTESTATION_OWNERS.approver,
    sourceContentHash: contentHash,
    sourceCaptureHash: captureHash,
    bindingCanonicalHash,
    reviewedAt: "2026-07-28T03:10:00.000Z",
    approvedAt: "2026-07-28T03:20:00.000Z",
    decision: "APPROVED",
  }, "packetCanonicalHash");
  if (mutateHostPacket) {
    const { packetCanonicalHash: ignored, ...packetBase } = hostPacket;
    mutateHostPacket(packetBase);
    hostPacket = withSelfHash(packetBase, "packetCanonicalHash");
  }
  const judgeAck = withSelfHash({
    schemaVersion: 1,
    type: "catalog-record-judge-ack",
    surfaceId: binding.surfaceId,
    recordId: binding.recordId,
    recordContractHash: RECORD_CONTRACT_HASH,
    bindingCanonicalHash,
    captureHashes: [captureHash],
    extractHashes: [contentHash],
    hostAttestationPacketHashes: [hostPacket.packetCanonicalHash],
    judge: OFFICIAL_HOST_ATTESTATION_OWNERS.approver,
    decision: "APPROVED",
    approvedAt: judgeApprovedAt,
  }, "ackCanonicalHash");
  return buildCatalogRecordWatchPackage({
    manifestId: "catalog-record-bridge-test",
    generatedAt: GENERATED_AT,
    recordContractHash: RECORD_CONTRACT_HASH,
    artifacts: [
      {
        name: "receipt-bindings.json",
        kind: "RECORD_BINDINGS",
        bytes: Buffer.from(serializeJson([binding])),
      },
      {
        name: "host-attestations.json",
        kind: "HOST_ATTESTATIONS",
        bytes: Buffer.from(serializeJson([hostPacket])),
      },
      {
        name: "judge-acknowledgements.json",
        kind: "JUDGE_ACKNOWLEDGEMENTS",
        bytes: Buffer.from(serializeJson(omitJudge ? [] : [judgeAck])),
      },
      {
        name: "captures/" + captureHash + ".bin",
        kind: "SOURCE_CAPTURE",
        bytes: captureBytes,
      },
      {
        name: "extracts/" + contentHash + ".txt",
        kind: "SOURCE_EXTRACT",
        bytes: extractBytes,
      },
    ],
  });
}

describe("positional locators through the whole bridge", () => {
  it("brands a package whose assertions use positional locators", () => {
    // Parser-only positional tests establish nothing about the bridge, whose
    // substring-presence check would otherwise demand the literal text
    // "row 2, column 2" appear in a table that does not contain it.
    const bridge = buildCatalogRecordReceiptBridgeBundle(fixturePackage({ positional: true }));
    expect(bridge.bindingCount).toBe(1);
    expect(resolveCatalogRecordReceiptBridge(bridge).bindings[0].assertions
      .every((assertion) => assertion.parser === "positional-cell-v1")).toBe(true);
  });

  it("still refuses a positional locator addressing the wrong column", () => {
    expect(() => buildCatalogRecordReceiptBridgeBundle(fixturePackage({
      positional: true,
      mutateBinding(binding) {
        const assertion = binding.assertions.find((entry) => entry.proofUnit === "/modelId");
        assertion.locator = "row 2, column 2";
        assertion.locatorHash = sha256Canonical({
          sourceContentHash: assertion.sourceContentHash,
          locator: assertion.locator,
        });
      },
    }))).toThrow(/COLUMN_HEADER_DOES_NOT_MATCH_ASSERTION/);
  });
});

describe("catalog record receipt bridge", () => {
  it("brands only a fully resolved, hash-closed proof package", () => {
    const bridge = buildCatalogRecordReceiptBridgeBundle(fixturePackage());
    expect(bridge).toMatchObject({
      type: "validated-catalog-record-receipt-bridge",
      recordContractHash: RECORD_CONTRACT_HASH,
      bindingCount: 1,
    });
    const resolved = resolveCatalogRecordReceiptBridge(bridge);
    expect(resolved.bindings).toHaveLength(1);
    expect(resolved.bindings[0]).toMatchObject({
      surfaceId: "AI_PROVIDER_AND_PRICING_CATALOG",
      recordId: "ai-price:test-model",
    });

    const portable = serializeCatalogRecordReceiptBridge(bridge);
    const replayed = validateCatalogRecordReceiptBridgeBundle(portable, {
      asOf: GENERATED_AT,
    });
    expect(resolveCatalogRecordReceiptBridge(replayed).bindings)
      .toEqual(resolved.bindings);
    expect(() => resolveCatalogRecordReceiptBridge({
      ...bridge,
    })).toThrow("validated hash-closed bridge capability");
  });

  it("supports a safe empty bridge without creating a verified record", () => {
    const bridge = createEmptyCatalogRecordReceiptBridge({
      recordContractHash: RECORD_CONTRACT_HASH,
      generatedAt: GENERATED_AT,
    });
    expect(bridge.bindingCount).toBe(0);
    expect(resolveCatalogRecordReceiptBridge(bridge)).toMatchObject({
      bindings: [],
      bindingCount: 0,
      recordContractHash: RECORD_CONTRACT_HASH,
    });
  });

  it("rejects a locator that is absent from the exact normalized extract", () => {
    expect(() => buildCatalogRecordReceiptBridgeBundle(fixturePackage({
      mutateBinding(binding) {
        const assertion = binding.assertions[0];
        assertion.locator = "fabricated locator";
        assertion.locatorHash = sha256Canonical({
          sourceContentHash: assertion.sourceContentHash,
          locator: assertion.locator,
        });
      },
    }))).toThrow("locator is absent from the exact source extract");
  });

  it("rejects duplicate proof units and missing proof-ready Judge work", () => {
    expect(() => buildCatalogRecordReceiptBridgeBundle(fixturePackage({
      mutateBinding(binding) {
        binding.assertions[1].proofUnit = binding.assertions[0].proofUnit;
      },
    }))).toThrow("invalid or unresolved");

    expect(() => buildCatalogRecordReceiptBridgeBundle(fixturePackage({
      omitJudge: true,
    }))).toThrow("exactly one Judge acknowledgement");

    expect(() => buildCatalogRecordReceiptBridgeBundle(fixturePackage({
      judgeApprovedAt: "2026-07-28T03:15:00.000Z",
    }))).toThrow("invalid or not proof-ready");
  });

  it("rejects colliding host ownership even when all attacker-controlled hashes are recomputed", () => {
    expect(() => buildCatalogRecordReceiptBridgeBundle(fixturePackage({
      mutateHostPacket(packet) {
        packet.reviewedBy = OFFICIAL_HOST_ATTESTATION_OWNERS.approver;
      },
    }))).toThrow("invalid or not independently owned");
  });

  it("rejects tampered portable bytes and an unresolved record-contract hash", () => {
    const bridge = buildCatalogRecordReceiptBridgeBundle(fixturePackage());
    const portable = serializeCatalogRecordReceiptBridge(bridge);
    portable.artifacts[0].bytesBase64 =
      Buffer.from("[]\n").toString("base64");
    expect(() => validateCatalogRecordReceiptBridgeBundle(portable))
      .toThrow(/embedded artifact bytes are invalid|bundle header, shape, or self hash is invalid/);

    const wrongContract = serializeCatalogRecordReceiptBridge(bridge);
    wrongContract.recordContractHash = "c".repeat(64);
    const { bundleCanonicalHash: ignored, ...base } = wrongContract;
    wrongContract.bundleCanonicalHash = sha256Canonical(base);
    expect(() => validateCatalogRecordReceiptBridgeBundle(wrongContract))
      .toThrow(/record contract hash does not match|bundle does not bind/);
  });

  it("removes free-form evidence APIs and routes the release CLI only to a bridge", async () => {
    await expect(buildCatalogRecordEvidence({
      receiptBindings: [],
    })).rejects.toThrow("receiptBindings is prohibited");
    await expect(buildCatalogRecordRelease({
      receiptBindings: [],
    })).rejects.toThrow("receiptBindings is prohibited");
    expect(() => parseCatalogRecordReleaseArgs([
      "--receipt-bindings",
      "caller-authored.json",
    ])).toThrow("--receipt-bindings is prohibited");
    expect(parseCatalogRecordReleaseArgs([
      "--out",
      "release",
      "--model-replay",
      "replay-suite",
      "--model-replay-harness",
      "tools/model-replay.mjs",
      "--model-replay-prompt-root",
      "source-watcher-v19",
      "--receipt-bridge",
      "watch-package",
    ])).toMatchObject({
      out: "release",
      "model-replay": "replay-suite",
      "model-replay-harness": "tools/model-replay.mjs",
      "model-replay-prompt-root": "source-watcher-v19",
      "receipt-bridge": "watch-package",
    });
  });
});
