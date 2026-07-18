/* @vitest-environment jsdom */

import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PRO_PAYWALL_REQUEST_EVENT } from "../paywallRequest.js";
import ProBanner from "./ProBanner";

const { trialStateMock } = vi.hoisted(() => ({ trialStateMock: vi.fn() }));

vi.mock("../subscription/trial.js", () => ({
  getDeferredTrialOfferState: trialStateMock,
}));

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement | null = null;

afterEach(() => {
  if (root) act(() => root?.unmount());
  root = null;
  container?.remove();
  container = null;
});

function render(element: React.ReactNode) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root?.render(element));
}

async function renderAsync(element: React.ReactNode) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root?.render(element);
    await Promise.resolve();
  });
}

beforeEach(() => {
  trialStateMock.mockReset();
});

describe("ProBanner", () => {
  it("keeps compact banners at one stable cross-tab height", () => {
    render(<ProBanner compact offerVariant="pro" label="Rewards Wallet Pro" sublabel="Pro unlocks bonus tracking, offer strategy, and deeper rewards guidance" />);

    const banner = container?.querySelector('[role="banner"]') as HTMLElement | null;
    expect(banner?.style.height).toBe("72px");
    expect(banner?.style.minHeight).toBe("72px");
    expect(banner?.style.boxSizing).toBe("border-box");
    expect(banner?.style.overflow).toBe("hidden");
    expect(banner?.style.margin).toBe("0px");
  });

  it("replaces supplied Pro copy with the complimentary trial while it is unclaimed", async () => {
    trialStateMock.mockResolvedValue({ visible: true });
    await renderAsync(<ProBanner compact label="Rewards Wallet Pro" sublabel="Pro unlocks rewards" />);

    const banner = container?.querySelector('[data-upgrade-opportunity="trial"]');
    expect(banner?.textContent).toContain("Complimentary Pro Week");
    expect(banner?.textContent).toContain("No card required · No auto-renewal");
    expect(banner?.textContent).not.toContain("Rewards Wallet Pro");
  });

  it("returns to the supplied Pro banner after the trial is no longer claimable", async () => {
    trialStateMock.mockResolvedValue({ visible: false });
    await renderAsync(<ProBanner compact label="Rewards Wallet Pro" sublabel="Pro unlocks rewards" />);

    const banner = container?.querySelector('[data-upgrade-opportunity="pro"]');
    expect(banner?.textContent).toContain("Rewards Wallet Pro");
    expect(banner?.textContent).not.toContain("Complimentary Pro Week");
  });

  it("hides the trial opportunity on Pro activation without recursively refreshing entitlement state", async () => {
    trialStateMock.mockResolvedValue({ visible: true });
    await renderAsync(<ProBanner compact label="Audit Pro" sublabel="Pro unlocks audits" />);
    expect(container?.querySelector('[data-upgrade-opportunity="trial"]')).toBeTruthy();

    await act(async () => {
      window.dispatchEvent(new CustomEvent("catalyst:subscription-state-changed", { detail: { tier: "pro" } }));
      await Promise.resolve();
    });

    expect(container?.querySelector('[data-upgrade-opportunity="pro"]')?.textContent).toContain("Audit Pro");
    expect(trialStateMock).toHaveBeenCalledTimes(1);
  });

  it("routes app-shell launches through the shared host without also opening local state", () => {
    const onUpgrade = vi.fn();
    let requestedSource = "";
    const handleRequest = (event: Event) => {
      event.preventDefault();
      requestedSource = (event as CustomEvent<{ source?: string }>).detail?.source || "";
    };
    window.addEventListener(PRO_PAYWALL_REQUEST_EVENT, handleRequest);
    try {
      render(<ProBanner compact offerVariant="pro" paywallSource="audit" onUpgrade={onUpgrade} />);
      act(() => container?.querySelector<HTMLButtonElement>('[data-upgrade-opportunity="pro"]')?.click());
      expect(requestedSource).toBe("audit");
      expect(onUpgrade).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener(PRO_PAYWALL_REQUEST_EVENT, handleRequest);
    }
  });
});
