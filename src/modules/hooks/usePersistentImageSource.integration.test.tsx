/* @vitest-environment jsdom */

// One bounded end-to-end path: the real cache, the real session decoder, the
// real hook. Only the two things a test cannot have — the network and durable
// storage — are substituted.
//
// The suites beside this one mock imageBlobCache wholesale, which proves the
// wiring but not that the pieces agree with each other: a mock cannot disagree
// with itself about what "due" means, what revalidate returns, or whether a
// replacement was actually written down.

import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const DAY = 24 * 60 * 60 * 1000;
const SOURCE = "https://logo.example/brand.png";

const wired = vi.hoisted(() => ({
  records: new Map<string, { url: string; blob: Blob; size: number; lastAccessed: number; verifiedAt?: number }>(),
  requests: [] as string[],
  body: "replacement-bytes",
  decodable: true,
}));

vi.mock("../imageBlobCache.js", async () => {
  const actual = await vi.importActual<typeof import("../imageBlobCache")>("../imageBlobCache.js");
  const storage = {
    async get(url: string) {
      return wired.records.get(url) || null;
    },
    async put(record: { url: string }) {
      wired.records.set(record.url, record as never);
    },
    async delete(url: string) {
      wired.records.delete(url);
    },
    async entries() {
      return [...wired.records.values()];
    },
  };
  return {
    ...actual,
    imageBlobCache: actual.createImageBlobCache({
      storage: storage as never,
      revocationStore: null,
      fetchImage: async (url: string) => {
        wired.requests.push(url);
        return {
          ok: true,
          blob: async () => new Blob([wired.body], { type: "image/png" }),
        } as unknown as Response;
      },
    }),
  };
});

import { imageBlobCache } from "../imageBlobCache.js";
import { __resetSessionImageSourcesForTests, usePersistentImageSource } from "./usePersistentImageSource";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement | null = null;
let objectUrlSequence = 0;
let revokedUrls: string[] = [];

function Client() {
  const value = usePersistentImageSource(SOURCE, true);
  return <span data-client="primary" data-current-src={value.src || ""} />;
}

async function flush() {
  await act(async () => {
    for (let index = 0; index < 40; index += 1) await Promise.resolve();
  });
}

function currentSrc() {
  return container?.querySelector('[data-client="primary"]')?.getAttribute("data-current-src") || "";
}

beforeEach(() => {
  wired.records.clear();
  wired.requests.length = 0;
  wired.body = "replacement-bytes";
  wired.decodable = true;
  objectUrlSequence = 0;
  revokedUrls = [];
  Object.defineProperty(URL, "createObjectURL", {
    configurable: true,
    value: vi.fn(() => `blob:img-${++objectUrlSequence}`),
  });
  Object.defineProperty(URL, "revokeObjectURL", {
    configurable: true,
    value: vi.fn((url: string) => {
      revokedUrls.push(url);
    }),
  });
  // The one platform primitive jsdom lacks. Both the cache's decode check and
  // the session decoder run their real code against it, so a replacement the
  // platform rejects is rejected here for the same reason it would be on a
  // device.
  Object.defineProperty(globalThis, "createImageBitmap", {
    configurable: true,
    value: vi.fn(async (blob: Blob) => {
      if (!wired.decodable && (await blob.text()).includes("corrupt")) throw new Error("not an image");
      return { close: () => undefined };
    }),
  });
});

afterEach(() => {
  if (root) act(() => root?.unmount());
  root = null;
  container?.remove();
  container = null;
  __resetSessionImageSourcesForTests();
  vi.restoreAllMocks();
});

function seedDurable(ageMs: number, text = "durable-bytes") {
  const blob = new Blob([text], { type: "image/png" });
  wired.records.set(SOURCE, {
    url: SOURCE,
    blob,
    size: blob.size,
    lastAccessed: Date.now(),
    verifiedAt: Date.now() - ageMs,
  });
}

function render() {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root?.render(<Client />);
  });
}

describe("freshness end to end with the real cache and decoder", () => {
  it("renders a stale durable logo, then the verified replacement", async () => {
    seedDurable(90 * DAY);
    render();
    const observed: string[] = [];
    for (let index = 0; index < 3; index += 1) {
      await flush();
      observed.push(currentSrc());
    }
    // Every painted value is a decoded object URL. The raw origin URL — the
    // fallback — is never rendered, so the replacement arrives without a flash.
    expect(observed.every((value) => value.startsWith("blob:img-"))).toBe(true);

    expect(wired.requests).toEqual([SOURCE]);
    expect(currentSrc()).toBe("blob:img-2");
    // The replacement really was written down, with a new verification time,
    // so the next session starts fresh rather than refetching.
    const stored = wired.records.get(SOURCE);
    expect(await stored?.blob.text()).toBe("replacement-bytes");
    expect(stored?.verifiedAt).toBeGreaterThan(Date.now() - DAY);
    expect(revokedUrls).not.toContain(currentSrc());
  });

  it("keeps the known-good logo when the origin returns bytes that will not decode", async () => {
    seedDurable(90 * DAY);
    wired.decodable = false;
    wired.body = "corrupt-bytes";
    render();
    await flush();
    await flush();
    await flush();

    expect(wired.requests).toEqual([SOURCE]);
    // Refused, and the durable record is untouched — not replaced, not wiped.
    expect(currentSrc()).toBe("blob:img-1");
    expect(await wired.records.get(SOURCE)?.blob.text()).toBe("durable-bytes");
  });

  it("asks the origin nothing when the durable copy is inside its window", async () => {
    seedDurable(DAY);
    render();
    await flush();
    await flush();
    expect(wired.requests).toEqual([]);
    expect(currentSrc()).toBe("blob:img-1");
  });

  it("does not resurrect a revoked logo through a mounted consumer", async () => {
    seedDurable(90 * DAY);
    render();
    await flush();
    const adopted = currentSrc();
    expect(adopted).toBe("blob:img-1");

    // Withdrawn after a consumer has already adopted it, while the
    // revalidation for it is in flight.
    const outcome = await imageBlobCache.revoke(SOURCE);
    expect(outcome.deleted).toBe(true);
    await flush();
    await flush();

    expect(wired.records.has(SOURCE)).toBe(false);
    expect(imageBlobCache.revokedUrls()).toEqual([SOURCE]);
    // Nothing rendered points at the withdrawn identity's replacement, and the
    // durable record stays gone.
    expect(await imageBlobCache.read(SOURCE)).toBeNull();
  });
});
