import { describe, expect, it } from "vitest";

import { buildSeededDemoCategorizationBaseline } from "./categorization-baseline.mjs";

describe("seeded demo categorization baseline", () => {
  it("reports a manually inspectable aggregate with no merchant strings", () => {
    const baseline = buildSeededDemoCategorizationBaseline();
    expect(baseline.source).toBe("seeded-demo-ledger");
    expect(baseline.total).toBeGreaterThan(10);
    expect(baseline.counts.kept + baseline.counts.corrected + baseline.counts.unassigned).toBe(baseline.total);
    expect(baseline.hitRate).toBeGreaterThanOrEqual(0);
    expect(baseline.hitRate).toBeLessThanOrEqual(1);
    expect(JSON.stringify(baseline)).not.toContain("Netflix");
  });
});
