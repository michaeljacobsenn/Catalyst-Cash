export interface ImageBlobCacheRecord {
  url: string;
  blob: Blob;
  size: number;
  lastAccessed: number;
  // When the bytes behind this URL were last confirmed against the origin.
  // Optional because entries written before revalidation existed have no such
  // time; those are revalidated once rather than discarded, since throwing away
  // a known-good image to learn its age is a worse trade than one fetch.
  verifiedAt?: number;
}

export interface ImageBlobCacheStorage {
  get(url: string): Promise<ImageBlobCacheRecord | null>;
  put(record: ImageBlobCacheRecord): Promise<void>;
  delete(url: string): Promise<void>;
  entries(): Promise<ImageBlobCacheRecord[]>;
}

interface ImageBlobCacheOptions {
  storage?: ImageBlobCacheStorage;
  fetchImage?: (url: string, init?: RequestInit) => Promise<Response>;
  maxBytes?: number;
  maxEntryBytes?: number;
  now?: () => number;
  decodeImage?: (blob: Blob) => Promise<DecodeOutcome | boolean>;
  requestTimeoutMs?: number;
  revalidateAfterMs?: number;
  failureBackoffMs?: number;
}

export interface ImageFreshnessResult {
  blob: Blob;
  state: "FRESH" | "DUE" | "UNKNOWN_AGE" | "FETCHED";
  verifiedAt: number | null;
  // Present only when a bounded revalidation was started for this read. The
  // caller may await it, but the returned blob is already safe to render.
  revalidation?: Promise<Blob | null>;
}

const DB_NAME = "catalyst-image-cache";
const STORE_NAME = "images";
export const DEFAULT_IMAGE_CACHE_MAX_BYTES = 6 * 1024 * 1024;
export const DEFAULT_IMAGE_CACHE_MAX_ENTRY_BYTES = 2 * 1024 * 1024;
// Brand logos live at stable URLs whose bytes change without warning, so age is
// the only signal that a cached copy might be wrong. Seven days matches the
// Worker's upstream cache policy.
export const DEFAULT_IMAGE_REVALIDATE_AFTER_MS = 7 * 24 * 60 * 60 * 1000;
// A failing origin must not be retried on every render.
export const DEFAULT_IMAGE_FAILURE_BACKOFF_MS = 30 * 60 * 1000;
// A hung origin must not occupy the deduplication slot forever.
export const DEFAULT_IMAGE_REQUEST_TIMEOUT_MS = 15 * 1000;

function requestResult<T>(request: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("IndexedDB request failed"));
  });
}

function transactionDone(transaction: IDBTransaction) {
  return new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error || new Error("IndexedDB transaction failed"));
    transaction.onabort = () => reject(transaction.error || new Error("IndexedDB transaction aborted"));
  });
}

function createIndexedDbStorage(): ImageBlobCacheStorage | null {
  if (typeof indexedDB === "undefined") return null;
  let databasePromise: Promise<IDBDatabase> | null = null;
  const open = () => {
    if (!databasePromise) {
      databasePromise = new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open(DB_NAME, 1);
        request.onupgradeneeded = () => {
          const database = request.result;
          if (!database.objectStoreNames.contains(STORE_NAME)) database.createObjectStore(STORE_NAME, { keyPath: "url" });
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error || new Error("Image cache database failed to open"));
      }).catch((error) => {
        databasePromise = null;
        throw error;
      });
    }
    return databasePromise;
  };

  return {
    async get(url) {
      const database = await open();
      const transaction = database.transaction(STORE_NAME, "readonly");
      const result = await requestResult(transaction.objectStore(STORE_NAME).get(url));
      return (result as ImageBlobCacheRecord | undefined) || null;
    },
    async put(record) {
      const database = await open();
      const transaction = database.transaction(STORE_NAME, "readwrite");
      transaction.objectStore(STORE_NAME).put(record);
      await transactionDone(transaction);
    },
    async delete(url) {
      const database = await open();
      const transaction = database.transaction(STORE_NAME, "readwrite");
      transaction.objectStore(STORE_NAME).delete(url);
      await transactionDone(transaction);
    },
    async entries() {
      const database = await open();
      const transaction = database.transaction(STORE_NAME, "readonly");
      const result = await requestResult(transaction.objectStore(STORE_NAME).getAll());
      return (result as ImageBlobCacheRecord[]) || [];
    },
  };
}

