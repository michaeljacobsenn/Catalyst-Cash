/* @vitest-environment jsdom */

import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { AuditRecord } from "../../types/index.js";
import { removeAuditRecord } from "../contexts/auditHelpers.js";
import HistoryTab, { getTierVisibleAuditHistory } from "./HistoryTab.js";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const mocks = vi.hoisted(() => ({
  history: [] as AuditRecord[],
  deleteHistoryItem: vi.fn(),
  navTo: vi.fn(),
  setResultsBackTarget: vi.fn(),
  exportAuditCSV: vi.fn(),
  exportAllAudits: vi.fn(),
  exportSelectedAudits: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock("../contexts/AuditContext.js", () => ({
  useAudit: () => ({
    history: mocks.history,
    deleteHistoryItem: mocks.deleteHistoryItem,
  }),
}));

vi.mock("../contexts/NavigationContext.js", () => ({
  useNavigation: () => ({
    navTo: mocks.navTo,
    setResultsBackTarget: mocks.setResultsBackTarget,
  }),
}));

vi.mock("../auditExports.js", () => ({
  exportAuditCSV: mocks.exportAuditCSV,
  exportAllAudits: mocks.exportAllAudits,
  exportSelectedAudits: mocks.exportSelectedAudits,
}));

vi.mock("../haptics.js", () => ({
  haptic: {
    warning: vi.fn(),
  },
}));

vi.mock("./AuditExportSheet.js", () => ({
  default: ({ audit, onClose }: { audit: AuditRecord; onClose: () => void }) => (
    <div role="dialog">
      Export sheet {audit.date}
      <button type="button" onClick={onClose}>Close export</button>
    </div>
  ),
}));

vi.mock("./ProPaywall.js", () => ({
  default: ({ source }: { source: string }) => <div role="dialog">Paywall {source}</div>,
}));

vi.mock("../subscription.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../subscription.js")>()),
  shouldShowGating: () => true,
}));

let root: Root | null = null;
let container: HTMLDivElement | null = null;

function fakeAudit(index: number): AuditRecord {
  const day = String((index % 28) + 1).padStart(2, "0");
  const status = index % 3 === 0 ? "GREEN" : index % 3 === 1 ? "YELLOW" : "RED";
  return {
    ts: `2026-05-${day}T12:${String(index).padStart(2, "0")}:00.000Z`,
    date: `2026-05-${day}`,
    form: { date: `2026-05-${day}` },
    parsed: {
      status,
      mode: "FULL",
      healthScore: { score: 80 - index, grade: "B", summary: `OBVIOUSLY FAKE audit ${index}` },
      netWorth: 100000 + index,
    },
    isTest: false,
    moveChecks: {},
  } as AuditRecord;
}

function fakeAudits(count: number): AuditRecord[] {
  return Array.from({ length: count }, (_, index) => fakeAudit(index));
}

function renderHistoryTab(proEnabled = false) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root?.render(<HistoryTab toast={{ error: mocks.toastError }} proEnabled={proEnabled} />);
  });
}

function buttonsNamed(label: string): HTMLButtonElement[] {
  return Array.from(container?.querySelectorAll<HTMLButtonElement>("button") || [])
    .filter((button) => button.textContent?.trim() === label);
}

function elementsNamed(label: string): HTMLElement[] {
  return Array.from(container?.querySelectorAll<HTMLElement>("button, div, span") || [])
    .filter((element) => element.textContent?.trim() === label);
}

async function clickElement(element: HTMLElement | undefined) {
  expect(element).toBeTruthy();
  await act(async () => {
    element?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await Promise.resolve();
  });
}

beforeEach(() => {
  mocks.history = [];
  mocks.deleteHistoryItem.mockClear();
  mocks.navTo.mockClear();
  mocks.setResultsBackTarget.mockClear();
  mocks.exportAuditCSV.mockClear();
  mocks.exportAllAudits.mockClear();
  mocks.exportSelectedAudits.mockClear();
  mocks.toastError.mockClear();
});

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
});

