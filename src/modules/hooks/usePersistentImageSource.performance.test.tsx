/* @vitest-environment jsdom */

import React, { Suspense, startTransition } from "react";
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
  __getDirectSessionImageSourceCountForTests,
  __getSessionImageAccessStateForTests,
  __resetSessionImageSourcesForTests,
  __setSessionImageBlobDecoderForTests,
  DEFAULT_DIRECT_SESSION_IMAGE_CACHE_MAX_ENTRIES,
  DEFAULT_SESSION_IMAGE_CACHE_MAX_BYTES,
  canonicalizeSessionImageKey,
  usePersistentImageSource,
} from "./usePersistentImageSource";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

type HookValue = ReturnType<typeof usePersistentImageSource>;

interface ClientSpec {
  id: string;
  source: string;
  options?: {
    retryDelaysMs?: readonly number[];
    deferCold?: boolean;
  };
}

let root: Root | null = null;
let container: HTMLDivElement | null = null;
let values = new Map<string, HookValue>();
let objectUrlSequence = 0;
let suspendedSource: string | null = null;
let suspendedRenderCount = 0;
const suspendedRender = new Promise<never>(() => undefined);

function Client({ id, source, options }: ClientSpec) {
  const value = usePersistentImageSource(source, true, options);
  if (source === suspendedSource) {
    suspendedRenderCount += 1;
    throw suspendedRender;
  }
  values.set(id, value);
  return <span data-client={id} data-current-src={value.src || ""} />;
}

