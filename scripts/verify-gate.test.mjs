import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

import { kernelSuite, OTHER_PHASES, planKernelShards } from "./qualify-freshness-plan.mjs";
import { GATES, jobProblems, kernelReceiptProblems, verifyReceiptProblems } from "./verify-gate.mjs";
import { CODE_LANE_PARTS, VERIFY_LANES } from "./verify-lanes.mjs";
import { testsMentioning } from "./verify-quick.mjs";
import { assertExactCover, planShards, UNIT_SHARD_COUNT } from "./verify-shards.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const origin = { commit: "c".repeat(40), runId: "42" };
const stamp = (body) => ({ schemaVersion: 1, ...origin, ...body });
const directories = [];
afterEach(() => { for (const directory of directories.splice(0)) fs.rmSync(directory, { recursive: true, force: true }); });

describe("shard planning", () => {
  const files = Array.from({ length: 50 }, (_, index) => `shared/${index}-x.test.js`);
  it("covers every file once whatever the weights say, and is repeatable", () => {
    const weights = { [files[3]]: 500, "shared/deleted.test.js": 900 };
    const plan = planShards(files, 6, { weights });
    expect(plan.flat().sort()).toEqual([...files].sort());
    expect(planShards([...files].reverse(), 6, { weights })).toEqual(plan);
  });
  it("keeps files together when one name would also select the other", () => {
    const plan = planShards([...files, "src/a.test.js", "worker/src/a.test.js"], 6);
    expect(plan.filter((shard) => shard.some((file) => file.endsWith("src/a.test.js")))).toHaveLength(1);
  });
  it("refuses a missing, doubled, unknown or empty set", () => {
    expect(() => assertExactCover(["a", "b"], [["a"]], "x")).toThrow("missing");
    expect(() => assertExactCover(["a", "b"], [["a"], ["b", "a"]], "x")).toThrow("exactly once");
    expect(() => assertExactCover(["a"], [["a", "z"]], "x")).toThrow("exactly once");
    expect(() => assertExactCover([], [], "x")).toThrow("no files");
    expect(() => planShards(["a"], 2)).toThrow("run nothing");
  });
});

describe.each(Object.entries(GATES))("the %s gate", (_gate, { needs }) => {
  const ok = Object.fromEntries(needs.map((job) => [job, { result: "success", outputs: {} }]));
  it("accepts only success from every part", () => {
    expect(jobProblems(needs, ok)).toEqual([]);
  });
  for (const part of needs) {
    it.each(["failure", "cancelled", "skipped", "", undefined, "SUCCESS"])(`refuses ${part} when its result is %j`, (result) => {
      expect(jobProblems(needs, { ...ok, [part]: { result } })).toHaveLength(1);
    });
    it(`refuses a missing ${part}`, () => {
      const { [part]: _missing, ...rest } = ok;
      expect(jobProblems(needs, rest)).toEqual([`${part}: never reported`]);
    });
  }
  it.each([null, undefined, [], "success", {}])("refuses %j in place of job results", (value) => {
    expect(jobProblems(needs, value).length).toBeGreaterThan(0);
  });
  it("refuses a part it does not know", () => {
    expect(jobProblems(needs, { ...ok, extra: { result: "success" } })).toHaveLength(1);
  });
});

