/* @vitest-environment jsdom */

import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import { T } from "../../constants.js";

const { keepRenewalTrackedPrice, setRenewalFutureMatching } = vi.hoisted(() => ({
  keepRenewalTrackedPrice: vi.fn(async () => undefined),
  setRenewalFutureMatching: vi.fn(async () => undefined),
}));

vi.mock("../../renewalLedgerLinks/actions.js", () => ({
  keepRenewalTrackedPrice,
  setRenewalFutureMatching,
}));

import type { RenewalLedgerLinkRecord, RenewalLedgerMatchResult } from "../../renewalLedgerLinks/types.js";
import RenewalLedgerTracking from "./RenewalLedgerTracking.js";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | null = null;
let container: HTMLDivElement | null = null;

const transaction = {
  id: "txn-price-review",
  date: "2026-07-15",
  amount: 22.99,
  merchantName: "Stream Co",
  linkedCardId: "card-1",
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

function trackedRecord(overrides: Partial<RenewalLedgerLinkRecord> = {}): RenewalLedgerLinkRecord {
  return {
    renewalId: "renewal-price",
    mode: "confirmed_series",
    futureMatchingApproved: true,
    merchantKeys: ["stream_co"],
    merchantEntityIds: [],
    cadence: { interval: 1, intervalUnit: "months", anchorDate: "2026-06-15", dayWindow: 3 },
    amountPolicy: { expectedCycleCents: 1999, behavior: "fixed", toleranceCents: 200 },
    anchors: [],
    exclusions: [],
    priceReviewDismissals: [],
    provenance: "manual",
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    futureMatching: {
      state: "on",
      periods: [{
        startDate: "2026-01-01",
        basis: {
          paymentSourceId: "card-1",
          merchantKeys: ["stream_co"],
          merchantEntityIds: [],
          cadence: { interval: 1, intervalUnit: "months", anchorDate: "2026-06-15", dayWindow: 3 },
          amountPolicy: { expectedCycleCents: 1999, behavior: "fixed", toleranceCents: 200 },
        },
        openedBy: "user_approval",
        updatedAt: "2026-01-01T00:00:00Z",
      }],
    },
    ...overrides,
  };
}

function renderTrackingWithRecord(linkRecord: RenewalLedgerLinkRecord | null, storeHealthy = true) {
  const onReviewMatches = vi.fn();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root?.render(
    <RenewalLedgerTracking
      renewal={{ id: "renewal-price", name: "Stream Co", amount: 19.99, interval: 1, intervalUnit: "months", chargedToId: "card-1" }}
      matchResult={priceReviewResult()}
      privacyMode={false}
      ledgerReady
      ledgerStale={false}
      ledgerLoading={false}
      linkRecord={linkRecord}
      storeHealthy={storeHealthy}
      onReviewMatches={onReviewMatches}
      onViewLedger={vi.fn()}
      onUpdateTrackedPrice={vi.fn()}
    />
  ));
  return { onReviewMatches };
}

describe("RenewalLedgerTracking future matching", () => {
  it("shows On with the strict match basis and turns tracking off through the relationship action", async () => {
    renderTrackingWithRecord(trackedRecord());

    expect(document.body.textContent).toContain("Future matching:");
    expect(document.body.querySelector(".renewal-ledger-tracking__future-state")?.textContent).toBe("On");
    expect(document.body.textContent).toContain("reviewed merchant, payment source, and billing pattern");

    await act(async () => buttonNamed("Turn off").click());
    expect(setRenewalFutureMatching).toHaveBeenCalledWith(expect.objectContaining({
      renewal: expect.objectContaining({ id: "renewal-price" }),
      approved: false,
    }));
  });

  it("shows Off with a review-only explanation and offers Turn on", async () => {
    renderTrackingWithRecord(trackedRecord({
      futureMatchingApproved: false,
      futureMatching: { state: "off", userDisabledAt: "2026-07-01T00:00:00Z", periods: [] },
    }));

    expect(document.body.querySelector(".renewal-ledger-tracking__future-state")?.textContent).toBe("Off");
    expect(document.body.textContent).toContain("only suggested for your review");
    await act(async () => buttonNamed("Turn on").click());
    expect(setRenewalFutureMatching).toHaveBeenCalledWith(expect.objectContaining({
      approved: true,
      evidenceTransaction: transaction,
    }));
  });

  it("routes changed rule details to review instead of silently reapproving", () => {
    const drifted = trackedRecord();
    const currentPeriod = drifted.futureMatching?.periods[0];
    if (!currentPeriod) throw new Error("Expected an open future-matching period");
    const { onReviewMatches } = renderTrackingWithRecord({
      ...drifted,
      futureMatching: {
        state: "on",
        periods: [{
          ...currentPeriod,
          basis: { ...currentPeriod.basis, paymentSourceId: "card-old" },
        }],
      },
    });

    expect(document.body.querySelector(".renewal-ledger-tracking__future-state")?.textContent).toBe("Review");
    expect(document.body.textContent).toContain("merchant, payment source, or schedule changed");
    act(() => buttonNamed("Review automatic matching").click());
    expect(onReviewMatches).toHaveBeenCalledOnce();
    expect(setRenewalFutureMatching).not.toHaveBeenCalled();
  });

  it("shows Paused for lifecycle-suspended rules without offering false certainty", () => {
    renderTrackingWithRecord(trackedRecord({
      futureMatchingApproved: false,
      futureMatching: {
        state: "on",
        periods: [{
          startDate: "2026-01-01",
          endDate: "2026-07-01",
          basis: {
            paymentSourceId: "card-1",
            merchantKeys: ["stream_co"],
            merchantEntityIds: [],
            cadence: { interval: 1, intervalUnit: "months", anchorDate: "2026-06-15", dayWindow: 3 },
            amountPolicy: { expectedCycleCents: 1999, behavior: "fixed", toleranceCents: 200 },
          },
          openedBy: "user_approval",
          closedBy: "lifecycle_suspended",
          updatedAt: "2026-07-01T00:00:00Z",
        }],
      },
    }));

    expect(document.body.querySelector(".renewal-ledger-tracking__future-state")?.textContent).toBe("Paused");
    expect(document.body.textContent).toContain("Paused while this expense is not active");
  });

  it("reports Unavailable and hides the toggle when the store is unhealthy", () => {
    renderTrackingWithRecord(trackedRecord(), false);

    expect(document.body.querySelector(".renewal-ledger-tracking__future-state")?.textContent).toBe("Unavailable");
    expect(document.body.textContent).toContain("controls are unavailable");
    expect(Array.from(document.body.querySelectorAll("button")).some((button) => (
      button.textContent?.includes("Turn on") || button.textContent?.includes("Turn off")
    ))).toBe(false);
  });

  it("hides the future-matching line when no relationship exists", () => {
    renderTrackingWithRecord(null);
    expect(document.body.textContent).not.toContain("Future matching:");
  });
});
