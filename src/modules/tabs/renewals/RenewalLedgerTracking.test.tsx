/* @vitest-environment jsdom */

import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import { T } from "../../constants.js";

const { keepRenewalTrackedPrice } = vi.hoisted(() => ({
  keepRenewalTrackedPrice: vi.fn(async () => undefined),
}));

vi.mock("../../renewalLedgerLinks/actions.js", () => ({
  keepRenewalTrackedPrice,
}));

import type { RenewalLedgerMatchResult } from "../../renewalLedgerLinks/types.js";
import RenewalLedgerTracking from "./RenewalLedgerTracking.js";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | null = null;
let container: HTMLDivElement | null = null;

const transaction = {
  id: "txn-price-review",
  date: "2026-07-15",
  amount: 22.99,
  merchantName: "Stream Co",
};

function priceReviewResult(): RenewalLedgerMatchResult {
  const match = {
    transactionId: transaction.id,
    renewalId: "renewal-price",
    competingRenewalIds: [],
    state: "linked" as const,
    reasons: ["amount_changed" as const],
    priceReview: true,
  };
  return {
    byTransactionId: new Map([[transaction.id, match]]),
    byRenewalId: new Map([["renewal-price", [match]]]),
    transactionsById: new Map([[transaction.id, transaction]]),
    fingerprintCollisions: new Set(),
  };
}

function renderTracking(
  onUpdateTrackedPrice = vi.fn(async () => undefined),
  matchResult = priceReviewResult(),
  renewalAmount = 19.99,
  renewalName = "Stream Co",
  onOpenNegotiation?: () => void
) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root?.render(
    <RenewalLedgerTracking
      renewal={{ id: "renewal-price", name: renewalName, amount: renewalAmount, interval: 1, intervalUnit: "months" }}
      matchResult={matchResult}
      privacyMode={false}
      ledgerReady
      ledgerStale={false}
      ledgerLoading={false}
      onReviewMatches={vi.fn()}
      onViewLedger={vi.fn()}
      onUpdateTrackedPrice={onUpdateTrackedPrice}
      {...(onOpenNegotiation ? { onOpenNegotiation } : {})}
    />
  ));
  return onUpdateTrackedPrice;
}

function buttonNamed(name: string) {
  const button = Array.from(document.body.querySelectorAll<HTMLButtonElement>("button"))
    .find((candidate) => candidate.textContent?.includes(name));
  expect(button).toBeTruthy();
  return button as HTMLButtonElement;
}

afterEach(() => {
  if (root) act(() => root?.unmount());
  root = null;
  container?.remove();
  container = null;
  vi.clearAllMocks();
});

