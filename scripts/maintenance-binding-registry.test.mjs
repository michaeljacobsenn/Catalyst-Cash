import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import os from "node:os";

import {
  DESTINATION_RESOLUTION,
  executionInputHash,
  executionInputs,
  transitiveLocalInputs,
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

  it("refuses to certify a destination when no origin maps to it", () => {
    // The vacuous pass. Filtering every origin away left checkedPathCount 0 and
    // still returned ok, which certified delivery without inspecting anything.
    const outcome = resolveDestination({
      root: ROOT,
      destination: "pages",
      origins: ["src/modules/issuerCards.js"],
      imports: [],
    });
    expect(outcome.resolved).toBe(false);
    expect(outcome.reason).toMatch(/NO_ARTIFACT_MAPPING/);
    expect(outcome.ok).toBeUndefined();
  });

  it("refuses a destination whose generated artifact is not committed", () => {
    // Reachability is supporting analysis, not proof that a build emitted the
    // required identities and values. The app and Worker bundles are built at
    // release time, so neither can be inspected here.
    for (const destination of ["app-bundle", "worker"]) {
      const outcome = resolveDestination({
        root: ROOT,
        destination,
        origins: [destination === "worker" ? "worker/src/lib/http.js" : "src/modules/ota.js"],
        imports: [{ from: "src/main.tsx", to: "src/modules/ota.js" }],
      });
      expect(outcome.resolved, destination).toBe(false);
      expect(outcome.reason).toMatch(/NO_INSPECTABLE_GENERATED_ARTIFACT/);
      // The analysis is still reported; it just does not decide anything.
      expect(outcome.supportingAnalysis).toBeTruthy();
    }
  });

  it("reports reachability as unavailable when the graph omits the entry", () => {
    const outcome = resolveDestination({
      root: ROOT,
      destination: "worker",
      origins: ["worker/src/lib/http.js"],
      imports: [{ from: "src/main.tsx", to: "src/modules/ota.js" }],
    });
    expect(outcome.supportingAnalysis.kind).toBe("UNAVAILABLE");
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

  it("does not reuse a reachable set computed from a different graph", () => {
    // A process-global cache keyed on entry point alone hands back an answer
    // derived from another graph, which is silently wrong rather than slow.
    const graphA = [{ from: "src/main.tsx", to: "src/modules/only-in-a.js" }];
    const graphB = [{ from: "src/main.tsx", to: "src/modules/only-in-b.js" }];
    const fromA = resolveDestination({
      root: ROOT, destination: "app-bundle", origins: ["src/modules/only-in-b.js"], imports: graphA,
    });
    const fromB = resolveDestination({
      root: ROOT, destination: "app-bundle", origins: ["src/modules/only-in-b.js"], imports: graphB,
    });
    expect(fromA.supportingAnalysis.unreachable).toEqual(["src/modules/only-in-b.js"]);
    expect(fromB.supportingAnalysis.unreachable).toEqual([]);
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
      results: { ran: true, byFile: new Map([["a.test.js", { passed: true, testCount: 4 }]]) },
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

  it("binds the mapped tests and the runner configuration, not just the origins", () => {
    // Hashing only origins let a changed test, or a changed runner config, keep
    // claiming an older pass.
    const base = executionInputHash(ROOT, { origins: ["package.json"], testFiles: [] });
    const withTest = executionInputHash(ROOT, {
      origins: ["package.json"],
      testFiles: ["scripts/verify-lanes.test.mjs"],
    });
    const withConfig = executionInputHash(ROOT, {
      origins: ["package.json"],
      testFiles: [],
      configPaths: ["vite.config.js"],
    });
    expect(withTest).not.toBe(base);
    expect(withConfig).not.toBe(base);
  });

  it("rejects an execution result that ran nothing or asserted nothing", () => {
    expect(testBindingProofSummary({
      binding: { testFiles: ["a.test.js"] },
      results: { ran: false, reason: "TEST_EXECUTION_DISABLED", byFile: new Map() },
      inputHash: "c".repeat(64),
    }).ok).toBe(false);
    expect(testBindingProofSummary({
      binding: { testFiles: ["a.test.js"] },
      results: { ran: true, byFile: new Map() },
      inputHash: "c".repeat(64),
    }).ok).toBe(false);
    const emptySuite = testBindingProofSummary({
      binding: { testFiles: ["a.test.js"] },
      results: { ran: true, byFile: new Map([["a.test.js", { passed: true, testCount: 0 }]]) },
      inputHash: "c".repeat(64),
    });
    expect(emptySuite.ok).toBe(false);
    expect(emptySuite.detail).toMatch(/no assertions/);
  });

  it("labels co-located mappings as candidates, not as coverage evidence", () => {
    const binding = deriveTestBindings({
      root: ROOT,
      surfaceId: "RECURRING_DETECTION_POLICY",
      origins: ["shared/recurringDetection/index.js"],
    });
    expect(binding.evidenceStrength).toBe("CANDIDATE_MAPPING");
  });

  it("records an absent input rather than throwing", () => {
    expect(inputSetHash(ROOT, ["definitely/not/here.json"])).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("execution inputs cover what the tests actually load", () => {
  function scratch() {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "binding-inputs-"));
    fs.mkdirSync(path.join(root, "src", "deep"), { recursive: true });
    fs.writeFileSync(path.join(root, "src", "deep", "leaf.js"), "export const leaf = 1;\n");
    fs.writeFileSync(path.join(root, "src", "middle.js"), 'import { leaf } from "./deep/leaf.js";\nexport const middle = leaf;\n');
    fs.writeFileSync(path.join(root, "src", "surface.js"), 'import { middle } from "./middle.js";\nexport const surface = middle;\n');
    fs.writeFileSync(path.join(root, "src", "surface.test.js"), 'import { surface } from "./surface.js";\nexport default surface;\n');
    fs.writeFileSync(path.join(root, "package.json"), "{}\n");
    fs.writeFileSync(path.join(root, "vite.config.js"), "export default {};\n");
    fs.writeFileSync(path.join(root, "package-lock.json"), "{}\n");
    return root;
  }

  it("follows imports to a fixed point rather than stopping at the seeds", () => {
    const root = scratch();
    try {
      const closure = transitiveLocalInputs(root, ["src/surface.js", "src/surface.test.js"]);
      expect(closure.files).toEqual([
        "src/deep/leaf.js",
        "src/middle.js",
        "src/surface.js",
        "src/surface.test.js",
      ]);
      expect(closure.truncated).toBe(false);
      expect(closure.unresolved).toEqual([]);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("changes the hash when a module two levels down the import graph changes", () => {
    // The gap section 12 left open: hashing origins, tests and config alone let
    // an edit to a transitively imported module keep claiming an older pass.
    const root = scratch();
    try {
      const options = { origins: ["src/surface.js"], testFiles: ["src/surface.test.js"] };
      const before = executionInputs(root, options);
      // The four source files plus vite.config.js, which is walked as a seed so
      // that a fixture the runner configuration loads is an input too.
      expect(before.transitiveCount).toBe(5);
      fs.writeFileSync(path.join(root, "src", "deep", "leaf.js"), "export const leaf = 2;\n");
      expect(executionInputs(root, options).hash).not.toBe(before.hash);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("records a relative import it cannot resolve instead of narrowing the set", () => {
    const root = scratch();
    try {
      const options = { origins: ["src/surface.js"], testFiles: [] };
      const before = executionInputs(root, options);
      fs.appendFileSync(path.join(root, "src", "middle.js"), 'import "./not-here.js";\n');
      const after = executionInputs(root, options);
      expect(after.unresolvedCount).toBe(1);
      expect(after.hash).not.toBe(before.hash);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("resolves a TypeScript source imported through its emitted .js specifier", () => {
    const root = scratch();
    try {
      fs.writeFileSync(path.join(root, "src", "typed.ts"), "export const typed = 1;\n");
      fs.writeFileSync(path.join(root, "src", "entry.js"), 'import { typed } from "./typed.js";\nexport default typed;\n');
      const closure = transitiveLocalInputs(root, ["src/entry.js"]);
      expect(closure.files).toContain("src/typed.ts");
      expect(closure.unresolved).toEqual([]);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("includes an imported JSON fixture in the identity", () => {
    // The section 14 probe: an entry module importing ./data.json, the value
    // changed from 1 to 999. The hash did not move, because a resolved
    // non-executable file was skipped before it was ever added to the set.
    const root = scratch();
    try {
      fs.writeFileSync(path.join(root, "src", "data.json"), '{ "value": 1 }\n');
      fs.writeFileSync(path.join(root, "src", "entry.js"), 'import data from "./data.json";\nexport default data.value;\n');
      const options = { origins: ["src/entry.js"], testFiles: [] };
      const before = executionInputs(root, options);
      expect(transitiveLocalInputs(root, ["src/entry.js"]).files).toContain("src/data.json");

      fs.writeFileSync(path.join(root, "src", "data.json"), '{ "value": 999 }\n');
      const after = executionInputs(root, options);
      expect(after.hash).not.toBe(before.hash);
      // And the before/after comparison the proof path performs sees it.
      expect(testBindingProofSummary({
        binding: { testFiles: ["a.test.js"] },
        results: { ran: true, byFile: new Map([["a.test.js", { passed: true, testCount: 2 }]]) },
        inputHash: before.hash,
        inputHashAfterRun: after.hash,
        inputClosure: after,
      }).detail).toMatch(/changed while the tests were running/);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("includes other resolved data and asset imports, without recursing into them", () => {
    const root = scratch();
    try {
      fs.writeFileSync(path.join(root, "src", "styles.css"), ".a { color: red; }\n");
      fs.writeFileSync(path.join(root, "src", "entry.js"), 'import "./styles.css";\nexport default 1;\n');
      const closure = transitiveLocalInputs(root, ["src/entry.js"]);
      expect(closure.files).toContain("src/styles.css");
      expect(closure.unresolved).toEqual([]);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("separates a dangling reference in a comment from a real unresolved import", () => {
    // A stale path in a JSDoc type annotation is a documentation defect, not an
    // unproven dependency closure, and must not block certification. A missing
    // module in executable position must.
    const root = scratch();
    try {
      fs.writeFileSync(
        path.join(root, "src", "entry.js"),
        '/** @param {import("../../types/index.js").Thing} thing */\nexport default (thing) => thing;\n',
      );
      const commented = executionInputs(root, { origins: ["src/entry.js"], testFiles: [] });
      expect(commented.unresolvedCount).toBe(0);
      expect(commented.unresolvedInCommentCount).toBe(1);
      expect(commented.closureComplete).toBe(true);

      fs.appendFileSync(path.join(root, "src", "entry.js"), 'import "./gone.js";\n');
      const real = executionInputs(root, { origins: ["src/entry.js"], testFiles: [] });
      expect(real.unresolvedCount).toBe(1);
      expect(real.closureComplete).toBe(false);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("walks what the runner configuration itself loads", () => {
    const root = scratch();
    try {
      fs.writeFileSync(path.join(root, "fixture.json"), '{ "seed": 1 }\n');
      fs.writeFileSync(path.join(root, "vite.config.js"), 'import seed from "./fixture.json";\nexport default { seed };\n');
      const options = { origins: ["src/surface.js"], testFiles: [] };
      const before = executionInputs(root, options);
      fs.writeFileSync(path.join(root, "fixture.json"), '{ "seed": 2 }\n');
      expect(executionInputs(root, options).hash).not.toBe(before.hash);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("does not treat a package dependency as a missing repository input", () => {
    const root = scratch();
    try {
      fs.writeFileSync(path.join(root, "src", "entry.js"), 'import React from "react";\nexport default React;\n');
      const closure = transitiveLocalInputs(root, ["src/entry.js"]);
      expect(closure.unresolved).toEqual([]);
      expect(closure.files).toEqual(["src/entry.js"]);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("an unproven closure cannot certify a binding", () => {
  const passing = {
    binding: { testFiles: ["a.test.js"] },
    results: { ran: true, byFile: new Map([["a.test.js", { passed: true, testCount: 4 }]]) },
    inputHash: "c".repeat(64),
  };

  it("refuses when a dependency could not be resolved", () => {
    // Including the warning text in the digest makes the hash honest about what
    // it covered. It does not make the closure complete, and only the second
    // claim licenses "bound to every byte tested".
    const summary = testBindingProofSummary({
      ...passing,
      inputClosure: {
        closureComplete: false,
        unresolvedCount: 1,
        unresolved: ["src/a.js -> ./missing.js"],
        truncated: false,
        transitiveCount: 12,
      },
    });
    expect(summary.ok).toBe(false);
    expect(summary.detail).toMatch(/not proven complete/);
    expect(summary.detail).toMatch(/src\/a\.js -> \.\/missing\.js/);
  });

  it("refuses when the dependency walk was truncated", () => {
    const summary = testBindingProofSummary({
      ...passing,
      inputClosure: { closureComplete: false, unresolvedCount: 0, unresolved: [], truncated: true, transitiveCount: 5000 },
    });
    expect(summary.ok).toBe(false);
    expect(summary.detail).toMatch(/file limit/);
  });

  it("reports the proven input count alongside a pass", () => {
    const summary = testBindingProofSummary({
      ...passing,
      inputClosure: { closureComplete: true, unresolvedCount: 0, unresolved: [], truncated: false, transitiveCount: 31 },
    });
    expect(summary.ok).toBe(true);
    expect(summary.detail).toContain("31 proven input file(s)");
  });
});

describe("a result is rejected when its inputs moved under it", () => {
  const passing = {
    binding: { testFiles: ["a.test.js"] },
    results: { ran: true, byFile: new Map([["a.test.js", { passed: true, testCount: 4 }]]) },
    inputHash: "c".repeat(64),
  };

  it("accepts a run whose inputs are unchanged at the end", () => {
    expect(testBindingProofSummary({ ...passing, inputHashAfterRun: "c".repeat(64) }).ok).toBe(true);
  });

  it("refuses to attribute a pass to either state when the inputs drifted", () => {
    // Without the post-run comparison the result is attributed to the input set
    // as it stood when the run started, and an edit made while the suite was
    // executing is credited to a pass that never saw it.
    const drifted = testBindingProofSummary({ ...passing, inputHashAfterRun: "d".repeat(64) });
    expect(drifted.ok).toBe(false);
    expect(drifted.detail).toMatch(/changed while the tests were running/);
  });

  it("stays backward compatible when no post-run hash is supplied", () => {
    expect(testBindingProofSummary(passing).ok).toBe(true);
  });
});