// Decoding is the difference between "the response looked like an image" and
// "the bytes are an image". Where the platform cannot decode, the existing type
// and size validation still applies and the result is reported as undecoded
// rather than silently treated as verified.
export type DecodeOutcome = "DECODED" | "CORRUPT" | "UNVERIFIED";

async function defaultDecodeImage(blob: Blob): Promise<DecodeOutcome> {
  const createBitmap = (globalThis as { createImageBitmap?: (input: Blob) => Promise<unknown> })
    .createImageBitmap;
  // No decoder here means the bytes are unverified, not verified. Returning a
  // pass on this path would certify a corrupt replacement wherever the platform
  // happens to lack a decoder, which is the opposite of the intent.
  if (typeof createBitmap !== "function") return "UNVERIFIED";
  try {
    const bitmap = await createBitmap(blob);
    (bitmap as { close?: () => void })?.close?.();
    return "DECODED";
  } catch {
    return "CORRUPT";
  }
}

function normalizeDecodeOutcome(value: DecodeOutcome | boolean): DecodeOutcome {
  if (value === true) return "DECODED";
  if (value === false) return "CORRUPT";
  return value;
}

export function isRemoteImageUrl(url: string | null | undefined) {
  return /^https?:\/\//i.test(String(url || ""));
}

function isValidImageRecord(record: ImageBlobCacheRecord | null, url: string): record is ImageBlobCacheRecord {
  return Boolean(
    record &&
    record.url === url &&
    record.blob instanceof Blob &&
    record.blob.size > 0 &&
    record.size === record.blob.size &&
    /^image\//i.test(record.blob.type)
  );
}

