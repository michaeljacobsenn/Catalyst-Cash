/* @vitest-environment jsdom */

import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

const { applyRenewalLedgerSelection, removeRenewalLedgerRelationship } = vi.hoisted(() => ({
  applyRenewalLedgerSelection: vi.fn(async () => undefined),
  removeRenewalLedgerRelationship: vi.fn(async () => undefined),
}));

vi.mock("../../renewalLedgerLinks/actions.js", () => ({
  removeRenewalLedgerRelationship,
}));

vi.mock("../../renewalLedgerLinks/selectionActions.js", () => ({
  applyRenewalLedgerSelection,
}));

import type { RenewalLedgerLinkLoadState } from "../../renewalLedgerLinks/storage.js";
import type { RenewalLedgerMatchResult, RenewalLedgerTransactionMatch } from "../../renewalLedgerLinks/types.js";
import RenewalLedgerLinkDrawer from "./RenewalLedgerLinkDrawer.js";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | null = null;
let container: HTMLDivElement | null = null;

function emptyLinks(): RenewalLedgerLinkLoadState {
  return {
    store: { schemaVersion: 1, matcherVersion: 1, byRenewalId: {}, updatedAt: "" },
    loading: false,
    ready: true,
    stale: false,
    compatible: true,
    error: null,
    discardedRenewalIds: [],
  };
}

