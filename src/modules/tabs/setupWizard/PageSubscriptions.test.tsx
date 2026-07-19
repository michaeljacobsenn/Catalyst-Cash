/* @vitest-environment jsdom */

import React from "react";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Renewal } from "../../../types/index.js";
import { PageSubscriptions } from "./PageSubscriptions.js";

const selectedCosts: Renewal[] = [
  {
    id: "setup-renewal-netflix",
    name: "Netflix",
    amount: 16,
    interval: 1,
    intervalUnit: "months",
    cadence: "monthly",
    category: "subscription",
    source: "onboarding",
    status: "active",
  },
  {
    id: "setup-renewal-spotify",
    name: "Spotify",
    amount: 12,
    interval: 1,
    intervalUnit: "months",
    cadence: "monthly",
    category: "subscription",
    source: "onboarding",
    status: "active",
  },
];

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("PageSubscriptions selected costs", () => {
  it("renders flat separated rows with aligned controls and spaced custom action", () => {
    render(
      <PageSubscriptions
        renewals={selectedCosts}
        onRenewalsChange={vi.fn()}
        onNext={vi.fn()}
        onBack={vi.fn()}
        onSkip={vi.fn()}
        currencyCode="USD"
      />
    );

    const list = screen.getByRole("list", { name: "Selected Costs" });
    const rows = within(list).getAllByRole("listitem");
    expect(rows).toHaveLength(2);
    expect(list.style.background).toBe("");
    expect(list.style.borderRadius).toBe("");
    expect(rows[0]?.style.padding).toBe("14px 0px");
    expect(rows[0]?.style.borderBottom).not.toBe("none");
    expect(rows[1]?.style.borderBottom).toBe("");

    for (const row of rows) {
      expect(within(row).getByRole("textbox", { name: "Name" })).not.toBeNull();
      expect(within(row).getByRole("textbox", { name: "Monthly" })).not.toBeNull();
      const remove = within(row).getByRole("button", { name: /Remove / });
      expect(remove.parentElement?.style.alignItems).toBe("end");
    }

    const customAction = screen.getByRole("button", { name: /Add Custom Recurring Cost/i });
    expect(customAction.parentElement?.style.marginTop).toBe("18px");
    expect(list.compareDocumentPosition(customAction) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
  });

  it("preserves name, monthly amount, remove, and custom-cost editing", () => {
    const onRenewalsChange = vi.fn();
    vi.spyOn(Date, "now").mockReturnValue(12345);
    render(
      <PageSubscriptions
        renewals={selectedCosts}
        onRenewalsChange={onRenewalsChange}
        onNext={vi.fn()}
        onBack={vi.fn()}
        onSkip={vi.fn()}
        currencyCode="USD"
      />
    );

    const rows = screen.getAllByRole("listitem");
    const firstRow = rows[0];
    if (!firstRow) throw new Error("Expected the first selected cost row");

    fireEvent.change(within(firstRow).getByRole("textbox", { name: "Name" }), { target: { value: "Netflix Premium" } });
    expect(onRenewalsChange.mock.calls.at(-1)?.[0][0]).toMatchObject({ id: "setup-renewal-netflix", name: "Netflix Premium" });

    fireEvent.change(within(firstRow).getByRole("textbox", { name: "Monthly" }), { target: { value: "19.99" } });
    expect(onRenewalsChange.mock.calls.at(-1)?.[0][0]).toMatchObject({ id: "setup-renewal-netflix", amount: 19.99 });

    fireEvent.click(within(firstRow).getByRole("button", { name: "Remove Netflix" }));
    expect(onRenewalsChange).toHaveBeenLastCalledWith([selectedCosts[1]]);

    fireEvent.click(screen.getByRole("button", { name: /Add Custom Recurring Cost/i }));
    expect(onRenewalsChange.mock.calls.at(-1)?.[0][2]).toMatchObject({
      id: "setup-renewal-custom-12345",
      name: "Custom subscription",
      amount: 0,
    });
  });
});
