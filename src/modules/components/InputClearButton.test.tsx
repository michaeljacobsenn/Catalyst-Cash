/* @vitest-environment jsdom */

import { act, useRef, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";

import InputClearButton from "./InputClearButton";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement | null = null;

afterEach(() => {
  if (root) {
    act(() => root?.unmount());
  }
  root = null;
  container?.remove();
  container = null;
});

function Harness() {
  const [query, setQuery] = useState("coffee");
  const inputRef = useRef<HTMLInputElement>(null);

  return (
    <div>
      <input ref={inputRef} value={query} onChange={event => setQuery(event.target.value)} />
      <InputClearButton
        ariaLabel="Clear merchant search"
        inputRef={inputRef}
        onClear={() => setQuery("")}
        visible={Boolean(query)}
      />
    </div>
  );
}

function renderHarness() {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root?.render(<Harness />));
}

describe("InputClearButton", () => {
  it("clears without blurring the associated input and preserves its aria-label", () => {
    renderHarness();
    const input = container?.querySelector("input") as HTMLInputElement;
    const button = container?.querySelector("button") as HTMLButtonElement;
    input.focus();

    const pointerDownAllowed = button.dispatchEvent(new Event("pointerdown", { bubbles: true, cancelable: true }));
    expect(pointerDownAllowed).toBe(false);

    act(() => button.click());

    expect(input.value).toBe("");
    expect(document.activeElement).toBe(input);
    expect(button.getAttribute("aria-label")).toBe("Clear merchant search");
  });

  it("keeps the reserved button mounted but non-interactive when empty", () => {
    renderHarness();
    const button = container?.querySelector("button") as HTMLButtonElement;

    act(() => button.click());

    expect(container?.querySelector("button")).toBe(button);
    expect(button.dataset.visible).toBe("false");
    expect(button.getAttribute("aria-hidden")).toBe("true");
    expect(button.tabIndex).toBe(-1);
  });
});
