/* @vitest-environment jsdom */

import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  LedgerReviewEmptyState,
  LedgerReviewGate,
  LedgerReviewSummaryBar,
} from "./LedgerReviewModePanels";

afterEach(() => {
  cleanup();
});

describe("Ledger review destination accessibility", () => {
  it("moves focus to the semantic review heading", async () => {
    const { getByRole } = render(
      <LedgerReviewSummaryBar title="Better Card Choices" onExit={vi.fn()} />
    );
    const heading = getByRole("heading", { level: 2, name: "Better Card Choices" });
    await waitFor(() => expect(document.activeElement).toBe(heading));
    expect(heading.tabIndex).toBe(-1);
    expect(heading.style.outline).not.toBe("none");
  });

  it("focuses semantic headings and keeps 44px actions in gate and empty states", async () => {
    const gate = render(
      <LedgerReviewGate
        showPaywall={false}
        onShowPaywall={vi.fn()}
        onClosePaywall={vi.fn()}
        onExit={vi.fn()}
      />
    );
    const gateHeading = gate.getByRole("heading", { level: 2, name: "Full Ledger Review Is Pro" });
    await waitFor(() => expect(document.activeElement).toBe(gateHeading));
    for (const button of gate.getAllByRole("button")) {
      expect(button.style.minHeight).toBe("44px");
    }
    gate.unmount();

    const empty = render(<LedgerReviewEmptyState onExit={vi.fn()} />);
    const emptyHeading = empty.getByRole("heading", { level: 2, name: "No Rewards Decisions to Review" });
    await waitFor(() => expect(document.activeElement).toBe(emptyHeading));
    expect(empty.getByRole("button").style.minHeight).toBe("44px");
  });
});
