/* @vitest-environment jsdom */

import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { T } from "../constants.js";
import { TrendingUp } from "../icons.js";
import { SectionHeader } from "./SectionHeader";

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

describe("SectionHeader", () => {
  it("renders icon, count, metric, and action", () => {
    render(<SectionHeader title="Investments" icon={<TrendingUp />} color={T.accent.emerald} count="3 sources" metric="$10,000" action={<button type="button">Sync</button>} />);
    expect(container?.textContent).toContain("Investments");
    expect(container?.textContent).toContain("3 sources");
    expect(container?.textContent).toContain("$10,000");
    expect(container?.textContent).toContain("Sync");
  });

  it("toggles accessibly when collapsible", () => {
    const onToggle = vi.fn();
    render(<SectionHeader title="Active Renewals" collapsible expanded={false} onToggle={onToggle} />);
    const header = container?.querySelector("[data-section-header='true']");
    expect(header?.getAttribute("role")).toBe("button");
    expect(header?.getAttribute("aria-expanded")).toBe("false");
    expect(header?.querySelector("button")).toBeNull();
    expect(header?.querySelector("[data-section-toggle-indicator='true']")).toBeTruthy();
    act(() => header?.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true })));
    expect(onToggle).toHaveBeenCalledTimes(1);
  });
});
