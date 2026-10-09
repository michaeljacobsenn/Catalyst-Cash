import {
  createIndexedDbStorage,
  createLocalStorageRevocationStore,
  type ImageBlobCacheRecord,
  type ImageBlobCacheStorage,
  type RevocationStore,
} from "./imageBlobCacheStorage.js";

export type { ImageBlobCacheRecord, ImageBlobCacheStorage, RevocationStore };

interface ImageBlobCacheOptions {
  storage?: ImageBlobCacheStorage;
  revocationStore?: RevocationStore | null;
  fetchImage?: (url: string, init?: RequestInit) => Promise<Response>;
  maxBytes?: number;
  maxEntryBytes?: number;
  now?: () => number;
  decodeImage?: (blob: Blob) => Promise<DecodeOutcome | boolean>;
  requestTimeoutMs?: number;
  decodeTimeoutMs?: number;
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
// Nor must a decoder that never settles.
export const DEFAULT_IMAGE_DECODE_TIMEOUT_MS = 10 * 1000;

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
  const revocationStore = options.revocationStore === undefined
    ? createLocalStorageRevocationStore()
    : options.revocationStore;
  const fetchImage = options.fetchImage || ((url: string, init?: RequestInit) => fetch(url, init));
  const maxBytes = options.maxBytes || DEFAULT_IMAGE_CACHE_MAX_BYTES;
  const maxEntryBytes = options.maxEntryBytes || DEFAULT_IMAGE_CACHE_MAX_ENTRY_BYTES;
  const now = options.now || Date.now;
  const decodeImage = options.decodeImage || defaultDecodeImage;
  const revalidateAfterMs = options.revalidateAfterMs ?? DEFAULT_IMAGE_REVALIDATE_AFTER_MS;
  const failureBackoffMs = options.failureBackoffMs ?? DEFAULT_IMAGE_FAILURE_BACKOFF_MS;
  const requestTimeoutMs = options.requestTimeoutMs ?? DEFAULT_IMAGE_REQUEST_TIMEOUT_MS;
  const decodeTimeoutMs = options.decodeTimeoutMs ?? DEFAULT_IMAGE_DECODE_TIMEOUT_MS;
  const inFlight = new Map<string, Promise<Blob>>();
  const revalidations = new Map<string, Promise<Blob | null>>();
  const backoffUntil = new Map<string, number>();
  // Identity generation per URL. Any operation that invalidates what is stored
  // bumps it, and a task that started under an older generation may not publish.
  // Without this, revoking a URL only dropped the in-flight promise; the task
  // itself still completed and wrote the revoked bytes back.
  const generations = new Map<string, number>();
  // Seeded from the durable list so a revocation whose delete failed before a
  // restart is still refused, and its delete retried, in the next session.
  const revoked = new Set<string>(revocationStore?.read() || []);
  const generationOf = (url: string) => generations.get(url) ?? 0;
  const bumpGeneration = (url: string) => {
    const next = generationOf(url) + 1;
    generations.set(url, next);
    return next;
  };
  const persistRevocations = () => revocationStore?.write(Array.from(revoked));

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
  //
  // `expectedGeneration` is what fences the write. Checking only before the put
  // leaves the whole duration of the put unguarded, which is long enough for a
  // revocation to land and be overwritten by the very bytes it withdrew.
  const storeBlob = async (
    url: string,
    blob: Blob,
    verifiedAt: number | null = now(),
    expectedGeneration = generationOf(url),
  ) => {
    if (!storage || blob.size > maxEntryBytes) return;
    if (revoked.has(url) || generationOf(url) !== expectedGeneration) return;
    try {
      await storage.put({
        url,
        blob,
        size: blob.size,
        lastAccessed: now(),
        ...(verifiedAt === null ? {} : { verifiedAt }),
      });
      if (revoked.has(url) || generationOf(url) !== expectedGeneration) {
        // The identity was withdrawn while the put was running. Undo it rather
        // than leaving bytes nobody may serve sitting in durable storage.
        await storage.delete(url).catch(() => undefined);
        return;
      }
      await evict();
    } catch {
      // Quota and IndexedDB failures are non-fatal; the fetched blob still renders.
    }
  };

  const fetchImageBlob = async (requestUrl: string, cache: RequestCache) => {
    const controller = typeof AbortController === "function" ? new AbortController() : null;
    // The deadline has to cover the body, not just the headers. Clearing the
    // timer once fetch() resolved left a stalled body unbounded: headers
    // arrived, the abort never fired, and the deduplication entry stayed
    // occupied for as long as the socket lived.
    let timedOut = false;
    const timer = controller
      ? setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, requestTimeoutMs)
      : null;
    try {
      const response = await fetchImage(requestUrl, {
        cache,
        ...(controller ? { signal: controller.signal } : {}),
      });
      if (!response.ok) throw new Error(`Image request failed (${response.status})`);
      const blob = await response.blob();
      if (!(blob instanceof Blob) || blob.size <= 0 || !/^image\//i.test(blob.type)) throw new Error("Image response was invalid");
      return blob;
    } catch (error) {
      throw timedOut ? new Error(`Image request timed out after ${requestTimeoutMs}ms`) : error;
    } finally {
      if (timer) clearTimeout(timer);
    }
  };

