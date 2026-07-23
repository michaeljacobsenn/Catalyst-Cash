/* @vitest-environment jsdom */

import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const EXPOSURE_ID = "exp_paywalltest123";

const {
  getPaywallConfigMock,
  getExperimentArmMock,
  useValueProofMock,
  trackFunnelMock,
  trackPaywallViewMock,
  trackPlaidTelemetryMock,
  trackTrialConversionMock,
  getProPurchaseOptionsMock,
  purchaseProPlanMock,
  restorePurchasesMock,
} = vi.hoisted(() => ({
  getPaywallConfigMock: vi.fn(),
  getExperimentArmMock: vi.fn(async () => "off"),
  useValueProofMock: vi.fn(),
  trackFunnelMock: vi.fn(async () => true),
  trackPaywallViewMock: vi.fn(async () => true),
  trackPlaidTelemetryMock: vi.fn(async () => true),
  trackTrialConversionMock: vi.fn(async () => false),
  getProPurchaseOptionsMock: vi.fn(),
  purchaseProPlanMock: vi.fn(async () => null),
  restorePurchasesMock: vi.fn(async () => false),
}));

vi.mock("../appConfig.js", () => ({
  getPaywallConfig: getPaywallConfigMock,
}));

vi.mock("../experiments.js", () => ({
  getExperimentArm: getExperimentArmMock,
}));

vi.mock("../valueProof/useValueProof.js", () => ({
  useValueProof: useValueProofMock,
}));

vi.mock("./proPaywall/TrialExperience.js", () => ({
  TrialOfferCard: () => null,
  TrialExpiryProofSummary: () => "Your 7-day trial results",
  useTrialExpiryProof: () => null,
}));

vi.mock("../funnelAnalytics.js", () => ({
  createTelemetryExposureId: () => EXPOSURE_ID,
  trackFunnel: trackFunnelMock,
  trackPaywallView: trackPaywallViewMock,
  trackPlaidTelemetry: trackPlaidTelemetryMock,
}));

vi.mock("../subscription/trial.js", () => ({
  trackTrialConversion: trackTrialConversionMock,
}));

vi.mock("../revenuecat.js", () => ({
  getProPurchaseOptions: getProPurchaseOptionsMock,
  purchaseProPlan: purchaseProPlanMock,
  restorePurchases: restorePurchasesMock,
}));

vi.mock("../trust/TrustSummarySheet.js", () => ({
  default: () => "Why Trust Catalyst?",
}));

vi.mock("../haptics.js", () => ({
  haptic: { light: vi.fn(), medium: vi.fn() },
}));

