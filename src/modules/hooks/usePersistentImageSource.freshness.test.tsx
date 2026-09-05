/* @vitest-environment jsdom */

// Freshness proven through the real consumer path.
//
// The stable-URL revalidation helper was added to imageBlobCache first and
// tested there, which established nothing about what a user sees: no production
// caller invoked it, so a 90-day-old logo still rendered from the durable cache
// with zero fetches. These tests seed old durable data, render through the
// actual hook, advance the clock and assert the rendered object URL changes.

import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const DAY = 24 * 60 * 60 * 1000;

const cacheMocks = vi.hoisted(() => ({
  read: vi.fn(),
  readRecord: vi.fn(),
  isDue: vi.fn(),
  revalidate: vi.fn(),
  fetch: vi.fn(),
  store: vi.fn(),
}));

vi.mock("../imageBlobCache.js", () => ({
  imageBlobCache: cacheMocks,
  isRemoteImageUrl: (url: string | null | undefined) => /^https?:\/\//i.test(String(url || "")),
  DEFAULT_IMAGE_REVALIDATE_AFTER_MS: 7 * 24 * 60 * 60 * 1000,
}));

import {
  __resetSessionImageSourcesForTests,
  __setSessionImageBlobDecoderForTests,
  usePersistentImageSource,
} from "./usePersistentImageSource";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const SOURCE = "https://logo.example/brand.png";

let root: Root | null = null;
let container: HTMLDivElement | null = null;
let objectUrlSequence = 0;
let revokedUrls: string[] = [];

function Client({ source = SOURCE }: { source?: string }) {
  const value = usePersistentImageSource(source, true);
  return <span data-client="primary" data-current-src={value.src || ""} />;
}

function render(source = SOURCE) {
  if (!container) {
    container = document.createElement("div");
    document.body.appendChild(container);
  }
  if (!root) root = createRoot(container);
  act(() => {
    root?.render(<Client source={source} />);
  });
}

function renderTwo() {
  if (!container) {
    container = document.createElement("div");
    document.body.appendChild(container);
  }
  if (!root) root = createRoot(container);
  act(() => {
    root?.render(<><Client /><Client /></>);
  });
}

async function flush() {
  await act(async () => {
    for (let index = 0; index < 20; index += 1) await Promise.resolve();
  });
}

function currentSrc() {
  return container?.querySelector('[data-client="primary"]')?.getAttribute("data-current-src") || "";
}

beforeEach(() => {
  cacheMocks.read.mockReset();
  cacheMocks.readRecord.mockReset();
  cacheMocks.isDue.mockReset();
  cacheMocks.revalidate.mockReset();
  cacheMocks.fetch.mockReset().mockResolvedValue(new Blob(["network"], { type: "image/png" }));
  cacheMocks.store.mockReset().mockResolvedValue(undefined);
  __setSessionImageBlobDecoderForTests(vi.fn(async () => true));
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
});

afterEach(() => {
  if (root) act(() => root?.unmount());
  root = null;
  container?.remove();
  container = null;
  __resetSessionImageSourcesForTests();
  vi.restoreAllMocks();
});

/** A durable hit whose recorded verification time is `ageMs` old. */
function seedDurable(ageMs: number, { replacement = true } = {}) {
  cacheMocks.read.mockResolvedValue(new Blob(["durable"], { type: "image/png" }));
  cacheMocks.readRecord.mockResolvedValue({ verifiedAt: Date.now() - ageMs });
  cacheMocks.isDue.mockImplementation((record: { verifiedAt?: number }, maxAgeMs: number) =>
    typeof record?.verifiedAt !== "number" || Date.now() - record.verifiedAt >= maxAgeMs);
  cacheMocks.revalidate.mockResolvedValue(
    replacement ? new Blob(["replacement"], { type: "image/png" }) : null,
  );
}

