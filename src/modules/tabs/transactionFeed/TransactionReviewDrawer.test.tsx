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

function fillInputByLabel(label: string, value: string) {
  const input = document.body.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`);
  expect(input).toBeTruthy();
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  act(() => {
    setter?.call(input, value);
    input?.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

afterEach(() => {
  if (root) act(() => root?.unmount());
  root = null;
  container?.remove();
  container = null;
  vi.clearAllMocks();
});

describe("TransactionReviewDrawer", () => {
  it("links a posted charge to an expense with future matching unchecked by default", async () => {
    const onSaveExpenseLink = vi.fn(async () => undefined);
    const transaction: TransactionRecord = { id: "txn_expense", date: "2026-06-01", amount: 20, description: "Stream Co" };
    render(
      <TransactionReviewDrawer
        drawerRef={React.createRef<HTMLElement>()}
        transaction={transaction}
        categoryOptions={[]}
        cardGroups={[]}
        activeCreditCards={[]}
        renewals={[{ id: "renewal_stream", name: "Stream Co", amount: 20, interval: 1, intervalUnit: "months" }]}
        expenseMatch={null}
        paymentCardSearch=""
        setPaymentCardSearch={vi.fn()}
        onClose={vi.fn()}
        onSaveCategoryRule={vi.fn()}
        onOverrideTransactionLink={vi.fn()}
        onSaveExpenseLink={onSaveExpenseLink}
        onCreateExpense={vi.fn()}
        gestureHandlers={noopGestures}
      />
    );
    expect(document.body.textContent).not.toContain("Monthly");
    clickByText("Choose an expense");
    fillInputByLabel("Search active expenses", "Stream");
    clickByText("Stream Co");
    expect(document.body.textContent).toContain("This charge only");
    expect(document.body.querySelector<HTMLInputElement>(".txn-expense-link-checkbox")?.checked).toBe(false);
    await act(async () => clickByText("Save changes"));
    expect(onSaveExpenseLink).toHaveBeenCalledWith(transaction, "renewal_stream", false);
  });

  it("requires dedicated confirmation before reassigning a linked charge", () => {
    render(
      <TransactionReviewDrawer
        drawerRef={React.createRef<HTMLElement>()}
        transaction={{ id: "txn_move", date: "2026-06-01", amount: 20, description: "Stream Co" }}
        categoryOptions={[]}
        cardGroups={[]}
        activeCreditCards={[]}
        renewals={[
          { id: "renewal_a", name: "First expense", amount: 20, interval: 1, intervalUnit: "months" },
          { id: "renewal_b", name: "Second expense", amount: 20, interval: 1, intervalUnit: "months" },
        ]}
        expenseMatch={{ transactionId: "txn_move", renewalId: "renewal_a", competingRenewalIds: [], state: "linked", reasons: ["explicitly_confirmed"], priceReview: false }}
        paymentCardSearch=""
        setPaymentCardSearch={vi.fn()}
        onClose={vi.fn()}
        onSaveCategoryRule={vi.fn()}
        onOverrideTransactionLink={vi.fn()}
        onSaveExpenseLink={vi.fn()}
        onCreateExpense={vi.fn()}
        gestureHandlers={noopGestures}
      />
    );
    clickByText("Choose another expense");
    expect(document.body.textContent).toContain("No recurring expense");
    fillInputByLabel("Search active expenses", "Second");
    clickByText("Second expense");
    expect(document.body.textContent).toContain("Move this charge from First expense to Second expense?");
    clickByText("Move charge");
    expect(document.body.textContent).toContain("Will move to Second expense");
  });

  it("can reassign a charge whose current expense is archived", () => {
    render(
      <TransactionReviewDrawer
        drawerRef={React.createRef<HTMLElement>()}
        transaction={{ id: "txn_archived", date: "2026-06-01", amount: 20, description: "Stream Co" }}
        categoryOptions={[]}
        cardGroups={[]}
        activeCreditCards={[]}
        renewals={[
          { id: "renewal_archived", name: "Archived plan", amount: 20, interval: 1, intervalUnit: "months", archivedAt: "2026-05-01" },
          { id: "renewal_active", name: "Active plan", amount: 20, interval: 1, intervalUnit: "months" },
        ]}
        expenseMatch={{ transactionId: "txn_archived", renewalId: "renewal_archived", competingRenewalIds: [], state: "linked", reasons: ["explicitly_confirmed"], priceReview: false }}
        paymentCardSearch=""
        setPaymentCardSearch={vi.fn()}
        onClose={vi.fn()}
        onSaveCategoryRule={vi.fn()}
        onOverrideTransactionLink={vi.fn()}
        onSaveExpenseLink={vi.fn()}
        onCreateExpense={vi.fn()}
        gestureHandlers={noopGestures}
      />
    );

    expect(document.body.textContent).toContain("Archived plan");
    clickByText("Choose another expense");
    fillInputByLabel("Search active expenses", "Active");
    clickByText("Active plan");

    expect(document.body.textContent).toContain("Move this charge from Archived plan to Active plan?");
  });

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
