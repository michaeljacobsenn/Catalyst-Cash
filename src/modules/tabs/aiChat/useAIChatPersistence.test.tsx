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
  mocks.db.get.mockClear();
  mocks.db.set.mockClear();
  mocks.db.del.mockClear();
  mocks.encryptAtRest.mockClear();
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
