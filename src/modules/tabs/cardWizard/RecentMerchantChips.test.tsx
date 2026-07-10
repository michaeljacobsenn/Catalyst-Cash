/* @vitest-environment jsdom */

import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import RecentMerchantChips from "./RecentMerchantChips.js";

let root: Root | null = null;
let container: HTMLDivElement | null = null;

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  if (root) act(() => root?.unmount());
  root = null;
  container?.remove();
  container = null;
});

function render(element: React.ReactNode) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root?.render(element));
}

const merchants = [
  { name: "The Stone House Clove Road", category: "dining" },
  { name: "Target", category: "shopping" },
];

describe("RecentMerchantChips", () => {
  it("renders readable recents with full names and clear/remove controls", () => {
    const onSelect = vi.fn();
    const onRemove = vi.fn();
    const onClear = vi.fn();

    render(
      <RecentMerchantChips
        merchants={merchants}
        onSelect={onSelect}
        onRemove={onRemove}
        onClear={onClear}
      />,
    );

    expect(container?.querySelector('[data-best-card-recent-row="true"]')).toBeTruthy();
    expect(container?.querySelectorAll('[data-best-card-recent-chip="true"]')).toHaveLength(2);
    const grid = container?.querySelector('[data-best-card-recent-row="true"] > div:nth-child(2)') as HTMLElement | null;
    expect(grid?.style.gridTemplateColumns).toBe("repeat(2, minmax(0, 1fr))");
    const firstChip = container?.querySelector('[data-best-card-recent-chip="true"]') as HTMLElement | null;
    expect(firstChip?.style.width).toBe("100%");
    expect(firstChip?.style.maxWidth).toBe("100%");
    expect(firstChip?.style.minHeight).toBe("34px");
    const merchantLabel = firstChip?.querySelector('[data-best-card-recent-name="true"]') as HTMLElement | null;
    expect(merchantLabel?.style.textOverflow).toBe("ellipsis");
    expect(merchantLabel?.style.whiteSpace).toBe("nowrap");
    expect(merchantLabel?.textContent).toBe("The Stone House Clove Road");
    // Explicit min sizing beats the global 44px button floor, which otherwise
    // inflates the compact remove control and stretches the chip row.
    const removeButton = container?.querySelector<HTMLButtonElement>(
      'button[aria-label="Remove The Stone House Clove Road from recent searches"]',
    );
    expect(removeButton?.style.minWidth).toBe("22px");
    expect(removeButton?.style.minHeight).toBe("34px");

    act(() => {
      container?.querySelector<HTMLButtonElement>('[data-best-card-clear-recents="true"]')?.click();
    });
    expect(onClear).toHaveBeenCalledTimes(1);

    act(() => {
      container?.querySelector<HTMLButtonElement>('button[aria-label="Remove Target from recent searches"]')?.click();
    });
    expect(onRemove).toHaveBeenCalledWith(merchants[1]);
    expect(onSelect).not.toHaveBeenCalled();

    act(() => {
      firstChip?.querySelector("button")?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(onSelect).toHaveBeenCalledWith(merchants[0]);
  });
});
