import { describe, expect, it } from "vitest";

import { buildRotatingCategoriesConfig, getCurrentRewardQuarter } from "./rotatingCategoriesConfig.js";

const HASH = "a".repeat(64);
const REFERENCE_DATE = new Date("2026-07-27T12:00:00.000Z");
const QUARTER = getCurrentRewardQuarter(REFERENCE_DATE);
const CATALOG = {
  "Verified Rotator": {
    rotating: 5,
    rotatingCalendar: {
      [QUARTER]: { categories: ["gas", "transit"] },
    },
  },
  "Unverified Rotator": {
    rotating: 5,
    rotatingCalendar: {
      [QUARTER]: { categories: ["groceries"] },
    },
  },
};

function makeEvidence() {
  return {
    schemaVersion: 1,
    algorithmVersion: "rewards-semantic-evidence-v4",
    freshnessSlaDays: 1,
    generatedAt: "2026-07-27T12:00:00.000Z",
    surfaceContractHash: HASH,
    rows: {
      "Verified Rotator": {
        claimSetHash: HASH,
        contentHash: HASH,
        evidenceCaptureHash: HASH,
        rowFactHash: HASH,
        sourcePolicyHash: HASH,
        observedAt: "2026-07-27T12:00:00.000Z",
        sourceUrl: "https://issuer.example.test/rewards",
        provedClaimIds: [`rotating:${QUARTER}:categories`],
        resolvedRow: CATALOG["Verified Rotator"],
      },
    },
  };
}

describe("buildRotatingCategoriesConfig", () => {
  it("publishes only current receipt-backed quarter categories", () => {
    expect(buildRotatingCategoriesConfig(REFERENCE_DATE, CATALOG, makeEvidence())).toEqual({
      "Verified Rotator": ["gas", "transit"],
    });
  });

  it("rejects stale, future, tampered, and claim-incomplete evidence", () => {
    const stale = makeEvidence();
    stale.rows["Verified Rotator"].observedAt = "2026-07-25T11:59:59.999Z";
    expect(buildRotatingCategoriesConfig(REFERENCE_DATE, CATALOG, stale)).toEqual({});

    const future = makeEvidence();
    future.rows["Verified Rotator"].observedAt = "2026-07-27T12:05:00.001Z";
    expect(buildRotatingCategoriesConfig(REFERENCE_DATE, CATALOG, future)).toEqual({});

    const tampered = makeEvidence();
    tampered.rows["Verified Rotator"].resolvedRow = {
      ...CATALOG["Verified Rotator"],
      rotatingCalendar: { [QUARTER]: { categories: ["gas", "online_shopping"] } },
    };
    expect(buildRotatingCategoriesConfig(REFERENCE_DATE, CATALOG, tampered)).toEqual({});

    const missingClaim = makeEvidence();
    missingClaim.rows["Verified Rotator"].provedClaimIds = ["rate:catch-all"];
    expect(buildRotatingCategoriesConfig(REFERENCE_DATE, CATALOG, missingClaim)).toEqual({});
  });
});
