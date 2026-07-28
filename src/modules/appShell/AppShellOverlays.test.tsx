/* @vitest-environment jsdom */

import React, { useState } from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../trust/TrustSummarySheet.js", () => ({
  default: () => <button type="button">Trust details</button>,
}));

import AiConsentModal from "./AiConsentModal.js";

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
});

function Harness({ onCancel }: { onCancel: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>Review AI consent</button>
      <AiConsentModal
        open={open}
        onCancel={() => {
          onCancel();
          setOpen(false);
        }}
        onConfirm={vi.fn()}
      />
    </>
  );
}

function findButton(label: string) {
  return Array.from(document.querySelectorAll<HTMLButtonElement>("button")).find((button) => button.textContent === label) || null;
}

describe("AiConsentModal", () => {
  it("labels the dialog, traps focus, cancels with Escape, and restores the opener", async () => {
    const onCancel = vi.fn();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => root?.render(<Harness onCancel={onCancel} />));

    const opener = findButton("Review AI consent");
    opener?.focus();
    act(() => opener?.click());
    await act(async () => new Promise((resolve) => window.setTimeout(resolve, 0)));

    const dialog = document.querySelector<HTMLElement>('[role="dialog"]');
    const close = document.querySelector<HTMLButtonElement>('[aria-label="Close AI Data Consent"]');
    const keepLocal = findButton("Keep Local");
    const agree = findButton("I Agree");
    const titleId = dialog?.getAttribute("aria-labelledby") || "";
    const descriptionId = dialog?.getAttribute("aria-describedby") || "";

    expect(dialog?.getAttribute("aria-modal")).toBe("true");
    expect(document.getElementById(titleId)?.textContent).toBe("AI Data Consent");
    expect(document.getElementById(descriptionId)?.textContent).toContain("sends financial context to OpenAI");
    expect(dialog?.textContent).toContain("card product names");
    expect(document.activeElement).toBe(keepLocal);

    agree?.focus();
    act(() => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true })));
    expect(document.activeElement).toBe(close);

    close?.focus();
    act(() => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", shiftKey: true, bubbles: true, cancelable: true })));
    expect(document.activeElement).toBe(agree);

    opener?.focus();
    act(() => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true })));
    expect(document.activeElement).toBe(close);

    act(() => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));

    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(opener);
  });
});
