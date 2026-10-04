import { afterEach, describe, expect, it } from "vitest";

import {
  REWARDS_CATALOG,
  getActiveRewardsEvidenceReceipt,
  getCardMultiplier,
  getCurrentRewardQuarter,
  getResolvedCatalogCard,
  rankOptimalCardsForManualPreview,
  validateRewardsEvidenceReceipt,
} from "./rewardsCatalog.js";
import {
  RESTRICTED_REWARD_CURRENCIES,
  formatRestrictedRewardRate,
  isRestrictedRewardCurrency,
  restrictedRewardCurrencyForCard,
  withRestrictedRewardCurrency,
} from "./restrictedRewardCurrencies.js";
import { getHomeRewardRuleEvidenceRuntime } from "./rewardsEvidenceRuntime.js";
import { formatRewardRate, formatRewardRateShort } from "./tabs/cardWizard/format.ts";
import { buildHeroSupport } from "./tabs/cardWizard/resultSurface.tsx";
import { getSignupBonusRewardValueEvidence } from "./signupBonusRewardValue.ts";
import {
  grantDecisionSectionRuntimeAuthorization,
  revokeAllDecisionSectionRuntimeAuthorizations,
} from "../../shared/recordCurrentnessRuntime.js";

const LLBEAN = "L.L.Bean Mastercard";
const TMOBILE = "T-Mobile Visa";
const ACTIVE_CASH = "Wells Fargo Active Cash Card";

afterEach(() => revokeAllDecisionSectionRuntimeAuthorizations());

describe("restricted reward programs", () => {
  it("resolve by exact catalog key or program token only, never by issuer or lookalike name", () => {
    expect(restrictedRewardCurrencyForCard(LLBEAN, "CASH")).toBe("LLBEAN_BEAN_BUCKS");
    expect(restrictedRewardCurrencyForCard(TMOBILE, "CASH")).toBe("TMOBILE_REWARDS");
    expect(restrictedRewardCurrencyForCard("Other Card", "TMOBILE_REWARDS")).toBe("TMOBILE_REWARDS");
    for (const name of ["L.L.Bean Visa", "Capital One Quicksilver", "T-Mobile", "Costco Anywhere Visa Card by Citi"]) {
      expect(restrictedRewardCurrencyForCard(name, "CASH")).toBeNull();
    }
    // Each program names the source-corrected catalog currency bound by its current receipt.
    const named = Object.entries(RESTRICTED_REWARD_CURRENCIES).flatMap(([program, { cardKeys }]) => cardKeys.map((key) => [key, program]));
    expect(named).toEqual([[LLBEAN, "LLBEAN_BEAN_BUCKS"], [TMOBILE, "TMOBILE_REWARDS"]]);
    // Every program names at least one card, and no card is named by two programs.
    for (const { cardKeys } of Object.values(RESTRICTED_REWARD_CURRENCIES)) expect(cardKeys.length).toBeGreaterThan(0);
    expect(new Set(named.map(([key]) => key)).size).toBe(named.length);
    for (const [key, program] of named) {
      expect(REWARDS_CATALOG[key].currency).toBe(program);
      expect(isRestrictedRewardCurrency(program)).toBe(true);
      expect(getResolvedCatalogCard(key).rules.currency).toBe(program);
    }
    // Aliases resolve to the catalog key first, so they carry the restriction too.
    expect(getResolvedCatalogCard("LL Bean Mastercard").rules.currency).toBe("LLBEAN_BEAN_BUCKS");
    expect(isRestrictedRewardCurrency("CASH")).toBe(false);
    expect(isRestrictedRewardCurrency("ONEKEY_CASH")).toBe(false);
  });

  it("bind the receipt to the corrected program and refuse a raw cash reclassification", () => {
    expect(validateRewardsEvidenceReceipt(getActiveRewardsEvidenceReceipt(), REWARDS_CATALOG)).toBe(true);
    expect(getActiveRewardsEvidenceReceipt().rows[LLBEAN].resolvedRow.currency).toBe("LLBEAN_BEAN_BUCKS");
    expect(getActiveRewardsEvidenceReceipt().rows[TMOBILE].resolvedRow.currency).toBe("TMOBILE_REWARDS");
    expect(validateRewardsEvidenceReceipt(getActiveRewardsEvidenceReceipt(), { ...REWARDS_CATALOG,
      [LLBEAN]: { ...REWARDS_CATALOG[LLBEAN], currency: "CASH" },
    })).toBe(false);
  });

  it("are shown at face value with the restriction, never as cash back or points", () => {
    expect(formatRestrictedRewardRate(5, "LLBEAN_BEAN_BUCKS")).toBe("5% in Bean Bucks (L.L.Bean only)");
    expect(formatRestrictedRewardRate(2, "TMOBILE_REWARDS", { short: true })).toBe("2% T-Mobile Rewards");
    expect(formatRestrictedRewardRate(2, "CASH")).toBeNull();
    expect(formatRewardRate(5, "LLBEAN_BEAN_BUCKS")).toBe("5% in Bean Bucks (L.L.Bean only)");
    expect(formatRewardRateShort(2, "TMOBILE_REWARDS")).toBe("2% T-Mobile Rewards");
    expect(formatRewardRate(2, "CASH")).toBe("2% cash back");
  });
});

