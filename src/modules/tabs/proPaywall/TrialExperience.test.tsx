/* @vitest-environment jsdom */

import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { optimisticMock, eligibilityMock, startTrialMock, offerSeenMock } = vi.hoisted(() => ({
  optimisticMock: vi.fn(),
  eligibilityMock: vi.fn(),
  startTrialMock: vi.fn(),
  offerSeenMock: vi.fn(async () => true),
}));

vi.mock("../../subscription/trial.js", () => ({
  getOptimisticTrialOfferEligibility: optimisticMock,
  getTrialEligibility: eligibilityMock,
  isDefinitiveTrialIneligibility: (result: { eligible?: unknown; reason?: unknown }) =>
    result.eligible === false && ["already_claimed", "existing_pro_history"].includes(String(result.reason || "")),
  startTrial: startTrialMock,
  trackTrialOfferSeen: offerSeenMock,
  syncTrialLifecycle: vi.fn(),
  getTrialPeriodProof: vi.fn(),
}));
vi.mock("../../subscription/revenueCatCustomerInfo.js", () => ({ refreshRevenueCatCustomerInfo: vi.fn() }));

import { TrialExpiryProofSummary, TrialOfferCard } from "./TrialExperience.js";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement | null = null;

const valueProof = {
  period: "ytd" as const,
  totalFoundCents: 0,
  totalMissedCents: 0,
  components: [],
  foundLines: [],
  missedLines: [],
  excludedDemo: false,
};

async function render(node: React.ReactNode) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root?.render(node);
  });
  await act(async () => Promise.resolve());
}

beforeEach(() => {
  optimisticMock.mockReset();
  optimisticMock.mockResolvedValue({ eligible: true, state: { status: "never" }, lifecycle: null });
  eligibilityMock.mockReset();
  startTrialMock.mockReset();
  offerSeenMock.mockClear();
});

afterEach(() => {
  if (root) act(() => root?.unmount());
  root = null;
  container?.remove();
  container = null;
  document.body.innerHTML = "";
});

describe("promotional trial paywall regions", () => {
  it("offers eligible users the exact no-card, no-auto-renew path", async () => {
    eligibilityMock.mockResolvedValue({ eligible: true });
    startTrialMock.mockResolvedValue({ started: true });
    const onStarted = vi.fn();
    await render(<TrialOfferCard source="onboarding" valueProof={valueProof} onStarted={onStarted} />);

    expect(document.body.textContent).toContain("No card and no auto-renewal");
    expect(document.body.textContent).toContain("At day 7, you keep the free plan; your data never leaves");
    expect(document.body.textContent).toContain("Try Pro without committing");
    expect(document.body.textContent).not.toContain("TRY PRO WITHOUT COMMITTING");
    const region = document.querySelector('[aria-label="7-day Pro trial"]') as HTMLElement;
    expect(region.style.background).toBe("transparent");
    expect(region.style.borderRadius).toBe("");
    const button = Array.from(document.querySelectorAll("button")).find((item) =>
      item.textContent?.includes("Start 7-day free trial — no card, no auto-renew")
    ) as HTMLButtonElement;
    expect(button).toBeTruthy();
    await act(async () => button.click());

    expect(startTrialMock).toHaveBeenCalledWith({ source: "onboarding", valueProof });
    expect(offerSeenMock).toHaveBeenCalledWith("onboarding");
    expect(onStarted).toHaveBeenCalledTimes(1);
  });

  it("renders nothing when server eligibility refuses the offer", async () => {
    eligibilityMock.mockResolvedValue({ eligible: false, reason: "already_claimed" });
    await render(<TrialOfferCard source="settings" valueProof={valueProof} onStarted={vi.fn()} />);
    expect(document.querySelector("[aria-label='7-day Pro trial']")).toBeNull();
    expect(offerSeenMock).not.toHaveBeenCalled();
  });

  it("keeps the offer visible when the status request fails", async () => {
    eligibilityMock.mockRejectedValue(new Error("endpoint down"));
    await render(<TrialOfferCard source="settings" valueProof={valueProof} onStarted={vi.fn()} />);

    expect(document.querySelector("[aria-label='7-day Pro trial']")).not.toBeNull();
    expect(offerSeenMock).toHaveBeenCalledWith("settings");
  });

  it("keeps the free path visible when claim-time authority declines", async () => {
    eligibilityMock.mockResolvedValue({ eligible: true });
    startTrialMock.mockResolvedValue({ started: false, reason: "already_claimed" });
    await render(<TrialOfferCard source="settings" valueProof={valueProof} onStarted={vi.fn()} />);

    const button = document.querySelector("[aria-label='7-day Pro trial'] button") as HTMLButtonElement;
    await act(async () => button.click());

    expect(document.querySelector("[aria-label='7-day Pro trial']")).not.toBeNull();
    expect(document.body.textContent).toContain("keep using the free plan");
  });

  it("shows trial-period proof dimensions after expiry", async () => {
    await render(<TrialExpiryProofSummary proof={{
      display: valueProof,
      missedRewardsCents: 725,
      renewalSavingsCents: 1800,
      auditCount: 3,
    }} />);
    expect(document.body.textContent).toContain("Your 7-day trial results");
    expect(document.body.textContent).toContain("$7.25");
    expect(document.body.textContent).toContain("$18.00");
    expect(document.body.textContent).toContain("Audits completed3");
    expect(document.body.textContent).toContain("ended without a charge");
  });
});
