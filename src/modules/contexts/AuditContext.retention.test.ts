import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("AuditContext audit history retention wiring", () => {
  it("uses the shared retention helper instead of the legacy 52-entry slices in write paths", () => {
    const source = readFileSync(new URL("./AuditContext.tsx", import.meta.url), "utf8");
    const helperUsages = source.match(/buildRetainedAuditHistory\(/g) || [];

    expect(source).not.toContain("slice(0, 52)");
    expect(helperUsages.length).toBeGreaterThanOrEqual(5);
  });
});
