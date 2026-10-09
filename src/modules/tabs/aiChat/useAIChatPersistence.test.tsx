/* @vitest-environment jsdom */

import React, { useEffect } from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ChatHistoryMessage } from "../../../types/index.js";
import { CHAT_STORAGE_KEY, CHAT_SUMMARY_KEY, createChatMessage } from "./helpers.js";
import { useAIChatPersistence } from "./useAIChatPersistence.js";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const mocks = vi.hoisted(() => {
  const store = new Map<string, unknown>();
  return {
    store,
    db: {
      get: vi.fn(async (key: string) => store.get(key) ?? null),
      set: vi.fn(async (key: string, value: unknown) => {
        store.set(key, value);
      }),
      del: vi.fn(async (key: string) => {
        store.delete(key);
      }),
    },
    encryptAtRest: vi.fn(async (data: unknown) => ({ v: 2, iv: "iv", ct: "ct", data })),
    decryptAtRestDetailed: vi.fn(async (payload: { data?: unknown }) => ({ data: payload.data ?? null, usedLegacyKey: false })),
    isEncrypted: vi.fn((value: unknown) => Boolean(value && typeof value === "object" && "v" in value && "iv" in value && "ct" in value)),
    addFacts: vi.fn(async (facts: string[]) => ({ facts: facts.map((fact) => ({ fact })), milestones: [] })),
    loadMemory: vi.fn(async () => ({ facts: [{ fact: "Existing fake memory" }], milestones: [] })),
  };
});

vi.mock("../../utils.js", () => ({ db: mocks.db }));
vi.mock("../../crypto.js", () => ({
  decryptAtRestDetailed: mocks.decryptAtRestDetailed,
  encryptAtRest: mocks.encryptAtRest,
  isEncrypted: mocks.isEncrypted,
}));
vi.mock("../../memory.js", () => ({
  addFacts: mocks.addFacts,
  getMemoryBlock: vi.fn((memory: { facts?: Array<{ fact?: string }> } | null) => (memory?.facts || []).map((fact) => fact.fact).join("\n")),
  loadMemory: mocks.loadMemory,
}));

type HookApi = ReturnType<typeof useAIChatPersistence>;

let root: Root | null = null;
let container: HTMLDivElement | null = null;
let latestApi: HookApi | null = null;

function Harness({ privacyMode }: { privacyMode: boolean }) {
  const api = useAIChatPersistence({ privacyMode, aiProvider: "backend", aiModel: "gpt-5.4-mini" });
  useEffect(() => {
    latestApi = api;
  }, [api]);
  return null;
}

async function flushEffects() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
}

async function renderHarness(privacyMode: boolean) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root?.render(<Harness privacyMode={privacyMode} />);
  });
  await flushEffects();
}

async function rerenderHarness(privacyMode: boolean) {
  await act(async () => {
    root?.render(<Harness privacyMode={privacyMode} />);
  });
  await flushEffects();
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((accept, refuse) => { resolve = accept; reject = refuse; });
  return { promise, resolve, reject };
}

function encrypted(data: unknown) {
  return { v: 2, iv: "iv", ct: "ct", data };
}

function currentApi(): HookApi {
  if (!latestApi) throw new Error("Hook has not mounted");
  return latestApi;
}

function messages() {
  return latestApi?.messages || [];
}

function setMessages(nextMessages: ChatHistoryMessage[]) {
  act(() => {
    latestApi?.setMessages(nextMessages);
  });
}