function renderClients(clients: ClientSpec[]) {
  if (!container) {
    container = document.createElement("div");
    document.body.appendChild(container);
  }
  if (!root) root = createRoot(container);
  values = new Map();
  act(() => {
    root?.render(
      <Suspense fallback={<span data-suspended-fallback="true" />}>
        <>{clients.map((client) => <Client key={client.id} {...client} />)}</>
      </Suspense>,
    );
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

beforeEach(() => {
  vi.useFakeTimers();
  cacheMocks.read.mockReset().mockResolvedValue(null);
  cacheMocks.fetch.mockReset().mockResolvedValue(new Blob(["image"], { type: "image/png" }));
  cacheMocks.store.mockReset().mockResolvedValue(undefined);
  __setSessionImageBlobDecoderForTests(vi.fn(async () => true));
  objectUrlSequence = 0;
  suspendedSource = null;
  suspendedRenderCount = 0;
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
  suspendedSource = null;
  vi.useRealTimers();
});

describe("usePersistentImageSource performance invariants", () => {
  it("never evicts a leased visible entry just to admit a new session image", async () => {
    const entrySize = DEFAULT_SESSION_IMAGE_CACHE_MAX_BYTES / 2;
    const oldSource = "https://images.example.com/leased-old.png";
    const fillerSource = "https://images.example.com/leased-filler.png";
    const pressureSource = "https://images.example.com/pressure.png";
    cacheMocks.fetch.mockImplementation(() => Promise.resolve(
      new Blob([new Uint8Array(entrySize)], { type: "image/png" }),
    ));

    renderClients([{ id: "old", source: oldSource }, { id: "filler", source: fillerSource }]);
    await flushImageWork();
    const oldWarmUrl = currentSrc("old");
    expect(oldWarmUrl).toBe("blob:cached-1");

    renderClients([
      { id: "old", source: oldSource },
      { id: "filler", source: fillerSource },
      { id: "pressure", source: pressureSource },
    ]);
    await flushImageWork();

    expect(currentSrc("pressure")).toBe(pressureSource);
    expect(currentSrc("old")).toBe(oldWarmUrl);
    expect(URL.revokeObjectURL).not.toHaveBeenCalledWith(oldWarmUrl);

    renderClients([
      { id: "old", source: oldSource },
      { id: "old-copy", source: oldSource },
      { id: "filler", source: fillerSource },
      { id: "pressure", source: pressureSource },
    ]);

    expect(currentSrc("old-copy")).toBe(oldWarmUrl);
    expect(cacheMocks.fetch).toHaveBeenCalledTimes(3);
    expect(URL.revokeObjectURL).not.toHaveBeenCalledWith(oldWarmUrl);
  });

  it("switches a mounted consumer to an already-warm target without a null frame", async () => {
    const sourceA = "https://images.example.com/warm-a.png";
    const sourceB = "https://images.example.com/warm-b.png";
    renderClients([{ id: "primary", source: sourceA }, { id: "warmer", source: sourceB }]);
    await flushImageWork();
    expect(currentSrc("primary")).toBe("blob:cached-1");
    expect(currentSrc("warmer")).toBe("blob:cached-2");
    expect(valueFor("warmer").decodedSessionReady).toBe(true);

    renderClients([{ id: "primary", source: sourceB }, { id: "warmer", source: sourceB }]);

    expect(currentSrc("primary")).toBe("blob:cached-2");
    expect(currentSrc("primary")).not.toBe("");
    expect(valueFor("primary").decodedSessionReady).toBe(true);
    expect(cacheMocks.fetch).toHaveBeenCalledTimes(2);
  });

  it("keeps committed A completion and cache recency intact when a concurrent warm-B render is abandoned", async () => {
    const sourceA = "https://images.example.com/committed-a.png";
    const sourceB = "https://images.example.com/abandoned-b.png";

    renderClients([{ id: "warmer", source: sourceB }]);
    await flushImageWork();
    expect(currentSrc("warmer")).toBe("blob:cached-1");
    unmountRoot();

    let resolveSourceA: ((blob: Blob) => void) | null = null;
    cacheMocks.fetch.mockImplementation((requestedSource: string) => {
      if (requestedSource === sourceA) {
        return new Promise<Blob>((resolve) => {
          resolveSourceA = resolve;
        });
      }
      return Promise.resolve(new Blob(["image"], { type: "image/png" }));
    });

    renderClients([{ id: "primary", source: sourceA }]);
    await act(async () => {
      for (let index = 0; index < 4; index += 1) await Promise.resolve();
    });
    expect(resolveSourceA).toBeTypeOf("function");

    const sourceBKey = canonicalizeSessionImageKey(sourceB);
    const before = __getSessionImageAccessStateForTests().find(({ key }) => key === sourceBKey);
    expect(before).toBeTruthy();

    suspendedSource = sourceB;
    act(() => {
      startTransition(() => {
        root?.render(
          <Suspense fallback={<span data-suspended-fallback="true" />}>
            <>
              <Client id="primary" source={sourceB} />
            </>
          </Suspense>,
        );
      });
    });
    expect(suspendedRenderCount).toBeGreaterThan(0);
    expect(currentSrc()).toBe("");

    const resolveCommittedSource = resolveSourceA as ((blob: Blob) => void) | null;
    if (!resolveCommittedSource) throw new Error("Committed source did not start");
    resolveCommittedSource(new Blob(["image"], { type: "image/png" }));
    await flushImageWork();

    expect(currentSrc()).toBe("blob:cached-2");
    const after = __getSessionImageAccessStateForTests().find(({ key }) => key === sourceBKey);
    expect(after?.lastAccessed).toBe(before?.lastAccessed);

    suspendedSource = null;
    renderClients([{ id: "primary", source: sourceA }]);
    expect(currentSrc()).toBe("blob:cached-2");
  });

  it("defers cold cache and network work while warm remounts stay synchronous", async () => {
    const source = "https://images.example.com/deferred.png";
    renderClients([{ id: "primary", source, options: { deferCold: true } }]);
    await flushImageWork();

    expect(currentSrc()).toBe("");
    expect(cacheMocks.read).not.toHaveBeenCalled();
    expect(cacheMocks.fetch).not.toHaveBeenCalled();

    renderClients([{ id: "primary", source, options: { deferCold: false } }]);
    await flushImageWork();

    const warmUrl = currentSrc();
    expect(warmUrl).toBe("blob:cached-1");
    expect(cacheMocks.fetch).toHaveBeenCalledOnce();

    unmountRoot();
    renderClients([{ id: "primary", source, options: { deferCold: true } }]);

    expect(currentSrc()).toBe(warmUrl);
    expect(cacheMocks.fetch).toHaveBeenCalledOnce();
  });

  it("remembers direct success, removes it on error, and keeps the LRU bounded", async () => {
    const firstSource = "https://images.example.com/direct-lru-0.png";
    const sources = Array.from(
      { length: DEFAULT_DIRECT_SESSION_IMAGE_CACHE_MAX_ENTRIES + 1 },
      (_value, index) => `https://images.example.com/direct-lru-${index}.png`,
    );
    cacheMocks.fetch.mockRejectedValue(new Error("browser-only"));

    for (const [index, source] of sources.entries()) {
      renderClients([{ id: "primary", source, options: { retryDelaysMs: [0] } }]);
      await flushImageWork();
      await advanceRetry(0);
      expect(currentSrc()).toBe(source);
      act(() => valueFor().markLoaded());
      if (index === 0) expect(__getDirectSessionImageSourceCountForTests()).toBe(1);
    }

    expect(__getDirectSessionImageSourceCountForTests()).toBe(DEFAULT_DIRECT_SESSION_IMAGE_CACHE_MAX_ENTRIES);
    const fetchesAfterProof = cacheMocks.fetch.mock.calls.length;
    const lastSource = sources.at(-1) || "";

    unmountRoot();
    renderClients([{ id: "primary", source: lastSource, options: { deferCold: true, retryDelaysMs: [0] } }]);
    expect(currentSrc()).toBe(lastSource);
    expect(cacheMocks.fetch).toHaveBeenCalledTimes(fetchesAfterProof);

    act(() => expect(valueFor().fallBackToNetwork()).toBe(false));
    unmountRoot();
    renderClients([{ id: "primary", source: lastSource, options: { deferCold: true, retryDelaysMs: [0] } }]);
    expect(currentSrc()).toBe("");
    expect(cacheMocks.fetch).toHaveBeenCalledTimes(fetchesAfterProof);

    unmountRoot();
    renderClients([{ id: "primary", source: firstSource, options: { deferCold: true, retryDelaysMs: [0] } }]);
    expect(currentSrc()).toBe("");
    expect(cacheMocks.fetch).toHaveBeenCalledTimes(fetchesAfterProof);
  });
});
