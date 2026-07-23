/* @vitest-environment jsdom */

import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getSnapshot: vi.fn(),
  warn: vi.fn(),
}));

vi.mock("../../storedTransactions.js", () => ({
  getHydratedStoredTransactions: mocks.getSnapshot,
  STORED_TRANSACTIONS_UPDATED_EVENT: "stored-transactions-updated",
}));

vi.mock("../../logger.js", () => ({
  log: { warn: mocks.warn },
}));

import { useStoredTransactionCacheRefresh } from "./useStoredTransactionCacheRefresh";

beforeEach(() => {
  mocks.getSnapshot.mockReset().mockResolvedValue({
    data: [{ id: "first" }],
    fetchedAt: "2026-07-21T12:00:00.000Z",
    overrides: {},
  });
  mocks.warn.mockReset();
});

afterEach(() => {
  cleanup();
});

describe("useStoredTransactionCacheRefresh", () => {
  it("reloads on activation and whenever the stored snapshot changes", async () => {
    const onSnapshot = vi.fn();
    const { unmount } = renderHook(() =>
      useStoredTransactionCacheRefresh({ active: true, onSnapshot })
    );

    await waitFor(() => expect(onSnapshot).toHaveBeenCalledWith(
      expect.objectContaining({ data: [{ id: "first" }] })
    ));

    mocks.getSnapshot.mockResolvedValueOnce({
      data: [{ id: "fresh" }],
      fetchedAt: "2026-07-21T12:05:00.000Z",
      overrides: {},
    });
    act(() => {
      window.dispatchEvent(new CustomEvent("stored-transactions-updated"));
    });
    await waitFor(() => expect(onSnapshot).toHaveBeenLastCalledWith(
      expect.objectContaining({ data: [{ id: "fresh" }] })
    ));

    const callsBeforeUnmount = mocks.getSnapshot.mock.calls.length;
    unmount();
    act(() => {
      window.dispatchEvent(new CustomEvent("stored-transactions-updated"));
    });
    expect(mocks.getSnapshot).toHaveBeenCalledTimes(callsBeforeUnmount);
    expect(mocks.warn).not.toHaveBeenCalled();
  });
});