beforeEach(() => {
  latestApi = null;
  mocks.store.clear();
  mocks.db.get.mockReset().mockImplementation(async (key: string) => mocks.store.get(key) ?? null);
  mocks.db.set.mockReset().mockImplementation(async (key: string, value: unknown) => { mocks.store.set(key, value); });
  mocks.db.del.mockReset().mockImplementation(async (key: string) => { mocks.store.delete(key); });
  mocks.encryptAtRest.mockReset().mockImplementation(async (data: unknown) => encrypted(data));
  mocks.decryptAtRestDetailed.mockClear();
  mocks.isEncrypted.mockClear();
  mocks.addFacts.mockClear();
  mocks.loadMemory.mockClear();
});
afterEach(() => {
  if (root) act(() => root?.unmount());
  root = null;
  container?.remove();
  container = null;
  document.body.innerHTML = "";
});
describe("useAIChatPersistence privacy mode", () => {
  it("privacyMode ON skips loading persisted chat history", async () => {
    mocks.store.set(CHAT_STORAGE_KEY, [createChatMessage("user", "OBVIOUSLY FAKE stored prompt")]);
    await renderHarness(true);
    expect(messages()).toEqual([]);
    expect(mocks.db.get).not.toHaveBeenCalledWith(CHAT_STORAGE_KEY);
    expect(mocks.loadMemory).not.toHaveBeenCalled();
  });
  it("privacyMode ON deletes both chat storage keys", async () => {
    mocks.store.set(CHAT_STORAGE_KEY, [createChatMessage("user", "OBVIOUSLY FAKE stored prompt")]);
    mocks.store.set(CHAT_SUMMARY_KEY, { text: "OBVIOUSLY FAKE summary", ts: Date.now() });
    await renderHarness(true);
    expect(mocks.db.del).toHaveBeenCalledWith(CHAT_STORAGE_KEY);
    expect(mocks.db.del).toHaveBeenCalledWith(CHAT_SUMMARY_KEY);
    expect(mocks.store.has(CHAT_STORAGE_KEY)).toBe(false);
    expect(mocks.store.has(CHAT_SUMMARY_KEY)).toBe(false);
  });
  it("privacyMode ON keeps messages in memory only", async () => {
    await renderHarness(true);
    const fakeMessages = [createChatMessage("user", "OBVIOUSLY FAKE private session question")];
    setMessages(fakeMessages);
    await act(async () => {
      await latestApi?.persistMessages(fakeMessages);
    });
    expect(messages()).toEqual(fakeMessages);
    expect(mocks.db.set).not.toHaveBeenCalledWith(CHAT_STORAGE_KEY, expect.anything());
    expect(mocks.store.has(CHAT_STORAGE_KEY)).toBe(false);
  });
  it("privacyMode ON disables summary persistence and chat-derived memory facts", async () => {
    await renderHarness(true);
    const longFakeThread = Array.from({ length: 8 }, (_, index) => createChatMessage("user", `OBVIOUSLY FAKE private prompt ${index}`));
    await act(async () => {
      await latestApi?.persistMessages(longFakeThread);
      await latestApi?.rememberFacts(["OBVIOUSLY FAKE remembered detail"]);
    });
    expect(mocks.db.set).not.toHaveBeenCalledWith(CHAT_SUMMARY_KEY, expect.anything());
    expect(mocks.addFacts).not.toHaveBeenCalled();
    expect(latestApi?.getMemoryBlock()).toBe("");
  });
  it("toggling privacyMode ON mid-session clears persisted chat keys", async () => {
    const fakeStored = [createChatMessage("user", "OBVIOUSLY FAKE stored prompt")];
    mocks.store.set(CHAT_STORAGE_KEY, fakeStored);
    mocks.store.set(CHAT_SUMMARY_KEY, { text: "OBVIOUSLY FAKE summary", ts: Date.now() });

    await renderHarness(false);
    expect(messages()).toEqual(fakeStored);

    await rerenderHarness(true);

    expect(mocks.db.del).toHaveBeenCalledWith(CHAT_STORAGE_KEY);
    expect(mocks.db.del).toHaveBeenCalledWith(CHAT_SUMMARY_KEY);
    expect(mocks.store.has(CHAT_STORAGE_KEY)).toBe(false);
    expect(mocks.store.has(CHAT_SUMMARY_KEY)).toBe(false);
    expect(messages()).toEqual(fakeStored);
  });

  it("privacyMode OFF keeps encrypted history, summary, TTL, and memory behavior unchanged", async () => {
    const fresh = createChatMessage("user", "OBVIOUSLY FAKE fresh prompt", Date.now());
    const expired = createChatMessage("assistant", "OBVIOUSLY FAKE expired reply", Date.now() - 25 * 60 * 60 * 1000);
    mocks.store.set(CHAT_STORAGE_KEY, [fresh, expired]);
    mocks.store.set(CHAT_SUMMARY_KEY, { text: "OBVIOUSLY FAKE prior summary", ts: Date.now() });

    await renderHarness(false);

    expect(messages()).toEqual([fresh]);
    expect(mocks.encryptAtRest).toHaveBeenCalledWith([fresh], mocks.db);
    expect(latestApi?.buildAPIMessages([fresh])[0]).toMatchObject({ role: "user" });

    const longFakeThread = Array.from({ length: 8 }, (_, index) => createChatMessage("user", `OBVIOUSLY FAKE public prompt ${index}`));
    await act(async () => {
      await latestApi?.persistMessages(longFakeThread);
      await latestApi?.rememberFacts(["OBVIOUSLY FAKE remembered detail"]);
    });

    expect(mocks.db.set).toHaveBeenCalledWith(CHAT_STORAGE_KEY, expect.objectContaining({ v: 2 }));
    expect(mocks.db.set).toHaveBeenCalledWith(CHAT_SUMMARY_KEY, expect.objectContaining({ v: 2 }));
    expect(mocks.addFacts).toHaveBeenCalledWith(["OBVIOUSLY FAKE remembered detail"]);
  });
});

