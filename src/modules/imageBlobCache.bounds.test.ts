import { afterEach, describe, expect, it, vi } from "vitest";

import { createImageBlobCache, type ImageBlobCacheRecord } from "./imageBlobCache";

// Bounds and withdrawal, the two ways a cached image goes wrong quietly.
//
// A hung operation does not fail; it occupies the deduplication slot so nothing
// else for that URL can run. A withdrawn image does not error; it comes back.
// Both need probes that hold an operation open at a chosen point, which is why
// these use deferred storage and body promises rather than the simple in-memory
// harness the freshness suite uses.

const URL_A = "https://logo.example/brand.png";
const ALT_URL = "https://proxy.example/brand.png";

function blobOf(text: string, type = "image/png") {
  return new Blob([text], { type });
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function memoryStorage(seed: ImageBlobCacheRecord[] = []) {
  const map = new Map(seed.map((record) => [record.url, record]));
  const calls = { get: 0, put: 0, delete: 0 };
  const hooks: {
    beforeGetResolves?: () => Promise<void>;
    beforePutResolves?: () => Promise<void>;
    failDelete?: boolean;
  } = {};
  return {
    map,
    calls,
    hooks,
    async get(url: string) {
      calls.get += 1;
      if (hooks.beforeGetResolves) await hooks.beforeGetResolves();
      return map.get(url) || null;
    },
    async put(record: ImageBlobCacheRecord) {
      calls.put += 1;
      if (hooks.beforePutResolves) await hooks.beforePutResolves();
      map.set(record.url, record);
    },
    async delete(url: string) {
      calls.delete += 1;
      if (hooks.failDelete) throw new Error("durable delete failed");
      map.delete(url);
    },
    async entries() {
      return [...map.values()];
    },
  };
}

function seededRecord(overrides: Partial<ImageBlobCacheRecord> = {}): ImageBlobCacheRecord {
  const blob = blobOf("cached-bytes");
  return { url: URL_A, blob, size: blob.size, lastAccessed: 1_000, verifiedAt: 1_000, ...overrides };
}

/** A revocation store that lives in the test, standing in for one restart. */
function memoryRevocationStore(initial: string[] = []) {
  let urls = [...initial];
  return {
    read: () => [...urls],
    write: (next: string[]) => {
      urls = [...next];
    },
    contents: () => [...urls],
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("request and decode bounds", () => {
  it("aborts a stalled response body, not just stalled headers", async () => {
    // Headers arrive instantly; the body never does. Clearing the timeout when
    // fetch() resolved left this request unbounded, and its deduplication entry
    // occupied, for as long as the socket survived.
    vi.useFakeTimers();
    let signal: AbortSignal | null = null;
    let fetches = 0;
    const cache = createImageBlobCache({
      storage: memoryStorage(),
      revocationStore: null,
      requestTimeoutMs: 50,
      fetchImage: async (_url, init) => {
        fetches += 1;
        signal = init?.signal || null;
        return {
          ok: true,
          blob: () => new Promise<Blob>((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
          }),
        } as unknown as Response;
      },
    });

    const load = cache.load(URL_A);
    const settled = load.catch((error: Error) => error);
    await vi.advanceTimersByTimeAsync(10);
    expect(signal?.aborted).toBe(false);

    await vi.advanceTimersByTimeAsync(60);
    expect(signal?.aborted).toBe(true);
    expect(String(await settled)).toContain("timed out");

    // The slot is free again: a retry actually reaches the origin instead of
    // being handed the dead promise.
    void cache.load(URL_A).catch(() => undefined);
    await vi.advanceTimersByTimeAsync(60);
    expect(fetches).toBe(2);
  });

  it("bounds a decoder that never settles and keeps the cached image", async () => {
    vi.useFakeTimers();
    const storage = memoryStorage([seededRecord()]);
    let clock = 1_000;
    const cache = createImageBlobCache({
      storage,
      revocationStore: null,
      now: () => clock,
      decodeTimeoutMs: 40,
      failureBackoffMs: 5_000,
      decodeImage: () => new Promise(() => undefined),
      fetchImage: async () => ({ ok: true, blob: async () => blobOf("replacement") }) as unknown as Response,
    });

    const revalidation = cache.revalidate(URL_A);
    await vi.advanceTimersByTimeAsync(80);
    // An unfinished decode is unverified, not corrupt, so nothing is published
    // and the known-good bytes stay exactly where they are.
    expect(await revalidation).toBeNull();
    expect(await (await storage.get(URL_A))?.blob.text()).toBe("cached-bytes");

    clock += 10_000;
    // And the slot is released, so the next attempt is allowed to run.
    const second = cache.revalidate(URL_A);
    await vi.advanceTimersByTimeAsync(80);
    expect(await second).toBeNull();
  });

  it("uses the alternate request URL on a cold load, not only on revalidation", async () => {
    const storage = memoryStorage();
    const requested: string[] = [];
    const cache = createImageBlobCache({
      storage,
      revocationStore: null,
      decodeImage: async () => true,
      fetchImage: async (url) => {
        requested.push(url);
        return { ok: true, blob: async () => blobOf("proxied") } as unknown as Response;
      },
    });

    const result = await cache.loadFresh(URL_A, { requestUrl: ALT_URL });
    expect(result.state).toBe("FETCHED");
    // Routed around the origin as asked, but recorded under the canonical
    // identity so the deadline still belongs to the logo, not to the proxy.
    expect(requested).toEqual([ALT_URL]);
    expect(storage.map.has(URL_A)).toBe(true);
    expect(storage.map.has(ALT_URL)).toBe(false);
  });
});

describe("revocation fences every asynchronous step", () => {
  it("refuses bytes withdrawn while a durable read was in flight", async () => {
    const storage = memoryStorage([seededRecord()]);
    // The delete fails, so the record is still on disk when the read resolves.
    // Only the tombstone check on the far side of the await can refuse it.
    storage.hooks.failDelete = true;
    const gate = deferred<void>();
    storage.hooks.beforeGetResolves = () => gate.promise;
    const cache = createImageBlobCache({ storage, revocationStore: null });

    const reading = cache.readRecord(URL_A);
    // The read passed its pre-await tombstone check before this lands.
    const revocation = cache.revoke(URL_A);
    gate.resolve();
    expect(await reading).toBeNull();
    expect((await revocation).deleted).toBe(false);
    expect(storage.map.has(URL_A)).toBe(true);
  });

  it("removes bytes a revocation overtook mid-write", async () => {
    const storage = memoryStorage();
    const gate = deferred<void>();
    storage.hooks.beforePutResolves = () => gate.promise;
    const cache = createImageBlobCache({ storage, revocationStore: null });

    const storing = cache.store(URL_A, blobOf("late-bytes"));
    const revocation = cache.revoke(URL_A);
    gate.resolve();
    await storing;
    await revocation;
    // A pre-put check alone would have left these bytes durable: the whole
    // duration of the put is unguarded without the check on the far side.
    expect(storage.map.has(URL_A)).toBe(false);
  });

  it("reports a failed durable delete and still refuses the image", async () => {
    const storage = memoryStorage([seededRecord()]);
    storage.hooks.failDelete = true;
    const cache = createImageBlobCache({ storage, revocationStore: null });

    const outcome = await cache.revoke(URL_A);
    expect(outcome).toEqual({ deleted: false, reason: "DURABLE_DELETE_FAILED" });
    // The bytes are still on disk — that is the point of reporting it — but
    // nothing will serve them.
    expect(storage.map.has(URL_A)).toBe(true);
    expect(await cache.read(URL_A)).toBeNull();
    expect(await cache.revalidate(URL_A)).toBeNull();
  });

  it("carries a revocation whose delete failed across a restart", async () => {
    const storage = memoryStorage([seededRecord()]);
    storage.hooks.failDelete = true;
    const revocationStore = memoryRevocationStore();
    const before = createImageBlobCache({ storage, revocationStore });
    expect((await before.revoke(URL_A)).deleted).toBe(false);
    expect(revocationStore.contents()).toEqual([URL_A]);

    // A new session: the in-memory tombstone is gone, the bytes are still on
    // disk, and without the durable record they would simply be served again.
    storage.hooks.failDelete = false;
    const after = createImageBlobCache({ storage, revocationStore });
    expect(after.revokedUrls()).toEqual([URL_A]);
    expect(await after.read(URL_A)).toBeNull();
    // The refused read also retries the delete that failed last time.
    await Promise.resolve();
    await Promise.resolve();
    expect(storage.map.has(URL_A)).toBe(false);

    // And the record clears only on an explicit decision to trust it again.
    after.unrevoke(URL_A);
    expect(revocationStore.contents()).toEqual([]);
  });
});
