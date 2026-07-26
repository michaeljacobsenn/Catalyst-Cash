/* @vitest-environment jsdom */

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import SearchableSelect from "./SearchableSelect";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement | null = null;

afterEach(() => {
  if (root) {
    act(() => {
      root?.unmount();
    });
  }
  root = null;
  container?.remove();
  container = null;
  document.body.innerHTML = "";
});

function render(element: React.ReactNode) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root?.render(element);
  });
}

function changeSelect(select: HTMLSelectElement, value: string) {
  act(() => {
    select.value = value;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

describe("SearchableSelect", () => {
  it("uses a native select and forwards its accessible name and description", () => {
    render(
      <>
        <div id="issuer-label">Card issuer</div>
        <div id="issuer-help">Choose the bank that issued the card.</div>
        <SearchableSelect
          options={[{ value: "chase", label: "Chase" }]}
          value={null}
          onChange={vi.fn()}
          aria-labelledby="issuer-label"
          aria-describedby="issuer-help"
        />
      </>
    );

    const select = container?.querySelector<HTMLSelectElement>("select.searchable-select-trigger");
    expect(select?.tagName).toBe("SELECT");
    expect(select?.dataset.nativeSelect).toBe("true");
    expect(select?.getAttribute("aria-labelledby")).toBe("issuer-label");
    expect(select?.getAttribute("aria-describedby")).toBe("issuer-help");
    expect(select?.style.appearance).toBe("auto");
    expect(select?.style.webkitAppearance).toBe("menulist");
  });

  it("preserves option groups and emits native selection changes", () => {
    const onChange = vi.fn();
    render(
      <SearchableSelect
        options={[
          { value: "", label: "No stack (standalone)", group: "Assignment" },
          { value: "apple", label: "Apple stack", group: "Billing merchants" },
          { value: "zulu", label: "Zulu stack", group: "Billing merchants" },
        ]}
        value=""
        onChange={onChange}
        placeholder="Choose stack"
      />
    );

    const select = container?.querySelector<HTMLSelectElement>('select[data-native-select="true"]');
    expect(select?.getAttribute("aria-label")).toBe("Choose stack");
    expect(Array.from(select?.querySelectorAll("optgroup") || []).map((group) => group.label)).toEqual([
      "Assignment",
      "Billing merchants",
    ]);
    expect(Array.from(select?.options || []).map((option) => option.textContent?.trim())).toEqual([
      "No stack (standalone)",
      "Apple stack",
      "Zulu stack",
    ]);

    changeSelect(select as HTMLSelectElement, "apple");
    expect(onChange).toHaveBeenCalledWith("apple");
  });

  it("keeps custom values available through a companion text field", () => {
    const onChange = vi.fn();
    render(
      <SearchableSelect
        options={[{ value: "chase", label: "Chase" }]}
        value=""
        onChange={onChange}
        allowCustom
        aria-label="Card issuer"
      />
    );

    const select = container?.querySelector<HTMLSelectElement>('select[aria-label="Card issuer"]');
    const customOption = Array.from(select?.options || []).find((option) => option.textContent === "Other…");
    changeSelect(select as HTMLSelectElement, customOption?.value || "");

    const input = container?.querySelector<HTMLInputElement>('[data-native-select-custom-input="true"]');
    expect(onChange).toHaveBeenCalledWith("");
    expect(input).toBeTruthy();

    act(() => {
      const valueSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      valueSetter?.call(input, "Local Credit Union");
      input?.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(onChange).toHaveBeenLastCalledWith("Local Credit Union");
  });
});
