/* @vitest-environment jsdom */

import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { buildSignupBonusPayoutEvidence } from "../signupBonusPayoutEvidence.js";
import type { SignupBonus } from "../signupBonusTypes.js";
import SignupBonusPayoutSheet from "./SignupBonusPayoutSheet.js";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement | null = null;
let root: Root | null = null;

function button(text: string) {
  return [...document.querySelectorAll<HTMLButtonElement>("button")]
    .find((candidate) => candidate.textContent?.trim() === text) || null;
}

function setInput(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  act(() => {
    setter?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

const bonus: SignupBonus = {
  id: "bonus-1",
  cardId: "card-1",
  cardName: "Travel Card",
  rewardAmount: 200,
  rewardCurrency: "CASH",
  spendRequired: 500,
  startDate: "2026-05-01",
  endDate: "2026-07-31",
};

beforeEach(() => {
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  if (root) act(() => root?.unmount());
  root = null;
  host?.remove();
  host = null;
  document.body.innerHTML = "";
  document.body.style.overflow = "";
  vi.restoreAllMocks();
});

describe("SignupBonusPayoutSheet", () => {
  it("requires a fresh issuer attestation and submits the exact reward quantity and posting date", async () => {
    const onConfirm = vi.fn(async () => true);
    await act(async () => {
      root?.render(
        <SignupBonusPayoutSheet
          bonus={bonus}
          cardName="Travel Card"
          onClose={vi.fn()}
          onConfirm={onConfirm}
        />
      );
    });

    expect(document.querySelector('[role="dialog"]')?.getAttribute("aria-label")).toBe("Confirm Bonus Payout");
    expect(document.body.textContent).toContain("stays outside verified Value Proof totals");
    act(() => button("Confirm Payout")?.click());
    expect(document.querySelector('[role="alert"]')?.textContent).toContain("exact positive posted amount");

    const amount = document.querySelector<HTMLInputElement>('[aria-label="Posted welcome bonus reward amount"]');
    expect(amount).toBeTruthy();
    setInput(amount as HTMLInputElement, "215.25");
    act(() => document.querySelector<HTMLButtonElement>('[aria-label="Welcome bonus posted date"]')?.click());
    act(() => button("Today")?.click());
    act(() => document.querySelector<HTMLButtonElement>('[aria-label="Confirm welcome bonus in issuer activity"]')?.click());
    await act(async () => button("Confirm Payout")?.click());

    expect(onConfirm).toHaveBeenCalledWith({
      postedRewardAmount: "215.25",
      postedAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
    });
  });

  it("names a merchant-restricted reward by its program and restriction, never its raw token or as cash", async () => {
    const render = async (rewardCurrency: string) => {
      await act(async () => {
        root?.render(
          <SignupBonusPayoutSheet bonus={{ ...bonus, rewardCurrency }} cardName="Travel Card" onClose={vi.fn()} onConfirm={vi.fn(async () => true)} />
        );
      });
      const input = document.querySelector<HTMLInputElement>('[aria-label="Posted welcome bonus reward amount"]');
      // The amount field's own affixes (a "$" prefix for cash, a unit suffix otherwise), apart from the page text.
      const affixes = [...(input?.parentElement?.querySelectorAll('span[aria-hidden="true"]') ?? [])].map((span) => span.textContent);
      return { text: document.body.textContent || "", affixes };
    };
    const beanBucks = await render("LLBEAN_BEAN_BUCKS");
    expect(beanBucks.affixes).toEqual(["Bean Bucks"]);
    expect(beanBucks.text).not.toContain("LLBEAN_BEAN_BUCKS");
    expect(beanBucks.text).toContain("Redeemable only toward future L.L.Bean purchases");
    const tmobile = await render("TMOBILE_REWARDS");
    expect(tmobile.affixes).toEqual(["T-Mobile Rewards"]);
    expect(tmobile.text).not.toContain("TMOBILE_REWARDS");
    expect(tmobile.text).toContain("Redeemable only toward a T-Mobile wireless bill");
    // Ordinary points and cash keep their existing presentation.
    const points = await render("MR");
    expect(points.affixes).toEqual(["MR"]);
    expect(points.text).not.toContain("Redeemable only");
    const cash = await render("CASH");
    expect(cash.affixes).toEqual(["$"]);
    expect(cash.text).not.toContain("Redeemable only");
  });

  it("preloads a saved confirmation but requires re-attestation before edits or removal", async () => {
    const confirmedAt = "2026-07-20T12:00:00.000Z";
    const payoutEvidence = buildSignupBonusPayoutEvidence({
      bonusId: bonus.id,
      cardId: bonus.cardId,
      rewardCurrency: bonus.rewardCurrency,
      startDate: bonus.startDate,
      postedRewardAmount: 200,
      postedAt: "2026-07-20",
      confirmedAt,
      referenceTime: confirmedAt,
      valuation: {
        valueUsd: 200,
        centsPerPoint: 100,
        source: "cash",
        valuedAt: confirmedAt,
      },
    });
    expect(payoutEvidence).toBeTruthy();
    const onConfirm = vi.fn(async () => true);
    const onRemove = vi.fn(async () => true);
    await act(async () => {
      root?.render(
        <SignupBonusPayoutSheet
          bonus={{ ...bonus, payoutEvidence }}
          cardName="Travel Card"
          onClose={vi.fn()}
          onConfirm={onConfirm}
          onRemove={onRemove}
        />
      );
    });

    expect(document.querySelector('[role="dialog"]')?.getAttribute("aria-label")).toBe("Edit Bonus Payout Confirmation");
    expect(document.querySelector<HTMLInputElement>('[aria-label="Posted welcome bonus reward amount"]')?.value).toBe("200");
    expect(document.querySelector('[aria-label="Confirm welcome bonus in issuer activity"]')?.getAttribute("aria-checked")).toBe("false");
    await act(async () => button("Remove Confirmation")?.click());
    expect(onRemove).toHaveBeenCalledTimes(1);
  });
});
