/* @vitest-environment jsdom */

import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CollapseToggle } from "./CollapseToggle";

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
});

function render(element: React.ReactNode) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root?.render(element);
  });
}

describe("CollapseToggle", () => {
  it("renders collapsed and expanded states accessibly", () => {
    const onClick = vi.fn();
    render(<CollapseToggle expanded={false} label="Expand Apple stack" onClick={onClick} />);

    const button = container?.querySelector("button");
    expect(button?.getAttribute("aria-label")).toBe("Expand Apple stack");
    expect(button?.getAttribute("aria-expanded")).toBe("false");

    act(() => {
      button?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(onClick).toHaveBeenCalledTimes(1);

    act(() => {
      root?.render(<CollapseToggle expanded label="Collapse Apple stack" onClick={onClick} />);
    });
    expect(container?.querySelector("button")?.getAttribute("aria-expanded")).toBe("true");
  });
});
