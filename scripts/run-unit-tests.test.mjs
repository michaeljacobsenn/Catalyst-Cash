import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ISOLATED_UNIT_FILES, localFastWorkers, planUnitShards, runUnitTests, verifyUnitPartition } from "./run-unit-tests.mjs";
import { UNIT_SHARD_COUNT } from "./verify-shards.mjs";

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
  // The second case is what a large Mac chooses by itself; nothing here is replayed history.
  it.each([[0, null], [1, null], [null, null], [0, 5], [1, 5]])("runs every group after first group status %s with %s fast workers", (status, fastWorkers) => {
    const calls = [];
    const result = runUnitTests([], (_binary, args, options) => {
      calls.push(args);
      if (args[1] === "list") {
        const filters = args.slice(2, -2);
        const selected = !filters.length ? files : filters[0] === "--exclude" ? [files.at(-1)] : [filters[0]];
        return { status: 0, stdout: JSON.stringify(selected.map((file) => ({ file: path.resolve(options.cwd, file) }))) };
      }
      return { status: calls.filter((call) => call[1] === "run").length === 1 ? status : 0 };
    }, { fastWorkers });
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

describe("local worker choice", () => {
  const large = { platform: "darwin", env: {}, cpus: 15, memory: 24 * 1024 ** 3 };
  it("adds workers only on a large Mac outside CI", () => {
    expect(localFastWorkers(large)).toBe(5);
    expect(localFastWorkers({ ...large, env: { GITHUB_ACTIONS: "true" } })).toBeNull();
    expect(localFastWorkers({ ...large, env: { CI: "1" } })).toBeNull();
    expect(localFastWorkers({ ...large, platform: "linux" })).toBeNull();
    expect(localFastWorkers({ ...large, cpus: 8 })).toBeNull();
    expect(localFastWorkers({ ...large, memory: 16 * 1024 ** 3 })).toBeNull();
  });
  it.each([0, 1, 2])("runs history replays on the configured workers and every phase after a failure in run %s", (failing) => {
    const replay = "scripts/catalog-census-example.test.mjs";
    const fake = fakeVitest([...ISOLATED_UNIT_FILES, replay, "shared/example.test.js"], { failing: ISOLATED_UNIT_FILES.length - 1 + failing });
    expect(runUnitTests([], fake.execute, { fastWorkers: 5 })).toBe(1);
    expect(fake.runs).toHaveLength(ISOLATED_UNIT_FILES.length + 2);
    const [replayRun, fastRun] = fake.runs.slice(-2);
    expect(replayRun.files).toEqual([replay]);
    expect(replayRun.args.join(" ")).not.toContain("--maxWorkers");
    expect(fastRun.files).toEqual(["shared/example.test.js"]);
    expect(fastRun.args).toContain("--maxWorkers=5");
  });
});

// Selects like Vitest: names match by substring and --exclude by exact path.
function fakeVitest(files, { failing = -1, status = 1, report = (selected) => selected.map((file) => ({ file, tests: ["passed"] })) } = {}) {
  const runs = [];
  return {
    runs,
    execute: (_binary, [, command, ...args], options) => {
      const excluded = args.filter((_, index) => args[index - 1] === "--exclude");
      const names = args.filter((arg, index) => !arg.startsWith("--") && args[index - 1] !== "--exclude");
      const selected = files.filter((file) => !excluded.includes(file) && (!names.length || names.some((name) => file.includes(name))));
      if (command === "list") return { status: 0, stdout: JSON.stringify(selected.map((file) => ({ file: path.join(options.cwd, file) }))) };
      runs.push({ args, files: selected });
      const output = args.find((arg) => arg.startsWith("--outputFile.json="))?.slice("--outputFile.json=".length);
      const reported = report(selected, runs.length - 1);
      if (output && reported) {
        fs.writeFileSync(output, JSON.stringify({ testResults: reported.map(({ file, tests }) => ({
          name: path.join(options.cwd, file), status: tests.includes("failed") ? "failed" : "passed", assertionResults: tests.map((state) => ({ status: state })) })) }));
      }
      return { status: runs.length - 1 === failing ? status : 0 };
    },
  };
}

describe("hosted unit shards", () => {
  const files = [...ISOLATED_UNIT_FILES, ...Array.from({ length: 40 }, (_, index) => `shared/new-${index}.test.js`),
    "src/a.test.js", "worker/src/a.test.js"];
  const shard = (number, options, extra = []) => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "unit-shard-test-"));
    const receipt = path.join(directory, "receipt.json");
    try {
      const fake = fakeVitest(files, options);
      const status = runUnitTests([`--ci-shard=${number}/${UNIT_SHARD_COUNT}`, `--receipt=${receipt}`, ...extra], fake.execute);
      return { status, runs: fake.runs, receipt: fs.existsSync(receipt) ? JSON.parse(fs.readFileSync(receipt, "utf8")) : null };
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  };
  it("runs every file, including new ones, in exactly one shard", () => {
    const results = Array.from({ length: UNIT_SHARD_COUNT }, (_, index) => shard(index + 1));
    expect(results.map(({ status }) => status)).toEqual(results.map(() => 0));
    expect(results.flatMap(({ runs }) => runs.flatMap((run) => run.files)).sort()).toEqual([...files].sort());
    expect(results.flatMap(({ receipt }) => receipt.files.map(({ file }) => file)).sort()).toEqual([...files].sort());
  });
  it("still runs each measured file alone on one worker", () => {
    const runs = Array.from({ length: UNIT_SHARD_COUNT }, (_, index) => shard(index + 1).runs).flat();
    for (const file of ISOLATED_UNIT_FILES) {
      const [run, ...others] = runs.filter((entry) => entry.files.includes(file));
      expect(others).toEqual([]);
      expect(run.files).toEqual([file]);
      expect(run.args).toContain("--maxWorkers=1");
    }
  });
  const withSerial = planUnitShards(files).findIndex((plan) => plan.length > 1
    && plan.some((file) => ISOLATED_UNIT_FILES.includes(file))) + 1;
  it.each([1, null])("fails without a receipt, but runs later groups, when the first group exits %s", (status) => {
    const result = shard(withSerial, { failing: 0, status });
    expect(result.status).toBe(1);
    expect(result.receipt).toBeNull();
    expect(result.runs.length).toBeGreaterThan(1);
  });
  it.each([
    ["leaves a file out", (selected) => selected.slice(1).map((file) => ({ file, tests: ["passed"] }))],
    ["leaves no report", () => null],
    ["reports a file without tests", (selected) => selected.map((file) => ({ file, tests: [] }))],
    ["skips a whole file", (selected) => selected.map((file) => ({ file, tests: ["skipped", "skipped"] }))],
    ["skips one test that is not expected to skip", (selected) => selected.map((file) => ({ file, tests: ["passed", "skipped"] }))],
    ["leaves a test pending", (selected) => selected.map((file) => ({ file, tests: ["passed", "pending"] }))],
    ["leaves a test to do", (selected) => selected.map((file) => ({ file, tests: ["passed", "todo"] }))],
    ["reports a failed test", (selected) => selected.map((file) => ({ file, tests: ["passed", "failed"] }))],
  ])("fails although Vitest exited 0 when it %s", (_name, report) => {
    expect(shard(1, { report })).toMatchObject({ status: 1, receipt: null });
  });
  it.each(ISOLATED_UNIT_FILES)("refuses every shard when %s is gone", (gone) => {
    const rest = files.filter((file) => file !== gone);
    for (let number = 1; number <= UNIT_SHARD_COUNT; number += 1) {
      const fake = fakeVitest(rest);
      expect(() => runUnitTests([`--ci-shard=${number}/${UNIT_SHARD_COUNT}`], fake.execute)).toThrow("must run alone");
      expect(fake.runs).toEqual([]);
    }
  });
  it.each(["0/6", "7/6", "1/5", "1", "", "1/6x"])("refuses the shard %j", (value) => {
    expect(() => runUnitTests([`--ci-shard=${value}`], fakeVitest(files).execute)).toThrow("Invalid shard");
  });
  it("refuses arguments that could narrow a shard", () => {
    expect(() => shard(1, {}, ["--testNamePattern=x"])).toThrow("no other arguments");
    expect(() => runUnitTests(["--receipt=x"], fakeVitest(files).execute)).toThrow("needs --ci-shard");
  });
});
