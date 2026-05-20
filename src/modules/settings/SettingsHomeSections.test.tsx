/* @vitest-environment jsdom */

import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ReferralCard } from "./SettingsHomeSections";

const referralMock = vi.hoisted(() => ({
  getPendingReferral: vi.fn(async () => null),
  redeemReferralCode: vi.fn(async () => ({ ok: true })),
  getReferralStats: vi.fn(async () => ({
    code: "CC-SK2N98",
    totalReferred: 0,
    pendingReferred: 0,
    bonusMonthsEarned: 0,
  })),
  syncReferralStats: vi.fn(async () => null),
  shareReferralLink: vi.fn(async () => undefined),
}));

vi.mock("../referral.js", () => referralMock);

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement | null = null;

afterEach(() => {
  if (root) {
    act(() => {
      root?.unmount();
    });
  }
  root = null;
  container?.remove();
  container = null;
  document.body.innerHTML = "";
  (window as Window & { __privacyMode?: boolean }).__privacyMode = false;
  vi.clearAllMocks();
});

async function renderReferralCard(privacyMode: boolean) {
  (window as Window & { __privacyMode?: boolean }).__privacyMode = privacyMode;
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root?.render(<ReferralCard />);
  });
  await act(async () => {
    await Promise.resolve();
  });
}

describe("ReferralCard", () => {
  it("shows the referral code when Privacy Mode is off", async () => {
    await renderReferralCard(false);

    expect(container?.textContent).toContain("CC-SK2N98");
    expect(container?.textContent).not.toContain("CC-••••••");
    expect(container?.querySelector('button[aria-label="Copy referral link"]')).toBeTruthy();
  });

  it("hides the referral code and share action while Privacy Mode is on", async () => {
    await renderReferralCard(true);

    expect(container?.textContent).not.toContain("CC-SK2N98");
    expect(container?.textContent).toContain("CC-••••••");
    expect(container?.querySelector('button[aria-label="Referral code hidden in Privacy Mode"]')).toHaveProperty("disabled", true);
    expect(container?.querySelector('button[aria-label="Referral link hidden in Privacy Mode"]')).toHaveProperty("disabled", true);
  });
});
