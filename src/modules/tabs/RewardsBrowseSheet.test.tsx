/* @vitest-environment jsdom */

import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { hapticSelection } = vi.hoisted(() => ({
  hapticSelection: vi.fn(),
}));

vi.mock("../haptics.js", () => ({
  haptic: {
    selection: hapticSelection,
  },
}));

import RewardsBrowseSheet from "./RewardsBrowseSheet.js";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLDivElement | null = null;

async function renderSheet({
  browseAllowed,
  onClose = vi.fn(),
  onBack = vi.fn(),
  onUpgrade = vi.fn(),
  onAddManually = vi.fn(),
  addManuallyDisabled = false,
  addManuallyDisabledReason = "Add a credit card first.",
}: {
  browseAllowed: boolean;
  onClose?: ReturnType<typeof vi.fn>;
  onBack?: ReturnType<typeof vi.fn>;
  onUpgrade?: ReturnType<typeof vi.fn>;
  onAddManually?: ReturnType<typeof vi.fn>;
  addManuallyDisabled?: boolean;
  addManuallyDisabledReason?: string;
}) {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root?.render(
      <RewardsBrowseSheet
        open
        onClose={onClose}
        onBack={onBack}
        title="Browse Offers"
        description="Choose a verified offer."
        accent="#8b5cf6"
        browseAllowed={browseAllowed}
        onUpgrade={onUpgrade}
        onAddManually={onAddManually}
        addManuallyDisabled={addManuallyDisabled}
        addManuallyDisabledReason={addManuallyDisabledReason}
      >
        <div data-catalog-content="true">Verified catalog</div>
      </RewardsBrowseSheet>,
    );
    await Promise.resolve();
  });
  return { onClose, onBack, onUpgrade, onAddManually };
}

function click(element: Element | null | undefined) {
  expect(element).toBeTruthy();
  act(() => element?.dispatchEvent(new MouseEvent("click", { bubbles: true })));
}

function entryPath(dialog: HTMLElement | null) {
  const select = dialog?.querySelector<HTMLSelectElement>(
    'select[data-rewards-entry-path-select="true"]',
  );
  expect(select).toBeTruthy();
  return select as HTMLSelectElement;
}

function chooseEntryPath(select: HTMLSelectElement, value: "browse" | "manual") {
  act(() => {
    select.value = value;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

afterEach(() => {
  if (root) act(() => root?.unmount());
  root = null;
  host?.remove();
  host = null;
  document.body.style.cssText = "";
  document.documentElement.style.cssText = "";
});

beforeEach(() => {
  hapticSelection.mockClear();
});

describe("RewardsBrowseSheet", () => {
  it("keeps browsing focused while a native Entry path selector routes to manual entry", async () => {
    const { onClose, onUpgrade, onAddManually } = await renderSheet({ browseAllowed: false });
    const dialog = document.body.querySelector<HTMLElement>('[role="dialog"]');
    const select = entryPath(dialog);

    expect(dialog?.getAttribute("aria-label")).toBe("Browse Offers");
    expect(dialog?.querySelector('[data-rewards-add-manually="true"]')).toBeNull();
    expect(select.tagName).toBe("SELECT");
    expect(select.value).toBe("browse");
    expect(select.style.appearance).toBe("auto");
    expect(select.style.webkitAppearance).toBe("menulist");
    expect(Array.from(select.options).map((option) => option.textContent?.trim())).toEqual([
      "Browse Verified (Pro)",
      "Add Manually (Free)",
    ]);
    expect(dialog?.querySelector('[data-rewards-browse-pro-gate="true"]')).toBeTruthy();
    expect(dialog?.querySelector('[data-catalog-content="true"]')).toBeNull();

    chooseEntryPath(select, "manual");
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onAddManually).toHaveBeenCalledTimes(1);
    expect(onUpgrade).not.toHaveBeenCalled();
    expect(hapticSelection).toHaveBeenCalledTimes(1);
  });

  it("disables the manual route when the category cannot accept another entry", async () => {
    const { onClose, onAddManually } = await renderSheet({
      browseAllowed: true,
      addManuallyDisabled: true,
      addManuallyDisabledReason: "Offer limit reached.",
    });
    const select = entryPath(document.body.querySelector<HTMLElement>('[role="dialog"]'));
    const manualOption = select.querySelector<HTMLOptionElement>('option[value="manual"]');

    expect(manualOption?.disabled).toBe(true);
    expect(manualOption?.textContent).toContain("Offer limit reached.");
    chooseEntryPath(select, "manual");
    expect(onClose).not.toHaveBeenCalled();
    expect(onAddManually).not.toHaveBeenCalled();
  });

  it("returns to the universal chooser from a category browser", async () => {
    const { onClose, onBack } = await renderSheet({ browseAllowed: true });
    const dialog = document.body.querySelector<HTMLElement>('[role="dialog"]');

    click(dialog?.querySelector('[data-popup-back="true"]'));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(hapticSelection).toHaveBeenCalledTimes(1);
  });

  it("closes the category sheet before opening the Pro upgrade", async () => {
    const { onClose, onUpgrade } = await renderSheet({ browseAllowed: false });
    const dialog = document.body.querySelector<HTMLElement>('[role="dialog"]');

    click(Array.from(dialog?.querySelectorAll("button") || []).find((button) => button.textContent?.trim() === "See Pro"));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onUpgrade).toHaveBeenCalledTimes(1);
  });

  it("shows verified browse content for Pro without a gate", async () => {
    await renderSheet({ browseAllowed: true });
    const dialog = document.body.querySelector<HTMLElement>('[role="dialog"]');

    expect(dialog?.querySelector('[data-catalog-content="true"]')).toBeTruthy();
    expect(dialog?.querySelector('[data-rewards-browse-pro-gate="true"]')).toBeNull();
    expect(entryPath(dialog).value).toBe("browse");
  });
});
