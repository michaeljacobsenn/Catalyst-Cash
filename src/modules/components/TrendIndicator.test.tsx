/* @vitest-environment jsdom */

import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { T } from "../constants.js";
import { TrendIndicator } from "./TrendIndicator";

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

describe("TrendIndicator", () => {
  it("renders direction icons and semantic colors", () => {
    render(<div><TrendIndicator direction="up" value="12%" /><TrendIndicator direction="down" value="4%" /><TrendIndicator direction="flat" value="0%" /></div>);
    expect(container?.textContent).toContain("▲12%");
    expect(container?.textContent).toContain("▼4%");
    expect(container?.textContent).toContain("—0%");
    expect((container?.querySelector("[data-trend-direction='up']") as HTMLElement).style.color).toBe("rgb(67, 241, 154)");
  });

  it("inverts semantic meaning when up is bad", () => {
    render(<TrendIndicator direction="up" value="$200" invertSemantic context="debt" />);
    expect((container?.querySelector("[data-trend-direction='up']") as HTMLElement).style.color).toBe("rgb(222, 107, 114)");
    expect(container?.textContent).toContain("debt");
  });
});