export function createImageBlobCache(options: ImageBlobCacheOptions = {}) {
  const storage = options.storage || createIndexedDbStorage();
  const fetchImage = options.fetchImage || ((url: string, init?: RequestInit) => fetch(url, init));
  const maxBytes = options.maxBytes || DEFAULT_IMAGE_CACHE_MAX_BYTES;
  const maxEntryBytes = options.maxEntryBytes || DEFAULT_IMAGE_CACHE_MAX_ENTRY_BYTES;
  const now = options.now || Date.now;
  const decodeImage = options.decodeImage || defaultDecodeImage;
  const revalidateAfterMs = options.revalidateAfterMs ?? DEFAULT_IMAGE_REVALIDATE_AFTER_MS;
  const failureBackoffMs = options.failureBackoffMs ?? DEFAULT_IMAGE_FAILURE_BACKOFF_MS;
  const requestTimeoutMs = options.requestTimeoutMs ?? DEFAULT_IMAGE_REQUEST_TIMEOUT_MS;
  const inFlight = new Map<string, Promise<Blob>>();
  const revalidations = new Map<string, Promise<Blob | null>>();
  const backoffUntil = new Map<string, number>();
  // Identity generation per URL. Any operation that invalidates what is stored
  // bumps it, and a task that started under an older generation may not publish.
  // Without this, revoking a URL only dropped the in-flight promise; the task
  // itself still completed and wrote the revoked bytes back.
  const generations = new Map<string, number>();
  const revoked = new Set<string>();
  const generationOf = (url: string) => generations.get(url) ?? 0;
  const bumpGeneration = (url: string) => {
    const next = generationOf(url) + 1;
    generations.set(url, next);
    return next;
  };

  const evict = async () => {
    if (!storage) return;
    const entries = await storage.entries();
    let totalBytes = entries.reduce((total, record) => total + (Number(record.size) || 0), 0);
    const oldestFirst = [...entries].sort((left, right) => left.lastAccessed - right.lastAccessed);
    for (const record of oldestFirst) {
      if (totalBytes <= maxBytes) break;
      await storage.delete(record.url);
      totalBytes -= Number(record.size) || 0;
    }
  };

  // `verifiedAt: null` stores the bytes without certifying them. The record then
  // has no verification time, so the next deadline check treats it as due and
  // revalidates once. That is how an unverifiable platform keeps working without
  // ever claiming a replacement was checked.
  const storeBlob = async (url: string, blob: Blob, verifiedAt: number | null = now()) => {
    if (!storage || blob.size > maxEntryBytes) return;
    if (revoked.has(url)) return;
    try {
      await storage.put({
        url,
        blob,
        size: blob.size,
        lastAccessed: now(),
        ...(verifiedAt === null ? {} : { verifiedAt }),
      });
      await evict();
    } catch {
      // Quota and IndexedDB failures are non-fatal; the fetched blob still renders.
    }
  };

  const fetchImageBlob = async (requestUrl: string, cache: RequestCache) => {
    const controller = typeof AbortController === "function" ? new AbortController() : null;
    const timer = controller
      ? setTimeout(() => controller.abort(), requestTimeoutMs)
      : null;
    const response = await fetchImage(requestUrl, {
      cache,
      ...(controller ? { signal: controller.signal } : {}),
    }).finally(() => {
      if (timer) clearTimeout(timer);
    });
    if (!response.ok) throw new Error(`Image request failed (${response.status})`);
    const blob = await response.blob();
    if (!(blob instanceof Blob) || blob.size <= 0 || !/^image\//i.test(blob.type)) throw new Error("Image response was invalid");
    return blob;
  };

  const runInFlight = (key: string, task: () => Promise<Blob>) => {
    const pending = inFlight.get(key);
    if (pending) return pending;
    const promise = task().finally(() => inFlight.delete(key));
    inFlight.set(key, promise);
    return promise;
  };

  const readRecord = async (url: string) => {
    if (!isRemoteImageUrl(url)) throw new Error("Only remote image URLs are cacheable");
    if (!storage) return null;
    // A revocation whose delete failed still means the bytes must not be served.
    // A failed delete is not detectable later as invalid image bytes, so the
    // tombstone is what keeps a wrong identity from coming back.
    if (revoked.has(url)) return null;
    try {
      const cached = await storage.get(url);
      if (isValidImageRecord(cached, url)) {
        try {
          // Only the LRU position moves. `verifiedAt` is carried through
          // untouched: reading an image is not evidence that it is still
          // correct, and letting a read postpone the deadline would make a
          // frequently rendered logo the one that never gets rechecked.
          await storage.put({ ...cached, lastAccessed: now() });
        } catch {
          // A failed LRU touch must never discard an otherwise valid cached image.
        }
        return cached;
      }
      if (cached) await storage.delete(url);
    } catch {
      // Storage failure falls through to the network without breaking the image.
    }
    return null;
  };

  const read = async (url: string) => (await readRecord(url))?.blob || null;

  const load = async (url: string) => {
    return runInFlight(`load:${url}`, async () => {
      const cached = await read(url);
      if (cached) return cached;
      const startedGeneration = generationOf(url);
      const blob = await fetchImageBlob(url, "default");
      const outcome = normalizeDecodeOutcome(await decodeImage(blob));
      if (outcome === "CORRUPT") throw new Error("Image did not decode");
      if (generationOf(url) === startedGeneration) {
        await storeBlob(url, blob, outcome === "DECODED" ? now() : null);
      }
      return blob;
    });
  };

  const refresh = async (url: string, requestUrl = url) => {
    if (!isRemoteImageUrl(url) || !isRemoteImageUrl(requestUrl)) throw new Error("Only remote image URLs are cacheable");
    return runInFlight(`refresh:${url}:${requestUrl}`, async () => {
      const blob = await fetchImageBlob(requestUrl, "no-store");
      const outcome = normalizeDecodeOutcome(await decodeImage(blob));
      // Corrupt bytes are refused outright. Bytes this platform cannot decode
      // are stored but not certified, so they are rechecked rather than trusted.
      if (outcome === "CORRUPT") throw new Error("Replacement image did not decode");
      await storeBlob(url, blob, outcome === "DECODED" ? now() : null);
      return blob;
    });
  };

  const isDue = (record: ImageBlobCacheRecord, maxAgeMs: number) => {
    if (typeof record.verifiedAt !== "number") return true;
    return now() - record.verifiedAt >= maxAgeMs;
  };

  /**
   * Revalidate one URL at most once at a time. Returns the replacement blob, or
   * null when the cached copy survives — which is the outcome whenever the
   * origin fails, the bytes do not decode, or a newer verification landed while
   * this one was in flight.
   */
  const revalidate = (url: string, requestUrl = url) => {
    const key = `revalidate:${url}`;
    const pending = revalidations.get(key);
    // Concurrent mounts of the same logo share one network request rather than
    // each starting their own.
    if (pending) return pending;
    const until = backoffUntil.get(url);
    if (typeof until === "number" && now() < until) return Promise.resolve(null);

    const startedAt = now();
    const startedGeneration = generationOf(url);
    const task = (async () => {
      try {
        const blob = await fetchImageBlob(requestUrl, "no-store");
        const outcome = normalizeDecodeOutcome(await decodeImage(blob));
        if (outcome !== "DECODED") {
          // Corrupt bytes, or bytes nothing here can verify. Either way the
          // valid cached image stays exactly where it is, still leased and
          // still rendering.
          backoffUntil.set(url, now() + failureBackoffMs);
          return null;
        }
        // Anything that invalidated this URL while the response was in flight —
        // a revocation, or a newer operation — wins. A stale completion must not
        // publish.
        if (generationOf(url) !== startedGeneration || revoked.has(url)) return null;
        const current = await readRecord(url);
        if (current && typeof current.verifiedAt === "number" && current.verifiedAt > startedAt) {
          return null;
        }
        await storeBlob(url, blob);
        backoffUntil.delete(url);
        return blob;
      } catch {
        backoffUntil.set(url, now() + failureBackoffMs);
        return null;
      } finally {
        revalidations.delete(key);
      }
    })();
    revalidations.set(key, task);
    return task;
  };

  /**
   * Serve a known-good image immediately and, when it is past its deadline,
   * start one bounded revalidation behind it. An entry with no recorded
   * verification time — every entry written before this existed — is revalidated
   * once, never wiped.
   */
  const loadFresh = async (
    url: string,
    { maxAgeMs = revalidateAfterMs, requestUrl = url }: { maxAgeMs?: number; requestUrl?: string } = {},
  ): Promise<ImageFreshnessResult> => {
    const record = await readRecord(url);
    if (record && !isDue(record, maxAgeMs)) {
      return { blob: record.blob, state: "FRESH", verifiedAt: record.verifiedAt ?? null };
    }
    if (record) {
      return {
        blob: record.blob,
        state: typeof record.verifiedAt === "number" ? "DUE" : "UNKNOWN_AGE",
        verifiedAt: record.verifiedAt ?? null,
        revalidation: revalidate(url, requestUrl),
      };
    }
    const blob = await load(url);
    return { blob, state: "FETCHED", verifiedAt: now() };
  };

  /**
   * Remove a revoked or misidentified image immediately and fence anything still
   * in flight for it. Returns whether the durable delete actually succeeded;
   * either way the URL is tombstoned so it cannot be read or rewritten.
   */
  const revoke = async (url: string) => {
    bumpGeneration(url);
    revoked.add(url);
    backoffUntil.delete(url);
    revalidations.delete(`revalidate:${url}`);
    inFlight.delete(`load:${url}`);
    if (!storage) return { deleted: false, reason: "NO_STORAGE" as const };
    try {
      await storage.delete(url);
      return { deleted: true, reason: null };
    } catch {
      // Report the failure rather than swallow it. The tombstone keeps the
      // bytes unreachable, but the caller may want to retry the delete.
      return { deleted: false, reason: "DURABLE_DELETE_FAILED" as const };
    }
  };

  /** Allow a previously revoked URL to be used again, once it is trusted. */
  const unrevoke = (url: string) => {
    revoked.delete(url);
    bumpGeneration(url);
  };

  return {
    load,
    loadFresh,
    refresh,
    revalidate,
    revoke,
    unrevoke,
    evict,
    read,
    readRecord,
    isDue,
    fetch: fetchImageBlob,
    store: storeBlob,
  };
}

export const imageBlobCache = createImageBlobCache();
