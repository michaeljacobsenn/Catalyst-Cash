/* @vitest-environment jsdom */

import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement | null = null;
const settingsFinancialConfig = {
  income: "6000",
  payFrequency: "monthly",
  currencyCode: "USD",
  customValuations: {},
};
const demoCards: any[] = [{ id: "prime", name: "Prime Visa", issuer: "Chase" }];
const demoBankAccounts = [];
const renewalTelemetryMock = vi.hoisted(() => ({
  restored: vi.fn(),
  paused: vi.fn(),
  trialFlag: vi.fn(),
}));
const navigationMock = vi.hoisted(() => ({
  navTo: vi.fn(),
}));

const subscriptionHookMock = vi.hoisted(() => ({
  detected: [] as any[],
  dismissSuggestion: vi.fn(),
  refreshSuggestions: vi.fn(),
  loading: false,
}));
const renewalLedgerLinksHookMock = vi.hoisted(() => vi.fn());

const renewals = [
  {
    id: "netflix",
    name: "NETFLIX.COM",
    amount: 19,
    interval: 1,
    intervalUnit: "months",
    category: "subs",
    nextDue: "2026-06-12",
    chargedTo: "Chase Freedom",
  },
  {
    id: "apple-music",
    name: "Apple Music",
    amount: 10.99,
    interval: 1,
    intervalUnit: "months",
    category: "subs",
    nextDue: "2026-06-01",
    chargedTo: "Apple Card",
    stackParentMerchant: "apple",
    stackParentName: "Apple",
  },
  {
    id: "apple-icloud",
    name: "iCloud+",
    amount: 2.99,
    interval: 1,
    intervalUnit: "months",
    category: "subs",
    nextDue: "2026-06-02",
    chargedTo: "Apple Card",
    stackParentMerchant: "apple",
    stackParentName: "Apple",
  },
  {
    id: "spotify",
    name: "SPOT*PREMIUM",
    amount: 11.99,
    interval: 1,
    intervalUnit: "months",
    category: "subs",
    nextDue: "2026-06-10",
    chargedTo: "Prime Visa",
    status: "skipped",
    skipDate: "2026-05-14",
    originalRenewalDate: "2026-06-10",
    nextActiveRenewalDate: "2026-07-10",
  },
];
let auditSavingsSignals = {
  priceHikes: [
    {
      id: "price-netflix",
      providerName: "Netflix",
      merchant: "NETFLIX.COM",
      currentAmount: 19,
      previousMedianAmount: 15,
      pctIncrease: 0.2667,
      confidence: "high",
      detectedAt: "2026-05-10",
    },
  ],
  zombieCandidates: [
    {
      id: "zombie-netflix",
      providerName: "Netflix",
      merchant: "NETFLIX.COM",
      confidence: "high",
      lookbackDays: 120,
      lastActivityDate: "2026-01-11",
      detectedAt: "2026-05-11",
    },
  ],
  trialConversions: [
    {
      id: "trial-spotify",
      providerName: "Spotify",
      merchant: "SPOT*PREMIUM",
      trialAmount: 0,
      paidAmount: 11.99,
      daysSinceConversion: 2,
      conversionDate: "2026-05-12",
      confidence: "high",
    },
  ],
};

vi.mock("../funnelAnalytics.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../funnelAnalytics.js")>();
  return {
    ...actual,
    trackRenewalRestoredWithDate: renewalTelemetryMock.restored,
    trackRenewalPaused: renewalTelemetryMock.paused,
    trackRenewalTrialFlagUsed: renewalTelemetryMock.trialFlag,
  };
});

vi.mock("../contexts/AuditContext.js", () => ({
  useAudit: () => ({
    current: {
      isTest: true,
      demoPortfolio: {
        renewals,
        cards: demoCards,
        bankAccounts: demoBankAccounts,
      },
      parsed: {
        structured: {
          auditSavingsSection: {
            signals: auditSavingsSignals,
          },
        },
      },
    },
  }),
}));

vi.mock("../contexts/PortfolioContext.js", () => ({
  usePortfolio: () => ({
    renewals: [],
    setRenewals: vi.fn(),
    cards: [],
    bankAccounts: [],
    cardAnnualFees: [],
  }),
}));

vi.mock("../contexts/NavigationContext.js", () => ({
  useNavigation: () => navigationMock,
}));

vi.mock("../contexts/SettingsContext.js", () => ({
  useSettings: () => ({
    financialConfig: settingsFinancialConfig,
  }),
}));

vi.mock("../hooks/useResponsiveLayout.js", () => ({
  useResponsiveLayout: () => ({ isNarrowPhone: false, isTablet: false, isLargeTablet: true }),
}));

vi.mock("../useSubscriptions.js", () => ({
  useSubscriptions: () => subscriptionHookMock,
}));

vi.mock("../renewalLedgerLinks/useRenewalLedgerLinks.js", () => ({
  useRenewalLedgerLinks: renewalLedgerLinksHookMock,
}));

vi.mock("../subscription.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../subscription.js")>();
  return {
    ...actual,
    shouldShowGating: () => true,
  };
});

vi.mock("../subscription/useComplimentaryTrialOffer.js", () => ({
  default: () => false,
}));

vi.mock("../rewardsDecisionContext.js", () => ({
  loadRewardDecisionContext: vi.fn(() => new Promise(() => {})),
}));

import { loadRewardDecisionContext } from "../rewardsDecisionContext.js";
import {
  injectOTANegotiationTemplates,
  resetNegotiationTemplatesToBundled,
} from "../negotiation.js";
import {
  grantDecisionSectionRuntimeAuthorization,
  revokeDecisionSectionRuntimeAuthorization,
} from "../../../shared/recordCurrentnessRuntime.js";
import RenewalsTab from "./RenewalsTab";

const TEST_RUNTIME_AUTHORIZATION = Object.freeze({
  releaseId: "renewals-tab-test-release",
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
  if (root) {
    act(() => {
      root?.unmount();
    });
  }
  root = null;
  container?.remove();
  container = null;
  document.body.innerHTML = "";
  resetNegotiationTemplatesToBundled();
  revokeDecisionSectionRuntimeAuthorization("NEGOTIATION_TEMPLATES");
  vi.useRealTimers();
});

