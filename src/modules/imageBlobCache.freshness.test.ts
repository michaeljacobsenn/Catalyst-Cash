import { describe, expect, it, vi } from "vitest";

import {
  DEFAULT_IMAGE_REVALIDATE_AFTER_MS,
  createImageBlobCache,
  type ImageBlobCacheRecord,
} from "./imageBlobCache";

const URL_A = "https://logo.example/brand.png";
const DAY = 24 * 60 * 60 * 1000;

function blobOf(text: string, type = "image/png") {
  return new Blob([text], { type });
}

function memoryStorage(seed: ImageBlobCacheRecord[] = []) {
  const map = new Map(seed.map((record) => [record.url, record]));
  return {
    map,
    async get(url: string) {
      return map.get(url) || null;
    },
    async put(record: ImageBlobCacheRecord) {
      map.set(record.url, record);
    },
    async delete(url: string) {
      map.delete(url);
    },
    async entries() {
      return [...map.values()];
    },
  };
}

function harness({
  seed = [],
  responses = ["fresh-bytes"],
  startAt = 1_000_000,
  decode = async () => true,
  failFetch = false,
} = {}) {
  let clock = startAt;
  let fetchCount = 0;
  const storage = memoryStorage(seed as ImageBlobCacheRecord[]);
  const cache = createImageBlobCache({
    storage,
    now: () => clock,
    decodeImage: decode,
    fetchImage: async () => {
      fetchCount += 1;
      if (failFetch) throw new Error("origin unavailable");
      const body = responses[Math.min(fetchCount - 1, responses.length - 1)];
      return { ok: true, blob: async () => blobOf(body) } as unknown as Response;
    },
  });
  return {
    cache,
    storage,
    advance: (ms: number) => {
      clock += ms;
    },
    at: () => clock,
    fetches: () => fetchCount,
  };
}

function seededRecord(overrides: Partial<ImageBlobCacheRecord> = {}): ImageBlobCacheRecord {
  const blob = blobOf("cached-bytes");
  return {
    url: URL_A,
    blob,
    size: blob.size,
    lastAccessed: 1_000_000,
    verifiedAt: 1_000_000,
    ...overrides,
  };
}

