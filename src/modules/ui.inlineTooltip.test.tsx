/* @vitest-environment jsdom */

import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { InlineTooltip } from "./ui.js";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement | null = null;

afterEach(() => {
  if (root) act(() => root?.unmount());
  root = null;
  container?.remove();
  container = null;
});

describe("InlineTooltip checking-floor language", () => {
  it("keeps the floor input distinct from weekly spending and upcoming bills", async () => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root?.render(<InlineTooltip term="Floor">Checking Floor</InlineTooltip>);
    });

    const trigger = container.querySelector('[role="button"]') as HTMLSpanElement;
    await act(async () => trigger.focus());

    const tooltip = container.querySelector('[role="tooltip"]');
    expect(tooltip?.textContent).toContain("The minimum amount Catalyst protects in checking.");
    expect(tooltip?.textContent).toContain("Weekly spending and upcoming checking-funded bills are accounted for separately.");
    expect(tooltip?.textContent).not.toContain("checking and savings");
  });
});
