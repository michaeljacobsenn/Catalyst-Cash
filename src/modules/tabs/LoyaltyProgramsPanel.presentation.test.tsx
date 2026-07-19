/* @vitest-environment jsdom */

import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { T } from "../constants.js";

const { toast } = vi.hoisted(() => ({
  toast: { info: vi.fn(), success: vi.fn() },
}));

vi.mock("../utils.js", () => ({
  db: {
    get: vi.fn(async () => null),
    set: vi.fn(async () => true),
  },
}));
vi.mock("../Toast.js", () => ({ useToast: () => toast }));
vi.mock("../subscription.js", () => ({ shouldShowGating: () => true }));
vi.mock("../hooks/usePersistentImageSource.js", () => ({
  usePersistentImageSource: (source: string | null) => ({ src: source, isObjectUrl: false, fallBackToNetwork: () => false, markLoaded: () => {} }),
}));
vi.mock("../loyaltyAnalytics.js", () => ({
  trackLoyaltyProgramAdded: vi.fn(async () => true),
  trackLoyaltyBalanceUpdated: vi.fn(async () => true),
}));

import LoyaltyProgramsPanel from "./LoyaltyProgramsPanel.js";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement | null = null;

async function renderPanel(props: React.ComponentProps<typeof LoyaltyProgramsPanel>) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root?.render(<LoyaltyProgramsPanel proEnabled {...props} />);
    await Promise.resolve();
  });
}

function elementByText(text: string) {
  const element = Array.from(container?.querySelectorAll("*") || []).find((candidate) => candidate.textContent?.trim() === text);
  expect(element).toBeTruthy();
  return element as HTMLElement;
}

function normalizedColor(color: string) {
  const element = document.createElement("div");
  element.style.color = color;
  return element.style.color;
}

afterEach(() => {
  if (root) act(() => root?.unmount());
  root = null;
  container?.remove();
  container = null;
  vi.restoreAllMocks();
});

beforeEach(() => {
  (window as Window & { __privacyMode?: boolean }).__privacyMode = false;
});

describe("LoyaltyProgramsPanel presentation", () => {
  it("keeps routine loyalty information calm while preserving real expiration risk", async () => {
    const nearRiskDate = new Date(Date.now() + 10 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    await renderPanel({
      demoPrograms: [
        {
          id: "delta",
          name: "Delta SkyMiles",
          type: "airline",
          balance: 34000,
          expirationMode: "none",
          status: "active",
        },
        {
          id: "hyatt",
          name: "World of Hyatt",
          type: "hotel",
          balance: 19500,
          eliteTier: "Discoverist",
          expirationMode: "fixed",
          expiresAt: nearRiskDate,
          status: "active",
        },
      ],
    });

    expect(container?.textContent).toContain("Airline");
    expect(container?.textContent).toContain("Discoverist");
    const deltaRow = container?.querySelector<HTMLElement>('[data-loyalty-program-row="delta"]');
    expect(deltaRow?.textContent).toContain("Airline");
    expect(deltaRow?.textContent).toContain("Estimate unavailable");
    expect(deltaRow?.textContent).toContain("No expiration risk set");
    expect(elementByText("No expiration risk set").style.color).toBe(normalizedColor(T.text.secondary));

    const riskLine = Array.from(container?.querySelectorAll("span") || []).find((candidate) => (
      !candidate.querySelector("span") && /days until expiration$/.test(candidate.textContent?.trim() || "")
    ));
    expect(riskLine).toBeTruthy();
    expect(riskLine?.parentElement?.style.color).toBe(normalizedColor(T.status.amber));

    const estimateLabel = elementByText("Est. value");
    expect((estimateLabel.parentElement?.children.item(1) as HTMLElement | null)?.style.color).toBe(normalizedColor(T.status.green));
    expect(container?.querySelectorAll("[data-loyalty-program-logo]")).toHaveLength(2);
    expect(container?.querySelector("[data-loyalty-program-logo-fallback]")).toBeNull();
  });

  it("falls back to the Gift glyph when a program logo fails", async () => {
    await renderPanel({
      demoPrograms: [{
        id: "hyatt",
        name: "World of Hyatt",
        type: "hotel",
        balance: 19500,
        logoUrl: "https://images.example.com/hyatt.png",
        expirationMode: "none",
        status: "active",
      }],
    });

    const logo = container?.querySelector('[data-loyalty-program-logo="World of Hyatt"]');
    expect(logo).toBeTruthy();
    act(() => logo?.dispatchEvent(new Event("error")));
    expect(container?.querySelector('[data-loyalty-program-logo-fallback="World of Hyatt"] svg')).toBeTruthy();
  });
});
