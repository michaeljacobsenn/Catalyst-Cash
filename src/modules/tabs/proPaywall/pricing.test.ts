import { describe, expect, it } from "vitest";

import {
  buildProPricingPresentation,
  formatIntroDuration,
  parseStoreDuration,
  type IntroEligibilityStatus,
  type ProPlanKey,
  type ResolvedProPurchaseOption,
  type StoreIntroPriceSnapshot,
} from "./pricing.js";

function purchaseOption(plan: ProPlanKey, overrides: {
  currencyCode?: string;
  introEligibilityStatus?: IntroEligibilityStatus;
  introPrice?: StoreIntroPriceSnapshot | null;
  price?: number;
  priceString?: string;
  subscriptionPeriod?: string | null;
  pricePerMonthString?: string | null;
  productType?: string;
  productCategory?: string;
  title?: string;
} = {}): ResolvedProPurchaseOption {
  const isLifetime = plan === "lifetime";
  return {
    plan,
    source: "package",
    purchaseToken: `token-${plan}`,
    introEligibilityStatus: overrides.introEligibilityStatus || "no_intro_offer",
    product: {
      identifier: `com.catalystcash.pro.${plan}`,
      title: overrides.title || `Catalyst Cash Pro ${plan === "yearly" ? "Annual" : plan[0].toUpperCase() + plan.slice(1)}`,
      price: overrides.price ?? (plan === "monthly" ? 12.99 : plan === "yearly" ? 119.99 : 249.99),
      priceString: overrides.priceString || (plan === "monthly" ? "$12.99" : plan === "yearly" ? "$119.99" : "$249.99"),
      currencyCode: overrides.currencyCode || "USD",
      subscriptionPeriod: overrides.subscriptionPeriod === undefined
        ? isLifetime ? null : plan === "monthly" ? "P1M" : "P1Y"
        : overrides.subscriptionPeriod,
      pricePerWeekString: null,
      pricePerMonthString: overrides.pricePerMonthString === undefined
        ? plan === "yearly" ? "$10.00" : null
        : overrides.pricePerMonthString,
      pricePerYearString: null,
      productCategory: overrides.productCategory || (isLifetime ? "NON_SUBSCRIPTION" : "SUBSCRIPTION"),
      productType: overrides.productType || (isLifetime ? "NON_CONSUMABLE" : "AUTO_RENEWABLE_SUBSCRIPTION"),
      introPrice: overrides.introPrice === undefined ? null : overrides.introPrice,
    },
  };
}

const FREE_WEEK: StoreIntroPriceSnapshot = {
  price: 0,
  priceString: "$0.00",
  cycles: 1,
  period: "P1W",
  periodUnit: "WEEK",
  periodNumberOfUnits: 1,
};

