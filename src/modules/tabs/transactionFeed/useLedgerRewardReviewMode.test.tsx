/* @vitest-environment jsdom */

import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import { haptic } from "../../haptics.js";
import { useLedgerRewardReviewMode } from "./useLedgerRewardReviewMode";

vi.mock("../../haptics.js", () => ({
  haptic: {
    light: vi.fn(),
  },
}));

type HookProps = Parameters<typeof useLedgerRewardReviewMode>[0];
type HookResult = ReturnType<typeof useLedgerRewardReviewMode>;

const baseProps: HookProps = {
  ledgerFilter: "reward-misses",
  categorizedTransactions: [],
  cards: [],
  customValuations: undefined,
  activeOffers: [],
  proEnabled: true,
  isDemoLedger: false,
};

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement | null = null;
let latestResult: HookResult | null = null;

function Harness(props: HookProps) {
  latestResult = useLedgerRewardReviewMode(props);
  return null;
}

function renderHookHarness(props: HookProps) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root?.render(<Harness {...props} />));
  expect(latestResult).toBeTruthy();
  return () => latestResult as HookResult;
}

afterEach(() => {
  if (root) act(() => root?.unmount());
  root = null;
  container?.remove();
  container = null;
  latestResult = null;
  vi.clearAllMocks();
});

describe("useLedgerRewardReviewMode", () => {
  it("activates from the ledger filter and exits back to the full ledger", () => {
    const onExit = vi.fn();
    const getResult = renderHookHarness({ ...baseProps, onExit });

    expect(getResult().reviewModeActive).toBe(true);
    expect(getResult().ledgerReviewMode.title).toBe("Rewards decisions to review · 0");

    act(() => getResult().exitReviewMode());

    expect(haptic.light).toHaveBeenCalledTimes(1);
    expect(onExit).toHaveBeenCalledTimes(1);
    expect(getResult().reviewModeActive).toBe(false);
  });

  it("keeps the review filter gated for free non-demo ledgers", () => {
    const getResult = renderHookHarness({ ...baseProps, proEnabled: false });

    expect(getResult().reviewModeActive).toBe(true);
    expect(getResult().reviewModeGated).toBe(true);
  });
});
