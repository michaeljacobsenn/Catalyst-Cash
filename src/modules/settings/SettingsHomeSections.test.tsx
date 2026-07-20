/* @vitest-environment jsdom */

import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { applyAppConfig, getDefaultAppConfig } from "../appConfig.js";
import { ReferralCard, RootSettingsSection, SupportCommunityCard } from "./SettingsHomeSections";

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
  claimReferralReward: vi.fn(async () => ({ ok: true, status: "code_issued", rewardStatus: "code_issued", plan: "monthly", offerCode: "APPLE-CODE-1", redeemUrl: "https://apps.apple.com/redeem?ctx=offercodes&id=6759579655&code=APPLE-CODE-1" })),
}));

const revenueCatMock = vi.hoisted(() => ({
  presentReferralOfferCode: vi.fn(async () => ({ ok: true, method: "mock" })),
}));

vi.mock("../referral.js", () => referralMock);
vi.mock("../revenuecat.js", () => revenueCatMock);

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
  localStorage.clear();
  applyAppConfig(getDefaultAppConfig(), { source: "test" });
  vi.clearAllMocks();
});

describe("RootSettingsSection setup guidance", () => {
  it("uses one checking-floor concept and explains separately calculated protections", async () => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root?.render(
        <RootSettingsSection
          enablePlaid={false}
          proEnabled={false}
          shouldShowGating={false}
          activeMenu={null}
          onSelectMenu={vi.fn()}
          onGuide={vi.fn()}
          onManageSubscription={vi.fn()}
          onUpgrade={vi.fn()}
          financialConfig={{} as never}
          cards={[]}
          renewals={[]}
          navTo={vi.fn()}
          setupDismissed={false}
          setSetupDismissed={vi.fn()}
          rawTierId="free"
        />
      );
    });

    expect(container.textContent).toContain("Set checking floor");
    expect(container.textContent).toContain("The floor is the minimum to protect in checking");
    expect(container.textContent).toContain("upcoming checking-funded bills are accounted for separately");
    expect(container.textContent).not.toContain("Set liquid cash floor");
    expect(container.textContent).not.toContain("checking and savings only");
  });

  it("orders top-level settings by task and keeps help separate from data controls", async () => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root?.render(
        <RootSettingsSection
          enablePlaid
          proEnabled={false}
          shouldShowGating={false}
          activeMenu={null}
          onSelectMenu={vi.fn()}
          onGuide={vi.fn()}
          onManageSubscription={vi.fn()}
          onUpgrade={vi.fn()}
          financialConfig={{} as never}
          cards={[]}
          renewals={[]}
          navTo={vi.fn()}
          setupDismissed
          setSetupDismissed={vi.fn()}
          rawTierId="free"
        />
      );
    });

    const groups = Array.from(container.querySelectorAll<HTMLElement>("[data-settings-root-group]"));
    expect(groups.map((group) => group.dataset.settingsRootGroup)).toEqual([
      "Finances & Accounts",
      "Personalization",
      "Data & Privacy",
      "Help",
    ]);
    expect(groups[0]?.textContent).toContain("Financial Profile");
    expect(groups[0]?.textContent).toContain("Bank Connections");
    expect(groups[1]?.textContent).toContain("Appearance");
    expect(groups[1]?.textContent).toContain("Assistant Style");
    const dataAndPrivacyText = groups[2]?.textContent || "";
    expect(dataAndPrivacyText.indexOf("App Security")).toBeLessThan(dataAndPrivacyText.indexOf("Backup & Sync"));
    expect(dataAndPrivacyText.indexOf("Backup & Sync")).toBeLessThan(dataAndPrivacyText.indexOf("Trust Center"));
    expect(groups[3]?.textContent).toContain("Help & Guide");
  });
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
    await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function renderSupportCommunityCard() {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root?.render(<SupportCommunityCard />);
  });
}

async function findButton(selector: string): Promise<HTMLButtonElement | null> {
  const deadline = Date.now() + 2000;
  while (Date.now() < deadline) {
    const button = container?.querySelector(selector) as HTMLButtonElement | null;
    if (button) return button;
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
  }
  return null;
}

