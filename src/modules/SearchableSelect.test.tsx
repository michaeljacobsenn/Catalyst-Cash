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

describe("SearchableSelect", () => {
  it("forwards an accessible name and description to its trigger", () => {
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

    const trigger = container?.querySelector<HTMLButtonElement>(".searchable-select-trigger");
    expect(trigger?.getAttribute("aria-labelledby")).toBe("issuer-label");
    expect(trigger?.getAttribute("aria-describedby")).toBe("issuer-help");
    expect(trigger?.style.outline).toBe("");
  });

  it("exposes listbox state and closes cleanly on Escape", () => {
    render(
      <SearchableSelect
        options={[
          { value: "chase", label: "Chase" },
          { value: "amex", label: "American Express" },
        ]}
        value={null}
        onChange={vi.fn()}
        placeholder="Select account…"
      />
    );

    const trigger = container?.querySelector("button");
    expect(trigger).toBeTruthy();
    expect(trigger?.getAttribute("aria-expanded")).toBe("false");

    act(() => {
      trigger?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(trigger?.getAttribute("aria-expanded")).toBe("true");
    expect(document.body.querySelector('[role="listbox"]')).toBeTruthy();
    expect((document.body.querySelector("[data-ss-portal]") as HTMLElement | null)?.style.zIndex).toBe("100010");

    const searchInput = document.body.querySelector('input[aria-label="Filter options"]');
    expect(searchInput).toBeTruthy();

    act(() => {
      searchInput?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });

    expect(document.body.querySelector('[role="listbox"]')).toBeNull();
    expect(trigger?.getAttribute("aria-expanded")).toBe("false");
  });

  it("emits an empty value when the standalone option is selected", () => {
    const onChange = vi.fn();
    render(
      <SearchableSelect
        options={[
          { value: "", label: "No stack (standalone)", group: "Assignment" },
          { value: "apple", label: "Apple stack", group: "Billing merchants" },
        ]}
        value="apple"
        onChange={onChange}
        placeholder="Choose stack"
      />
    );

    const trigger = container?.querySelector("button");
    act(() => {
      trigger?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    const standaloneOption = Array.from(document.body.querySelectorAll("[role='option']")).find((option) =>
      option.textContent?.includes("No stack")
    );
    act(() => {
      standaloneOption?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(onChange).toHaveBeenCalledWith("");
  });
});
