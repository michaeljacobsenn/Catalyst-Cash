/* @vitest-environment jsdom */

import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import { TRANSACTION_SEARCH_DEBOUNCE_MS, useDebouncedTransactionSearch } from "./search";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement | null = null;

function Probe({ query, onValue }: { query: string; onValue: (value: string) => void }) {
  const debounced = useDebouncedTransactionSearch(query);
  React.useEffect(() => onValue(debounced), [debounced, onValue]);
  return <span>{debounced}</span>;
}

function render(element: React.ReactNode) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root?.render(element));
}

afterEach(() => {
  if (root) act(() => root?.unmount());
  root = null;
  container?.remove();
  container = null;
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe("useDebouncedTransactionSearch", () => {
  it("waits before publishing non-empty search input and clears immediately", () => {
    vi.useFakeTimers();
    const onValue = vi.fn();

    render(<Probe query="" onValue={onValue} />);
    act(() => root?.render(<Probe query="target" onValue={onValue} />));

    expect(container?.textContent).toBe("");
    expect(onValue).toHaveBeenLastCalledWith("");

    act(() => vi.advanceTimersByTime(TRANSACTION_SEARCH_DEBOUNCE_MS - 1));
    expect(container?.textContent).toBe("");

    act(() => vi.advanceTimersByTime(1));
    expect(container?.textContent).toBe("target");
    expect(onValue).toHaveBeenLastCalledWith("target");

    act(() => root?.render(<Probe query="" onValue={onValue} />));
    expect(container?.textContent).toBe("");
    expect(onValue).toHaveBeenLastCalledWith("");
  });
});