vi.mock("../logger.js", () => ({
  log: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));

vi.mock("../utils.js", () => ({
  db: { get: vi.fn(async () => null), set: vi.fn(async () => undefined) },
}));

import ProPaywall from "./ProPaywall.js";
import { buildPaywallProofHeadline } from "./PaywallProofHeader.js";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement | null = null;

function paywallConfig(overrides: Record<string, unknown> = {}) {
    return {
    layoutVariant: "feature_led",
    headline: "Your tracked value: {amount}.",
    subheadline: "See what Catalyst identified, then decide whether Pro’s extra audit, rewards, and planning capacity is worth it.",
    featureOrder: ["audit", "negotiation", "rewards", "privacy"],
    proofThresholds: { minRewardsCents: 500, minSavingsCents: 500 },
    ...overrides,
  };
}

function proofResult(overrides: Record<string, unknown> = {}) {
  const period = (overrides.period as "ytd" | "all_time" | undefined) || "ytd";
  const totalFoundCents = Number(overrides.totalFoundCents ?? 25000);
  const excludedDemo = Boolean(overrides.excludedDemo);
  const rewardsCents = Number(overrides.rewardsCents ?? totalFoundCents);
  const savingsCents = Number(overrides.savingsCents ?? 0);
  return {
    period,
    totalFoundCents,
    totalMissedCents: 0,
    excludedDemo,
    components: [
      { component: "realized_rewards", foundCents: rewardsCents, missedCents: 0, lines: [] },
      { component: "signup_bonus", foundCents: 0, missedCents: 0, lines: [] },
      { component: "renewal_savings", foundCents: savingsCents, missedCents: 0, lines: [] },
      { component: "move_savings", foundCents: 0, missedCents: 0, lines: [] },
      { component: "missed_rewards", foundCents: 0, missedCents: 0, lines: [] },
    ],
    foundLines: Array.isArray(overrides.foundLines) ? overrides.foundLines : [],
    missedLines: [],
  };
}

function valueProofState(overrides: Record<string, unknown> = {}) {
  const display = proofResult(overrides);
  return {
    config: { copyTemplates: { paywall: overrides.paywallTemplate ?? "Your tracked value: {amount}." } },
    enabled: true,
    minDisplayCents: Number(overrides.minDisplayCents ?? 100),
    ytd: display,
    allTime: display,
    display,
    shouldDisplay: overrides.shouldDisplay ?? true,
    loading: Boolean(overrides.loading),
  };
}

function purchaseOption(plan: "monthly" | "yearly" | "lifetime", overrides: Record<string, unknown> = {}) {
  const isLifetime = plan === "lifetime";
  const productOverrides = (overrides.product || {}) as Record<string, unknown>;
  return {
    plan,
    source: "package",
    purchaseToken: `token-${plan}`,
    packageIdentifier: `$rc_${plan}`,
    offeringIdentifier: "current",
    introEligibilityStatus: overrides.introEligibilityStatus || "no_intro_offer",
    product: {
      identifier: `com.catalystcash.pro.${plan}`,
      title: `Catalyst Cash Pro ${plan === "yearly" ? "Annual" : plan[0].toUpperCase() + plan.slice(1)}`,
      price: plan === "monthly" ? 12.99 : plan === "yearly" ? 119.99 : 249.99,
      priceString: plan === "monthly" ? "$12.99" : plan === "yearly" ? "$119.99" : "$249.99",
      currencyCode: "USD",
      subscriptionPeriod: isLifetime ? null : plan === "monthly" ? "P1M" : "P1Y",
      pricePerWeekString: null,
      pricePerMonthString: plan === "yearly" ? "$10.00" : null,
      pricePerYearString: null,
      productCategory: isLifetime ? "NON_SUBSCRIPTION" : "SUBSCRIPTION",
      productType: isLifetime ? "NON_CONSUMABLE" : "AUTO_RENEWABLE_SUBSCRIPTION",
      introPrice: null,
      ...productOverrides,
    },
  };
}

function defaultPurchaseOptions() {
  return [
    purchaseOption("monthly"),
    purchaseOption("yearly", {
      introEligibilityStatus: "eligible",
      product: {
        introPrice: {
          price: 0,
          priceString: "$0.00",
          cycles: 1,
          period: "P1W",
          periodUnit: "WEEK",
          periodNumberOfUnits: 1,
        },
      },
    }),
    purchaseOption("lifetime"),
  ];
}

async function renderPaywall(
  source = "default",
  onClose = vi.fn(),
  initialPlan?: "monthly" | "yearly" | "lifetime",
) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root?.render(<ProPaywall onClose={onClose} source={source} initialPlan={initialPlan} />);
  });
  await act(async () => undefined);
  return { onClose };
}

function bodyText() {
  return document.body.textContent || "";
}

async function clickButtonContaining(text: string) {
  const button = Array.from(document.body.querySelectorAll("button")).find((node) => node.textContent?.includes(text)) as HTMLButtonElement | undefined;
  expect(button).toBeTruthy();
  await act(async () => {
    button?.click();
    await Promise.resolve();
    await Promise.resolve();
  });
}

async function flushPricing() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

afterEach(() => {
  if (root) act(() => root?.unmount());
  root = null;
  container?.remove();
  container = null;
  document.body.querySelectorAll("[style]").forEach(() => undefined);
  document.body.innerHTML = "";
});

