/* @vitest-environment jsdom */

import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { hapticSuccessMock } = vi.hoisted(() => ({
  hapticSuccessMock: vi.fn(),
}));

vi.mock("../haptics.js", () => ({
  haptic: { success: hapticSuccessMock },
}));

import BankConnectedPopup from "./BankConnectedPopup.js";
import { showBankConnectedConfirmation } from "../plaid/bankConnectedConfirmation.js";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement | null = null;

function setReducedMotion(matches: boolean) {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: vi.fn().mockImplementation(() => ({
      matches,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  });
}

function dialog() {
  return document.querySelector('[data-bank-connected-confirmation="true"]');
}

function buttonByText(text: string) {
  return Array.from(document.querySelectorAll("button")).find((b) => b.textContent === text);
}

async function renderHost() {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root?.render(<BankConnectedPopup />);
  });
  await act(async () => {
    await Promise.resolve();
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  hapticSuccessMock.mockReset();
  hapticSuccessMock.mockResolvedValue(undefined);
  setReducedMotion(false);
});

afterEach(() => {
  if (root) act(() => root?.unmount());
  root = null;
  container?.remove();
  container = null;
  document.body.innerHTML = "";
  vi.useRealTimers();
});

describe("BankConnectedPopup", () => {
  it("stays hidden until a connection is announced", async () => {
    await renderHost();
    expect(dialog()).toBeNull();
    expect(hapticSuccessMock).not.toHaveBeenCalled();
  });

  it("delivers a confirmation announced before the lazy host mounts", async () => {
    showBankConnectedConfirmation({ institution: "Chase", importedCount: 2, onReview: vi.fn() });

    await renderHost();

    expect(dialog()?.textContent).toContain("Chase · 2 accounts linked");
    expect(hapticSuccessMock).toHaveBeenCalledTimes(1);
  });

  it("shows institution, account count, verify prompt, duplicates, and a success haptic", async () => {
    await renderHost();
    act(() => {
      showBankConnectedConfirmation({
        institution: "Chase",
        importedCount: 3,
        ambiguousDuplicateCount: 1,
        onReview: vi.fn(),
      });
    });

    const el = dialog();
    expect(el?.getAttribute("data-phase")).toBe("visible");
    expect(el?.textContent).toContain("Bank connected");
    expect(el?.textContent).toContain("Chase · 3 accounts linked");
    expect(el?.textContent).toContain("Review the names, APRs, fees, and due dates");
    expect(el?.textContent).toContain("1 possible duplicate kept separate for review.");
    expect(hapticSuccessMock).toHaveBeenCalledTimes(1);
  });

  it("invokes onReview and dismisses when Review Details is tapped", async () => {
    const onReview = vi.fn();
    await renderHost();
    act(() => showBankConnectedConfirmation({ institution: "Chase", importedCount: 2, onReview }));

    const reviewButton = buttonByText("Review Details");
    expect(reviewButton).toBeTruthy();
    act(() => reviewButton?.click());
    expect(onReview).toHaveBeenCalledTimes(1);

    act(() => vi.advanceTimersByTime(200));
    expect(dialog()).toBeNull();
  });

  it("dismisses on Done without navigating", async () => {
    const onReview = vi.fn();
    await renderHost();
    act(() => showBankConnectedConfirmation({ institution: "Chase", importedCount: 2, onReview }));

    act(() => buttonByText("Done")?.click());
    act(() => vi.advanceTimersByTime(200));

    expect(dialog()).toBeNull();
    expect(onReview).not.toHaveBeenCalled();
  });

  it("omits the review button when nothing new was imported", async () => {
    await renderHost();
    act(() => showBankConnectedConfirmation({ institution: "Chase", importedCount: 0 }));

    const el = dialog();
    expect(el?.textContent).toContain("Chase connected");
    expect(el?.textContent).toContain("No new accounts to add");
    expect(buttonByText("Review Details")).toBeUndefined();
  });

  it("uses a static check under reduced motion", async () => {
    setReducedMotion(true);
    await renderHost();
    act(() => showBankConnectedConfirmation({ importedCount: 1, onReview: vi.fn() }));

    const el = dialog() as HTMLElement;
    const check = document.querySelector('[data-bank-checkmark="true"]') as SVGPathElement;
    expect(el.textContent).toContain("1 account linked");
    expect(el.getAttribute("data-motion")).toBe("reduced");
    expect(el.style.animation).toBe("none");
    expect(check.style.animation).toBe("none");
    expect(check.style.strokeDashoffset).toBe("0");
  });
});
