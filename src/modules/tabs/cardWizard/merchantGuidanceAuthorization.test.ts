import { readFile } from "node:fs/promises";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  grantDecisionSectionRuntimeAuthorization,
  revokeAllDecisionSectionRuntimeAuthorizations,
  revokeDecisionSectionRuntimeAuthorization,
  subscribeDecisionRuntimeAuthorizations,
} from "../../../../shared/recordCurrentnessRuntime.js";
import { getCardMultiplier } from "../../rewardsCatalog.js";
import { resolveAutomaticGuidanceMerchantIdentity } from "./merchantCategorization";

const TEST_RUNTIME_AUTHORIZATION = Object.freeze({
  releaseId: "test-runtime-release",
  payloadValueHash: "a".repeat(64),
  expiresAt: "2099-01-01T00:00:00.000Z",
});

function authorizeDecisionSection(payloadKey: string) {
  expect(grantDecisionSectionRuntimeAuthorization({
    ...TEST_RUNTIME_AUTHORIZATION,
    payloadKey,
  })).toBe(true);
}

afterEach(() => {
  revokeAllDecisionSectionRuntimeAuthorizations();
  vi.useRealTimers();
});

describe("automatic Best Card merchant inference authorization", () => {
  it("routes the CardWizard ranking block through the fail-closed helper", async () => {
    const source = await readFile(new URL("../CardWizardTab.tsx", import.meta.url), "utf8");
    const rankingStart = source.indexOf("const recommendations = useMemo");
    const rankingEnd = source.indexOf("const dollarReturn", rankingStart);
    const rankingSource = source.slice(rankingStart, rankingEnd);

    expect(rankingStart).toBeGreaterThanOrEqual(0);
    expect(rankingSource).toContain("resolveAutomaticGuidanceMerchantIdentity");
    expect(rankingSource).toContain("catalogAuthorizationRevision");
    expect(rankingSource).toContain("merchantIdentityRulesReady");
    expect(rankingSource).not.toContain("inferMerchantIdentity");
  });

  it("uses only the resolved category until merchant identity rules are runtime authorized", () => {
    authorizeDecisionSection("REWARDS_CATALOG");
    authorizeDecisionSection("VALUATIONS");

    const merchantInput = {
      merchantName: "Amazon",
      category: "dining",
      mcc: 5411,
    };
    const unauthorized = resolveAutomaticGuidanceMerchantIdentity(
      merchantInput,
      "dining",
      true,
    );

    expect(unauthorized).toMatchObject({
      merchantBrand: null,
      merchantType: null,
      merchantMcc: null,
      rewardCategory: "dining",
      isTravelPortal: false,
      travelPortalBrand: null,
      isDirectTravelMerchant: false,
    });
    expect(getCardMultiplier("Prime Business Card", unauthorized.rewardCategory, {}, {
      merchantIdentity: unauthorized,
    })).toMatchObject({ multiplier: 1, effectiveYield: 1 });

    authorizeDecisionSection("MERCHANT_IDENTITY_RULES");
    const authorized = resolveAutomaticGuidanceMerchantIdentity(
      merchantInput,
      "dining",
      true,
    );

    expect(authorized).toMatchObject({
      merchantBrand: "amazon",
      merchantMcc: 5411,
      rewardCategory: "groceries",
    });
    expect(getCardMultiplier("Prime Business Card", authorized.rewardCategory, {}, {
      merchantIdentity: authorized,
    })).toMatchObject({ multiplier: 5, effectiveYield: 5 });
  });

  it("notifies the subscribed ranking boundary on revocation and wall-clock expiry", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-07-28T12:00:00.000Z"));
    const listener = vi.fn();
    const unsubscribe = subscribeDecisionRuntimeAuthorizations(listener);
    const capability = {
      ...TEST_RUNTIME_AUTHORIZATION,
      payloadKey: "MERCHANT_IDENTITY_RULES",
      expiresAt: "2026-07-28T12:01:00.000Z",
    };

    try {
      expect(grantDecisionSectionRuntimeAuthorization(
        capability,
        { now: undefined },
      )).toBe(true);
      expect(resolveAutomaticGuidanceMerchantIdentity(
        { merchantName: "Amazon" },
        "dining",
        true,
      ).merchantBrand).toBe("amazon");

      revokeDecisionSectionRuntimeAuthorization("MERCHANT_IDENTITY_RULES");
      expect(resolveAutomaticGuidanceMerchantIdentity(
        { merchantName: "Amazon" },
        "dining",
        true,
      )).toMatchObject({ merchantBrand: null, rewardCategory: "dining" });

      expect(grantDecisionSectionRuntimeAuthorization(
        capability,
        { now: undefined },
      )).toBe(true);
      vi.advanceTimersByTime(60_000);
      expect(resolveAutomaticGuidanceMerchantIdentity(
        { merchantName: "Amazon" },
        "dining",
        true,
      )).toMatchObject({ merchantBrand: null, rewardCategory: "dining" });
      expect(listener).toHaveBeenCalledTimes(4);
    } finally {
      unsubscribe();
    }
  });
});
