import { beforeEach, describe, expect, it, vi } from "vitest";

const { dbStore } = vi.hoisted(() => ({
  dbStore: new Map(),
}));

vi.mock("./utils.js", () => ({
  db: {
    get: vi.fn(async key => (dbStore.has(key) ? dbStore.get(key) : null)),
    set: vi.fn(async (key, value) => {
      dbStore.set(key, value);
    }),
  },
}));

import {
  DELETED_RENEWAL_INTENTS_STORAGE_KEY,
  DELETED_RENEWAL_KEYS_STORAGE_KEY,
  clearDeletedRenewal,
  filterDeletedRenewals,
  getDeletedRenewalIntents,
  getDeletedRenewalKeys,
  recordDeletedRenewal,
} from "./renewalTombstones.js";
import { reconcilePortfolioRenewalsWithTombstones } from "./renewalTombstoneReconciliation.js";

describe("renewal tombstones", () => {
  beforeEach(() => {
    dbStore.clear();
  });

  it("filters a restored deleted renewal even when the restored row has a different id", async () => {
    await recordDeletedRenewal({
      id: "manual-google-ai-pro",
      name: "Google AI Pro",
      amount: 20,
      interval: 1,
      intervalUnit: "months",
      nextDue: "2026-05-22",
      chargedTo: "Ally->Delta Biz Gold",
    });

    const deletedKeys = await getDeletedRenewalKeys();
    const restoredRenewals = [
      {
        id: "tracked-google-ai-pro",
        name: "Google AI Pro",
        amount: 20,
        interval: 1,
        intervalUnit: "months",
        nextDue: "2026-06-22",
        chargedTo: "Delta Biz Gold",
      },
      {
        id: "icloud-plus",
        name: "iCloud+",
        amount: 2.99,
        interval: 1,
        intervalUnit: "months",
        nextDue: "2026-05-22",
      },
    ];

    expect(filterDeletedRenewals(restoredRenewals, deletedKeys).map(renewal => renewal.id)).toEqual(["icloud-plus"]);
    expect(dbStore.get(DELETED_RENEWAL_KEYS_STORAGE_KEY).some(key => key.includes("google ai pro"))).toBe(true);
  });

  it("stores and clears deletion intent beside tombstone keys", async () => {
    const renewal = {
      id: "manual-hulu",
      name: "Hulu",
      amount: 18.99,
      interval: 1,
      intervalUnit: "months",
      nextDue: "2026-05-14",
    };

    await recordDeletedRenewal(renewal, { intent: "cancelled" });

    const intents = await getDeletedRenewalIntents();
    expect(await getDeletedRenewalKeys()).toContain("id:manual-hulu");
    expect([...intents.values()]).toContain("cancelled");
    expect(Object.values(dbStore.get(DELETED_RENEWAL_INTENTS_STORAGE_KEY))).toContain("cancelled");

    await clearDeletedRenewal(renewal);

    expect(await getDeletedRenewalKeys()).toEqual(new Set());
    expect(await getDeletedRenewalIntents()).toEqual(new Map());
  });

  it("clears date-specific cancellation markers when a restored renewal gets a new due date", async () => {
    const cancelled = {
      name: "ChatGPT",
      amount: 21.76,
      interval: 1,
      intervalUnit: "months",
      nextDue: "2026-07-22",
      chargedTo: "American Express Blue Biz Plus",
    };
    await recordDeletedRenewal(cancelled, { intent: "cancelled" });

    await clearDeletedRenewal({
      ...cancelled,
      id: "cancelled-tombstone-chatgpt-2176",
      nextDue: "2026-07-13",
    });

    expect(await getDeletedRenewalKeys()).toEqual(new Set());
    expect(await getDeletedRenewalIntents()).toEqual(new Map());
  });

  it("keeps cancelled renewals in inactive history while suppressing active duplicates", async () => {
    const cancelled = {
      id: "cancelled-hulu",
      name: "Hulu",
      amount: 18.99,
      interval: 1,
      intervalUnit: "months",
      nextDue: "2026-07-14",
      status: "cancelled",
      isCancelled: true,
    };
    await recordDeletedRenewal(cancelled, { intent: "cancelled" });

    const reconciled = reconcilePortfolioRenewalsWithTombstones(
      [cancelled, { ...cancelled, id: "plaid-hulu", status: "active", isCancelled: false }],
      await getDeletedRenewalKeys(),
      await getDeletedRenewalIntents(),
      "2026-07-13"
    );

    expect(reconciled).toEqual([cancelled]);
  });

  it("recovers a previously hidden cancelled renewal from validated tombstone metadata", () => {
    const keys = new Set([
      "merchant:chatgpt|amount:2176",
      "merchant:chatgpt|amount:2176|cadence:1:months",
      "merchant:chatgpt|amount:2176|day:22",
      "merchant:chatgpt|amount:2176|pay:american express blue biz plus",
    ]);
    const intents = new Map([...keys].map((key) => [key, "cancelled"]));

    expect(reconcilePortfolioRenewalsWithTombstones([], keys, intents, "2026-07-13")).toEqual([
      expect.objectContaining({
        name: "ChatGPT",
        amount: 21.76,
        interval: 1,
        intervalUnit: "months",
        nextDue: "2026-07-22",
        chargedTo: "American Express Blue Biz Plus",
        status: "cancelled",
        isCancelled: true,
      }),
    ]);
  });
});