beforeEach(() => {
  // Fixtures use absolute 2026 dates (e.g. the skipped Prime Visa sub resumes
  // 2026-07-10), so the suite drifts as the real clock passes those dates.
  // Pin Date only - real timers stay available for act()/waitFor.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-07-09T20:00:00Z"));
  window.localStorage.clear();
  demoCards.splice(0, demoCards.length, { id: "prime", name: "Prime Visa", issuer: "Chase" });
  auditSavingsSignals = {
    priceHikes: [
      {
        id: "price-netflix",
        providerName: "Netflix",
        merchant: "NETFLIX.COM",
        currentAmount: 19,
        previousMedianAmount: 15,
        pctIncrease: 0.2667,
        confidence: "high",
        detectedAt: "2026-05-10",
      },
    ],
    zombieCandidates: [
      {
        id: "zombie-netflix",
        providerName: "Netflix",
        merchant: "NETFLIX.COM",
        confidence: "high",
        lookbackDays: 120,
        lastActivityDate: "2026-01-11",
        detectedAt: "2026-05-11",
      },
    ],
    trialConversions: [
      {
        id: "trial-spotify",
        providerName: "Spotify",
        merchant: "SPOT*PREMIUM",
        trialAmount: 0,
        paidAmount: 11.99,
        daysSinceConversion: 2,
        conversionDate: "2026-05-12",
        confidence: "high",
      },
    ],
  };
  renewals.splice(0, renewals.length,
    {
      id: "netflix",
      name: "NETFLIX.COM",
      amount: 19,
      interval: 1,
      intervalUnit: "months",
      category: "subs",
      nextDue: "2026-06-12",
      chargedTo: "Chase Freedom",
    },
    {
      id: "apple-music",
      name: "Apple Music",
      amount: 10.99,
      interval: 1,
      intervalUnit: "months",
      category: "subs",
      nextDue: "2026-06-01",
      chargedTo: "Apple Card",
      stackParentMerchant: "apple",
      stackParentName: "Apple",
    },
    {
      id: "apple-icloud",
      name: "iCloud+",
      amount: 2.99,
      interval: 1,
      intervalUnit: "months",
      category: "subs",
      nextDue: "2026-06-02",
      chargedTo: "Apple Card",
      stackParentMerchant: "apple",
      stackParentName: "Apple",
    },
    {
      id: "spotify",
      name: "SPOT*PREMIUM",
      amount: 11.99,
      interval: 1,
      intervalUnit: "months",
      category: "subs",
      nextDue: "2026-06-10",
      chargedTo: "Prime Visa",
      status: "skipped",
      skipDate: "2026-05-14",
      originalRenewalDate: "2026-06-10",
      nextActiveRenewalDate: "2026-07-10",
    },
  );
  vi.mocked(loadRewardDecisionContext).mockImplementation(() => new Promise(() => {}));
  subscriptionHookMock.detected = [];
  subscriptionHookMock.dismissSuggestion.mockClear();
  subscriptionHookMock.refreshSuggestions.mockClear();
  subscriptionHookMock.loading = false;
  renewalLedgerLinksHookMock.mockReset();
  renewalLedgerLinksHookMock.mockReturnValue({
    transactions: [],
    matches: {
      byTransactionId: new Map(),
      byRenewalId: new Map(),
      transactionsById: new Map(),
      fingerprintCollisions: new Set(),
    },
    ledgerState: {
      loading: false,
      ready: false,
      stale: false,
      error: null,
      lastSyncedAt: "",
      coverageComplete: false,
    },
    links: {
      store: { schemaVersion: 1, matcherVersion: 1, byRenewalId: {}, updatedAt: "" },
      loading: false,
      ready: true,
      stale: false,
      compatible: true,
      error: null,
      discardedRenewalIds: [],
    },
    storeHealthy: true,
    lifecycleError: null,
  });
  renewalTelemetryMock.restored.mockClear();
  renewalTelemetryMock.paused.mockClear();
  renewalTelemetryMock.trialFlag.mockClear();
  navigationMock.navTo.mockClear();
  window.confirm = vi.fn(() => true);
  window.open = vi.fn();
  HTMLElement.prototype.scrollIntoView = vi.fn();
});

async function renderRenewals({ waitForRewards = false, proEnabled = true } = {}) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root?.render(<RenewalsTab proEnabled={proEnabled} embedded />);
  });
  if (waitForRewards) {
    for (let i = 0; i < 8; i += 1) {
      await act(async () => {
        await Promise.resolve();
      });
    }
  } else {
    await Promise.resolve();
  }
}