describe("useAIChatPersistence asynchronous privacy boundaries", () => {
  it("refuses history encryption that completes after Private Mode commits", async () => {
    await renderHarness(false);
    const encryption = deferred<ReturnType<typeof encrypted>>();
    mocks.encryptAtRest.mockImplementationOnce(() => encryption.promise);
    const thread = [createChatMessage("user", "OBVIOUSLY FAKE delayed conversation")];
    const pending = currentApi().persistMessages(thread);

    await rerenderHarness(true);
    encryption.resolve(encrypted(thread));
    await act(async () => { await pending; });
    await currentApi().persistMessages([]);

    expect(mocks.db.set).not.toHaveBeenCalled();
    expect(mocks.store.has(CHAT_STORAGE_KEY)).toBe(false);
    expect(mocks.store.has(CHAT_SUMMARY_KEY)).toBe(false);
  });

  it("refuses summary encryption that completes after Private Mode commits", async () => {
    await renderHarness(false);
    const encryption = deferred<ReturnType<typeof encrypted>>();
    mocks.encryptAtRest
      .mockImplementationOnce(async data => encrypted(data))
      .mockImplementationOnce(() => encryption.promise);
    const thread = Array.from({ length: 8 }, (_, i) => createChatMessage("user", `OBVIOUSLY FAKE delayed topic ${i}`));
    const pending = currentApi().persistMessages(thread);
    await vi.waitFor(() => expect(mocks.encryptAtRest).toHaveBeenCalledTimes(2));

    await rerenderHarness(true);
    encryption.resolve(encrypted({ text: "OBVIOUSLY FAKE delayed summary", ts: Date.now() }));
    await act(async () => { await pending; });
    await currentApi().persistMessages([]);

    expect(mocks.db.set).not.toHaveBeenCalledWith(CHAT_SUMMARY_KEY, expect.anything());
    expect(mocks.store.has(CHAT_STORAGE_KEY)).toBe(false);
    expect(mocks.store.has(CHAT_SUMMARY_KEY)).toBe(false);
  });

  it("clears after an already-started storage write and hides stored context immediately", async () => {
    mocks.store.set(CHAT_SUMMARY_KEY, encrypted({ text: "OBVIOUSLY FAKE previous summary", ts: Date.now() }));
    await renderHarness(false);
    const oldApi = currentApi();
    expect(oldApi.sessionSummary).toBe("OBVIOUSLY FAKE previous summary");
    expect(oldApi.getMemoryBlock()).toBe("Existing fake memory");
    const writing = deferred<void>();
    mocks.db.set.mockImplementationOnce(async (key, value) => {
      await writing.promise;
      mocks.store.set(key, value);
    });
    const thread = [createChatMessage("user", "OBVIOUSLY FAKE in-flight conversation")];
    const pending = oldApi.persistMessages(thread);
    await vi.waitFor(() => expect(mocks.db.set).toHaveBeenCalledTimes(1));

    try {
      await rerenderHarness(true);
      expect(currentApi().sessionSummary).toBeNull();
      expect(currentApi().memoryData).toBeNull();
      expect(currentApi().getMemoryBlock()).toBe("");
      expect(oldApi.getMemoryBlock()).toBe("");
      expect(oldApi.buildAPIMessages(thread)).toEqual([{ role: "user", content: thread[0].content }]);
      expect(mocks.db.del).not.toHaveBeenCalled();
    } finally {
      writing.resolve();
      await act(async () => { await pending; });
      await currentApi().persistMessages([]);
    }

    expect(mocks.store.has(CHAT_STORAGE_KEY)).toBe(false);
    expect(mocks.store.has(CHAT_SUMMARY_KEY)).toBe(false);
  });

  it("invalidates old callbacks and failed encryption across OFF to ON to OFF", async () => {
    await renderHarness(false);
    const oldApi = currentApi();
    const encryption = deferred<ReturnType<typeof encrypted>>();
    mocks.encryptAtRest.mockImplementationOnce(() => encryption.promise);
    const pending = oldApi.persistMessages([createChatMessage("user", "OBVIOUSLY FAKE old session")]);
    await rerenderHarness(true);
    await currentApi().persistMessages([]);
    await rerenderHarness(false);
    const newThread = [createChatMessage("user", "OBVIOUSLY FAKE new public session")];
    await currentApi().persistMessages(newThread);

    encryption.reject(new Error("OBVIOUSLY FAKE old encryption failure"));
    await act(async () => { await pending; });
    const callsBefore = mocks.encryptAtRest.mock.calls.length;
    await oldApi.persistMessages([createChatMessage("user", "OBVIOUSLY FAKE stale callback")]);
    await oldApi.rememberFacts(["OBVIOUSLY FAKE stale memory"]);

    expect(mocks.encryptAtRest).toHaveBeenCalledTimes(callsBefore);
    expect(mocks.addFacts).not.toHaveBeenCalled();
    expect(mocks.store.get(CHAT_STORAGE_KEY)).toMatchObject({ data: newThread });
  });

  it("does not let unmounted encryption repopulate a private remount", async () => {
    await renderHarness(false);
    const encryption = deferred<ReturnType<typeof encrypted>>();
    mocks.encryptAtRest.mockImplementationOnce(() => encryption.promise);
    const thread = [createChatMessage("user", "OBVIOUSLY FAKE unmounted conversation")];
    const pending = currentApi().persistMessages(thread);
    act(() => root?.unmount());
    root = null;
    container?.remove();

    await renderHarness(true);
    encryption.resolve(encrypted(thread));
    await act(async () => { await pending; });
    await currentApi().persistMessages([]);

    expect(mocks.db.set).not.toHaveBeenCalled();
    expect(mocks.store.has(CHAT_STORAGE_KEY)).toBe(false);
  });

  it("waits for a remount's clear before loading a later public session", async () => {
    await renderHarness(false);
    const writing = deferred<void>();
    mocks.db.set.mockImplementationOnce(async (key, value) => {
      await writing.promise;
      mocks.store.set(key, value);
    });
    const pending = currentApi().persistMessages([createChatMessage("user", "OBVIOUSLY FAKE old write")]);
    await vi.waitFor(() => expect(mocks.db.set).toHaveBeenCalledTimes(1));
    act(() => root?.unmount());
    root = null;
    container?.remove();
    const readsBefore = mocks.db.get.mock.calls.length;

    try {
      await renderHarness(true);
      await rerenderHarness(false);
      expect(mocks.db.get).toHaveBeenCalledTimes(readsBefore);
      expect(messages()).toEqual([]);
    } finally {
      writing.resolve();
      await act(async () => { await pending; });
      await flushEffects();
    }

    await vi.waitFor(() => expect(mocks.db.get).toHaveBeenCalledWith(CHAT_STORAGE_KEY));
    await flushEffects();
    expect(messages()).toEqual([]);
    expect(mocks.store.has(CHAT_STORAGE_KEY)).toBe(false);
    expect(mocks.store.has(CHAT_SUMMARY_KEY)).toBe(false);
  });

  it("refuses a legacy history migration after the privacy epoch changes", async () => {
    const thread = [createChatMessage("user", "OBVIOUSLY FAKE legacy conversation")];
    mocks.store.set(CHAT_STORAGE_KEY, thread);
    const encryption = deferred<ReturnType<typeof encrypted>>();
    mocks.encryptAtRest.mockImplementationOnce(() => encryption.promise);
    await renderHarness(false);
    expect(mocks.encryptAtRest).toHaveBeenCalledTimes(1);

    await rerenderHarness(true);
    encryption.resolve(encrypted(thread));
    await flushEffects();
    await currentApi().persistMessages([]);

    expect(mocks.db.set).not.toHaveBeenCalled();
    expect(messages()).toEqual([]);
    expect(mocks.store.has(CHAT_STORAGE_KEY)).toBe(false);
  });

  it("refuses a delayed TTL pruning write after Private Mode clears storage", async () => {
    const fresh = createChatMessage("user", "OBVIOUSLY FAKE fresh conversation");
    const expired = createChatMessage("assistant", "OBVIOUSLY FAKE expired conversation", Date.now() - 25 * 60 * 60 * 1000);
    mocks.store.set(CHAT_STORAGE_KEY, encrypted([fresh, expired]));
    const encryption = deferred<ReturnType<typeof encrypted>>();
    mocks.encryptAtRest.mockImplementationOnce(() => encryption.promise);
    await renderHarness(false);
    expect(messages()).toEqual([fresh]);

    await rerenderHarness(true);
    encryption.resolve(encrypted([fresh]));
    await flushEffects();
    await currentApi().persistMessages([]);

    expect(messages()).toEqual([fresh]);
    expect(mocks.db.set).not.toHaveBeenCalled();
    expect(mocks.store.has(CHAT_STORAGE_KEY)).toBe(false);
  });

  it("retains public encryption-failure cleanup without writing plaintext", async () => {
    await renderHarness(false);
    mocks.store.set(CHAT_STORAGE_KEY, encrypted(["OBVIOUSLY FAKE old persisted value"]));
    mocks.encryptAtRest.mockRejectedValueOnce(new Error("OBVIOUSLY FAKE encryption unavailable"));

    await currentApi().persistMessages([createChatMessage("user", "OBVIOUSLY FAKE failed conversation")]);

    expect(mocks.db.set).not.toHaveBeenCalled();
    expect(mocks.db.del).toHaveBeenCalledWith(CHAT_STORAGE_KEY);
    expect(mocks.store.has(CHAT_STORAGE_KEY)).toBe(false);
  });
});

