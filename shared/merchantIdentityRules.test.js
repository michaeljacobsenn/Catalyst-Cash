import { afterEach, describe, expect, it } from "vitest";

import bundledPayload from "../catalog/sections/merchant-identity-rules.json";
import {
  getMerchantIdentityRules,
  inferMerchantIdentity,
  resetMerchantIdentityRulesForTests,
} from "./merchantIdentity.js";
import { injectMerchantIdentityRulesPayload } from "./merchantIdentityRulesOta.js";
import {
  grantDecisionSectionRuntimeAuthorization,
  revokeAllDecisionSectionRuntimeAuthorizations,
} from "./recordCurrentnessRuntime.js";

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

const TEST_RUNTIME_AUTHORIZATION = Object.freeze({
  releaseId: "test-runtime-release",
  payloadValueHash: "a".repeat(64),
  expiresAt: "2099-01-01T00:00:00.000Z",
});

function authorizeMerchantIdentityRules() {
  expect(grantDecisionSectionRuntimeAuthorization({
    ...TEST_RUNTIME_AUTHORIZATION,
    payloadKey: "MERCHANT_IDENTITY_RULES",
  })).toBe(true);
}

afterEach(() => {
  resetMerchantIdentityRulesForTests();
  revokeAllDecisionSectionRuntimeAuthorizations();
});

describe("merchant identity OTA reader", () => {
  it("boots from the validated bundled snapshot for offline use", () => {
    const snapshot = getMerchantIdentityRules();
    expect(snapshot.dataVersion).toBe(bundledPayload.dataVersion);
    expect(snapshot.brandAliases.amazon).toContain("amazon.com");
    expect(inferMerchantIdentity({ merchantName: "Amazon" }).merchantBrand).toBe("amazon");
    expect(snapshot.mccCategoryMap["5411"]).toBe("groceries");
    expect(Object.isFrozen(snapshot)).toBe(true);
    expect(Object.isFrozen(snapshot.brandAliases.amazon)).toBe(true);
  });

  it("atomically replaces the complete snapshot after strict validation", () => {
    const before = getMerchantIdentityRules();
    const payload = clone(bundledPayload);
    payload.dataVersion = "test-merchant-rules.1";
    payload.brandRewardCategory.amazon = "dining";

    expect(injectMerchantIdentityRulesPayload(payload)).toBe(true);
    expect(getMerchantIdentityRules()).toBe(before);
    expect(inferMerchantIdentity({ merchantName: "AMAZON MARKETPLACE" }).rewardCategory).toBe(
      "online_shopping",
    );

    authorizeMerchantIdentityRules();
    const after = getMerchantIdentityRules();
    expect(after).not.toBe(before);
    expect(after.dataVersion).toBe("test-merchant-rules.1");
    expect(inferMerchantIdentity({ merchantName: "AMAZON MARKETPLACE" }).rewardCategory).toBe("dining");
  });

  it("leaves the active snapshot unchanged when a section is invalid or truncated", () => {
    const before = getMerchantIdentityRules();
    const payload = clone(bundledPayload);
    payload.brandAliases = Object.fromEntries(Object.entries(payload.brandAliases).slice(0, 10));

    expect(injectMerchantIdentityRulesPayload(payload)).toBe(false);
    expect(getMerchantIdentityRules()).toBe(before);
    expect(inferMerchantIdentity({ merchantName: "AMAZON MARKETPLACE" }).rewardCategory).toBe(
      "online_shopping",
    );
  });

  it("restores the bundled fallback without merging snapshots", () => {
    const payload = clone(bundledPayload);
    payload.dataVersion = "test-merchant-rules.2";
    payload.brandRewardCategory.amazon = "dining";
    expect(injectMerchantIdentityRulesPayload(payload)).toBe(true);
    expect(getMerchantIdentityRules().dataVersion).toBe(bundledPayload.dataVersion);
    authorizeMerchantIdentityRules();
    expect(getMerchantIdentityRules().dataVersion).toBe("test-merchant-rules.2");

    resetMerchantIdentityRulesForTests();

    expect(getMerchantIdentityRules().dataVersion).toBe(bundledPayload.dataVersion);
    expect(inferMerchantIdentity({ merchantName: "AMAZON MARKETPLACE" }).rewardCategory).toBe(
      "online_shopping",
    );
  });

  it("preserves the engine-owned insurance-to-null behavior for OTA data", () => {
    const payload = clone(bundledPayload);
    payload.dataVersion = "test-merchant-rules.insurance";
    payload.brandRewardCategory.amazon = "insurance";

    expect(injectMerchantIdentityRulesPayload(payload)).toBe(true);
    expect(inferMerchantIdentity({ merchantName: "AMAZON MARKETPLACE" }).rewardCategory).toBe(
      "online_shopping",
    );
    authorizeMerchantIdentityRules();
    expect(inferMerchantIdentity({ merchantName: "AMAZON MARKETPLACE" })).toMatchObject({
      merchantBrand: "amazon",
      rewardCategory: null,
    });
  });
});
