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

function renderWelcome(overrides: Partial<React.ComponentProps<typeof PageWelcome>> = {}) {
  const props = {
    onNext: vi.fn(),
    onStartFast: vi.fn(),
    onRestore: vi.fn(),
    onPreviewSample: vi.fn(),
    ...overrides,
  };
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root?.render(<PageWelcome {...props} />);
  });
  return props;
}

function findButton(label: string, rootNode: ParentNode = document.body) {
  return Array.from(rootNode.querySelectorAll<HTMLButtonElement>("button"))
    .find((button) => button.textContent?.includes(label));
}

describe("PageWelcome", () => {
  it("demonstrates Catalyst's prioritization lens without presenting a calculated result", () => {
    renderWelcome();

    expect(container?.querySelector("h2")?.textContent).toBe("Find Your Next Money Move");
    const lensGroup = container?.querySelector('[role="group"][aria-label="Choose a sample audit lens"]');
    const cashButton = findButton("Cash Flow", lensGroup || undefined);
    const debtButton = findButton("Pay Off Debt", lensGroup || undefined);
    const savingsButton = findButton("Build Savings", lensGroup || undefined);
    const cardsButton = findButton("Card Rewards", lensGroup || undefined);

    expect([cashButton, debtButton, savingsButton, cardsButton].every(Boolean)).toBe(true);
    expect(container?.textContent).toContain("Choose your real goals next.");
    expect([cashButton, debtButton, savingsButton, cardsButton]
      .every((button) => button?.getAttribute("aria-pressed") === "false")).toBe(true);
    expect(cashButton?.classList.contains("welcome-focus-button")).toBe(true);
    expect(container?.textContent).toContain("Preview Ready");
    expect(container?.textContent).toContain("Choose a Lens to Preview");
    expect(container?.textContent).not.toContain("See What Changes Before Payday");
    expect(container?.querySelectorAll(".welcome-check")).toHaveLength(0);

    act(() => debtButton?.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    expect(debtButton?.getAttribute("aria-pressed")).toBe("true");
    expect(cashButton?.getAttribute("aria-pressed")).toBe("false");
    expect(container?.textContent).toContain("Protect Cash Before Paying Extra");
    expect(container?.textContent).toContain("Cash Floor");
    expect(container?.textContent).toContain("Preview only. No result.");
    expect(container?.querySelectorAll(".welcome-check")).toHaveLength(3);
    expect(container?.querySelector("#welcome-lens-preview")?.getAttribute("aria-live")).toBe("polite");

    act(() => debtButton?.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    expect(debtButton?.getAttribute("aria-pressed")).toBe("false");
    expect(container?.textContent).toContain("Preview Ready");
    expect(container?.querySelectorAll(".welcome-check")).toHaveLength(0);
    expect(container?.textContent).not.toContain("—");
  });

  it("keeps private-processing detail progressive and keyboard discoverable", () => {
    renderWelcome();

    const privacyButton = findButton("Private by Default", container || undefined);
    expect(privacyButton?.getAttribute("aria-expanded")).toBe("false");
    expect(privacyButton?.classList.contains("welcome-privacy-button")).toBe(true);
    expect(container?.textContent).not.toContain("Direct identifiers are scrubbed");

    act(() => privacyButton?.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    expect(privacyButton?.getAttribute("aria-expanded")).toBe("true");
    expect(container?.textContent).toContain("Direct identifiers are scrubbed");
    expect(container?.textContent).toContain("Catalyst asks before third-party AI processing.");
    expect(container?.querySelectorAll(".welcome-privacy-fact")).toHaveLength(3);
    expect(privacyButton?.getAttribute("aria-controls")).toBeTruthy();
    expect(document.getElementById(privacyButton?.getAttribute("aria-controls") || "")).not.toBeNull();
  });

  it("uses the existing legal destinations and does not treat legal-link clicks as consent", () => {
    const onPreviewSample = vi.fn();
    renderWelcome({ onPreviewSample });

    const previewButton = findButton("Preview Demo", container || undefined);
    const fullSetupButton = findButton("Full Setup · 2 Min");
    const quickStartButton = findButton("Quick · 1 Min");
    const disclaimer = container?.querySelector<HTMLInputElement>('input[type="checkbox"][aria-label="Accept Terms of Service and Privacy Policy"]');
    const termsLink = Array.from(container?.querySelectorAll<HTMLAnchorElement>("a") || [])
      .find((link) => link.textContent === "Terms of Service");
    const privacyLink = Array.from(container?.querySelectorAll<HTMLAnchorElement>("a") || [])
      .find((link) => link.textContent === "Privacy Policy");

    expect(termsLink?.getAttribute("href")).toBe("https://catalystcash.app/terms");
    expect(privacyLink?.getAttribute("href")).toBe("https://catalystcash.app/privacy");
    for (const link of [termsLink, privacyLink]) {
      expect(link?.getAttribute("target")).toBe("_blank");
      expect(link?.getAttribute("rel")?.split(" ")).toEqual(expect.arrayContaining(["noopener", "noreferrer"]));
      link?.addEventListener("click", (event) => event.preventDefault(), { once: true });
      act(() => link?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })));
      expect(disclaimer?.checked).toBe(false);
    }

    expect(disclaimer?.classList.contains("wiz-checkbox-input")).toBe(true);
    expect(disclaimer?.classList.contains("welcome-checkbox")).toBe(true);
    expect(disclaimer?.parentElement?.classList.contains("welcome-checkbox-hit")).toBe(true);
    expect(previewButton?.disabled).toBe(true);
    expect(fullSetupButton?.disabled).toBe(true);
    expect(quickStartButton?.disabled).toBe(true);
    expect(container?.textContent).toContain("Educational AI content, not financial, tax, legal, or investment advice.");

    act(() => disclaimer?.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    expect(disclaimer?.checked).toBe(true);
    expect(container?.querySelector('[data-legal-checkbox-indicator="true"] svg')).not.toBeNull();
    expect(previewButton?.disabled).toBe(false);
    expect(fullSetupButton?.disabled).toBe(false);
    expect(quickStartButton?.disabled).toBe(false);

    act(() => previewButton?.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    expect(onPreviewSample).toHaveBeenCalledTimes(1);
  });
});
