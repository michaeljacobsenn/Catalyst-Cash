export const STORAGE_HYDRATION_RETRY_DELAYS_MS = [0, 1_000, 2_500] as const;

interface StorageHydrationRetryOptions {
  delaysMs?: readonly number[];
  wait?: (delayMs: number) => Promise<void>;
}

function defaultWait(delayMs: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, delayMs));
}

export async function hydrateStorageWithRetry<T>(
  task: () => Promise<T>,
  options: StorageHydrationRetryOptions = {},
): Promise<T> {
  const delaysMs = options.delaysMs || STORAGE_HYDRATION_RETRY_DELAYS_MS;
  const wait = options.wait || defaultWait;
  let lastError: unknown = new Error("Storage hydration failed");

  for (const delayMs of delaysMs) {
    if (delayMs > 0) await wait(delayMs);
    try {
      return await task();
    } catch (error) {
      lastError = error;
    }
  }

  throw lastError;
}
