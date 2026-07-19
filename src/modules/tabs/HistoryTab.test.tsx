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
  current: null as AuditRecord | null,
  deleteHistoryItem: vi.fn(),
  navTo: vi.fn(),
  setResultsBackTarget: vi.fn(),
  exportAuditCSV: vi.fn(),
  exportAllAudits: vi.fn(),
  exportSelectedAudits: vi.fn(),
  toastError: vi.fn(),
  trackHistoryGateHit: vi.fn(async () => true),
  qualifyingProof: false,
  valueProofLoading: false,
}));

vi.mock("../contexts/AuditContext.js", () => ({
  useAudit: () => ({
    current: mocks.current,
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

vi.mock("../funnelAnalytics.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../funnelAnalytics.js")>()),
  trackHistoryGateHit: mocks.trackHistoryGateHit,
}));

vi.mock("../valueProof/useValueProof.js", () => ({
  useValueProof: () => ({ loading: mocks.valueProofLoading }),
}));

vi.mock("../valueProof/qualification.js", () => ({
  qualifiesFoundMoneyProof: () => mocks.qualifyingProof,
}));

vi.mock("../appConfig.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../appConfig.js")>()),
  getPaywallConfig: () => ({ proofThresholds: {} }),
}));

vi.mock("../haptics.js", () => ({
  haptic: {
    medium: vi.fn(),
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

vi.mock("../subscription/useComplimentaryTrialOffer.js", () => ({
  default: () => false,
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

function renderHistoryTab(proEnabled = false, onBack?: () => void, isAuditHome = false) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root?.render(<HistoryTab toast={{ error: mocks.toastError }} proEnabled={proEnabled} onBack={onBack} isAuditHome={isAuditHome} />);
  });
}

function buttonsNamed(label: string): HTMLButtonElement[] {
  return Array.from(container?.querySelectorAll<HTMLButtonElement>("button") || [])
    .filter((button) => button.textContent?.trim() === label);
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
  mocks.current = null;
  mocks.deleteHistoryItem.mockClear();
  mocks.navTo.mockClear();
  mocks.setResultsBackTarget.mockClear();
  mocks.exportAuditCSV.mockClear();
  mocks.exportAllAudits.mockClear();
  mocks.exportSelectedAudits.mockClear();
  mocks.toastError.mockClear();
  mocks.trackHistoryGateHit.mockClear();
  mocks.qualifyingProof = false;
  mocks.valueProofLoading = false;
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

  it("Free keeps the full stored archive but exposes only the most recent 4 audits", () => {
    const audits = fakeAudits(15);
    const newestVisible = audits.slice().reverse().slice(0, 4);

    expect(getTierVisibleAuditHistory(audits, false)).toEqual(newestVisible);
    expect(audits).toHaveLength(15);

    mocks.history = audits;
    renderHistoryTab(false);

    expect(buttonsNamed("Delete")).toHaveLength(4);
    expect(container?.textContent).toContain("4 shown · 15 stored");
    expect(container?.textContent).toContain("Free shows your latest 4; Pro unlocks all 15 stored briefings");
    expect(container?.querySelector('[data-audit-history-pro-banner="compact"]')).toBeTruthy();
  });

  it("fires one privacy-safe history gate event for retained real audits", () => {
    mocks.history = fakeAudits(5);
    renderHistoryTab(false);

    expect(mocks.trackHistoryGateHit).toHaveBeenCalledTimes(1);
    expect(mocks.trackHistoryGateHit).toHaveBeenCalledWith({
      tier: "free",
      priorRealAuditCountBucket: "4-7",
      qualifyingValueProof: false,
      surface: "history",
    });
  });

  it("does not count demo or test records toward gate telemetry", () => {
    const realAudits = fakeAudits(4);
    const demoAudit = { ...fakeAudit(20), isDemoHistory: true, demoScenarioId: "sample" };
    const testAudit = { ...fakeAudit(21), isTest: true };
    mocks.history = [...realAudits, demoAudit, testAudit];
    renderHistoryTab(false);

    expect(container?.textContent).toContain("Free shows your latest 4; Pro unlocks all 6 stored briefings");
    expect(mocks.trackHistoryGateHit).not.toHaveBeenCalled();
  });

  it("waits for value-proof qualification before recording the gate hit", () => {
    mocks.history = fakeAudits(5);
    mocks.valueProofLoading = true;
    renderHistoryTab(false);

    expect(mocks.trackHistoryGateHit).not.toHaveBeenCalled();
  });

  it("does not emit a gate hit while the current activity is demo", () => {
    mocks.history = fakeAudits(5);
    mocks.current = { ...fakeAudit(22), isTest: true, demoScenarioId: "sample" };
    renderHistoryTab(false);

    expect(mocks.trackHistoryGateHit).not.toHaveBeenCalled();
  });

  it("shows the complete cumulative demo journey to Free users", () => {
    mocks.history = fakeAudits(28).map((audit, index) => ({
      ...audit,
      isDemoHistory: true,
      demoScenarioId: index % 7 === 0 ? `phase-${index / 7 + 1}` : `timeline-week-${index + 1}`,
    }));
    mocks.current = { ...mocks.history[27], isTest: true };
    renderHistoryTab(false);

    expect(buttonsNamed("Delete")).toHaveLength(28);
    expect(container?.textContent).toContain("28 stored");
    expect(container?.textContent).not.toContain("Unlock full history with Pro");
    expect(container?.textContent).toContain("DEMO");
  });

  it("keeps the stored count inline with the Audit History label", () => {
    mocks.history = fakeAudits(7);
    renderHistoryTab(false, undefined, true);

    const headerMeta = container?.querySelector('[data-history-header-meta="true"]');
    expect(headerMeta?.textContent).toContain("Audit History");
    expect(headerMeta?.textContent).toContain("7 stored");
  });

  it("opens the Pro paywall from the Free post-audit banner", async () => {
    mocks.history = fakeAudits(15);
    renderHistoryTab(false);

    await clickElement(container?.querySelector<HTMLButtonElement>('[data-audit-history-pro-banner="compact"] [role="banner"]') || undefined);

    expect(container?.textContent).toContain("Paywall history");
  });

  it("Free exports only the 4 visible audits", async () => {
    const audits = fakeAudits(15);
    const newestVisible = audits.slice().reverse().slice(0, 4);
    mocks.history = audits;
    renderHistoryTab(false);

    await clickElement(container?.querySelector<HTMLButtonElement>('button[aria-label="Export audit archive"]') || undefined);
    await clickElement(container?.querySelector<HTMLButtonElement>('button[aria-label="Export all as CSV"]') || undefined);
    await clickElement(container?.querySelector<HTMLButtonElement>('button[aria-label="Export audit archive"]') || undefined);
    await clickElement(container?.querySelector<HTMLButtonElement>('button[aria-label="Export all as JSON"]') || undefined);
    await clickElement(buttonsNamed("Select")[0]);
    await clickElement(container?.querySelector<HTMLInputElement>('input[aria-label="Select All"]') || undefined);
    await clickElement(container?.querySelector<HTMLButtonElement>('button[aria-label="Export 4 selected audits"]') || undefined);
    await clickElement(container?.querySelector<HTMLButtonElement>('button[aria-label="Export selected as JSON"]') || undefined);

    expect(mocks.exportAuditCSV).toHaveBeenCalledWith(newestVisible);
    expect(mocks.exportAllAudits).toHaveBeenCalledWith(newestVisible);
    expect(mocks.exportSelectedAudits).toHaveBeenCalledWith(newestVisible);
  });

  it("selects individual audits with functional checkboxes", async () => {
    mocks.history = fakeAudits(3);
    renderHistoryTab(true);

    await clickElement(buttonsNamed("Select")[0]);
    const checkbox = container?.querySelector<HTMLInputElement>('input[aria-label^="Select audit"]');
    expect(checkbox?.checked).toBe(false);

    await clickElement(checkbox || undefined);

    expect(checkbox?.checked).toBe(true);
    expect(buttonsNamed("Export 1")).toHaveLength(1);
  });

  it("returns through the overlay-provided back action", async () => {
    const onBack = vi.fn();
    renderHistoryTab(false, onBack);

    await clickElement(container?.querySelector<HTMLButtonElement>('button[aria-label="Back"]') || undefined);

    expect(onBack).toHaveBeenCalledTimes(1);
    expect(mocks.navTo).not.toHaveBeenCalled();
  });

  it("acts as the canonical Audit home without a redundant back step", async () => {
    mocks.history = fakeAudits(2);
    renderHistoryTab(false, undefined, true);

    expect(container?.querySelector('button[aria-label="Back"]')).toBeNull();

    await clickElement(buttonsNamed("Run New Audit")[0]);
    expect(mocks.navTo).toHaveBeenCalledWith("input");

    mocks.navTo.mockClear();
    const deleteButton = buttonsNamed("Delete")[0];
    let auditRow = deleteButton?.parentElement;
    while (auditRow && auditRow.style.cursor !== "pointer") auditRow = auditRow.parentElement;
    await clickElement(auditRow || undefined);

    expect(mocks.setResultsBackTarget).toHaveBeenCalledWith("audit");
    expect(mocks.navTo).toHaveBeenCalledWith("results", expect.objectContaining({ isTest: false }));
  });

  it("Pro sees and exports the full stored archive up to retention", async () => {
    const audits = fakeAudits(15);
    const newestFirst = audits.slice().reverse();
    mocks.history = audits;
    renderHistoryTab(true);

    expect(getTierVisibleAuditHistory(audits, true)).toEqual(newestFirst);
    expect(buttonsNamed("Delete")).toHaveLength(15);

    await clickElement(container?.querySelector<HTMLButtonElement>('button[aria-label="Export audit archive"]') || undefined);
    await clickElement(container?.querySelector<HTMLButtonElement>('button[aria-label="Export all as CSV"]') || undefined);
    await clickElement(container?.querySelector<HTMLButtonElement>('button[aria-label="Export audit archive"]') || undefined);
    await clickElement(container?.querySelector<HTMLButtonElement>('button[aria-label="Export all as JSON"]') || undefined);

    expect(mocks.exportAuditCSV).toHaveBeenCalledWith(newestFirst);
    expect(mocks.exportAllAudits).toHaveBeenCalledWith(newestFirst);
  });

  it("opens and closes the per-audit export sheet", async () => {
    const audits = fakeAudits(2);
    mocks.history = audits;
    renderHistoryTab(true);

    await clickElement(buttonsNamed("Export")[1]);
    expect(container?.textContent).toContain(`Export sheet ${audits[1].date}`);

    await clickElement(buttonsNamed("Close export")[0]);
    expect(container?.textContent).not.toContain("Export sheet");
  });

  it("deletes the selected visible Free audit from the full archive and exposes the next retained audit", async () => {
    const audits = fakeAudits(5);
    mocks.history = audits;
    renderHistoryTab(false);

    await clickElement(buttonsNamed("Delete")[0]);
    const confirmDelete = Array.from(container?.querySelectorAll<HTMLButtonElement>('[role="dialog"] button') || [])
      .find((button) => button.textContent?.trim() === "Delete");
    await clickElement(confirmDelete);

    expect(mocks.deleteHistoryItem).toHaveBeenCalledWith(audits[4]);

    const remaining = removeAuditRecord(audits, audits[4]);
    const visibleAfterDelete = getTierVisibleAuditHistory(remaining, false);
    expect(visibleAfterDelete).toHaveLength(4);
    expect(visibleAfterDelete[3]).toBe(audits[0]);
  });
});
