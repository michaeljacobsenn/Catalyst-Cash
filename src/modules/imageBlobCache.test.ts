import { describe, expect, it, vi } from "vitest";

import { createImageBlobCache, type ImageBlobCacheRecord, type ImageBlobCacheStorage } from "./imageBlobCache.js";

function createMemoryStorage(seed: ImageBlobCacheRecord[] = []) {
  const records = new Map(seed.map((record) => [record.url, record]));
  const storage: ImageBlobCacheStorage = {
    get: vi.fn(async (url) => records.get(url) || null),
    put: vi.fn(async (record) => { records.set(record.url, record); }),
    delete: vi.fn(async (url) => { records.delete(url); }),
    entries: vi.fn(async () => Array.from(records.values())),
  };
  return { records, storage };
}

function imageResponse(contents: string) {
  return new Response(new Blob([contents], { type: "image/webp" }), { status: 200 });
}

describe("image blob cache", () => {
  it("serves a valid hit without making a network request", async () => {
    const url = "https://catalystcash.app/img/card-art/card.hash.webp";
    const blob = new Blob(["cached"], { type: "image/webp" });
    const { records, storage } = createMemoryStorage([{ url, blob, size: blob.size, lastAccessed: 1 }]);
    const fetchImage = vi.fn();
    const cache = createImageBlobCache({ storage, fetchImage, now: () => 42 });

    await expect(cache.load(url)).resolves.toBe(blob);
    expect(fetchImage).not.toHaveBeenCalled();
    expect(records.get(url)?.lastAccessed).toBe(42);
  });

  it("still serves a valid hit when updating its LRU timestamp fails", async () => {
    const url = "https://catalystcash.app/img/card-art/card.hash.webp";
    const blob = new Blob(["cached"], { type: "image/webp" });
    const { storage } = createMemoryStorage([{ url, blob, size: blob.size, lastAccessed: 1 }]);
    vi.mocked(storage.put).mockRejectedValueOnce(new Error("IndexedDB write temporarily failed"));
    const fetchImage = vi.fn();
    const cache = createImageBlobCache({ storage, fetchImage, now: () => 42 });

    await expect(cache.load(url)).resolves.toBe(blob);
    expect(fetchImage).not.toHaveBeenCalled();
  });

  it("deletes a corrupted entry and falls back to the network", async () => {
    const url = "https://catalystcash.app/img/card-art/card.hash.webp";
    const corruptBlob = new Blob(["not-image"], { type: "text/plain" });
    const { records, storage } = createMemoryStorage([{ url, blob: corruptBlob, size: corruptBlob.size, lastAccessed: 1 }]);
    const fetchImage = vi.fn(async () => imageResponse("fresh-image"));
    const cache = createImageBlobCache({ storage, fetchImage, now: () => 50 });

    const result = await cache.load(url);
    expect(result.type).toBe("image/webp");
    expect(fetchImage).toHaveBeenCalledOnce();
    // objectContaining because every request now also carries an abort signal
    // so a hung origin cannot hold the deduplication slot open forever. The
    // cache mode is still pinned.
    expect(fetchImage).toHaveBeenCalledWith(url, expect.objectContaining({ cache: "default" }));
    expect(storage.delete).toHaveBeenCalledWith(url);
    expect(records.get(url)?.blob).toBe(result);
  });

  it("refreshes through a cache-busted request and stores the result under the canonical URL", async () => {
    const url = "https://catalystcash.app/img/card-art/card.hash.webp";
    const requestUrl = `${url}?cc_image_retry=1`;
    const staleBlob = new Blob(["stale"], { type: "image/webp" });
    const { records, storage } = createMemoryStorage([{ url, blob: staleBlob, size: staleBlob.size, lastAccessed: 1 }]);
    const fetchImage = vi.fn(async () => imageResponse("refreshed"));
    const cache = createImageBlobCache({ storage, fetchImage, now: () => 60 });

    const refreshed = await cache.refresh(url, requestUrl);

    expect(fetchImage).toHaveBeenCalledWith(requestUrl, expect.objectContaining({ cache: "no-store" }));
    expect(records.has(requestUrl)).toBe(false);
    expect(records.get(url)?.blob).toBe(refreshed);
    fetchImage.mockClear();
    await expect(cache.load(url)).resolves.toBe(refreshed);
    expect(fetchImage).not.toHaveBeenCalled();
  });

  it("preserves the last stored blob when a refresh request fails", async () => {
    const url = "https://api.catalystcash.app/api/brand-assets/institution/americanexpress";
    const storedBlob = new Blob(["last-known-good"], { type: "image/png" });
    const { records, storage } = createMemoryStorage([{ url, blob: storedBlob, size: storedBlob.size, lastAccessed: 1 }]);
    const fetchImage = vi.fn(async () => new Response(null, { status: 503 }));
    const cache = createImageBlobCache({ storage, fetchImage });

    await expect(cache.refresh(url, `${url}?cc_image_retry=1`)).rejects.toThrow("Image request failed (503)");

    expect(records.get(url)?.blob).toBe(storedBlob);
    expect(storage.delete).not.toHaveBeenCalled();
  });

  it("evicts the least-recently-used entries when the size cap is exceeded", async () => {
    const firstUrl = "https://catalystcash.app/img/card-art/first.hash.webp";
    const secondUrl = "https://catalystcash.app/img/card-art/second.hash.webp";
    const { records, storage } = createMemoryStorage();
    let timestamp = 1;
    const fetchImage = vi.fn(async (url: string) => imageResponse(url === firstUrl ? "123456" : "abcdef"));
    const cache = createImageBlobCache({ storage, fetchImage, maxBytes: 10, now: () => timestamp++ });

    await cache.load(firstUrl);
    await cache.load(secondUrl);

    expect(records.has(firstUrl)).toBe(false);
    expect(records.has(secondUrl)).toBe(true);
    expect(storage.delete).toHaveBeenCalledWith(firstUrl);
  });
});
