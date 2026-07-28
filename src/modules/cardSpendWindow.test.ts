import { describe, it, expect } from "vitest";
import {
  hasCurrentTransactionFeed,
  hasTransactionFeed,
  summarizeCardSpend,
} from "./cardSpendWindow.js";

import type { Card } from "../types/index.js";
import type { TransactionRecord } from "./tabs/transactionFeed/types";

const TODAY = "2026-07-24";

const card = (overrides: Partial<Card>): Card => ({ id: "card_1", name: "Card", ...overrides }) as Card;
const txn = (overrides: Partial<TransactionRecord>): TransactionRecord =>
  ({ date: TODAY, amount: 10, ...overrides }) as TransactionRecord;

describe("summarizeCardSpend", () => {
  it("totals in-window debits per card and tracks the last use", () => {
    const rollup = summarizeCardSpend(
      [
        txn({ date: "2026-07-20", amount: 64.2, linkedCardId: "a" }),
        txn({ date: "2026-07-02", amount: 35.8, linkedCardId: "a" }),
      ],
      TODAY,
      [card({ id: "a", _plaidAccountId: "acct" })]
    );

    expect(rollup.get("a")).toEqual({ spend: 100, count: 2, lastUsedDate: "2026-07-20" });
  });

  it("excludes refunds so a credit cannot read as use", () => {
    const rollup = summarizeCardSpend(
      [
        txn({ date: "2026-07-20", amount: 50, linkedCardId: "a" }),
        txn({ date: "2026-07-21", amount: 500, isCredit: true, linkedCardId: "a" }),
      ],
      TODAY,
      [card({ id: "a", _plaidAccountId: "acct" })]
    );

    expect(rollup.get("a")?.spend).toBe(50);
    expect(rollup.get("a")?.count).toBe(1);
    expect(rollup.get("a")?.lastUsedDate).toBe("2026-07-20");
  });

  it("ignores activity outside the 90-day window", () => {
    const rollup = summarizeCardSpend(
      [txn({ date: "2026-01-05", amount: 500, linkedCardId: "a" })],
      TODAY,
      [card({ id: "a", _plaidAccountId: "acct" })],
      { observedAt: "2026-07-24T08:00:00.000Z" }
    );

    // Present but zeroed: the card has a feed, so zero spend is a real observation.
    expect(rollup.get("a")).toEqual({ spend: 0, count: 0, lastUsedDate: null });
  });

  it("seeds zero only for cards whose spend is observable", () => {
    const rollup = summarizeCardSpend(
      [txn({ date: "2026-07-20", amount: 25, linkedCardId: "linked" })],
      TODAY,
      [
        card({ id: "linked", _plaidAccountId: "acct" }),
        card({ id: "alsoLinked", _plaidConnectionId: "conn" }),
        // Manual card with no feed: absence of transactions proves nothing.
        card({ id: "manual" }),
      ],
      { observedAt: "2026-07-24T08:00:00.000Z" }
    );

    expect(rollup.get("linked")?.spend).toBe(25);
    expect(rollup.get("alsoLinked")).toEqual({ spend: 0, count: 0, lastUsedDate: null });
    expect(rollup.has("manual")).toBe(false);
  });

  it("treats a manual card with past attribution as observable", () => {
    // Out-of-window attribution still proves the ledger sees this card.
    const rollup = summarizeCardSpend(
      [txn({ date: "2026-01-01", amount: 80, linkedCardId: "manual" })],
      TODAY,
      [card({ id: "manual" })],
      { observedAt: "2026-07-24T08:00:00.000Z" }
    );

    expect(rollup.get("manual")).toEqual({ spend: 0, count: 0, lastUsedDate: null });
  });

  it("returns nothing when there is no successful ledger observation", () => {
    const rollup = summarizeCardSpend([], TODAY, [card({ id: "a", _plaidAccountId: "acct" })]);
    expect(rollup.size).toBe(0);
  });

  it("treats a fresh successful empty ledger as observable zero for linked cards", () => {
    const rollup = summarizeCardSpend(
      [],
      TODAY,
      [
        card({ id: "linked", _plaidAccountId: "acct" }),
        card({ id: "manual" }),
      ],
      { observedAt: "2026-07-24T08:00:00.000Z" }
    );

    expect(rollup.get("linked")).toEqual({ spend: 0, count: 0, lastUsedDate: null });
    expect(rollup.has("manual")).toBe(false);
  });

  it("does not infer zero from a stale or reconnecting feed", () => {
    const stale = summarizeCardSpend(
      [],
      TODAY,
      [card({ id: "stale", _plaidConnectionId: "conn-stale" })],
      { observedAt: "2026-07-10T08:00:00.000Z" }
    );
    const reconnecting = summarizeCardSpend(
      [],
      TODAY,
      [card({ id: "reconnect", _plaidConnectionId: "conn-reconnect" })],
      {
        observedAt: "2026-07-24T08:00:00.000Z",
        reconnectConnectionIds: new Set(["conn-reconnect"]),
      }
    );

    expect(stale.has("stale")).toBe(false);
    expect(reconnecting.has("reconnect")).toBe(false);
  });

  it("skips transactions with no card attribution or an unusable date", () => {
    const rollup = summarizeCardSpend(
      [
        txn({ date: "2026-07-20", amount: 25 }),
        txn({ date: "not-a-date", amount: 25, linkedCardId: "a" }),
      ],
      TODAY,
      [card({ id: "a", _plaidAccountId: "acct" })],
      { observedAt: "2026-07-24T08:00:00.000Z" }
    );

    expect(rollup.get("a")).toEqual({ spend: 0, count: 0, lastUsedDate: null });
  });
});

describe("hasTransactionFeed", () => {
  it("recognizes either Plaid linkage marker", () => {
    expect(hasTransactionFeed(card({ _plaidAccountId: "acct" }))).toBe(true);
    expect(hasTransactionFeed(card({ _plaidConnectionId: "conn" }))).toBe(true);
    expect(hasTransactionFeed(card({}))).toBe(false);
    expect(hasTransactionFeed(null)).toBe(false);
  });

  it("marks a linked feed unhealthy when its connection needs reconnection", () => {
    const linked = card({ _plaidConnectionId: "conn" });
    expect(hasCurrentTransactionFeed(linked, new Set())).toBe(true);
    expect(hasCurrentTransactionFeed(linked, new Set(["conn"]))).toBe(false);
    expect(hasCurrentTransactionFeed(card({}), new Set())).toBe(false);
  });
});