describe("image freshness through the real consumer path", () => {
  it("renders a fresh durable image and never asks the origin", async () => {
    seedDurable(DAY);
    render();
    await flush();
    expect(currentSrc()).toBe("blob:img-1");
    expect(cacheMocks.revalidate).not.toHaveBeenCalled();
  });

  it("replaces an overdue logo in the rendered output", async () => {
    // The behaviour the baseline probe found missing: a 90-day-old durable entry
    // rendered forever with zero fetches.
    seedDurable(90 * DAY);
    render();
    await flush();
    await flush();
    expect(cacheMocks.revalidate).toHaveBeenCalledWith(SOURCE, SOURCE);
    // The rendered source is the replacement, not the stale durable copy. Two
    // object URLs exist because the first was created for the durable blob and
    // the second for the decoded replacement.
    expect(objectUrlSequence).toBe(2);
    expect(currentSrc()).toBe("blob:img-2");
  });

  it("never shows a fallback while the replacement is being fetched", async () => {
    seedDurable(90 * DAY);
    const seen: string[] = [];
    render();
    await flush();
    seen.push(currentSrc());
    await flush();
    seen.push(currentSrc());
    // Every observed value is a real object URL. The known-good image renders
    // continuously until the replacement is decoded and promoted.
    expect(seen.every((value) => value.startsWith("blob:img-"))).toBe(true);
  });

  it("never revokes the object URL that is currently rendered", async () => {
    // The old URL is revoked, but only after every consumer has adopted the
    // replacement and released its lease. What must never happen is the visible
    // src pointing at a revoked URL.
    seedDurable(90 * DAY);
    render();
    await flush();
    expect(revokedUrls).not.toContain(currentSrc());
    await flush();
    expect(currentSrc()).toBe("blob:img-2");
    expect(revokedUrls).not.toContain(currentSrc());
  });

  it("keeps a replaced entry alive while another consumer still holds it", async () => {
    // Two mounted consumers, one of which stops receiving replacements. The
    // retired entry must survive until its lease is released rather than being
    // disposed under a live render.
    seedDurable(90 * DAY);
    renderTwo();
    await flush();
    await flush();
    const rendered = container?.querySelectorAll('[data-client="primary"]') || [];
    for (const node of rendered) {
      const src = node.getAttribute("data-current-src") || "";
      expect(revokedUrls).not.toContain(src);
    }
  });

  it("collapses concurrent mounts into one revalidation", async () => {
    seedDurable(90 * DAY);
    renderTwo();
    await flush();
    await flush();
    expect(cacheMocks.revalidate).toHaveBeenCalledTimes(1);
  });

  it("keeps rendering the known-good image when revalidation yields nothing", async () => {
    // Origin failure, corrupt bytes and a newer verification all arrive here as
    // a null replacement.
    seedDurable(90 * DAY, { replacement: false });
    render();
    await flush();
    await flush();
    expect(cacheMocks.revalidate).toHaveBeenCalledTimes(1);
    expect(currentSrc()).toBe("blob:img-1");
    expect(objectUrlSequence).toBe(1);
    expect(revokedUrls).toEqual([]);
  });

  it("revalidates a legacy durable entry that records no verification time", async () => {
    cacheMocks.read.mockResolvedValue(new Blob(["durable"], { type: "image/png" }));
    cacheMocks.readRecord.mockResolvedValue({});
    cacheMocks.isDue.mockReturnValue(true);
    cacheMocks.revalidate.mockResolvedValue(new Blob(["replacement"], { type: "image/png" }));
    render();
    await flush();
    await flush();
    expect(cacheMocks.revalidate).toHaveBeenCalledTimes(1);
    expect(currentSrc()).toBe("blob:img-2");
  });

  it("does not run a deadline check when the image came from the network", async () => {
    // A cold load has just been verified; asking again immediately would be a
    // redundant fetch on first paint.
    cacheMocks.read.mockResolvedValue(null);
    cacheMocks.readRecord.mockResolvedValue({ verifiedAt: Date.now() });
    cacheMocks.isDue.mockReturnValue(false);
    cacheMocks.revalidate.mockResolvedValue(null);
    render();
    await flush();
    expect(cacheMocks.fetch).toHaveBeenCalled();
    expect(cacheMocks.revalidate).not.toHaveBeenCalled();
  });
});