describe("stable-URL image freshness", () => {
  it("serves a fresh cached image without touching the network", async () => {
    const h = harness({ seed: [seededRecord()] });
    h.advance(DAY);
    const result = await h.cache.loadFresh(URL_A);
    expect(result.state).toBe("FRESH");
    expect(h.fetches()).toBe(0);
    expect(result.revalidation).toBeUndefined();
  });

  it("revalidates the same URL once it passes its deadline", async () => {
    // The exact gap the baseline probe found: a valid same-URL blob was reused
    // indefinitely because nothing recorded when it was last confirmed.
    const h = harness({ seed: [seededRecord()], responses: ["replacement-bytes"] });
    h.advance(DEFAULT_IMAGE_REVALIDATE_AFTER_MS + 1);
    const result = await h.cache.loadFresh(URL_A);
    expect(result.state).toBe("DUE");
    // The known-good image is served immediately, not withheld pending a fetch.
    expect(await result.blob.text()).toBe("cached-bytes");
    const replacement = await result.revalidation;
    expect(await replacement?.text()).toBe("replacement-bytes");
    expect(h.fetches()).toBe(1);
    expect(await (await h.cache.read(URL_A))?.text()).toBe("replacement-bytes");
  });

  it("does not let reads postpone the deadline", async () => {
    // A frequently rendered logo must not be the one that never gets rechecked.
    const h = harness({ seed: [seededRecord()] });
    for (let day = 0; day < 6; day += 1) {
      h.advance(DAY);
      const result = await h.cache.loadFresh(URL_A);
      expect(result.state).toBe("FRESH");
    }
    expect(h.fetches()).toBe(0);
    h.advance(2 * DAY);
    const due = await h.cache.loadFresh(URL_A);
    expect(due.state).toBe("DUE");
    await due.revalidation;
    expect(h.fetches()).toBe(1);
    // The LRU position did move; only the verification time was preserved.
    expect(h.storage.map.get(URL_A)?.lastAccessed).toBe(h.at());
  });

  it("revalidates a legacy entry with no recorded age once, without wiping it", async () => {
    const legacy = seededRecord();
    delete legacy.verifiedAt;
    const h = harness({ seed: [legacy], responses: ["replacement-bytes"] });
    const result = await h.cache.loadFresh(URL_A);
    expect(result.state).toBe("UNKNOWN_AGE");
    expect(await result.blob.text()).toBe("cached-bytes");
    await result.revalidation;
    expect(h.fetches()).toBe(1);
    expect(h.storage.map.get(URL_A)?.verifiedAt).toBe(h.at());
  });

  it("collapses concurrent mounts into one revalidation", async () => {
    const h = harness({ seed: [seededRecord()], responses: ["replacement-bytes"] });
    h.advance(DEFAULT_IMAGE_REVALIDATE_AFTER_MS + 1);
    const results = await Promise.all([
      h.cache.loadFresh(URL_A),
      h.cache.loadFresh(URL_A),
      h.cache.loadFresh(URL_A),
    ]);
    await Promise.all(results.map((entry) => entry.revalidation));
    expect(h.fetches()).toBe(1);
  });

  it("keeps the valid image when a replacement does not decode", async () => {
    const h = harness({
      seed: [seededRecord()],
      responses: ["corrupt-bytes"],
      decode: async (blob) => (await blob.text()) !== "corrupt-bytes",
    });
    h.advance(DEFAULT_IMAGE_REVALIDATE_AFTER_MS + 1);
    const result = await h.cache.loadFresh(URL_A);
    expect(await result.revalidation).toBeNull();
    // Still the original, still leasable.
    expect(await (await h.cache.read(URL_A))?.text()).toBe("cached-bytes");
  });

  it("keeps the valid image when the origin fails, and backs off", async () => {
    const h = harness({ seed: [seededRecord()], failFetch: true });
    h.advance(DEFAULT_IMAGE_REVALIDATE_AFTER_MS + 1);
    expect(await (await h.cache.loadFresh(URL_A)).revalidation).toBeNull();
    expect(await (await h.cache.read(URL_A))?.text()).toBe("cached-bytes");
    expect(h.fetches()).toBe(1);

    // A failing origin must not be retried on every render.
    await (await h.cache.loadFresh(URL_A)).revalidation;
    await (await h.cache.loadFresh(URL_A)).revalidation;
    expect(h.fetches()).toBe(1);
  });

  it("retries after the backoff window expires", async () => {
    const h = harness({ seed: [seededRecord()], failFetch: true, });
    h.advance(DEFAULT_IMAGE_REVALIDATE_AFTER_MS + 1);
    await (await h.cache.loadFresh(URL_A)).revalidation;
    expect(h.fetches()).toBe(1);
    h.advance(31 * 60 * 1000);
    await (await h.cache.loadFresh(URL_A)).revalidation;
    expect(h.fetches()).toBe(2);
  });

  it("refuses to let an older response overwrite a newer verification", async () => {
    const h = harness({ seed: [seededRecord()], responses: ["slow-bytes"] });
    h.advance(DEFAULT_IMAGE_REVALIDATE_AFTER_MS + 1);
    const inFlight = h.cache.revalidate(URL_A);
    // A newer verification lands while the first response is still in flight.
    h.advance(1000);
    await h.cache.store(URL_A, blobOf("newer-bytes"), h.at());
    expect(await inFlight).toBeNull();
    expect(await (await h.cache.read(URL_A))?.text()).toBe("newer-bytes");
  });

  it("removes a revoked image immediately rather than waiting for a deadline", async () => {
    const h = harness({ seed: [seededRecord()] });
    const outcome = await h.cache.revoke(URL_A);
    expect(outcome).toEqual({ deleted: true, reason: null });
    expect(await h.cache.read(URL_A)).toBeNull();
    expect(h.storage.map.has(URL_A)).toBe(false);
  });

  it("does not let an in-flight revalidation resurrect a revoked image", async () => {
    // Dropping the promise-map entry does not cancel the task behind it. Before
    // this fence, revoking mid-flight and then letting the response land wrote
    // the revoked URL straight back.
    let release: (value: unknown) => void = () => {};
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    const storage = memoryStorage([seededRecord()]);
    let clock = 1_000_000;
    const cache = createImageBlobCache({
      storage,
      now: () => clock,
      decodeImage: async () => true,
      fetchImage: async () => {
        await gate;
        return { ok: true, blob: async () => blobOf("replacement") } as unknown as Response;
      },
    });
    clock += DEFAULT_IMAGE_REVALIDATE_AFTER_MS + 1;
    const inFlight = cache.revalidate(URL_A);
    await cache.revoke(URL_A);
    expect(storage.map.has(URL_A)).toBe(false);
    release(null);
    expect(await inFlight).toBeNull();
    expect(storage.map.has(URL_A)).toBe(false);
    expect(await cache.read(URL_A)).toBeNull();
  });

  it("keeps a revoked URL unreadable even when the durable delete fails", async () => {
    const storage = memoryStorage([seededRecord()]);
    storage.delete = async () => {
      throw new Error("quota");
    };
    const cache = createImageBlobCache({
      storage,
      now: () => 1_000_000,
      decodeImage: async () => true,
      fetchImage: async () => ({ ok: true, blob: async () => blobOf("x") }) as unknown as Response,
    });
    // A failed delete is reported rather than swallowed, because it is not
    // detectable later as invalid image bytes.
    expect(await cache.revoke(URL_A)).toEqual({ deleted: false, reason: "DURABLE_DELETE_FAILED" });
    expect(await cache.read(URL_A)).toBeNull();
  });

  it("does not let an in-flight cold load write a revoked URL", async () => {
    let release: (value: unknown) => void = () => {};
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    const storage = memoryStorage();
    const cache = createImageBlobCache({
      storage,
      now: () => 1_000_000,
      decodeImage: async () => true,
      fetchImage: async () => {
        await gate;
        return { ok: true, blob: async () => blobOf("late") } as unknown as Response;
      },
    });
    const loading = cache.load(URL_A);
    await cache.revoke(URL_A);
    release(null);
    await loading;
    expect(storage.map.has(URL_A)).toBe(false);
  });

  it("treats an undecodable platform as unverified rather than as a pass", async () => {
    // The decoder returning true when no decoder exists would certify a corrupt
    // replacement on exactly the platforms that cannot check it.
    const h = harness({
      seed: [seededRecord()],
      responses: ["replacement"],
      decode: async () => "UNVERIFIED" as const,
    });
    h.advance(DEFAULT_IMAGE_REVALIDATE_AFTER_MS + 1);
    expect(await (await h.cache.loadFresh(URL_A)).revalidation).toBeNull();
    expect(await (await h.cache.read(URL_A))?.text()).toBe("cached-bytes");
  });

  it("fetches and records a verification time for a URL it has never seen", async () => {
    const h = harness({ responses: ["first-bytes"] });
    const result = await h.cache.loadFresh(URL_A);
    expect(result.state).toBe("FETCHED");
    expect(await result.blob.text()).toBe("first-bytes");
    expect(h.storage.map.get(URL_A)?.verifiedAt).toBe(h.at());
  });

  it("survives a storage that throws on every operation", async () => {
    const throwing = {
      async get() {
        throw new Error("quota");
      },
      async put() {
        throw new Error("quota");
      },
      async delete() {
        throw new Error("quota");
      },
      async entries() {
        throw new Error("quota");
      },
    };
    let fetches = 0;
    const cache = createImageBlobCache({
      storage: throwing,
      now: () => 1,
      decodeImage: async () => true,
      fetchImage: async () => {
        fetches += 1;
        return { ok: true, blob: async () => blobOf("bytes") } as unknown as Response;
      },
    });
    const result = await cache.loadFresh(URL_A);
    expect(await result.blob.text()).toBe("bytes");
    expect(fetches).toBe(1);
    // Revocation reports the failed durable delete rather than swallowing it.
    await expect(cache.revoke(URL_A)).resolves.toEqual({
      deleted: false,
      reason: "DURABLE_DELETE_FAILED",
    });
  });

  it("reports whether an entry is due without performing any work", () => {
    const h = harness();
    const record = seededRecord({ verifiedAt: h.at() });
    expect(h.cache.isDue(record, DEFAULT_IMAGE_REVALIDATE_AFTER_MS)).toBe(false);
    h.advance(DEFAULT_IMAGE_REVALIDATE_AFTER_MS);
    expect(h.cache.isDue(record, DEFAULT_IMAGE_REVALIDATE_AFTER_MS)).toBe(true);
    const legacy = seededRecord();
    delete legacy.verifiedAt;
    expect(h.cache.isDue(legacy, DEFAULT_IMAGE_REVALIDATE_AFTER_MS)).toBe(true);
  });

  it("still decodes on the explicit refresh path", async () => {
    const h = harness({
      seed: [seededRecord()],
      responses: ["corrupt-bytes"],
      decode: async (blob) => (await blob.text()) !== "corrupt-bytes",
    });
    await expect(h.cache.refresh(URL_A)).rejects.toThrow(/did not decode/);
    expect(await (await h.cache.read(URL_A))?.text()).toBe("cached-bytes");
  });

  it("does not add a cache-busting parameter on every render", async () => {
    // Warm navigation must reuse the same key, not mint a new URL each time.
    const seen: string[] = [];
    const storage = memoryStorage([seededRecord()]);
    let clock = 1_000_000;
    const cache = createImageBlobCache({
      storage,
      now: () => clock,
      decodeImage: async () => true,
      fetchImage: async (url: string) => {
        seen.push(url);
        return { ok: true, blob: async () => blobOf("bytes") } as unknown as Response;
      },
    });
    clock += DEFAULT_IMAGE_REVALIDATE_AFTER_MS + 1;
    await (await cache.loadFresh(URL_A)).revalidation;
    clock += DEFAULT_IMAGE_REVALIDATE_AFTER_MS + 1;
    await (await cache.loadFresh(URL_A)).revalidation;
    expect(seen).toEqual([URL_A, URL_A]);
  });
});

