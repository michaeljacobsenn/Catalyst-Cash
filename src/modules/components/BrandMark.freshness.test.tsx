/* @vitest-environment jsdom */

// Deadline-driven refresh through the real BrandMark, for the consumers that
// were left out of it.
//
// Institution and issuer marks already leased a persistent session blob, so
// they picked up the verification deadline when it was added. Asset tickers and
// merchants the registry recognises did not: they fetched a remote brand image
// on every mount with no lease and no deadline, however old the bytes were.
//
// The line is the identity, not the kind. A canonical domain is stable enough
// to age; a transaction label is not, and a label-derived URL must never reach
// the durable cache.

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
} from "../hooks/usePersistentImageSource.js";
import { __resetLoadedBrandImageSrcsForTests } from "../hooks/useBrandMarkImageSource.js";
import { BrandMark } from "./BrandMark.js";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement | null = null;
let objectUrlSequence = 0;
let verifiedAt = 0;

async function flush() {
  await act(async () => {
    for (let index = 0; index < 25; index += 1) await Promise.resolve();
  });
}

function mount(node: React.ReactElement) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root?.render(node);
  });
}

function renderedImageSrc() {
  return container?.querySelector("img")?.getAttribute("src") || "";
}

/** A durable hit whose recorded verification is `ageMs` old. */
function seedDurable(ageMs: number, { replacement = "replacement" }: { replacement?: string | null } = {}) {
  verifiedAt = Date.now() - ageMs;
  cacheMocks.read.mockResolvedValue(new Blob(["durable"], { type: "image/png" }));
  cacheMocks.readRecord.mockResolvedValue({ verifiedAt });
  cacheMocks.revalidate.mockResolvedValue(
    replacement === null ? null : new Blob([replacement], { type: "image/png" }),
  );
}

beforeEach(() => {
  cacheMocks.read.mockReset().mockResolvedValue(null);
  cacheMocks.readRecord.mockReset().mockResolvedValue(null);
  cacheMocks.isDue.mockReset().mockImplementation(
    (record: { verifiedAt?: number }, maxAgeMs: number) =>
      typeof record?.verifiedAt !== "number" || Date.now() - record.verifiedAt >= maxAgeMs,
  );
  cacheMocks.revalidate.mockReset().mockResolvedValue(null);
  cacheMocks.fetch.mockReset().mockResolvedValue(new Blob(["network"], { type: "image/png" }));
  cacheMocks.store.mockReset().mockResolvedValue(undefined);
  __setSessionImageBlobDecoderForTests(vi.fn(async () => true));
  objectUrlSequence = 0;
  Object.defineProperty(URL, "createObjectURL", {
    configurable: true,
    value: vi.fn(() => `blob:brand-${++objectUrlSequence}`),
  });
  Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: vi.fn() });
});

afterEach(() => {
  if (root) act(() => root?.unmount());
  root = null;
  container?.remove();
  container = null;
  __resetSessionImageSourcesForTests();
  __resetLoadedBrandImageSrcsForTests();
  vi.restoreAllMocks();
});

describe("canonical-identity marks get the verification deadline", () => {
  it("refreshes an overdue asset ticker mark", async () => {
    // BTC resolves bitcoin.org from the asset registry. Before this, an asset
    // mark was never persistable, so its bytes aged forever.
    seedDurable(90 * DAY);
    mount(<BrandMark identifier="BTC" kind="asset" size="md" fallback="BTC" imageLoading="eager" />);
    await flush();
    await flush();

    expect(cacheMocks.revalidate).toHaveBeenCalledTimes(1);
    expect(renderedImageSrc()).toBe("blob:brand-2");
  });

  it("refreshes an overdue merchant mark the registry recognises", async () => {
    // AWS resolves a canonical domain and has no bundled asset, so it is the
    // merchant case that actually reaches the remote path.
    seedDurable(90 * DAY);
    mount(<BrandMark identifier="AWS" kind="merchant" size="md" fallback="AWS" imageLoading="eager" />);
    await flush();
    await flush();

    expect(cacheMocks.revalidate).toHaveBeenCalledTimes(1);
    expect(renderedImageSrc()).toBe("blob:brand-2");
  });

  it("still refreshes an overdue institution mark", async () => {
    seedDurable(90 * DAY);
    mount(<BrandMark identifier="Chase" kind="institution" size="md" fallback="Chase" imageLoading="eager" />);
    await flush();
    await flush();
    expect(cacheMocks.revalidate).toHaveBeenCalledTimes(1);
  });

  it("asks nothing of the origin when the durable copy is inside its window", async () => {
    seedDurable(DAY);
    mount(<BrandMark identifier="BTC" kind="asset" size="md" fallback="BTC" imageLoading="eager" />);
    await flush();
    await flush();
    expect(cacheMocks.revalidate).not.toHaveBeenCalled();
    expect(renderedImageSrc()).toBe("blob:brand-1");
  });
});

