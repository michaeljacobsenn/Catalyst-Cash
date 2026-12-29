import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

import { kernelSuite, OTHER_PHASES, planKernelShards, shardPhases, SIGNED_DAY_CASES } from "./qualify-freshness-plan.mjs";
import { governedProblems, governedSummary } from "./qualify-governed-ci.mjs";
import { ISOLATED_UNIT_FILES, planUnitShards } from "./run-unit-tests.mjs";
import { evidenceProblems, EXPECTED_SKIPS, summarizeReport } from "./verify-evidence.mjs";
import { GATES, jobProblems, kernelReceiptProblems, verifyReceiptProblems } from "./verify-gate.mjs";
import { CODE_LANE_PARTS, VERIFY_LANES } from "./verify-lanes.mjs";
import { testsMentioning } from "./verify-quick.mjs";
import { assertExactCover, planShards } from "./verify-shards.mjs";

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

const entry = (file, counts = {}) => ({ file, passed: 2, failed: 0, skipped: 0, other: 0, ...counts });

describe("execution evidence", () => {
  const allowed = { skips: { a: 2, b: 2 }, fullySkipped: ["b"] };
  it("accepts passes, and skips up to the recorded number", () => {
    expect(evidenceProblems(["a", "b", "c"], [entry("a", { skipped: 2 }), entry("b", { passed: 0, skipped: 2 }), entry("c")], allowed)).toEqual([]);
  });
  it.each([
    ["an extra skip", entry("a", { skipped: 3 })],
    ["a file that only skipped", entry("a", { passed: 0, skipped: 2 })],
    ["negative counts", entry("a", { passed: -1, skipped: 2 })],
    ["fractions", entry("a", { passed: 0.5 })],
    ["text", entry("a", { passed: "2" })],
    ["an unfinished test", entry("a", { other: 1 })],
    ["no counts", { file: "a" }],
    ["another file", entry("z")],
    ["nothing", null],
  ])("refuses %s", (_name, value) => expect(evidenceProblems(["a"], [value], allowed).length).toBeGreaterThan(0));
  it.each([undefined, null, {}, []])("refuses %j as a report", (value) => {
    expect(evidenceProblems(["a"], value, allowed).length).toBeGreaterThan(0);
  });
  it("counts a file that failed to load, and unknown results, as not passed", () => {
    const report = { testResults: [{ name: "/r/a", status: "failed", assertionResults: [] },
      { name: "/r/b", status: "passed", assertionResults: [{ status: "passed" }, { status: "todo" }, { status: "new" }] }] };
    expect(summarizeReport(report, "/r")).toEqual([{ file: "a", passed: 0, failed: 1, skipped: 0, other: 0 },
      { file: "b", passed: 1, failed: 0, skipped: 0, other: 2 }]);
  });
  it("records skips only for files that exist", () => {
    for (const { skips, fullySkipped } of [EXPECTED_SKIPS.linuxUnit, EXPECTED_SKIPS.macosKernel]) {
      for (const file of Object.keys(skips)) expect(fs.existsSync(path.join(ROOT, file)), file).toBe(true);
      expect(fullySkipped.filter((file) => !Object.hasOwn(skips, file))).toEqual([]);
    }
  });
});

