import { describe, expect, it } from "vitest";

import { resolveResultsBackTarget } from "./resultsBackTarget.js";

describe("resolveResultsBackTarget", () => {
  it("preserves supported review launch surfaces", () => {
    expect(resolveResultsBackTarget("dashboard")).toBe("dashboard");
    expect(resolveResultsBackTarget("history")).toBe("history");
  });

  it("falls back to Audit for missing or unsupported targets", () => {
    expect(resolveResultsBackTarget(null)).toBe("audit");
    expect(resolveResultsBackTarget("results")).toBe("audit");
    expect(resolveResultsBackTarget("settings")).toBe("audit");
  });
});
