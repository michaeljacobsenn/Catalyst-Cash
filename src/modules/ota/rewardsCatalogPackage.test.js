import { afterEach, describe, expect, it } from "vitest";

import {
  REWARDS_CATALOG,
  getActiveRewardsEvidenceReceipt,
} from "../rewardsCatalog.js";
import {
  OTA_REWARDS_PACKAGE_KEY,
  getCatalogPayloadReviewedAt,
  injectCachedRewardsPackage,
  validateValuationsMetadataPayload,
} from "./rewardsCatalogPackage.js";

const storage = new Map();

globalThis.localStorage = {
  getItem(key) {
    return storage.has(key) ? storage.get(key) || null : null;
  },
  setItem(key, value) {
    storage.set(key, String(value));
  },
  removeItem(key) {
    storage.delete(key);
  },
  clear() {
    storage.clear();
  },
};

afterEach(() => {
  storage.clear();
});

describe("atomic Rewards OTA package", () => {
  it("does not treat transport timestamps as factual catalog review metadata", () => {
    expect(getCatalogPayloadReviewedAt({
      generatedAt: "2026-07-27T10:15:00.844Z",
      version: "2026-07-27.transport-only",
    })).toBeNull();
    expect(getCatalogPayloadReviewedAt({ reviewedAt: "2026-07-27" })).toBe("2026-07-27");
    expect(getCatalogPayloadReviewedAt({ catalogReviewedAt: "2026-07-26" })).toBe("2026-07-26");
  });

  it("preserves explicit valuation debt without treating missing provenance as verified", () => {
    expect(validateValuationsMetadataPayload({
      CASH: {
        reviewedAt: "2026-07-27",
        source: null,
        evidenceStatus: "EVIDENCE_DEBT",
        methodology: "Nominal cash value is retained while provenance remains explicit debt.",
      },
    }, { CASH: 1 })).toBe(true);

    expect(validateValuationsMetadataPayload({
      CASH: { reviewedAt: "2026-07-27", source: null },
    }, { CASH: 1 })).toBe(false);
    expect(validateValuationsMetadataPayload({
      CASH: {
        reviewedAt: "2026-07-27",
        source: null,
        evidenceStatus: "EVIDENCE_DEBT",
        methodology: "",
      },
    }, { CASH: 1 })).toBe(false);
  });

  it("rejects a cached package when catalog facts and receipt facts diverge", () => {
    const tamperedCatalog = {
      "Alliant Cashback Visa Signature Credit Card": {
        ...REWARDS_CATALOG["Alliant Cashback Visa Signature Credit Card"],
        "catch-all": 9,
      },
    };
    localStorage.setItem(OTA_REWARDS_PACKAGE_KEY, JSON.stringify({
      schemaVersion: 1,
      catalog: tamperedCatalog,
      evidenceReceipt: getActiveRewardsEvidenceReceipt(),
      valuations: null,
      valuationsMetadata: null,
      reviewedAt: "2026-07-27T10:15:00.844Z",
      version: "tampered-package",
    }));

    expect(injectCachedRewardsPackage(() => true)).toBe(false);
    expect(localStorage.getItem(OTA_REWARDS_PACKAGE_KEY)).toBeNull();
    expect(REWARDS_CATALOG["Alliant Cashback Visa Signature Credit Card"]["catch-all"]).toBe(1.5);
  });
});
