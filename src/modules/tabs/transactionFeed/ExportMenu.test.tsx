/* @vitest-environment jsdom */

import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ExportMenu } from "./ExportMenu";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement | null = null;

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
});

describe("ExportMenu", () => {
  it("positions the embedded ledger export menu below the compact header", () => {
    render(<ExportMenu embedded onExportCSV={vi.fn()} onExportJSON={vi.fn()} />);

    const menu = container?.firstElementChild as HTMLElement | null;
    expect(menu?.style.top).toBe("54px");
    expect(container?.textContent).toContain("Export as CSV");
    expect(container?.textContent).toContain("Export as JSON");
  });
});