describe("existing behaviour is preserved", () => {
  it("keeps load returning a cached blob with a single fetch", async () => {
    const h = harness({ responses: ["bytes"] });
    expect(await (await h.cache.load(URL_A)).text()).toBe("bytes");
    expect(await (await h.cache.load(URL_A)).text()).toBe("bytes");
    expect(h.fetches()).toBe(1);
  });

  it("rejects non-remote URLs", async () => {
    const h = harness();
    await expect(h.cache.loadFresh("/local.png")).rejects.toThrow(/remote image URLs/);
  });

  it("evicts by least recently accessed once over budget", async () => {
    const storage = memoryStorage();
    const cache = createImageBlobCache({
      storage,
      now: () => 5,
      maxBytes: 20,
      maxEntryBytes: 20,
      decodeImage: async () => true,
      fetchImage: async () => ({ ok: true, blob: async () => blobOf("0123456789") }) as unknown as Response,
    });
    await cache.store("https://a.example/1.png", blobOf("0123456789"), 1);
    await cache.store("https://a.example/2.png", blobOf("0123456789"), 2);
    await cache.store("https://a.example/3.png", blobOf("0123456789"), 3);
    const remaining = await storage.entries();
    expect(remaining.length).toBeLessThan(3);
  });
});

describe("no network in the fresh path", () => {
  it("performs zero fetches across repeated warm reads inside the window", async () => {
    const fetchSpy = vi.fn();
    const storage = memoryStorage([seededRecord()]);
    let clock = 1_000_000;
    const cache = createImageBlobCache({
      storage,
      now: () => clock,
      decodeImage: async () => true,
      fetchImage: async (...args: unknown[]) => {
        fetchSpy(...args);
        return { ok: true, blob: async () => blobOf("bytes") } as unknown as Response;
      },
    });
    for (let index = 0; index < 25; index += 1) {
      clock += 60 * 1000;
      const result = await cache.loadFresh(URL_A);
      expect(result.state).toBe("FRESH");
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