describe("verify receipts", () => {
  const unitFiles = Array.from({ length: 12 }, (_, index) => `shared/${index}.test.js`);
  const good = () => [
    stamp({ kind: "lane", lane: "code", part: "checks", passed: [...CODE_LANE_PARTS.checks] }),
    stamp({ kind: "lane", lane: "catalog-integration", part: null, passed: [...VERIFY_LANES["catalog-integration"].steps] }),
    ...Array.from({ length: UNIT_SHARD_COUNT }, (_, index) => stamp({ kind: "unit", shard: index + 1,
      files: unitFiles.filter((_file, position) => position % UNIT_SHARD_COUNT === index).map((file) => ({ file, passed: 2, failed: 0, skipped: 1 })) })),
  ];
  const problems = (receipts, files = unitFiles) => verifyReceiptProblems(receipts, { unitFiles: files, ...origin });
  it("accepts complete receipts", () => expect(problems(good())).toEqual([]));
  it("refuses each missing receipt", () => {
    for (const index of good().keys()) expect(problems(good().toSpliced(index, 1)).length).toBeGreaterThan(0);
  });
  it.each([
    ["a doubled receipt", (all) => all.push(structuredClone(all[2]))],
    ["a dropped file", (all) => all[2].files.pop()],
    ["a file in two shards", (all) => all[2].files.push(structuredClone(all[3].files[0]))],
    ["a failed test", (all) => { all[2].files[0].failed = 1; }],
    ["a file without tests", (all) => Object.assign(all[2].files[0], { passed: 0, skipped: 0 })],
    ["a file without counts", (all) => { all[2].files[0] = { file: all[2].files[0].file, failed: 0 }; }],
    ["a dropped code step", (all) => all[0].passed.pop()],
    ["a dropped catalog step", (all) => all[1].passed.shift()],
    ["another commit", (all) => { all[2].commit = "d".repeat(40); }],
    ["another run", (all) => { all[0].runId = "41"; }],
    ["an unknown kind", (all) => all.push(stamp({ kind: "other" }))],
  ])("refuses %s", (_name, change) => {
    const all = good();
    change(all);
    expect(problems(all).length).toBeGreaterThan(0);
  });
  it("refuses a new test file that no shard ran", () => {
    expect(problems(good(), [...unitFiles, "shared/new.test.js"]).join()).toContain("shared/new.test.js");
  });
  it("refuses to judge without its own commit and run", () => {
    expect(verifyReceiptProblems(good(), { unitFiles }).length).toBeGreaterThan(0);
  });
});

describe("kernel receipts", () => {
  const { units, sandboxTests, tests } = kernelSuite(ROOT);
  const good = () => planKernelShards(ROOT).map((shard, index) => stamp({ kind: "kernel", shard: index + 1, units: shard }));
  const problems = (receipts) => kernelReceiptProblems(receipts, { units, ...origin });
  it("plans every denied file and the other phases exactly once", () => {
    expect(problems(good())).toEqual([]);
    expect(planKernelShards(ROOT).filter((shard) => shard.includes(OTHER_PHASES))).toHaveLength(1);
    // Five native files are not in the large denied phase; one extra file is.
    expect(sandboxTests).toHaveLength(tests.length - 5 + 1);
  });
  it("refuses a missing shard, a dropped file and dropped other phases", () => {
    expect(problems(good().slice(1)).length).toBeGreaterThan(0);
    for (const dropped of [sandboxTests[0], OTHER_PHASES]) {
      expect(problems(good().map((receipt) => ({ ...receipt, units: receipt.units.filter((unit) => unit !== dropped) })))).toHaveLength(1);
    }
  });
});

// The real command, as the workflow runs it.
describe("the gate command", () => {
  const run = (needs, receipts = [], gate = "freshness-kernel-qualification") => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "verify-gate-"));
    directories.push(directory);
    receipts.forEach((receipt, index) => {
      fs.mkdirSync(path.join(directory, `part-${index}`));
      fs.writeFileSync(path.join(directory, `part-${index}`, "receipt.json"), JSON.stringify(receipt));
    });
    return spawnSync(process.execPath, [path.join(ROOT, "scripts/verify-gate.mjs"), gate, `--receipts=${directory}`],
      { encoding: "utf8", env: { ...process.env, GITHUB_SHA: origin.commit, GITHUB_RUN_ID: origin.runId, NEEDS_JSON: needs } });
  };
  const needs = (result) => JSON.stringify({ "kernel-governed": { result: "success" }, "kernel-denied": { result } });
  const receipts = planKernelShards(ROOT).map((shard, index) => stamp({ kind: "kernel", shard: index + 1, units: shard }));
  it("exits 0 only when every part passed and is accounted for", () => {
    const result = run(needs("success"), receipts);
    expect(result.stdout).toContain("every part passed");
    expect(result.status).toBe(0);
  });
  it.each(["failure", "cancelled", "skipped"])("exits 1 when a part is %s, even with complete receipts", (result) => {
    expect(run(needs(result), receipts).status).toBe(1);
  });
  it("exits 1 on absent receipts, results, or an unknown gate", () => {
    expect(run(needs("success")).status).toBe(1);
    expect(run("", receipts).status).toBe(1);
    expect(run("{", receipts).status).toBe(1);
    expect(run(needs("success"), receipts, "other").status).toBe(1);
  });
});

describe("the quick command", () => {
  it("finds tests that name a changed file without importing it", () => {
    const sources = { "a.test.js": 'read("docs/plan.json")', "b.test.js": "nothing" };
    expect(testsMentioning(["docs/plan.json"], Object.keys(sources), (file) => sources[file])).toEqual(["a.test.js"]);
  });
});
