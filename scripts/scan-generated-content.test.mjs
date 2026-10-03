import crypto from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { scanGeneratedContent } from "./scan-generated-content.mjs";

afterEach(() => vi.unstubAllEnvs());

describe("generated content secret scanning", () => {
  it("scans the complete proposed file with the real scanner", () => {
    const result = scanGeneratedContent("catalog/proposed.json", '{"enabled":false}\n');
    expect(result.scannedFileCount).toBe(1);
    expect(result.totalCount).toBe(0);
  });

  it("refuses synthetic credential-shaped bytes without exposing them in errors", () => {
    const synthetic = ["sk", "proj", crypto.randomBytes(64).toString("hex")].join("-");
    let error;
    try { scanGeneratedContent("scripts/proposed.js", `const apiKey = "${synthetic}";\n`); }
    catch (caught) { error = caught; }
    expect(error).toBeInstanceOf(Error);
    expect(error.message).toBe("generated file scan failed: scripts/proposed.js");
    expect(String(error)).not.toContain(synthetic);
  });

  it("fails closed when the genuine scanner is unavailable", () => {
    vi.stubEnv("PATH", "");
    expect(() => scanGeneratedContent("proposed.json", "{}\n"))
      .toThrow("generated file scan failed: proposed.json");
  });
});
