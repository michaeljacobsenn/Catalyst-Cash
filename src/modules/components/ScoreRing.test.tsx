/* @vitest-environment jsdom */

import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { T } from "../constants.js";
import { ScoreRing } from "./ScoreRing";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement | null = null;

afterEach(() => {
  if (root) act(() => root?.unmount());
  root = null;
  container?.remove();
  container = null;
  document.body.innerHTML = "";
});

function render(element: React.ReactNode) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root?.render(element));
}

describe("ScoreRing", () => {
  it("renders the correct percentage and size token", () => {
    render(<ScoreRing score={83} size="lg" label="Freedom Score" copy="Strong profile" />);
    expect(container?.querySelector("[data-score-ring-size='lg']")).toBeTruthy();
    expect(container?.querySelector("[data-score-ring-tone='green']")).toBeTruthy();
    expect((container?.querySelector("[data-score-ring-size='lg']") as HTMLElement).style.width).toBe(`${T.ringSize.lg}px`);
    expect(container?.querySelector("[data-ring-percent='83']")).toBeTruthy();
    expect(container?.textContent).toContain("Freedom Score");
  });

  it("applies tier colors and tabular figures", () => {
    render(<ScoreRing score={35} />);
    const score = Array.from(container?.querySelectorAll("div") || []).find((node) => node.textContent === "35") as HTMLElement;
    expect(container?.innerHTML).toContain(T.status.red);
    expect(container?.querySelector("[data-score-ring-tone='red']")).toBeTruthy();
    expect(score?.style.fontVariantNumeric).toBe("tabular-nums");
  });
});
