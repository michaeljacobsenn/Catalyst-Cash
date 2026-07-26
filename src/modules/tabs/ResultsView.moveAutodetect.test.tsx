/* @vitest-environment jsdom */

import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { AuditRecord } from "../../types/index.js";
import type { MoveCompletionSuggestion } from "../auditMoveDetection.js";

const mocks = vi.hoisted(() => ({
  current: null as AuditRecord | null,
  financialConfig: {} as Record<string, unknown>,
  moveSuggestions: {} as Record<string, MoveCompletionSuggestion>,
  moveSuggestionInputs: [] as Array<Record<string, unknown>>,
  recordMoveEvidence: vi.fn(),
  dismissMoveSuggestion: vi.fn(),
  toggleMove: vi.fn(),
  updateMoveOutcome: vi.fn(),
}));

vi.mock("../contexts/AuditContext.js", () => ({
  useAudit: () => ({ history: [], current: mocks.current }),
}));
vi.mock("../contexts/PortfolioContext.js", () => ({
  usePortfolio: () => ({ cards: [], bankAccounts: [] }),
}));
vi.mock("../contexts/SettingsContext.js", () => ({
  useSettings: () => ({ financialConfig: mocks.financialConfig }),
}));
vi.mock("../contexts/NavigationContext.js", () => ({
  useNavigation: () => ({ navTo: vi.fn() }),
}));
vi.mock("../privacyDisplay.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../privacyDisplay.js")>()),
  usePrivacyMode: () => false,
}));
vi.mock("../valueProof/useValueProof.js", () => ({
  useValueProof: () => ({ display: { components: [] } }),
}));
vi.mock("./resultsView/useMoveCompletionSuggestions.js", () => ({
  useMoveCompletionSuggestions: (input: Record<string, unknown>) => {
    mocks.moveSuggestionInputs.push(input);
    return {
      byMoveIndex: mocks.moveSuggestions,
      recordEvidence: mocks.recordMoveEvidence,
      dismissSuggestion: mocks.dismissMoveSuggestion,
    };
  },
}));
vi.mock("../components.js", () => ({
  Mono: ({ children }: { children?: React.ReactNode }) => <span>{children}</span>,
  Md: ({ text }: { text: string }) => <div>{text}</div>,
  MoveRow: ({
    item,
    index,
    checked,
    onToggle,
    detail,
  }: {
    item: { title?: string; text?: string };
    index: number;
    checked: boolean;
    onToggle: () => void;
    detail?: React.ReactNode;
  }) => (
    <div data-testid={`move-${index}`}>
      <button type="button" onClick={onToggle}>{checked ? "checked" : "unchecked"}</button>
      <span>{item.title || item.text}</span>
      {detail}
    </div>
  ),
}));
vi.mock("../components/Button.js", () => ({
  Button: ({ children, onClick }: { children?: React.ReactNode; onClick?: () => void }) => (
    <button type="button" onClick={onClick}>{children}</button>
  ),
}));
vi.mock("../components/EmptyState.js", () => ({
  default: ({ title }: { title: string }) => <div>{title}</div>,
}));
vi.mock("./AuditExportSheet.js", () => ({
  default: () => null,
}));

import ResultsView from "./ResultsView.js";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement | null = null;

function makeAudit(overrides: Partial<AuditRecord> = {}): AuditRecord {
  return {
    ts: "audit-current",
    date: "2026-07-18",
    isTest: false,
    form: { checking: 2400, debts: [] },
    moveChecks: {},
    moveAssignments: {},
    appliedMoveEffects: {},
    parsed: {
      status: "GREEN",
      mode: "FULL",
      healthScore: { score: 82, grade: "B", summary: "Cash plan is stable." },
      netWorth: 48250,
      dashboardCard: [],
      sections: {
        dashboard: "",
        alerts: "",
        moves: "",
        radar: "",
        longRange: "",
        forwardRadar: "",
        investments: "",
      },
      structured: {
        nextAction: { title: "Pay Sapphire", detail: "Pay this week.", amount: "$150" },
        alertsCard: [],
      },
      moveItems: [{
        tag: null,
        done: false,
        text: "Pay $150 to Sapphire this week.",
        title: "Pay Sapphire",
        amount: 150,
        semanticKind: "card-payment",
        targetLabel: "Sapphire",
      }],
    },
    ...overrides,
  } as AuditRecord;
}

function makeSuggestion(): MoveCompletionSuggestion {
  return {
    moveIndex: 0,
    transactionId: "txn-payment",
    transactionDate: "2026-07-19",
    amountCents: 15000,
    targetId: "card-sapphire",
    targetLabel: "Sapphire",
    kind: "card-payment",
  };
}

