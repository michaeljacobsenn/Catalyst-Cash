import { beforeEach, describe, expect, it, vi } from "vitest";

const { dbStore, mocks } = vi.hoisted(() => ({
  dbStore: new Map(),
  mocks: {
    fetchLinkAttemptStatus: vi.fn(),
    isPlaidLinkFlowActive: vi.fn(() => false),
    resumePlaidLinkFlow: vi.fn(),
    syncServerPlaidItemInventory: vi.fn(async () => ({ connections: [] })),
    scheduleInitialPlaidConnectionSync: vi.fn(),
    consumePlaidOAuthRedirectUri: vi.fn(() => null),
    emitPlaidTelemetry: vi.fn(),
  },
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

vi.mock("./linkToken.js", () => ({
  fetchLinkAttemptStatus: mocks.fetchLinkAttemptStatus,
}));

vi.mock("./link.js", () => ({
  isPlaidLinkFlowActive: mocks.isPlaidLinkFlowActive,
  resumePlaidLinkFlow: mocks.resumePlaidLinkFlow,
}));

vi.mock("./linkRuntime.js", () => ({
  defaultPlaidLinkRuntime: {
    syncServerPlaidItemInventory: mocks.syncServerPlaidItemInventory,
    scheduleInitialPlaidConnectionSync: mocks.scheduleInitialPlaidConnectionSync,
  },
}));

vi.mock("./linkOAuth.js", () => ({
  PLAID_OAUTH_REDIRECT_EVENT: "catalyst-plaid-oauth-redirect",
  consumePlaidOAuthRedirectUri: mocks.consumePlaidOAuthRedirectUri,
  emitPlaidTelemetry: mocks.emitPlaidTelemetry,
}));

import { loadPlaidLinkAttempt, savePlaidLinkAttempt } from "./linkAttemptState.js";
import { maybeResumePersistedPlaidLinkAttempt } from "./linkResume.js";

function record(overrides = {}) {
  return {
    linkAttemptId: "attempt-1",
    linkToken: "link-token-1",
    mode: "new",
    surface: "plaid_link",
    institutionName: "Chase",
    phase: "oauth_pending",
    createdAt: Date.now() - 120_000,
    oauthStartedAt: Date.now() - 60_000,
    pendingRedirectUri: "https://catalystcash.app/plaid-oauth?oauth_state_id=abc",
    ...overrides,
  };
}

beforeEach(() => {
  dbStore.clear();
  vi.clearAllMocks();
  mocks.isPlaidLinkFlowActive.mockReturnValue(false);
  mocks.consumePlaidOAuthRedirectUri.mockReturnValue(null);
  mocks.fetchLinkAttemptStatus.mockResolvedValue({ state: "absent" });
});

describe("maybeResumePersistedPlaidLinkAttempt", () => {
  it("does nothing without a persisted record", async () => {
    await expect(maybeResumePersistedPlaidLinkAttempt()).resolves.toEqual({ outcome: "none" });
    expect(mocks.fetchLinkAttemptStatus).not.toHaveBeenCalled();
  });

  it("stays out of the way while a link flow is active", async () => {
    mocks.isPlaidLinkFlowActive.mockReturnValue(true);
    await savePlaidLinkAttempt(record());
    await expect(maybeResumePersistedPlaidLinkAttempt()).resolves.toEqual({ outcome: "busy" });
  });

  it("silently discards expired records without touching the worker", async () => {
    await savePlaidLinkAttempt(record({ createdAt: Date.now() - 5 * 60 * 60 * 1000 }));
    await expect(maybeResumePersistedPlaidLinkAttempt()).resolves.toEqual({ outcome: "discarded" });
    expect(await loadPlaidLinkAttempt()).toBeNull();
    expect(mocks.fetchLinkAttemptStatus).not.toHaveBeenCalled();
    expect(mocks.resumePlaidLinkFlow).not.toHaveBeenCalled();
  });

  it("reconciles a worker-completed attempt instead of reopening Link", async () => {
    await savePlaidLinkAttempt(record());
    mocks.fetchLinkAttemptStatus.mockResolvedValue({ state: "completed", itemId: "item-9" });
    const onReconciled = vi.fn();

    await expect(maybeResumePersistedPlaidLinkAttempt({ onReconciled })).resolves.toEqual({
      outcome: "reconciled",
      itemId: "item-9",
    });
    expect(await loadPlaidLinkAttempt()).toBeNull();
    expect(mocks.syncServerPlaidItemInventory).toHaveBeenCalledTimes(1);
    expect(mocks.scheduleInitialPlaidConnectionSync).toHaveBeenCalledWith("item-9");
    expect(onReconciled).toHaveBeenCalledWith("item-9");
    expect(mocks.resumePlaidLinkFlow).not.toHaveBeenCalled();
  });

  it("offers a user-confirmed resume when a redirect is pending, and resumes on accept", async () => {
    await savePlaidLinkAttempt(record());
    mocks.resumePlaidLinkFlow.mockResolvedValue({ id: "item-1" });
    const confirmResume = vi.fn(async () => true);

    const result = await maybeResumePersistedPlaidLinkAttempt({ confirmResume });

    expect(result.outcome).toBe("resumed");
    expect(confirmResume).toHaveBeenCalledTimes(1);
    expect(confirmResume.mock.calls[0][0]).toContain("Chase");
    expect(mocks.resumePlaidLinkFlow).toHaveBeenCalledWith(
      expect.objectContaining({ linkAttemptId: "attempt-1", linkToken: "link-token-1" }),
      "https://catalystcash.app/plaid-oauth?oauth_state_id=abc",
      expect.any(Object)
    );
  });

  it("clears the record when the user declines the resume", async () => {
    await savePlaidLinkAttempt(record());
    const confirmResume = vi.fn(async () => false);

    await expect(maybeResumePersistedPlaidLinkAttempt({ confirmResume })).resolves.toEqual({
      outcome: "declined",
    });
    expect(await loadPlaidLinkAttempt()).toBeNull();
    expect(mocks.resumePlaidLinkFlow).not.toHaveBeenCalled();
  });

  it("waits one grace pass for a missing redirect before offering a clean retry", async () => {
    vi.useFakeTimers();
    try {
      await savePlaidLinkAttempt(record({ pendingRedirectUri: null }));
      const onRepair = vi.fn();

      await expect(maybeResumePersistedPlaidLinkAttempt({ onRepair })).resolves.toEqual({
        outcome: "waiting_redirect",
      });
      expect(await loadPlaidLinkAttempt()).not.toBeNull();
      expect(onRepair).not.toHaveBeenCalled();

      await vi.runAllTimersAsync();

      expect(onRepair).toHaveBeenCalledWith(expect.objectContaining({ cleanRetry: true }));
      expect(await loadPlaidLinkAttempt()).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("offers a clean retry when OAuth never started", async () => {
    await savePlaidLinkAttempt(record({ phase: "started", oauthStartedAt: null, pendingRedirectUri: null }));
    const onRepair = vi.fn();

    await expect(maybeResumePersistedPlaidLinkAttempt({ onRepair })).resolves.toEqual({
      outcome: "clean_retry",
    });
    expect(onRepair).toHaveBeenCalledWith(expect.objectContaining({ cleanRetry: true }));
    expect(await loadPlaidLinkAttempt()).toBeNull();
    expect(mocks.resumePlaidLinkFlow).not.toHaveBeenCalled();
  });

  it("surfaces repair guidance for a recently failed attempt", async () => {
    await savePlaidLinkAttempt(record());
    mocks.fetchLinkAttemptStatus.mockResolvedValue({
      state: "failed_recently",
      retryAfterMs: 9_000,
      lastErrorCode: "ITEM_LOGIN_REQUIRED",
    });
    const onRepair = vi.fn();

    await expect(maybeResumePersistedPlaidLinkAttempt({ onRepair })).resolves.toEqual({
      outcome: "repair",
      lastErrorCode: "ITEM_LOGIN_REQUIRED",
    });
    expect(onRepair).toHaveBeenCalledWith(
      expect.objectContaining({ lastErrorCode: "ITEM_LOGIN_REQUIRED", retryAfterMs: 9_000 })
    );
    expect(await loadPlaidLinkAttempt()).toBeNull();
  });

  it("serializes concurrent resume passes so only one Link open can happen", async () => {
    await savePlaidLinkAttempt(record());
    let resolveConfirm;
    const confirmResume = vi.fn(
      () => new Promise((resolve) => {
        resolveConfirm = resolve;
      })
    );

    const first = maybeResumePersistedPlaidLinkAttempt({ confirmResume });
    // Give the first pass a tick to reach the confirm gate.
    await Promise.resolve();
    await Promise.resolve();
    const second = await maybeResumePersistedPlaidLinkAttempt({ confirmResume });
    expect(second).toEqual({ outcome: "busy" });

    mocks.resumePlaidLinkFlow.mockResolvedValue(null);
    resolveConfirm(true);
    await first;
    expect(confirmResume).toHaveBeenCalledTimes(1);
    expect(mocks.resumePlaidLinkFlow).toHaveBeenCalledTimes(1);
  });
});
