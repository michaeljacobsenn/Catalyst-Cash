import { beforeEach, describe, expect, it, vi } from "vitest";

const storage = vi.hoisted(() => ({
  value: null as unknown,
  setResult: true,
  get: vi.fn(async () => storage.value),
  set: vi.fn(async (_key: string, value: unknown) => {
    if (storage.setResult) storage.value = value;
    return storage.setResult;
  }),
}));
const autoBackup = vi.hoisted(() => ({ request: vi.fn() }));

vi.mock("../utils.js", () => ({ db: { get: storage.get, set: storage.set } }));
vi.mock("../autoBackupSignals.js", () => ({ requestImportantAutoBackup: autoBackup.request }));

import {
  planRenewalLedgerLifecycleSync,
  renewalLifecycleActive,
  syncRenewalLedgerLifecycle,
} from "./lifecycleSync.js";
import { createEmptyRenewalLedgerLinkStore } from "./normalize.js";
import { resetRenewalLedgerLinkStorageForTests } from "./storage.js";
import type { FutureMatchingPeriod, RenewalLedgerLinkRecord } from "./types.js";
import type { Renewal } from "../../types/index.js";

const NOW = "2026-07-20T12:00:00Z";

function basisPeriod(overrides: Partial<FutureMatchingPeriod> = {}): FutureMatchingPeriod {
  return {
    startDate: "2026-01-01",
    basis: {
      paymentSourceId: "card-1",
      merchantKeys: ["streamly"],
      merchantEntityIds: [],
      cadence: { interval: 1, intervalUnit: "months", anchorDate: "2026-06-15", dayWindow: 3 },
      amountPolicy: { expectedCycleCents: 1999, behavior: "fixed", toleranceCents: 200 },
    },
    openedBy: "user_approval",
    updatedAt: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}

function record(overrides: Partial<RenewalLedgerLinkRecord> = {}): RenewalLedgerLinkRecord {
  return {
    renewalId: "renewal-1",
    mode: "confirmed_series",
    futureMatchingApproved: true,
    merchantKeys: ["streamly"],
    merchantEntityIds: [],
    cadence: { interval: 1, intervalUnit: "months", anchorDate: "2026-06-15", dayWindow: 3 },
    amountPolicy: { expectedCycleCents: 1999, behavior: "fixed", toleranceCents: 200 },
    anchors: [],
    exclusions: [],
    priceReviewDismissals: [],
    provenance: "manual",
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    futureMatching: { state: "on", periods: [basisPeriod()] },
    ...overrides,
  };
}

function renewal(overrides: Partial<Renewal> = {}): Renewal {
  return {
    id: "renewal-1",
    name: "Streamly",
    amount: 19.99,
    interval: 1,
    intervalUnit: "months",
    chargedToId: "card-1",
    nextDue: "2026-08-15",
    ...overrides,
  };
}

function storeWith(records: RenewalLedgerLinkRecord[]) {
  const store = createEmptyRenewalLedgerLinkStore("2026-01-01T00:00:00Z");
  store.byRenewalId = Object.fromEntries(records.map((item) => [item.renewalId, item]));
  return store;
}

beforeEach(() => {
  storage.value = null;
  storage.setResult = true;
  storage.get.mockClear();
  storage.set.mockClear();
  resetRenewalLedgerLinkStorageForTests();
});

describe("renewalLifecycleActive", () => {
  it("treats cancelled, paused, skipped, archived, and expired expenses as inactive", () => {
    expect(renewalLifecycleActive(renewal())).toBe(true);
    expect(renewalLifecycleActive(renewal({ isCancelled: true }))).toBe(false);
    expect(renewalLifecycleActive(renewal({ status: "cancelled" }))).toBe(false);
    expect(renewalLifecycleActive(renewal({ status: "paused" }))).toBe(false);
    expect(renewalLifecycleActive(renewal({ status: "skipped" }))).toBe(false);
    expect(renewalLifecycleActive(renewal({ archivedAt: "2026-07-01T00:00:00Z" }))).toBe(false);
    expect(renewalLifecycleActive(renewal({ isExpired: true }))).toBe(false);
    expect(renewalLifecycleActive(undefined)).toBe(false);
  });
});

describe("planRenewalLedgerLifecycleSync", () => {
  it("closes the open period at the lifecycle date when an expense is cancelled", () => {
    const plan = planRenewalLedgerLifecycleSync(
      storeWith([record()]),
      [renewal({ isCancelled: true, cancelledAt: "2026-07-10T00:00:00Z" })],
      NOW
    );
    expect(plan?.["renewal-1"]?.futureMatching?.periods[0]).toMatchObject({
      endDate: "2026-07-10",
      closedBy: "lifecycle_suspended",
    });
    expect(plan?.["renewal-1"]?.futureMatchingApproved).toBe(false);
    expect(plan?.["renewal-1"]?.futureMatching?.state).toBe("on");
  });

  it("never suspends earlier than the period allows nor later than today", () => {
    const backdated = planRenewalLedgerLifecycleSync(
      storeWith([record()]),
      [renewal({ isCancelled: true, cancelledAt: "2027-01-01T00:00:00Z" })],
      NOW
    );
    expect(backdated?.["renewal-1"]?.futureMatching?.periods[0]?.endDate).toBe("2026-07-20");
  });

  it("materializes and suspends a legacy boolean approval on cancellation", () => {
    const legacy = record({ futureMatching: undefined });
    const plan = planRenewalLedgerLifecycleSync(
      storeWith([legacy]),
      [renewal({ isCancelled: true, cancelledAt: "2026-07-10T00:00:00Z" })],
      NOW
    );
    expect(plan?.["renewal-1"]?.futureMatchingApproved).toBe(false);
    expect(plan?.["renewal-1"]?.futureMatching?.state).toBe("on");
    expect(plan?.["renewal-1"]?.futureMatching?.periods.at(-1)).toMatchObject({
      closedBy: "lifecycle_suspended",
    });
  });

  it("restores from today with a fresh basis only when a forward due date exists", () => {
    const suspended = record({
      futureMatchingApproved: false,
      futureMatching: {
        state: "on",
        periods: [basisPeriod({ endDate: "2026-07-01", closedBy: "lifecycle_suspended" })],
      },
    });
    const restored = planRenewalLedgerLifecycleSync(storeWith([suspended]), [renewal({ nextDue: "2026-08-15" })], NOW);
    expect(restored?.["renewal-1"]?.futureMatching?.periods.at(-1)).toMatchObject({
      startDate: "2026-07-20",
      openedBy: "lifecycle_restore",
    });
    expect(restored?.["renewal-1"]?.futureMatchingApproved).toBe(true);

    const noDue = planRenewalLedgerLifecycleSync(storeWith([suspended]), [renewal({ nextDue: "" })], NOW);
    expect(noDue).toBeNull();
    const staleDue = planRenewalLedgerLifecycleSync(storeWith([suspended]), [renewal({ nextDue: "2026-07-01" })], NOW);
    expect(staleDue).toBeNull();
  });

  it("keeps the suspension gap unapproved after restoration", () => {
    const suspended = record({
      futureMatchingApproved: false,
      futureMatching: {
        state: "on",
        periods: [basisPeriod({ endDate: "2026-07-01", closedBy: "lifecycle_suspended" })],
      },
    });
    const restored = planRenewalLedgerLifecycleSync(storeWith([suspended]), [renewal()], NOW);
    const periods = restored?.["renewal-1"]?.futureMatching?.periods || [];
    expect(periods).toHaveLength(2);
    expect(periods[0]?.endDate).toBe("2026-07-01");
    expect(periods[1]?.startDate).toBe("2026-07-20");
  });

  it("never reopens a rule the user explicitly turned off", () => {
    const userOff = record({
      futureMatchingApproved: false,
      futureMatching: {
        state: "off",
        userDisabledAt: "2026-07-01T00:00:00Z",
        periods: [basisPeriod({ endDate: "2026-07-01", closedBy: "user_disabled" })],
      },
    });
    expect(planRenewalLedgerLifecycleSync(storeWith([userOff]), [renewal()], NOW)).toBeNull();
  });

  it("does not restore when the last closure was not lifecycle-driven", () => {
    const superseded = record({
      futureMatchingApproved: false,
      futureMatching: {
        state: "on",
        periods: [basisPeriod({ endDate: "2026-07-01", closedBy: "superseded" })],
      },
    });
    expect(planRenewalLedgerLifecycleSync(storeWith([superseded]), [renewal()], NOW)).toBeNull();
  });

  it("is idempotent and ignores records without a present renewal", () => {
    expect(planRenewalLedgerLifecycleSync(storeWith([record()]), [renewal()], NOW)).toBeNull();
    expect(planRenewalLedgerLifecycleSync(storeWith([record()]), [], NOW)).toBeNull();
  });
});

describe("syncRenewalLedgerLifecycle", () => {
  it("writes once when a change is needed and not at all when idle", async () => {
    storage.value = storeWith([record()]);
    await syncRenewalLedgerLifecycle([renewal({ isCancelled: true, cancelledAt: "2026-07-10T00:00:00Z" })], NOW);
    expect(storage.set).toHaveBeenCalledTimes(1);
    storage.set.mockClear();
    await syncRenewalLedgerLifecycle([renewal({ isCancelled: true, cancelledAt: "2026-07-10T00:00:00Z" })], NOW);
    expect(storage.set).not.toHaveBeenCalled();
  });
});
