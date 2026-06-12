/* @vitest-environment jsdom */

import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import DailyBriefCard from "./DailyBriefCard.js";
import MetricsBar from "./MetricsBar.js";
import { SafeToSpendCard } from "./SafeToSpendCard.js";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const mocks = vi.hoisted(() => ({
  renewals: [] as Array<Record<string, unknown>>,
  cards: [] as Array<Record<string, unknown>>,
  financialConfig: {} as Record<string, unknown>,
  privacyMode: false,
}));

vi.mock("../contexts/PortfolioContext.js", () => ({
  usePortfolio: () => ({
    renewals: mocks.renewals,
    cards: mocks.cards,
  }),
}));

vi.mock("../contexts/SettingsContext.js", () => ({
  useSettings: () => ({
    financialConfig: mocks.financialConfig,
  }),
}));

vi.mock("../privacyDisplay.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../privacyDisplay.js")>()),
  usePrivacyMode: () => mocks.privacyMode,
}));

let root: Root | null = null;
let container: HTMLDivElement | null = null;

function render(element: React.ReactNode) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root?.render(element);
  });
}

function text() {
  return document.body.textContent || "";
}

beforeEach(() => {
  mocks.renewals = [];
  mocks.cards = [];
  mocks.financialConfig = {};
  mocks.privacyMode = false;
});

afterEach(() => {
  if (root) act(() => root?.unmount());
  root = null;
  container?.remove();
  container = null;
  document.body.innerHTML = "";
});

describe("Dashboard money cards", () => {
  it("renders SafeToSpendCard with protected deductions and exact safe amount", () => {
    mocks.financialConfig = { weeklySpendAllowance: 400, emergencyFloor: 1000 };
    mocks.renewals = [{ id: "rent", name: "Rent", amount: 1200, nextDue: "2026-06-20" }];
    mocks.cards = [{ id: "card-1", name: "Freedom", balance: 2500, minPayment: 75 }];

    render(<SafeToSpendCard spendableCash={4000} ccDebt={2500} />);

    expect(text()).toContain("Safe to Spend");
    expect(text()).toContain("$1,200 bills + $75 CC min + $1,400 floor");
    expect(text()).toContain("$1,325");
  });

  it("masks SafeToSpendCard deductions and safe amount in privacy mode", () => {
    mocks.privacyMode = true;
    mocks.financialConfig = { weeklySpendAllowance: 400, emergencyFloor: 1000 };
    mocks.renewals = [{ id: "rent", name: "Rent", amount: 1200, nextDue: "2026-06-20" }];
    mocks.cards = [{ id: "card-1", name: "Freedom", balance: 2500, minPayment: 75 }];

    render(<SafeToSpendCard spendableCash={4000} ccDebt={2500} />);

    expect(text()).toContain("$•••••• bills + $•••••• CC min + $•••••• floor");
    expect(text()).toContain("$••••••");
    expect(text()).not.toContain("$1,200");
    expect(text()).not.toContain("$75");
    expect(text()).not.toContain("$1,400");
    expect(text()).not.toContain("$1,325");
  });

  it("renders SafeToSpendCard empty-data fallback when no deductions exist", () => {
    render(<SafeToSpendCard spendableCash={0} ccDebt={0} />);

    expect(text()).toContain("No upcoming deductions detected");
    expect(text()).toContain("$0");
  });

  it("renders DailyBriefCard with exact payday, bill, and pace outputs", () => {
    render(
      <DailyBriefCard
        visible
        safetyColor="#2ECC71"
        isSmallPhone={false}
        isCompactWidth={false}
        privacyMode={false}
        dailyBrief={{
          safeToSpend: 680,
          protectedNeed: 1320,
          dailyAverageSpend: 97,
          daysToPayday: 7,
          nextBill: { name: "Geico", amount: 182.44, daysUntilDue: 3 },
          spendPace: { percent: 62, label: "On pace", level: "calm" },
        }}
      />
    );

    expect(text()).toContain("You have about $680 until payday.");
    expect(text()).toContain("$1,320 reserved");
    expect(text()).toContain("$97.00/day avg");
    expect(text()).toContain("Next bill Geico · 3d away · $182");
    expect(text()).toContain("SPEND PACE 62% · On track");
  });

  it("masks DailyBriefCard currency in privacy mode", () => {
    mocks.privacyMode = true;

    render(
      <DailyBriefCard
        visible
        safetyColor="#2ECC71"
        isSmallPhone={false}
        isCompactWidth={false}
        privacyMode
        dailyBrief={{
          safeToSpend: 680,
          protectedNeed: 1320,
          dailyAverageSpend: 97,
          daysToPayday: 7,
          nextBill: { name: "Geico", amount: 182.44, daysUntilDue: 3 },
        }}
      />
    );

    expect(text()).toContain("$•••••• until payday");
    expect(text()).toContain("$•••••• reserved");
    expect(text()).toContain("$••••••/day avg");
    expect(text()).toContain("Next bill Geico · 3d away · $••••••");
  });

  it("renders MetricsBar exact compact values and masks them in privacy mode", () => {
    render(
      <MetricsBar
        quickMetrics={[
          { l: "Available", v: 8450, c: "#2ECC71" },
          { l: "Net Worth", v: 123456, c: "#4F8DF7" },
        ]}
      />
    );

    expect(text()).toContain("Available");
    expect(text()).toContain("$8,450");
    expect(text()).toContain("Net Worth");
    expect(text()).toContain("$123K");

    act(() => root?.unmount());
    root = null;
    container?.remove();
    container = null;
    document.body.innerHTML = "";
    mocks.privacyMode = true;

    render(
      <MetricsBar
        quickMetrics={[
          { l: "Available", v: 8450, c: "#2ECC71" },
          { l: "Net Worth", v: 123456, c: "#4F8DF7" },
        ]}
      />
    );

    expect(text()).toContain("$••••••");
    expect(text()).not.toContain("$8,450");
    expect(text()).not.toContain("$123K");
  });

  it("keeps empty DailyBriefCard and MetricsBar out of the DOM", () => {
    render(
      <>
        <DailyBriefCard
          visible={false}
          safetyColor="#2ECC71"
          isSmallPhone={false}
          isCompactWidth={false}
          privacyMode={false}
          dailyBrief={{}}
        />
        <MetricsBar quickMetrics={[]} />
      </>
    );

    expect(text()).toBe("");
  });
});
