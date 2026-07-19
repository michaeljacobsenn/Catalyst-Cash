/* @vitest-environment jsdom */

import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { AuditRecord } from "../../types/index.js";

const mocks = vi.hoisted(() => ({
  history: [] as AuditRecord[],
  current: null as AuditRecord | null,
  cards: [] as Array<Record<string, unknown>>,
  bankAccounts: [] as Array<Record<string, unknown>>,
  financialConfig: {} as Record<string, unknown>,
  navTo: vi.fn(),
  valueProofCents: 0,
  privacyMode: false,
  moveRows: [] as Array<{ index: number; checked: boolean; text: string }>,
}));

vi.mock("../contexts/AuditContext.js", () => ({
  useAudit: () => ({
    history: mocks.history,
    current: mocks.current,
  }),
}));

vi.mock("../contexts/PortfolioContext.js", () => ({
  usePortfolio: () => ({
    cards: mocks.cards,
    bankAccounts: mocks.bankAccounts,
  }),
}));

vi.mock("../contexts/SettingsContext.js", () => ({
  useSettings: () => ({
    financialConfig: mocks.financialConfig,
  }),
}));

vi.mock("../contexts/NavigationContext.js", () => ({
  useNavigation: () => ({ navTo: mocks.navTo }),
}));

vi.mock("../privacyDisplay.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../privacyDisplay.js")>()),
  usePrivacyMode: () => mocks.privacyMode,
}));

vi.mock("../valueProof/useValueProof.js", () => ({
  useValueProof: () => ({
    display: {
      components: [
        { component: "move_savings", foundCents: mocks.valueProofCents },
      ],
    },
  }),
}));

vi.mock("./resultsView/useMoveCompletionSuggestions.js", () => ({
  useMoveCompletionSuggestions: () => ({
    byMoveIndex: {},
    recordEvidence: vi.fn(),
    dismissSuggestion: vi.fn(),
  }),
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
    item: { title?: string; text?: string; amount?: unknown };
    index: number;
    checked: boolean;
    onToggle: () => void;
    detail?: React.ReactNode;
  }) => {
    const text = String(item.title || item.text || "");
    mocks.moveRows.push({ index, checked, text });
    return (
      <div data-testid={`move-row-${index}`}>
        <button type="button" onClick={onToggle}>
          {checked ? "checked" : "unchecked"}
        </button>
        <span>{text}</span>
        {item.amount != null ? <span>{String(item.amount).startsWith("$") ? String(item.amount) : `$${String(item.amount)}`}</span> : null}
        {detail}
      </div>
    );
  },
}));

vi.mock("../components/Button.js", () => ({
  Button: ({ children, onClick }: { children?: React.ReactNode; onClick?: () => void }) => (
    <button type="button" onClick={onClick}>{children}</button>
  ),
}));

vi.mock("../components/EmptyState.js", () => ({
  default: ({ title, description, primaryAction }: { title: string; description: string; primaryAction?: { label: string; onClick: () => void } }) => (
    <div>
      <h2>{title}</h2>
      <p>{description}</p>
      {primaryAction ? <button type="button" onClick={primaryAction.onClick}>{primaryAction.label}</button> : null}
    </div>
  ),
}));

vi.mock("./AuditExportSheet.js", () => ({
  default: () => <div>Export sheet</div>,
}));

import ResultsView from "./ResultsView.js";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement | null = null;

function makeAudit(overrides: Partial<AuditRecord> = {}): AuditRecord {
  return {
    ts: "audit-current",
    date: "2026-06-12",
    isTest: false,
    form: {
      checking: 2400,
      debts: [{ cardId: "chase-freedom", name: "Chase Freedom", balance: 1250 }],
    },
    moveChecks: {},
    moveAssignments: {},
    appliedMoveEffects: {},
    parsed: {
      status: "GREEN",
      mode: "FULL",
      healthScore: { score: 82, grade: "B", summary: "Cash plan is stable." },
      netWorth: 48250,
      dashboardCard: [
        { label: "Net Worth", value: "$48,250" },
        { label: "Checking", value: "$2,400" },
      ],
      sections: {
        dashboard: "Keep the checking floor protected and pay the card before Friday.",
        alerts: "",
        moves: "",
        radar: "",
        longRange: "",
        forwardRadar: "",
        investments: "",
      },
      structured: {
        nextAction: {
          title: "Protect cash floor",
          detail: "Move $1,000 to Ally Vault by 2026-06-15 (paycheck buffer).",
          amount: "$1,000",
        },
        alertsCard: [],
      },
      moveItems: [
        {
          done: false,
          text: "Pay $300 to Chase Freedom by 2026-06-14.",
          title: "Pay Chase Freedom",
          detail: "Use checking to lower revolving debt.",
          amount: 300,
          targetLabel: "Chase Freedom",
          fundingLabel: "Checking -> Card",
        },
        {
          done: false,
          text: "Move $700 to Ally Vault by 2026-06-15.",
          title: "Fund Ally Vault",
          detail: "Protect the insurance bill queue.",
          amount: 700,
          targetLabel: "Ally Vault",
          fundingLabel: "Checking -> Vault",
        },
      ],
    },
    ...overrides,
  } as AuditRecord;
}

