// Durable storage for cached image bytes, and the small persistent record of
// URLs whose bytes were withdrawn.
//
// Split out of imageBlobCache so the cache module can stay within its size
// budget while the freshness, revocation and deadline logic grows. Nothing here
// knows about verification deadlines; it moves records in and out.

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

/**
 * Where revoked URLs are remembered across restarts.
 *
 * An in-memory tombstone stops a revoked image from being served or rewritten
 * for the life of the page, but a revocation whose durable delete failed would
 * come back on the next start with nothing marking it wrong. This is the record
 * that survives, so the next session refuses those bytes and retries the delete.
 */
export interface RevocationStore {
  read(): string[];
  write(urls: string[]): void;
}

const DB_NAME = "catalyst-image-cache";
const STORE_NAME = "images";
const REVOCATION_KEY = "catalyst-image-cache:revoked";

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

export function createIndexedDbStorage(): ImageBlobCacheStorage | null {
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

export function createLocalStorageRevocationStore(): RevocationStore | null {
  if (typeof localStorage === "undefined") return null;
  return {
    read() {
      try {
        const parsed = JSON.parse(localStorage.getItem(REVOCATION_KEY) || "[]");
        return Array.isArray(parsed) ? parsed.filter((url): url is string => typeof url === "string") : [];
      } catch {
        // An unreadable tombstone list must not stop the cache from starting.
        return [];
      }
    },
    write(urls) {
      try {
        localStorage.setItem(REVOCATION_KEY, JSON.stringify(urls));
      } catch {
        // Quota or a disabled store; the in-memory tombstone still holds for
        // this session and revoke() already reports that the delete failed.
      }
    },
  };
}