describe("SupportCommunityCard", () => {
  it("opens the permanent Discord invite for support", async () => {
    const openSpy = vi.spyOn(window, "open").mockImplementation(() => ({ closed: false } as Window));
    await renderSupportCommunityCard();

    expect(container?.textContent).toContain("Support & Community");
    expect(container?.textContent).toContain("Join Discord");
    const button = container?.querySelector('button[aria-label="Join the Catalyst Cash Discord"]') as HTMLButtonElement | null;
    expect(button).toBeTruthy();

    await act(async () => {
      button?.click();
    });

    expect(openSpy).toHaveBeenCalledWith("https://discord.gg/uyKGmZj5cE", "_blank", "noopener,noreferrer");
  });
});

describe("ReferralCard", () => {
  it("shows the referral code when Privacy Mode is off", async () => {
    await renderReferralCard(false);

    expect(container?.textContent).toContain("CC-SK2N98");
    expect(container?.textContent).not.toContain("CC-••••••");
    expect(container?.querySelector('button[aria-label="Copy referral link"]')).toBeTruthy();
  });

  it("lets a new user manually redeem a copied referral code", async () => {
    await renderReferralCard(false);

    const input = container?.querySelector('input[aria-label="Referral code"]') as HTMLInputElement | null;
    const button = container?.querySelector('button[aria-label="Redeem referral code"]') as HTMLButtonElement | null;
    expect(input).toBeTruthy();
    expect(button).toBeTruthy();

    await act(async () => {
      if (!input) return;
      const valueSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      valueSetter?.call(input, "cc-ab12z9");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      button?.click();
      await Promise.resolve();
    });

    expect(referralMock.redeemReferralCode).toHaveBeenCalledWith("CC-AB12Z9");
  });

  it("hides the referral code and share action while Privacy Mode is on", async () => {
    await renderReferralCard(true);

    expect(container?.textContent).not.toContain("CC-SK2N98");
    expect(container?.textContent).toContain("CC-••••••");
    expect(container?.querySelector('button[aria-label="Referral code hidden in Privacy Mode"]')).toHaveProperty("disabled", true);
    expect(container?.querySelector('button[aria-label="Referral link hidden in Privacy Mode"]')).toHaveProperty("disabled", true);
  });

  it("keeps reward claiming hidden until the referral offer-code flag is enabled", async () => {
    referralMock.getReferralStats.mockResolvedValue({
      code: "CC-SK2N98",
      totalReferred: 1,
      pendingReferred: 0,
      bonusMonthsEarned: 1,
      bankedRewardMonths: 1,
      issuedRewardMonths: 0,
      grantedRewardMonths: 0,
    });

    await renderReferralCard(false);

    expect(container?.querySelector('button[aria-label="Claim referral reward offer code"]')).toBeNull();
  });

  it("claims an enabled referral reward and opens the issued Apple offer code", async () => {
    applyAppConfig({
      schemaVersion: 2,
      flags: {
        referralOfferCodes: { enabled: true },
      },
    }, { source: "test" });
    referralMock.getReferralStats.mockResolvedValue({
      code: "CC-SK2N98",
      totalReferred: 1,
      pendingReferred: 0,
      bonusMonthsEarned: 1,
      bankedRewardMonths: 1,
      issuedRewardMonths: 0,
      grantedRewardMonths: 0,
    });

    await renderReferralCard(false);
    const button = await findButton('button[aria-label="Claim referral reward offer code"]');
    expect(button).toBeTruthy();

    await act(async () => {
      button?.click();
      await Promise.resolve();
    });

    expect(referralMock.claimReferralReward).toHaveBeenCalledWith("monthly");
    expect(revenueCatMock.presentReferralOfferCode).toHaveBeenCalledWith({
      code: "APPLE-CODE-1",
      redeemUrl: "https://apps.apple.com/redeem?ctx=offercodes&id=6759579655&code=APPLE-CODE-1",
    });
  });
});
