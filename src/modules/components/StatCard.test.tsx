/* @vitest-environment jsdom */

import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { T } from "../constants.js";
import { StatCard } from "./StatCard";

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

describe("StatCard", () => {
  it("renders value, descriptor, trend, and sparkline", () => {
    render(<StatCard label="Weekly" value="$57.04" descriptor="per week" trend={{ direction: "up", value: "4%" }} sparkline={[1, 3, 2, 5, 8, 7]} tone="primary" variant="wide" />);
    expect(container?.textContent).toContain("Weekly");
    expect(container?.textContent).toContain("$57.04");
    expect(container?.textContent).toContain("per week");
    expect(container?.querySelector("[data-sparkline='true']")).toBeTruthy();
    expect(container?.querySelector("[data-trend-direction='up']")).toBeTruthy();
  });

  it("renders compact and wide variants distinctly with hover state", () => {
    render(<div><StatCard label="Compact" value="1" variant="compact" /><StatCard label="Wide" value="2" variant="wide" /></div>);
    expect(container?.querySelector("[data-stat-variant='compact']")).toBeTruthy();
    const wide = container?.querySelector("[data-stat-variant='wide']") as HTMLElement;
    act(() => wide.dispatchEvent(new MouseEvent("mouseover", { bubbles: true })));
    expect(wide.style.transform).toBe("translateY(-1px)");
    expect(wide.style.boxShadow).toBe(T.shadow.card);
  });

  it("keeps default StatCard elevation isolated from Rewards flattening", () => {
    render(<StatCard label="Default" value="1" />);
    const card = container?.querySelector("[data-stat-variant='default']") as HTMLElement;

    expect(card).toBeTruthy();
    expect(card.style.background).toContain("linear-gradient");
    act(() => card.dispatchEvent(new MouseEvent("mouseover", { bubbles: true })));
    expect(card.style.boxShadow).toBe(T.shadow.card);
  });
});
