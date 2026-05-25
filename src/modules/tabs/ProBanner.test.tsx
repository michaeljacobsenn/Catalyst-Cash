/* @vitest-environment jsdom */

import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import ProBanner from "./ProBanner";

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

describe("ProBanner", () => {
  it("keeps compact banners at one stable cross-tab height", () => {
    render(<ProBanner compact label="Rewards Wallet Pro" sublabel="Pro unlocks bonus tracking, offer strategy, and deeper rewards guidance" />);

    const banner = container?.querySelector('[role="banner"]') as HTMLElement | null;
    expect(banner?.style.height).toBe("72px");
    expect(banner?.style.minHeight).toBe("72px");
    expect(banner?.style.boxSizing).toBe("border-box");
    expect(banner?.style.overflow).toBe("hidden");
    expect(banner?.style.margin).toBe("0px");
  });
});
