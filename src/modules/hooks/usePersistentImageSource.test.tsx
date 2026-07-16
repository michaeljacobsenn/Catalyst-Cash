/* @vitest-environment jsdom */

import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const cacheMocks = vi.hoisted(() => ({
  load: vi.fn(),
  remove: vi.fn(),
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

function currentSrc() {
  return container?.querySelector("[data-current-src]")?.getAttribute("data-current-src") || "";
}

beforeEach(() => {
  vi.useFakeTimers();
  cacheMocks.load.mockReset();
  cacheMocks.remove.mockReset();
  cacheMocks.remove.mockResolvedValue(undefined);
  cacheMocks.load.mockResolvedValue(new Blob(["image"], { type: "image/png" }));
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
  ])("recovers %s through cache, direct network, and three delayed retries", async (_label, source) => {
    render(source);
    await flushImageLoad();

    expect(currentSrc()).toBe("blob:cached-1");

    act(() => {
      expect(latest?.fallBackToNetwork()).toBe(true);
    });
    expect(currentSrc()).toBe(source);

    act(() => {
      expect(latest?.fallBackToNetwork()).toBe(true);
      expect(latest?.fallBackToNetwork()).toBe(true);
    });
    expect(currentSrc()).toBe("");
    expect(latest?.retryAttempt).toBe(1);

    for (let attempt = 1; attempt <= IMAGE_RETRY_DELAYS_MS.length; attempt += 1) {
      act(() => {
        vi.advanceTimersByTime(IMAGE_RETRY_DELAYS_MS[attempt - 1]);
      });
      expect(currentSrc()).toContain(`cc_image_retry=${attempt}`);
      if (attempt < IMAGE_RETRY_DELAYS_MS.length) {
        act(() => {
          expect(latest?.fallBackToNetwork()).toBe(true);
        });
        expect(currentSrc()).toBe("");
      }
    }

    act(() => {
      expect(latest?.fallBackToNetwork()).toBe(false);
    });
    expect(cacheMocks.remove).toHaveBeenCalledWith(source);
  });

  it("uses the direct network source when the persistent cache cannot load", async () => {
    const source = "https://api.catalystcash.app/api/brand-assets/institution/chase?domain=chase.com";
    cacheMocks.load.mockRejectedValueOnce(new Error("cache unavailable"));

    render(source);
    await flushImageLoad();

    expect(currentSrc()).toBe(source);
    expect(latest?.isObjectUrl).toBe(false);
  });

  it("cancels a pending retry when the source changes", async () => {
    const first = "https://api.catalystcash.app/api/brand-assets/institution/ally?domain=ally.com";
    const second = "https://api.catalystcash.app/api/brand-assets/institution/chase?domain=chase.com";
    render(first);
    await flushImageLoad();

    act(() => {
      latest?.fallBackToNetwork();
      latest?.fallBackToNetwork();
    });
    render(second);
    await flushImageLoad();

    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    expect(currentSrc()).toBe("blob:cached-2");
    expect(currentSrc()).not.toContain("cc_image_retry");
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