beforeEach(() => {
  getPaywallConfigMock.mockReset();
  getExperimentArmMock.mockClear();
  getExperimentArmMock.mockResolvedValue("off");
  useValueProofMock.mockReset();
  trackFunnelMock.mockClear();
  trackPaywallViewMock.mockClear();
  trackPlaidTelemetryMock.mockClear();
  trackTrialConversionMock.mockReset();
  trackTrialConversionMock.mockResolvedValue(false);
  getProPurchaseOptionsMock.mockReset();
  getProPurchaseOptionsMock.mockResolvedValue({ status: "ready", options: defaultPurchaseOptions() });
  purchaseProPlanMock.mockClear();
  purchaseProPlanMock.mockResolvedValue(null);
  restorePurchasesMock.mockClear();
  restorePurchasesMock.mockResolvedValue(false);
  getPaywallConfigMock.mockReturnValue(paywallConfig());
  useValueProofMock.mockReturnValue(valueProofState({ shouldDisplay: false, totalFoundCents: 0 }));
  (window as Window & { toast?: unknown }).toast = { success: vi.fn(), error: vi.fn(), info: vi.fn() };
});

describe("ProPaywall proof-led variant", () => {
  it("renders the current feature-led paywall by default with trust and legal text", async () => {
    await renderPaywall();

    expect(bodyText()).toContain("Keep more of the value Catalyst identifies");
    expect(bodyText()).toContain("Stay Current When Money Changes");
    expect(bodyText()).toContain("What Pro Adds");
    expect(bodyText()).toContain("Why Trust Catalyst?");
    expect(bodyText()).toContain("Restore Purchases");
    expect(bodyText()).toContain("Nothing is preselected");
    expect(bodyText()).not.toContain("Catalyst Cash Pro Annual is $119.99 per year");
    await clickButtonContaining("Annual");
    expect(bodyText()).toContain("Catalyst Cash Pro Annual is $119.99 per year");
    expect(bodyText()).not.toContain("1 week free");
    expect(bodyText()).toContain("Terms of Service");
    expect(bodyText()).toContain("Privacy Policy");
    expect(bodyText()).not.toContain("Proof from your tracked activity");
    expect(trackPaywallViewMock).toHaveBeenCalledWith("feature_led", { source: "default", experimentArm: "off", exposureId: EXPOSURE_ID });
  });

  it("uses a flat violet plan selector and one primary purchase action", async () => {
    await renderPaywall();

    const grid = document.body.querySelector('[data-plan-option-layout="flat"]');
    const annual = document.body.querySelector('[aria-label="Annual plan"]');
    const primaryCta = document.body.querySelector('[data-paywall-primary-cta="true"]');

    expect(grid).not.toBeNull();
    expect(grid?.querySelectorAll("button")).toHaveLength(3);
    expect(annual?.getAttribute("aria-pressed")).toBe("false");
    expect((primaryCta as HTMLButtonElement | null)?.disabled).toBe(true);
    expect(primaryCta?.textContent).toContain("Choose a plan to continue");
    expect(bodyText()).toContain("Save $35.89/yr vs monthly");
    expect(bodyText()).not.toContain("Selected plan");

    await clickButtonContaining("Annual");
    expect(document.body.querySelector('[aria-label="Annual plan, selected"]')).not.toBeNull();
    expect((primaryCta as HTMLButtonElement | null)?.disabled).toBe(false);
    expect(primaryCta?.textContent).toContain("Subscribe for $119.99");
    expect(bodyText()).toContain("Selected plan");
    expect(bodyText()).not.toContain("SELECTED PLAN");
    expect(bodyText()).not.toContain("SAVE $35.89/YR VS MONTHLY");
    expect(bodyText()).not.toContain("PAY ONCE");

    await clickButtonContaining("Lifetime");
    expect(document.body.querySelector('[aria-label="Lifetime plan, selected"]')).not.toBeNull();
    expect(primaryCta?.textContent).toContain("Unlock Lifetime Pro");
    expect(purchaseProPlanMock).not.toHaveBeenCalled();
  });

  it("fails closed without numeric prices or an enabled CTA while StoreKit metadata is loading", async () => {
    let resolvePricing: ((value: unknown) => void) | null = null;
    getProPurchaseOptionsMock.mockReturnValue(new Promise(resolve => {
      resolvePricing = resolve;
    }));

    await renderPaywall();

    expect(bodyText()).toContain("Loading App Store pricing");
    expect(bodyText()).not.toContain("$12.99");
    expect(bodyText()).not.toContain("$119.99");
    expect(bodyText()).not.toContain("$249.99");
    const disabledPurchase = document.body.querySelector("[data-paywall-purchase-disabled='true']") as HTMLButtonElement | null;
    expect(disabledPurchase?.disabled).toBe(true);

    resolvePricing?.({ status: "unavailable", options: [] });
    await flushPricing();
  });

  it("shows a retryable unavailable state with restore and no stale amount", async () => {
    getProPurchaseOptionsMock.mockResolvedValueOnce({ status: "unavailable", options: [] });
    await renderPaywall();

    expect(bodyText()).toContain("App Store pricing unavailable");
    expect(bodyText()).toContain("Retry App Store Pricing");
    expect(bodyText()).toContain("Restore Purchases");
    expect(bodyText()).toContain("Terms of Service");
    expect(bodyText()).toContain("Privacy Policy");
    expect(bodyText()).not.toContain("$119.99");

    getProPurchaseOptionsMock.mockResolvedValueOnce({ status: "ready", options: defaultPurchaseOptions() });
    await clickButtonContaining("Retry App Store Pricing");
    await flushPricing();
    expect(bodyText()).toContain("$119.99");
  });

  it("keeps web pricing neutral and points customers to the iOS paywall", async () => {
    getProPurchaseOptionsMock.mockResolvedValueOnce({ status: "unsupported", options: [] });
    await renderPaywall();

    expect(bodyText()).toContain("Open Catalyst Cash on iOS to view your current App Store price");
    expect(bodyText()).not.toContain("Retry App Store Pricing");
    expect(bodyText()).not.toContain("$119.99");
  });

  it("preserves localized StoreKit price strings and omits an unconfirmed trial", async () => {
    getPaywallConfigMock.mockReturnValue(paywallConfig({ layoutVariant: "proof_led" }));
    useValueProofMock.mockReturnValue(valueProofState({ totalFoundCents: 25000, rewardsCents: 25000 }));
    getProPurchaseOptionsMock.mockResolvedValueOnce({
      status: "ready",
      options: [purchaseOption("yearly", {
        introEligibilityStatus: "unknown",
        product: {
          price: 99.99,
          priceString: "99,99 €",
          currencyCode: "EUR",
          pricePerMonthString: "8,33 €",
          introPrice: {
            price: 0,
            priceString: "0,00 €",
            cycles: 1,
            period: "P1W",
            periodUnit: "WEEK",
            periodNumberOfUnits: 1,
          },
        },
      })],
    });

    await renderPaywall();
    await clickButtonContaining("Annual");

    expect(bodyText()).toContain("99,99 €");
    expect(bodyText()).toContain("Subscribe for 99,99 € per year");
    expect(bodyText()).toContain("Catalyst Cash Pro Annual is 99,99 € per year");
    expect(bodyText()).not.toContain("Free Trial");
    expect(bodyText()).toContain("Estimated and recorded value shown separately");
    expect(bodyText()).not.toContain("annual Pro price");
  });

  it("renders proof-led when requested proof qualifies and preserves trust/legal disclosure", async () => {
    getPaywallConfigMock.mockReturnValue(paywallConfig({ layoutVariant: "proof_led" }));
    useValueProofMock.mockReturnValue(valueProofState({ totalFoundCents: 25000, rewardsCents: 25000 }));

    await renderPaywall();

    expect(bodyText()).toContain("Proof from your tracked activity");
    expect(bodyText()).toContain("Your tracked value: $250.");
    expect(bodyText()).toContain("Estimated and recorded value shown separately");
    expect(bodyText()).not.toContain("annual Pro price");
    expect(bodyText()).toContain("Why Trust Catalyst?");
    await clickButtonContaining("Annual");
    expect(bodyText()).toContain("Catalyst Cash Pro Annual is $119.99 per year");
    expect(bodyText()).not.toContain("Keep more of the value Catalyst identifies");
    expect(bodyText()).not.toContain("Potential Opportunities");
    expect(bodyText()).not.toContain("not counted yet");
    expect(trackPaywallViewMock).toHaveBeenCalledWith("proof_led", { source: "default", experimentArm: "off", exposureId: EXPOSURE_ID });
  });

  it("uses non-estimated recorded savings, not estimated rewards, for payback", async () => {
    getPaywallConfigMock.mockReturnValue(paywallConfig({ layoutVariant: "proof_led" }));
    useValueProofMock.mockReturnValue(valueProofState({
      totalFoundCents: 25_000,
      rewardsCents: 0,
      savingsCents: 25_000,
      foundLines: [
        {
          id: "recorded-renewal-savings",
          component: "renewal_savings",
          kind: "found",
          cents: 25_000,
          label: "Renewal savings",
          detail: "Recorded from tracked activity",
          source: "Test",
          estimated: false,
        },
      ],
    }));

    await renderPaywall();

    expect(bodyText()).toContain("Non-estimated recorded savings are 2× the annual Pro price");
    expect(bodyText()).toContain("$250");
    expect(bodyText()).toContain("Tracked Renewal Savings");
  });

  it("uses experiment treatment to request proof-led and control to stay feature-led", async () => {
    getPaywallConfigMock.mockReturnValue(paywallConfig({ layoutVariant: "proof_led" }));
    getExperimentArmMock.mockResolvedValueOnce("treatment");
    useValueProofMock.mockReturnValue(valueProofState({ totalFoundCents: 25000, rewardsCents: 25000 }));

    await renderPaywall();

    expect(trackPaywallViewMock).toHaveBeenCalledWith("proof_led", { source: "default", experimentArm: "treatment", exposureId: EXPOSURE_ID });

    if (root) act(() => root?.unmount());
    root = null;
    container?.remove();
    container = null;
    document.body.innerHTML = "";
    trackPaywallViewMock.mockClear();
    getExperimentArmMock.mockResolvedValueOnce("control");

    await renderPaywall();

    expect(bodyText()).toContain("Keep more of the value Catalyst identifies");
    expect(trackPaywallViewMock).toHaveBeenCalledWith("feature_led", {
      source: "default",
      experimentArm: "control",
      exposureId: EXPOSURE_ID,
    });
  });

  it("tracks the effective feature-led variant when proof-led is requested but does not qualify", async () => {
    getPaywallConfigMock.mockReturnValue(paywallConfig({ layoutVariant: "proof_led" }));
    useValueProofMock.mockReturnValue(valueProofState({ totalFoundCents: 200, rewardsCents: 200, minDisplayCents: 500, shouldDisplay: false }));

    await renderPaywall();

    expect(bodyText()).toContain("Keep more of the value Catalyst identifies");
    expect(bodyText()).not.toContain("Proof from your tracked activity");
    expect(trackPaywallViewMock).toHaveBeenCalledWith("feature_led", {
      source: "default",
      experimentArm: "off",
      exposureId: EXPOSURE_ID,
      requestedVariant: "proof_led",
    });
  });

  it("excludes demo proof from personal-number rendering", async () => {
    getPaywallConfigMock.mockReturnValue(paywallConfig({ layoutVariant: "proof_led" }));
    useValueProofMock.mockReturnValue(valueProofState({ totalFoundCents: 25000, rewardsCents: 25000, excludedDemo: true }));

    await renderPaywall();

    expect(bodyText()).toContain("Keep more of the value Catalyst identifies");
    expect(bodyText()).not.toContain("$250");
    expect(trackPaywallViewMock).toHaveBeenCalledWith("feature_led", {
      source: "default",
      experimentArm: "off",
      exposureId: EXPOSURE_ID,
      requestedVariant: "proof_led",
    });
  });

  it("uses period-safe plain-text proof headline interpolation", () => {
    expect(buildPaywallProofHeadline(["Catalyst found {amount} this year."], "$250", "all_time")).toBe("Tracked value identified so far: $250.");
    expect(buildPaywallProofHeadline(["Catalyst found value."], "$250", "ytd")).toBe("Tracked value identified this year: $250.");
    expect(buildPaywallProofHeadline(["<strong>{amount}</strong> found"], "$250", "ytd")).toBe("<strong>$250</strong> found");
  });

  it("orders configured feature groups while appending unconfigured unlocks", async () => {
    getPaywallConfigMock.mockReturnValue(paywallConfig({ featureOrder: ["negotiation", "rewards", "audit", "privacy"] }));

    await renderPaywall();

    const text = bodyText();
    expect(text.indexOf("Negotiate Without Giving Up a Cut")).toBeGreaterThan(-1);
    expect(text.indexOf("Get the Full Card Strategy")).toBeGreaterThan(-1);
    expect(text.indexOf("Audit When the Numbers Change")).toBeGreaterThan(-1);
    expect(text.indexOf("Negotiate Without Giving Up a Cut")).toBeLessThan(text.indexOf("Get the Full Card Strategy"));
    expect(text.indexOf("Get the Full Card Strategy")).toBeLessThan(text.indexOf("Audit When the Numbers Change"));
  });

  it("opens with an expiry-prompt plan preselected without purchasing", async () => {
    await renderPaywall("trial_expiry_prompt", vi.fn(), "lifetime");

    const lifetime = document.body.querySelector('[aria-label="Lifetime plan, selected"]');
    expect(lifetime).not.toBeNull();
    expect(bodyText()).toContain("Catalyst Cash Pro Lifetime is a one-time purchase of $249.99");
    expect(purchaseProPlanMock).not.toHaveBeenCalled();
  });

  it("keeps selectable plan legal disclosures in the proof-led variant", async () => {
    getPaywallConfigMock.mockReturnValue(paywallConfig({ layoutVariant: "proof_led" }));
    useValueProofMock.mockReturnValue(valueProofState({ totalFoundCents: 25000, rewardsCents: 25000 }));

    await renderPaywall();
    await clickButtonContaining("Monthly");
    expect(bodyText()).toContain("Catalyst Cash Pro Monthly is $12.99 per month");
    await clickButtonContaining("Lifetime");
    expect(bodyText()).toContain("Catalyst Cash Pro Lifetime is a one-time purchase of $249.99");
  });

  it("keeps purchase and restore calls on the existing RevenueCat functions", async () => {
    await renderPaywall("settings");

    await clickButtonContaining("Annual");
    await clickButtonContaining("Subscribe for $119.99");
    expect(purchaseProPlanMock).toHaveBeenCalledWith({
      plan: "yearly",
      purchaseToken: "token-yearly",
      productId: "com.catalystcash.pro.yearly",
    });

    await clickButtonContaining("Restore Purchases");
    expect(restorePurchasesMock).toHaveBeenCalled();
  });

  it("tracks a standard conversion after a successful annual purchase", async () => {
    purchaseProPlanMock.mockResolvedValueOnce(true);
    const { onClose } = await renderPaywall("settings");

    await clickButtonContaining("Annual");
    await clickButtonContaining("Subscribe for $119.99");

    expect(purchaseProPlanMock).toHaveBeenCalledWith({
      plan: "yearly",
      purchaseToken: "token-yearly",
      productId: "com.catalystcash.pro.yearly",
    });
    expect((window as Window & { toast?: { success?: ReturnType<typeof vi.fn> } }).toast?.success).toHaveBeenCalledWith("Welcome to Catalyst Cash Pro!");
    expect(trackFunnelMock).toHaveBeenCalledWith("converted", { source: "settings", plan: "yearly", purchasePath: "direct", exposureId: EXPOSURE_ID });
    expect(trackFunnelMock).not.toHaveBeenCalledWith("trial_started");
    expect(trackFunnelMock).not.toHaveBeenCalledWith("pro_unlocked");
    expect(trackFunnelMock).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalled();
  });

  it("tracks converted only after a successful monthly purchase", async () => {
    purchaseProPlanMock.mockResolvedValueOnce(true);
    const { onClose } = await renderPaywall("settings");

    await clickButtonContaining("Monthly");
    await clickButtonContaining("Subscribe for $12.99");

    expect(purchaseProPlanMock).toHaveBeenCalledWith({
      plan: "monthly",
      purchaseToken: "token-monthly",
      productId: "com.catalystcash.pro.monthly",
    });
    expect(trackFunnelMock).toHaveBeenCalledWith("converted", { source: "settings", plan: "monthly", purchasePath: "direct", exposureId: EXPOSURE_ID });
    expect(trackFunnelMock).not.toHaveBeenCalledWith("trial_started");
    expect(trackFunnelMock).not.toHaveBeenCalledWith("pro_unlocked");
    expect(trackFunnelMock).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalled();
  });

  it("tracks converted only after a successful lifetime purchase", async () => {
    purchaseProPlanMock.mockResolvedValueOnce(true);
    const { onClose } = await renderPaywall("settings");

    await clickButtonContaining("Lifetime");
    await clickButtonContaining("Unlock Lifetime Pro");

    expect(purchaseProPlanMock).toHaveBeenCalledWith({
      plan: "lifetime",
      purchaseToken: "token-lifetime",
      productId: "com.catalystcash.pro.lifetime",
    });
    expect(trackFunnelMock).toHaveBeenCalledWith("converted", { source: "settings", plan: "lifetime", purchasePath: "direct", exposureId: EXPOSURE_ID });
    expect(trackFunnelMock).not.toHaveBeenCalledWith("trial_started");
    expect(trackFunnelMock).not.toHaveBeenCalledWith("pro_unlocked");
    expect(trackFunnelMock).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalled();
  });

  it("leaves the paywall open when purchase is cancelled or unavailable", async () => {
    purchaseProPlanMock.mockResolvedValueOnce(false);
    const { onClose } = await renderPaywall("settings");

    await clickButtonContaining("Annual");
    await clickButtonContaining("Subscribe for $119.99");

    expect(purchaseProPlanMock).toHaveBeenCalledWith({
      plan: "yearly",
      purchaseToken: "token-yearly",
      productId: "com.catalystcash.pro.yearly",
    });
    expect(onClose).not.toHaveBeenCalled();
    expect(trackFunnelMock).not.toHaveBeenCalledWith("pro_unlocked");
  });

  it("refreshes changed pricing without auto-purchase or funnel telemetry", async () => {
    purchaseProPlanMock.mockResolvedValueOnce({ status: "pricing_changed" });
    const { onClose } = await renderPaywall("settings");

    await clickButtonContaining("Annual");
    await clickButtonContaining("Subscribe for $119.99");
    await flushPricing();

    expect(getProPurchaseOptionsMock).toHaveBeenCalledTimes(2);
    expect(onClose).not.toHaveBeenCalled();
    expect(trackFunnelMock).not.toHaveBeenCalled();
    expect((window as Window & { toast?: { info?: ReturnType<typeof vi.fn> } }).toast?.info).toHaveBeenCalledWith(
      "App Store pricing changed. Review the refreshed terms before purchasing.",
    );
  });

  it("closes after a successful restore and stays open when no entitlement is restored", async () => {
    restorePurchasesMock.mockResolvedValueOnce(true);
    const first = await renderPaywall("settings");
    await clickButtonContaining("Restore Purchases");
    expect(restorePurchasesMock).toHaveBeenCalled();
    expect(trackFunnelMock).toHaveBeenCalledWith("pro_unlocked");
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 300));
    });
    expect(first.onClose).toHaveBeenCalled();

    act(() => root?.unmount());
    root = null;
    container?.remove();
    container = null;
    document.body.innerHTML = "";
    restorePurchasesMock.mockResolvedValueOnce(false);
    const second = await renderPaywall("settings");
    await clickButtonContaining("Restore Purchases");
    expect(second.onClose).not.toHaveBeenCalled();
    expect((window as Window & { toast?: { error?: ReturnType<typeof vi.fn> } }).toast?.error).toHaveBeenCalledWith("No active Pro subscription found to restore.");
  });
});
