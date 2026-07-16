/* @vitest-environment jsdom */

import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const cacheMocks = vi.hoisted(() => ({
  load: vi.fn(),
  refresh: vi.fn(),
}));

vi.mock("../imageBlobCache.js", () => ({
  imageBlobCache: cacheMocks,
  isRemoteImageUrl: (url: string | null | undefined) => /^https?:\/\//i.test(String(url || "")),
}));

import { IMAGE_RETRY_DELAYS_MS, usePersistentImageSource } from "./usePersistentImageSource";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

type HookValue = ReturnType<typeof usePersistentImageSource>;

let root: Root | null = null;
let container: HTMLDivElement | null = null;
let latest: HookValue | null = null;
let objectUrlSequence = 0;

function Harness({ source, enabled = true }: { source: string | null; enabled?: boolean }) {
  latest = usePersistentImageSource(source, enabled);
  return <span data-current-src={latest.src || ""} />;
}

function render(source: string | null, enabled = true) {
  if (!container) {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  }
  act(() => {
    root?.render(<Harness source={source} enabled={enabled} />);
  });
}

async function flushImageLoad() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

async function advanceRetry(delayMs: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(delayMs);
    await Promise.resolve();
  });
}

function currentSrc() {
  return container?.querySelector("[data-current-src]")?.getAttribute("data-current-src") || "";
}

beforeEach(() => {
  vi.useFakeTimers();
  cacheMocks.load.mockReset();
  cacheMocks.refresh.mockReset();
  cacheMocks.load.mockResolvedValue(new Blob(["cached"], { type: "image/png" }));
  cacheMocks.refresh.mockResolvedValue(new Blob(["refreshed"], { type: "image/png" }));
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
  if (root) {
    act(() => {
      root?.unmount();
    });
  }
  root = null;
  latest = null;
  container?.remove();
  container = null;
  vi.useRealTimers();
});

describe("usePersistentImageSource", () => {
  it.each([
    ["Ally institution", "https://api.catalystcash.app/api/brand-assets/institution/ally?domain=ally.com"],
    ["Capital One institution", "https://api.catalystcash.app/api/brand-assets/institution/capitalone?domain=capitalone.com"],
    ["card art", "https://catalystcash.app/img/card-art/discover-it-cash-back.webp"],
  ])("recovers %s through a cache-busted fetch that replaces the canonical stored blob", async (_label, source) => {
    render(source);
    await flushImageLoad();
    expect(currentSrc()).toBe("blob:cached-1");

    act(() => {
      expect(latest?.fallBackToNetwork()).toBe(true);
    });
    expect(currentSrc()).toBe("");
    expect(latest?.retryPending).toBe(true);

    await advanceRetry(IMAGE_RETRY_DELAYS_MS[0]);

    expect(cacheMocks.refresh).toHaveBeenCalledWith(source, expect.stringContaining("cc_image_retry=1"));
    expect(currentSrc()).toBe("blob:cached-2");
    expect(latest?.retryPending).toBe(false);
  });

  it("starts durable recovery when the initial cache/network load fails", async () => {
    const source = "https://api.catalystcash.app/api/brand-assets/institution/chase?domain=chase.com";
    cacheMocks.load.mockRejectedValueOnce(new Error("stale CORS response"));

    render(source);
    await flushImageLoad();
    expect(currentSrc()).toBe("");
    expect(latest?.retryPending).toBe(true);

    await advanceRetry(IMAGE_RETRY_DELAYS_MS[0]);

    expect(cacheMocks.refresh).toHaveBeenCalledWith(source, expect.stringContaining("cc_image_retry=1"));
    expect(currentSrc()).toBe("blob:cached-1");
  });

  it("uses a final direct source only after durable refresh attempts fail, then re-persists it on load", async () => {
    const source = "https://api.catalystcash.app/api/brand-assets/institution/americanexpress?domain=americanexpress.com";
    cacheMocks.refresh.mockRejectedValue(new Error("temporarily unavailable"));
    render(source);
    await flushImageLoad();

    act(() => {
      latest?.fallBackToNetwork();
    });
    for (const delayMs of IMAGE_RETRY_DELAYS_MS) await advanceRetry(delayMs);

    expect(cacheMocks.refresh).toHaveBeenCalledTimes(IMAGE_RETRY_DELAYS_MS.length);
    expect(currentSrc()).toContain(`cc_image_retry=${IMAGE_RETRY_DELAYS_MS.length + 1}`);
    expect(latest?.fallBackToNetwork()).toBe(false);

    cacheMocks.refresh.mockResolvedValueOnce(new Blob(["persisted"], { type: "image/png" }));
    act(() => {
      latest?.markLoaded();
    });
    await flushImageLoad();

    expect(cacheMocks.refresh).toHaveBeenLastCalledWith(source, currentSrc());
  });

  it("cancels a pending retry when the source changes", async () => {
    const first = "https://api.catalystcash.app/api/brand-assets/institution/ally?domain=ally.com";
    const second = "https://api.catalystcash.app/api/brand-assets/institution/chase?domain=chase.com";
    render(first);
    await flushImageLoad();

    act(() => {
      latest?.fallBackToNetwork();
    });
    render(second);
    await flushImageLoad();

    await advanceRetry(10_000);
    expect(currentSrc()).toBe("blob:cached-2");
    expect(cacheMocks.refresh).not.toHaveBeenCalled();
  });

  it("never retries local or explicitly disabled sources", () => {
    render("/img/local-card.webp");
    expect(currentSrc()).toBe("/img/local-card.webp");
    expect(latest?.fallBackToNetwork()).toBe(false);

    render("https://example.com/remote.png", false);
    expect(currentSrc()).toBe("https://example.com/remote.png");
    expect(latest?.fallBackToNetwork()).toBe(false);
  });
});
