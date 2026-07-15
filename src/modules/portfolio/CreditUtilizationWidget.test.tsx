/* @vitest-environment jsdom */

import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  cards: [] as Array<Record<string, unknown>>,
  financialConfig: {} as Record<string, unknown>,
  setFinancialConfig: vi.fn(),
}));

vi.mock("../contexts/PortfolioContext.js", () => ({
  usePortfolio: () => ({ cards: mocks.cards }),
}));

vi.mock("../contexts/SettingsContext.js", () => ({
  useSettings: () => ({
    financialConfig: mocks.financialConfig,
    setFinancialConfig: mocks.setFinancialConfig,
  }),
}));

vi.mock("../hooks/useResponsiveLayout.js", () => ({
  useResponsiveLayout: () => ({ isTablet: true }),
}));

vi.mock("../privacyDisplay.js", async (importOriginal) => {
  const original = await importOriginal<typeof import("../privacyDisplay.js")>();
  return { ...original, usePrivacyMode: () => false };
});

import CreditUtilizationWidget, {
  getCreditScoreStatus,
  getUtilizationStatus,
} from "./CreditUtilizationWidget.js";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement | null = null;

beforeEach(() => {
  mocks.cards = [];
  mocks.financialConfig = {};
  mocks.setFinancialConfig = vi.fn();
});

afterEach(() => {
  if (root) act(() => root?.unmount());
  root = null;
  container?.remove();
  container = null;
  vi.clearAllMocks();
});

function renderWidget() {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root?.render(<CreditUtilizationWidget />));
}

describe("CreditUtilizationWidget", () => {
  it("uses stricter optimization-oriented credit score bands", () => {
    expect(getCreditScoreStatus(800)?.label).toBe("Exceptional");
    expect(getCreditScoreStatus(799)?.label).toBe("Very good");
    expect(getCreditScoreStatus(760)?.label).toBe("Very good");
    expect(getCreditScoreStatus(759)?.label).toBe("Good");
    expect(getCreditScoreStatus(720)?.label).toBe("Good");
    expect(getCreditScoreStatus(719)?.label).toBe("Fair");
    expect(getCreditScoreStatus(680)?.label).toBe("Fair");
    expect(getCreditScoreStatus(679)?.label).toBe("Poor");
  });

  it("changes the solid bar tone as utilization risk rises", () => {
    expect(getUtilizationStatus(9, true)).toMatchObject({ label: "Excellent", color: "#43F19A" });
    expect(getUtilizationStatus(20, true)).toMatchObject({ label: "Good", color: "#43F19A" });
    expect(getUtilizationStatus(40, true)).toMatchObject({ label: "Elevated", color: "#D4A15F" });
    expect(getUtilizationStatus(60, true)).toMatchObject({ label: "High", color: "#DE6B72" });
    expect(getUtilizationStatus(80, true)).toMatchObject({ label: "Very high", color: "#DE6B72" });
  });

  it("keeps only unique decision-ready credit health details in one compact row", () => {
    mocks.cards = [
      { id: "personal", name: "Personal card", institution: "Bank", balance: 5100, limit: 25000 },
      { id: "business", name: "Business card", institution: "Bank", type: "business", balance: 900, limit: 1000 },
    ];

    renderWidget();

    expect(container?.textContent).toContain("Credit Utilization");
    expect(container?.textContent).toContain("20.4%");
    expect(container?.textContent).toContain("Good");
    expect(container?.textContent).not.toContain("$5,100.00");
    expect(container?.textContent).not.toContain("$25,000.00");
    expect(container?.textContent).not.toContain("$19,900.00");
    expect(container?.textContent).not.toContain("room below 30%");
    expect(container?.querySelector("[role='meter']")?.getAttribute("aria-valuenow")).toBe("20.4");
    expect(container?.querySelector("[role='meter']")?.getAttribute("data-credit-utilization-tone")).toBe("good");
  });

  it("turns the threshold metric into an estimated paydown above 30 percent", () => {
    mocks.cards = [
      { id: "personal", name: "Personal card", institution: "Bank", balance: 6000, limit: 10000 },
    ];

    renderWidget();

    expect(container?.textContent).toContain("60.0%");
    expect(container?.textContent).toContain("High");
    expect(container?.textContent).not.toContain("to reach 30%");
  });
});
