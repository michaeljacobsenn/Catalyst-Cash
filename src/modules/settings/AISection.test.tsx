/* @vitest-environment jsdom */

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import AISection from "./AISection";

vi.mock("../haptics.js", () => ({
  haptic: {
    light: vi.fn(),
    medium: vi.fn(),
  },
}));

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement | null = null;

afterEach(() => {
  if (root) {
    act(() => {
      root?.unmount();
    });
  }
  root = null;
  container?.remove();
  container = null;
  document.body.innerHTML = "";
});

function renderAiSection({ aiConsent = false, setAiConsent = vi.fn() }: { aiConsent?: boolean; setAiConsent?: ReturnType<typeof vi.fn> } = {}) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root?.render(
      <AISection
        activeMenu="ai"
        aiConsent={aiConsent}
        setAiConsent={setAiConsent}
        aiModel="gpt-5.4-nano"
        setAiModel={vi.fn()}
        setAiProvider={vi.fn()}
        currentProvider={{
          id: "backend",
          name: "OpenAI",
          models: [{ id: "gpt-5.4-nano", name: "Catalyst AI", tier: "free", note: "Default" }],
        }}
        selectedModel={{ id: "gpt-5.4-nano", name: "Catalyst AI", tier: "free" }}
        showUpgradeCta={false}
        showModelSelector={false}
        setShowPaywall={vi.fn()}
      />
    );
  });
}

describe("AISection", () => {
  it("keeps implementation metadata out of visible system info", () => {
    renderAiSection();

    expect(container?.textContent).toContain("System Info");
    expect(container?.textContent).toContain("Version");
    expect(container?.textContent).not.toContain("Provider");
    expect(container?.textContent).not.toContain("Model");
    expect(container?.textContent).not.toContain("Tokens");
    expect(container?.textContent).not.toContain("Output");
    expect(container?.textContent).not.toContain("JSON");
    expect(container?.textContent).not.toContain("Streaming");
  });

  it("lets a user withdraw AI data permission without granting it from settings", () => {
    const setAiConsent = vi.fn();
    renderAiSection({ aiConsent: true, setAiConsent });

    const withdrawButton = Array.from(container?.querySelectorAll("button") || [])
      .find((button) => button.textContent === "Withdraw AI Permission");
    expect(withdrawButton).toBeTruthy();

    act(() => {
      withdrawButton?.click();
    });
    expect(setAiConsent).toHaveBeenCalledWith(false);
  });
});
