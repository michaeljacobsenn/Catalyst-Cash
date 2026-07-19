/* @vitest-environment jsdom */

import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import RewardsEntrySheet from "./RewardsEntrySheet.js";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  document.body.innerHTML = "";
  document.body.style.overflow = "";
});

describe("RewardsEntrySheet", () => {
  it("portals above the page, locks background scroll, traps focus, and closes with Escape", async () => {
    const host = document.createElement("div");
    const opener = document.createElement("button");
    opener.textContent = "Open editor";
    document.body.append(opener, host);
    opener.focus();
    const onClose = vi.fn();
    const onBack = vi.fn();
    const root = createRoot(host);

    await act(async () => {
      root.render(
        <RewardsEntrySheet open onClose={onClose} onBack={onBack} backLabel="Back to rewards" title="Edit reward">
          <button type="button">First action</button>
          <button type="button">Last action</button>
        </RewardsEntrySheet>,
      );
    });
    await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));

    const dialog = document.body.querySelector<HTMLElement>('[data-rewards-entry-sheet="true"]');
    expect(dialog).toBeTruthy();
    expect(host.querySelector('[role="dialog"]')).toBeNull();
    expect(dialog?.getAttribute("aria-modal")).toBe("true");
    expect(document.body.style.overflow).toBe("hidden");
    expect(dialog?.contains(document.activeElement)).toBe(true);
    const scrollRegion = dialog?.querySelector<HTMLElement>('[data-rewards-entry-sheet-scroll="true"]');
    expect(scrollRegion?.style.display).toBe("grid");
    expect(scrollRegion?.style.gap).toBe("14px");
    const backButton = dialog?.querySelector<HTMLButtonElement>('[data-popup-back="true"]');
    expect(backButton?.getAttribute("aria-label")).toBe("Back to rewards");
    act(() => backButton?.click());
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();

    const closeButton = dialog?.querySelector<HTMLButtonElement>('[aria-label="Close rewards editor"]');
    expect(closeButton?.style.borderStyle).toBe("none");
    expect(closeButton?.style.background).toBe("transparent");

    act(() => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(onClose).toHaveBeenCalledTimes(1);

    act(() => root.unmount());
    expect(document.body.style.overflow).toBe("");
    expect(document.activeElement).toBe(opener);
  });
});
