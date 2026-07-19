/* @vitest-environment jsdom */

import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const EXPOSURE_ID = "exp_trialcard123";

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

import { buildTrialExpiryProof, TrialExpiryProofSummary, TrialOfferCard } from "./TrialExperience.js";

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
    await render(<TrialOfferCard source="onboarding" valueProof={valueProof} exposureId={EXPOSURE_ID} onStarted={onStarted} />);

    expect(document.body.textContent).toContain("No card and no auto-renewal");
    expect(document.body.textContent).toContain("your free plan and locally saved setup stay available");
    expect(document.body.textContent).not.toContain("your data never leaves");
    expect(document.body.textContent).toContain("Try Pro Without Committing");
    expect(document.body.textContent).not.toContain("TRY PRO WITHOUT COMMITTING");
    const region = document.querySelector('[aria-label="7-day Pro trial"]') as HTMLElement;
    expect(region.style.background).toBe("transparent");
    expect(region.style.borderRadius).toBe("");
    const button = Array.from(document.querySelectorAll("button")).find((item) =>
      item.textContent?.includes("Start 7-Day Free Trial")
    ) as HTMLButtonElement;
    expect(button).toBeTruthy();
    await act(async () => button.click());

    expect(startTrialMock).toHaveBeenCalledWith({ source: "onboarding", valueProof, exposureId: EXPOSURE_ID });
    expect(offerSeenMock).toHaveBeenCalledWith("onboarding", EXPOSURE_ID);
    expect(onStarted).toHaveBeenCalledTimes(1);
  });

  it("renders nothing when server eligibility refuses the offer", async () => {
    eligibilityMock.mockResolvedValue({ eligible: false, reason: "already_claimed" });
    await render(<TrialOfferCard source="settings" valueProof={valueProof} exposureId={EXPOSURE_ID} onStarted={vi.fn()} />);
    expect(document.querySelector("[aria-label='7-day Pro trial']")).toBeNull();
    expect(offerSeenMock).not.toHaveBeenCalled();
  });

  it("keeps the offer visible when the status request fails", async () => {
    eligibilityMock.mockRejectedValue(new Error("endpoint down"));
    await render(<TrialOfferCard source="settings" valueProof={valueProof} exposureId={EXPOSURE_ID} onStarted={vi.fn()} />);

    expect(document.querySelector("[aria-label='7-day Pro trial']")).not.toBeNull();
    expect(offerSeenMock).toHaveBeenCalledWith("settings", EXPOSURE_ID);
  });

  it("keeps the free path visible when claim-time authority declines", async () => {
    eligibilityMock.mockResolvedValue({ eligible: true });
    startTrialMock.mockResolvedValue({ started: false, reason: "already_claimed" });
    await render(<TrialOfferCard source="settings" valueProof={valueProof} exposureId={EXPOSURE_ID} onStarted={vi.fn()} />);

    const button = document.querySelector("[aria-label='7-day Pro trial'] button") as HTMLButtonElement;
    await act(async () => button.click());

    expect(document.querySelector("[aria-label='7-day Pro trial']")).not.toBeNull();
    expect(document.body.textContent).toContain("keep using the free plan");
  });

  it("shows trial-period proof dimensions after expiry", async () => {
    await render(<TrialExpiryProofSummary proof={{
      display: valueProof,
      trackedRenewalSavingsCents: 1800,
      estimatedAccruedCents: 450,
      missedRewardsCents: 725,
      auditCount: 3,
    }} />);
    expect(document.body.textContent).toContain("Your 7-Day Trial Results");
    expect(document.body.textContent).toContain("$7.25");
    expect(document.body.textContent).toContain("$18.00");
    expect(document.body.textContent).toContain("$4.50");
    expect(document.body.textContent).toContain("Potential missed rewards");
    expect(document.body.textContent).toContain("Audits completed3");
    expect(document.body.textContent).toContain("ended without a charge");
  });

  it("never turns potential missed rewards into found value", () => {
    const proof = buildTrialExpiryProof({
      ...valueProof,
      components: [
        { component: "realized_rewards", foundCents: 0, missedCents: 0, lines: [] },
        { component: "renewal_savings", foundCents: 0, missedCents: 0, lines: [] },
        { component: "missed_rewards", foundCents: 0, missedCents: 725, lines: [] },
      ],
    }, {
      foundCents: 0,
      renewalSavingsCents: 0,
      missedRewardsCents: 725,
      auditCount: 1,
    });

    expect(proof.display.totalFoundCents).toBe(0);
    expect(proof.display.totalMissedCents).toBe(725);
    expect(proof.trackedRenewalSavingsCents).toBe(0);
    expect(proof.estimatedAccruedCents).toBe(0);
    expect(proof.display.components.find((component) => component.component === "missed_rewards")).toMatchObject({
      foundCents: 0,
      missedCents: 725,
    });
  });
});
