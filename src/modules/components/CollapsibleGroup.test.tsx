/* @vitest-environment jsdom */

import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TrendingUp } from "../icons.js";
import { CollapsibleGroup } from "./CollapsibleGroup";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement | null = null;

afterEach(() => {
  if (root) act(() => root?.unmount());
  root = null;
  container?.remove();
  container = null;
});

function render(element: React.ReactNode) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root?.render(element));
}

describe("CollapsibleGroup", () => {
  it("renders accessible header metadata and toggles with click", () => {
    const onToggle = vi.fn();
    render(<CollapsibleGroup title="Investments" icon={<TrendingUp />} count="3 sources" metric="$10,000" expanded={false} onToggle={onToggle}><div>Roth IRA</div></CollapsibleGroup>);
    const header = container?.querySelector("[data-section-header='true']");
    expect(header?.getAttribute("aria-expanded")).toBe("false");
    expect(container?.textContent).toContain("3 sources");
    expect(container?.textContent).toContain("$10,000");
    act(() => header?.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    expect(onToggle).toHaveBeenCalledTimes(1);
  });

  it("shows children when expanded and supports keyboard toggle", () => {
    const onToggle = vi.fn();
    render(<CollapsibleGroup title="Apple" expanded onToggle={onToggle}><div>iCloud+</div></CollapsibleGroup>);
    expect((container?.querySelector("[data-collapsible-body='true']") as HTMLElement).style.display).toBe("block");
    act(() => container?.querySelector("[data-section-header='true']")?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    expect(onToggle).toHaveBeenCalledTimes(1);
  });
});
