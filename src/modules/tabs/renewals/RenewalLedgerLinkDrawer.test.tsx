/* @vitest-environment jsdom */

import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

const { linkTransactionToRenewal, removeRenewalLedgerRelationship, unlinkTransactionFromRenewal } = vi.hoisted(() => ({
  linkTransactionToRenewal: vi.fn(async () => undefined),
  removeRenewalLedgerRelationship: vi.fn(async () => undefined),
  unlinkTransactionFromRenewal: vi.fn(async () => undefined),
}));

vi.mock("../../renewalLedgerLinks/actions.js", () => ({
  linkTransactionToRenewal,
  removeRenewalLedgerRelationship,
  unlinkTransactionFromRenewal,
}));

import type { RenewalLedgerMatchResult, RenewalLedgerTransactionMatch } from "../../renewalLedgerLinks/types.js";
import RenewalLedgerLinkDrawer from "./RenewalLedgerLinkDrawer.js";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | null = null;
let container: HTMLDivElement | null = null;

function renderDrawer(result: RenewalLedgerMatchResult, { privacyMode = false, onClose = vi.fn(), onViewLedger = vi.fn() } = {}) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root?.render(
    <RenewalLedgerLinkDrawer
      renewal={{ id: "renewal-target", name: "Target expense", amount: 20, interval: 1, intervalUnit: "months" }}
      result={result}
      privacyMode={privacyMode}
      onClose={onClose}
      onViewLedger={onViewLedger}
    />
  ));
  return { onClose, onViewLedger };
}

function clickButton(text: string) {
  const button = Array.from(document.body.querySelectorAll<HTMLButtonElement>("button"))
    .find((candidate) => candidate.textContent?.includes(text));
  expect(button).toBeTruthy();
  act(() => button?.click());
}