  /**
   * Decode within a deadline. A decoder that never settles holds the
   * deduplication entry open exactly as a hung body does. An unfinished decode
   * is UNVERIFIED rather than CORRUPT: the bytes may be perfectly good, and the
   * only honest statement is that nothing here checked them.
   */
  const decodeWithinDeadline = async (blob: Blob): Promise<DecodeOutcome> => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const deadline = new Promise<DecodeOutcome>((resolve) => {
      timer = setTimeout(() => resolve("UNVERIFIED"), decodeTimeoutMs);
    });
    try {
      return await Promise.race([
        Promise.resolve(decodeImage(blob)).then(normalizeDecodeOutcome, () => "CORRUPT" as const),
        deadline,
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  };

  const runInFlight = (key: string, task: () => Promise<Blob>) => {
    const pending = inFlight.get(key);
    if (pending) return pending;
    const promise = task().finally(() => inFlight.delete(key));
    inFlight.set(key, promise);
    return promise;
  };

  const retryRevokedDelete = async (url: string) => {
    if (!storage || !revoked.has(url)) return false;
    try {
      await storage.delete(url);
      return true;
    } catch {
      return false;
    }
  };

  const readRecord = async (url: string) => {
    if (!isRemoteImageUrl(url)) throw new Error("Only remote image URLs are cacheable");
    if (!storage) return null;
    // A revocation whose delete failed still means the bytes must not be served.
    // A failed delete is not detectable later as invalid image bytes, so the
    // tombstone is what keeps a wrong identity from coming back.
    if (revoked.has(url)) {
      void retryRevokedDelete(url);
      return null;
    }
    try {
      const cached = await storage.get(url);
      // The read is asynchronous, so the tombstone is checked again on the far
      // side of it. A pre-await check alone would hand back bytes that were
      // withdrawn while the read was in flight.
      if (revoked.has(url)) return null;
      if (isValidImageRecord(cached, url)) {
        try {
          // Only the LRU position moves. `verifiedAt` is carried through
          // untouched: reading an image is not evidence that it is still
          // correct, and letting a read postpone the deadline would make a
          // frequently rendered logo the one that never gets rechecked.
          await storage.put({ ...cached, lastAccessed: now() });
          if (revoked.has(url)) {
            await storage.delete(url).catch(() => undefined);
            return null;
          }
        } catch {
          // A failed LRU touch must never discard an otherwise valid cached image.
        }
        return revoked.has(url) ? null : cached;
      }
      if (cached) await storage.delete(url);
    } catch {
      // Storage failure falls through to the network without breaking the image.
    }
    return null;
  };

  const read = async (url: string) => (await readRecord(url))?.blob || null;

  const load = async (url: string, requestUrl = url) => {
    if (!isRemoteImageUrl(url) || !isRemoteImageUrl(requestUrl)) throw new Error("Only remote image URLs are cacheable");
    // Deduplicated on the canonical identity, never on the request URL: two
    // request URLs for the same logo are one image.
    return runInFlight(`load:${url}`, async () => {
      const cached = await read(url);
      if (cached) return cached;
      const startedGeneration = generationOf(url);
      const blob = await fetchImageBlob(requestUrl, "default");
      const outcome = await decodeWithinDeadline(blob);
      if (outcome === "CORRUPT") throw new Error("Image did not decode");
      await storeBlob(url, blob, outcome === "DECODED" ? now() : null, startedGeneration);
      return blob;
    });
  };

  const refresh = async (url: string, requestUrl = url) => {
    if (!isRemoteImageUrl(url) || !isRemoteImageUrl(requestUrl)) throw new Error("Only remote image URLs are cacheable");
    return runInFlight(`refresh:${url}:${requestUrl}`, async () => {
      const startedGeneration = generationOf(url);
      const blob = await fetchImageBlob(requestUrl, "no-store");
      const outcome = await decodeWithinDeadline(blob);
      // Corrupt bytes are refused outright. Bytes this platform cannot decode
      // are stored but not certified, so they are rechecked rather than trusted.
      if (outcome === "CORRUPT") throw new Error("Replacement image did not decode");
      await storeBlob(url, blob, outcome === "DECODED" ? now() : null, startedGeneration);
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
    if (revoked.has(url)) return Promise.resolve(null);
    const until = backoffUntil.get(url);
    if (typeof until === "number" && now() < until) return Promise.resolve(null);

    const startedAt = now();
    const startedGeneration = generationOf(url);
    const task = (async () => {
      try {
        const blob = await fetchImageBlob(requestUrl, "no-store");
        const outcome = await decodeWithinDeadline(blob);
        if (outcome !== "DECODED") {
          // Corrupt bytes, bytes nothing here can verify, or a decode that ran
          // past its deadline. Either way the valid cached image stays exactly
          // where it is, still leased and still rendering.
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
        if (generationOf(url) !== startedGeneration || revoked.has(url)) return null;
        await storeBlob(url, blob, now(), startedGeneration);
        // A store the fence rejected must not be reported as a replacement.
        if (generationOf(url) !== startedGeneration || revoked.has(url)) return null;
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
    // Cold load. The alternate request URL applies here too: falling back to
    // load(url) fetched the canonical identity from an origin the caller had
    // deliberately routed around.
    const blob = await load(url, requestUrl);
    return { blob, state: "FETCHED", verifiedAt: now() };
  };

  /**
   * Remove a revoked or misidentified image immediately and fence anything still
   * in flight for it. Returns whether the durable delete actually succeeded;
   * either way the URL is tombstoned, in memory and durably, so it cannot be
   * read or rewritten now or after a restart.
   */
  const revoke = async (url: string) => {
    bumpGeneration(url);
    revoked.add(url);
    persistRevocations();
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
    persistRevocations();
    bumpGeneration(url);
  };

  /** URLs this cache currently refuses, including ones carried over a restart. */
  const revokedUrls = () => Array.from(revoked);

  return {
    load,
    loadFresh,
    refresh,
    revalidate,
    revoke,
    unrevoke,
    revokedUrls,
    retryRevokedDelete,
    evict,
    read,
    readRecord,
    isDue,
    fetch: fetchImageBlob,
    store: storeBlob,
  };
}

export const imageBlobCache = createImageBlobCache();
