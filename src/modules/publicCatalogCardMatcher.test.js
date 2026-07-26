import { readFile } from "node:fs/promises";

import { describe, expect, it } from "vitest";

import {
  publicCatalogCardMatcherMatches,
  resolvePublicCatalogCardAudience,
  validatePublicCatalogCardMatcher,
  validatePublicCatalogCardMatchers,
} from "./publicCatalogCardMatcher.js";

describe("public catalog card matcher validation", () => {
  it("accepts legacy and extended matcher fields", () => {
    expect(validatePublicCatalogCardMatcher({
      issuer: "Chase",
      names: ["Sapphire Reserve"],
      exactNames: ["Chase Sapphire Reserve"],
      excludedNames: ["Chase Sapphire Reserve for Business"],
      excludedTokens: ["business"],
      audience: "personal",
    })).toBe(true);
    expect(validatePublicCatalogCardMatchers([
      { issuer: "Chase", names: ["Sapphire Reserve"] },
      { issuer: "Chase", requiresProductMatch: false },
    ], { required: true })).toBe(true);
  });

  it("rejects malformed exclusions, audiences, and product requirements", () => {
    expect(validatePublicCatalogCardMatcher({ issuer: "Chase", audience: "consumer" })).toBe(false);
    expect(validatePublicCatalogCardMatcher({ issuer: "Chase", excludedTokens: ["small business"] })).toBe(false);
    expect(validatePublicCatalogCardMatcher({ issuer: "Chase", exactNames: [] })).toBe(false);
    expect(validatePublicCatalogCardMatcher({ issuer: "Chase", requiresProductMatch: true })).toBe(false);
    expect(validatePublicCatalogCardMatchers(null, { required: true })).toBe(false);
  });
});

describe("public catalog card matcher evaluation", () => {
  it("keeps legacy phrase matching backward compatible", () => {
    expect(publicCatalogCardMatcherMatches(
      { institution: "Chase", name: "Chase Sapphire Reserve" },
      { issuer: "Chase", names: ["Sapphire Reserve"] }
    )).toBe(true);
    expect(publicCatalogCardMatcherMatches(
      { institution: "American Express", name: "CARD 1234", nickname: "American Express Gold Card" },
      { issuer: "American Express", names: ["Gold Card"] }
    )).toBe(false);
  });

  it("uses exact names and exclusions to prevent sibling-product collisions", () => {
    const premiumMatcher = {
      issuer: "Bank of America",
      names: ["Premium Rewards"],
      excludedTokens: ["elite"],
    };
    expect(publicCatalogCardMatcherMatches(
      { institution: "Bank of America", name: "Bank of America Premium Rewards" },
      premiumMatcher
    )).toBe(true);
    expect(publicCatalogCardMatcherMatches(
      { institution: "Bank of America", name: "Bank of America Premium Rewards Elite" },
      premiumMatcher
    )).toBe(false);

    const premierMatcher = {
      issuer: "Chase",
      exactNames: ["Southwest Rapid Rewards Premier"],
      excludedNames: ["Southwest Rapid Rewards Premier Business"],
    };
    expect(publicCatalogCardMatcherMatches(
      { institution: "Chase", name: "Southwest Rapid Rewards Premier" },
      premierMatcher
    )).toBe(true);
    expect(publicCatalogCardMatcherMatches(
      { institution: "Chase", name: "Southwest Rapid Rewards Premier Business" },
      premierMatcher
    )).toBe(false);
  });

  it("fails closed when a matcher requires an unresolved or conflicting audience", () => {
    const personalMatcher = {
      issuer: "American Express",
      exactNames: ["American Express Platinum Card"],
      audience: "personal",
    };
    expect(publicCatalogCardMatcherMatches(
      { institution: "American Express", name: "American Express Platinum Card", type: "personal" },
      personalMatcher
    )).toBe(true);
    expect(publicCatalogCardMatcherMatches(
      { institution: "American Express", name: "American Express Platinum Card" },
      personalMatcher
    )).toBe(false);
    expect(publicCatalogCardMatcherMatches(
      { institution: "American Express", name: "American Express Business Platinum Card", type: "business" },
      personalMatcher
    )).toBe(false);
    expect(resolvePublicCatalogCardAudience({
      name: "American Express Business Platinum Card",
      type: "personal",
    })).toBe(null);
  });

  it("can resolve an unambiguous business audience from product identity", () => {
    expect(resolvePublicCatalogCardAudience({
      institution: "American Express",
      name: "The Business Platinum Card from American Express",
    })).toBe("business");
    expect(resolvePublicCatalogCardAudience({
      institution: "American Express",
      name: "American Express Platinum Card",
    })).toBe(null);
  });
});


describe("public catalog display labels", () => {
  it("renders validated OTA casing and keeps long filter labels readable", async () => {
    const [offerPanel, bonusPanel, filter] = await Promise.all([
      readFile("src/modules/tabs/RewardOffersPanel.tsx", "utf8"),
      readFile("src/modules/tabs/SignupBonusPanel.tsx", "utf8"),
      readFile("src/modules/tabs/RewardsCardFilter.tsx", "utf8"),
    ]);

    expect(offerPanel).toContain("{catalogOffer.displayTitle || catalogOffer.title || target}");
    expect(offerPanel).not.toContain("formatPublicOfferTitle(catalogOffer.title)");
    expect(bonusPanel).toContain("{catalogBonus.displayTitle || catalogBonus.title || catalogBonus.cardName || \"Welcome bonus\"}");
    expect(bonusPanel).not.toContain("formatPublicWelcomeBonusTitle(catalogBonus.title)");
    expect(filter).toContain("buildCardSelectionGroups");
    expect(filter).toContain("<select");
    expect(filter).toContain('data-rewards-card-filter-select="true"');
    expect(filter).toContain("<optgroup");
    expect(filter).not.toContain("<SearchableSelect");
    expect(filter).not.toContain('role="tablist"');
  });
});
