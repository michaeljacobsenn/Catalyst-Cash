import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("AuditContext audit history retention wiring", () => {
  it("uses the shared retention helper instead of the legacy 52-entry slices in write paths", () => {
    const source = readFileSync(new URL("./AuditContext.tsx", import.meta.url), "utf8");
    const helperUsages = source.match(/buildRetainedAuditHistory\(/g) || [];

    expect(source).not.toContain("slice(0, 52)");
    expect(helperUsages.length).toBeGreaterThanOrEqual(5);
  });

  it("keeps audit-history clearing scoped separately from full factory reset", () => {
    const source = readFileSync(new URL("./AuditContext.tsx", import.meta.url), "utf8");
    const callbackEndPattern = "\\n  \\}, \\[\\]\\);";
    const clearAllBody = source.match(new RegExp(`const clearAll = useCallback\\(async \\(\\): Promise<void> => \\{([\\s\\S]*?)${callbackEndPattern}`))?.[1] || "";
    const factoryResetBody = source.match(new RegExp(`const factoryReset = useCallback\\(async \\(\\): Promise<void> => \\{([\\s\\S]*?)${callbackEndPattern}`))?.[1] || "";

    expect(clearAllBody).toContain("AUDIT_STORAGE_KEYS_TO_CLEAR");
    expect(clearAllBody).not.toContain("db.clear()");
    expect(factoryResetBody).toContain("db.clear()");
  });

  it("clears local audit move-detection evidence with audit data", () => {
    const source = readFileSync(new URL("./AuditContext.tsx", import.meta.url), "utf8");
    const storageKeys = source.match(/const AUDIT_STORAGE_KEYS_TO_CLEAR = \[([\s\S]*?)\];/)?.[1] || "";

    expect(storageKeys).toContain("AUDIT_MOVE_AUTODETECT_STORAGE_KEY");
  });
});
