/* @vitest-environment jsdom */

import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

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

function renderTracking(onUpdateTrackedPrice = vi.fn(async () => undefined)) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root?.render(
    <RenewalLedgerTracking
      renewal={{ id: "renewal-price", name: "Stream Co", amount: 19.99, interval: 1, intervalUnit: "months" }}
      matchResult={priceReviewResult()}
      privacyMode={false}
      ledgerReady
      ledgerStale={false}
      ledgerLoading={false}
      onReviewMatches={vi.fn()}
      onViewLedger={vi.fn()}
      onUpdateTrackedPrice={onUpdateTrackedPrice}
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

describe("RenewalLedgerTracking price review", () => {
  it("persists Keep tracked price against the reviewed evidence", async () => {
    renderTracking();

    await act(async () => buttonNamed("Keep $19.99").click());

    expect(keepRenewalTrackedPrice).toHaveBeenCalledWith({
      renewalId: "renewal-price",
      transaction,
      expectedCycleCents: 1999,
    });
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
    expect(document.body.querySelector('[role="alertdialog"]')).toBeTruthy();
    await act(async () => buttonNamed("Confirm $22.99").click());

    expect(onUpdateTrackedPrice).toHaveBeenCalledWith(22.99, "2026-07-15");
  });
});