function searchFor(value: string) {
  const input = document.body.querySelector<HTMLInputElement>('input[type="search"]');
  expect(input).toBeTruthy();
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  act(() => {
    setValue?.call(input, value);
    input?.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function resultFor(transaction: Record<string, unknown>, linkedElsewhere = false): RenewalLedgerMatchResult {
  const id = String(transaction.id);
  const match = {
    transactionId: id,
    renewalId: linkedElsewhere ? "renewal-other" : null,
    competingRenewalIds: [],
    state: linkedElsewhere ? "linked" as const : "unlinked" as const,
    reasons: linkedElsewhere ? ["explicitly_confirmed" as const] : [],
    priceReview: false,
  };
  return {
    byTransactionId: new Map([[id, match]]),
    byRenewalId: new Map([["renewal-target", []]]),
    transactionsById: new Map([[id, transaction]]),
    fingerprintCollisions: new Set(),
  };
}

function resultWithMatches(
  transactions: Array<Record<string, unknown>>,
  matches: RenewalLedgerTransactionMatch[],
): RenewalLedgerMatchResult {
  return {
    byTransactionId: new Map(matches.map((match) => [match.transactionId, match])),
    byRenewalId: new Map([["renewal-target", matches.filter((match) => (
      match.renewalId === "renewal-target" || match.competingRenewalIds.includes("renewal-target")
    ))]]),
    transactionsById: new Map(transactions.map((transaction) => [String(transaction.id), transaction])),
    fingerprintCollisions: new Set(),
  };
}

afterEach(() => {
  if (root) act(() => root?.unmount());
  root = null;
  container?.remove();
  container = null;
  vi.clearAllMocks();
});

describe("RenewalLedgerLinkDrawer", () => {
  it("keeps structured Ledger navigation behind review and guards staged changes", () => {
    const transaction = { id: "txn-view", date: "2026-07-15", amount: 20, merchantName: "Stream Co" };
    const onViewLedger = vi.fn();
    renderDrawer(resultFor(transaction), { onViewLedger });

    clickButton("View in Ledger");
    expect(onViewLedger).toHaveBeenCalledTimes(1);

    searchFor("Stream");
    const checkbox = document.body.querySelector<HTMLInputElement>('input[type="checkbox"]');
    act(() => checkbox?.click());
    clickButton("View in Ledger");

    expect(document.body.textContent).toContain("Leave without saving these link changes?");
    expect(onViewLedger).toHaveBeenCalledTimes(1);
    clickButton("Discard and view Ledger");
    expect(onViewLedger).toHaveBeenCalledTimes(2);
  });

  it("requires dedicated confirmation before moving a charge from another expense", async () => {
    const transaction = { id: "txn-move", date: "2026-07-15", amount: 20, merchantName: "Stream Co" };
    renderDrawer(resultFor(transaction, true));

    searchFor("Stream");
    const checkbox = document.body.querySelector<HTMLInputElement>('input[type="checkbox"]');
    act(() => checkbox?.click());
    clickButton("Save");

    expect(document.body.textContent).toContain("Move This Entry to Target expense?");
    const confirmation = document.body.querySelector<HTMLElement>('[role="alertdialog"]');
    expect(confirmation?.getAttribute("aria-describedby")).toBe("confirm-ledger-reassignment-description");
    expect(document.activeElement?.textContent).toContain("Keep current expense");
    expect(linkTransactionToRenewal).not.toHaveBeenCalled();
    await act(async () => clickButton("Move entry"));
    expect(linkTransactionToRenewal).toHaveBeenCalledWith({
      renewal: expect.objectContaining({ id: "renewal-target" }),
      transaction,
      futureMatchingApproved: false,
    });
  });

  it("does not offer pending or otherwise ineligible rows for manual linking", () => {
    renderDrawer(resultFor({ id: "txn-pending", date: "2026-07-15", amount: 20, merchantName: "Pending Co", pending: true }));
    searchFor("Pending");
    expect(document.body.querySelectorAll('input[type="checkbox"]')).toHaveLength(0);
  });

  it("offers posted outgoing transfers for explicit expense linking", async () => {
    const transaction = {
      id: "txn-transfer",
      date: "2026-07-15",
      amount: 52.5,
      merchantName: "EZPass reimbursement",
      category: "Transfer",
      subcategory: "Outgoing transfer",
    };
    renderDrawer(resultFor(transaction));

    searchFor("EZPass");
    const checkbox = document.body.querySelector<HTMLInputElement>('input[type="checkbox"]');
    expect(checkbox).toBeTruthy();
    act(() => checkbox?.click());
    await act(async () => clickButton("Save changes"));

    expect(linkTransactionToRenewal).toHaveBeenCalledWith({
      renewal: expect.objectContaining({ id: "renewal-target" }),
      transaction,
      futureMatchingApproved: false,
    });
  });

  it("shows human match reasons and does not duplicate charges in search", () => {
    const transaction = { id: "txn-suggested", date: "2026-07-15", amount: 20, merchantName: "Stream Co" };
    const match: RenewalLedgerTransactionMatch = {
      transactionId: "txn-suggested",
      renewalId: "renewal-target",
      competingRenewalIds: [],
      state: "suggested",
      reasons: ["same_merchant", "same_payment_source", "cadence_match"],
      priceReview: false,
    };
    renderDrawer(resultWithMatches([transaction], [match]));

    expect(document.body.textContent).toContain("Suggested Activity");
    expect(document.body.textContent).toContain("Find Ledger Activity");
    expect(document.body.textContent).toContain("Same merchant, payment source, and billing timing.");
    expect(document.body.textContent).not.toContain("Excluded Activity");
    expect(document.body.querySelectorAll('input[type="checkbox"]')).toHaveLength(1);

    searchFor("Stream");
    expect(document.body.textContent).toContain("That charge is already shown above.");
    expect(document.body.querySelectorAll('input[type="checkbox"]')).toHaveLength(1);
  });

  it("paginates long linked activity lists five entries at a time", () => {
    const transactions = Array.from({ length: 7 }, (_, index) => ({
      id: `txn-linked-${index + 1}`,
      date: `2026-07-${String(index + 1).padStart(2, "0")}`,
      amount: 20,
      merchantName: `Linked merchant ${index + 1}`,
    }));
    const matches: RenewalLedgerTransactionMatch[] = transactions.map((transaction) => ({
      transactionId: String(transaction.id),
      renewalId: "renewal-target",
      competingRenewalIds: [],
      state: "linked",
      reasons: ["explicitly_confirmed"],
      priceReview: false,
    }));
    renderDrawer(resultWithMatches(transactions, matches));

    expect(document.body.textContent).toContain("Linked Activity");
    expect(document.body.textContent).toContain("1–5 of 7");
    expect(document.body.querySelectorAll('input[type="checkbox"]')).toHaveLength(5);
    expect(document.body.textContent).toContain("Linked merchant 1");
    expect(document.body.textContent).not.toContain("Linked merchant 6");

    const next = document.body.querySelector<HTMLButtonElement>('button[aria-label="Next linked activity page"]');
    act(() => next?.click());

    expect(document.body.textContent).toContain("6–7 of 7");
    expect(document.body.querySelectorAll('input[type="checkbox"]')).toHaveLength(2);
    expect(document.body.textContent).toContain("Linked merchant 6");
    expect(document.body.textContent).not.toContain("Linked merchant 1");
  });

  it("masks individual amounts and explains unavailable linked evidence", () => {
    const availableMatch: RenewalLedgerTransactionMatch = {
      transactionId: "txn-linked",
      renewalId: "renewal-target",
      competingRenewalIds: [],
      state: "linked",
      reasons: ["explicitly_confirmed"],
      priceReview: false,
    };
    const unavailableMatch = { ...availableMatch, transactionId: "txn-unavailable" };
    renderDrawer(resultWithMatches([
      { id: "txn-linked", date: "2026-07-15", amount: 20, merchantName: "Stream Co" },
    ], [availableMatch, unavailableMatch]), { privacyMode: true });

    expect(document.body.textContent).toContain("$••••••");
    expect(document.body.textContent).not.toContain("$20.00");
    expect(document.body.textContent).toContain("1 linked entry is unavailable in this Ledger snapshot");
    expect(document.body.textContent).toContain("The saved relationship is preserved.");
    expect(document.body.textContent).toContain("Remove all links");
  });

  it("uses a destructive relationship removal for Remove all links", async () => {
    const transaction = { id: "txn-linked", date: "2026-07-15", amount: 20, merchantName: "Stream Co" };
    const match: RenewalLedgerTransactionMatch = {
      transactionId: "txn-linked",
      renewalId: "renewal-target",
      competingRenewalIds: [],
      state: "linked",
      reasons: ["explicitly_confirmed"],
      priceReview: false,
    };
    const onClose = vi.fn();
    renderDrawer(resultWithMatches([transaction], [match]), { onClose });

    clickButton("Remove all links");
    const confirmation = document.body.querySelector<HTMLElement>('[role="alertdialog"]');
    expect(confirmation?.textContent).toContain("return to schedule estimates");
    const confirmButton = Array.from(confirmation?.querySelectorAll<HTMLButtonElement>("button") || [])
      .find((button) => button.textContent?.includes("Remove all links"));
    await act(async () => confirmButton?.click());

    expect(removeRenewalLedgerRelationship).toHaveBeenCalledWith("renewal-target");
    expect(unlinkTransactionFromRenewal).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("retains the selected charge and offers a clear retry after save failure", async () => {
    linkTransactionToRenewal.mockRejectedValueOnce(new Error("native storage failure"));
    renderDrawer(resultFor({ id: "txn-retry", date: "2026-07-15", amount: 20, merchantName: "Retry Co" }));

    searchFor("Retry");
    const checkbox = document.body.querySelector<HTMLInputElement>('input[type="checkbox"]');
    act(() => checkbox?.click());
    await act(async () => clickButton("Save changes"));

    expect(checkbox?.checked).toBe(true);
    expect(document.body.textContent).toContain("Your selections are preserved; try again.");
    expect(document.body.textContent).toContain("Try saving again");
    expect(document.body.textContent).not.toContain("native storage failure");
  });
});
