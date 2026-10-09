import { describe, expect, it } from "vitest";

import {
  NOT_SELECTED,
  WORK_KIND,
  calculateAffordability,
  selectFreshnessWork,
} from "./freshness-work-selection.mjs";

const NOW = 1_000_000;

function item(id, overrides = {}) {
  return { id, kind: WORK_KIND.MAINTENANCE, dueAt: NOW - 1, userImpact: "MEDIUM", ...overrides };
}

function reasonFor(result, id) {
  return result.skipped.find((entry) => entry.id === id)?.reason;
}

describe("deterministic ordering", () => {
  it("produces the same batch regardless of input order", () => {
    const candidates = [
      item("c", { dueAt: NOW - 50 }),
      item("a", { dueAt: NOW - 100 }),
      item("b", { dueAt: NOW - 75 }),
    ];
    const forward = selectFreshnessWork({ candidates, now: NOW });
    const reversed = selectFreshnessWork({ candidates: [...candidates].reverse(), now: NOW });
    expect(forward.selectedIds).toEqual(["a", "b", "c"]);
    expect(reversed.selectedIds).toEqual(forward.selectedIds);
  });

  it("orders by due time, then impact, then pending change, then retry count", () => {
    const result = selectFreshnessWork({
      now: NOW,
      candidates: [
        item("low-impact", { dueAt: NOW - 10, userImpact: "LOW" }),
        item("high-impact", { dueAt: NOW - 10, userImpact: "HIGH" }),
        item("most-overdue", { dueAt: NOW - 500 }),
        item("pending", { dueAt: NOW - 10, userImpact: "LOW", pendingChange: true }),
        item("retried", { dueAt: NOW - 10, userImpact: "LOW", retryCount: 3 }),
      ],
    });
    expect(result.selectedIds).toEqual(["most-overdue", "high-impact", "pending", "low-impact", "retried"]);
  });

  it("sorts an item with no known due time after everything with a deadline", () => {
    // Unknown is not urgent. Treating a missing due time as zero would put the
    // least understood work at the front of every batch.
    const result = selectFreshnessWork({
      now: NOW,
      candidates: [item("unknown", { dueAt: null }), item("due", { dueAt: NOW - 1 })],
    });
    expect(result.selectedIds).toEqual(["due", "unknown"]);
  });
});

describe("eligibility", () => {
  it("skips work that is not due and has no known change", () => {
    const result = selectFreshnessWork({
      now: NOW,
      candidates: [item("later", { dueAt: NOW + 5_000 })],
    });
    expect(result.selectedIds).toEqual([]);
    // The point of the whole exercise: a run with nothing due says so without
    // paying a model invocation to reach the same answer.
    expect(result.noWork).toBe(true);
    expect(reasonFor(result, "later")).toBe(NOT_SELECTED.NOT_YET_DUE);
  });

  it("takes work that is not due when something is known to have changed", () => {
    const result = selectFreshnessWork({
      now: NOW,
      candidates: [item("changed", { dueAt: NOW + 5_000, pendingChange: true })],
    });
    expect(result.selectedIds).toEqual(["changed"]);
  });

  it("respects retry backoff", () => {
    const result = selectFreshnessWork({
      now: NOW,
      candidates: [
        item("backing-off", { retryNotBefore: NOW + 100 }),
        item("ready", { retryNotBefore: NOW - 100 }),
      ],
    });
    expect(result.selectedIds).toEqual(["ready"]);
    expect(reasonFor(result, "backing-off")).toBe(NOT_SELECTED.IN_RETRY_BACKOFF);
  });
});

describe("discovery is not starved by maintenance backlog", () => {
  const backlog = Array.from({ length: 20 }, (_, index) =>
    item(`m${String(index).padStart(2, "0")}`, { dueAt: NOW - 1_000 }));
  const discovery = [
    item("d1", { kind: WORK_KIND.DISCOVERY, dueAt: NOW - 1 }),
    item("d2", { kind: WORK_KIND.DISCOVERY, dueAt: NOW - 1 }),
    item("d3", { kind: WORK_KIND.DISCOVERY, dueAt: NOW - 1 }),
  ];

  it("keeps a reserved share for discovery even when maintenance is more overdue", () => {
    // Every maintenance item here is a thousand units more overdue than every
    // discovery item, so pure priority order would exclude discovery forever.
    const result = selectFreshnessWork({
      candidates: [...backlog, ...discovery],
      now: NOW,
      batchSize: 5,
      discoveryReserve: 2,
    });
    expect(result.discoverySelected).toBe(2);
    expect(result.maintenanceSelected).toBe(3);
  });

  it("gives unused discovery slots back to maintenance", () => {
    const result = selectFreshnessWork({
      candidates: backlog,
      now: NOW,
      batchSize: 5,
      discoveryReserve: 2,
    });
    expect(result.discoverySelected).toBe(0);
    expect(result.maintenanceSelected).toBe(5);
  });

  it("does not reserve more than the batch can hold", () => {
    const result = selectFreshnessWork({
      candidates: [...backlog, ...discovery],
      now: NOW,
      batchSize: 2,
      discoveryReserve: 5,
    });
    expect(result.selected).toHaveLength(2);
    expect(result.discoverySelected).toBe(2);
  });
});

