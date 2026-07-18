/* @vitest-environment jsdom */

import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

const { linkTransactionToRenewal } = vi.hoisted(() => ({
  linkTransactionToRenewal: vi.fn(async () => undefined),
}));

vi.mock("../../renewalLedgerLinks/actions.js", () => ({
  linkTransactionToRenewal,
  unlinkTransactionFromRenewal: vi.fn(async () => undefined),
}));

import type { RenewalLedgerMatchResult } from "../../renewalLedgerLinks/types.js";
import RenewalLedgerLinkDrawer from "./RenewalLedgerLinkDrawer.js";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | null = null;
let container: HTMLDivElement | null = null;

function renderDrawer(result: RenewalLedgerMatchResult) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root?.render(
    <RenewalLedgerLinkDrawer
      renewal={{ id: "renewal-target", name: "Target expense", amount: 20, interval: 1, intervalUnit: "months" }}
      result={result}
      privacyMode={false}
      onClose={vi.fn()}
    />
  ));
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

afterEach(() => {
  if (root) act(() => root?.unmount());
  root = null;
  container?.remove();
  container = null;
  vi.clearAllMocks();
});

describe("RenewalLedgerLinkDrawer", () => {
  it("requires dedicated confirmation before moving a charge from another expense", async () => {
    const transaction = { id: "txn-move", date: "2026-07-15", amount: 20, merchantName: "Stream Co" };
    renderDrawer(resultFor(transaction, true));

    searchFor("Stream");
    const checkbox = document.body.querySelector<HTMLInputElement>('input[type="checkbox"]');
    act(() => checkbox?.click());
    clickButton("Save");

    expect(document.body.textContent).toContain("Move this charge to Target expense?");
    expect(linkTransactionToRenewal).not.toHaveBeenCalled();
    await act(async () => clickButton("Move charge"));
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
});
