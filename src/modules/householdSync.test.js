import { describe, expect, it, vi, beforeEach } from "vitest";

const { dbStore } = vi.hoisted(() => ({
  dbStore: new Map(),
}));

vi.mock("./utils.js", () => ({
  db: {
    get: vi.fn(async (key) => (dbStore.has(key) ? dbStore.get(key) : null)),
    set: vi.fn(async (key, value) => {
      dbStore.set(key, value);
    }),
    del: vi.fn(async (key) => {
      dbStore.delete(key);
    }),
    keys: vi.fn(async () => Array.from(dbStore.keys())),
  },
}));

vi.mock("./appErrors.js", () => ({
  normalizeAppError: (error) => ({ rawMessage: String(error?.message || error || ""), kind: "unknown", userMessage: "error" }),
}));

vi.mock("./backendUrl.js", () => ({
  getBackendUrl: () => "https://example.test",
}));

vi.mock("./crypto.js", () => ({
  decrypt: vi.fn(),
  encrypt: vi.fn(),
}));

vi.mock("./identitySession.js", () => ({
  buildIdentityHeaders: vi.fn(async (headers = {}) => headers),
}));

vi.mock("./logger.js", () => ({
  log: {
    error: vi.fn(),
  },
}));

vi.mock("./securityKeys.js", () => ({
  isSecuritySensitiveKey: (key) => key === "require-auth" || key === "subscription-state" || key === "plaid-connections",
  sanitizePlaidForBackup: (value) => value,
}));

import { mergeHouseholdState } from "./householdSync.js";

