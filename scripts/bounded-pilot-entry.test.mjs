import { describe, expect, it } from "vitest";
import { sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";

import {
  validateBoundedPilotManifest,
  selectBoundedSources,
  requireAuthenticatedPilotAuthority,
} from "./bounded-pilot-entry.mjs";

const digest = "d413f186da3ea4797e6713cdf258185222df30e74f18c6092aacd2f4b2ecff9f";
const appCommit = "61efa6708dab3caa96607e3fd11f7c3101465ceb";

function pilot(overrides = {}) {
  const body = {
    schemaVersion: 1,
    type: "option-b-supervised-pilot-package",
    manifestDigest: digest,
    applicationSnapshotCommit: appCommit,
    policy: {
      globalRecordDenominator: 339,
      selectedTargetCount: 1,
      currentEligibleRecordCount: 0,
      currentUnavailableRecordCount: 339,
      expectedEligibleAfterCompleteAuthority: 1,
      rotatingDemonstration: "WITHHELD",
    },
    operationallyReady: false,
    selectedRecords: [{ recordId: "rewards-card:alpha", surfaceId: "REWARDS_CATALOG", sourceUrl: "https://issuer.example/alpha", sourceHost: "issuer.example" }],
    sourceGroups: [{ index: 0, sourceUrl: "https://issuer.example/alpha", sourceHost: "issuer.example", recordIds: ["rewards-card:alpha"], nominalStarts: 1, maximumStarts: 5 }],
    ...overrides,
  };
  const { manifestDigest: _ignored, ...digestBody } = body;
  return { ...body, manifestDigest: sha256Canonical(digestBody) };
}

function watcherManifest(sources = []) {
  return { sources, surfaces: [{ surfaceId: "REWARDS_CATALOG", active: true }] };
}

function source(url = "https://issuer.example/alpha", facts = [{ factId: "fact-alpha", surfaceId: "REWARDS_CATALOG" }]) {
  return { sourceId: "issuer-alpha", active: true, urls: [{ url, role: "PRIMARY", allowedHosts: ["issuer.example"] }], facts };
}

describe("bounded governed pilot contract", () => {
  it("rejects a stale or self-referential digest and wrong snapshot", () => {
    const valid = pilot();
    expect(() => validateBoundedPilotManifest(valid, valid.manifestDigest, appCommit)).not.toThrow();
    expect(() => validateBoundedPilotManifest(pilot({ manifestDigest: "0".repeat(64) }), digest, appCommit)).toThrow(/digest/i);
    expect(() => validateBoundedPilotManifest(valid, valid.manifestDigest, "f".repeat(40))).toThrow(/snapshot/i);
  });

  it("selects only exact source URLs and retains every source fact as dependency closure", () => {
    const selected = selectBoundedSources(watcherManifest([source()]), pilot());
    expect(selected).toHaveLength(1);
    expect(selected[0].facts).toHaveLength(1);
    expect(() => selectBoundedSources(watcherManifest([source("https://issuer.example/other")]), pilot())).toThrow(/exact/i);
    expect(() => selectBoundedSources(watcherManifest([source("https://issuer.example/alpha", [])]), pilot())).toThrow(/dependency|fact/i);
  });

  it("refuses duplicate records, rotating rows, and unavailable authority", () => {
    const duplicate = pilot({
      selectedRecords: [
        { recordId: "rewards-card:alpha", sourceUrl: "https://issuer.example/alpha", sourceHost: "issuer.example" },
        { recordId: "rewards-card:alpha", sourceUrl: "https://issuer.example/alpha", sourceHost: "issuer.example" },
      ],
      sourceGroups: [],
    });
    expect(() => validateBoundedPilotManifest(duplicate, duplicate.manifestDigest, appCommit)).toThrow(/duplicate|record/i);
    const rotating = pilot({
      selectedRecords: [{ recordId: "rotating:alpha:2026-Q3", sourceUrl: "https://issuer.example/alpha", sourceHost: "issuer.example" }],
    });
    expect(() => validateBoundedPilotManifest(rotating, rotating.manifestDigest, appCommit)).toThrow(/rewards identity|rotating|surface/i);
    expect(() => requireAuthenticatedPilotAuthority({ available: false })).toThrow(/authenticated/i);
    expect(() => requireAuthenticatedPilotAuthority({ available: true, signer: false })).toThrow(/signer/i);
    const wrongSurface = pilot({
      selectedRecords: [{ recordId: "rewards-card:alpha", surfaceId: "ROTATING", sourceUrl: "https://issuer.example/alpha", sourceHost: "issuer.example" }],
    });
    expect(() => validateBoundedPilotManifest(wrongSurface, wrongSurface.manifestDigest, appCommit)).toThrow(/surface/i);
  });

  it("keeps FULL mode out of the bounded selector", () => {
    expect(() => selectBoundedSources(watcherManifest([source()]), pilot(), { runKind: "FULL" })).toThrow(/FULL/i);
  });
});