describe("cost is reserved, not assumed", () => {
  it("treats a missing estimate as unavailable rather than free", () => {
    // Reading an unmeasured cost as zero makes every unmeasured batch
    // affordable, which is the opposite of what a budget is for.
    const outcome = calculateAffordability({ limit: 100, spent: 0, estimate: undefined });
    expect(outcome.affordable).toBe(false);
    expect(outcome.reason).toBe(NOT_SELECTED.COST_UNAVAILABLE);
  });

  it("refuses when there is no approved numeric limit", () => {
    expect(calculateAffordability({ limit: null, estimate: 1 }).affordable).toBe(false);
  });

  it("will not let two runners overspend the same remaining allowance", () => {
    // The first runner holds 60 of a 100 limit. The second sees 40 remaining
    // and must not start a 50-unit batch on the strength of the pre-reservation
    // number.
    const second = calculateAffordability({ limit: 100, spent: 0, reservedByOthers: 60, estimate: 50 });
    expect(second.affordable).toBe(false);
    expect(second.reason).toBe(NOT_SELECTED.ALLOWANCE_EXHAUSTED);
    expect(calculateAffordability({ limit: 100, spent: 0, reservedByOthers: 60, estimate: 40 }).affordable).toBe(true);
  });

  it("stops filling a batch once the allowance runs out, and says which item stopped it", () => {
    const result = selectFreshnessWork({
      now: NOW,
      batchSize: 5,
      candidates: [
        item("a", { dueAt: NOW - 3, estimatedCost: 30 }),
        item("b", { dueAt: NOW - 2, estimatedCost: 30 }),
        item("c", { dueAt: NOW - 1, estimatedCost: 30 }),
      ],
      allowance: { limit: 100, spent: 30 },
    });
    expect(result.selectedIds).toEqual(["a", "b"]);
    expect(result.estimatedCost).toBe(60);
    expect(reasonFor(result, "c")).toBe(NOT_SELECTED.ALLOWANCE_EXHAUSTED);
  });

  it("skips an unpriced item without blocking the priced ones behind it", () => {
    const result = selectFreshnessWork({
      now: NOW,
      candidates: [
        item("unpriced", { dueAt: NOW - 3 }),
        item("priced", { dueAt: NOW - 2, estimatedCost: 10 }),
      ],
      allowance: { limit: 100, spent: 0 },
    });
    expect(result.selectedIds).toEqual(["priced"]);
    expect(reasonFor(result, "unpriced")).toBe(NOT_SELECTED.COST_UNAVAILABLE);
  });
});

describe("the discovery reserve survives a tight budget", () => {
  it("charges the reserved discovery slot before maintenance competes for it", () => {
    // The section 15 probe. Reserving list positions alone did nothing:
    // maintenance was allocated first and consumed the whole allowance, so the
    // reserved discovery slot was skipped as unaffordable every cycle.
    const result = selectFreshnessWork({
      now: NOW,
      batchSize: 2,
      discoveryReserve: 1,
      candidates: [
        item("maint", { dueAt: NOW - 1_000, estimatedCost: 1 }),
        item("disc", { kind: WORK_KIND.DISCOVERY, dueAt: NOW - 1, estimatedCost: 1 }),
      ],
      allowance: { limit: 1, spent: 0 },
    });
    expect(result.selectedIds).toEqual(["disc"]);
    expect(result.discoveryDeferred).toEqual([]);
    // The deferred maintenance is real, actionable work, not silence.
    expect(result.dueButBlockedCount).toBe(1);
    expect(result.noWork).toBe(false);
  });

  it("keeps discovery alive across repeated constrained cycles", () => {
    // Ten cycles of a budget that only ever affords one item. Without the
    // reserve being charged first, discovery is starved on every one of them.
    let discoveryRuns = 0;
    for (let cycle = 0; cycle < 10; cycle += 1) {
      const result = selectFreshnessWork({
        now: NOW,
        batchSize: 1,
        discoveryReserve: 1,
        candidates: [
          item(`m${cycle}`, { dueAt: NOW - 5_000, estimatedCost: 1 }),
          item(`d${cycle}`, { kind: WORK_KIND.DISCOVERY, dueAt: NOW - 1, estimatedCost: 1 }),
        ],
        allowance: { limit: 1, spent: 0 },
      });
      discoveryRuns += result.discoverySelected;
    }
    expect(discoveryRuns).toBe(10);
  });

  it("reports why discovery was deferred when it cannot be afforded", () => {
    const result = selectFreshnessWork({
      now: NOW,
      batchSize: 2,
      discoveryReserve: 1,
      candidates: [
        item("cheap-maint", { dueAt: NOW - 1_000, estimatedCost: 1 }),
        item("costly-disc", { kind: WORK_KIND.DISCOVERY, dueAt: NOW - 1, estimatedCost: 99 }),
      ],
      allowance: { limit: 5, spent: 0 },
    });
    expect(result.selectedIds).toEqual(["cheap-maint"]);
    expect(result.discoveryDeferred).toEqual([
      expect.objectContaining({ id: "costly-disc", reason: NOT_SELECTED.ALLOWANCE_EXHAUSTED }),
    ]);
  });

  it("defers unmeasured discovery without claiming it was starved by cost", () => {
    const result = selectFreshnessWork({
      now: NOW,
      batchSize: 2,
      discoveryReserve: 1,
      candidates: [
        item("maint", { dueAt: NOW - 1_000, estimatedCost: 1 }),
        item("unpriced-disc", { kind: WORK_KIND.DISCOVERY, dueAt: NOW - 1 }),
      ],
      allowance: { limit: 50, spent: 0 },
    });
    expect(result.discoveryDeferred).toEqual([
      expect.objectContaining({ id: "unpriced-disc", reason: NOT_SELECTED.COST_UNAVAILABLE }),
    ]);
  });

  it("backfills the slot when a selected candidate cannot be afforded", () => {
    const result = selectFreshnessWork({
      now: NOW,
      batchSize: 2,
      discoveryReserve: 0,
      candidates: [
        item("expensive", { dueAt: NOW - 1_000, estimatedCost: 500 }),
        item("cheap-a", { dueAt: NOW - 900, estimatedCost: 1 }),
        item("cheap-b", { dueAt: NOW - 800, estimatedCost: 1 }),
      ],
      allowance: { limit: 10, spent: 0 },
    });
    // One unaffordable item must not strand the slots behind it.
    expect(result.selectedIds).toEqual(["cheap-a", "cheap-b"]);
  });

  it("lets explicitly urgent work pre-empt the discovery reserve", () => {
    const result = selectFreshnessWork({
      now: NOW,
      batchSize: 1,
      discoveryReserve: 1,
      candidates: [
        item("incident", { dueAt: NOW - 10, urgent: true, estimatedCost: 1 }),
        item("disc", { kind: WORK_KIND.DISCOVERY, dueAt: NOW - 1_000, estimatedCost: 1 }),
      ],
      allowance: { limit: 1, spent: 0 },
    });
    expect(result.selectedIds).toEqual(["incident"]);
  });
});

