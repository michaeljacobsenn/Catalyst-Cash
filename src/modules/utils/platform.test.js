import { beforeEach, describe, expect, it, vi } from "vitest";
import { Preferences } from "@capacitor/preferences";

import { setDemoPersistenceGuardActive } from "../demoReset.js";
import { db } from "./platform.js";

const { nativeState, preferencesMock } = vi.hoisted(() => ({
  nativeState: { value: false },
  preferencesMock: {
    get: vi.fn(async () => ({ value: null })),
    set: vi.fn(async () => undefined),
    remove: vi.fn(async () => undefined),
    keys: vi.fn(async () => ({ keys: [] })),
    clear: vi.fn(async () => undefined),
  },
}));

vi.mock("@capacitor/preferences", () => ({
  Preferences: preferencesMock,
}));

vi.mock("@capacitor/core", () => ({
  Capacitor: { isNativePlatform: () => nativeState.value },
  registerPlugin: () => ({}),
}));

vi.mock("../logger.js", () => ({
  log: { warn: vi.fn() },
}));

const localStorageValues = new Map();
vi.stubGlobal("localStorage", {
  clear: () => localStorageValues.clear(),
  getItem: key => localStorageValues.get(String(key)) ?? null,
  removeItem: key => localStorageValues.delete(String(key)),
  setItem: (key, value) => localStorageValues.set(String(key), String(value)),
});

describe("platform db demo persistence guard", () => {
  beforeEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
    nativeState.value = false;
    localStorage.clear();
    preferencesMock.get.mockResolvedValue({ value: null });
    preferencesMock.set.mockResolvedValue(undefined);
    preferencesMock.remove.mockResolvedValue(undefined);
    preferencesMock.keys.mockResolvedValue({ keys: [] });
    preferencesMock.clear.mockResolvedValue(undefined);
    setDemoPersistenceGuardActive(false);
  });

  it("refuses demo-shaped source-of-truth writes before they reach Preferences", async () => {
    await expect(db.set("financial-config", { isDemoConfig: true, paycheckStandard: 9000 })).resolves.toBe(false);
    await expect(db.set("card-portfolio", [{ id: "demo-card-1", name: "Demo Card" }])).resolves.toBe(false);

    expect(Preferences.set).not.toHaveBeenCalled();
  });

  it("refuses protected writes while the demo session lock is active", async () => {
    setDemoPersistenceGuardActive(true);

    await expect(db.set("unlocked-badges", { score_80: Date.now() })).resolves.toBe(false);
    await expect(db.set("financial-config", { preferredName: "Maya" })).resolves.toBe(false);
    await expect(db.set("ai-consent-accepted", true)).resolves.toBe(true);

    expect(Preferences.set).toHaveBeenCalledTimes(1);
    expect(Preferences.set).toHaveBeenCalledWith({ key: "ai-consent-accepted", value: "true" });
  });

  it("falls back to localStorage after a web Preferences read failure", async () => {
    preferencesMock.get.mockRejectedValue(new Error("Preferences unavailable"));
    localStorage.setItem("renewals", JSON.stringify([{ id: "saved-copy" }]));

    await expect(db.get("renewals")).resolves.toEqual([{ id: "saved-copy" }]);
  });

  it("surfaces a web read failure when Preferences and localStorage both fail", async () => {
    const preferencesError = new Error("Preferences unavailable");
    const originalGetItem = localStorage.getItem;
    preferencesMock.get.mockRejectedValue(preferencesError);
    localStorage.getItem = () => { throw new Error("localStorage unavailable"); };

    try {
      await expect(db.get("renewals")).rejects.toBe(preferencesError);
    } finally {
      localStorage.getItem = originalGetItem;
    }
  });
});

