/* @vitest-environment jsdom */

import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { readFile } from "node:fs/promises";
import { afterEach, describe, expect, it, vi } from "vitest";
import GuideModal from "./GuideModal.js";

vi.mock("framer-motion", async () => {
  const ReactModule = await import("react");
  const MotionElement = ReactModule.forwardRef<
    HTMLDivElement,
    Record<string, unknown> & { children?: React.ReactNode; style?: React.CSSProperties }
  >(
    ({ children, initial, animate: animationProp, transition, onPanStart, onPan, onPanEnd, style, ...props }, ref) => {
      const cleanStyle = { ...(style || {}) } as Record<string, unknown>;
      delete cleanStyle.y;
      return ReactModule.createElement("div", { ...props, ref, style: cleanStyle }, children);
    },
  );

  return {
    motion: { div: MotionElement, header: MotionElement },
    animate: vi.fn((
      _value: unknown,
      _target: unknown,
      options?: { onComplete?: () => void },
    ) => {
      options?.onComplete?.();
      return { stop: vi.fn() };
    }),
    useMotionValue: vi.fn(() => ({ get: () => 0, set: vi.fn() })),
    useReducedMotion: vi.fn(() => false),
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
  document.body.style.overflow = "";
});

async function render(element: React.ReactNode) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root?.render(element);
  });
  await act(async () => {
    await new Promise((resolve) => window.setTimeout(resolve, 0));
  });
}

function guideIframe() {
  return container?.querySelector('iframe[title="Catalyst Cash Help and Guide"]') as HTMLIFrameElement | null;
}

describe("GuideModal", () => {
  it("renders an accessible single-scroll guide shell with app-sized controls", async () => {
    await render(<GuideModal proEnabled={false} onClose={vi.fn()} />);

    const dialog = container?.querySelector('[role="dialog"][aria-modal="true"]');
    const header = container?.querySelector('[data-guide-pinned-header="true"]') as HTMLElement | null;
    const backdrop = container?.querySelector('[data-guide-backdrop="true"]') as HTMLElement | null;
    const frameShell = container?.querySelector('[data-guide-frame-shell="true"]');
    const close = container?.querySelector('button[aria-label="Close Help and Guide"]') as HTMLButtonElement | null;

    expect(dialog?.getAttribute("aria-labelledby")).toBe("guide-dialog-title");
    expect(header?.textContent).toContain("Help & Guide");
    expect(header?.textContent).toContain("Free guide");
    expect(header?.textContent).toContain("Choose a goal, then open the matching tool");
    expect(header?.getAttribute("style")).not.toContain("backdrop-filter");
    expect(backdrop?.getAttribute("style")).not.toContain("backdrop-filter");
    expect(frameShell).toBeTruthy();
    expect(guideIframe()).toBeTruthy();
    expect(container?.querySelector('[data-guide-scroll-body="true"]')).toBeNull();
    expect(container?.querySelector('[data-guide-method-section="true"]')).toBeNull();
    expect(close?.style.width).toBe("44px");
    expect(close?.style.minHeight).toBe("44px");
    expect(close?.style.borderRadius).toBe("0px");
    expect(document.body.style.overflow).toBe("hidden");
  });

  it("loads the correct generated guide and keeps purchase guidance price-neutral", async () => {
    await render(<GuideModal proEnabled onClose={vi.fn()} />);

    const guideHtml = await readFile("public/CatalystCash-Guide-Pro.html", "utf8");

    expect(guideIframe()?.getAttribute("src")).toBe("/CatalystCash-Guide-Pro.html?theme=dark");
    expect(guideHtml).toContain("Your deeper workspace is unlocked");
    expect(guideHtml).not.toContain("$12.99");
    expect(guideHtml).not.toContain("$119.99");
    expect(guideHtml).not.toContain("$249.99");
  });

  it("accepts an allowlisted same-origin action from its own iframe", async () => {
    const onNavigate = vi.fn();
    const onClose = vi.fn();
    await render(<GuideModal proEnabled={false} onClose={onClose} onNavigate={onNavigate} />);

    const iframe = guideIframe();
    expect(iframe?.contentWindow).toBeTruthy();

    await act(async () => {
      window.dispatchEvent(new MessageEvent("message", {
        data: { type: "CATALYST_GUIDE_ACTION", action: "open_budget" },
        origin: window.location.origin,
        source: iframe?.contentWindow,
      }));
    });

    expect(onNavigate).toHaveBeenCalledWith("cashflow", { cashflowView: "budget" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("rejects wrong-origin, wrong-source, and unknown guide actions", async () => {
    const onNavigate = vi.fn();
    await render(<GuideModal proEnabled={false} onClose={vi.fn()} onNavigate={onNavigate} />);

    const source = guideIframe()?.contentWindow;
    expect(source).toBeTruthy();

    await act(async () => {
      window.dispatchEvent(new MessageEvent("message", {
        data: { type: "CATALYST_GUIDE_ACTION", action: "open_budget" },
        origin: "https://example.invalid",
        source,
      }));
      window.dispatchEvent(new MessageEvent("message", {
        data: { type: "CATALYST_GUIDE_ACTION", action: "open_budget" },
        origin: window.location.origin,
        source: window,
      }));
      window.dispatchEvent(new MessageEvent("message", {
        data: { type: "CATALYST_GUIDE_ACTION", action: "open_everything" },
        origin: window.location.origin,
        source,
      }));
    });

    expect(onNavigate).not.toHaveBeenCalled();
  });

  it("focuses the close control, handles Escape, and restores prior focus", async () => {
    const opener = document.createElement("button");
    document.body.appendChild(opener);
    opener.focus();
    document.body.style.overflow = "auto";
    const onDismissStart = vi.fn();
    const onClose = vi.fn();

    await render(<GuideModal onClose={onClose} onDismissStart={onDismissStart} />);
    const close = container?.querySelector('button[aria-label="Close Help and Guide"]');

    expect(document.activeElement).toBe(close);
    expect(opener.getAttribute("aria-hidden")).toBe("true");
    expect(opener.inert).toBe(true);

    await act(async () => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });

    expect(onDismissStart).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);

    act(() => root?.unmount());
    root = null;
    expect(document.activeElement).toBe(opener);
    expect(document.body.style.overflow).toBe("auto");
    expect(opener.getAttribute("aria-hidden")).toBeNull();
    expect(opener.inert).toBe(false);
    opener.remove();
  });

  it("keeps the Free guide aligned with manual rewards and contextual Pro value", async () => {
    await render(<GuideModal proEnabled={false} onClose={vi.fn()} />);

    const guideHtml = await readFile("public/CatalystCash-Guide-Free.html", "utf8");
    expect(guideIframe()?.getAttribute("src")).toBe("/CatalystCash-Guide-Free.html?theme=dark");
    expect(guideHtml).toContain("Free supports manual tracking; Pro adds catalog browsing with in-context evidence status and deeper guidance.");
    expect(guideHtml).toContain("Eligible fresh users can try Pro for 7 days with no card and no auto-renewal.");
    expect(guideHtml).not.toContain("Free tracks one active offer");
  });
});
