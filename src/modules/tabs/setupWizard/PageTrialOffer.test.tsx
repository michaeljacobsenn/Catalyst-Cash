/* @vitest-environment jsdom */

import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OnboardingProfile } from "../../../types/index.js";
import { PRO_VALUE_PILLARS } from "../proPaywall/copy.js";

const EXPOSURE_ID = "exp_onboarding123";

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
    exposureId: EXPOSURE_ID,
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
  return Array.from(document.body.querySelectorAll("button")).find((button) => button.textContent?.includes(label));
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
    expect(rows[0].title).toBe("Get the Full Card Strategy");
  });

  it("falls back to the shared pillars for explore and missing profiles", () => {
    expect(pickTrialValueRows(profile(["explore"]))).toEqual(PRO_VALUE_PILLARS);
    expect(pickTrialValueRows(null)).toEqual(PRO_VALUE_PILLARS);
  });
});

describe("trialReassuranceCopy", () => {
  it("uses the calmer framing for stressed users", () => {
    expect(trialReassuranceCopy(profile(["escape_debt"], "stressed"))).toContain("nothing to remember to cancel");
    expect(trialReassuranceCopy(profile(["escape_debt"], "optimizing"))).toContain("saved setup stays on Free");
    expect(trialReassuranceCopy(profile(["escape_debt"], "optimizing"))).not.toContain("data never leaves");
  });
});

describe("PageTrialOffer", () => {
  it("personalizes the headline and highlight, and tracks the impression once", () => {
    renderOffer();
    expect(container?.textContent).toContain("Sam, Your First Week Is on Us");
    expect(container?.textContent).toContain("Matched to Your Goal");
    expect(container?.textContent).toContain("Free Plan");
    expect(container?.textContent).toContain("7-Day Pro");
    expect(container?.textContent).not.toContain("data never leaves");
    expect(trackTrialOfferSeenMock).toHaveBeenCalledTimes(1);
    expect(trackTrialOfferSeenMock).toHaveBeenCalledWith("onboarding", EXPOSURE_ID);
  });

  it("keeps the free path beside the trial claim in the fixed action dock", () => {
    renderOffer();
    const actionDock = document.body.querySelector<HTMLElement>('[aria-label="Setup navigation"]');
    const continueFree = findButton("Continue Free");
    const startTrial = findButton("Start Free Trial");
    expect(actionDock?.style.position).toBe("fixed");
    expect(Number.parseInt(continueFree?.style.minHeight || "0", 10)).toBeGreaterThanOrEqual(44);
    expect(startTrial?.querySelector("svg")).toBeNull();
    expect(Number.parseInt(startTrial?.style.minHeight || "0", 10)).toBeGreaterThanOrEqual(44);
  });

  it("claims the trial from the onboarding source and advances", async () => {
    startTrialMock.mockResolvedValue({ started: true });
    const props = renderOffer();
    act(() => findButton("Start Free Trial")?.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    await flush();
    expect(startTrialMock).toHaveBeenCalledWith({ source: "onboarding", exposureId: EXPOSURE_ID });
    expect(markTrialClaimCelebrationPendingMock).toHaveBeenCalledTimes(1);
    expect(props.onClaimed).toHaveBeenCalledTimes(1);
  });

  it("locks every navigation action while trial activation is pending", async () => {
    let resolveStart: ((value: { started: true }) => void) | null = null;
    startTrialMock.mockReturnValue(new Promise((resolve) => {
      resolveStart = resolve;
    }));
    const props = renderOffer();

    act(() => findButton("Start Free Trial")?.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    await flush();

    expect(findButton("Back")?.disabled).toBe(true);
    expect(findButton("Continue Free")?.disabled).toBe(true);
    expect(findButton("Starting Trial…")?.disabled).toBe(true);
    act(() => findButton("Continue Free")?.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    expect(props.onSkip).not.toHaveBeenCalled();

    await act(async () => {
      resolveStart?.({ started: true });
      await Promise.resolve();
    });
    expect(props.onClaimed).toHaveBeenCalledTimes(1);
  });

  it("shows the unavailable message and keeps the free path open when the server declines", async () => {
    startTrialMock.mockResolvedValue({ started: false, reason: "ineligible" });
    const props = renderOffer();
    act(() => findButton("Start Free Trial")?.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    await flush();
    expect(props.onClaimed).not.toHaveBeenCalled();
    expect(markTrialClaimCelebrationPendingMock).not.toHaveBeenCalled();
    expect(container?.textContent).toContain("not available for this account");
    act(() => findButton("Continue Free")?.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    await flush();
    expect(deferTrialOfferMock).toHaveBeenCalledWith("onboarding", EXPOSURE_ID);
    expect(props.onSkip).toHaveBeenCalledTimes(1);
  });

  it("still finishes onboarding when persisting the deferral fails", async () => {
    deferTrialOfferMock.mockRejectedValueOnce(new Error("storage unavailable"));
    const props = renderOffer();

    act(() => findButton("Continue Free")?.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    await flush();

    expect(props.onSkip).toHaveBeenCalledTimes(1);
  });

  it("locks navigation and submits the free path only once while deferral is pending", async () => {
    let resolveDefer: ((value: { deferredAt: string; source: string }) => void) | null = null;
    deferTrialOfferMock.mockReturnValue(new Promise((resolve) => {
      resolveDefer = resolve;
    }));
    const props = renderOffer();
    const continueFree = findButton("Continue Free");

    act(() => {
      continueFree?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      continueFree?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await flush();

    expect(deferTrialOfferMock).toHaveBeenCalledTimes(1);
    expect(findButton("Back")?.disabled).toBe(true);
    expect(findButton("Continuing…")?.disabled).toBe(true);
    expect(findButton("Start Free Trial")?.disabled).toBe(true);
    expect(props.onSkip).not.toHaveBeenCalled();

    await act(async () => {
      resolveDefer?.({ deferredAt: "2026-07-11T00:00:00.000Z", source: "onboarding" });
      await Promise.resolve();
    });
    expect(props.onSkip).toHaveBeenCalledTimes(1);
  });

  it("lets the user retry after a network failure", async () => {
    startTrialMock.mockRejectedValueOnce(new Error("offline"));
    startTrialMock.mockResolvedValueOnce({ started: true });
    const props = renderOffer();
    const claim = findButton("Start Free Trial");
    act(() => claim?.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    await flush();
    expect(container?.textContent).toContain("could not be started");
    act(() => claim?.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    await flush();
    expect(props.onClaimed).toHaveBeenCalledTimes(1);
  });
});
