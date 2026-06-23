/* @vitest-environment jsdom */

import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const {
  getPaywallConfigMock,
  getExperimentArmMock,
  useValueProofMock,
  trackFunnelMock,
  trackPaywallViewMock,
  trackPlaidTelemetryMock,
  getAvailableProPlansMock,
  purchaseProPlanMock,
  restorePurchasesMock,
} = vi.hoisted(() => ({
  getPaywallConfigMock: vi.fn(),
  getExperimentArmMock: vi.fn(async () => "off"),
  useValueProofMock: vi.fn(),
  trackFunnelMock: vi.fn(async () => true),
  trackPaywallViewMock: vi.fn(async () => true),
  trackPlaidTelemetryMock: vi.fn(async () => true),
  getAvailableProPlansMock: vi.fn(async () => ["monthly", "yearly", "lifetime"]),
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

vi.mock("../funnelAnalytics.js", () => ({
  trackFunnel: trackFunnelMock,
  trackPaywallView: trackPaywallViewMock,
  trackPlaidTelemetry: trackPlaidTelemetryMock,
}));

vi.mock("../revenuecat.js", () => ({
  getAvailableProPlans: getAvailableProPlansMock,
  purchaseProPlan: purchaseProPlanMock,
  restorePurchases: restorePurchasesMock,
}));

vi.mock("../trust/TrustSummarySheet.js", () => ({
  default: () => "Why trust Catalyst?",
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
    foundLines: [],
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

async function renderPaywall(source = "default", onClose = vi.fn()) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root?.render(<ProPaywall onClose={onClose} source={source} />);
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
  getAvailableProPlansMock.mockClear();
  getAvailableProPlansMock.mockResolvedValue(["monthly", "yearly", "lifetime"]);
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
    expect(bodyText()).toContain("Stay current when money changes");
    expect(bodyText()).toContain("Why trust Catalyst?");
    expect(bodyText()).toContain("Restore Purchases");
    expect(bodyText()).toContain("Catalyst Cash Pro Annual is $119.99 for 1 year");
    expect(bodyText()).toContain("Terms of Service");
    expect(bodyText()).toContain("Privacy Policy");
    expect(bodyText()).not.toContain("PROOF FROM YOUR TRACKED ACTIVITY");
    expect(trackPaywallViewMock).toHaveBeenCalledWith("feature_led", { source: "default", experimentArm: "off" });
  });

  it("renders proof-led when requested proof qualifies and preserves trust/legal disclosure", async () => {
    getPaywallConfigMock.mockReturnValue(paywallConfig({ layoutVariant: "proof_led" }));
    useValueProofMock.mockReturnValue(valueProofState({ totalFoundCents: 25000, rewardsCents: 25000 }));

    await renderPaywall();

    expect(bodyText()).toContain("PROOF FROM YOUR TRACKED ACTIVITY");
    expect(bodyText()).toContain("Your tracked value: $250.");
    expect(bodyText()).toContain("Tracked value is 2× the annual Pro price");
    expect(bodyText()).toContain("Why trust Catalyst?");
    expect(bodyText()).toContain("Catalyst Cash Pro Annual is $119.99 for 1 year");
    expect(bodyText()).not.toContain("Keep more of the value Catalyst identifies");
    expect(bodyText()).not.toContain("Potential opportunities");
    expect(bodyText()).not.toContain("not counted yet");
    expect(trackPaywallViewMock).toHaveBeenCalledWith("proof_led", { source: "default", experimentArm: "off" });
  });

  it("uses experiment treatment to request proof-led and control to stay feature-led", async () => {
    getPaywallConfigMock.mockReturnValue(paywallConfig({ layoutVariant: "proof_led" }));
    getExperimentArmMock.mockResolvedValueOnce("treatment");
    useValueProofMock.mockReturnValue(valueProofState({ totalFoundCents: 25000, rewardsCents: 25000 }));

    await renderPaywall();

    expect(trackPaywallViewMock).toHaveBeenCalledWith("proof_led", { source: "default", experimentArm: "treatment" });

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
    });
  });

  it("tracks the effective feature-led variant when proof-led is requested but does not qualify", async () => {
    getPaywallConfigMock.mockReturnValue(paywallConfig({ layoutVariant: "proof_led" }));
    useValueProofMock.mockReturnValue(valueProofState({ totalFoundCents: 200, rewardsCents: 200, minDisplayCents: 500, shouldDisplay: false }));

    await renderPaywall();

    expect(bodyText()).toContain("Keep more of the value Catalyst identifies");
    expect(bodyText()).not.toContain("PROOF FROM YOUR TRACKED ACTIVITY");
    expect(trackPaywallViewMock).toHaveBeenCalledWith("feature_led", {
      source: "default",
      experimentArm: "off",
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
    expect(text.indexOf("Negotiate without giving up a cut")).toBeGreaterThan(-1);
    expect(text.indexOf("Get the full card strategy")).toBeGreaterThan(-1);
    expect(text.indexOf("Audit when the numbers change")).toBeGreaterThan(-1);
    expect(text.indexOf("Negotiate without giving up a cut")).toBeLessThan(text.indexOf("Get the full card strategy"));
    expect(text.indexOf("Get the full card strategy")).toBeLessThan(text.indexOf("Audit when the numbers change"));
  });

  it("keeps selectable plan legal disclosures in the proof-led variant", async () => {
    getPaywallConfigMock.mockReturnValue(paywallConfig({ layoutVariant: "proof_led" }));
    useValueProofMock.mockReturnValue(valueProofState({ totalFoundCents: 25000, rewardsCents: 25000 }));

    await renderPaywall();
    await clickButtonContaining("Monthly");
    expect(bodyText()).toContain("Catalyst Cash Pro Monthly is $12.99 for 1 month");
    await clickButtonContaining("Lifetime");
    expect(bodyText()).toContain("Catalyst Cash Pro Lifetime is a one-time $249.99 purchase");
  });

  it("keeps purchase and restore calls on the existing RevenueCat functions", async () => {
    await renderPaywall("settings");

    await clickButtonContaining("Start Free Trial");
    expect(purchaseProPlanMock).toHaveBeenCalledWith("yearly");

    await clickButtonContaining("Restore Purchases");
    expect(restorePurchasesMock).toHaveBeenCalled();
  });

  it("tracks trial_started only after a successful annual purchase", async () => {
    purchaseProPlanMock.mockResolvedValueOnce(true);
    const { onClose } = await renderPaywall("settings");

    await clickButtonContaining("Start Free Trial");

    expect(purchaseProPlanMock).toHaveBeenCalledWith("yearly");
    expect((window as Window & { toast?: { success?: ReturnType<typeof vi.fn> } }).toast?.success).toHaveBeenCalledWith("Welcome to Catalyst Cash Pro!");
    expect(trackFunnelMock).toHaveBeenCalledWith("trial_started");
    expect(trackFunnelMock).not.toHaveBeenCalledWith("converted");
    expect(trackFunnelMock).not.toHaveBeenCalledWith("pro_unlocked");
    expect(trackFunnelMock).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalled();
  });

  it("tracks converted only after a successful monthly purchase", async () => {
    purchaseProPlanMock.mockResolvedValueOnce(true);
    const { onClose } = await renderPaywall("settings");

    await clickButtonContaining("Monthly");
    await clickButtonContaining("Start Monthly");

    expect(purchaseProPlanMock).toHaveBeenCalledWith("monthly");
    expect(trackFunnelMock).toHaveBeenCalledWith("converted");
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

    expect(purchaseProPlanMock).toHaveBeenCalledWith("lifetime");
    expect(trackFunnelMock).toHaveBeenCalledWith("converted");
    expect(trackFunnelMock).not.toHaveBeenCalledWith("trial_started");
    expect(trackFunnelMock).not.toHaveBeenCalledWith("pro_unlocked");
    expect(trackFunnelMock).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalled();
  });

  it("leaves the paywall open when purchase is cancelled or unavailable", async () => {
    purchaseProPlanMock.mockResolvedValueOnce(false);
    const { onClose } = await renderPaywall("settings");

    await clickButtonContaining("Start Free Trial");

    expect(purchaseProPlanMock).toHaveBeenCalledWith("yearly");
    expect(onClose).not.toHaveBeenCalled();
    expect(trackFunnelMock).not.toHaveBeenCalledWith("pro_unlocked");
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
