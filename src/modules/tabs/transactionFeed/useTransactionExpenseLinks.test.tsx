/* @vitest-environment jsdom */

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import { useTransactionExpenseLinks } from "./useTransactionExpenseLinks";

vi.mock("../../renewalLedgerLinks/useRenewalLedgerLinks.js", () => ({
  useRenewalLedgerLinks: () => ({
    matches: {
      byRenewalId: new Map(),
      byTransactionId: new Map(),
    },
  }),
}));

vi.mock("../../renewalLedgerLinks/actions.js", () => ({
  linkTransactionToRenewal: vi.fn(),
  unlinkTransactionFromRenewal: vi.fn(),
}));

type HookProps = Parameters<typeof useTransactionExpenseLinks>[0];
type HookResult = ReturnType<typeof useTransactionExpenseLinks>;

const baseProps: HookProps = {
  navigationLedgerFilter: { type: "expense", renewalId: "renewal-1" },
  transactions: [],
  renewals: [],
  cards: [],
  bankAccounts: [],
  navTo: vi.fn(),
};

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement | null = null;
let latestResult: HookResult | null = null;

function Harness(props: HookProps) {
  latestResult = useTransactionExpenseLinks(props);
  return null;
}

function result() {
  expect(latestResult).toBeTruthy();
  return latestResult as HookResult;
}

afterEach(() => {
  if (root) act(() => root?.unmount());
  root = null;
  container?.remove();
  container = null;
  latestResult = null;
  vi.clearAllMocks();
});

describe("useTransactionExpenseLinks navigation mode", () => {
  it("lets a reward request replace a sticky expense scope while ignoring consumed-state cleanup", () => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);

    act(() => {
      root?.render(<Harness {...baseProps} />);
    });
    expect(result().active).toBe(true);

    act(() => {
      root?.render(<Harness {...baseProps} navigationLedgerFilter="reward-misses" />);
    });
    expect(result().active).toBe(false);

    act(() => {
      root?.render(<Harness {...baseProps} navigationLedgerFilter={null} />);
    });
    expect(result().active).toBe(false);

    act(() => {
      root?.render(
        <Harness
          {...baseProps}
          navigationLedgerFilter={{ type: "expense", renewalId: "renewal-2" }}
        />
      );
    });
    expect(result().active).toBe(true);

    act(() => {
      root?.render(<Harness {...baseProps} navigationLedgerFilter={undefined} />);
    });
    expect(result().active).toBe(true);
  });

  it("clears an expense scope when the Ledger view becomes inactive", () => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);

    act(() => {
      root?.render(<Harness {...baseProps} />);
    });
    expect(result().active).toBe(true);

    act(() => {
      root?.render(<Harness {...baseProps} scopeActive={false} />);
    });
    expect(result().active).toBe(false);

    act(() => {
      root?.render(<Harness {...baseProps} navigationLedgerFilter={null} scopeActive />);
    });
    expect(result().active).toBe(false);
  });
});