describe("mergeHouseholdState", () => {
  beforeEach(() => {
    dbStore.clear();
  });

  it("records conflict metadata when a newer remote payload overwrites differing local state", async () => {
    dbStore.set("household-last-sync-ts", 100);
    dbStore.set("household-sync-version", 1);
    dbStore.set("financial-config", { paycheckStandard: 4900 });

    const result = await mergeHouseholdState(
      {
        data: {
          "financial-config": { paycheckStandard: 5100 },
        },
        timestamp: 200,
      },
      2
    );

    expect(result).toMatchObject({
      merged: true,
      conflict: true,
      overwrittenKeys: ["financial-config"],
    });
    expect(dbStore.get("financial-config")).toEqual({ paycheckStandard: 5100 });
    expect(dbStore.get("household-last-conflict")).toMatchObject({
      remoteVersion: 2,
      localVersion: 1,
      overwrittenKeys: ["financial-config"],
    });
  });

  it("round-trips learned categorization preferences and aggregate measurements", async () => {
    dbStore.set("household-last-sync-ts", 100);
    dbStore.set("household-sync-version", 1);

    const result = await mergeHouseholdState(
      {
        data: {
          "merchant-category-rules": [
            { id: "rule_1", pattern: "corner market", matchMode: "contains", category: "groceries", _categoryUserSet: true },
          ],
          "merchant-category-map": { "corner market": "groceries" },
          "categorization-quality-metrics": {
            version: 1,
            counts: { kept: 7, corrected: 2, unassigned: 1 },
            total: 10,
            hitRate: 0.7,
          },
        },
        timestamp: 200,
      },
      2
    );

    expect(result).toMatchObject({ merged: true, conflict: true });
    expect(dbStore.get("merchant-category-rules")).toEqual([
      expect.objectContaining({ pattern: "corner market", category: "groceries" }),
    ]);
    expect(dbStore.get("merchant-category-map")).toEqual({ "corner market": "groceries" });
    expect(dbStore.get("categorization-quality-metrics")).toMatchObject({
      counts: { kept: 7, corrected: 2, unassigned: 1 },
      hitRate: 0.7,
    });
  });

  it("ignores older remote state", async () => {
    dbStore.set("household-last-sync-ts", 200);
    dbStore.set("household-sync-version", 3);
    dbStore.set("financial-config", { paycheckStandard: 5100 });

    const result = await mergeHouseholdState(
      {
        data: {
          "financial-config": { paycheckStandard: 4900 },
        },
        timestamp: 100,
      },
      2
    );

    expect(result).toEqual({
      merged: false,
      conflict: false,
      overwrittenKeys: [],
    });
    expect(dbStore.get("financial-config")).toEqual({ paycheckStandard: 5100 });
  });

  it("clears stale conflict state after a later clean merge", async () => {
    dbStore.set("household-last-sync-ts", 100);
    dbStore.set("household-sync-version", 1);
    dbStore.set("household-last-conflict", {
      remoteVersion: 1,
      localVersion: 0,
      overwrittenKeys: ["financial-config"],
    });
    dbStore.set("financial-config", { paycheckStandard: 4900 });

    const result = await mergeHouseholdState(
      {
        data: {
          "financial-config": { paycheckStandard: 5100 },
        },
        timestamp: 200,
      },
      2
    );

    expect(result).toMatchObject({
      merged: true,
      conflict: true,
    });

    dbStore.set("household-last-sync-ts", 200);
    dbStore.set("household-sync-version", 2);

    const cleanResult = await mergeHouseholdState(
      {
        data: {
          "financial-config": { paycheckStandard: 5100 },
        },
        timestamp: 300,
      },
      3
    );

    expect(cleanResult).toEqual({
      merged: true,
      conflict: false,
      overwrittenKeys: [],
    });
    expect(dbStore.has("household-last-conflict")).toBe(false);
  });

  it("round-trips renewal identity and spend-history fields through household sync", async () => {
    dbStore.set("household-last-sync-ts", 100);
    dbStore.set("household-sync-version", 1);
    const renewal = {
      id: "renewal-cloud-plan",
      name: "Cloud Plan",
      amount: 20,
      interval: 1,
      intervalUnit: "months",
      startedAt: "2024-03-01",
      priceHistory: [{ amount: 10, effectiveAt: "2024-03-01", source: "manual" }],
    };

    await mergeHouseholdState(
      { data: { renewals: [renewal] }, timestamp: 200 },
      2
    );

    expect(dbStore.get("renewals")).toEqual([renewal]);
  });

  it("does not let household pull overwrite personal renewal Ledger relationships", async () => {
    const localRelationships = {
      schemaVersion: 1,
      matcherVersion: 1,
      byRenewalId: { local: { renewalId: "local" } },
      updatedAt: "2026-07-17T12:00:00Z",
    };
    dbStore.set("household-last-sync-ts", 100);
    dbStore.set("household-sync-version", 1);
    dbStore.set("renewal-ledger-links-v1", localRelationships);

    const result = await mergeHouseholdState({
      data: {
        "renewal-ledger-links-v1": {
          schemaVersion: 1,
          matcherVersion: 1,
          byRenewalId: { remote: { renewalId: "remote" } },
          updatedAt: "2026-07-17T13:00:00Z",
        },
      },
      timestamp: 200,
    }, 2);

    expect(result.overwrittenKeys).not.toContain("renewal-ledger-links-v1");
    expect(dbStore.get("renewal-ledger-links-v1")).toEqual(localRelationships);
  });

  it("does not restore tombstoned Plaid portfolio records from household sync", async () => {
    dbStore.set("household-last-sync-ts", 100);
    dbStore.set("household-sync-version", 1);
    dbStore.set("plaid-disconnected-item-ids", ["conn_deleted"]);
    dbStore.set("card-portfolio", []);
    dbStore.set("bank-accounts", []);
    dbStore.set("plaid-connections-sanitized", [{ id: "conn_deleted", institutionName: "Old Bank" }]);

    const result = await mergeHouseholdState(
      {
        data: {
          "plaid-disconnected-item-ids": ["conn_deleted"],
          "plaid-connections-sanitized": [{ id: "conn_deleted", institutionName: "Old Bank" }],
          "financial-config": {
            nonCardDebts: [
              { id: "plaid_debt", name: "Old Plaid Student Loan", balance: 12000, _plaidConnectionId: "conn_deleted" },
              { id: "manual_debt", name: "Manual Personal Loan", balance: 2500 },
            ],
          },
          "card-portfolio": [
            { id: "plaid_card", name: "Old Plaid Card", _plaidConnectionId: "conn_deleted" },
            { id: "manual_card", name: "Manual Card" },
            {
              id: "plaid_kept",
              name: "Kept Manual Card",
              _plaidManualFallback: true,
              _plaidDetachedReason: "user_keep_manual",
            },
          ],
          "bank-accounts": [
            { id: "plaid_bank", name: "Old Plaid Checking", _plaidConnectionId: "conn_deleted" },
            { id: "manual_bank", name: "Manual Checking" },
          ],
        },
        timestamp: 200,
      },
      2
    );

    expect(result).toMatchObject({
      merged: true,
      conflict: true,
    });
    expect(dbStore.get("card-portfolio")).toEqual([
      {
        id: "manual_card",
        name: "Manual Card",
        annualFeeSource: "legacy_unknown",
        annualFeeCurrencyCode: null,
        annualFeeRecordBinding: null,
      },
      {
        id: "plaid_kept",
        name: "Kept Manual Card",
        _plaidManualFallback: true,
        _plaidDetachedReason: "user_keep_manual",
        annualFeeSource: "legacy_unknown",
        annualFeeCurrencyCode: null,
        annualFeeRecordBinding: null,
      },
    ]);
    expect(dbStore.get("bank-accounts")).toEqual([{ id: "manual_bank", name: "Manual Checking" }]);
    expect(dbStore.get("financial-config")).toMatchObject({
      nonCardDebts: [{ id: "manual_debt", name: "Manual Personal Loan", balance: 2500 }],
    });
    expect(dbStore.has("plaid-connections-sanitized")).toBe(false);
  });

  it("merges local reward-rate overrides through household card portfolios", async () => {
    dbStore.set("household-last-sync-ts", 100);
    dbStore.set("household-sync-version", 1);
    dbStore.set("card-portfolio", []);

    const result = await mergeHouseholdState(
      {
        data: {
          "card-portfolio": [
            { id: "card-1", name: "Chase Freedom Unlimited", annualFee: 95, rewardRateOverrides: { dining: 4.5 } },
          ],
        },
        timestamp: 200,
      },
      2
    );

    expect(result).toMatchObject({ merged: true, conflict: true, overwrittenKeys: ["card-portfolio"] });
    expect(dbStore.get("card-portfolio")).toEqual([
      expect.objectContaining({
        id: "card-1",
        annualFee: 95,
        annualFeeSource: "legacy_unknown",
        annualFeeCurrencyCode: null,
        annualFeeRecordBinding: null,
        rewardRateOverrides: { dining: 4.5 },
      }),
    ]);
  });

  it("round-trips loyalty balances through household sync state", async () => {
    dbStore.set("household-last-sync-ts", 100);
    dbStore.set("household-sync-version", 1);

    const programs = [{
      id: "loyalty-1",
      catalogId: "marriott-bonvoy",
      name: "Marriott Bonvoy",
      type: "hotel",
      balance: 48000,
      expirationMode: "none",
      status: "active",
    }];
    const result = await mergeHouseholdState(
      { data: { "loyalty-programs": programs }, timestamp: 200 },
      2
    );

    expect(result).toMatchObject({ merged: true, conflict: true, overwrittenKeys: ["loyalty-programs"] });
    expect(dbStore.get("loyalty-programs")).toEqual(programs);
  });

  it("does not merge security-sensitive keys from household sync", async () => {
    dbStore.set("household-last-sync-ts", 100);
    dbStore.set("household-sync-version", 1);
    dbStore.set("require-auth", true);
    dbStore.set("subscription-state", { tier: "free" });

    const result = await mergeHouseholdState(
      {
        data: {
          "financial-config": { paycheckStandard: 5100 },
          "require-auth": false,
          "subscription-state": { tier: "pro" },
          "plaid-connections": [{ accessToken: "remote-token" }],
        },
        timestamp: 200,
      },
      2
    );

    expect(result).toMatchObject({
      merged: true,
      conflict: true,
      overwrittenKeys: ["financial-config"],
    });
    expect(dbStore.get("financial-config")).toEqual({ paycheckStandard: 5100 });
    expect(dbStore.get("require-auth")).toBe(true);
    expect(dbStore.get("subscription-state")).toEqual({ tier: "free" });
    expect(dbStore.has("plaid-connections")).toBe(false);
  });
});
