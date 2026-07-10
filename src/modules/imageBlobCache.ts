export interface ImageBlobCacheRecord {
  url: string;
  blob: Blob;
  size: number;
  lastAccessed: number;
}

export interface ImageBlobCacheStorage {
  get(url: string): Promise<ImageBlobCacheRecord | null>;
  put(record: ImageBlobCacheRecord): Promise<void>;
  delete(url: string): Promise<void>;
  entries(): Promise<ImageBlobCacheRecord[]>;
}

interface ImageBlobCacheOptions {
  storage?: ImageBlobCacheStorage;
  fetchImage?: (url: string) => Promise<Response>;
  maxBytes?: number;
  maxEntryBytes?: number;
  now?: () => number;
}

const DB_NAME = "catalyst-image-cache";
const STORE_NAME = "images";
export const DEFAULT_IMAGE_CACHE_MAX_BYTES = 6 * 1024 * 1024;
export const DEFAULT_IMAGE_CACHE_MAX_ENTRY_BYTES = 2 * 1024 * 1024;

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
  const fetchImage = options.fetchImage || ((url: string) => fetch(url, { cache: "force-cache" }));
  const maxBytes = options.maxBytes || DEFAULT_IMAGE_CACHE_MAX_BYTES;
  const maxEntryBytes = options.maxEntryBytes || DEFAULT_IMAGE_CACHE_MAX_ENTRY_BYTES;
  const now = options.now || Date.now;
  const inFlight = new Map<string, Promise<Blob>>();

  const remove = async (url: string) => {
    if (!storage) return;
    try {
      await storage.delete(url);
    } catch {
      // Cache cleanup is best-effort; the original URL remains the fallback.
    }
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

  const load = async (url: string) => {
    if (!isRemoteImageUrl(url)) throw new Error("Only remote image URLs are cacheable");
    const pending = inFlight.get(url);
    if (pending) return pending;

    const task = (async () => {
      if (storage) {
        try {
          const cached = await storage.get(url);
          if (isValidImageRecord(cached, url)) {
            await storage.put({ ...cached, lastAccessed: now() });
            return cached.blob;
          }
          if (cached) await storage.delete(url);
        } catch {
          // Storage failure falls through to the network without breaking the image.
        }
      }

      const response = await fetchImage(url);
      if (!response.ok) throw new Error(`Image request failed (${response.status})`);
      const blob = await response.blob();
      if (!(blob instanceof Blob) || blob.size <= 0 || !/^image\//i.test(blob.type)) throw new Error("Image response was invalid");

      if (storage && blob.size <= maxEntryBytes) {
        try {
          await storage.put({ url, blob, size: blob.size, lastAccessed: now() });
          await evict();
        } catch {
          // Quota and IndexedDB failures are non-fatal; the fetched blob still renders.
        }
      }
      return blob;
    })().finally(() => inFlight.delete(url));

    inFlight.set(url, task);
    return task;
  };

  return { load, remove, evict };
}

export const imageBlobCache = createImageBlobCache();
