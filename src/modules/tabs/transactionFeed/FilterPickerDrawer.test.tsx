/* @vitest-environment jsdom */

import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TransactionFeedFilterAction } from "./model";

vi.mock("../../components/BrandMark.js", () => ({
  default: ({ fallback }: { fallback?: string }) => <span data-brand-mark>{fallback}</span>,
}));

import { FilterPickerDrawer, type DrawerGestureHandlers } from "./FilterPickerDrawer";

const noopGestures: DrawerGestureHandlers = {
  stopTouchPropagation: vi.fn(),
  onTouchStart: vi.fn(),
  onTouchMove: vi.fn(),
  onDragEnd: vi.fn((_, close) => close()),
};

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement | null = null;

function render(element: React.ReactNode) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root?.render(element));
}

function clickByText(text: string) {
  const button = Array.from(container?.querySelectorAll<HTMLButtonElement>("button") || []).find(candidate => candidate.textContent?.includes(text));
  expect(button).toBeTruthy();
  act(() => button?.click());
}

afterEach(() => {
  if (root) act(() => root?.unmount());
  root = null;
  container?.remove();
  container = null;
  vi.clearAllMocks();
});

describe("FilterPickerDrawer", () => {
  it("dispatches account filter choices from grouped account results", () => {
    const dispatchFilterState = vi.fn<React.Dispatch<TransactionFeedFilterAction>>();
    const onClose = vi.fn();
    render(
      <FilterPickerDrawer
        drawerRef={React.createRef<HTMLElement>()}
        picker="account"
        search=""
        activeCategory={null}
        activeAccount={null}
        categoryPickerOptions={[]}
        accountPickerGroups={[{ label: "Chase", items: [{ raw: "Chase - Sapphire", label: "Chase · Sapphire", name: "Sapphire" }] }]}
        categoryIconMap={{}}
        dispatchFilterState={dispatchFilterState}
        setSearch={vi.fn()}
        onClose={onClose}
        gestureHandlers={noopGestures}
      />
    );

    clickByText("Sapphire");

    expect(dispatchFilterState).toHaveBeenCalledWith({ type: "setActiveAccount", value: "Chase - Sapphire" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
