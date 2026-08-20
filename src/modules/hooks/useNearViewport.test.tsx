/* @vitest-environment jsdom */

import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useNearViewport } from "./useNearViewport";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

interface ObserverHarness {
  callback: IntersectionObserverCallback;
  disconnect: ReturnType<typeof vi.fn>;
  observe: ReturnType<typeof vi.fn>;
}
let container: HTMLDivElement | null = null;
let root: Root | null = null;
let observers: ObserverHarness[] = [];

function Client({ disabled = false }: { disabled?: boolean }) {
  const { nearViewport, ref } = useNearViewport({ disabled });
  return <div ref={ref} data-near-viewport={nearViewport ? "true" : "false"} />;
}

beforeEach(() => {
  observers = [];
  class MockIntersectionObserver {
    readonly root = null;
    readonly rootMargin = "";
    readonly thresholds = [0];
    readonly disconnect = vi.fn();
    readonly observe = vi.fn();
    readonly takeRecords = vi.fn(() => []);
    readonly unobserve = vi.fn();

    constructor(callback: IntersectionObserverCallback) {
      observers.push({
        callback,
        disconnect: this.disconnect,
        observe: this.observe,
      });
    }
  }
  vi.stubGlobal("IntersectionObserver", MockIntersectionObserver);
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  if (root) act(() => root?.unmount());
  root = null;
  container?.remove();
  container = null;
  vi.unstubAllGlobals();
});

describe("useNearViewport", () => {
  it("opens once when the observed element approaches the viewport", () => {
    act(() => root?.render(<Client />));

    expect(container?.firstElementChild?.getAttribute("data-near-viewport")).toBe("false");
    expect(observers).toHaveLength(1);
    expect(observers[0]?.observe).toHaveBeenCalledWith(container?.firstElementChild);

    act(() => {
      observers[0]?.callback([
        { isIntersecting: false, intersectionRatio: 0 } as IntersectionObserverEntry,
      ], {} as IntersectionObserver);
    });
    expect(container?.firstElementChild?.getAttribute("data-near-viewport")).toBe("false");

    act(() => {
      observers[0]?.callback([
        { isIntersecting: true, intersectionRatio: 0.1 } as IntersectionObserverEntry,
      ], {} as IntersectionObserver);
    });
    expect(container?.firstElementChild?.getAttribute("data-near-viewport")).toBe("true");
    expect(observers[0]?.disconnect).toHaveBeenCalled();
  });

  it("stays open without constructing an observer for eager content", () => {
    act(() => root?.render(<Client disabled />));

    expect(container?.firstElementChild?.getAttribute("data-near-viewport")).toBe("true");
    expect(observers).toHaveLength(0);
  });
});
