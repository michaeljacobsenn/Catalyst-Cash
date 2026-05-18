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

describe("AppShellHeader", () => {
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

    expect(container?.querySelector('[role="dialog"]')?.textContent).toContain("Clear Ask AI chat?");
    expect(onClear).not.toHaveBeenCalled();

    const cancelButton = Array.from(container?.querySelectorAll("button") || []).find((button) => button.textContent === "Cancel");
    act(() => {
      cancelButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(container?.querySelector('[role="dialog"]')).toBeNull();
    expect(onClear).not.toHaveBeenCalled();

    act(() => {
      clearButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    const confirmButton = Array.from(container?.querySelectorAll("button") || []).find((button) => button.textContent === "Clear Chat");
    act(() => {
      confirmButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(onClear).toHaveBeenCalledTimes(1);
    expect(container?.querySelector('[role="dialog"]')).toBeNull();
    window.removeEventListener("catalyst:clear-ai-chat", onClear);
  });
});
