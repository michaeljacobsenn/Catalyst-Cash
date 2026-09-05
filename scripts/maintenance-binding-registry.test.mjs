import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import {
  DESTINATION_RESOLUTION,
  deriveDeliveryBindings,
  deriveTestBindings,
  inputSetHash,
  resolveDestination,
  testBindingProofSummary,
} from "./maintenance-binding-registry.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

describe("test binding derivation", () => {
  it("binds co-located tests for real census origins", () => {
    const binding = deriveTestBindings({
      root: ROOT,
      surfaceId: "RECURRING_DETECTION_POLICY",
      origins: ["shared/recurringDetection/index.js", "catalog/stale-table-registry.json"],
    });
    expect(binding.bound).toBe(true);
    expect(binding.testFiles).toContain("shared/recurringDetection/index.test.js");
    // A JSON origin has no co-located test and must not invent one.
    expect(binding.testFiles.every((file) => file.startsWith("shared/"))).toBe(true);
  });

  it("reports no binding rather than guessing when nothing is co-located", () => {
    const binding = deriveTestBindings({
      root: ROOT,
      surfaceId: "NOTHING",
      origins: ["catalog/surface-contract.json"],
    });
    expect(binding.bound).toBe(false);
    expect(binding.testFiles).toEqual([]);
  });
});

describe("delivery resolution", () => {
  it("never resolves a destination this checkout cannot observe", () => {
    for (const destination of ["d1", "runtime-config", "app-store-metadata", "derived-runtime"]) {
      const outcome = resolveDestination({ root: ROOT, destination, origins: [], imports: [] });
      expect(outcome.resolved, destination).toBe(false);
      expect(outcome.observability).toBe("remote");
      expect(outcome.reason).toMatch(/NOT_LOCALLY_OBSERVABLE/);
    }
  });

  it("leaves reachability unresolved when the graph has no edges from the entry", () => {
    // The regression that matters here. The census import graph records no
    // outgoing edges for the Worker entry, and running reachability against an
    // empty set made every Worker module look undelivered. Four surfaces were
    // reported as failing delivery on that basis; all four were false.
    const outcome = resolveDestination({
      root: ROOT,
      destination: "worker",
      origins: ["worker/src/lib/http.js"],
      imports: [{ from: "src/main.tsx", to: "src/modules/ota.js" }],
    });
    expect(outcome.resolved).toBe(false);
    expect(outcome.reason).toMatch(/REACHABILITY_UNAVAILABLE/);
  });

  it("checks reachability when the graph does cover the entry", () => {
    const imports = [
      { from: "src/main.tsx", to: "src/modules/reached.js" },
    ];
    const reached = resolveDestination({
      root: ROOT,
      destination: "app-bundle",
      origins: ["src/modules/reached.js"],
      imports,
    });
    // The file does not exist on disk, so it is absent; what matters is that the
    // reachability arm ran rather than being skipped.
    expect(reached.resolved).toBe(true);
    expect(reached.reachabilityChecked).toBe(true);

    const unreached = resolveDestination({
      root: ROOT,
      destination: "app-bundle",
      origins: ["src/modules/orphan.js"],
      imports,
    });
    expect(unreached.problems).toContain("src/modules/orphan.js:UNREACHABLE_FROM_src/main.tsx");
  });

  it("verifies the generated site mirror against its canonical source", () => {
    const outcome = resolveDestination({
      root: ROOT,
      destination: "pages",
      origins: ["site/data/merchants.json"],
      imports: [],
    });
    expect(outcome.resolved).toBe(true);
    expect(outcome.ok).toBe(true);
    expect(outcome.mirrorFindings).toContain("site/data/merchants.json matches public/data/merchants.json");
  });

  it("reports an absent origin as a delivery problem", () => {
    const outcome = resolveDestination({
      root: ROOT,
      destination: "pages",
      origins: ["site/definitely-not-here.html"],
      imports: [],
    });
    expect(outcome.problems).toContain("site/definitely-not-here.html:ABSENT");
    expect(outcome.ok).toBe(false);
  });

  it("treats one unresolved destination as an unresolved obligation", () => {
    const binding = deriveDeliveryBindings({
      root: ROOT,
      surfaceId: "S",
      deliveryTargets: ["pages", "d1"],
      origins: ["site/data/merchants.json"],
      imports: [],
    });
    expect(binding.allResolved).toBe(false);
    expect(binding.unresolved).toEqual(["d1"]);
  });

  it("declares every destination the contract can name", () => {
    const contract = JSON.parse(fs.readFileSync(path.join(ROOT, "catalog/surface-contract.json"), "utf8"));
    const declared = new Set(contract.surfaces.flatMap((surface) => surface.delivery || []));
    for (const destination of declared) {
      expect(DESTINATION_RESOLUTION[destination], destination).toBeTruthy();
    }
  });
});

describe("proof summary binding", () => {
  it("binds a pass to the exact input set it was run against", () => {
    const summary = testBindingProofSummary({
      binding: { testFiles: ["a.test.js"] },
      results: { byFile: new Map([["a.test.js", { passed: true, testCount: 4 }]]) },
      inputHash: "c".repeat(64),
    });
    expect(summary.ok).toBe(true);
    expect(summary.detail).toContain("cccccccccccc");
    expect(summary.detail).toContain("4 assertions");
  });

  it("changes the input hash when a bound input changes", () => {
    const one = inputSetHash(ROOT, ["package.json"]);
    const two = inputSetHash(ROOT, ["package.json", "catalog/surface-contract.json"]);
    expect(one).not.toBe(two);
  });

  it("records an absent input rather than throwing", () => {
    expect(inputSetHash(ROOT, ["definitely/not/here.json"])).toMatch(/^[0-9a-f]{64}$/);
  });
});