function makeAuditWithParsed(
  parsedOverrides: Partial<AuditRecord["parsed"]> & { sections?: Partial<AuditRecord["parsed"]["sections"]> },
  auditOverrides: Partial<AuditRecord> = {}
): AuditRecord {
  const base = makeAudit(auditOverrides);
  return {
    ...base,
    parsed: {
      ...base.parsed,
      ...parsedOverrides,
      sections: {
        ...base.parsed.sections,
        ...(parsedOverrides.sections || {}),
      },
      structured: {
        ...base.parsed.structured,
        ...(parsedOverrides.structured || {}),
      },
    },
  } as AuditRecord;
}

async function renderResults(audit = makeAudit(), moveChecks: Record<string, boolean> = {}) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root?.render(
      <ResultsView
        audit={audit}
        moveChecks={moveChecks}
        onToggleMove={mocks.navTo}
        onUpdateMoveAssignment={vi.fn()}
      />
    );
  });
}

function text() {
  return document.body.textContent || "";
}

beforeEach(() => {
  mocks.history = [];
  mocks.current = null;
  mocks.cards = [];
  mocks.bankAccounts = [];
  mocks.financialConfig = {};
  mocks.navTo.mockClear();
  mocks.valueProofCents = 0;
  mocks.privacyMode = false;
  mocks.moveRows = [];
});

afterEach(() => {
  if (root) act(() => root?.unmount());
  root = null;
  container?.remove();
  container = null;
  document.body.innerHTML = "";
});