describe("verify receipts", () => {
  const unitFiles = [...ISOLATED_UNIT_FILES, ...Array.from({ length: 30 }, (_, index) => `shared/${index}.test.js`)];
  const base = "b".repeat(40);
  const good = () => [
    stamp({ kind: "lane", lane: "code", part: "checks", base, passed: [...CODE_LANE_PARTS.checks] }),
    stamp({ kind: "lane", lane: "catalog-integration", part: null, base: null, passed: [...VERIFY_LANES["catalog-integration"].steps] }),
    ...planUnitShards(unitFiles).map((files, index) => stamp({ kind: "unit", shard: index + 1, base, files: files.map((file) => entry(file)) })),
    stamp({ kind: "audit", high: 0, critical: 0, dependencies: 85 }),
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
    ["an empty shard whose files moved to another", (all) => all[3].files.push(...all[2].files.splice(0))],
    ["a failed test", (all) => { all[2].files[0].failed = 1; }],
    ["a file that only skipped", (all) => Object.assign(all[2].files[0], { passed: 0, skipped: 25 })],
    ["negative counts", (all) => Object.assign(all[2].files[0], { passed: -1, skipped: 2 })],
    ["a file without counts", (all) => { all[2].files[0] = { file: all[2].files[0].file, failed: 0 }; }],
    ["no files", (all) => { delete all[2].files; }],
    ["a dropped code step", (all) => all[0].passed.pop()],
    ["a dropped catalog step", (all) => all[1].passed.shift()],
    ["a missing base in one shard", (all) => { all[2].base = null; }],
    ["a different base in one shard", (all) => { all[2].base = "e".repeat(40); }],
    ["no base anywhere", (all) => all.forEach((receipt) => { receipt.base = null; })],
    ["an audit with findings", (all) => { all.at(-1).high = 1; }],
    ["an audit of nothing", (all) => { all.at(-1).dependencies = 0; }],
    ["an audit without a result", (all) => { delete all.at(-1).critical; }],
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
  it.each(ISOLATED_UNIT_FILES)("refuses a run in which %s no longer exists", (gone) => {
    const rest = good();
    for (const receipt of rest) if (receipt.files) receipt.files = receipt.files.filter(({ file }) => file !== gone);
    expect(problems(rest, unitFiles.filter((file) => file !== gone)).join()).toContain("must run alone");
  });
  it("refuses to judge without its own commit and run", () => {
    expect(verifyReceiptProblems(good(), { unitFiles }).length).toBeGreaterThan(0);
  });
});

const governed = { sourceCommit: origin.commit, vitestFiles: [4, 3], vitestTests: [27, 24], vitestSkipped: [0, 0],
  node: { tests: 83, pass: 81, fail: 0, cancelled: 0, skipped: 2, todo: 0 } };
const kernelPhases = (units) => Object.fromEntries(Object.entries(shardPhases(units)).map(([name, files]) => {
  const { denied, loopback } = SIGNED_DAY_CASES;
  const cases = { "signed-day-denied": { passed: [...denied], skipped: [...loopback] },
    "signed-day-loopback": { passed: [...loopback], skipped: [...denied] } }[name];
  return [name, { files: files.map((file) => entry(file, cases && { passed: cases.passed.length, skipped: cases.skipped.length })),
    ...(cases ? { cases } : {}) }];
}));
const kernelReceipts = () => [stamp({ kind: "governed", ...structuredClone(governed) }),
  ...planKernelShards(ROOT).map((units, index) => stamp({ kind: "kernel", shard: index + 1, phases: kernelPhases(units) }))];

describe("kernel receipts", () => {
  const { sandboxTests, tests, units } = kernelSuite(ROOT);
  const problems = (receipts) => kernelReceiptProblems(receipts, { plan: planKernelShards(ROOT), ...origin });
  const main = (all) => all.find((receipt) => receipt.phases?.semantic).phases;
  const other = (all) => all.find((receipt) => receipt.phases && !receipt.phases.semantic).phases;
  const signedDay = (all) => ({ inside: main(all)["signed-day-denied"], outside: main(all)["signed-day-loopback"] });
  it("records 62 distinct signed-day cases, 3 of them outside the denial", () => {
    const { denied, loopback } = SIGNED_DAY_CASES;
    expect([denied.length, loopback.length, new Set([...denied, ...loopback]).size]).toEqual([59, 3, 62]);
  });
  it("plans every denied file and the other phases exactly once", () => {
    expect(problems(kernelReceipts())).toEqual([]);
    expect(planKernelShards(ROOT).flat().sort()).toEqual([...units].sort());
    expect(planKernelShards(ROOT).filter((shard) => shard.includes(OTHER_PHASES))).toHaveLength(1);
    // Five native files are not in the large denied phase; one extra file is.
    expect(sandboxTests).toHaveLength(tests.length - 5 + 1);
  });
  it("refuses each missing receipt and each missing phase", () => {
    for (const index of kernelReceipts().keys()) expect(problems(kernelReceipts().toSpliced(index, 1)).length).toBeGreaterThan(0);
    for (const pick of [main, other]) {
      for (const name of Object.keys(pick(kernelReceipts()))) {
        const all = kernelReceipts();
        delete pick(all)[name];
        expect(problems(all).length, name).toBeGreaterThan(0);
      }
    }
  });
  it("refuses any phase that ran nothing", () => {
    for (const name of Object.keys(main(kernelReceipts()))) {
      const all = kernelReceipts();
      const phase = main(all)[name];
      for (const file of phase.files) Object.assign(file, { passed: 0, skipped: 62 });
      if (phase.cases) phase.cases = { passed: [], skipped: [...SIGNED_DAY_CASES.denied, ...SIGNED_DAY_CASES.loopback] };
      expect(problems(all).length, name).toBeGreaterThan(0);
    }
  });
  it.each([
    ["a dropped denied file", (all) => main(all).denied.files.pop()],
    ["a denied phase moved to the other shard", (all) => main(all).denied.files.push(...other(all).denied.files.splice(0))],
    ["a signed-day case gone from both reports with adjusted counts", (all) => {
      const { inside, outside } = signedDay(all);
      inside.cases.passed.pop();
      outside.cases.skipped = [...inside.cases.passed];
      inside.files[0].passed -= 1;
      outside.files[0].skipped -= 1;
    }],
    ["a loopback case passing twice while a denied case is lost", (all) => {
      const { inside, outside } = signedDay(all);
      const lost = inside.cases.passed.pop();
      inside.cases.passed.push(inside.cases.skipped[0]);
      outside.cases.skipped = outside.cases.skipped.map((name) => (name === lost ? inside.cases.skipped[0] : name));
    }],
    ["a doubled signed-day name", (all) => { const { cases } = signedDay(all).inside; cases.passed[0] = cases.passed[1]; }],
    ["a renamed signed-day case", (all) => { signedDay(all).outside.cases.passed[0] += "x"; }],
    ["signed-day counts that disagree with the names", (all) => { signedDay(all).inside.files[0].passed -= 1; }],
    ["a negative signed-day count", (all) => { signedDay(all).outside.files[0].passed = -3; }],
    ["signed-day results without names", (all) => { delete signedDay(all).inside.cases; }],
    ["a phase that is not planned", (all) => { other(all).semantic = structuredClone(main(all).semantic); }],
    ["a governed run of another commit", (all) => { all[0].sourceCommit = "d".repeat(40); }],
    ["a governed run without a suite", (all) => { all[0].vitestFiles = [4]; }],
    ["a governed run with fewer policy or pilot tests", (all) => { all[0].vitestTests = [4, 3]; }],
    ["a governed run missing one policy test", (all) => { all[0].vitestTests = [26, 24]; }],
    ["a governed run with a second pilot skip", (all) => { all[0].vitestSkipped = [0, 2]; }],
    ["a governed run with a policy skip", (all) => { all[0].vitestSkipped = [1, 0]; }],
    ["a governed run with a negative skip", (all) => { all[0].vitestSkipped = [0, -1]; }],
    ["a governed run without skip counts", (all) => { delete all[0].vitestSkipped; }],
    ["a governed run with impossible counts", (all) => Object.assign(all[0].node, { pass: 84, skipped: -1 })],
    ["a governed run with fractions", (all) => Object.assign(all[0].node, { pass: 81.5, skipped: 1.5 })],
    ["a governed run with counts that do not add up", (all) => Object.assign(all[0].node, { pass: 82 })],
    ["a governed run with fewer tests", (all) => Object.assign(all[0].node, { tests: 82, pass: 80 })],
    ["a governed run with another skip", (all) => Object.assign(all[0].node, { pass: 80, skipped: 3 })],
  ])("refuses %s", (_name, change) => {
    const all = kernelReceipts();
    change(all);
    expect(problems(all).length).toBeGreaterThan(0);
  });
});

describe("governed output", () => {
  // The totals exactly as GitHub printed them in runs 52342784216 and 52629064766.
  const hosted = (policy = "27 passed (27)", pilot = "23 passed | 1 skipped (24)") => [
    `{"disposableTuple":{"sourceCommit":"${origin.commit}"}}`,
    ` Test Files  4 passed (4)`, `      Tests  ${policy}`,
    ...Object.entries(governed.node).map(([name, value]) => `ℹ ${name} ${value}`),
    ` Test Files  3 passed (3)`, `      Tests  ${pilot}`].join("\n");
  const hostedProblems = (...totals) => governedProblems(governedSummary(hosted(...totals)), origin.commit);
  it("accepts the one pilot test hosted machines skip, and the Mac run that skips none", () => {
    expect(hostedProblems()).toEqual([]);
    expect(hostedProblems("27 passed (27)", "24 passed (24)")).toEqual([]);
  });
  it.each([
    ["a second pilot skip", "27 passed (27)", "22 passed | 2 skipped (24)"],
    ["a policy skip", "26 passed | 1 skipped (27)", "23 passed | 1 skipped (24)"],
    ["a lost pilot test", "27 passed (27)", "22 passed | 1 skipped (23)"],
    ["totals that do not add up", "27 passed (27)", "22 passed | 1 skipped (24)"],
    ["a failure beside the skip", "27 passed (27)", "1 failed | 22 passed | 1 skipped (24)"],
    ["a todo beside the skip", "27 passed (27)", "22 passed | 1 skipped | 1 todo (24)"],
  ])("refuses %s", (_name, policy, pilot) => expect(hostedProblems(policy, pilot)).not.toEqual([]));

  const output = ({ commit = origin.commit, files = "4 passed (4)", skipped = 2 } = {}) => [
    JSON.stringify({ disposableTuple: { sourceCommit: commit } }),
    `\u001b[2m Test Files \u001b[22m \u001b[32m${files}\u001b[39m`, "      Tests  27 passed (27)",
    "ℹ tests 83", `ℹ pass ${83 - skipped}`, "ℹ fail 0", "ℹ cancelled 0", `ℹ skipped ${skipped}`, "ℹ todo 0",
    " Test Files  3 passed (3)", "      Tests  24 passed (24)"].join("\n");
  it("reads the results the three suites print", () => {
    expect(governedSummary(output())).toEqual(governed);
    expect(governedProblems(governedSummary(output()), origin.commit)).toEqual([]);
  });
  it.each([["nothing", ""], ["another commit", output({ commit: "d".repeat(40) })], ["a skipped file", output({ files: "3 passed | 1 skipped (4)" })],
    ["an extra skip", output({ skipped: 3 })]])("refuses %s", (_name, text) => {
    expect(governedProblems(governedSummary(text), origin.commit).length).toBeGreaterThan(0);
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
  const receipts = kernelReceipts();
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
