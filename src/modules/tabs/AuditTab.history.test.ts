/* @vitest-environment jsdom */

import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";

import type { AuditRecord } from "../../types/index.js";
import { FREE_HISTORY_LIMIT } from "../planCatalog.js";
import AuditTab, { getTierVisibleAuditHistory } from "./AuditTab.js";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const mocks = vi.hoisted(() => ({
  history: [] as AuditRecord[],
  navTo: vi.fn(),
}));

vi.mock("../contexts/AuditContext.js", () => ({
  useAudit: () => ({
    current: mocks.history[0] ?? null,
    history: mocks.history,
    quota: { remaining: 2, limit: 4 },
  }),
}));

vi.mock("../contexts/NavigationContext.js", () => ({
  useNavigation: () => ({ navTo: mocks.navTo }),
}));

vi.mock("../subscription.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../subscription.js")>()),
  shouldShowGating: () => true,
}));

vi.mock("../subscription/useComplimentaryTrialOffer.js", () => ({
  default: () => false,
}));

vi.mock("./HistoryTab.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./HistoryTab.js")>();
  return {
    ...actual,
    default: ({ isAuditHome }: { isAuditHome?: boolean }) => React.createElement(
      "div",
      { "data-testid": "history-archive" },
      isAuditHome ? "Primary audit archive" : "History overlay",
    ),
  };
});

function audit(index: number): AuditRecord {
  const date = `2026-06-${String(index + 1).padStart(2, "0")}`;
  return {
    date,
    ts: `${date}T12:00:00.000Z`,
    isTest: false,
    form: { date },
    parsed: { status: "GREEN" },
  } as AuditRecord;
}

describe("AuditTab history visibility", () => {
  it("shows the compact Pro banner above the blank first-audit state", () => {
    mocks.history = [];
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root: Root = createRoot(container);

    act(() => {
      root.render(React.createElement(AuditTab, { proEnabled: false, toast: { error: vi.fn() } }));
    });

    const text = container.textContent || "";
    const topReserve = container.querySelector<HTMLElement>('[data-audit-content-top-reserve="true"]');
    expect(topReserve?.style.height).toBe("48px");
    expect(container.querySelector('[data-audit-empty-pro-banner="compact"]')).toBeTruthy();
    expect(text.indexOf("Weekly Briefing Pro")).toBeLessThan(text.indexOf("No Audits Yet"));

    act(() => root.unmount());
    container.remove();
  });

  it("uses the centralized four-record Free limit without deleting stored records", () => {
    const stored = Array.from({ length: 7 }, (_, index) => audit(index));

    expect(FREE_HISTORY_LIMIT).toBe(4);
    expect(getTierVisibleAuditHistory(stored, false)).toEqual(stored.slice().reverse().slice(0, 4));
    expect(stored).toHaveLength(7);
  });

  it("keeps the full sorted archive visible for Pro", () => {
    const stored = Array.from({ length: 7 }, (_, index) => audit(index));

    expect(getTierVisibleAuditHistory(stored, true)).toEqual(stored.slice().reverse());
  });

  it("replaces the populated Audit landing page with the primary archive", () => {
    mocks.history = [audit(0)];
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root: Root = createRoot(container);

    act(() => {
      root.render(React.createElement(AuditTab, { proEnabled: false, toast: { error: vi.fn() } }));
    });

    expect(container.querySelector<HTMLElement>('[data-audit-content-top-reserve="true"]')?.style.height).toBe("48px");
    expect(container.textContent).toContain("Primary audit archive");
    expect(container.textContent).not.toContain("Recent Audits");

    act(() => root.unmount());
    container.remove();
    mocks.history = [];
  });
});
