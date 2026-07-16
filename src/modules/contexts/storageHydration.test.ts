import { describe, expect, it, vi } from "vitest";

import { hydrateStorageWithRetry } from "./storageHydration.js";

describe("hydrateStorageWithRetry", () => {
  it("retries transient hydration failures without overlapping attempts", async () => {
    const task = vi.fn()
      .mockRejectedValueOnce(new Error("bridge unavailable"))
      .mockResolvedValueOnce("ready");
    const wait = vi.fn(async () => undefined);

    await expect(hydrateStorageWithRetry(task, { delaysMs: [0, 25], wait })).resolves.toBe("ready");

    expect(task).toHaveBeenCalledTimes(2);
    expect(wait).toHaveBeenCalledWith(25);
  });

  it("rethrows the final error when every attempt fails", async () => {
    const finalError = new Error("still unavailable");
    const task = vi.fn()
      .mockRejectedValueOnce(new Error("first failure"))
      .mockRejectedValueOnce(finalError);

    await expect(hydrateStorageWithRetry(task, {
      delaysMs: [0, 0],
      wait: async () => undefined,
    })).rejects.toBe(finalError);
  });
});