describe("a transaction label is not an identity", () => {
  it("never persists or ages a label-derived merchant URL", async () => {
    // "Joe's Diner" resolves no canonical domain but reads as a brand name, so
    // the URL carries label=... and is resolved server-side. Persisting
    // it would fill the durable cache with single-use keys made of user text,
    // and there is no stable identity for a deadline to attach to.
    seedDurable(90 * DAY);
    mount(<BrandMark identifier="Joe's Diner" kind="merchant" size="md" fallback="Joe's Diner" imageLoading="eager" />);
    await flush();
    await flush();

    expect(cacheMocks.read).not.toHaveBeenCalled();
    expect(cacheMocks.readRecord).not.toHaveBeenCalled();
    expect(cacheMocks.revalidate).not.toHaveBeenCalled();
    expect(cacheMocks.store).not.toHaveBeenCalled();
  });

  it("still renders the label-derived mark from the network", async () => {
    // Excluded from the durable cache, not from the screen.
    mount(<BrandMark identifier="Joe's Diner" kind="merchant" size="md" fallback="Joe's Diner" imageLoading="eager" />);
    await flush();
    const rendered = renderedImageSrc();
    expect(rendered).toContain("/api/brand-assets/merchant/");
    expect(rendered).toContain("label=");
    expect(rendered).not.toContain("domain=");
  });
});

describe("a replacement that cannot be trusted changes nothing", () => {
  it("keeps the known-good mark when the replacement does not decode", async () => {
    // revalidate returns null for corrupt bytes, an origin failure and a newer
    // verification alike; the leased image must survive all three.
    seedDurable(90 * DAY, { replacement: null });
    mount(<BrandMark identifier="AWS" kind="merchant" size="md" fallback="AWS" imageLoading="eager" />);
    await flush();
    await flush();

    expect(cacheMocks.revalidate).toHaveBeenCalledTimes(1);
    expect(renderedImageSrc()).toBe("blob:brand-1");
    expect(objectUrlSequence).toBe(1);
  });

  it("keeps the known-good mark when the origin is unreachable", async () => {
    seedDurable(90 * DAY);
    cacheMocks.revalidate.mockRejectedValue(new Error("offline"));
    mount(<BrandMark identifier="BTC" kind="asset" size="md" fallback="BTC" imageLoading="eager" />);
    await flush();
    await flush();

    expect(renderedImageSrc()).toBe("blob:brand-1");
  });
});

describe("existing mark behaviour is preserved", () => {
  it("does not load a lazy mark that is nowhere near the viewport", async () => {
    // jsdom has no IntersectionObserver, and useNearViewport treats its absence
    // as "assume visible". Stubbing one that never intersects is what actually
    // exercises the deferred path.
    class NeverIntersects {
      observe() {}
      disconnect() {}
    }
    Object.defineProperty(globalThis, "IntersectionObserver", { configurable: true, value: NeverIntersects });
    seedDurable(90 * DAY);
    mount(<BrandMark identifier="AWS" kind="merchant" size="md" fallback="AWS" imageLoading="lazy" />);
    await flush();
    // Deferred: the placeholder renders, but neither the durable read nor the
    // deadline check has run.
    expect(renderedImageSrc()).not.toContain("/api/brand-assets/");
    expect(cacheMocks.read).not.toHaveBeenCalled();
    expect(cacheMocks.revalidate).not.toHaveBeenCalled();
    Reflect.deleteProperty(globalThis, "IntersectionObserver");
  });

  it("prefers the bundled asset for a merchant that has one", async () => {
    // Source ordering is unchanged: a bundled merchant mark never reaches the
    // remote path, so nothing about it is persisted or aged.
    seedDurable(90 * DAY);
    mount(<BrandMark identifier="Amazon" kind="merchant" size="md" fallback="Amazon" imageLoading="eager" />);
    await flush();
    expect(renderedImageSrc()).not.toContain("/api/brand-assets/");
    expect(cacheMocks.revalidate).not.toHaveBeenCalled();
  });
});