describe("valuation and ranking", () => {
  it("give a restricted reward no cash-equivalent value unless the person values it explicitly", () => {
    const atLlbean = getCardMultiplier(LLBEAN, "shopping", {}, { merchantName: "L.L.Bean" });
    expect(atLlbean).toMatchObject({ multiplier: 5, currency: "LLBEAN_BEAN_BUCKS", cpp: 0, effectiveYield: 0 });
    expect(atLlbean.restrictedReward).toMatchObject({ currency: "LLBEAN_BEAN_BUCKS", label: "Bean Bucks", redeemableAt: "L.L.Bean" });
    expect(getCardMultiplier(TMOBILE, "dining", {}, {})).toMatchObject({ multiplier: 2, currency: "TMOBILE_REWARDS", cpp: 0, effectiveYield: 0 });
    // Only an explicit valuation, the person's own, gives it a number; the 1.0 fallback never does.
    expect(getCardMultiplier(LLBEAN, "shopping", { LLBEAN_BEAN_BUCKS: 0.5 }, { merchantName: "L.L.Bean" }).effectiveYield).toBe(2.5);
    expect(getCardMultiplier(ACTIVE_CASH, "dining", {}, {})).toMatchObject({ currency: "CASH", effectiveYield: 2, restrictedReward: null });
  });

  it("rank a restricted card below any cash card, and explain why instead of a dollar estimate", () => {
    const ranked = rankOptimalCardsForManualPreview([
      { id: "llbean", name: LLBEAN }, { id: "cash", name: ACTIVE_CASH },
    ], "shopping", {}, { merchantName: "L.L.Bean", spendAmount: 100 });
    expect(ranked.map((card) => card.cardName)).toEqual([ACTIVE_CASH, LLBEAN]);
    const llbean = ranked[1];
    expect([llbean.effectiveYield, llbean.multiplier, llbean.currency]).toEqual([0, 5, "LLBEAN_BEAN_BUCKS"]);
    expect(llbean.restrictedReward?.label).toBe("Bean Bucks");
    expect(llbean.rewardReasoning).toContain("5% in Bean Bucks (L.L.Bean only)");
    expect(llbean.rewardReasoning).toContain("not cash");
    expect(llbean.rewardReasoning).not.toMatch(/\$\d/u);
  });

  it("say so when the person's own valuation, not cash, gives the restricted reward its value", () => {
    const [llbean] = rankOptimalCardsForManualPreview([{ id: "llbean", name: LLBEAN }], "shopping", { LLBEAN_BEAN_BUCKS: 0.5 },
      { merchantName: "L.L.Bean", spendAmount: 100 });
    expect(llbean.effectiveYield).toBe(2.5);
    expect(llbean.rewardReasoning).toContain("valued at your own 0.5¢ setting");
    expect(llbean.rewardReasoning).not.toContain("no cash value");
    expect(buildHeroSupport({ ...llbean, currentMultiplier: 5 }, "shopping")).toContain("Bean Bucks: L.L.Bean only, valued at your 0.5¢ setting");
    const [unvalued] = rankOptimalCardsForManualPreview([{ id: "llbean", name: LLBEAN }], "shopping", {}, { merchantName: "L.L.Bean" });
    expect(buildHeroSupport({ ...unvalued, currentMultiplier: 5 }, "shopping")).toContain("Bean Bucks: L.L.Bean only, counted as no cash value");
  });

  it("carry the restriction to a variant row, as the variant carries its parent's rates", () => {
    const variant = "Restricted Reward Test Variant";
    REWARDS_CATALOG[variant] = { variantOf: LLBEAN };
    try {
      expect(getResolvedCatalogCard(variant)?.rules.currency).toBe("LLBEAN_BEAN_BUCKS");
    } finally {
      delete REWARDS_CATALOG[variant];
    }
  });

  it("take the nearest restricted ancestor over a variant's own cash row, and stop on a variant cycle", () => {
    const parents = { "Grandchild": "Child", "Child": "T-Mobile Visa", "T-Mobile Visa": "L.L.Bean Mastercard", "Loop A": "Loop B", "Loop B": "Loop A" };
    let steps = 0;
    const parentKeyOf = (key) => {
      if (++steps > 20) throw new Error("variant walk did not stop");
      return parents[key] ?? null;
    };
    expect(withRestrictedRewardCurrency("Grandchild", { currency: "CASH", rate: 3 }, parentKeyOf)).toEqual({ currency: "TMOBILE_REWARDS", rate: 3 });
    steps = 0;
    const looping = { currency: "CASH" };
    expect(withRestrictedRewardCurrency("Loop A", looping, parentKeyOf)).toBe(looping);
    expect(withRestrictedRewardCurrency("Loop A", null, parentKeyOf)).toBeNull();
  });

  it("give a restricted signup reward no automatic dollar value", () => {
    const evidence = getSignupBonusRewardValueEvidence({ rewardCurrency: "LLBEAN_BEAN_BUCKS", rewardAmount: 100 });
    expect(evidence.value).toBe(0);
  });
});