function clickSubscriptionOptions(label: string) {
  const more = container?.querySelector(`button[aria-label="Subscription options for ${label}"]`);
  act(() => {
    more?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
}

function clickMenuItem(label: string) {
  const item = Array.from(container?.querySelectorAll('[role="menuitem"]') || []).find((button) => button.textContent === label);
  act(() => {
    item?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
}

function clickButtonContaining(label: string) {
  const button = Array.from(document.body.querySelectorAll("button")).find((item) => item.textContent?.includes(label));
  expect(button).toBeTruthy();
  act(() => {
    button?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
}

function getExpenseNameInput() {
  return document.body.querySelector('input[aria-label="Expense name"]') as HTMLInputElement | null;
}

function getCostInput() {
  return document.body.querySelector('input[aria-label="Cost per cycle"]') as HTMLInputElement | null;
}

describe("RenewalsTab redesign", () => {
  it("renders a top status layer with monthly spend, count, and income percentage", async () => {
    await renderRenewals();

    expect(container?.textContent).toContain("$32.98/mo");
    expect(container?.textContent).toContain("across 3 recurring expenses");
    expect(container?.textContent).toContain("Add Bills");
  });

  it("projects Vault annual fees with the current card name, institution mark, and Vault-owned editing", async () => {
    demoCards.splice(0, demoCards.length, {
      id: "sapphire",
      name: "Chase Sapphire Preferred",
      institution: "Chase",
      issuer: "Chase",
      annualFee: 95,
      annualFeeSource: "user_confirmed",
      annualFeeCurrencyCode: "USD",
    });

    await renderRenewals();

    expect(container?.textContent).toContain("Chase Sapphire Preferred Annual Fee");
    expect(container?.textContent).toContain("Due date needed");
    expect(container?.querySelector("[data-brand-kind='institution'][data-brand-identifier='chase']")).toBeTruthy();

    clickSubscriptionOptions("Chase Sapphire Preferred Annual Fee");
    clickMenuItem("Edit Card in Vault");
    expect(navigationMock.navTo).toHaveBeenCalledWith("portfolio", {
      portfolioView: "vault",
      setupHighlight: "portfolio-vault",
    });
  });

  it("opens spend detail and routes the missing-start prompt to the schedule editor", async () => {
    await renderRenewals();

    const expand = container?.querySelector('button[aria-label="Expand NETFLIX.COM details"]');
    act(() => {
      expand?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(container?.textContent).toContain("Lifetime cost");
    expect(container?.textContent).not.toContain("Since when?");
    clickButtonContaining("Set start date");
    expect(document.body.querySelector('button[aria-label="Subscribed since"]')).toBeTruthy();
  });

  it("opens detected subscriptions in the add form for review before saving", async () => {
    subscriptionHookMock.detected = [
      {
        id: "detected-acura",
        name: "Acura",
        amount: 682,
        interval: 1,
        intervalUnit: "months",
        cadence: "1 months",
        category: "transport",
        source: "Detected from 3 transactions",
        chargedTo: "Prime Visa",
        chargedToId: "prime",
        chargedToType: "card",
        nextDue: "2026-06-08",
        txDate: "2026-05-08",
        lastSeenAt: "2026-05-08",
        dismissalKey: "acura-evidence-v1",
        merchantKey: "acura",
        merchantEntityId: "merchant-acura",
        transactionIds: ["acura-1", "acura-2", "acura-3"],
        occurrenceCount: 3,
        evidenceLevel: "confirmed_recurring",
        amountStability: "stable",
        cycleAmountCents: 68200,
        monthlyAmountCents: 68200,
        annualAmountCents: 818400,
        paymentSource: { id: "prime", type: "card", label: "Prime Visa" },
        seriesId: "acura-series",
        laneId: "acura-lane",
        matchTier: "strong",
        frequency: "monthly",
      },
    ];

    await renderRenewals();

    const addButton = container?.querySelector('button[aria-label="Review suggested recurring expense Acura"]');
    act(() => {
      addButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(subscriptionHookMock.dismissSuggestion).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain("What best describes these charges?");
    const createNewButton = Array.from(document.body.querySelectorAll("button")).find((button) => button.textContent?.includes("Track as new expense"));
    expect(createNewButton).toBeTruthy();
    act(() => {
      createNewButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(getExpenseNameInput()?.value).toBe("Acura");
    expect(getCostInput()?.value).toBe("682");
    expect(document.body.textContent).toContain("Details");

    const clickButtonContaining = (label: string) => {
      const next = Array.from(document.body.querySelectorAll("button")).find((button) => button.textContent?.includes(label));
      expect(next).toBeTruthy();
      act(() => {
        next?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
    };
    clickButtonContaining("Payment");
    const saveButton = Array.from(document.body.querySelectorAll("button")).find((button) => button.textContent?.includes("Add expense & link 3 charges"));
    expect(saveButton).toBeTruthy();
    await act(async () => {
      saveButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    await vi.waitFor(() => expect(subscriptionHookMock.dismissSuggestion).toHaveBeenCalledWith("detected-acura"));
    expect(container?.textContent).toContain("Acura");
    expect(container?.textContent).toContain("Prime Visa");
  });

  it("keeps inactive expenses in their own group and restores cancelled expenses from the row menu", async () => {
    renewals.push({
      id: "old-gym",
      name: "Old Gym",
      amount: 50,
      interval: 1,
      intervalUnit: "months",
      category: "medical",
      nextDue: "2026-06-15",
      chargedTo: "Prime Visa",
      status: "cancelled",
      isCancelled: true,
      cancelledAt: "2026-05-20",
    });

    await renderRenewals();
    expect(container?.textContent).not.toContain("Old Gym");

    const showInactiveButton = Array.from(container?.querySelectorAll("button") || []).find((button) =>
      button.textContent?.includes("Show 1 Inactive Item")
    );
    act(() => {
      showInactiveButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(container?.textContent).toContain("Inactive & History");
    expect(container?.textContent).toContain("Old Gym");

    clickSubscriptionOptions("Old Gym");
    clickMenuItem("Restore Expense");
    expect(document.body.textContent).toContain("Restart date");
    clickButtonContaining("Restore");

    expect(renewalTelemetryMock.restored).toHaveBeenCalledWith({
      surface: "expenses",
      demo: true,
    });
    expect(container?.textContent).toContain("Old Gym");
    expect(container?.textContent).not.toContain("Inactive & History");
  });

  it("fires pause and trial-flag events from their confirm handlers", async () => {
    await renderRenewals();

    clickSubscriptionOptions("Netflix");
    clickMenuItem("Pause Until...");
    expect(document.body.querySelector('[aria-label="Pause expense"]')).toBeTruthy();
    clickButtonContaining("Pause");
    expect(renewalTelemetryMock.paused).toHaveBeenCalledWith({
      surface: "expenses",
      demo: true,
    });

    clickSubscriptionOptions("Spotify");
    clickMenuItem("Edit");
    clickButtonContaining("Schedule");
    const freeTrial = document.body.querySelector('[role="switch"][aria-label="Free trial"]');
    act(() => {
      freeTrial?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    clickButtonContaining("Save");
    expect(renewalTelemetryMock.trialFlag).toHaveBeenCalledWith({
      surface: "expenses",
      source: "edit",
      demo: true,
    });
  });

  it("shows paused expenses in inactive history with a resume action", async () => {
    renewals.push({
      id: "paused-streaming",
      name: "Paused Streaming",
      amount: 20,
      interval: 1,
      intervalUnit: "months",
      category: "subs",
      nextDue: "2026-06-15",
      chargedTo: "Prime Visa",
      status: "paused",
      pausedAt: "2026-06-01",
      pausedUntil: "2026-08-01",
      nextActiveRenewalDate: "2026-08-01",
    });

    await renderRenewals();
    expect(container?.textContent).not.toContain("Paused Streaming");

    clickButtonContaining("Show 1 Inactive Item");

    expect(container?.textContent).toContain("Inactive & History");
    expect(container?.textContent).toContain("Paused Streaming");
    expect(container?.textContent).toContain("Paused - resumes 08-01-2026");

    clickSubscriptionOptions("Paused Streaming");
    expect(container?.textContent).toContain("Resume Now");
  });

  it("refreshes detected subscriptions from the bills status actions", async () => {
    auditSavingsSignals = { priceHikes: [], zombieCandidates: [], trialConversions: [] };
    await renderRenewals();

    const actionRow = container?.querySelector('[data-status-action-row="true"]');
    const addButton = Array.from(actionRow?.querySelectorAll("button") || []).find((button) => button.textContent?.includes("Add Bills"));
    const cardOptionsButton = actionRow?.querySelector('button[aria-label="Open card options"]');
    expect(actionRow).toBeTruthy();
    expect(addButton).toBeTruthy();
    expect(cardOptionsButton).toBeTruthy();
    expect(actionRow?.contains(cardOptionsButton || null)).toBe(true);
    expect(container?.textContent).not.toContain("Show Best Cards");
    expect(container?.textContent).not.toContain("Refresh detected");

    act(() => {
      cardOptionsButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(container?.textContent).toContain("Show Best Cards");
    const refreshButton = container?.querySelector('button[aria-label="Refresh detected bills"]');
    expect(refreshButton).toBeTruthy();
    expect(refreshButton?.closest('[role="menu"]')).toBeTruthy();

    act(() => {
      refreshButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(subscriptionHookMock.refreshSuggestions).toHaveBeenCalledTimes(1);
  });

  it("places the PRO banner and audit snapshot note before the active list", async () => {
    await renderRenewals({ proEnabled: false });

    const pageText = container?.textContent || "";
    expect(pageText.indexOf("Find bills you forgot to track")).toBeGreaterThan(-1);
    expect(pageText.indexOf("Find bills you forgot to track")).toBeLessThan(pageText.indexOf("Next due"));
    expect(pageText.indexOf("Find bills you forgot to track")).toBeLessThan(pageText.indexOf("Changes here are included in your audit snapshot"));
    expect(pageText.indexOf("Find bills you forgot to track")).toBeLessThan(pageText.indexOf("Active Renewals"));
    expect(pageText.indexOf("Changes here are included in your audit snapshot")).toBeLessThan(pageText.indexOf("Active Renewals"));
  });

  it("anchors the add-subscription form below the status action row and closes it cleanly", async () => {
    await renderRenewals({ proEnabled: false });

    const addButton = Array.from(container?.querySelectorAll("button") || []).find((button) => button.textContent?.includes("Add Bills"));
    act(() => {
      addButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    const openText = document.body.textContent || "";
    expect(openText).toContain("Close Add Form");
    expect(openText).toContain("Details");
    expect(openText).toContain("Cancel");
    expect(document.body.querySelector('[data-manual-entry-dialog="true"]')).toBeTruthy();

    const firstStepFooter = document.body.querySelector("[data-add-renewal-footer='true']");
    const nextButton = Array.from(firstStepFooter?.querySelectorAll("button") || []).find((button) => button.textContent?.includes("Next"));
    act(() => {
      nextButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    const addFooter = document.body.querySelector("[data-add-renewal-footer='true']");
    expect(Array.from(addFooter?.querySelectorAll("button") || []).some((button) => button.textContent === "Cancel")).toBe(false);
    expect(document.body.textContent).toContain("Back");
    expect(document.body.textContent).toContain("Next");

    const backButton = Array.from(addFooter?.querySelectorAll("button") || []).find((button) => button.textContent?.includes("Back"));
    act(() => {
      backButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    const cancelButton = Array.from(document.body.querySelectorAll("button")).find((button) => button.textContent === "Cancel");
    act(() => {
      cancelButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(container?.textContent).toContain("Add Bills");
    expect(document.body.querySelector('[data-manual-entry-dialog="true"]')).toBeNull();
  });

  it("surfaces Phase 2B signals in the top layer and inline rows", async () => {
    await renderRenewals();

    expect(container?.textContent).toContain("Netflix Price Increased");
    expect(container?.textContent).toContain("$15.00 → $19.00");
    expect(container?.textContent).not.toContain("$15.00 -> $19.00");
    expect(container?.textContent).toContain("Spotify Converted");
    expect(container?.textContent).toContain("Netflix May Be Unused");
    expect(container?.textContent).toContain("Skipped Renewal");
    expect(container?.textContent).toContain("Price Up 26.7%");
    expect(container?.querySelector("[data-signal-layout='compact-grid']")).toBeTruthy();
  });

  it("offers the alert playbook for Comcast but not City Electric", async () => {
    expect(injectOTANegotiationTemplates([{
      merchant: "Comcast",
      aliases: ["Comcast"],
      type: "ISP",
      tactic: "Review the current account options before making a change.",
    }])).toBe(true);
    authorizeDecisionSection("NEGOTIATION_TEMPLATES");
    renewals.splice(0, renewals.length,
      { id: "comcast", name: "Comcast", amount: 79.99, interval: 1, intervalUnit: "months", category: "subs", nextDue: "2026-08-18" },
      { id: "city-electric", name: "City Electric", amount: 91.22, interval: 1, intervalUnit: "months", category: "housing", nextDue: "2026-08-10" },
    );
    auditSavingsSignals = {
      priceHikes: [
        { id: "price-comcast", providerName: "Comcast", merchant: "Comcast", currentAmount: 89.99, previousMedianAmount: 79.99, pctIncrease: 0.125, confidence: "high", detectedAt: "2026-07-18" },
        { id: "price-city-electric", providerName: "City Electric", merchant: "City Electric", currentAmount: 91.22, previousMedianAmount: 84.17, pctIncrease: 0.0838, confidence: "high", detectedAt: "2026-07-10" },
      ],
      zombieCandidates: [],
      trialConversions: [],
    };
    await renderRenewals();

    const topSignals = container?.querySelector("aside");
    const comcastAlert = Array.from(topSignals?.querySelectorAll<HTMLElement>("[data-severity]") || [])
      .find((card) => card.textContent?.includes("Comcast Price Increased"));
    const utilityAlert = Array.from(topSignals?.querySelectorAll<HTMLElement>("[data-severity]") || [])
      .find((card) => card.textContent?.includes("City Electric Price Increased"));
    const playbook = Array.from(comcastAlert?.querySelectorAll<HTMLButtonElement>("button") || [])
      .find((button) => button.textContent === "Negotiate Bill");

    expect(playbook).toBeTruthy();
    const actionRow = comcastAlert?.querySelector<HTMLElement>("[data-signal-actions-below='true']");
    expect(comcastAlert?.querySelector("[data-signal-inline-actions='true']")).toBeNull();
    expect(actionRow?.textContent).toContain("Negotiate Bill");
    expect(actionRow?.textContent).toContain("Review");
    expect(utilityAlert?.textContent).not.toContain("Negotiate Bill");

    act(() => playbook?.click());
    expect(document.body.textContent).toContain("$79.99/mo · Negotiation playbook");
    expect(document.body.textContent).toContain("Suggested Approach");
  });

  it("offers the ledger price-review playbook for Comcast but not City Electric through parent wiring", async () => {
    expect(injectOTANegotiationTemplates([{
      merchant: "Comcast",
      aliases: ["Comcast"],
      type: "ISP",
      tactic: "Review the current account options before making a change.",
    }])).toBe(true);
    authorizeDecisionSection("NEGOTIATION_TEMPLATES");
    renewals.splice(0, renewals.length,
      { id: "comcast", name: "Comcast", amount: 79.99, interval: 1, intervalUnit: "months", category: "subs", nextDue: "2026-08-18" },
      { id: "city-electric", name: "City Electric", amount: 91.22, interval: 1, intervalUnit: "months", category: "housing", nextDue: "2026-08-10" },
    );
    auditSavingsSignals = { priceHikes: [], zombieCandidates: [], trialConversions: [] };
    const comcastTransaction = { id: "txn-comcast-price-review", date: "2026-07-18", amount: 89.99, merchantName: "Comcast" };
    const cityElectricTransaction = { id: "txn-city-electric-price-review", date: "2026-07-17", amount: 91.22, merchantName: "City Electric" };
    const priceReviewMatch = (transactionId: string, renewalId: string) => ({
      transactionId,
      renewalId,
      competingRenewalIds: [],
      state: "linked" as const,
      reasons: ["amount_changed" as const],
      priceReview: true,
    });
    const comcastMatch = priceReviewMatch(comcastTransaction.id, "comcast");
    const cityElectricMatch = priceReviewMatch(cityElectricTransaction.id, "city-electric");
    renewalLedgerLinksHookMock.mockReturnValue({
      transactions: [comcastTransaction, cityElectricTransaction],
      matches: {
        byTransactionId: new Map([
          [comcastTransaction.id, comcastMatch],
          [cityElectricTransaction.id, cityElectricMatch],
        ]),
        byRenewalId: new Map([
          ["comcast", [comcastMatch]],
          ["city-electric", [cityElectricMatch]],
        ]),
        transactionsById: new Map([
          [comcastTransaction.id, comcastTransaction],
          [cityElectricTransaction.id, cityElectricTransaction],
        ]),
        fingerprintCollisions: new Set(),
      },
      ledgerState: {
        loading: false,
        ready: true,
        stale: false,
        error: null,
        lastSyncedAt: "2026-07-18T12:00:00Z",
        coverageComplete: true,
      },
      links: {
        store: { schemaVersion: 1, matcherVersion: 1, byRenewalId: {}, updatedAt: "" },
        loading: false,
        ready: true,
        stale: false,
        compatible: true,
        error: null,
        discardedRenewalIds: [],
      },
      storeHealthy: true,
      lifecycleError: null,
    });
    await renderRenewals();

    for (const merchant of ["Comcast", "City Electric"]) {
      const expand = container?.querySelector('button[aria-label="Expand ' + merchant + ' details"]');
      expect(expand).toBeTruthy();
      act(() => {
        expand?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
    }

    const rows = Array.from(container?.querySelectorAll<HTMLElement>("[data-renewal-row-shell='true']") || []);
    const comcastRow = rows.find((row) => row.textContent?.includes("Comcast"));
    const utilityRow = rows.find((row) => row.textContent?.includes("City Electric"));
    const playbook = Array.from(comcastRow?.querySelectorAll<HTMLButtonElement>("button") || [])
      .find((button) => button.textContent === "Negotiate Bill");

    expect(comcastRow?.textContent).toContain("Price Change to Review");
    expect(playbook).toBeTruthy();
    expect(utilityRow?.textContent).toContain("Price Change to Review");
    expect(utilityRow?.textContent).not.toContain("Negotiate Bill");

    act(() => playbook?.click());
    expect(document.body.textContent).toContain("$79.99/mo · Negotiation playbook");
    expect(document.body.textContent).toContain("Suggested Approach");
  });

  it("opens, focuses, and scrolls to the first matching price-hike row", async () => {
    await renderRenewals();

    const reviewPriceHikes = container?.querySelector("[data-review-price-hikes='true']");
    act(() => {
      reviewPriceHikes?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    const netflixRow = Array.from(container?.querySelectorAll<HTMLElement>("[data-renewal-review-key]") || [])
      .find((row) => row.textContent?.includes("Netflix"));
    expect(netflixRow?.textContent).toContain("Lifetime cost");

    await act(async () => {
      await new Promise((resolve) => window.setTimeout(resolve, 30));
    });
    expect(HTMLElement.prototype.scrollIntoView).toHaveBeenCalled();
    expect(document.activeElement).toBe(netflixRow);
  });

  it("dismisses an inline audit signal and its matching top card", async () => {
    await renderRenewals();

    const inlineDismiss = Array.from(container?.querySelectorAll<HTMLButtonElement>("button[aria-label='Dismiss signal']") || [])
      .find((button) => button.closest("[data-renewal-row-shell='true']")?.textContent?.includes("Netflix"));
    act(() => {
      inlineDismiss?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(container?.textContent).not.toContain("Price Up 26.7%");
    expect(container?.textContent).not.toContain("Netflix Price Increased");
    expect(container?.textContent).toContain("Netflix May Be Unused");
  });

  it("keeps subscription savings collapsed beneath Active Renewals until opened", async () => {
    await renderRenewals();

    const savings = container?.querySelector("[data-subscription-savings='true']") as HTMLElement | null;
    const toggle = savings?.querySelector("button[aria-expanded='false']");
    expect(savings).toBeTruthy();
    expect((container?.textContent || "").indexOf("Active Renewals")).toBeLessThan((container?.textContent || "").indexOf("Subscription Savings"));
    expect(savings?.textContent).not.toContain("Netflix");

    act(() => {
      toggle?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(savings?.querySelector("button[aria-expanded='true']")).toBeTruthy();
    expect(savings?.textContent).toContain("Netflix");
  });

  it("orders top signals by severity before recency and missed rewards", async () => {
    window.localStorage.setItem("cashflow:showBestCardChip", "1");
    vi.mocked(loadRewardDecisionContext).mockResolvedValueOnce({
      activeOffers: [],
      signupBonusProgress: [],
      missedRewards: {
        totalMissedValue: 8,
        monthlyTotals: [{ month: "2026-05", missedValue: 8 }],
        details: [{ date: "2026-05-14", merchantName: "Netflix", optimalCard: "Prime Visa", delta: 8 }],
      },
    } as never);
    await renderRenewals({ waitForRewards: true });

    const signals = Array.from(container?.querySelectorAll("[data-severity]") || []).map((node) => node.textContent || "");
    const trialIndex = signals.findIndex((text) => text.includes("Spotify Converted"));
    const priceIndex = signals.findIndex((text) => text.includes("Netflix Price Increased"));
    const zombieIndex = signals.findIndex((text) => text.includes("Netflix May Be Unused"));
    const missedIndex = signals.findIndex((text) => text.includes("$8.00 Missed Rewards This Month"));

    expect(trialIndex).toBeGreaterThanOrEqual(0);
    expect(priceIndex).toBeGreaterThan(trialIndex);
    expect(zombieIndex).toBeGreaterThan(priceIndex);
    expect(missedIndex).toBeGreaterThan(zombieIndex);
  });

  it("hides missed rewards while Best Card callouts are hidden", async () => {
    auditSavingsSignals = { priceHikes: [], zombieCandidates: [], trialConversions: [] };
    vi.mocked(loadRewardDecisionContext).mockResolvedValueOnce({
      activeOffers: [],
      signupBonusProgress: [],
      missedRewards: {
        totalMissedValue: 8,
        monthlyTotals: [{ month: "2026-05", missedValue: 8 }],
        details: [{ date: "2026-05-14", merchantName: "Netflix", optimalCard: "Prime Visa", delta: 8 }],
      },
    } as never);
    await renderRenewals({ waitForRewards: true });

    expect(container?.textContent).not.toContain("Missed Rewards This Month");
    expect(container?.textContent).not.toContain("Top opportunity: use Prime Visa");

    const cardOptions = container?.querySelector('button[aria-label="Open card options"]');
    act(() => {
      cardOptions?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    const showBestCards = Array.from(container?.querySelectorAll('[role="menu"] button') || []).find((button) => button.textContent?.includes("Show Best Cards"));
    act(() => {
      showBestCards?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(container?.textContent).toContain("$8.00 Missed Rewards This Month");
    expect(container?.textContent).toContain("Top opportunity: use Prime Visa");
  });

  it("keeps non-renewal missed rewards out of the Bills signal layer", async () => {
    auditSavingsSignals = { priceHikes: [], zombieCandidates: [], trialConversions: [] };
    vi.mocked(loadRewardDecisionContext).mockResolvedValueOnce({
      activeOffers: [],
      signupBonusProgress: [],
      missedRewards: {
        totalMissedValue: 27.47,
        monthlyTotals: [{ month: "2026-05", missedValue: 27.47 }],
        details: [{ date: "2026-05-22", merchantName: "Greyhound", optimalCard: "Venture Rewards", delta: 27.47 }],
      },
    } as never);
    await renderRenewals({ waitForRewards: true });

    expect(container?.textContent).not.toContain("Missed Rewards This Month");
    expect(container?.textContent).not.toContain("Greyhound");
    expect(container?.textContent).not.toContain("Venture Rewards");
  });

  it("uses subscription rows without a Standalone tag and renders stack plus skipped state", async () => {
    await renderRenewals();

    expect(container?.textContent).toContain("Apple");
    expect(container?.textContent).toContain("$13.98");
    expect(container?.textContent).toContain("Monthly run rate · 2 subscriptions");
    expect(container?.textContent).toContain("Skipped. Resumes 07-10-2026");
    expect(container?.textContent).not.toContain("Standalone");
    expect(container?.querySelector('button[aria-label="Edit Netflix"]')).toBeNull();
    expect(container?.querySelector('button[aria-label="Subscription options for Netflix"]')).not.toBeNull();
  });

  it("labels a mixed-cadence stack total as a monthly run rate", async () => {
    const annualChild = renewals.find((renewal) => renewal.id === "apple-icloud");
    if (!annualChild) throw new Error("Expected annual stack fixture");
    annualChild.amount = 120;
    annualChild.interval = 1;
    annualChild.intervalUnit = "years";

    await renderRenewals();

    expect(container?.textContent).toContain("$20.99");
    expect(container?.textContent).toContain("Monthly run rate · 2 subscriptions");
  });

  it("expands and collapses stack parents while rendering children as child rows", async () => {
    await renderRenewals();

    expect(container?.querySelector("[data-variant='flat-child']")).toBeNull();
    const expand = container?.querySelector('button[aria-label="Expand Apple stack"]');
    act(() => {
      expand?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(container?.querySelectorAll("[data-variant='flat-child']").length).toBe(2);
    expect(container?.textContent).toContain("Apple Music");
    expect(container?.textContent).toContain("iCloud+");
    expect(container?.textContent).not.toContain("Next: Apple Music on 06-01-2026");

    act(() => {
      container?.querySelector('button[aria-label="Collapse Apple stack"]')?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(container?.querySelector("[data-variant='flat-child']")).toBeNull();
  });

  it("renders skipped rows dimmed with resume in overflow and excludes skipped spend from status", async () => {
    await renderRenewals();

    expect(container?.textContent).toContain("$32.98/mo");
    expect(container?.textContent).toContain("across 3 recurring expenses");
    expect(container?.textContent).not.toContain("$44.97/mo");
    const spotifyRow = Array.from(container?.querySelectorAll("[data-variant='flat']") || []).find((node) => node.textContent?.includes("Spotify")) as HTMLElement | undefined;
    expect(spotifyRow?.parentElement?.style.opacity).toBe("0.72");

    const more = container?.querySelector('button[aria-label="Subscription options for Spotify"]');
    act(() => {
      more?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(container?.textContent).toContain("Resume Now");
  });

  it("withholds best-card callouts when renewal category evidence is untrusted", async () => {
    vi.setSystemTime(new Date("2026-07-27T20:00:00Z"));
    auditSavingsSignals = { priceHikes: [], zombieCandidates: [], trialConversions: [] };
    await renderRenewals();

    expect(container?.textContent).toContain("Card Options");
    expect(container?.textContent).not.toContain("Show Best Cards");
    expect(container?.querySelector("[data-subscription-row-recommendation='true']")).toBeNull();
    expect(container?.textContent).not.toContain("Best card:");

    const cardOptions = container?.querySelector('button[aria-label="Open card options"]');
    act(() => {
      cardOptions?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    const showBestCards = Array.from(container?.querySelectorAll('[role="menu"] button') || []).find((button) => button.textContent?.includes("Show Best Cards"));
    act(() => {
      showBestCards?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(container?.textContent).not.toContain("Hide Best Cards");
    expect(container?.querySelector("[data-subscription-row-recommendation='true']")).toBeNull();
    expect(container?.textContent).not.toContain("Best card:");
    expect(container?.textContent).not.toContain("Change card");
    expect(container?.textContent).not.toContain("Switch card");
  });

  it("withholds expanded-stack recommendations without trusted category evidence", async () => {
    vi.setSystemTime(new Date("2026-07-27T20:00:00Z"));
    auditSavingsSignals = { priceHikes: [], zombieCandidates: [], trialConversions: [] };
    await renderRenewals();

    const cardOptions = container?.querySelector('button[aria-label="Open card options"]');
    act(() => {
      cardOptions?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    const showBestCards = Array.from(container?.querySelectorAll('[role="menu"] button') || []).find((button) => button.textContent?.includes("Show Best Cards"));
    act(() => {
      showBestCards?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    act(() => {
      container?.querySelector('button[aria-label="Expand Apple stack"]')?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    const childRecommendations = Array.from(container?.querySelectorAll("[data-variant='flat-child'] [data-subscription-row-recommendation='true']") || []);
    expect(childRecommendations).toHaveLength(0);
    expect(container?.textContent).not.toContain("Prime Visa");
  });

  it("opens row overflow with full labels and closes it with Escape", async () => {
    await renderRenewals();

    const more = container?.querySelector('button[aria-label="Subscription options for Netflix"]');
    act(() => {
      more?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    const menu = container?.querySelector('[role="menu"]');
    expect(menu).toBeTruthy();
    expect(Array.from(menu?.querySelectorAll('[role="menuitem"]') || []).map((item) => item.textContent)).toEqual([
      "Edit",
      "Choose Stack",
      "Link to Ledger",
      "Pause Until...",
      "Skip Next Renewal",
      "Cancel Subscription",
      "Delete Subscription",
    ]);

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(container?.querySelector('[role="menu"]')).toBeNull();
  });

  it("opens Ledger tracking and confirms cancel and delete requests", async () => {
    await renderRenewals();

    clickSubscriptionOptions("Netflix");
    clickMenuItem("Link to Ledger");
    const drawer = document.body.querySelector<HTMLElement>('[role="dialog"][aria-label="Review matches for NETFLIX.COM"]');
    expect(drawer).toBeTruthy();
    const closeDrawer = Array.from(drawer?.querySelectorAll<HTMLButtonElement>("button") || [])
      .find((button) => button.textContent === "Cancel");
    act(() => closeDrawer?.click());

    vi.mocked(window.confirm).mockReturnValue(false);
    clickSubscriptionOptions("Netflix");
    clickMenuItem("Cancel Subscription");
    expect(window.confirm).toHaveBeenLastCalledWith('Mark "NETFLIX.COM" cancelled?');

    clickSubscriptionOptions("Netflix");
    clickMenuItem("Delete Subscription");
    expect(window.confirm).toHaveBeenLastCalledWith('Delete "NETFLIX.COM"? This cannot be undone.');
  });

  it("opens staged stack assignment and custom stack creation flows", async () => {
    await renderRenewals();

    const more = container?.querySelector('button[aria-label="Subscription options for Netflix"]');
    act(() => {
      more?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    const changeStack = Array.from(container?.querySelectorAll('[role="menuitem"]') || []).find((button) => button.textContent?.includes("Choose Stack"));
    act(() => {
      changeStack?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(document.body.querySelector("[data-stack-assignment-sheet='true']")).toBeTruthy();
    expect(document.body.textContent).toContain("Stack Assignment");

    const select = document.body.querySelector("[data-stack-assignment-sheet='true'] button[aria-haspopup='listbox']");
    act(() => {
      select?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(document.body.textContent).toContain("Create New Stack");
    const createOption = Array.from(document.body.querySelectorAll("[role='option']")).find((button) => button.textContent?.includes("Create New Stack"));
    act(() => {
      createOption?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(document.body.querySelector("[data-create-stack-modal='true']")).toBeTruthy();
    const input = document.body.querySelector("[data-create-stack-modal='true'] input") as HTMLInputElement | null;
    act(() => {
      input?.dispatchEvent(new InputEvent("input", { bubbles: true, data: "Household streaming" }));
    });
    if (input) {
      input.value = "Household streaming";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    }
    expect(document.body.textContent).toContain("Create Stack");
  });

  it("bulk-updates the payment method for every subscription in a stack", async () => {
    await renderRenewals();

    clickSubscriptionOptions("Apple");
    clickMenuItem("Edit Associated Card");

    const sheet = document.body.querySelector("[data-stack-card-edit-sheet='true']");
    expect(sheet).toBeTruthy();
    expect(sheet?.textContent).toContain("Updates 2 subscriptions");

    const select = sheet?.querySelector("button[aria-haspopup='listbox']");
    act(() => {
      select?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    const primeOption = Array.from(document.body.querySelectorAll("[role='option']")).find((option) =>
      option.textContent?.includes("Prime Visa")
    );
    act(() => {
      primeOption?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    const apply = Array.from(sheet?.querySelectorAll("button") || []).find((button) => button.textContent === "Apply To All");
    act(() => {
      apply?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(document.body.querySelector("[data-stack-card-edit-sheet='true']")).toBeNull();

    act(() => {
      container?.querySelector('button[aria-label="Expand Apple stack"]')?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    const childRows = Array.from(container?.querySelectorAll("[data-variant='flat-child']") || []);
    expect(childRows.length).toBe(2);
    for (const childRow of childRows) {
      expect(childRow.textContent).toContain("Prime Visa");
    }
  });

  it("moves a stacked child to standalone through Choose Stack without changing its sibling", async () => {
    await renderRenewals();

    act(() => {
      container?.querySelector('button[aria-label="Expand Apple stack"]')?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(container?.querySelectorAll("[data-variant='flat-child']").length).toBe(2);

    act(() => {
      container?.querySelector('button[aria-label="Subscription options for Apple Music"]')?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    const chooseStack = Array.from(container?.querySelectorAll('[role="menuitem"]') || []).find((button) =>
      button.textContent?.includes("Choose Stack")
    );
    act(() => {
      chooseStack?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    const sheet = document.body.querySelector("[data-stack-assignment-sheet='true']");
    expect(sheet).toBeTruthy();
    act(() => {
      sheet?.querySelector<HTMLButtonElement>("button[aria-haspopup='listbox']")?.click();
    });
    const standalone = Array.from(document.body.querySelectorAll<HTMLElement>("[role='option']"))
      .find((option) => option.textContent?.includes("No stack (standalone)"));
    act(() => standalone?.click());
    const saveStack = Array.from(document.body.querySelectorAll<HTMLButtonElement>("[data-stack-assignment-sheet='true'] button"))
      .find((button) => button.textContent === "Save Stack");
    act(() => saveStack?.click());

    expect(document.body.querySelector("[data-stack-assignment-sheet='true']")).toBeNull();
    expect(container?.querySelectorAll("[data-variant='flat-child']").length).toBe(1);
    expect(container?.textContent).toContain("Apple Music");
    expect(container?.textContent).toContain("iCloud+");
    expect(container?.textContent).toContain("$2.99");
    expect(container?.textContent).not.toContain("$13.98");
  });

  it("opens the edit form from a standalone row overflow action", async () => {
    await renderRenewals();

    clickSubscriptionOptions("Netflix");
    clickMenuItem("Edit");
    expect(getExpenseNameInput()?.value).toBe("NETFLIX.COM");
    expect(getCostInput()?.value).toBe("19");
    expect(getExpenseNameInput()?.style.textAlign).toBe("right");
    expect(getCostInput()?.style.textAlign).toBe("right");

    clickButtonContaining("Schedule");
    expect(document.body.querySelector<HTMLSelectElement>('select[aria-label="Interval count"]')?.style.textAlign).toBe("right");
    expect(document.body.querySelector<HTMLSelectElement>('select[aria-label="Interval unit"]')?.style.textAlign).toBe("right");
    expect(document.body.querySelector<HTMLButtonElement>('button[aria-label="Next due date"]')?.style.textAlign).toBe("right");
    expect(document.body.querySelector<HTMLButtonElement>('button[aria-label="Subscribed since"]')?.style.textAlign).toBe("right");

    clickButtonContaining("Payment");
    expect(document.body.querySelector<HTMLInputElement>('input[aria-label="Notes"]')?.style.textAlign).toBe("right");
  });

  it("opens the edit form from a stacked child row overflow action", async () => {
    await renderRenewals();

    act(() => {
      container?.querySelector('button[aria-label="Expand Apple stack"]')?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    clickSubscriptionOptions("Apple Music");
    clickMenuItem("Edit");
    expect(getExpenseNameInput()?.value).toBe("Apple Music");
    expect(getCostInput()?.value).toBe("10.99");
  });

  it("binds Edit to the clicked row instead of the adjacent or previously edited row", async () => {
    renewals.splice(0, renewals.length,
      {
        id: "weekly-parking",
        name: "Weekly Parking",
        amount: 8,
        interval: 1,
        intervalUnit: "weeks",
        category: "transport",
        nextDue: "2026-05-27",
      },
      {
        id: "internet",
        name: "Internet",
        amount: 68,
        interval: 1,
        intervalUnit: "months",
        category: "subs",
        nextDue: "2026-06-11",
      }
    );
    await renderRenewals();

    clickSubscriptionOptions("Weekly Parking");
    clickMenuItem("Edit");
    expect(getExpenseNameInput()?.value).toBe("Weekly Parking");
    expect(getCostInput()?.value).toBe("8");

    act(() => {
      Array.from(container?.querySelectorAll("button") || [])
        .find((button) => button.textContent?.includes("Cancel"))
        ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    clickSubscriptionOptions("Internet");
    clickMenuItem("Edit");
    expect(getExpenseNameInput()?.value).toBe("Internet");
    expect(getCostInput()?.value).toBe("68");
  });

  it("advances skipped monthly and weekly renewals by one cadence interval in rendered state", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-05-16T12:00:00Z"));
    renewals.splice(0, renewals.length,
      {
        id: "monthly-service",
        name: "Monthly Service",
        amount: 15,
        interval: 1,
        intervalUnit: "months",
        category: "subs",
        nextDue: "2026-05-17",
      },
      {
        id: "weekly-service",
        name: "Weekly Service",
        amount: 10,
        interval: 1,
        intervalUnit: "weeks",
        category: "subs",
        nextDue: "2026-05-27",
      }
    );

    try {
      await renderRenewals();
      expect(container?.textContent).toContain("May 17, 2026");
      expect(container?.textContent).toContain("May 27, 2026");

      clickSubscriptionOptions("Monthly Service");
      clickMenuItem("Skip Next Renewal");
      expect(window.confirm).toHaveBeenLastCalledWith(
        'Skip "Monthly Service" on 05-17-2026? It resumes on 06-17-2026.'
      );
      expect(container?.textContent).toContain("Skipped. Resumes 06-17-2026");
      expect(container?.textContent).toContain("June 17, 2026");

      clickSubscriptionOptions("Weekly Service");
      clickMenuItem("Skip Next Renewal");
      expect(window.confirm).toHaveBeenLastCalledWith(
        'Skip "Weekly Service" on 05-27-2026? It resumes on 06-03-2026.'
      );
      expect(container?.textContent).toContain("Skipped. Resumes 06-03-2026");
      expect(container?.textContent).toContain("June 3, 2026");
    } finally {
      vi.useRealTimers();
    }
  });

  it("renders bundle opportunities in the status signal stack", async () => {
    auditSavingsSignals = {
      priceHikes: [],
      zombieCandidates: [],
      trialConversions: [],
      bundleOpportunities: [
        {
          id: "bundle-apple-one",
          providerName: "Apple",
          bundleName: "Apple One",
          serviceCount: 2,
          currentMonthlyAmount: 42,
          bundleMonthlyAmount: 37.95,
          savingsMonthlyAmount: 4.05,
          detectedAt: "2026-05-12",
        },
      ],
    } as any;
    await renderRenewals();

    expect(container?.textContent).toContain("Bundle Opportunity: Apple One");
    expect(container?.textContent).toContain("Save $4.05/mo");
  });

  it("renders an empty status state with add expense CTA when there are no subscriptions", async () => {
    renewals.splice(0, renewals.length);
    await renderRenewals({ proEnabled: false });

    expect(container?.textContent).not.toContain("Add Bills");
    expect(container?.textContent).not.toContain("Show Best Cards");
    expect(container?.textContent).not.toContain("$0.00/mo");
    expect(container?.textContent).not.toContain("across 0 recurring expenses");
    expect(container?.querySelector("[data-empty-state-variant='firstUse']")).toBeTruthy();
    expect(container?.textContent).toContain("Track Every Dollar");
    expect(container?.textContent).toContain("Add an Expense");
    expect(container?.textContent).toContain("Find bills automatically");
    expect(container?.textContent).toContain("Tip: Catalyst auto-detects most bills if you connect your bank.");
    expect(container?.textContent).not.toContain("Active Renewals");
  });

  it("places the compact PRO upsell above the empty cash-flow CTA", async () => {
    renewals.splice(0, renewals.length);
    await renderRenewals({ proEnabled: false });

    const text = container?.textContent || "";
    expect(text).toContain("Track Every Dollar");
    expect(text).toContain("Find bills automatically");
    expect(text).not.toContain("Changes here are included in your audit snapshot");
    expect(text.indexOf("Find bills automatically")).toBeLessThan(text.indexOf("Track Every Dollar"));
  });

  it("places the PRO upsell near the status layer before the audit banner when populated", async () => {
    await renderRenewals({ proEnabled: false });

    const text = container?.textContent || "";
    expect(text).toContain("Find bills you forgot to track");
    expect(text).toContain("Next due");
    expect(text).toContain("Changes here are included in your audit snapshot");
    expect(text).toContain("Active Renewals");
    expect(text.indexOf("Find bills you forgot to track")).toBeLessThan(text.indexOf("Next due"));
    expect(text.indexOf("Find bills you forgot to track")).toBeLessThan(text.indexOf("Changes here are included in your audit snapshot"));
    expect(text.indexOf("Find bills you forgot to track")).toBeLessThan(text.indexOf("Active Renewals"));
    expect(text.indexOf("Changes here are included in your audit snapshot")).toBeLessThan(text.indexOf("Active Renewals"));
  });
});