describe("useAIChatPersistence shared ownership and StrictMode", () => {
  it("keeps cleared context invalid after another mounted private owner releases admission", async () => {
    mocks.store.set(CHAT_SUMMARY_KEY, encrypted({ text: "OBVIOUSLY FAKE shared summary", ts: Date.now() }));
    await renderHarness(false);
    const publicApi = currentApi();
    expect(publicApi.sessionSummary).toBe("OBVIOUSLY FAKE shared summary");
    expect(publicApi.getMemoryBlock()).toBe("Existing fake memory");
    const encryption = deferred<ReturnType<typeof encrypted>>();
    mocks.encryptAtRest.mockImplementationOnce(() => encryption.promise);
    const oldThread = [createChatMessage("user", "OBVIOUSLY FAKE concurrent conversation")];
    const pending = publicApi.persistMessages(oldThread);
    const secondaryContainer = document.createElement("div");
    document.body.appendChild(secondaryContainer);
    const secondaryRoot = createRoot(secondaryContainer);
    let secondaryApi: HookApi | null = null;
    function SecondaryHarness() {
      const api = useAIChatPersistence({ privacyMode: true, aiProvider: "backend", aiModel: "gpt-5.4-mini" });
      useEffect(() => { secondaryApi = api; }, [api]);
      return null;
    }
    function privateApi(): HookApi {
      if (!secondaryApi) throw new Error("Private owner has not mounted");
      return secondaryApi;
    }

    try {
      await act(async () => { secondaryRoot.render(<SecondaryHarness />); });
      await flushEffects();
      await privateApi().persistMessages([]);
      encryption.resolve(encrypted(oldThread));
      await act(async () => { await pending; });
      const callsBefore = mocks.encryptAtRest.mock.calls.length;
      await publicApi.persistMessages([createChatMessage("user", "OBVIOUSLY FAKE blocked concurrent write")]);
      await publicApi.rememberFacts(["OBVIOUSLY FAKE blocked concurrent memory"]);

      expect(mocks.encryptAtRest).toHaveBeenCalledTimes(callsBefore);
      expect(mocks.db.set).not.toHaveBeenCalled();
      expect(mocks.addFacts).not.toHaveBeenCalled();
      expect(publicApi.getMemoryBlock()).toBe("");
      expect(mocks.store.has(CHAT_STORAGE_KEY)).toBe(false);
      expect(mocks.store.has(CHAT_SUMMARY_KEY)).toBe(false);
    } finally {
      encryption.resolve(encrypted(oldThread));
      await act(async () => { await pending; });
      act(() => secondaryRoot.unmount());
      secondaryContainer.remove();
    }

    const newThread = [createChatMessage("user", "OBVIOUSLY FAKE public session after owner release")];
    expect(publicApi.buildAPIMessages(newThread)).toEqual([{ role: "user", content: newThread[0].content }]);
    expect(publicApi.getMemoryBlock()).toBe("");
    setMessages(newThread);
    expect(currentApi().sessionSummary).toBeNull();
    expect(currentApi().memoryData).toBeNull();
    await publicApi.persistMessages(newThread);
    await privateApi().persistMessages([]);
    expect(mocks.store.get(CHAT_STORAGE_KEY)).toMatchObject({ data: newThread });
  });

  it("keeps StrictMode cleanup leases invalid through privacy transitions", async () => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => { root?.render(<React.StrictMode><Harness privacyMode={false} /></React.StrictMode>); });
    await flushEffects();
    const oldApi = currentApi();
    const encryption = deferred<ReturnType<typeof encrypted>>();
    mocks.encryptAtRest.mockImplementationOnce(() => encryption.promise);
    const oldThread = [createChatMessage("user", "OBVIOUSLY FAKE StrictMode old conversation")];
    const pending = oldApi.persistMessages(oldThread);

    await act(async () => { root?.render(<React.StrictMode><Harness privacyMode /></React.StrictMode>); });
    await flushEffects();
    encryption.resolve(encrypted(oldThread));
    await act(async () => { await pending; });
    await currentApi().persistMessages([]);
    expect(mocks.db.set).not.toHaveBeenCalled();

    await act(async () => { root?.render(<React.StrictMode><Harness privacyMode={false} /></React.StrictMode>); });
    await flushEffects();
    const newThread = [createChatMessage("user", "OBVIOUSLY FAKE StrictMode current conversation")];
    await currentApi().persistMessages(newThread);
    await oldApi.persistMessages(oldThread);

    expect(mocks.store.get(CHAT_STORAGE_KEY)).toMatchObject({ data: newThread });
  });
});
