import { afterEach, describe, expect, it } from "vitest";

import {
  formatIssuerBoostAttribution,
  getIssuerBoostKeyForCard,
  resolveIssuerBoost,
  sanitizeIssuerBoosts,
  setActiveIssuerBoosts,
} from "./issuerBoosts";

afterEach(() => setActiveIssuerBoosts({}));

describe("issuer relationship boosts", () => {
  it("sanitizes supported program and tier selections", () => {
    expect(sanitizeIssuerBoosts({
      bank_of_america: { program: "bofa_preferred_rewards", tier: "platinum_honors" },
      us_bank: { program: "unknown", tier: "balance_100k" },
    })).toEqual({
      bank_of_america: { program: "bofa_preferred_rewards", tier: "platinum_honors" },
    });
  });

  it("keeps Bank of America boosts on the eligible consumer-card allowlist", () => {
    const settings = sanitizeIssuerBoosts({
      bank_of_america: { program: "bofa_preferred_rewards", tier: "platinum" },
    });
    expect(resolveIssuerBoost({ cardName: "Bank of America Premium Rewards credit card", category: "travel", settings })?.factor).toBe(1.5);
    expect(resolveIssuerBoost({ cardName: "Alaska Airlines Visa Signature credit card", category: "travel", settings })).toBeNull();
    expect(resolveIssuerBoost({ cardName: "Business Advantage Unlimited Cash Rewards Mastercard", category: "travel", settings })).toBeNull();
  });

  it("recognizes Merrill-linked Bank of America product names without treating every Merrill card as eligible", () => {
    const settings = sanitizeIssuerBoosts({
      bank_of_america: { program: "bofa_preferred_rewards", tier: "platinum_honors" },
    });
    expect(getIssuerBoostKeyForCard("Customized Cash Rewards Visa Signature", "Merrill")).toBe("bank_of_america");
    expect(getIssuerBoostKeyForCard("Unlimited Cash Rewards Visa Signature", "Merrill Lynch")).toBe("bank_of_america");
    expect(getIssuerBoostKeyForCard("Merrill+ Visa Signature", "Merrill")).toBeNull();
    expect(resolveIssuerBoost({ cardName: "Unlimited Cash Rewards Visa Signature", category: "catch-all", settings })?.factor).toBe(1.75);
  });

  it("models Smartly tiers, exclusions, and its shared statement-cycle cap", () => {
    const settings = sanitizeIssuerBoosts({ us_bank: { program: "us_bank_smartly", tier: "balance_100k" } });
    const boost = resolveIssuerBoost({ cardName: "U.S. Bank Smartly Visa Signature Card", category: "dining", settings });
    expect(boost).toMatchObject({ factor: 2, cap: 10000, capPeriod: "statement", capKey: "issuer-boost" });
    expect(resolveIssuerBoost({ cardName: "U.S. Bank Smartly Visa Signature Card", category: "tax", settings })).toBeNull();
    expect(resolveIssuerBoost({ cardName: "U.S. Bank Smartly Visa Signature Card", category: "catch-all", merchantProfile: { merchantName: "Plastiq" }, settings })).toBeNull();
  });

  it("formats attributable boosted yields", () => {
    const boost = resolveIssuerBoost({
      cardName: "Bank of America Customized Cash Rewards credit card",
      category: "dining",
      settings: { bank_of_america: { program: "bofa_preferred_rewards", tier: "platinum_honors" } },
    });
    expect(formatIssuerBoostAttribution(5.25, boost)).toBe("5.25% with Platinum Honors");
  });
});
