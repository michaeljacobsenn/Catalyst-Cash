/* @vitest-environment jsdom */

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { ExpectedChargeReviewCandidate } from "../../renewalLedgerLinks/expectedChargeReview.js";
import ExpectedChargeReviewDialog from "./ExpectedChargeReviewDialog.js";

afterEach(cleanup);

const CANDIDATE: ExpectedChargeReviewCandidate = {
  renewalId: "streamly",
  renewalIndex: 0,
  renewal: {
    id: "streamly",
    name: "Streamly",
    amount: 19.99,
    interval: 1,
    intervalUnit: "months",
  },
  expectedDate: "2026-07-15",
  daysLate: 1,
};

describe("ExpectedChargeReviewDialog", () => {
  it("offers explicit update choices and leaves the record unchanged until one is selected", () => {
    const onCancelled = vi.fn();
    const onPaused = vi.fn();
    const onReviewLedger = vi.fn();
    const onWaived = vi.fn();
    const onStillExpected = vi.fn();
    render(
      <ExpectedChargeReviewDialog
        candidate={CANDIDATE}
        onClose={vi.fn()}
        onCancelled={onCancelled}
        onPaused={onPaused}
        onReviewLedger={onReviewLedger}
        onWaived={onWaived}
        onStillExpected={onStillExpected}
      />
    );

    expect(screen.getByRole("dialog", { name: "Did Streamly change?" })).toBeTruthy();
    expect(screen.getByText(/Nothing changes until you choose/)).toBeTruthy();
    expect(screen.getByRole("button", { name: /Cancelled/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Paused/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Payment already made/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Payment was waived/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Still expected/ })).toBeTruthy();
    expect(onCancelled).not.toHaveBeenCalled();
    expect(onPaused).not.toHaveBeenCalled();
    expect(onReviewLedger).not.toHaveBeenCalled();
    expect(onWaived).not.toHaveBeenCalled();
    expect(onStillExpected).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: /Payment already made/ }));
    expect(onReviewLedger).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: /Payment was waived/ }));
    expect(onWaived).toHaveBeenCalledTimes(1);
  });

  it("disables every outcome while a choice is being saved and keeps errors actionable", () => {
    render(
      <ExpectedChargeReviewDialog
        candidate={CANDIDATE}
        saving
        error="Catalyst could not save this update."
        onClose={vi.fn()}
        onCancelled={vi.fn()}
        onPaused={vi.fn()}
        onReviewLedger={vi.fn()}
        onWaived={vi.fn()}
        onStillExpected={vi.fn()}
      />
    );

    for (const label of ["Cancelled", "Paused", "Payment already made", "Payment was waived", "Still expected"]) {
      expect((screen.getByRole("button", { name: new RegExp(label) }) as HTMLButtonElement).disabled).toBe(true);
    }
    expect(screen.getByRole("status").textContent).toContain("Saving your update");
    expect(screen.getByRole("alert").textContent).toContain("Nothing changed. Try again.");
  });
});
