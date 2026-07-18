/* @vitest-environment jsdom */

import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { stateMock } = vi.hoisted(() => ({
  stateMock: vi.fn(),
}));

vi.mock("../subscription/trial.js", () => ({
  getDeferredTrialOfferState: stateMock,
}));

import DeferredTrialCallout from "./DeferredTrialCallout.js";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement | null = null;

async function renderCallout(onOpenPro = vi.fn()) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root?.render(<DeferredTrialCallout onOpenPro={onOpenPro} />);
  });
  await act(async () => Promise.resolve());
  return onOpenPro;
}

beforeEach(() => {
  stateMock.mockReset();
});
afterEach(() => {
  if (root) act(() => root?.unmount());
  root = null;
  container?.remove();
  container = null;
  document.body.innerHTML = "";
});

describe("DeferredTrialCallout", () => {
  it("shows only for an undismissed deferred never-trialed customer", async () => {
    stateMock.mockResolvedValue({ visible: true });
    const onOpenPro = await renderCallout();

    expect(document.body.textContent).toContain("Complimentary Pro Week");
    expect(document.body.textContent).toContain("No card required · No auto-renewal");
    const open = document.querySelector('[role="banner"][aria-label="Claim complimentary Pro trial"]') as HTMLButtonElement;
    act(() => open?.click());
    expect(onOpenPro).toHaveBeenCalledTimes(1);
  });

  it("does not offer a dismiss action while the complimentary week is unclaimed", async () => {
    stateMock.mockResolvedValue({ visible: true });
    await renderCallout();
    expect(document.querySelector('[aria-label="Dismiss free Pro week"]')).toBeNull();
    expect(document.querySelector('[aria-label="Deferred Pro trial"]')).toBeTruthy();
  });

  it("renders nothing when the lifecycle is not eligible", async () => {
    stateMock.mockResolvedValue({ visible: false });
    await renderCallout();
    expect(document.querySelector('[aria-label="Deferred Pro trial"]')).toBeNull();
  });

  it("hides on Pro activation without recursively refreshing entitlement state", async () => {
    stateMock.mockResolvedValue({ visible: true });
    await renderCallout();
    expect(document.querySelector('[aria-label="Deferred Pro trial"]')).toBeTruthy();

    await act(async () => {
      window.dispatchEvent(new CustomEvent("catalyst:subscription-state-changed", {
        detail: { tier: "pro" },
      }));
      await Promise.resolve();
    });

    expect(document.querySelector('[aria-label="Deferred Pro trial"]')).toBeNull();
    expect(stateMock).toHaveBeenCalledTimes(1);
  });
});
