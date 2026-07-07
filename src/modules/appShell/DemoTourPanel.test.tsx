/* @vitest-environment jsdom */

import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import DemoTourPanel from "./DemoTourPanel.js";

let root: Root | null = null;
let container: HTMLDivElement | null = null;

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  if (root) act(() => root?.unmount());
  root = null;
  container?.remove();
  container = null;
  document.body.innerHTML = "";
});

describe("DemoTourPanel", () => {
  it("renders new tour surfaces without a surface allowlist", async () => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);

    await act(async () => {
      root?.render(
        <DemoTourPanel
          currentDemoStage={{
            id: "debt_reset",
            name: "John Smith - Month 3",
            stageLabel: "Phase 2",
            highlights: [
              { surface: "Your Plan", label: "Goal progress", detail: "Tracks movement from setup." },
              { surface: "Ask AI", label: "Personalized coaching", detail: "Adapts to goals and tone." },
            ],
          }}
          demoFeatureOutline={[
            { surface: "Your Plan", panels: ["Setup baseline", "Goal progress"] },
            { surface: "Ask AI", panels: ["Goal-aware answers", "Money-feeling tone"] },
          ]}
        />
      );
    });

    expect(container.textContent).toContain("Your Plan");
    expect(container.textContent).toContain("Goal progress");
    expect(container.textContent).toContain("Ask AI");
    expect(container.textContent).toContain("Money-feeling tone");
  });
});
