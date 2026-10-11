import path from "node:path";
import { describe, expect, it } from "vitest";
import { ISOLATED_UNIT_FILES, runUnitTests, verifyUnitPartition } from "./run-unit-tests.mjs";

describe("exhaustive unit isolation", () => {
  const files = [...ISOLATED_UNIT_FILES, "shared/example.test.js"];
  const groups = [...ISOLATED_UNIT_FILES.map((file) => [file]), [files.at(-1)]];
  it("refuses omissions, duplicates and grouping a measured file with another", () => {
    expect(() => verifyUnitPartition(files, groups)).not.toThrow();
    expect(() => verifyUnitPartition(files, groups.slice(1))).toThrow("exactly once");
    expect(() => verifyUnitPartition(files, [...groups, groups[0]])).toThrow("exactly once");
    expect(() => verifyUnitPartition(files, [[files[0], files.at(-1)], ...groups.slice(1, -1)])).toThrow("alone");
  });
  it("preserves focused native arguments and abnormal process failure", () => {
    let captured;
    expect(runUnitTests(["scripts/native.test.mjs", "--maxWorkers=1"], (_binary, args, options) => {
      captured = { args, options }; return { status: null };
    })).toBe(1);
    expect(captured.args.slice(1)).toEqual(["run", "--reporter=dot", "scripts/native.test.mjs", "--maxWorkers=1"]);
    expect(captured.options.env.CI).toBe("1");
  });
  it.each([0, 1, null])("runs every group after first group status %s", (status) => {
    const calls = [];
    const result = runUnitTests([], (_binary, args, options) => {
      calls.push(args);
      if (args[1] === "list") {
        const filters = args.slice(2, -2);
        const selected = !filters.length ? files : filters[0] === "--exclude" ? [files.at(-1)] : [filters[0]];
        return { status: 0, stdout: JSON.stringify(selected.map((file) => ({ file: path.resolve(options.cwd, file) }))) };
      }
      return { status: calls.filter((call) => call[1] === "run").length === 1 ? status : 0 };
    });
    const runs = calls.filter((call) => call[1] === "run");
    expect(runs).toHaveLength(ISOLATED_UNIT_FILES.length + 1);
    expect(result).toBe(status === 0 ? 0 : 1);
    for (const args of runs.slice(0, -1)) expect(args).toContain("--maxWorkers=1");
    expect(runs.at(-1).filter((arg) => arg === "--exclude")).toHaveLength(ISOLATED_UNIT_FILES.length);
  });
  it("fails closed before running any suite if discovery fails", () => {
    expect(() => runUnitTests([], () => ({ status: 1, stderr: "broken config" }))).toThrow("discovery failed");
  });
});
