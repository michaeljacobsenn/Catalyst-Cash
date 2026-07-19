import { beforeEach, describe, expect, it, vi } from "vitest";

import type { MoveCompletionSuggestion } from "./auditMoveDetection.js";

const storage = vi.hoisted(() => ({
  value: null as unknown,
  get: vi.fn(),
  set: vi.fn(),
}));

vi.mock("./utils.js", () => ({
  db: {
    get: storage.get,
    set: storage.set,
  },
}));

import {
  AUDIT_MOVE_AUTODETECT_STORAGE_KEY,
  dismissMoveCompletionSuggestion,
  loadAuditMoveAutodetectStore,
  normalizeAuditMoveAutodetectStore,
  recordMoveCompletionEvidence,
  recordMoveCompletionSuggestions,
  resetAuditMoveAutodetectPersistenceForTests,
} from "./auditMoveDetectionPersistence.js";

const suggestion: MoveCompletionSuggestion = {
  moveIndex: 0,
  transactionId: "txn-payment",
  transactionDate: "2026-07-19",
  amountCents: 15000,
  targetId: "card-sapphire",
  targetLabel: "Sapphire",
  kind: "card-payment",
};

describe("audit move detection persistence", () => {
  beforeEach(() => {
    storage.value = null;
    storage.get.mockReset();
    storage.set.mockReset();
    storage.get.mockImplementation(async () => storage.value);
    storage.set.mockImplementation(async (key: string, value: unknown) => {
      expect(key).toBe(AUDIT_MOVE_AUTODETECT_STORAGE_KEY);
      storage.value = value;
      return true;
    });
    resetAuditMoveAutodetectPersistenceForTests();
  });

  it("normalizes malformed top-level and nested records to the exact supported shape", () => {
    expect(normalizeAuditMoveAutodetectStore(null)).toEqual({ store: {}, changed: false });
    expect(normalizeAuditMoveAutodetectStore([])).toEqual({ store: {}, changed: true });

    const normalized = normalizeAuditMoveAutodetectStore({
      "audit-valid": {
        0: {
          transactionId: " txn-valid ",
          suggestedAt: "2026-07-19T12:00:00.000Z",
          dismissedAt: "not-a-timestamp",
          rawTransaction: { merchant: "must not persist" },
        },
        "01": {
          transactionId: "txn-leading-zero",
          suggestedAt: "2026-07-19T12:00:00.000Z",
        },
        "-1": {
          transactionId: "txn-negative",
          suggestedAt: "2026-07-19T12:00:00.000Z",
        },
        2: { transactionId: "", suggestedAt: "bad" },
      },
      "audit-invalid": "not-an-object",
    });

    expect(normalized).toEqual({
      store: {
        "audit-valid": {
          0: {
            transactionId: "txn-valid",
            suggestedAt: "2026-07-19T12:00:00.000Z",
          },
        },
      },
      changed: true,
    });
  });

  it("caps opaque identifiers and defensively bounds retained audits and moves", () => {
    const input = Object.fromEntries(
      Array.from({ length: 26 }, (_, auditIndex) => [
        `audit-${auditIndex}`,
        Object.fromEntries(
          Array.from({ length: 102 }, (_, moveIndex) => [
            String(moveIndex),
            {
              transactionId: "t".repeat(300),
              suggestedAt: "2026-07-19T12:00:00.000Z",
            },
          ]),
        ),
      ]),
    );

    const { store } = normalizeAuditMoveAutodetectStore(input);
    expect(Object.keys(store)).toHaveLength(24);
    expect(Object.keys(store["audit-0"])).toHaveLength(100);
    expect(store["audit-0"]["0"].transactionId).toHaveLength(256);
  });

  it("self-heals malformed storage before presenting it as ready", async () => {
    storage.value = {
      "audit-1": {
        0: {
          transactionId: "txn-1",
          suggestedAt: "2026-07-19T12:00:00.000Z",
          extra: "discard me",
        },
      },
    };

    await expect(loadAuditMoveAutodetectStore()).resolves.toMatchObject({
      ready: true,
      stale: false,
      error: null,
      store: {
        "audit-1": {
          0: {
            transactionId: "txn-1",
            suggestedAt: "2026-07-19T12:00:00.000Z",
          },
        },
      },
    });
    expect(storage.set).toHaveBeenCalledTimes(1);
  });

  it("records evidence without replacing its first timestamp, then persists dismissal", async () => {
    await recordMoveCompletionEvidence(
      "audit-1",
      suggestion,
      "2026-07-19T12:00:00.000Z",
    );
    expect(storage.value).toEqual({
      "audit-1": {
        0: {
          transactionId: "txn-payment",
          suggestedAt: "2026-07-19T12:00:00.000Z",
        },
      },
    });

    const writesAfterFirstRecord = storage.set.mock.calls.length;
    await recordMoveCompletionSuggestions(
      "audit-1",
      [suggestion],
      "2026-07-19T13:00:00.000Z",
    );
    expect(storage.set).toHaveBeenCalledTimes(writesAfterFirstRecord);

    await dismissMoveCompletionSuggestion(
      "audit-1",
      suggestion,
      "2026-07-19T14:00:00.000Z",
    );
    expect(storage.value).toEqual({
      "audit-1": {
        0: {
          transactionId: "txn-payment",
          suggestedAt: "2026-07-19T12:00:00.000Z",
          dismissedAt: "2026-07-19T14:00:00.000Z",
        },
      },
    });

    await recordMoveCompletionSuggestions(
      "audit-1",
      [{ ...suggestion, transactionId: "txn-replacement" }],
      "2026-07-19T15:00:00.000Z",
    );
    expect(storage.value).toMatchObject({
      "audit-1": {
        0: {
          transactionId: "txn-payment",
          dismissedAt: "2026-07-19T14:00:00.000Z",
        },
      },
    });
  });

  it("treats a false native write as a blocker", async () => {
    storage.set.mockResolvedValue(false);

    await expect(
      recordMoveCompletionEvidence(
        "audit-1",
        suggestion,
        "2026-07-19T12:00:00.000Z",
      ),
    ).rejects.toMatchObject({ code: "AUDIT_MOVE_AUTODETECT_WRITE_FAILED" });
  });

  it("fails closed on initial and later read errors without resurrecting suggestions", async () => {
    storage.get.mockRejectedValueOnce(new Error("native read failed"));
    await expect(loadAuditMoveAutodetectStore()).resolves.toMatchObject({
      store: {},
      ready: false,
      stale: true,
      error: expect.any(Error),
    });

    storage.get.mockResolvedValueOnce({
      "audit-1": {
        0: {
          transactionId: "txn-payment",
          suggestedAt: "2026-07-19T12:00:00.000Z",
          dismissedAt: "2026-07-19T14:00:00.000Z",
        },
      },
    });
    await expect(loadAuditMoveAutodetectStore()).resolves.toMatchObject({ ready: true, stale: false });

    storage.get.mockRejectedValueOnce(new Error("later read failed"));
    await expect(loadAuditMoveAutodetectStore()).resolves.toMatchObject({
      ready: true,
      stale: true,
      store: expect.objectContaining({ "audit-1": expect.any(Object) }),
      error: expect.any(Error),
    });

    storage.get.mockRejectedValueOnce(new Error("mutation read failed"));
    await expect(dismissMoveCompletionSuggestion("audit-1", suggestion)).rejects.toThrow(
      "mutation read failed",
    );
  });

  it("rejects missing audit and transaction identifiers", async () => {
    await expect(recordMoveCompletionEvidence("", suggestion)).rejects.toThrow(
      "Audit id is required",
    );
    await expect(dismissMoveCompletionSuggestion(
      "audit-1",
      { ...suggestion, transactionId: "" },
    )).rejects.toThrow("Transaction id is required");
  });
});
