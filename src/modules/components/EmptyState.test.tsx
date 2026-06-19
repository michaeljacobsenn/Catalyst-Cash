/* @vitest-environment jsdom */

import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { T } from "../constants.js";
import { Search } from "../icons.js";
import EmptyState from "./EmptyState";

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

describe("EmptyState", () => {
  it("renders each variant distinctly", () => {
    render(<div>{(["firstUse", "noResults", "completedTask", "error"] as const).map((variant) => <EmptyState key={variant} variant={variant} icon={Search} title={variant} description="Helpful teaching copy." />)}</div>);
    expect(container?.querySelectorAll("[data-empty-state-variant]").length).toBe(4);
  });

  it("can render a plain line icon without the elevated icon panel", () => {
    render(<EmptyState icon={Search} iconFrame={false} glowTone="purple" title="No results" description="Try a different search." />);

    const iconFrame = container?.querySelector("[data-empty-state-icon-frame]");
    expect(iconFrame?.getAttribute("data-empty-state-icon-frame")).toBe("plain");
    expect((iconFrame as HTMLElement | null)?.style.background).toBe("transparent");
    expect((iconFrame as HTMLElement | null)?.style.boxShadow).toBe("none");
    expect(container?.querySelector("svg")?.getAttribute("width")).toBe("56");
    expect(container?.querySelector("svg")?.getAttribute("stroke")).toBe(T.status.purple);
  });

  it("renders accent glow without GPU blur filters", () => {
    render(<EmptyState icon={Search} title="No audits yet" description="Run an audit to see results." />);

    const glowLayers = Array.from(container?.querySelectorAll("[data-empty-state-glow]") || []) as HTMLElement[];
    expect(glowLayers.length).toBe(2);
    for (const layer of glowLayers) {
      expect(layer.style.background).toContain("radial-gradient");
      expect(layer.style.filter).toBe("");
      expect(layer.style.backfaceVisibility).toBe("hidden");
    }
  });

  it("fires primary and secondary actions and exposes illustration alt text", () => {
    const primary = vi.fn();
    const secondary = vi.fn();
    render(<EmptyState title="No subscriptions yet" description="Add one to start tracking renewals." illustration={<span>*</span>} illustrationAlt="Empty subscriptions illustration" primaryAction={{ label: "Add subscription", onClick: primary }} secondaryAction={{ label: "Load demo", onClick: secondary }} teachingHint="Tip: recurring bills show here." />);
    expect(container?.querySelector('[role="img"]')?.getAttribute("aria-label")).toBe("Empty subscriptions illustration");
    const buttons = Array.from(container?.querySelectorAll("button") || []);
    act(() => buttons[0]?.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    act(() => buttons[1]?.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    expect(primary).toHaveBeenCalledTimes(1);
    expect(secondary).toHaveBeenCalledTimes(1);
    expect(container?.textContent).toContain("Tip:");
  });
});
