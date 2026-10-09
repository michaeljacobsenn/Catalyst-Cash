/* @vitest-environment jsdom */

import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const cacheMocks = vi.hoisted(() => ({
  read: vi.fn(),
  fetch: vi.fn(),
  store: vi.fn(),
}));

vi.mock("../imageBlobCache.js", () => ({
  imageBlobCache: cacheMocks,
  isRemoteImageUrl: (url: string | null | undefined) => /^https?:\/\//i.test(String(url || "")),
}));

import {
  __getSessionImageCacheSnapshotForTests,
  __getSessionImageKeyStateCountForTests,
  __resetSessionImageSourcesForTests,
  __setSessionImageBlobDecoderForTests,
  canonicalizeSessionImageKey,
  DEFAULT_RETIRED_SESSION_IMAGE_CACHE_MAX_BYTES,
  DEFAULT_RETIRED_SESSION_IMAGE_CACHE_MAX_ENTRIES,
  DEFAULT_SESSION_IMAGE_CACHE_MAX_BYTES,
  DEFAULT_SESSION_IMAGE_CACHE_MAX_ENTRIES,
  IMAGE_RETRY_DELAYS_MS,
  usePersistentImageSource,
} from "./usePersistentImageSource";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

type HookValue = ReturnType<typeof usePersistentImageSource>;
interface ClientSpec {
  id: string;
  source: string | null;
  enabled?: boolean;
}

let root: Root | null = null;
let container: HTMLDivElement | null = null;
let values = new Map<string, HookValue>();
let objectUrlSequence = 0;

function imageBlob(contents = "image") {
  return new Blob([contents], { type: "image/png" });
}

function Client({ id, source, enabled = true }: ClientSpec) {
  const value = usePersistentImageSource(source, enabled);
  values.set(id, value);
  return <span data-client={id} data-current-src={value.src || ""} />;
}

function renderClients(clients: ClientSpec[], strict = false) {
  if (!container) {
    container = document.createElement("div");
    document.body.appendChild(container);
  }
  if (!root) root = createRoot(container);
  values = new Map();
  const content = <>{clients.map((client) => <Client key={client.id} {...client} />)}</>;
  act(() => {
    root?.render(strict ? <React.StrictMode>{content}</React.StrictMode> : content);
  });
}

function unmountRoot() {
  if (!root) return;
  act(() => root?.unmount());
  root = null;
}

async function flushImageWork() {
  await act(async () => {
    for (let index = 0; index < 12; index += 1) await Promise.resolve();
  });
}

async function advanceRetry(delayMs: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(delayMs);
    for (let index = 0; index < 12; index += 1) await Promise.resolve();
  });
}

function currentSrc(id = "primary") {
  return container?.querySelector(`[data-client="${id}"]`)?.getAttribute("data-current-src") || "";
}

function valueFor(id = "primary") {
  const value = values.get(id);
  if (!value) throw new Error(`Missing hook value for ${id}`);
  return value;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((promiseResolve, promiseReject) => {
    resolve = promiseResolve;
    reject = promiseReject;
  });
  return { promise, resolve, reject };
}

beforeEach(() => {
  vi.useFakeTimers();
  cacheMocks.read.mockReset();
  cacheMocks.fetch.mockReset();
  cacheMocks.store.mockReset();
  cacheMocks.read.mockResolvedValue(null);
  cacheMocks.fetch.mockResolvedValue(imageBlob());
  cacheMocks.store.mockResolvedValue(undefined);
  __setSessionImageBlobDecoderForTests(vi.fn(async () => true));
  objectUrlSequence = 0;
  Object.defineProperty(URL, "createObjectURL", {
    configurable: true,
    value: vi.fn(() => `blob:cached-${++objectUrlSequence}`),
  });
  Object.defineProperty(URL, "revokeObjectURL", {
    configurable: true,
    value: vi.fn(),
  });
});

afterEach(() => {
  unmountRoot();
  __resetSessionImageSourcesForTests();
  values.clear();
  container?.remove();
  container = null;
  vi.useRealTimers();
});