describe("platform native storage integrity", () => {
  beforeEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
    nativeState.value = true;
    localStorage.clear();
    preferencesMock.get.mockResolvedValue({ value: null });
    preferencesMock.set.mockResolvedValue(undefined);
    preferencesMock.remove.mockResolvedValue(undefined);
    preferencesMock.keys.mockResolvedValue({ keys: [] });
    preferencesMock.clear.mockResolvedValue(undefined);
    setDemoPersistenceGuardActive(false);
  });

  it("serializes concurrent native Preferences reads", async () => {
    let activeReads = 0;
    let maxActiveReads = 0;
    preferencesMock.get.mockImplementation(async ({ key }) => {
      activeReads += 1;
      maxActiveReads = Math.max(maxActiveReads, activeReads);
      await Promise.resolve();
      activeReads -= 1;
      return { value: JSON.stringify(key) };
    });

    await expect(Promise.all([db.get("one"), db.get("two"), db.get("three")]))
      .resolves.toEqual(["one", "two", "three"]);
    expect(maxActiveReads).toBe(1);
  });

  it("rejects a native read timeout instead of returning stale localStorage data", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    localStorage.setItem("renewals", JSON.stringify([{ id: "stale-local-copy" }]));
    preferencesMock.get.mockImplementation(() => new Promise(() => {}));

    const pendingRead = db.get("renewals");
    const rejection = expect(pendingRead).rejects.toMatchObject({
      name: "StorageUnavailableError",
      code: "NATIVE_STORAGE_UNAVAILABLE",
    });
    await vi.advanceTimersByTimeAsync(5_000);
    await rejection;
  });

  it("does not treat a failed native write as a successful localStorage fallback", async () => {
    preferencesMock.set.mockRejectedValue(new Error("bridge unavailable"));

    await expect(db.set("renewals", [{ id: "live" }])).resolves.toBe(false);
    expect(localStorage.getItem("renewals")).toBeNull();
  });
});

describe("platform web mutation completion", () => {
  beforeEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
    nativeState.value = false;
    localStorage.clear();
    preferencesMock.set.mockResolvedValue(undefined);
    preferencesMock.remove.mockResolvedValue(undefined);
    preferencesMock.clear.mockResolvedValue(undefined);
    setDemoPersistenceGuardActive(false);
  });

  it("waits for the actual write before deleting even after the read timeout interval", async () => {
    vi.useFakeTimers();
    const persisted = new Map();
    let finishWrite;
    const writing = new Promise(resolve => { finishWrite = resolve; });
    preferencesMock.set.mockImplementationOnce(async ({ key, value }) => {
      await writing;
      persisted.set(key, value);
    });
    preferencesMock.remove.mockImplementationOnce(async ({ key }) => { persisted.delete(key); });
    localStorage.setItem("ai-chat-history", "OBVIOUSLY FAKE fallback copy");
    let settled = false;
    const pendingWrite = db.set("ai-chat-history", { text: "OBVIOUSLY FAKE delayed write" })
      .then(value => { settled = true; return value; });
    await vi.advanceTimersByTimeAsync(6_000);
    const pendingDelete = db.del("ai-chat-history");
    try {
      await Promise.resolve();
      expect(settled).toBe(false);
      expect(Preferences.remove).not.toHaveBeenCalled();
      expect(localStorage.getItem("ai-chat-history")).toBe("OBVIOUSLY FAKE fallback copy");
    } finally {
      finishWrite();
      await Promise.all([pendingWrite, pendingDelete]);
      vi.useRealTimers();
    }

    expect(persisted.has("ai-chat-history")).toBe(false);
    expect(localStorage.getItem("ai-chat-history")).toBeNull();
  });

  it("removes a fallback copy even when Preferences deletion succeeds", async () => {
    preferencesMock.set.mockRejectedValueOnce(new Error("OBVIOUSLY FAKE Preferences failure"));
    await expect(db.set("ai-chat-summary", { text: "OBVIOUSLY FAKE fallback summary" })).resolves.toBe(true);
    expect(localStorage.getItem("ai-chat-summary")).not.toBeNull();

    await db.del("ai-chat-summary");

    expect(Preferences.remove).toHaveBeenCalledWith({ key: "ai-chat-summary" });
    expect(localStorage.getItem("ai-chat-summary")).toBeNull();
  });

  it("keeps actual mutation ordering through a rejected write and a following clear", async () => {
    preferencesMock.set.mockRejectedValueOnce(new Error("OBVIOUSLY FAKE Preferences failure"));
    const writing = db.set("ai-chat-history", { text: "OBVIOUSLY FAKE fallback history" });
    const clearing = db.clear();
    await expect(writing).resolves.toBe(true);
    await clearing;

    expect(Preferences.clear).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem("ai-chat-history")).toBeNull();
  });
});