function renderDrawer(
  result: RenewalLedgerMatchResult,
  {
    privacyMode = false,
    onClose = vi.fn(),
    onViewLedger = vi.fn(),
    links = emptyLinks(),
    storeHealthy = true,
  }: {
    privacyMode?: boolean;
    onClose?: ReturnType<typeof vi.fn>;
    onViewLedger?: ReturnType<typeof vi.fn>;
    links?: RenewalLedgerLinkLoadState;
    storeHealthy?: boolean;
  } = {}
) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  const renderResult = (nextResult: RenewalLedgerMatchResult) => root?.render(
    <RenewalLedgerLinkDrawer
      renewal={{ id: "renewal-target", name: "Target expense", amount: 20, interval: 1, intervalUnit: "months", chargedToId: "card-1" }}
      result={nextResult}
      links={links}
      storeHealthy={storeHealthy}
      privacyMode={privacyMode}
      onClose={onClose}
      onViewLedger={onViewLedger}
    />
  );
  act(() => renderResult(result));
  return {
    onClose,
    onViewLedger,
    rerender: (nextResult: RenewalLedgerMatchResult) => act(() => renderResult(nextResult)),
  };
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
  const sourcedTransaction = { linkedCardId: "card-1", ...transaction };
  const id = String(sourcedTransaction.id);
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
    transactionsById: new Map([[id, sourcedTransaction]]),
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
    transactionsById: new Map(transactions.map((transaction) => [
      String(transaction.id),
      { linkedCardId: "card-1", ...transaction },
    ])),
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
    const checkbox = document.body.querySelector<HTMLInputElement>('.renewal-ledger-row input[type="checkbox"]');
    act(() => checkbox?.click());
    clickButton("Link 1 Charge & Turn On Tracking");

    expect(document.body.textContent).toContain("Move this entry to Target expense?");
    const confirmation = document.body.querySelector<HTMLElement>('[role="alertdialog"]');
    expect(confirmation?.getAttribute("aria-describedby")).toBe("confirm-ledger-reassignment-description");
    expect(document.activeElement?.textContent).toContain("Keep current expense");
    expect(applyRenewalLedgerSelection).not.toHaveBeenCalled();
    await act(async () => clickButton("Move Entry"));
    expect(applyRenewalLedgerSelection).toHaveBeenCalledWith(expect.objectContaining({
      renewal: expect.objectContaining({ id: "renewal-target" }),
      approveFutureMatching: true,
    }));
    const moveInput = applyRenewalLedgerSelection.mock.calls[0]?.[0] as { selectedIds: Set<string> };
    expect([...moveInput.selectedIds]).toEqual(["txn-move"]);
  });

  it("does not offer pending or otherwise ineligible rows for manual linking", () => {
    renderDrawer(resultFor({ id: "txn-pending", date: "2026-07-15", amount: 20, merchantName: "Pending Co", pending: true }));
    searchFor("Pending");
    expect(document.body.querySelectorAll('.renewal-ledger-row input[type="checkbox"]')).toHaveLength(0);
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
    const checkbox = document.body.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')[0];
    expect(checkbox).toBeTruthy();
    act(() => checkbox?.click());
    expect(document.body.textContent).toContain("outside the reviewed range");
    const futureToggle = document.body.querySelector<HTMLInputElement>('.renewal-ledger-future input[type="checkbox"]');
    act(() => futureToggle?.click());
    await act(async () => clickButton("Save Changes"));

    expect(applyRenewalLedgerSelection).toHaveBeenCalledWith(expect.objectContaining({
      renewal: expect.objectContaining({ id: "renewal-target" }),
      approveFutureMatching: false,
    }));
    const transferInput = applyRenewalLedgerSelection.mock.calls[0]?.[0] as { selectedIds: Set<string> };
    expect([...transferInput.selectedIds]).toEqual(["txn-transfer"]);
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
    expect(document.body.textContent).toContain("Find Ledger activity");
    expect(document.body.textContent).toContain("Same merchant, payment source, and billing timing.");
    expect(document.body.textContent).not.toContain("Excluded activity");
    expect(document.body.querySelectorAll('.renewal-ledger-row input[type="checkbox"]')).toHaveLength(1);

    searchFor("Stream");
    expect(document.body.textContent).toContain("That charge is already shown above.");
    expect(document.body.querySelectorAll('.renewal-ledger-row input[type="checkbox"]')).toHaveLength(1);
  });

  it("never calls a rejected outlier suggestion an approved match", () => {
    const transaction = { id: "txn-outlier", date: "2026-07-15", amount: 60, merchantName: "Stream Co" };
    const outlier: RenewalLedgerTransactionMatch = {
      transactionId: "txn-outlier",
      renewalId: "renewal-target",
      competingRenewalIds: [],
      state: "suggested",
      reasons: ["same_merchant", "same_payment_source", "cadence_match", "amount_changed"],
      priceReview: true,
    };
    renderDrawer(resultWithMatches([transaction], [outlier]));

    expect(document.body.textContent).toContain("the amount is unusual");
    expect(document.body.textContent).not.toContain("approved series matches");
  });

  it("still describes an auto-linked price-review charge as an approved match", () => {
    const transaction = { id: "txn-price", date: "2026-07-15", amount: 22.99, merchantName: "Stream Co" };
    const linked: RenewalLedgerTransactionMatch = {
      transactionId: "txn-price",
      renewalId: "renewal-target",
      competingRenewalIds: [],
      state: "linked",
      reasons: ["same_merchant", "same_payment_source", "cadence_match", "amount_changed"],
      priceReview: true,
    };
    renderDrawer(resultWithMatches([transaction], [linked]));

    expect(document.body.textContent).toContain("The approved series matches, and its new amount is ready for price review.");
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
    expect(document.body.querySelectorAll('.renewal-ledger-row input[type="checkbox"]')).toHaveLength(5);
    expect(document.body.textContent).toContain("Linked merchant 1");
    expect(document.body.textContent).not.toContain("Linked merchant 6");

    const next = document.body.querySelector<HTMLButtonElement>('button[aria-label="Next linked activity page"]');
    act(() => next?.click());

    expect(document.body.textContent).toContain("6–7 of 7");
    expect(document.body.querySelectorAll('.renewal-ledger-row input[type="checkbox"]')).toHaveLength(2);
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
    expect(applyRenewalLedgerSelection).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("fails closed when the linked baseline changes while the drawer is open", () => {
    const existing = { id: "txn-existing", date: "2026-05-15", amount: 20, merchantName: "Stream Co" };
    const candidate = { id: "txn-candidate", date: "2026-06-15", amount: 20, merchantName: "Candidate Co" };
    const concurrent = { id: "txn-concurrent", date: "2026-07-15", amount: 20, merchantName: "Concurrent Co" };
    const linked = (transactionId: string): RenewalLedgerTransactionMatch => ({
      transactionId,
      renewalId: "renewal-target",
      competingRenewalIds: [],
      state: "linked",
      reasons: ["explicitly_confirmed"],
      priceReview: false,
    });
    const unlinked: RenewalLedgerTransactionMatch = {
      transactionId: "txn-candidate",
      renewalId: null,
      competingRenewalIds: [],
      state: "unlinked",
      reasons: [],
      priceReview: false,
    };
    const { rerender } = renderDrawer(resultWithMatches(
      [existing, candidate],
      [linked("txn-existing"), unlinked],
    ));

    searchFor("Candidate");
    const checkbox = document.body.querySelector<HTMLInputElement>('.renewal-ledger-row input[type="checkbox"]');
    act(() => checkbox?.click());

    rerender(resultWithMatches(
      [existing, candidate, concurrent],
      [linked("txn-existing"), unlinked, linked("txn-concurrent")],
    ));

    expect(document.body.textContent).toContain("Ledger links changed while this drawer was open");
    const saveButton = document.body.querySelector<HTMLButtonElement>(
      ".renewal-ledger-drawer__footer button:last-child"
    );
    expect(saveButton?.disabled).toBe(true);
    act(() => saveButton?.click());
    expect(applyRenewalLedgerSelection).not.toHaveBeenCalled();
  });

  it("retains the selected charge and offers a clear retry after save failure", async () => {
    applyRenewalLedgerSelection.mockRejectedValueOnce(new Error("native storage failure"));
    renderDrawer(resultFor({ id: "txn-retry", date: "2026-07-15", amount: 20, merchantName: "Retry Co" }));

    searchFor("Retry");
    const checkbox = document.body.querySelector<HTMLInputElement>('input[type="checkbox"]');
    act(() => checkbox?.click());
    await act(async () => clickButton("Link 1 Charge & Turn On Tracking"));

    expect(checkbox?.checked).toBe(true);
    expect(document.body.textContent).toContain("Your selections are preserved; try again.");
    expect(document.body.textContent).toContain("Try Saving Again");
    expect(document.body.textContent).not.toContain("native storage failure");
  });
});

