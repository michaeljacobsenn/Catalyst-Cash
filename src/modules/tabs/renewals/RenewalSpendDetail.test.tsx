/* @vitest-environment jsdom */

import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import RenewalSpendDetail from "./RenewalSpendDetail";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const mounted: Array<{ root: ReturnType<typeof createRoot>; container: HTMLDivElement }> = [];

function renderDetail(props: React.ComponentProps<typeof RenewalSpendDetail>) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  mounted.push({ root, container });
  act(() => root.render(<RenewalSpendDetail {...props} />));
  return container;
}

afterEach(() => {
  while (mounted.length > 0) {
    const entry = mounted.pop();
    if (!entry) continue;
    act(() => entry.root.unmount());
    entry.container.remove();
  }
});

describe("RenewalSpendDetail", () => {
  it("labels schedule-only history as estimated instead of fuzzy Ledger spend", () => {
    const container = renderDetail({
      renewal: {
        name: "Cloud Plan",
        amount: 20,
        interval: 1,
        intervalUnit: "months",
        chargedToId: "card-1",
        startedAt: "2024-03-01",
        priceHistory: [
          { amount: 10, effectiveAt: "2024-03-01", source: "manual" },
          { amount: 20, effectiveAt: "2024-05-01", source: "detected" },
        ],
      },
      transactions: [
        { date: "2024-03-01", amount: 10, merchantName: "Cloud Plan", linkedCardId: "card-1" },
        { date: "2024-04-01", amount: 10, merchantName: "Cloud Plan", linkedCardId: "card-1" },
      ],
      referenceDate: "2024-06-01",
      onSetStartDate: vi.fn(),
    });

    expect(container.textContent).toContain("Estimated lifetime cost $60");
    expect(container.textContent).toContain("Link Ledger charges");
    expect(container.textContent).toContain("Detected price change");
  });

  it("renders the one-tap start-date prompt when no evidence exists", () => {
    const onSetStartDate = vi.fn();
    const container = renderDetail({
      renewal: { name: "Unknown Start", amount: 12, interval: 1, intervalUnit: "months" },
      transactions: [],
      referenceDate: "2026-07-09",
      onSetStartDate,
    });

    expect(container.textContent).toContain("Lifetime cost");
    expect(container.textContent).not.toContain("Since when?");
    expect(container.querySelector(".renewal-spend-start")?.children).toHaveLength(2);
    const button = Array.from(container.querySelectorAll("button")).find((item) => item.textContent === "Set start date");
    act(() => button?.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    expect(onSetStartDate).toHaveBeenCalledTimes(1);
  });

  it("asks for reconnection without offering to relink a restored relationship", () => {
    const container = renderDetail({
      renewal: { id: "restored-expense", name: "Restored expense", amount: 12, interval: 1, intervalUnit: "months", startedAt: "2026-01-01" },
      transactions: [],
      referenceDate: "2026-07-17",
      matchResult: {
        byTransactionId: new Map(),
        byRenewalId: new Map([["restored-expense", []]]),
        transactionsById: new Map(),
        fingerprintCollisions: new Set(),
      },
      ledgerReady: true,
      onSetStartDate: vi.fn(),
    });

    expect(container.textContent).toContain("Reconnect to verify");
    expect(container.textContent).toContain("Sync or connect Ledger");
    expect(container.textContent).not.toContain("Link Ledger charges");
  });
});
