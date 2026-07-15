/* @vitest-environment jsdom */

import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { tabPrimaryAction, preloadTab } = vi.hoisted(() => ({
  tabPrimaryAction: vi.fn(),
  preloadTab: vi.fn(() => Promise.resolve()),
}));

vi.mock("../haptics.js", () => ({
  haptic: { tabPrimaryAction },
}));

vi.mock("./TabRenderer.js", () => ({ preloadTab }));

import BottomNavBar from "./BottomNavBar.js";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

describe("BottomNavBar", () => {
  let container: HTMLDivElement;
  let root: Root;
  let navTo: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    navTo = vi.fn();
    tabPrimaryAction.mockClear();
    preloadTab.mockClear();

    act(() => {
      root.render(
        <BottomNavBar
          tab="dashboard"
          navTo={navTo}
          loading={false}
          showGuide={false}
          transactionFeedTab={null}
          setTransactionFeedTab={vi.fn()}
        />
      );
    });
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.useRealTimers();
  });

  it("activates the Audit tab from a keyboard-generated click", () => {
    const auditTab = container.querySelector<HTMLButtonElement>('button[aria-label="Audit"]');
    expect(auditTab).toBeTruthy();

    act(() => {
      auditTab?.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 0 }));
    });

    expect(navTo).toHaveBeenCalledTimes(1);
    expect(navTo).toHaveBeenCalledWith("audit");
    expect(tabPrimaryAction).toHaveBeenCalledTimes(1);
  });

  it("does not duplicate pointer activation when the click follows mouseup", () => {
    const auditTab = container.querySelector<HTMLButtonElement>('button[aria-label="Audit"]');
    expect(auditTab).toBeTruthy();

    act(() => {
      auditTab?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
      auditTab?.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, button: 0 }));
      auditTab?.dispatchEvent(new MouseEvent("click", { bubbles: true, button: 0, detail: 1 }));
    });

    expect(navTo).toHaveBeenCalledTimes(1);
    expect(navTo).toHaveBeenCalledWith("audit");
    expect(tabPrimaryAction).toHaveBeenCalledTimes(1);
  });

  it("treats a sustained Audit press as normal tab activation", () => {
    vi.useFakeTimers();
    const auditTab = container.querySelector<HTMLButtonElement>('button[aria-label="Audit"]');
    expect(auditTab).toBeTruthy();

    act(() => {
      auditTab?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
      vi.advanceTimersByTime(400);
      auditTab?.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, button: 0 }));
      auditTab?.dispatchEvent(new MouseEvent("click", { bubbles: true, button: 0, detail: 1 }));
    });

    expect(navTo).toHaveBeenCalledTimes(1);
    expect(navTo).toHaveBeenCalledWith("audit");
    expect(container.textContent).not.toContain("Audit History");
  });
});
