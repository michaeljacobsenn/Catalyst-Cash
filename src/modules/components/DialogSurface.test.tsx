/* @vitest-environment jsdom */

import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DialogSurface } from "./DialogSurface.js";

vi.mock("framer-motion", async () => {
  const ReactModule = await import("react");
  const MotionDiv = ReactModule.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(function MotionDiv(
    { children, ...props },
    ref
  ) {
    const safeProps = { ...props } as Record<string, unknown>;
    delete safeProps.initial;
    delete safeProps.animate;
    delete safeProps.exit;
    delete safeProps.transition;
    return <div ref={ref} {...safeProps}>{children}</div>;
  });
  return {
    AnimatePresence: ({ children }: { children: React.ReactNode }) => <>{children}</>,
    motion: { div: MotionDiv },
    useReducedMotion: () => false,
  };
});

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement | null = null;

afterEach(() => {
  if (root) {
    act(() => root?.unmount());
  }
  root = null;
  container?.remove();
  container = null;
  document.body.innerHTML = "";
  document.body.style.overflow = "";
  vi.restoreAllMocks();
});

function render(element: React.ReactNode) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root?.render(element));
}

describe("DialogSurface", () => {
  it("provides the shared modal semantics, focus, and scroll lock", async () => {
    const onClose = vi.fn();
    render(
      <DialogSurface open onClose={onClose} title="Review changes" showCloseButton>
        <button type="button">Confirm</button>
      </DialogSurface>
    );
    await act(async () => new Promise((resolve) => window.setTimeout(resolve, 0)));

    const dialog = document.body.querySelector<HTMLElement>('[role="dialog"]');
    expect(dialog?.getAttribute("aria-modal")).toBe("true");
    expect(dialog?.getAttribute("data-dialog-surface")).toBe("dialog");
    expect(dialog?.textContent).toContain("Review changes");
    expect(document.body.style.overflow).toBe("hidden");
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Close");

    act(() => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes only when the backdrop itself is selected", () => {
    const onClose = vi.fn();
    render(
      <DialogSurface open onClose={onClose} ariaLabel="Options">
        <button type="button">Inside</button>
      </DialogSurface>
    );

    const inside = document.body.querySelector<HTMLButtonElement>("button");
    act(() => inside?.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    expect(onClose).not.toHaveBeenCalled();

    const backdrop = document.body.querySelector<HTMLElement>('[data-dialog-backdrop="true"]');
    act(() => backdrop?.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("uses the sheet contract without implying an unavailable drag gesture", () => {
    render(
      <DialogSurface open onClose={() => undefined} variant="sheet" ariaLabel="Sheet options">
        Sheet body
      </DialogSurface>
    );

    expect(document.body.querySelector('[data-dialog-surface="sheet"]')).toBeTruthy();
    expect(document.body.querySelector('[data-dialog-grabber="true"]')).toBeNull();
  });

  it("shows a grabber only when the caller provides a real drag contract", () => {
    render(
      <DialogSurface open onClose={() => undefined} variant="sheet" ariaLabel="Draggable sheet" showGrabber>
        Sheet body
      </DialogSurface>
    );

    expect(document.body.querySelector('[data-dialog-grabber="true"]')).toBeTruthy();
  });
});