describe("RenewalLedgerLinkDrawer future matching", () => {
  it("defaults the tracking toggle on for a new relationship with honest copy", () => {
    renderDrawer(resultFor({ id: "txn-new", date: "2026-07-15", amount: 20, merchantName: "Stream Co" }));

    const toggle = document.body.querySelector<HTMLInputElement>('.renewal-ledger-future input[type="checkbox"]');
    expect(toggle?.checked).toBe(true);
    expect(document.body.textContent).toContain("Automatically link future charges");
    expect(document.body.textContent).toContain("Same merchant, payment source, and billing pattern.");
  });

  it("saves this-charge-only when the toggle is cleared", async () => {
    renderDrawer(resultFor({ id: "txn-only", date: "2026-07-15", amount: 20, merchantName: "Stream Co" }));

    searchFor("Stream");
    const checkbox = document.body.querySelector<HTMLInputElement>('.renewal-ledger-row input[type="checkbox"]');
    act(() => checkbox?.click());
    const toggle = document.body.querySelector<HTMLInputElement>('.renewal-ledger-future input[type="checkbox"]');
    act(() => toggle?.click());
    expect(document.body.textContent).toContain("New charges will only be suggested for your review.");
    await act(async () => clickButton("Save Changes"));

    expect(applyRenewalLedgerSelection).toHaveBeenCalledWith(expect.objectContaining({
      approveFutureMatching: false,
    }));
  });

  it("saves exact links while keeping an unsafe automatic rule off", async () => {
    const transaction = { id: "txn-source-mismatch", date: "2026-07-15", amount: 20, merchantName: "Planet Fitness", linkedCardId: "card-2" };
    const match: RenewalLedgerTransactionMatch = {
      transactionId: "txn-source-mismatch",
      renewalId: "renewal-target",
      competingRenewalIds: [],
      state: "linked",
      reasons: ["explicitly_confirmed"],
      priceReview: false,
    };
    const links = emptyLinks();
    links.store.byRenewalId["renewal-target"] = {
      renewalId: "renewal-target",
      mode: "manual_only",
      futureMatchingApproved: false,
      merchantKeys: ["planet_fitness"],
      merchantEntityIds: [],
      cadence: { interval: 1, intervalUnit: "months", anchorDate: "2026-07-15", dayWindow: 3 },
      amountPolicy: { expectedCycleCents: 2000, behavior: "fixed", toleranceCents: 300 },
      anchors: [],
      exclusions: [],
      priceReviewDismissals: [],
      provenance: "manual",
      createdAt: "2026-07-15T12:00:00.000Z",
      updatedAt: "2026-07-15T12:00:00.000Z",
    };
    renderDrawer(resultWithMatches([transaction], [match]), { links });

    const toggle = document.body.querySelector<HTMLInputElement>('.renewal-ledger-future input[type="checkbox"]');
    expect(toggle?.checked).toBe(false);
    act(() => toggle?.click());

    expect(toggle?.checked).toBe(false);
    expect(toggle?.getAttribute("role")).toBe("switch");
    expect(document.body.textContent).toContain("The selected charges and this expense do not share one payment source.");
    expect(document.body.textContent).toContain("Save Exact Links");
    expect(document.body.textContent).not.toContain("Future matching charges will link automatically");
    const saveButton = Array.from(document.body.querySelectorAll<HTMLButtonElement>("button"))
      .find((button) => button.textContent?.includes("Save Exact Links"));
    expect(saveButton?.disabled).toBe(false);

    await act(async () => saveButton?.click());
    expect(applyRenewalLedgerSelection).toHaveBeenCalledWith(expect.objectContaining({
      approveFutureMatching: false,
      selectedIds: new Set(["txn-source-mismatch"]),
    }));
  });

  it("replaces every control with an unavailable notice when the store cannot be trusted", () => {
    renderDrawer(resultFor({ id: "txn-unhealthy", date: "2026-07-15", amount: 20, merchantName: "Stream Co" }), {
      storeHealthy: false,
    });

    expect(document.body.textContent).toContain("Ledger Tracking Controls Are Unavailable");
    expect(document.body.querySelector('input[type="search"]')).toBeNull();
    expect(document.body.querySelector('.renewal-ledger-future')).toBeNull();
  });
});
