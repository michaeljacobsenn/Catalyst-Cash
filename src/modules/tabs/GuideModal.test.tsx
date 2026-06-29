/* @vitest-environment jsdom */

import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { readFile } from "node:fs/promises";
import { afterEach, describe, expect, it, vi } from "vitest";
import GuideModal from "./GuideModal.js";

vi.mock("framer-motion", async () => {
  const ReactModule = await import("react");
  const MotionDiv = ReactModule.forwardRef<HTMLDivElement, Record<string, unknown> & { children?: React.ReactNode; style?: React.CSSProperties }>(
    ({ children, initial, animate, transition, onPanStart, onPan, onPanEnd, style, ...props }, ref) => {
      const cleanStyle = { ...(style || {}) } as Record<string, unknown>;
      delete cleanStyle.y;
      return ReactModule.createElement("div", { ...props, ref, style: cleanStyle }, children);
    },
  );

  return {
    motion: { div: MotionDiv },
    animate: vi.fn(() => ({ stop: vi.fn() })),
    useMotionValue: vi.fn(() => ({ get: () => 0, set: vi.fn() })),
    useTransform: vi.fn(() => 1),
  };
});

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement | null = null;

afterEach(() => {
  if (root) act(() => root?.unmount());
  root = null;
  container?.remove();
  container = null;
  Object.defineProperty(window, "innerWidth", { configurable: true, value: 1024 });
});

async function render(element: React.ReactNode) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root?.render(element);
  });
}

describe("GuideModal", () => {
  it("compacts the method primer into a three-step strip on phones", async () => {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 390 });
    await render(<GuideModal proEnabled onClose={vi.fn()} />);

    const methodSteps = container?.querySelector('[data-guide-method-steps="true"]') as HTMLElement | null;
    const stepBodies = Array.from(container?.querySelectorAll('[data-guide-method-step-body="true"]') || []) as HTMLElement[];

    expect(methodSteps?.style.gridTemplateColumns).toContain("repeat(3");
    expect(stepBodies).toHaveLength(3);
    expect(stepBodies.every((body) => body.style.display === "none")).toBe(true);
  });

  it("keeps only the compact title bar pinned and moves guide framing into the scroll body", async () => {
    await render(<GuideModal proEnabled={false} onClose={vi.fn()} />);

    const pinnedHeader = container?.querySelector('[data-guide-pinned-header="true"]');
    const scrollBody = container?.querySelector('[data-guide-scroll-body="true"]');
    const methodSection = container?.querySelector('[data-guide-method-section="true"]');
    const iframe = container?.querySelector('iframe[title="Catalyst Cash Guide"]');

    expect(pinnedHeader).toBeTruthy();
    expect(scrollBody).toBeTruthy();
    expect(methodSection).toBeTruthy();
    expect(iframe).toBeTruthy();
    expect(scrollBody?.contains(methodSection || null)).toBe(true);

    expect(pinnedHeader?.textContent).toContain("Catalyst Cash Guide");
    expect(pinnedHeader?.textContent).toContain("Free");
    expect(pinnedHeader?.textContent).not.toContain("Brief");
    expect(pinnedHeader?.textContent).not.toContain("Act");
    expect(pinnedHeader?.textContent).not.toContain("Repeat");
    expect(pinnedHeader?.textContent).not.toContain("CATALYST CASH v");

    expect(methodSection?.textContent).toContain("A repeatable loop for finding and keeping value");
    expect(methodSection?.textContent).toContain("Brief");
    expect(methodSection?.textContent).toContain("Act");
    expect(methodSection?.textContent).toContain("Repeat");
    expect(methodSection?.textContent).toContain("CATALYST CASH v");
  });

  it("loads generated guides with price-neutral iOS paywall guidance", async () => {
    await render(<GuideModal proEnabled onClose={vi.fn()} />);

    const iframe = container?.querySelector('iframe[title="Catalyst Cash Guide"]') as HTMLIFrameElement | null;
    const guideHtml = await readFile("public/CatalystCash-Guide-Pro.html", "utf8");

    expect(iframe?.getAttribute("src")).toContain("CatalystCash-Guide-Pro.html");
    expect(guideHtml).toContain("Current localized pricing and any eligible introductory offer are shown in the iOS paywall and Apple confirmation sheet.");
    expect(guideHtml).not.toContain("$12.99");
    expect(guideHtml).not.toContain("$119.99");
    expect(guideHtml).not.toContain("$249.99");
  });

  it("keeps the generated Free guide aligned with the default-off Stage 2 offer boundary", async () => {
    await render(<GuideModal proEnabled={false} onClose={vi.fn()} />);

    const guideHtml = await readFile("public/CatalystCash-Guide-Free.html", "utf8");
    expect(guideHtml).toContain("Eligible Free cohorts can track 1 current or scheduled reward offer");
    expect(guideHtml).toContain("Existing saved offers remain available and editable; Pro unlocks the full offer wallet.");
    expect(guideHtml).toContain("The Rewards tracker shows the allowance that applies to you.");
  });
});
