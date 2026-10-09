/* @vitest-environment jsdom */

import React, { createRef } from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import AppShellHeader from "./AppShellHeader";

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

function render(element: React.ReactNode) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root?.render(element);
  });
}

const demoStages = [
  {
    id: "everyday_momentum",
    name: "John Smith - Month 1",
    stageLabel: "Phase 1",
    focus: "Baseline setup",
    outcome: "Thin liquidity, tracked bills, and the first weekly payoff decision.",
    highlights: [
      { surface: "Bills", label: "Recurring spend baseline", detail: "Five core bills with payment sources and due dates." },
    ],
  },
  { id: "debt_reset", name: "John Smith - Month 3", stageLabel: "Phase 2", focus: "Debt reset" },
  { id: "steady_builder", name: "John Smith - Month 5", stageLabel: "Phase 3", focus: "Optimization" },
  { id: "wealth_builder", name: "John Smith - Month 6", stageLabel: "Phase 4", focus: "Wealth builder" },
];

const demoFeatureOutline = [
  { surface: "Dashboard", panels: ["Money Snapshot", "Next move"] },
  { surface: "Bills", panels: ["Recurring spend status", "Active renewals", "Best-card chips"] },
];

describe("AppShellHeader", () => {
  it("keeps the compact context label readable without opacity dimming", () => {
    render(
      <AppShellHeader
        tab="dashboard"
        topBarRef={createRef<HTMLDivElement>()}
        headerHidden={false}
        showGuide={false}
        setShowGuide={vi.fn()}
        privacyMode={false}
        setPrivacyMode={vi.fn()}
        navTo={vi.fn()}
      />
    );

    const contextLabel = Array.from(container?.querySelectorAll("div") || [])
      .find((node) => node.textContent === "Weekly Overview");
    expect(contextLabel?.style.fontSize).toBe("10px");
    expect(contextLabel?.style.color).toBe("rgb(127, 141, 166)");
    expect(contextLabel?.style.opacity).toBe("");
  });

  it("keeps the shared privacy toggle visible and wired on the Ask AI tab", () => {
    const setPrivacyMode = vi.fn();

    render(
      <AppShellHeader
        tab="chat"
        topBarRef={createRef<HTMLDivElement>()}
        headerHidden={false}
        showGuide={false}
        setShowGuide={vi.fn()}
        privacyMode={false}
        setPrivacyMode={setPrivacyMode}
        navTo={vi.fn()}
      />
    );

    const privacyButton = container?.querySelector('button[aria-label="Enable Privacy Mode"]') as HTMLButtonElement | null;
    expect(privacyButton).toBeTruthy();
    expect(privacyButton?.style.visibility).not.toBe("hidden");

    act(() => {
      privacyButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(setPrivacyMode).toHaveBeenCalledWith(expect.any(Function));
  });

  it("disables the Ask AI clear-chat button while chat is empty", () => {
    const onClear = vi.fn();
    window.addEventListener("catalyst:clear-ai-chat", onClear);

    render(
      <AppShellHeader
        tab="chat"
        topBarRef={createRef<HTMLDivElement>()}
        headerHidden={false}
        showGuide={false}
        setShowGuide={vi.fn()}
        privacyMode={false}
        setPrivacyMode={vi.fn()}
        navTo={vi.fn()}
      />
    );

    const clearButton = container?.querySelector('button[aria-label="Clear chat"]') as HTMLButtonElement | null;
    expect(clearButton).toBeTruthy();
    expect(clearButton?.disabled).toBe(true);

    act(() => {
      clearButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(onClear).not.toHaveBeenCalled();
    window.removeEventListener("catalyst:clear-ai-chat", onClear);
  });

  it("asks for confirmation before dispatching the clear-chat event", () => {
    const onClear = vi.fn();
    window.addEventListener("catalyst:clear-ai-chat", onClear);

    render(
      <AppShellHeader
        tab="chat"
        topBarRef={createRef<HTMLDivElement>()}
        headerHidden={false}
        showGuide={false}
        setShowGuide={vi.fn()}
        privacyMode={false}
        setPrivacyMode={vi.fn()}
        navTo={vi.fn()}
      />
    );

    act(() => {
      window.dispatchEvent(new CustomEvent("catalyst:ai-chat-state", { detail: { hasMessages: true } }));
    });

    const clearButton = container?.querySelector('button[aria-label="Clear chat"]') as HTMLButtonElement | null;
    expect(clearButton?.disabled).toBe(false);

    act(() => {
      clearButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    const dialog = document.body.querySelector('[role="dialog"]') as HTMLElement | null;
    expect(dialog?.textContent).toContain("Clear Ask AI chat?");
    expect(dialog?.style.position).toBe("fixed");
    expect(dialog?.style.alignItems).toBe("center");
    expect(onClear).not.toHaveBeenCalled();

    const cancelButton = Array.from(document.body.querySelectorAll("button") || []).find((button) => button.textContent === "Cancel");
    act(() => {
      cancelButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
    expect(onClear).not.toHaveBeenCalled();

    act(() => {
      clearButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    const confirmButton = Array.from(document.body.querySelectorAll("button") || []).find((button) => button.textContent === "Clear Chat");
    act(() => {
      confirmButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(onClear).toHaveBeenCalledTimes(1);
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
    window.removeEventListener("catalyst:clear-ai-chat", onClear);
  });

  it("only shows the demo stage picker while demo mode is active", () => {
    render(
      <AppShellHeader
        tab="dashboard"
        topBarRef={createRef<HTMLDivElement>()}
        headerHidden={false}
        showGuide={false}
        setShowGuide={vi.fn()}
        privacyMode={false}
        setPrivacyMode={vi.fn()}
        navTo={vi.fn()}
        demoActive={false}
        demoStageId="everyday_momentum"
        demoStages={demoStages}
        onSelectDemoStage={vi.fn()}
      />
    );

    expect(container?.querySelector('select[aria-label="Select demo phase"]')).toBeNull();
    expect(container?.textContent).not.toContain("Demo data, not your money");
  });

  it("stage picker advances to a later curated demo stage", () => {
    const onSelectDemoStage = vi.fn();

    render(
      <AppShellHeader
        tab="dashboard"
        topBarRef={createRef<HTMLDivElement>()}
        headerHidden={false}
        showGuide={false}
        setShowGuide={vi.fn()}
        privacyMode={false}
        setPrivacyMode={vi.fn()}
        navTo={vi.fn()}
        demoActive
        demoStageId="everyday_momentum"
        demoStages={demoStages}
        onSelectDemoStage={onSelectDemoStage}
      />
    );

    const picker = container?.querySelector('select[aria-label="Select demo phase"]') as HTMLSelectElement | null;
    expect(picker?.value).toBe("everyday_momentum");
    expect(Array.from(picker?.options || []).map((option) => option.textContent)).toEqual([
      "Phase 1 - Baseline setup",
      "Phase 2 - Debt reset",
      "Phase 3 - Optimization",
      "Phase 4 - Wealth builder",
    ]);
    expect(picker?.style.textAlign).toBe("center");
    expect(picker?.style.textAlignLast).toBe("center");
    expect(container?.textContent).toContain("Sample scenario");
    expect(container?.textContent).toContain("Demo data, not your money");

    act(() => {
      if (!picker) return;
      picker.value = "debt_reset";
      picker.dispatchEvent(new Event("change", { bubbles: true }));
    });

    expect(onSelectDemoStage).toHaveBeenCalledWith("debt_reset");
  });

  it("matches demo stage and reset controls to the demo badge height", () => {
    render(
      <AppShellHeader
        tab="dashboard"
        topBarRef={createRef<HTMLDivElement>()}
        headerHidden={false}
        showGuide={false}
        setShowGuide={vi.fn()}
        privacyMode={false}
        setPrivacyMode={vi.fn()}
        navTo={vi.fn()}
        demoActive
        demoStageId="everyday_momentum"
        demoStages={demoStages}
        onSelectDemoStage={vi.fn()}
        onResetDemo={vi.fn()}
      />
    );

    const demoBadge = Array.from(container?.querySelectorAll("span") || []).find((span) => span.textContent === "Sample scenario") as HTMLSpanElement | undefined;
    const picker = container?.querySelector('select[aria-label="Select demo phase"]') as HTMLSelectElement | null;
    const resetButton = Array.from(container?.querySelectorAll("button") || []).find((button) => button.textContent === "Reset") as HTMLButtonElement | undefined;

    expect(demoBadge?.style.height).toBe("22px");
    expect(picker?.style.height).toBe(demoBadge?.style.height);
    expect(resetButton?.style.height).toBe(demoBadge?.style.height);
    expect(picker?.style.minHeight).toBe(demoBadge?.style.height);
    expect(resetButton?.style.minHeight).toBe(demoBadge?.style.height);
    expect(demoBadge?.style.padding).toBe("0px 5px");
    expect(picker?.style.paddingTop).toBe(demoBadge?.style.paddingTop);
    expect(resetButton?.style.paddingTop).toBe(demoBadge?.style.paddingTop);
    expect(picker?.style.paddingBottom).toBe(demoBadge?.style.paddingBottom);
    expect(resetButton?.style.paddingBottom).toBe(demoBadge?.style.paddingBottom);
  });

  it("opens a demo tour with phase highlights and the feature panel map", async () => {
    render(
      <AppShellHeader
        tab="dashboard"
        topBarRef={createRef<HTMLDivElement>()}
        headerHidden={false}
        showGuide={false}
        setShowGuide={vi.fn()}
        privacyMode={false}
        setPrivacyMode={vi.fn()}
        navTo={vi.fn()}
        demoActive
        demoStageId="everyday_momentum"
        demoStages={demoStages}
        demoFeatureOutline={demoFeatureOutline}
        onSelectDemoStage={vi.fn()}
        onResetDemo={vi.fn()}
      />
    );

    expect(container?.textContent).toContain("Phase 1: Baseline setup");
    expect(container?.querySelector("#demo-feature-outline")).toBeNull();

    const tourButton = Array.from(container?.querySelectorAll("button") || []).find((button) => button.textContent?.includes("Tour"));
    act(() => {
      tourButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(tourButton?.getAttribute("aria-expanded")).toBe("true");
    await vi.waitFor(() => {
      const tourText = container?.querySelector("#demo-feature-outline")?.textContent;
      expect(tourText).toContain("Recurring spend baseline");
      expect(tourText).toContain("Best-card chips");
    });
  });

  it("stage picker goes backward to an earlier curated demo stage", () => {
    const onSelectDemoStage = vi.fn();

    render(
      <AppShellHeader
        tab="dashboard"
        topBarRef={createRef<HTMLDivElement>()}
        headerHidden={false}
        showGuide={false}
        setShowGuide={vi.fn()}
        privacyMode={false}
        setPrivacyMode={vi.fn()}
        navTo={vi.fn()}
        demoActive
        demoStageId="steady_builder"
        demoStages={demoStages}
        onSelectDemoStage={onSelectDemoStage}
      />
    );

    const picker = container?.querySelector('select[aria-label="Select demo phase"]') as HTMLSelectElement | null;
    expect(picker?.value).toBe("steady_builder");

    act(() => {
      if (!picker) return;
      picker.value = "everyday_momentum";
      picker.dispatchEvent(new Event("change", { bubbles: true }));
    });

    expect(onSelectDemoStage).toHaveBeenCalledWith("everyday_momentum");
  });

  it("keeps Reset separate from demo stage navigation", () => {
    const onSelectDemoStage = vi.fn();
    const onResetDemo = vi.fn();

    render(
      <AppShellHeader
        tab="dashboard"
        topBarRef={createRef<HTMLDivElement>()}
        headerHidden={false}
        showGuide={false}
        setShowGuide={vi.fn()}
        privacyMode={false}
        setPrivacyMode={vi.fn()}
        navTo={vi.fn()}
        demoActive
        demoStageId="wealth_builder"
        demoStages={demoStages}
        onSelectDemoStage={onSelectDemoStage}
        onResetDemo={onResetDemo}
      />
    );

    const picker = container?.querySelector('select[aria-label="Select demo phase"]') as HTMLSelectElement | null;
    const resetButton = Array.from(container?.querySelectorAll("button") || []).find((button) => button.textContent === "Reset");
    expect(picker).toBeTruthy();
    expect(resetButton).toBeTruthy();

    act(() => {
      resetButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(onResetDemo).toHaveBeenCalledTimes(1);
    expect(onSelectDemoStage).not.toHaveBeenCalled();
  });
});
