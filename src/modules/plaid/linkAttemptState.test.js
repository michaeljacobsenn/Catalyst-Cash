import { beforeEach, describe, expect, it, vi } from "vitest";

const { dbStore } = vi.hoisted(() => ({
  dbStore: new Map(),
}));

vi.mock("../utils.js", () => ({
  db: {
    get: vi.fn(async (key) => (dbStore.has(key) ? dbStore.get(key) : null)),
    set: vi.fn(async (key, value) => {
      dbStore.set(key, value);
    }),
    del: vi.fn(async (key) => {
      dbStore.delete(key);
    }),
  },
}));

import {
  PLAID_LINK_ATTEMPT_NEW_TTL_MS,
  PLAID_LINK_ATTEMPT_OAUTH_RESUME_WINDOW_MS,
  PLAID_LINK_ATTEMPT_RECONNECT_TTL_MS,
  clearPlaidLinkAttempt,
  loadPlaidLinkAttempt,
  resolvePlaidLinkAttemptFreshness,
  savePlaidLinkAttempt,
  updatePlaidLinkAttempt,
} from "./linkAttemptState.js";

const NOW = 1_800_000_000_000;

function record(overrides = {}) {
  return {
    linkAttemptId: "attempt-1",
    linkToken: "link-token-1",
    mode: "new",
    replaceItemId: null,
    surface: "plaid_link",
    phase: "started",
    createdAt: NOW - 60_000,
    ...overrides,
  };
}

beforeEach(() => {
  dbStore.clear();
});

describe("linkAttemptState persistence", () => {
  it("round-trips a normalized record", async () => {
    await savePlaidLinkAttempt(record({ institutionName: " Chase ", pendingRedirectUri: "" }));
    const loaded = await loadPlaidLinkAttempt();
    expect(loaded).toMatchObject({
      linkAttemptId: "attempt-1",
      linkToken: "link-token-1",
      mode: "new",
      institutionName: "Chase",
      pendingRedirectUri: null,
      phase: "started",
    });
  });

  it("rejects records missing the attempt id, token, or timestamp", async () => {
    expect(await savePlaidLinkAttempt(record({ linkAttemptId: "" }))).toBeNull();
    expect(await savePlaidLinkAttempt(record({ linkToken: "" }))).toBeNull();
    expect(await savePlaidLinkAttempt(record({ createdAt: NaN }))).toBeNull();
    expect(await loadPlaidLinkAttempt()).toBeNull();
  });

  it("updates merge into the existing record and clear removes it", async () => {
    await savePlaidLinkAttempt(record());
    await updatePlaidLinkAttempt({ phase: "oauth_pending", oauthStartedAt: NOW - 10_000 });
    expect(await loadPlaidLinkAttempt()).toMatchObject({
      phase: "oauth_pending",
      oauthStartedAt: NOW - 10_000,
    });
    await clearPlaidLinkAttempt();
    expect(await loadPlaidLinkAttempt()).toBeNull();
  });

  it("update is a no-op without an existing record", async () => {
    expect(await updatePlaidLinkAttempt({ phase: "oauth_pending" })).toBeNull();
    expect(await loadPlaidLinkAttempt()).toBeNull();
  });
});

describe("resolvePlaidLinkAttemptFreshness", () => {
  it("is resumable only inside the OAuth resume window", () => {
    const resumable = record({ phase: "oauth_pending", oauthStartedAt: NOW - 60_000 });
    expect(resolvePlaidLinkAttemptFreshness(resumable, NOW)).toBe("resumable");

    const lapsed = record({
      phase: "oauth_pending",
      oauthStartedAt: NOW - PLAID_LINK_ATTEMPT_OAUTH_RESUME_WINDOW_MS,
    });
    expect(resolvePlaidLinkAttemptFreshness(lapsed, NOW)).toBe("retryable");
  });

  it("never resumes an attempt whose OAuth handoff was not reached", () => {
    expect(resolvePlaidLinkAttemptFreshness(record(), NOW)).toBe("retryable");
    expect(
      resolvePlaidLinkAttemptFreshness(record({ phase: "oauth_pending", oauthStartedAt: null }), NOW)
    ).toBe("retryable");
  });

  it("expires new attempts at the 4h hard TTL and reconnects at the update-mode TTL", () => {
    expect(
      resolvePlaidLinkAttemptFreshness(
        record({ createdAt: NOW - PLAID_LINK_ATTEMPT_NEW_TTL_MS }),
        NOW
      )
    ).toBe("expired");
    expect(
      resolvePlaidLinkAttemptFreshness(
        record({
          mode: "reconnect",
          replaceItemId: "item-1",
          createdAt: NOW - PLAID_LINK_ATTEMPT_RECONNECT_TTL_MS,
        }),
        NOW
      )
    ).toBe("expired");
    // The reconnect TTL is deliberately far shorter than the new-link TTL.
    expect(
      resolvePlaidLinkAttemptFreshness(
        record({
          mode: "reconnect",
          replaceItemId: "item-1",
          createdAt: NOW - PLAID_LINK_ATTEMPT_RECONNECT_TTL_MS + 60_000,
        }),
        NOW
      )
    ).toBe("retryable");
  });

  it("treats malformed records as expired", () => {
    expect(resolvePlaidLinkAttemptFreshness(null, NOW)).toBe("expired");
    expect(resolvePlaidLinkAttemptFreshness({ linkAttemptId: "x" }, NOW)).toBe("expired");
  });
});
