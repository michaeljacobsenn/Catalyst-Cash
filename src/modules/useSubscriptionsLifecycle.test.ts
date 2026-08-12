import { beforeEach, describe, expect, it, vi } from "vitest";

const hooks = vi.hoisted(() => ({
  effects: [] as Array<() => void | (() => void)>,
  setters: [] as ReturnType<typeof vi.fn>[],
  stateIndex: 0,
}));
const dependencies = vi.hoisted(() => ({
  pendingTransactions: Promise.resolve({ data: null }) as Promise<unknown>,
  resolveTransactions: null as null | ((value: unknown) => void),
  getHydratedStoredTransactions: vi.fn(),
  getDeletedRenewalKeys: vi.fn(async () => new Set<string>()),
  loadRenewalLedgerLinkStore: vi.fn(async () => ({
    ready: true,
    stale: false,
    error: null,
    compatible: true,
    discardedRenewalIds: [],
    store: null,
  })),
  dbGet: vi.fn(async () => []),
}));

vi.mock("react", () => ({
  useCallback: <T>(callback: T) => callback,
  useEffect: (effect: () => void | (() => void)) => {
    hooks.effects.push(effect);
  },
  useState: <T>(initialValue: T | (() => T)) => {
    const index = hooks.stateIndex;
    hooks.stateIndex += 1;
    const value = typeof initialValue === "function"
      ? (initialValue as () => T)()
      : initialValue;
    return [value, hooks.setters[index]];
  },
}));
vi.mock("./storedTransactions.js", () => ({
  STORED_TRANSACTIONS_UPDATED_EVENT: "stored-transactions-updated",
  getHydratedStoredTransactions: dependencies.getHydratedStoredTransactions,
}));
vi.mock("./renewalTombstones.js", () => ({
  filterDeletedRenewals: (renewals: unknown[]) => renewals,
  getDeletedRenewalKeys: dependencies.getDeletedRenewalKeys,
  isRenewalDeleted: () => false,
}));
vi.mock("./renewalLedgerLinks/storage.js", () => ({
  loadRenewalLedgerLinkStore: dependencies.loadRenewalLedgerLinkStore,
}));
vi.mock("./renewalLedgerLinks/actions.js", () => ({
  acceptDetectedEvidenceForRenewal: vi.fn(),
}));
vi.mock("./logger.js", () => ({
  log: { error: vi.fn() },
}));
vi.mock("./utils.js", () => ({
  db: {
    get: dependencies.dbGet,
    set: vi.fn(),
  },
}));

import { useSubscriptions } from "./useSubscriptions.js";

beforeEach(() => {
  hooks.effects = [];
  hooks.stateIndex = 0;
  hooks.setters = Array.from({ length: 5 }, () => vi.fn());
  dependencies.pendingTransactions = new Promise((resolve) => {
    dependencies.resolveTransactions = resolve;
  });
  dependencies.getHydratedStoredTransactions.mockImplementation(
    () => dependencies.pendingTransactions
  );
  dependencies.getHydratedStoredTransactions.mockClear();
  dependencies.getDeletedRenewalKeys.mockClear();
  dependencies.loadRenewalLedgerLinkStore.mockClear();
  dependencies.dbGet.mockClear();
});

describe("useSubscriptions lifecycle", () => {
  it("does not update state when a missing transaction scan resolves after unmount", async () => {
    useSubscriptions([], [], [], true);

    const cleanup = hooks.effects[0]?.();
    expect(cleanup).toBeTypeOf("function");
    expect(dependencies.getHydratedStoredTransactions).toHaveBeenCalledTimes(1);

    cleanup?.();
    hooks.setters.forEach((setter) => setter.mockClear());
    dependencies.resolveTransactions?.({ data: null });
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(hooks.setters[4]).not.toHaveBeenCalled();
    expect(hooks.setters[1]).not.toHaveBeenCalled();
  });
});
