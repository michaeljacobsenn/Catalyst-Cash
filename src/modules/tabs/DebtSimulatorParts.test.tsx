/* @vitest-environment jsdom */

import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import { DebtSimulatorSheet } from "./DebtSimulatorParts.js";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLDivElement | null = null;

async function renderSheet(onClose: () => void) {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root?.render(
      <DebtSimulatorSheet ariaLabel="Debt payoff simulator" onClose={onClose}>
        <div data-testid="slider-interaction">Slider content</div>
      </DebtSimulatorSheet>
    );
  });
}

function dispatchPointer(target: Element, type: "pointerdown" | "pointerup", pointerId: number) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, "pointerId", { value: pointerId });
  target.dispatchEvent(event);
}

afterEach(() => {
  if (root) act(() => root?.unmount());
  root = null;
  host?.remove();
  host = null;
  document.body.innerHTML = "";
  document.body.style.overflow = "";
});

describe("DebtSimulatorSheet", () => {
  it("does not close when a drag starts in the sheet and ends on the backdrop", async () => {
    const onClose = vi.fn();
    await renderSheet(onClose);

    const dialog = document.body.querySelector<HTMLElement>('[role="dialog"]');
    const overlay = dialog?.parentElement;
    const sliderInteraction = dialog?.querySelector<HTMLElement>('[data-testid="slider-interaction"]');
    expect(dialog).toBeTruthy();
    expect(overlay).toBeTruthy();
    expect(sliderInteraction).toBeTruthy();

    act(() => {
      dispatchPointer(sliderInteraction as HTMLElement, "pointerdown", 7);
      dispatchPointer(overlay as HTMLElement, "pointerup", 7);
    });
    expect(onClose).not.toHaveBeenCalled();

    act(() => {
      dispatchPointer(overlay as HTMLElement, "pointerdown", 8);
      dispatchPointer(overlay as HTMLElement, "pointerup", 8);
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
