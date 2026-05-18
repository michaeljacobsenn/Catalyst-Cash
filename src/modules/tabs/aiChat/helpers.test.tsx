/* @vitest-environment jsdom */

import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { ChatMarkdown } from "./helpers.js";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement | null = null;

afterEach(() => {
  if (root) act(() => root?.unmount());
  root = null;
  container?.remove();
  container = null;
  document.body.innerHTML = "";
  (window as Window & { __privacyMode?: boolean }).__privacyMode = false;
});

function render(element: React.ReactNode) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root?.render(element));
}

describe("ChatMarkdown privacy rendering", () => {
  it("masks currency in Ask AI responses from the shared privacy source", () => {
    (window as Window & { __privacyMode?: boolean }).__privacyMode = true;

    render(<ChatMarkdown text="You have about $2,046 until payday and $68.00 due next." isStreaming={false} />);

    const text = container?.textContent || "";
    expect(text).toContain("$••••••");
    expect(text).not.toContain("$2,046");
    expect(text).not.toContain("$68.00");
  });

  it("shows currency in Ask AI responses when privacy is off", () => {
    (window as Window & { __privacyMode?: boolean }).__privacyMode = false;

    render(<ChatMarkdown text="You have about $2,046 until payday and $68.00 due next." isStreaming={false} />);

    const text = container?.textContent || "";
    expect(text).toContain("$2,046");
    expect(text).toContain("$68.00");
    expect(text).not.toContain("$••••••");
  });
});