describe("ResultsView high-stakes money rendering", () => {
  it("shows registry-backed goal focus only for non-demo audits with real goals", async () => {
    mocks.financialConfig = {
      onboardingProfile: { intents: ["escape_debt", "build_savings"] },
    };
    await renderResults();
    expect(text()).toContain("Focused on: Get Out of Debt +1 more");
    const focusChip = container?.querySelector<HTMLButtonElement>('button[aria-label="Adjust focus. Focused on Get Out of Debt"]');
    await act(async () => focusChip?.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    expect(mocks.navTo).toHaveBeenCalledWith("settings", {
      settingsMenu: "finance",
      settingsHighlight: "finance-goals",
      settingsGoalSource: "results_goal_chip",
    });
  });

  it("hides goal focus for explore-only and demo audits", async () => {
    mocks.financialConfig = { onboardingProfile: { intents: ["explore"] } };
    await renderResults();
    expect(text()).not.toContain("Focused on:");

    if (root) act(() => root?.unmount());
    root = null;
    container?.remove();
    container = null;
    mocks.financialConfig = { onboardingProfile: { intents: ["build_savings"] } };
    await renderResults(makeAudit({ demoScenarioId: "payday-proof" }));
    expect(text()).not.toContain("Focused on:");
  });

  it("renders representative audit summary, next action, and move amounts", async () => {
    await renderResults();

    expect(text()).toContain("Audit Summary");
    expect(text()).toContain("Protect cash floor");
    expect(text()).toContain("$1,000");
    expect(text()).toContain("Pay Chase Freedom");
    expect(text()).toContain("$300");
    expect(text()).toContain("Fund Ally Vault");
    expect(text()).toContain("$700");
    expect(text()).not.toContain("$••••••");
  });

  it("shows checked move count and row check state from moveChecks", async () => {
    await renderResults(makeAudit(), { 0: true });

    expect(text()).toContain("1/2 Moves Complete");
    expect(mocks.moveRows).toEqual([
      expect.objectContaining({ index: 0, checked: true, text: "Pay Chase Freedom" }),
      expect.objectContaining({ index: 1, checked: false, text: "Fund Ally Vault" }),
    ]);
  });

  it("normalizes next-action dates and strips paycheck parentheticals", async () => {
    await renderResults();

    expect(text()).toContain("June 15, 2026");
    expect(text()).toContain("Move $1,000 to Ally Vault");
  });

  it("shows applied-move protective copy for the live current audit", async () => {
    const audit = makeAudit({
      appliedMoveEffects: { 0: { updatedCards: [] } },
    });
    mocks.current = audit;

    await renderResults(audit, { 0: true });

    expect(text()).toContain("Already posted to manual balances.");
  });

  it("labels demo audits as test and not saved", async () => {
    await renderResults(makeAudit({ isTest: true }));

    expect(text()).toContain("test · not saved");
    expect(text()).toContain("Data mode");
    expect(text()).toContain("Test, not saved");
  });

  it("hides the value-proof bridge when completed move savings are zero", async () => {
    mocks.valueProofCents = 0;
    await renderResults();

    expect(text()).not.toContain("Confirmed move savings");
  });

  it("masks audit currency surfaces and completed-move value proof in privacy mode", async () => {
    mocks.valueProofCents = 123400;
    mocks.privacyMode = true;

    await renderResults();

    expect(text()).toContain("Confirmed move savings");
    expect(text()).toContain("$•••••• from completed moves");
    expect(text()).toContain("Move $•••••• to Ally Vault");
    expect(text()).toMatch(/Pay Chase Freedom\$••••••/);
    expect(text()).toMatch(/Fund Ally Vault\$••••••/);
    expect(text()).not.toContain("$1,000");
    expect(text()).not.toContain("$300");
    expect(text()).not.toContain("$700");
    expect(text()).not.toContain("$48,250");
    expect(text()).not.toContain("$2,400");
  });

  it("hides the investments section when holdings are empty and no hold guidance applies", async () => {
    await renderResults(
      makeAuditWithParsed(
        {
          investments: {
            balance: "$0.00",
            asOf: "2026-06-12",
            gateStatus: "Open",
            netWorth: "$0.00",
          },
          sections: { investments: "None" },
        },
        { form: { date: "2026-06-12", checking: 2400, debts: [] } }
      )
    );

    expect(document.querySelector('section[aria-label="Investments & Roth"]')).toBeNull();
    expect(text()).not.toContain("Investments & Roth");
  });

  it("keeps investment hold guidance without rendering a fake zero balance", async () => {
    await renderResults(
      makeAuditWithParsed({
        investments: {
          balance: "$0.00",
          asOf: "2026-06-12",
          gateStatus: "Guarded. Safety first.",
          netWorth: "$0.00",
        },
        sections: { investments: "None" },
      })
    );

    expect(text()).toContain("Investments & Roth");
    expect(text()).toContain("Investing stays on hold until debt and near-term cash obligations are protected.");
    expect(text()).not.toContain("$0.00");
  });

  it("renders submitted investment holdings when the parsed balance is zero", async () => {
    await renderResults(
      makeAuditWithParsed(
        {
          investments: {
            balance: "$0.00",
            asOf: "old",
            gateStatus: "Open",
          },
          sections: { investments: "None" },
        },
        {
          form: {
            date: "2026-06-12",
            checking: 2400,
            debts: [],
            includedInvestmentKeys: ["roth"],
            investmentSnapshot: { roth: 5000 },
          },
        }
      )
    );

    expect(text()).toContain("Investments & Roth");
    expect(text()).toContain("$5,000.00");
  });

  it("suppresses empty radar sections but keeps dated radar rows", async () => {
    await renderResults(
      makeAuditWithParsed({
        sections: {
          radar: "None",
          longRange: "0 items",
          forwardRadar: "2026-08-01 Insurance $120.00",
        },
      })
    );

    expect(document.querySelector('section[aria-label="RADAR: 90 DAYS"]')).toBeNull();
    expect(document.querySelector('section[aria-label="LONG-RANGE RADAR"]')).toBeNull();
    expect(document.querySelector('section[aria-label="FORWARD RADAR"]')).not.toBeNull();
    expect(text()).toContain("Insurance");
    expect(text()).toContain("$120.00");
  });
});
