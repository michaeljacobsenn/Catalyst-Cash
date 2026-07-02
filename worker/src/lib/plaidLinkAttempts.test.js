import { describe, expect, it } from "vitest";
import {
  deleteExpiredPlaidLinkAttempts,
  isPlaidLinkAttemptExpired,
  resolvePlaidLinkAttemptReadState,
} from "./plaidLinkAttempts.js";

const NOW = new Date("2026-07-02T12:00:00Z");

function sqlTs(offsetMs) {
  return new Date(NOW.getTime() + offsetMs).toISOString().slice(0, 19).replace("T", " ");
}

function attempt(overrides = {}) {
  return {
    userId: "user-1",
    linkAttemptId: "attempt-1",
    status: "started",
    mode: "new",
    replaceItemId: null,
    itemId: null,
    updatedAt: sqlTs(-5_000),
    expiresAt: sqlTs(9 * 60_000),
    lastErrorCode: null,
    ...overrides,
  };
}

describe("isPlaidLinkAttemptExpired", () => {
  it("is false before the TTL and true after", () => {
    expect(isPlaidLinkAttemptExpired(attempt(), NOW)).toBe(false);
    expect(isPlaidLinkAttemptExpired(attempt({ expiresAt: sqlTs(-1_000) }), NOW)).toBe(true);
  });

  it("treats missing or unparseable expiry as not expired", () => {
    expect(isPlaidLinkAttemptExpired(attempt({ expiresAt: null }), NOW)).toBe(false);
    expect(isPlaidLinkAttemptExpired(attempt({ expiresAt: "garbage" }), NOW)).toBe(false);
    expect(isPlaidLinkAttemptExpired(null, NOW)).toBe(false);
  });
});

describe("resolvePlaidLinkAttemptReadState expiry semantics", () => {
  it("keeps completed attempts idempotently readable even past expiry", () => {
    const state = resolvePlaidLinkAttemptReadState(
      attempt({ status: "completed", itemId: "item-1", expiresAt: sqlTs(-60_000) }),
      NOW
    );
    expect(state).toEqual({ state: "completed", itemId: "item-1" });
  });

  it("reports expired for any non-completed status past the TTL", () => {
    for (const status of ["started", "exchanging", "failed"]) {
      const state = resolvePlaidLinkAttemptReadState(
        attempt({ status, expiresAt: sqlTs(-1_000), updatedAt: sqlTs(-2_000) }),
        NOW
      );
      expect(state).toEqual({ state: "expired" });
    }
  });

  it("keeps the fresh in-progress and failed-recently windows below the TTL", () => {
    expect(
      resolvePlaidLinkAttemptReadState(attempt({ status: "exchanging" }), NOW)
    ).toMatchObject({ state: "in_progress" });
    expect(
      resolvePlaidLinkAttemptReadState(attempt({ status: "failed", lastErrorCode: "boom" }), NOW)
    ).toMatchObject({ state: "failed_recently", lastErrorCode: "boom" });
    expect(
      resolvePlaidLinkAttemptReadState(
        attempt({ status: "exchanging", updatedAt: sqlTs(-3 * 60_000) }),
        NOW
      )
    ).toEqual({ state: "claimable" });
  });

  it("reports absent for missing attempts", () => {
    expect(resolvePlaidLinkAttemptReadState(null, NOW)).toEqual({ state: "absent" });
  });
});

describe("deleteExpiredPlaidLinkAttempts", () => {
  it("scopes the purge to the user and spares completed rows", async () => {
    const calls = [];
    const db = {
      prepare(sql) {
        return {
          bind(...params) {
            calls.push({ sql, params });
            return { run: async () => ({}) };
          },
        };
      },
    };

    await deleteExpiredPlaidLinkAttempts(db, "user-1", NOW);

    expect(calls).toHaveLength(1);
    expect(calls[0].sql).toContain("DELETE FROM plaid_link_attempts");
    expect(calls[0].sql).toContain("status != 'completed'");
    expect(calls[0].sql).toContain("expires_at <= ?");
    expect(calls[0].params).toEqual(["user-1", sqlTs(0)]);
  });

  it("no-ops without a db or user", async () => {
    await expect(deleteExpiredPlaidLinkAttempts(null, "user-1", NOW)).resolves.toBeUndefined();
    await expect(deleteExpiredPlaidLinkAttempts({}, "", NOW)).resolves.toBeUndefined();
  });
});
