/* @vitest-environment jsdom */

import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { T } from "../constants.js";
import { HeroMetric } from "./HeroMetric";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement | null = null;

afterEach(() => {
  if (root) act(() => root?.unmount());
  root = null;
  container?.remove();
  container = null;
  document.body.innerHTML = "";
  vi.useRealTimers();
});

function render(element: React.ReactNode) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root?.render(element));
}

describe("HeroMetric", () => {
  it("renders each size with the correct hero token", () => {
    render(<div>{(["sm", "md", "lg", "xl"] as const).map((size) => <HeroMetric key={size} label={size} value="$100" size={size} />)}</div>);
    expect((container?.querySelector("[data-hero-size='sm'] div[title]") as HTMLElement).style.fontSize).toBe(`${T.type.heroSm.fontSize}px`);
    expect((container?.querySelector("[data-hero-size='md'] div[title]") as HTMLElement).style.fontSize).toBe(`${T.type.heroMd.fontSize}px`);
    expect((container?.querySelector("[data-hero-size='lg'] div[title]") as HTMLElement).style.fontSize).toBe(`${T.type.heroLg.fontSize}px`);
    expect((container?.querySelector("[data-hero-size='xl'] div[title]") as HTMLElement).style.fontSize).toBe(`${T.type.heroXl.fontSize}px`);
  });

  it("applies gradient, high emphasis, progress, and tabular figures", () => {
    render(<HeroMetric label="Recurring spend" value="$247/mo" gradient emphasis="high" progressPct={42} pill="4 active" />);
    const value = container?.querySelector("div[title='$247/mo']") as HTMLElement;
    expect(value.style.background).toContain("linear-gradient");
    expect(value.style.textShadow).toContain("rgba");
    expect(value.style.fontVariantNumeric).toBe("tabular-nums");
    expect(container?.querySelector("[data-progress-pct='42']")).toBeTruthy();
    expect(container?.textContent).toContain("4 active");
  });

  it("starts numeric values with count-up enabled", () => {
    render(<HeroMetric label="Score" value={1200} formatter={(value) => `$${Math.round(value)}`} />);
    const value = container?.querySelector("[data-count-up='true']") as HTMLElement;
    expect(value).toBeTruthy();
    expect(value.textContent).toContain("$0");
  });
});
