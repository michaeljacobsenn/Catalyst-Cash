import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

function sliceBetween(source: string, startNeedle: string, endNeedle: string) {
  const start = source.indexOf(startNeedle);
  expect(start).toBeGreaterThanOrEqual(0);
  const end = source.indexOf(endNeedle, start + startNeedle.length);
  expect(end).toBeGreaterThan(start);
  return source.slice(start, end);
}

describe("AuditContext net worth snapshot capture", () => {
  it("captures snapshots only after non-test audits", async () => {
    const source = await readFile("src/modules/contexts/AuditContext.tsx", "utf8");
    const testBranch = sliceBetween(source, "if (testMode) {", "} else {");
    const realAuditBranch = sliceBetween(source, "} else {", "try {\n            const newMilestones");

    expect(testBranch).not.toContain("NET_WORTH_SNAPSHOTS_KEY");
    expect(realAuditBranch).toContain("shouldCaptureNetWorthSnapshot(testMode)");
    expect(realAuditBranch).toContain("buildNetWorthSnapshot({");
    expect(realAuditBranch).toContain("NET_WORTH_SNAPSHOTS_KEY");
  });
});
