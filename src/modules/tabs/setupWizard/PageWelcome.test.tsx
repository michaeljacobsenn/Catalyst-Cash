/* @vitest-environment jsdom */

import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PageWelcome } from "./PageWelcome";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement | null = null;

afterEach(() => {
  if (root) act(() => root?.unmount());
  root = null;
  container?.remove();
  container = null;
});

function renderWelcome(onPreviewSample: () => void) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root?.render(
      <PageWelcome
        onNext={vi.fn()}
        onStartFast={vi.fn()}
        onPreviewSample={onPreviewSample}
      />
    );
  });
}

describe("PageWelcome sample preview", () => {
  it("requires disclaimer acceptance and keeps the sample honestly labeled", () => {
    const onPreviewSample = vi.fn();
    renderWelcome(onPreviewSample);

    const previewButton = Array.from(container?.querySelectorAll("button") || [])
      .find((button) => button.textContent?.includes("Preview a sample finding"));
    expect(previewButton).toBeTruthy();
    act(() => previewButton?.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    expect(onPreviewSample).not.toHaveBeenCalled();
    expect(container?.textContent).toContain("Sample scenario · Demo data — not your money");

    const disclaimer = container?.querySelector('[role="checkbox"][aria-label="Accept legal disclaimer"]');
    act(() => disclaimer?.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    act(() => previewButton?.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    expect(onPreviewSample).toHaveBeenCalledTimes(1);
  });
});
