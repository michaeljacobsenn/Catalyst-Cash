/* @vitest-environment jsdom */

import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { stateMock, dismissMock } = vi.hoisted(() => ({
  stateMock: vi.fn(),
  dismissMock: vi.fn(),
}));

vi.mock("../subscription/trial.js", () => ({
  getDeferredTrialOfferState: stateMock,
  dismissDeferredTrialOffer: dismissMock,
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
  dismissMock.mockReset();
  dismissMock.mockResolvedValue(undefined);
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

    expect(document.body.textContent).toContain("Your Pro week is ready");
    expect(document.body.textContent).toContain("No card required · No auto-renewal");
    const open = Array.from(document.querySelectorAll("button")).find((button) => button.textContent?.trim() === "View");
    act(() => open?.click());
    expect(onOpenPro).toHaveBeenCalledTimes(1);
  });

  it("persists a permanent dismissal and hides immediately", async () => {
    stateMock.mockResolvedValue({ visible: true });
    await renderCallout();

    const dismiss = document.querySelector('[aria-label="Dismiss free Pro week"]') as HTMLButtonElement;
    await act(async () => dismiss.click());

    expect(dismissMock).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[aria-label="Deferred Pro trial"]')).toBeNull();
  });

  it("renders nothing when the lifecycle is not eligible", async () => {
    stateMock.mockResolvedValue({ visible: false });
    await renderCallout();
    expect(document.querySelector('[aria-label="Deferred Pro trial"]')).toBeNull();
  });
});