describe("invalid input cannot create budget", () => {
  it("refuses a negative estimate instead of increasing the allowance", () => {
    // limit 1 with estimate -5 previously returned granted with remainingAfter 6.
    const outcome = calculateAffordability({ limit: 1, spent: 0, estimate: -5 });
    expect(outcome.affordable).toBe(false);
    expect(outcome.reason).toBe(NOT_SELECTED.COST_UNAVAILABLE);
  });

  it("refuses negative or nonfinite limits, spending and outstanding holds", () => {
    expect(calculateAffordability({ limit: -1, estimate: 1 }).affordable).toBe(false);
    expect(calculateAffordability({ limit: 10, spent: -5, estimate: 1 }).affordable).toBe(false);
    expect(calculateAffordability({ limit: 10, reservedByOthers: -5, estimate: 1 }).affordable).toBe(false);
    expect(calculateAffordability({ limit: Number.NaN, estimate: 1 }).affordable).toBe(false);
    expect(calculateAffordability({ limit: Number.POSITIVE_INFINITY, estimate: 1 }).affordable).toBe(false);
  });

  it("rejects a malformed batch shape rather than guessing", () => {
    expect(() => selectFreshnessWork({ candidates: [], batchSize: 0 })).toThrow(/batchSize/);
    expect(() => selectFreshnessWork({ candidates: [], batchSize: 5, discoveryReserve: -1 })).toThrow(/discoveryReserve/);
  });

  it("rejects duplicate candidate identities", () => {
    // The same row twice would be charged twice and reported once.
    expect(() => selectFreshnessWork({ candidates: [item("a"), item("a")] })).toThrow(/duplicate candidate id a/);
    expect(() => selectFreshnessWork({ candidates: [{ kind: WORK_KIND.MAINTENANCE }] })).toThrow(/needs an id/);
  });
});

describe("blocked is not the same as nothing due", () => {
  it("does not report noWork when due work was unaffordable", () => {
    const result = selectFreshnessWork({
      now: NOW,
      candidates: [item("due-but-broke", { estimatedCost: 100 })],
      allowance: { limit: 1, spent: 0 },
    });
    expect(result.selectedIds).toEqual([]);
    expect(result.noWork).toBe(false);
    expect(result.dueButBlockedCount).toBe(1);
  });

  it("does not report noWork when due work has no measured cost", () => {
    const result = selectFreshnessWork({
      now: NOW,
      candidates: [item("due-unpriced")],
      allowance: { limit: 100, spent: 0 },
    });
    expect(result.noWork).toBe(false);
    expect(result.blocked[0].reason).toBe(NOT_SELECTED.COST_UNAVAILABLE);
  });

  it("reports noWork only when nothing was due at all", () => {
    const result = selectFreshnessWork({
      now: NOW,
      candidates: [item("later", { dueAt: NOW + 10_000 })],
      allowance: { limit: 100, spent: 0 },
    });
    expect(result.noWork).toBe(true);
    expect(result.dueButBlockedCount).toBe(0);
  });
});
