/* @vitest-environment jsdom */

import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TransactionRecord } from "./types";

vi.mock("../../components/BrandMark.js", () => ({
  default: ({ fallback }: { fallback?: string }) => <span data-brand-mark>{fallback}</span>,
}));

vi.mock("../../RewardCardVisual.js", () => ({
  default: ({ subtitle }: { subtitle?: string }) => <span data-reward-card>{subtitle}</span>,
}));

import { type DrawerGestureHandlers } from "./FilterPickerDrawer";
import { TransactionReviewDrawer } from "./TransactionReviewDrawer";

const noopGestures: DrawerGestureHandlers = {
  stopTouchPropagation: vi.fn(),
  onTouchStart: vi.fn(),
  onTouchMove: vi.fn(),
  onDragEnd: vi.fn((_, close) => close()),
};

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement | null = null;

function render(element: React.ReactNode) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root?.render(element));
}

function clickByText(text: string) {
  const button = Array.from(document.body.querySelectorAll<HTMLButtonElement>("button")).find(candidate => candidate.textContent?.includes(text));
  expect(button).toBeTruthy();
  act(() => button?.click());
}

afterEach(() => {
  if (root) act(() => root?.unmount());
  root = null;
  container?.remove();
  container = null;
  vi.clearAllMocks();
});

describe("TransactionReviewDrawer", () => {
  it("can reset a transaction back to automatic payment matching", () => {
    const onOverrideTransactionLink = vi.fn();
    const onClose = vi.fn();
    const transaction: TransactionRecord = {
      id: "txn_1",
      date: "2026-06-01",
      amount: 72,
      description: "Grocer",
      linkedCardId: "card_1",
      rewardComparison: { usedDisplayName: "Old Card", actualYield: 1, optimalYield: 3, actualRewardValue: 0.72, optimalRewardValue: 2.16, incrementalRewardValue: 1.44, usedCardMatched: false },
      optimalCard: { name: "Savor" },
    };
    render(
      <TransactionReviewDrawer
        drawerRef={React.createRef<HTMLElement>()}
        transaction={transaction}
        categoryOptions={["groceries", "shopping"]}
        cardGroups={[]}
        activeCreditCards={[]}
        paymentCardSearch=""
        setPaymentCardSearch={vi.fn()}
        onClose={onClose}
        onSaveCategoryRule={vi.fn()}
        onOverrideTransactionLink={onOverrideTransactionLink}
        gestureHandlers={noopGestures}
      />
    );

    clickByText("Auto Match");
    expect(onOverrideTransactionLink).not.toHaveBeenCalled();
    clickByText("Save changes");

    expect(onOverrideTransactionLink).toHaveBeenCalledWith(transaction, { linkedCardId: null, linkedBankAccountId: null });
    expect(document.body.textContent).toContain("No cards match that search.");
  });

  it("cancels staged payment changes without persisting them", () => {
    const onOverrideTransactionLink = vi.fn();
    const onClose = vi.fn();
    render(
      <TransactionReviewDrawer
        drawerRef={React.createRef<HTMLElement>()}
        transaction={{ id: "txn_2", date: "2026-06-01", amount: 20, description: "Cafe", linkedCardId: "card_1", rewardComparison: { usedDisplayName: "Card", actualYield: 1, optimalYield: 2, actualRewardValue: 0.2, optimalRewardValue: 0.4, incrementalRewardValue: 0.2, usedCardMatched: true }, optimalCard: { name: "Card" } }}
        categoryOptions={["dining"]}
        cardGroups={[]}
        activeCreditCards={[]}
        paymentCardSearch=""
        setPaymentCardSearch={vi.fn()}
        onClose={onClose}
        onSaveCategoryRule={vi.fn()}
        onOverrideTransactionLink={onOverrideTransactionLink}
        gestureHandlers={noopGestures}
      />
    );

    clickByText("Auto Match");
    clickByText("Cancel");

    expect(onOverrideTransactionLink).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
