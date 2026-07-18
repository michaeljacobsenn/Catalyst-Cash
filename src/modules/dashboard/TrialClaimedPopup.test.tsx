/* @vitest-environment jsdom */

import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { consumeMock, hapticSuccessMock } = vi.hoisted(() => ({
  consumeMock: vi.fn(),
  hapticSuccessMock: vi.fn(),
}));

vi.mock("../subscription/trial.js", () => ({
  consumeTrialClaimCelebration: consumeMock,
  TRIAL_CLAIM_CELEBRATION_EVENT: "catalyst-trial-claim-celebration",
  TRIAL_LENGTH_DAYS: 7,
}));
vi.mock("../haptics.js", () => ({
  haptic: { success: hapticSuccessMock },
}));

import TrialClaimedPopup from "./TrialClaimedPopup.js";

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

async function renderPopup() {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root?.render(<TrialClaimedPopup />);
  });
  await act(async () => {
    await Promise.resolve();
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  consumeMock.mockReset();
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

describe("TrialClaimedPopup", () => {
  it("shows the one-time confirmation and success haptic after consuming a claim", async () => {
    consumeMock.mockResolvedValue({ claimedAt: "2026-07-11T00:00:00.000Z" });

    await renderPopup();

    const status = document.querySelector('[role="status"]');
    expect(status?.textContent).toContain("Trial Activated");
    expect(status?.textContent).toContain("7 days of full Pro. Nothing renews.");
    expect(status?.getAttribute("data-phase")).toBe("visible");
    expect(hapticSuccessMock).toHaveBeenCalledTimes(1);
  });

  it("auto-dismisses after the confirmation moment", async () => {
    consumeMock.mockResolvedValue({ claimedAt: "2026-07-11T00:00:00.000Z" });
    await renderPopup();

    act(() => vi.advanceTimersByTime(1800));
    expect(document.querySelector('[role="status"]')?.getAttribute("data-phase")).toBe("exiting");

    act(() => vi.advanceTimersByTime(200));
    expect(document.querySelector('[role="status"]')).toBeNull();
  });

  it("dismisses on any tap", async () => {
    consumeMock.mockResolvedValue({ claimedAt: "2026-07-11T00:00:00.000Z" });
    await renderPopup();

    act(() => (document.querySelector('[role="status"]') as HTMLElement).click());
    act(() => vi.advanceTimersByTime(200));

    expect(document.querySelector('[role="status"]')).toBeNull();
  });

  it("uses a static check and opacity-only treatment for reduced motion", async () => {
    setReducedMotion(true);
    consumeMock.mockResolvedValue({ claimedAt: "2026-07-11T00:00:00.000Z" });

    await renderPopup();

    const status = document.querySelector('[role="status"]') as HTMLElement;
    const check = document.querySelector('[data-trial-checkmark="true"]') as SVGPathElement;
    expect(status.getAttribute("data-motion")).toBe("reduced");
    expect(status.style.animation).toBe("none");
    expect(check.style.animation).toBe("none");
    expect(check.style.strokeDashoffset).toBe("0");
  });

  it("stays hidden when there is no pending claim marker", async () => {
    consumeMock.mockResolvedValue(null);

    await renderPopup();

    expect(document.querySelector('[role="status"]')).toBeNull();
    expect(hapticSuccessMock).not.toHaveBeenCalled();
  });

  it("reacts when onboarding creates the marker after the popup has mounted", async () => {
    let resolveInitialCheck: ((value: null) => void) | undefined;
    consumeMock
      .mockImplementationOnce(() => new Promise<null>((resolve) => {
        resolveInitialCheck = resolve;
      }))
      .mockResolvedValueOnce({ claimedAt: "2026-07-11T00:00:00.000Z" });

    await renderPopup();
    expect(document.querySelector('[role="status"]')).toBeNull();

    act(() => {
      window.dispatchEvent(new CustomEvent("catalyst-trial-claim-celebration"));
    });
    await act(async () => {
      resolveInitialCheck?.(null);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(consumeMock).toHaveBeenCalledTimes(2);
    expect(document.querySelector('[role="status"]')?.textContent).toContain("Trial Activated");
    expect(hapticSuccessMock).toHaveBeenCalledTimes(1);
  });

});