describe("Pro paywall pricing presentation", () => {
  it("parses single-unit StoreKit periods and multiplies intro cycles", () => {
    expect(parseStoreDuration("P1M")).toEqual({ count: 1, unit: "month", label: "1 month" });
    expect(parseStoreDuration("P1Y")).toEqual({ count: 1, unit: "year", label: "1 year" });
    expect(parseStoreDuration("P7D")).toEqual({ count: 7, unit: "day", label: "7 days" });
    expect(parseStoreDuration("P1Y1M")).toBeNull();
    expect(formatIntroDuration("P1M", 3)).toEqual({ count: 3, unit: "month", label: "3 months" });
  });

  it("builds eligible free-trial, renewal, savings, and lifetime copy from product metadata", () => {
    const result = buildProPricingPresentation([
      purchaseOption("monthly"),
      purchaseOption("yearly", { introEligibilityStatus: "eligible", introPrice: FREE_WEEK }),
      purchaseOption("lifetime"),
    ], "en-US");

    expect(result.byPlan.yearly).toMatchObject({
      priceString: "$119.99",
      selectedPrice: "$119.99/yr",
      periodLabel: "per year",
      monthlyEquivalent: "≈ $10.00/month",
      savingsLabel: "Save $35.89/yr vs monthly",
      introLabel: "1 week free trial",
      cta: "Start 1 week Free Trial, then $119.99/year",
      selectedMeta: "1 week free · then $119.99/year",
    });
    expect(result.byPlan.yearly?.legal).toBe(
      "Catalyst Cash Pro Annual includes 1 week free, then renews at $119.99 per year. Payment is charged to your Apple ID after the free trial. Subscription auto-renews unless cancelled at least 24 hours before the end of the trial or current period.",
    );
    expect(result.byPlan.lifetime).toMatchObject({
      comparisonLabel: "≈ 19 months of monthly",
      cta: "Unlock Lifetime Pro for $249.99",
      legal: "Catalyst Cash Pro Lifetime is a one-time purchase of $249.99. Payment is charged to your Apple ID and does not auto-renew.",
    });
    expect(result.annualProofPrice).toEqual({ amount: 119.99, currencyCode: "USD" });
  });

  it.each<IntroEligibilityStatus>(["unknown", "ineligible", "no_intro_offer"])(
    "does not promise an intro offer when eligibility is %s",
    introEligibilityStatus => {
      const result = buildProPricingPresentation([
        purchaseOption("yearly", { introEligibilityStatus, introPrice: FREE_WEEK }),
      ]);

      expect(result.byPlan.yearly?.introLabel).toBeNull();
      expect(result.byPlan.yearly?.cta).toBe("Subscribe for $119.99 per year");
      expect(result.byPlan.yearly?.legal).not.toContain("free");
    },
  );

  it("builds paid introductory terms only for an eligible product", () => {
    const result = buildProPricingPresentation([
      purchaseOption("yearly", {
        introEligibilityStatus: "eligible",
        introPrice: { ...FREE_WEEK, price: 4.99, priceString: "$4.99", cycles: 3, period: "P1M", periodUnit: "MONTH" },
      }),
    ]);

    expect(result.byPlan.yearly).toMatchObject({
      introLabel: "$4.99 for 3 months",
      cta: "Start for $4.99 for 3 months, then $119.99/year",
    });
    expect(result.byPlan.yearly?.legal).toContain("is $4.99 for 3 months, then renews at $119.99 per year");
  });

  it("preserves localized strings while suppressing unlike-currency comparisons and proof math", () => {
    const result = buildProPricingPresentation([
      purchaseOption("monthly", { currencyCode: "USD" }),
      purchaseOption("yearly", { currencyCode: "EUR", price: 99.99, priceString: "99,99 €", pricePerMonthString: "8,33 €" }),
      purchaseOption("lifetime", { currencyCode: "EUR", price: 229.99, priceString: "229,99 €" }),
    ], "de-DE");

    expect(result.byPlan.yearly).toMatchObject({
      priceString: "99,99 €",
      selectedPrice: "99,99 €/yr",
      monthlyEquivalent: "≈ 8,33 €/month",
      savingsLabel: null,
    });
    expect(result.byPlan.lifetime?.comparisonLabel).toBeNull();
    expect(result.annualProofPrice).toBeNull();
  });

  it("derives localized same-currency savings without parsing formatted prices", () => {
    const result = buildProPricingPresentation([
      purchaseOption("monthly", { currencyCode: "EUR", price: 11.99, priceString: "11,99 €" }),
      purchaseOption("yearly", { currencyCode: "EUR", price: 99.99, priceString: "99,99 €" }),
    ], "de-DE");

    expect(result.byPlan.yearly?.savingsLabel).toContain("43,89");
    expect(result.byPlan.yearly?.savingsLabel).toContain("€");
  });

  it("omits options whose product type or plan duration cannot be established", () => {
    const result = buildProPricingPresentation([
      purchaseOption("monthly", { subscriptionPeriod: "P1Y" }),
      purchaseOption("yearly", { productType: "UNKNOWN", productCategory: "UNKNOWN" }),
      purchaseOption("lifetime", { productType: "UNKNOWN", productCategory: "UNKNOWN" }),
    ]);

    expect(result.plans).toEqual([]);
    expect(result.annualProofPrice).toBeNull();
  });
});
