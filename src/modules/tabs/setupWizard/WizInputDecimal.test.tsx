/* @vitest-environment jsdom */

import React, { useState } from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { WizInput } from "./primitives.js";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement | null = null;

afterEach(() => {
  if (root) act(() => root?.unmount());
  root = null;
  container?.remove();
  container = null;
});

function numericInput(value: string) {
  const parsed = Number(String(value || "").replace(/,/g, "."));
  return Number.isFinite(parsed) ? parsed : 0;
}

/** Mirrors PageDebts' APR field: a controlled decimal input whose parent stores
 * the parsed number and feeds it back as `value`. This is the round-trip that
 * regressed because each keystroke re-renders the parent before the next arrives. */
function DecimalHarness({ onCommit }: { onCommit: (n: number) => void }) {
  const [apr, setApr] = useState(0);
  return (
    <WizInput
      type="number"
      inputMode="decimal"
      value={apr || ""}
      onChange={(raw) => {
        const next = numericInput(raw);
        setApr(next);
        onCommit(next);
      }}
      placeholder="8.5"
    />
  );
}

function typeChar(input: HTMLInputElement, char: string) {
  const setValue = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set;
  // Real typing appends to whatever the controlled input currently shows.
  setValue?.call(input, input.value + char);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("WizInput decimal entry", () => {
  it("keeps the decimal point when typing '18.9' character by character", () => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    let committed = 0;
    act(() => root?.render(<DecimalHarness onCommit={(n) => (committed = n)} />));

    const input = container.querySelector<HTMLInputElement>("input");
    if (!input) throw new Error("no input");

    for (const char of "18.9") {
      act(() => typeChar(input, char));
    }

    expect(input.value).toBe("18.9");
    expect(committed).toBe(18.9);
  });

  it("preserves a trailing zero mid-typing ('7.50')", () => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => root?.render(<DecimalHarness onCommit={() => undefined} />));
    const input = container.querySelector<HTMLInputElement>("input");
    if (!input) throw new Error("no input");

    for (const char of "7.50") {
      act(() => typeChar(input, char));
    }
    expect(input.value).toBe("7.50");
  });

  it("keeps a bare leading dot ('.99' stays $0.99, not $99)", () => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    let committed = 0;
    act(() => root?.render(<DecimalHarness onCommit={(n) => (committed = n)} />));
    const input = container.querySelector<HTMLInputElement>("input");
    if (!input) throw new Error("no input");

    for (const char of ".99") {
      act(() => typeChar(input, char));
    }
    expect(input.value).toBe(".99");
    expect(committed).toBe(0.99);
  });

  it("survives a zero run after the dot ('0.05')", () => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    let committed = 0;
    act(() => root?.render(<DecimalHarness onCommit={(n) => (committed = n)} />));
    const input = container.querySelector<HTMLInputElement>("input");
    if (!input) throw new Error("no input");

    for (const char of "0.05") {
      act(() => typeChar(input, char));
    }
    expect(input.value).toBe("0.05");
    expect(committed).toBe(0.05);
  });
});