async function renderResults(audit: AuditRecord, moveChecks: Record<string, boolean> = {}) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root?.render(
      <ResultsView
        audit={audit}
        moveChecks={moveChecks}
        onToggleMove={mocks.toggleMove}
        onUpdateMoveAssignment={vi.fn()}
        onUpdateMoveOutcome={mocks.updateMoveOutcome}
      />,
    );
  });
}

function actionButton(label: string) {
  return [...document.querySelectorAll("button")].find(
    (candidate) => candidate.textContent === label,
  );
}

beforeEach(() => {
  mocks.current = null;
  mocks.financialConfig = {};
  mocks.moveSuggestions = {};
  mocks.moveSuggestionInputs = [];
  mocks.recordMoveEvidence.mockReset();
  mocks.recordMoveEvidence.mockResolvedValue(undefined);
  mocks.dismissMoveSuggestion.mockReset();
  mocks.dismissMoveSuggestion.mockResolvedValue(undefined);
  mocks.toggleMove.mockReset();
  mocks.updateMoveOutcome.mockReset();
});

afterEach(() => {
  if (root) act(() => root?.unmount());
  root = null;
  container?.remove();
  container = null;
  document.body.innerHTML = "";
});

describe("ResultsView move auto-detection integration", () => {
  it("records evidence before using the existing move toggle and dismisses independently", async () => {
    const audit = makeAudit();
    const suggestion = makeSuggestion();
    mocks.current = audit;
    mocks.moveSuggestions = { 0: suggestion };

    await renderResults(audit);

    expect(mocks.moveSuggestionInputs.at(-1)).toMatchObject({ enabled: true, auditId: "audit-current" });
    expect(container?.textContent).toContain("Detected: $150 payment to Sapphire · Jul 19");
    await act(async () => {
      actionButton("Mark complete")?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(mocks.recordMoveEvidence).toHaveBeenCalledWith(suggestion);
    expect(mocks.toggleMove).toHaveBeenCalledWith(
      0,
      expect.objectContaining(audit.parsed.moveItems?.[0] || {}),
    );

    mocks.toggleMove.mockClear();
    await act(async () => {
      actionButton("Dismiss")?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(mocks.dismissMoveSuggestion).toHaveBeenCalledWith(suggestion);
    expect(mocks.toggleMove).not.toHaveBeenCalled();
  });

  it("atomically clears completion when a completed move is deferred", async () => {
    const audit = makeAudit({
      moveChecks: { 0: true },
      moveOutcomes: { 0: { status: "completed", updatedAt: "2026-07-19T12:00:00.000Z" } },
    });

    await renderResults(audit, { 0: true });

    const outcomeSelect = document.querySelector('select[aria-label="Outcome for move 1"]') as HTMLSelectElement | null;
    expect(outcomeSelect?.value).toBe("completed");
    await act(async () => {
      if (!outcomeSelect) return;
      outcomeSelect.value = "deferred";
      outcomeSelect.dispatchEvent(new Event("change", { bubbles: true }));
    });

    expect(mocks.toggleMove).toHaveBeenCalledWith(
      0,
      expect.objectContaining(audit.parsed.moveItems?.[0] || {}),
      "deferred",
    );
    expect(mocks.updateMoveOutcome).not.toHaveBeenCalled();
  });

  it("does not mark complete when evidence persistence fails", async () => {
    const audit = makeAudit();
    mocks.current = audit;
    mocks.moveSuggestions = { 0: makeSuggestion() };
    mocks.recordMoveEvidence.mockRejectedValueOnce(new Error("native write failed"));

    await renderResults(audit);
    await act(async () => {
      actionButton("Mark complete")?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(mocks.toggleMove).not.toHaveBeenCalled();
  });

  it.each([
    ["test audit", { isTest: true }, {}],
    ["demo history audit", { isDemoHistory: true }, {}],
    ["demo scenario audit", { demoScenarioId: "payday-proof" }, {}],
    ["demo financial config", {}, { isDemoConfig: true }],
  ])("disables transaction auto-detection for %s", async (_label, auditOverrides, config) => {
    const audit = makeAudit(auditOverrides);
    mocks.current = audit;
    mocks.financialConfig = config;

    await renderResults(audit);

    expect(mocks.moveSuggestionInputs.at(-1)).toMatchObject({
      enabled: false,
      auditId: "",
      auditCreatedAt: null,
    });
  });

  it("disables transaction auto-detection for a historical audit", async () => {
    const historicalAudit = makeAudit({ ts: "audit-history" });
    mocks.current = makeAudit({ ts: "audit-current" });

    await renderResults(historicalAudit);

    expect(mocks.moveSuggestionInputs.at(-1)).toMatchObject({ enabled: false, auditId: "" });
  });
});