describe("HistoryTab tier visibility limits", () => {
  it("renders the empty archive state without export actions", () => {
    mocks.history = [];
    renderHistoryTab(false);

    expect(container?.textContent).toContain("No Audits Yet");
    expect(container?.textContent).toContain("Run a new audit to start the archive.");
    expect(buttonsNamed("CSV")).toHaveLength(0);
    expect(buttonsNamed("JSON")).toHaveLength(0);
  });

  it("Free keeps the full stored archive but exposes only the most recent 12 audits", () => {
    const audits = fakeAudits(15);
    const newestVisible = audits.slice().reverse().slice(0, 12);

    expect(getTierVisibleAuditHistory(audits, false)).toEqual(newestVisible);
    expect(audits).toHaveLength(15);

    mocks.history = audits;
    renderHistoryTab(false);

    expect(buttonsNamed("Delete")).toHaveLength(12);
    expect(container?.textContent).toContain("12 shown · 15 stored");
  });

  it("opens the Pro paywall from the Free full-history entry", async () => {
    mocks.history = fakeAudits(15);
    renderHistoryTab(false);

    await clickElement(Array.from(container?.querySelectorAll<HTMLButtonElement>("button") || [])
      .find((button) => button.textContent?.includes("Upgrade to Pro for full audit history")));

    expect(container?.textContent).toContain("Paywall history");
  });

  it("Free exports only the 12 visible audits", async () => {
    const audits = fakeAudits(15);
    const newestVisible = audits.slice().reverse().slice(0, 12);
    mocks.history = audits;
    renderHistoryTab(false);

    await clickElement(buttonsNamed("CSV")[0]);
    await clickElement(buttonsNamed("JSON")[0]);
    await clickElement(buttonsNamed("Select")[0]);
    await clickElement(elementsNamed("Select All")[0]);
    await clickElement(buttonsNamed("Export 12")[0]);

    expect(mocks.exportAuditCSV).toHaveBeenCalledWith(newestVisible);
    expect(mocks.exportAllAudits).toHaveBeenCalledWith(newestVisible);
    expect(mocks.exportSelectedAudits).toHaveBeenCalledWith(newestVisible);
  });

  it("Pro sees and exports the full stored archive up to retention", async () => {
    const audits = fakeAudits(15);
    const newestFirst = audits.slice().reverse();
    mocks.history = audits;
    renderHistoryTab(true);

    expect(getTierVisibleAuditHistory(audits, true)).toEqual(newestFirst);
    expect(buttonsNamed("Delete")).toHaveLength(15);

    await clickElement(buttonsNamed("CSV")[0]);
    await clickElement(buttonsNamed("JSON")[0]);

    expect(mocks.exportAuditCSV).toHaveBeenCalledWith(newestFirst);
    expect(mocks.exportAllAudits).toHaveBeenCalledWith(newestFirst);
  });

  it("opens and closes the per-audit export sheet", async () => {
    const audits = fakeAudits(2);
    mocks.history = audits;
    renderHistoryTab(true);

    await clickElement(buttonsNamed("Export")[0]);
    expect(container?.textContent).toContain(`Export sheet ${audits[1].date}`);

    await clickElement(buttonsNamed("Close export")[0]);
    expect(container?.textContent).not.toContain("Export sheet");
  });

  it("deletes the selected visible Free audit from the full archive and exposes the next retained audit", async () => {
    const audits = fakeAudits(13);
    mocks.history = audits;
    renderHistoryTab(false);

    await clickElement(buttonsNamed("Delete")[0]);
    const confirmDelete = Array.from(container?.querySelectorAll<HTMLButtonElement>('[role="dialog"] button') || [])
      .find((button) => button.textContent?.trim() === "Delete");
    await clickElement(confirmDelete);

    expect(mocks.deleteHistoryItem).toHaveBeenCalledWith(audits[12]);

    const remaining = removeAuditRecord(audits, audits[12]);
    const visibleAfterDelete = getTierVisibleAuditHistory(remaining, false);
    expect(visibleAfterDelete).toHaveLength(12);
    expect(visibleAfterDelete[11]).toBe(audits[0]);
  });
});