describe("home reward rule evidence", () => {
  const receipt = getActiveRewardsEvidenceReceipt();
  const reference = new Date(receipt.generatedAt);
  const evaluate = (currency) => getHomeRewardRuleEvidenceRuntime({
    cardNameOrKey: LLBEAN, referenceDate: reference, catalog: REWARDS_CATALOG, receipt,
    resolveCatalogCardKey: () => LLBEAN, resolveCatalogRulesByKey: () => ({ ...REWARDS_CATALOG[LLBEAN], currency }),
    getRewardsDecisionBindingFailure: () => null, getCurrentRewardQuarter,
  });

  it("admits a restricted program without valuation evidence (it is valued at zero), unlike points", () => {
    expect(grantDecisionSectionRuntimeAuthorization({ releaseId: "test-runtime-release", payloadValueHash: "a".repeat(64),
      expiresAt: "2099-01-01T00:00:00.000Z", payloadKey: "REWARDS_CATALOG" })).toBe(true);
    expect(evaluate("LLBEAN_BEAN_BUCKS")).toMatchObject({ eligible: true, currency: "LLBEAN_BEAN_BUCKS" });
    expect(evaluate("CHASE_UR")).toMatchObject({ eligible: false, reason: "valuation_unverified" });
    expect(evaluate("CASH")).toMatchObject({ eligible: true, currency: "CASH" });
  });
});