describe("RenewalLedgerTracking", () => {
  it("presents an unlinked relationship inline with red status text", () => {
    const result: RenewalLedgerMatchResult = {
      byTransactionId: new Map(),
      byRenewalId: new Map(),
      transactionsById: new Map([[transaction.id, transaction]]),
      fingerprintCollisions: new Set(),
    };

    renderTracking(vi.fn(async () => undefined), result);

    const status = document.body.querySelector<HTMLElement>(".renewal-ledger-tracking__status");
    const value = status?.querySelector<HTMLElement>("strong");
    const expectedColor = document.createElement("span");
    expectedColor.style.color = T.status.red;
    expect(status?.querySelector("span")?.textContent).toBe("Ledger Tracking:");
    expect(value?.textContent).toBe("Not Linked");
    expect(value?.style.color).toBe(expectedColor.style.color);
  });

  it("preserves relationship status when its linked evidence is unavailable", () => {
    const unrelatedTransaction = {
      id: "txn-unrelated",
      date: "2026-07-16",
      amount: 8.99,
      merchantName: "Unrelated Merchant",
    };
    const result: RenewalLedgerMatchResult = {
      byTransactionId: new Map(),
      byRenewalId: new Map([["renewal-price", []]]),
      transactionsById: new Map([[unrelatedTransaction.id, unrelatedTransaction]]),
      fingerprintCollisions: new Set(),
    };

    renderTracking(vi.fn(async () => undefined), result);

    expect(document.body.textContent).toContain("Reconnect to verify");
    expect(document.body.textContent).toContain("Review matches");
    expect(document.body.textContent).not.toContain("Not linked");
  });

  it("explains that a price review does not alter the link or tracked price", () => {
    renderTracking();

    expect(document.body.textContent).toContain("Price Change to Review");
    expect(document.body.textContent).toContain("Latest linked $22.99 · tracked $19.99");
    expect(document.body.textContent).toContain("Charge stays linked; tracked price is unchanged.");
    expect(document.body.textContent).toContain("Keep dismisses this charge only; a later change may prompt again.");
    expect(document.body.textContent).toContain("Review matches");
    expect(document.body.textContent).not.toContain("View in Ledger");
  });

  it("persists Keep tracked price against the reviewed evidence", async () => {
    renderTracking();

    await act(async () => buttonNamed("Keep $19.99").click());

    expect(keepRenewalTrackedPrice).toHaveBeenCalledWith({
      renewalId: "renewal-price",
      transaction,
      expectedCycleCents: 1999,
    });
  });

  it("shows the Comcast negotiation affordance when its parent supplies the callback", () => {
    const onOpenNegotiation = vi.fn();
    renderTracking(vi.fn(async () => undefined), priceReviewResult(), 79.99, "Comcast", onOpenNegotiation);

    act(() => buttonNamed("Negotiate Bill").click());

    expect(onOpenNegotiation).toHaveBeenCalledOnce();
  });

  it("omits the negotiation affordance for City Electric when its parent has no match callback", () => {
    renderTracking(vi.fn(async () => undefined), priceReviewResult(), 91.22, "City Electric");

    expect(document.body.textContent).not.toContain("Negotiate Bill");
  });

  it("retains the warning and retry action when Keep persistence fails", async () => {
    keepRenewalTrackedPrice.mockRejectedValueOnce(new Error("write failed"));
    renderTracking();

    await act(async () => buttonNamed("Keep $19.99").click());

    expect(document.body.textContent).toContain("Catalyst could not save your price choice. Try again.");
    expect(buttonNamed("Keep $19.99")).toBeTruthy();
  });

  it("uses the styled confirmation before updating the tracked price", async () => {
    const onUpdateTrackedPrice = renderTracking();

    act(() => buttonNamed("Update tracked price").click());
    const confirmation = document.body.querySelector<HTMLElement>('.renewal-ledger-price-review__confirmation');
    expect(confirmation?.getAttribute("role")).toBe("group");
    expect(confirmation?.textContent).toContain("Update the Tracked Price?");
    expect(document.activeElement).toBe(confirmation);
    await act(async () => buttonNamed("Confirm $22.99").click());

    expect(onUpdateTrackedPrice).toHaveBeenCalledWith(22.99, "2026-07-15");
  });

  it("does not reverse-alert on an older amount after the newest linked charge matches the accepted price", () => {
    const olderTransaction = { ...transaction, id: "txn-old-price", date: "2026-06-15", amount: 19.99 };
    const newestTransaction = { ...transaction, id: "txn-accepted-price", amount: 22.99 };
    const olderMatch = {
      transactionId: olderTransaction.id,
      renewalId: "renewal-price",
      competingRenewalIds: [],
      state: "linked" as const,
      reasons: ["amount_changed" as const],
      priceReview: true,
    };
    const newestMatch = {
      transactionId: newestTransaction.id,
      renewalId: "renewal-price",
      competingRenewalIds: [],
      state: "linked" as const,
      reasons: ["same_merchant" as const],
      priceReview: false,
    };
    const result: RenewalLedgerMatchResult = {
      byTransactionId: new Map([
        [olderTransaction.id, olderMatch],
        [newestTransaction.id, newestMatch],
      ]),
      byRenewalId: new Map([["renewal-price", [olderMatch, newestMatch]]]),
      transactionsById: new Map([
        [olderTransaction.id, olderTransaction],
        [newestTransaction.id, newestTransaction],
      ]),
      fingerprintCollisions: new Set(),
    };

    renderTracking(vi.fn(async () => undefined), result, 22.99);

    expect(document.body.textContent).not.toContain("Price Change to Review");
    expect(document.body.textContent).toContain("Last confirmed Jul 15 · $22.99");
  });
});
