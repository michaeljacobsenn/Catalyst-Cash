/* @vitest-environment jsdom */

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../haptics.js", () => ({
  haptic: { selection: vi.fn() },
}));

import CustomSelect from "./CustomSelect.js";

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

describe("CustomSelect", () => {
  it("renders grouped choices through a native select and emits changes", () => {
    const onChange = vi.fn();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <CustomSelect
          value=""
          onChange={onChange}
          ariaLabel="Debt card"
          placeholder="Select card…"
          options={[
            {
              label: "American Express",
              options: [
                { value: "gold", label: "Gold" },
                { value: "platinum", label: "Platinum" },
              ],
            },
            { value: "other", label: "Other card" },
          ]}
        />
      );
    });

    const select = container.querySelector<HTMLSelectElement>('select[aria-label="Debt card"]');
    expect(select?.tagName).toBe("SELECT");
    expect(select?.dataset.nativeSelect).toBe("true");
    expect(select?.style.appearance).toBe("auto");
    expect(Array.from(select?.querySelectorAll("optgroup") || []).map((group) => group.label)).toEqual([
      "American Express",
    ]);
    expect(Array.from(select?.options || []).map((option) => option.textContent?.trim())).toEqual([
      "Select card…",
      "Gold",
      "Platinum",
      "Other card",
    ]);

    act(() => {
      if (!select) return;
      select.value = "platinum";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(onChange).toHaveBeenCalledWith("platinum");
  });
});