describe("usePersistentImageSource", () => {
  it("deduplicates StrictMode's double mount and promotes only a decoded blob", async () => {
    const source = "https://images.example.com/issuer.png";
    renderClients([{ id: "primary", source }], true);
    await flushImageWork();

    expect(cacheMocks.fetch).toHaveBeenCalledOnce();
    expect(cacheMocks.fetch).toHaveBeenCalledWith(source, "default");
    expect(currentSrc()).toBe("blob:cached-1");
    expect(cacheMocks.store).toHaveBeenCalledWith(canonicalizeSessionImageKey(source), expect.any(Blob));
    expect(__getSessionImageCacheSnapshotForTests().current).toEqual({ bytes: imageBlob().size, count: 1 });
  });

  it("keeps an old leased generation alive when one of two consumers fails", async () => {
    const source = "https://images.example.com/chase.png";
    cacheMocks.fetch.mockResolvedValueOnce(imageBlob("stale")).mockResolvedValueOnce(imageBlob("fresh"));
    renderClients([{ id: "first", source }, { id: "second", source }]);
    await flushImageWork();
    expect(currentSrc("first")).toBe("blob:cached-1");
    expect(currentSrc("second")).toBe("blob:cached-1");

    act(() => expect(valueFor("first").fallBackToNetwork()).toBe(true));
    await advanceRetry(IMAGE_RETRY_DELAYS_MS[0]);

    expect(currentSrc("first")).toBe("blob:cached-2");
    expect(currentSrc("second")).toBe("blob:cached-1");
    expect(URL.revokeObjectURL).not.toHaveBeenCalledWith("blob:cached-1");

    renderClients([{ id: "first", source }]);
    await flushImageWork();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:cached-1");
  });

  it("rejects a stale durable completion once coordinated recovery has begun", async () => {
    const source = "https://images.example.com/recovery-race.png";
    const staleRead = deferred<Blob | null>();
    cacheMocks.read.mockReturnValueOnce(staleRead.promise);
    cacheMocks.fetch.mockResolvedValueOnce(imageBlob("fresh"));
    renderClients([{ id: "primary", source }]);
    await flushImageWork();

    act(() => expect(valueFor().fallBackToNetwork()).toBe(true));
    await advanceRetry(IMAGE_RETRY_DELAYS_MS[0]);
    expect(currentSrc()).toBe("blob:cached-1");

    await act(async () => staleRead.resolve(imageBlob("stale")));
    await flushImageWork();

    expect(currentSrc()).toBe("blob:cached-1");
    expect(cacheMocks.store).toHaveBeenCalledTimes(1);
    expect(cacheMocks.store).toHaveBeenLastCalledWith(canonicalizeSessionImageKey(source), expect.any(Blob));
  });

  it("does not promote or retain an unmounted consumer's in-flight blob", async () => {
    const source = "https://images.example.com/unmounted.png";
    const pendingRead = deferred<Blob | null>();
    cacheMocks.read.mockReturnValueOnce(pendingRead.promise);
    renderClients([{ id: "primary", source }]);
    await flushImageWork();
    renderClients([]);

    await act(async () => pendingRead.resolve(imageBlob("late")));
    await flushImageWork();

    expect(URL.createObjectURL).not.toHaveBeenCalled();
    expect(__getSessionImageCacheSnapshotForTests().total).toEqual({ bytes: 0, count: 0 });
  });

  it("returns the same decoded source synchronously on a same-runtime remount", async () => {
    const source = "https://images.example.com/warm.png";
    renderClients([{ id: "primary", source }]);
    await flushImageWork();
    const warmSource = currentSrc();

    unmountRoot();
    renderClients([{ id: "primary", source }]);

    expect(currentSrc()).toBe(warmSource);
    expect(cacheMocks.fetch).toHaveBeenCalledOnce();
  });

  it("prunes evicted per-key coordination state instead of retaining every URL", async () => {
    cacheMocks.fetch.mockResolvedValue(imageBlob("x"));
    const sourceCount = DEFAULT_SESSION_IMAGE_CACHE_MAX_ENTRIES * 3;

    for (let index = 0; index < sourceCount; index += 1) {
      renderClients([{ id: "primary", source: `https://images.example.com/ephemeral-${index}.png` }]);
      await flushImageWork();
    }

    expect(__getSessionImageCacheSnapshotForTests().current.count)
      .toBe(DEFAULT_SESSION_IMAGE_CACHE_MAX_ENTRIES);
    expect(__getSessionImageKeyStateCountForTests())
      .toBeLessThanOrEqual(DEFAULT_SESSION_IMAGE_CACHE_MAX_ENTRIES);
  });

  it("bounds current and leased-retired generations while evicting LRU entries", async () => {
    const size = DEFAULT_SESSION_IMAGE_CACHE_MAX_BYTES / 2;
    const oldSource = "https://images.example.com/old.png";
    const thirdSource = "https://images.example.com/third.png";
    const fourthSource = "https://images.example.com/fourth.png";
    cacheMocks.fetch.mockImplementation((_source: string) => Promise.resolve(new Blob([new Uint8Array(size)], { type: "image/png" })));

    renderClients([{ id: "first", source: oldSource }, { id: "second", source: oldSource }]);
    await flushImageWork();
    act(() => valueFor("first").fallBackToNetwork());
    await advanceRetry(IMAGE_RETRY_DELAYS_MS[0]);
    renderClients([{ id: "first", source: oldSource }, { id: "second", source: oldSource }, { id: "third", source: thirdSource }]);
    await flushImageWork();
    renderClients([
      { id: "first", source: oldSource },
      { id: "second", source: oldSource },
      { id: "third", source: thirdSource },
      { id: "fourth", source: fourthSource },
    ]);
    await flushImageWork();

    const snapshot = __getSessionImageCacheSnapshotForTests();
    expect(snapshot.current.bytes).toBeLessThanOrEqual(DEFAULT_SESSION_IMAGE_CACHE_MAX_BYTES);
    expect(snapshot.current.count).toBeLessThanOrEqual(DEFAULT_SESSION_IMAGE_CACHE_MAX_ENTRIES);
    expect(snapshot.retired.bytes).toBeLessThanOrEqual(DEFAULT_RETIRED_SESSION_IMAGE_CACHE_MAX_BYTES);
    expect(snapshot.retired.count).toBeLessThanOrEqual(DEFAULT_RETIRED_SESSION_IMAGE_CACHE_MAX_ENTRIES);
    expect(snapshot.total.bytes).toBeLessThanOrEqual(DEFAULT_SESSION_IMAGE_CACHE_MAX_BYTES + DEFAULT_RETIRED_SESSION_IMAGE_CACHE_MAX_BYTES);
    expect(snapshot.total.count).toBeLessThanOrEqual(DEFAULT_SESSION_IMAGE_CACHE_MAX_ENTRIES + DEFAULT_RETIRED_SESSION_IMAGE_CACHE_MAX_ENTRIES);

    renderClients([{ id: "first", source: oldSource }, { id: "third", source: thirdSource }, { id: "fourth", source: fourthSource }]);
    await flushImageWork();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:cached-1");
  });

  it("keeps failure and promotion retirement exactly bounded when all retired generations are leased", async () => {
    const entrySize = DEFAULT_RETIRED_SESSION_IMAGE_CACHE_MAX_BYTES / DEFAULT_RETIRED_SESSION_IMAGE_CACHE_MAX_ENTRIES;
    const sources = Array.from(
      { length: DEFAULT_RETIRED_SESSION_IMAGE_CACHE_MAX_ENTRIES },
      (_value, index) => "https://images.example.com/saturated-" + index + ".png",
    );
    const actors = sources.map((source, index) => ({ id: "actor-" + index, source }));
    const retiredHolders = sources.map((source, index) => ({ id: "retired-holder-" + index, source }));
    const allClients = [...actors, ...retiredHolders];
    cacheMocks.fetch.mockImplementation(() => Promise.resolve(
      new Blob([new Uint8Array(entrySize)], { type: "image/png" }),
    ));

    renderClients(allClients);
    await flushImageWork();
    const firstGenerationUrls = sources.map((_source, index) => currentSrc("actor-" + index));

    act(() => {
      for (const actor of actors) valueFor(actor.id).fallBackToNetwork();
    });
    await advanceRetry(IMAGE_RETRY_DELAYS_MS[0]);
    const recoveredUrl = currentSrc("actor-0");

    expect(__getSessionImageCacheSnapshotForTests()).toEqual({
      current: {
        bytes: DEFAULT_SESSION_IMAGE_CACHE_MAX_BYTES,
        count: DEFAULT_SESSION_IMAGE_CACHE_MAX_ENTRIES,
      },
      retired: {
        bytes: DEFAULT_RETIRED_SESSION_IMAGE_CACHE_MAX_BYTES,
        count: DEFAULT_RETIRED_SESSION_IMAGE_CACHE_MAX_ENTRIES,
      },
      pendingRetirement: { bytes: 0, count: 0 },
      total: {
        bytes: DEFAULT_SESSION_IMAGE_CACHE_MAX_BYTES + DEFAULT_RETIRED_SESSION_IMAGE_CACHE_MAX_BYTES,
        count: DEFAULT_SESSION_IMAGE_CACHE_MAX_ENTRIES + DEFAULT_RETIRED_SESSION_IMAGE_CACHE_MAX_ENTRIES,
      },
    });

    const currentHolder = { id: "current-holder", source: sources[0] };
    renderClients([...allClients, currentHolder]);
    expect(currentSrc(currentHolder.id)).toBe(recoveredUrl);

    act(() => expect(valueFor("actor-0").fallBackToNetwork()).toBe(true));
    expect(currentSrc(currentHolder.id)).toBe(recoveredUrl);
    expect(URL.revokeObjectURL).not.toHaveBeenCalledWith(recoveredUrl);
    expect(__getSessionImageCacheSnapshotForTests().pendingRetirement).toEqual({
      bytes: entrySize,
      count: 1,
    });

    const createdBeforeBlockedPromotion = vi.mocked(URL.createObjectURL).mock.calls.length;
    const storedBeforeBlockedPromotion = cacheMocks.store.mock.calls.length;
    await advanceRetry(IMAGE_RETRY_DELAYS_MS[0]);

    expect(currentSrc("actor-0")).toBe(sources[0]);
    expect(currentSrc(currentHolder.id)).toBe(recoveredUrl);
    expect(vi.mocked(URL.createObjectURL)).toHaveBeenCalledTimes(createdBeforeBlockedPromotion);
    expect(cacheMocks.store).toHaveBeenCalledTimes(storedBeforeBlockedPromotion);
    expect(URL.revokeObjectURL).not.toHaveBeenCalledWith(recoveredUrl);
    expect(__getSessionImageCacheSnapshotForTests()).toEqual({
      current: {
        bytes: DEFAULT_SESSION_IMAGE_CACHE_MAX_BYTES,
        count: DEFAULT_SESSION_IMAGE_CACHE_MAX_ENTRIES,
      },
      retired: {
        bytes: DEFAULT_RETIRED_SESSION_IMAGE_CACHE_MAX_BYTES,
        count: DEFAULT_RETIRED_SESSION_IMAGE_CACHE_MAX_ENTRIES,
      },
      pendingRetirement: { bytes: entrySize, count: 1 },
      total: {
        bytes: DEFAULT_SESSION_IMAGE_CACHE_MAX_BYTES + DEFAULT_RETIRED_SESSION_IMAGE_CACHE_MAX_BYTES,
        count: DEFAULT_SESSION_IMAGE_CACHE_MAX_ENTRIES + DEFAULT_RETIRED_SESSION_IMAGE_CACHE_MAX_ENTRIES,
      },
    });

    renderClients(allClients);
    await flushImageWork();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith(recoveredUrl);
    expect(__getSessionImageCacheSnapshotForTests()).toEqual({
      current: {
        bytes: DEFAULT_SESSION_IMAGE_CACHE_MAX_BYTES - entrySize,
        count: DEFAULT_SESSION_IMAGE_CACHE_MAX_ENTRIES - 1,
      },
      retired: {
        bytes: DEFAULT_RETIRED_SESSION_IMAGE_CACHE_MAX_BYTES,
        count: DEFAULT_RETIRED_SESSION_IMAGE_CACHE_MAX_ENTRIES,
      },
      pendingRetirement: { bytes: 0, count: 0 },
      total: {
        bytes: DEFAULT_SESSION_IMAGE_CACHE_MAX_BYTES + DEFAULT_RETIRED_SESSION_IMAGE_CACHE_MAX_BYTES - entrySize,
        count: DEFAULT_SESSION_IMAGE_CACHE_MAX_ENTRIES + DEFAULT_RETIRED_SESSION_IMAGE_CACHE_MAX_ENTRIES - 1,
      },
    });

    renderClients(allClients.filter((client) => client.id !== "retired-holder-0"));
    await flushImageWork();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith(firstGenerationUrls[0]);
    expect(__getSessionImageCacheSnapshotForTests().retired).toEqual({
      bytes: DEFAULT_RETIRED_SESSION_IMAGE_CACHE_MAX_BYTES - entrySize,
      count: DEFAULT_RETIRED_SESSION_IMAGE_CACHE_MAX_ENTRIES - 1,
    });
  });

  it("rejects zero and over-budget blobs, and evicts tiny entries at the entry cap", async () => {
    const zeroSource = "https://images.example.com/zero.png";
    cacheMocks.fetch.mockResolvedValueOnce(new Blob([], { type: "image/png" }));
    renderClients([{ id: "primary", source: zeroSource }]);
    await flushImageWork();
    expect(__getSessionImageCacheSnapshotForTests().total).toEqual({ bytes: 0, count: 0 });

    const overSource = "https://images.example.com/over.png";
    cacheMocks.fetch.mockResolvedValueOnce(new Blob([new Uint8Array(DEFAULT_SESSION_IMAGE_CACHE_MAX_BYTES + 1)], { type: "image/png" }));
    renderClients([{ id: "primary", source: overSource }]);
    await flushImageWork();
    expect(__getSessionImageCacheSnapshotForTests().current.count).toBe(0);

    cacheMocks.fetch.mockResolvedValue(imageBlob("x"));
    for (let index = 0; index <= DEFAULT_SESSION_IMAGE_CACHE_MAX_ENTRIES; index += 1) {
      renderClients([{ id: "primary", source: `https://images.example.com/tiny-${index}.png` }]);
      await flushImageWork();
    }
    expect(__getSessionImageCacheSnapshotForTests().current.count).toBeLessThanOrEqual(DEFAULT_SESSION_IMAGE_CACHE_MAX_ENTRIES);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:cached-1");
  });

  it("uses canonical identity without changing the exact signed request URL or query order", async () => {
    const signedSource = "HTTPS://images.example.com:443/a/../signed.png?X-Amz-Credential=abc&X-Amz-Signature=def#preview";
    const equivalentSource = "https://images.example.com/signed.png?X-Amz-Credential=abc&X-Amz-Signature=def";
    expect(canonicalizeSessionImageKey(signedSource)).toBe(equivalentSource);

    renderClients([{ id: "primary", source: signedSource }]);
    await flushImageWork();
    const warmSource = currentSrc();
    expect(cacheMocks.fetch).toHaveBeenCalledWith(signedSource, "default");

    unmountRoot();
    renderClients([{ id: "primary", source: equivalentSource }]);
    expect(currentSrc()).toBe(warmSource);
    expect(cacheMocks.fetch).toHaveBeenCalledOnce();
  });

  it("requires decode proof, retries real failures, and preserves the direct failure fallback", async () => {
    const source = "https://images.example.com/retry.png";
    const decoder = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    __setSessionImageBlobDecoderForTests(decoder);
    cacheMocks.fetch.mockResolvedValue(imageBlob("candidate"));
    renderClients([{ id: "primary", source }]);
    await flushImageWork();
    expect(URL.createObjectURL).not.toHaveBeenCalled();

    await advanceRetry(IMAGE_RETRY_DELAYS_MS[0]);
    expect(currentSrc()).toBe("blob:cached-1");
    expect(cacheMocks.fetch).toHaveBeenNthCalledWith(1, source, "default");
    expect(cacheMocks.fetch).toHaveBeenNthCalledWith(2, source, "no-store");

    const failedSource = "https://images.example.com/direct-fallback.png";
    cacheMocks.fetch.mockRejectedValue(new Error("offline"));
    renderClients([{ id: "primary", source: failedSource }]);
    await flushImageWork();
    for (const delay of IMAGE_RETRY_DELAYS_MS) await advanceRetry(delay);
    expect(currentSrc()).toBe(failedSource);
    expect(valueFor().fallBackToNetwork()).toBe(false);
  });

  it("settles a successful direct image fallback without restarting recovery or promoting bytes", async () => {
    const source = "https://images.example.com/direct-success.png";
    cacheMocks.fetch.mockRejectedValue(new Error("CORS blocked"));
    renderClients([{ id: "primary", source }]);
    await flushImageWork();
    for (const delay of IMAGE_RETRY_DELAYS_MS) await advanceRetry(delay);

    expect(currentSrc()).toBe(source);
    expect(valueFor().retryPending).toBe(false);
    expect(cacheMocks.fetch).toHaveBeenCalledTimes(1 + IMAGE_RETRY_DELAYS_MS.length);
    const fetchesAfterFallback = cacheMocks.fetch.mock.calls.length;

    act(() => valueFor().markLoaded());
    expect(currentSrc()).toBe(source);
    expect(valueFor().retryPending).toBe(false);
    expect(valueFor().fallBackToNetwork()).toBe(false);

    act(() => valueFor().markLoaded());
    await advanceRetry(IMAGE_RETRY_DELAYS_MS.reduce((total, delay) => total + delay, 0) + 1_000);

    expect(currentSrc()).toBe(source);
    expect(valueFor().retryPending).toBe(false);
    expect(cacheMocks.fetch).toHaveBeenCalledTimes(fetchesAfterFallback);
    expect(cacheMocks.store).not.toHaveBeenCalled();
    expect(URL.createObjectURL).not.toHaveBeenCalled();
    expect(__getSessionImageCacheSnapshotForTests().total).toEqual({ bytes: 0, count: 0 });
  });

  it("retries a previously exhausted direct fallback after the last consumer unmounts", async () => {
    const source = "https://images.example.com/remount-recovery.png";
    cacheMocks.fetch.mockRejectedValue(new Error("offline"));
    renderClients([{ id: "primary", source }]);
    await flushImageWork();
    for (const delay of IMAGE_RETRY_DELAYS_MS) await advanceRetry(delay);

    expect(currentSrc()).toBe(source);
    expect(__getSessionImageKeyStateCountForTests()).toBe(1);

    unmountRoot();
    expect(__getSessionImageKeyStateCountForTests()).toBe(0);

    cacheMocks.fetch.mockResolvedValue(imageBlob("back-online"));
    renderClients([{ id: "primary", source }]);
    await flushImageWork();

    expect(currentSrc()).toBe("blob:cached-1");
    expect(cacheMocks.fetch).toHaveBeenLastCalledWith(source, "default");
    expect(__getSessionImageCacheSnapshotForTests().current.count).toBe(1);
  });

  it("keeps local and explicitly disabled sources out of the remote cache", () => {
    renderClients([{ id: "local", source: "/img/local-card.webp" }, { id: "disabled", source: "https://images.example.com/disabled.png", enabled: false }]);
    expect(currentSrc("local")).toBe("/img/local-card.webp");
    expect(currentSrc("disabled")).toBe("https://images.example.com/disabled.png");
    expect(valueFor("local").fallBackToNetwork()).toBe(false);
    expect(valueFor("disabled").fallBackToNetwork()).toBe(false);
  });
});
