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

  it("deletes a corrupted entry and falls back to the network", async () => {
    const url = "https://catalystcash.app/img/card-art/card.hash.webp";
    const corruptBlob = new Blob(["not-image"], { type: "text/plain" });
    const { records, storage } = createMemoryStorage([{ url, blob: corruptBlob, size: corruptBlob.size, lastAccessed: 1 }]);
    const fetchImage = vi.fn(async () => imageResponse("fresh-image"));
    const cache = createImageBlobCache({ storage, fetchImage, now: () => 50 });

    const result = await cache.load(url);
    expect(result.type).toBe("image/webp");
    expect(fetchImage).toHaveBeenCalledOnce();
    expect(storage.delete).toHaveBeenCalledWith(url);
    expect(records.get(url)?.blob).toBe(result);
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
