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
});
