/* @vitest-environment jsdom */

import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OnboardingProfile } from "../../../types/index.js";
import { PRO_VALUE_PILLARS } from "../proPaywall/copy.js";

const startTrialMock = vi.fn();
const trackTrialOfferSeenMock = vi.fn();
const deferTrialOfferMock = vi.fn();
const markTrialClaimCelebrationPendingMock = vi.fn();

vi.mock("../../subscription/trial.js", () => ({
  TRIAL_LENGTH_DAYS: 7,
  deferTrialOffer: (...args: unknown[]) => deferTrialOfferMock(...args),
  markTrialClaimCelebrationPending: (...args: unknown[]) => markTrialClaimCelebrationPendingMock(...args),
  startTrial: (...args: unknown[]) => startTrialMock(...args),
  trackTrialOfferSeen: (...args: unknown[]) => trackTrialOfferSeenMock(...args),
}));

const { PageTrialOffer, pickTrialValueRows, trialReassuranceCopy } = await import("./PageTrialOffer.js");

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement | null = null;

beforeEach(() => {
  startTrialMock.mockReset();
  trackTrialOfferSeenMock.mockReset();
  trackTrialOfferSeenMock.mockResolvedValue(true);
  deferTrialOfferMock.mockReset();
  deferTrialOfferMock.mockResolvedValue({ deferredAt: "2026-07-11T00:00:00.000Z", source: "onboarding" });
  markTrialClaimCelebrationPendingMock.mockReset();
  markTrialClaimCelebrationPendingMock.mockResolvedValue(undefined);
});

afterEach(() => {
  if (root) act(() => root?.unmount());
  root = null;
  container?.remove();
  container = null;
});

function profile(intents: OnboardingProfile["intents"], moneyFeeling: OnboardingProfile["moneyFeeling"] = "stable"): OnboardingProfile {
  return {
    version: 1,
    intents,
    moneyFeeling,
    capturedAt: "2026-07-10T00:00:00.000Z",
    completedModules: [],
    allModules: false,
  };
}

function renderOffer(overrides: Partial<React.ComponentProps<typeof PageTrialOffer>> = {}) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  const props = {
    profile: profile(["escape_debt"]),
    preferredName: "Sam",
    onClaimed: vi.fn(),
    onSkip: vi.fn(),
    onBack: vi.fn(),
    ...overrides,
  };
  act(() => {
    root?.render(<PageTrialOffer {...props} />);
  });
  return props;
}

function findButton(label: string) {
  return Array.from(container?.querySelectorAll("button") || []).find((button) => button.textContent?.includes(label));
}

async function flush() {
  await act(async () => {
    await Promise.resolve();
  });
}

describe("pickTrialValueRows", () => {
  it("orders Pro value rows by the primary intent's paywall groups", () => {
    const rows = pickTrialValueRows(profile(["maximize_rewards"]));
    expect(rows).toHaveLength(3);
    expect(rows[0].title).toBe("Get the full card strategy");
  });

  it("falls back to the shared pillars for explore and missing profiles", () => {
    expect(pickTrialValueRows(profile(["explore"]))).toEqual(PRO_VALUE_PILLARS);
    expect(pickTrialValueRows(null)).toEqual(PRO_VALUE_PILLARS);
  });
});

describe("trialReassuranceCopy", () => {
  it("uses the calmer framing for stressed users", () => {
    expect(trialReassuranceCopy(profile(["escape_debt"], "stressed"))).toContain("nothing to remember to cancel");
    expect(trialReassuranceCopy(profile(["escape_debt"], "optimizing"))).toContain("your data never leaves");
  });
});

describe("PageTrialOffer", () => {
  it("personalizes the headline and highlight, and tracks the impression once", () => {
    renderOffer();
    expect(container?.textContent).toContain("Sam, your first week is on us");
    expect(container?.textContent).toContain("Matched to your goal");
    expect(trackTrialOfferSeenMock).toHaveBeenCalledTimes(1);
    expect(trackTrialOfferSeenMock).toHaveBeenCalledWith("onboarding");
  });

  it("claims the trial from the onboarding source and advances", async () => {
    startTrialMock.mockResolvedValue({ started: true });
    const props = renderOffer();
    act(() => findButton("Claim my free 7 days")?.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    await flush();
    expect(startTrialMock).toHaveBeenCalledWith({ source: "onboarding" });
    expect(markTrialClaimCelebrationPendingMock).toHaveBeenCalledTimes(1);
    expect(props.onClaimed).toHaveBeenCalledTimes(1);
  });

  it("shows the unavailable message and keeps the free path open when the server declines", async () => {
    startTrialMock.mockResolvedValue({ started: false, reason: "ineligible" });
    const props = renderOffer();
    act(() => findButton("Claim my free 7 days")?.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    await flush();
    expect(props.onClaimed).not.toHaveBeenCalled();
    expect(markTrialClaimCelebrationPendingMock).not.toHaveBeenCalled();
    expect(container?.textContent).toContain("not available for this account");
    act(() => findButton("Continue on Free")?.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    await flush();
    expect(deferTrialOfferMock).toHaveBeenCalledWith("onboarding");
    expect(props.onSkip).toHaveBeenCalledTimes(1);
  });

  it("still finishes onboarding when persisting the deferral fails", async () => {
    deferTrialOfferMock.mockRejectedValueOnce(new Error("storage unavailable"));
    const props = renderOffer();

    act(() => findButton("Continue on Free")?.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    await flush();

    expect(props.onSkip).toHaveBeenCalledTimes(1);
  });

  it("lets the user retry after a network failure", async () => {
    startTrialMock.mockRejectedValueOnce(new Error("offline"));
    startTrialMock.mockResolvedValueOnce({ started: true });
    const props = renderOffer();
    const claim = findButton("Claim my free 7 days");
    act(() => claim?.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    await flush();
    expect(container?.textContent).toContain("could not be started");
    act(() => claim?.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    await flush();
    expect(props.onClaimed).toHaveBeenCalledTimes(1);
  });
});
