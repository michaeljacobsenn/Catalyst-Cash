/* @vitest-environment jsdom */

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../../haptics.js", () => ({
  haptic: { selection: vi.fn() },
}));

import { SectionAddControl } from "./SectionAddControl.js";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement | null = null;

afterEach(() => {
  if (root) act(() => root?.unmount());
  root = null;
  container?.remove();
  container = null;
  document.body.innerHTML = "";
  vi.clearAllMocks();
});

function renderControl(options: Array<{ id: string; label: string }>, onSelect = vi.fn()) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root?.render(
      <SectionAddControl
        accent="#8b5cf6"
        buttonAriaLabel="Add investment balance to audit"
        options={options}
        pickerLabel="Choose investment source"
        placeholder="Select balance…"
        onSelect={onSelect}
        controlHeight={30}
        controlWidth={96}
      />
    );
  });
  return onSelect;
}

describe("SectionAddControl", () => {
  it("uses a native select when more than one add target is available", () => {
    const onSelect = renderControl([
      { id: "brokerage", label: "Brokerage" },
      { id: "retirement", label: "Retirement" },
    ]);

    const select = container?.querySelector<HTMLSelectElement>(
      'select[aria-label="Add investment balance to audit"]'
    );
    expect(select?.dataset.nativeSectionAddSelect).toBe("true");
    expect(select?.style.appearance).toBe("auto");
    expect(Array.from(select?.options || []).map((option) => option.textContent?.trim())).toEqual([
      "Add",
      "Brokerage",
      "Retirement",
    ]);

    act(() => {
      if (!select) return;
      select.value = "retirement";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(onSelect).toHaveBeenCalledWith("retirement");
  });

  it("keeps a single target as a direct add action", () => {
    const onSelect = renderControl([{ id: "brokerage", label: "Brokerage" }]);
    const button = container?.querySelector<HTMLButtonElement>(
      'button[aria-label="Add investment balance to audit"]'
    );
    expect(container?.querySelector("select")).toBeNull();

    act(() => button?.click());
    expect(onSelect).toHaveBeenCalledWith("brokerage");
  });
});
