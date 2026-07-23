/* @vitest-environment jsdom */

import { beforeEach, describe, expect, it } from "vitest";

import {
  clearNavigationViewStateMemoryForTesting,
  createNavigationHistoryEntry,
  MAX_IN_MEMORY_VIEW_STATES,
  parseNavigationHistoryEntry,
  restoreNavigationViewState,
  storeNavigationViewState,
  storeNavigationViewStateAtKey,
} from "./navigationHistoryState.js";

describe("navigation history state", () => {
  beforeEach(() => {
    clearNavigationViewStateMemoryForTesting();
    window.sessionStorage.clear();
  });

  it("keeps opportunity targets out of persistent browser state while restoring exact runtime state", () => {
    window.sessionStorage.setItem(
      "catalyst-navigation-state-v1:legacy-sensitive-state",
      JSON.stringify({ state: { merchant: "Legacy Merchant", amount: 4200 } })
    );
    window.sessionStorage.setItem("unrelated-session-key", "retained");
    const viewState = {
      portfolioView: "ledger",
      ledgerFilter: {
        type: "reward-misses",
        merchantKeys: ["merchant-one", "merchant-two"],
        confirmedOnly: true,
      },
    };
    const entry = createNavigationHistoryEntry("portfolio", viewState);

    expect(entry.viewStateKey).toMatch(/^[A-Za-z0-9-]{8,80}$/);
    expect(JSON.stringify(entry)).not.toContain("merchant-one");
    expect(JSON.stringify(entry)).not.toContain("ledgerFilter");
    expect(restoreNavigationViewState(entry.viewStateKey)).toEqual(viewState);
    expect(window.sessionStorage.getItem("catalyst-navigation-state-v1:legacy-sensitive-state")).toBeNull();
    expect(window.sessionStorage.getItem("unrelated-session-key")).toBe("retained");
    expect(Array.from({ length: window.sessionStorage.length }, (_, index) => window.sessionStorage.key(index))
      .some((key) => key?.startsWith("catalyst-navigation-state-v1:"))).toBe(false);
  });

  it("rejects malformed tabs, unknown schemas, invalid tokens, and expired session state", () => {
    expect(parseNavigationHistoryEntry({ schemaVersion: 1, tab: "tampered" })).toBeNull();
    expect(parseNavigationHistoryEntry({ schemaVersion: 99, tab: "portfolio" })).toBeNull();
    expect(parseNavigationHistoryEntry({ schemaVersion: 1, tab: "portfolio", viewStateKey: "merchant name" })).toEqual({
      schemaVersion: 1,
      tab: "portfolio",
      viewingTs: null,
    });

    const createdAt = Date.parse("2026-07-01T12:00:00Z");
    const key = storeNavigationViewState({ portfolioView: "vault" }, createdAt);
    expect(restoreNavigationViewState(key, createdAt + 24 * 60 * 60 * 1000 + 1)).toBeNull();
  });

  it("bounds and sanitizes nested runtime values", () => {
    const key = storeNavigationViewState({
      safeKey: "x".repeat(500),
      "unsafe key": "removed",
      nonFinite: Number.POSITIVE_INFINITY,
      nested: { ok: true },
    });
    expect(restoreNavigationViewState(key)).toEqual({
      safeKey: "x".repeat(240),
      nested: { ok: true },
    });
  });

  it("drops hostile or unreadable auxiliary state without breaking navigation", () => {
    const unreadableState = Object.defineProperty({}, "merchant", {
      enumerable: true,
      get() {
        throw new Error("unreadable navigation state");
      },
    });

    expect(() => createNavigationHistoryEntry("chat", unreadableState)).not.toThrow();
    expect(createNavigationHistoryEntry("chat", unreadableState)).toEqual({
      schemaVersion: 1,
      tab: "chat",
      viewingTs: null,
    });
    expect(window.sessionStorage.length).toBe(0);
  });

  it("stores a deferred payload under its preassigned opaque key", () => {
    const key = "deferred-navigation-key";
    expect(storeNavigationViewStateAtKey(key, { portfolioView: "vault" })).toBe(true);
    expect(restoreNavigationViewState(key)).toEqual({ portfolioView: "vault" });
  });

  it("stores only valid non-self overlay routing metadata", () => {
    expect(createNavigationHistoryEntry("settings", null, {
      now: Date.parse("2026-07-22T12:00:00Z"),
      overlaySourceTab: "history",
      overlayBaseTab: "dashboard",
    })).toMatchObject({
      tab: "settings",
      overlaySourceTab: "history",
      overlayBaseTab: "dashboard",
    });
    expect(parseNavigationHistoryEntry({
      schemaVersion: 1,
      tab: "history",
      viewingTs: null,
      overlaySourceTab: "history",
      overlayBaseTab: "tampered",
    })).toEqual({
      schemaVersion: 1,
      tab: "history",
      viewingTs: null,
    });
  });

  it("prunes expired and oldest opaque runtime payloads under a hard memory cap", () => {
    const baseTime = Date.parse("2026-07-21T12:00:00Z");
    const keys = Array.from({ length: MAX_IN_MEMORY_VIEW_STATES + 8 }, (_, index) =>
      storeNavigationViewState({ index }, baseTime + index)
    );
    const storedNavigationKeys = Array.from({ length: window.sessionStorage.length }, (_, index) =>
      window.sessionStorage.key(index)
    ).filter((key) => key?.startsWith("catalyst-navigation-state-v1:"));

    expect(storedNavigationKeys).toHaveLength(0);
    expect(restoreNavigationViewState(keys[0], baseTime + keys.length)).toBeNull();
    expect(restoreNavigationViewState(keys.at(-1), baseTime + keys.length)).toEqual({
      index: MAX_IN_MEMORY_VIEW_STATES + 7,
    });
  });
});
