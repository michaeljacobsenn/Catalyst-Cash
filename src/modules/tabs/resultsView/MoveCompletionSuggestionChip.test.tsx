/* @vitest-environment jsdom */

import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { MoveCompletionSuggestion } from "../../auditMoveDetection.js";
import MoveCompletionSuggestionChip from "./MoveCompletionSuggestionChip.js";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const suggestion: MoveCompletionSuggestion = {
  moveIndex: 0,
  transactionId: "txn-payment",
  transactionDate: "2026-07-19",
  amountCents: 15000,
  targetId: "card-sapphire",
  targetLabel: "Sapphire",
  kind: "card-payment",
};

let container: HTMLDivElement;
let root: Root;

async function renderChip({
  privacyMode = false,
  onMarkComplete = vi.fn(),
  onDismiss = vi.fn(),
  onOuterClick = vi.fn(),
} = {}) {
  await act(async () => {
    root.render(
      <div onClick={onOuterClick}>
        <MoveCompletionSuggestionChip
          suggestion={suggestion}
          privacyMode={privacyMode}
          onMarkComplete={onMarkComplete}
          onDismiss={onDismiss}
        />
      </div>,
    );
  });
  return { onMarkComplete, onDismiss, onOuterClick };
}

function button(label: string) {
  return [...container.querySelectorAll("button")].find(
    (candidate) => candidate.textContent === label,
  ) as HTMLButtonElement;
}

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe("MoveCompletionSuggestionChip", () => {
  it("renders the compact detected-payment evidence and invokes mark complete without toggling its row", async () => {
    const handlers = await renderChip();

    expect(container.textContent).toContain("Detected: $150 payment to Sapphire · Jul 19");
    const dateToken = [...container.querySelectorAll("span")].find(
      (candidate) => candidate.textContent === "· Jul 19",
    );
    expect(dateToken?.style.whiteSpace).toBe("nowrap");
    await act(async () => {
      button("Mark complete").dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(handlers.onMarkComplete).toHaveBeenCalledTimes(1);
    expect(handlers.onDismiss).not.toHaveBeenCalled();
    expect(handlers.onOuterClick).not.toHaveBeenCalled();
  });

  it("dismisses independently and masks the amount in privacy mode", async () => {
    const handlers = await renderChip({ privacyMode: true });

    expect(container.textContent).toContain("Detected: $•••••• payment to Sapphire · Jul 19");
    expect(container.textContent).not.toContain("$150");
    await act(async () => {
      button("Dismiss").dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(handlers.onDismiss).toHaveBeenCalledTimes(1);
    expect(handlers.onMarkComplete).not.toHaveBeenCalled();
    expect(handlers.onOuterClick).not.toHaveBeenCalled();
  });
});
