import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, describe, expect, it } from "vitest";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SCORECARD = path.join(ROOT, "scripts/quality-scorecard.cjs");
const temporaryRoots = [];

afterEach(() => {
  for (const root of temporaryRoots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

function fixture(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "quality-scorecard-"));
  temporaryRoots.push(root);
  for (const [relative, contents] of Object.entries(files)) {
    const absolute = path.join(root, relative);
    fs.mkdirSync(path.dirname(absolute), { recursive: true });
    fs.writeFileSync(absolute, contents);
  }
  return root;
}

function runScorecard(root, args = []) {
  const result = spawnSync("node", [SCORECARD, "--json", ...args], {
    cwd: root,
    encoding: "utf8",
    env: { ...process.env, GITHUB_BASE_REF: "", SCORECARD_BASE_REF: "" },
  });
  const stdout = result.stdout || "";
  const start = stdout.indexOf("{");
  return {
    exitCode: result.status,
    report: start === -1 ? null : JSON.parse(stdout.slice(start)),
  };
}

function gitFixture(files) {
  const root = fixture(files);
  const git = (...args) => execFileSync("git", args, { cwd: root, stdio: ["ignore", "pipe", "ignore"] });
  git("init", "-q");
  git("config", "user.email", "scorecard@example.test");
  git("config", "user.name", "Scorecard Fixture");
  git("add", "-A");
  git("commit", "-qm", "base");
  return { root, baseCommit: execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim() };
}

const CLEAN_FILE = "export const value = 1;\n";

describe("quality scorecard blocking rules", () => {
  it("passes a clean tree", () => {
    const { exitCode, report } = runScorecard(fixture({ "src/clean.ts": CLEAN_FILE }), ["--check", "--allow-missing-base"]);
    expect(report.status).toMatchObject({
      explicitAny: "pass",
      unownedTodoMarkers: "pass",
      hackXxxMarkers: "pass",
      unjustifiedSuppressions: "pass",
    });
    expect(exitCode).toBe(0);
  });

  it("blocks an unowned TODO but allows an owned one", () => {
    const unowned = runScorecard(fixture({ "src/a.ts": "// TODO fix this later\n" + CLEAN_FILE }), ["--check", "--allow-missing-base"]);
    expect(unowned.report.metrics.unownedTodoMarkers).toBe(1);
    expect(unowned.report.status.unownedTodoMarkers).toBe("fail");
    expect(unowned.exitCode).toBe(1);

    const owned = runScorecard(fixture({
      "src/a.ts": "// TODO(michael): drop after #482 ships\n" + CLEAN_FILE,
    }), ["--check", "--allow-missing-base"]);
    expect(owned.report.metrics.unownedTodoMarkers).toBe(0);
    expect(owned.report.metrics.ownedTodoMarkers).toBe(1);
    expect(owned.exitCode).toBe(0);
  });

  it("always blocks HACK and XXX markers", () => {
    const { exitCode, report } = runScorecard(fixture({
      "src/a.ts": "// HACK(michael): see #12 https://example.test\n" + CLEAN_FILE,
    }), ["--check", "--allow-missing-base"]);
    expect(report.metrics.hackXxxMarkers).toBe(1);
    expect(exitCode).toBe(1);
  });

  it("blocks a bare suppression but allows one that states a reason", () => {
    const bare = runScorecard(fixture({ "src/a.ts": "// @ts-expect-error\n" + CLEAN_FILE }), ["--check", "--allow-missing-base"]);
    expect(bare.report.metrics.unjustifiedSuppressions).toBe(1);
    expect(bare.exitCode).toBe(1);

    const justified = runScorecard(fixture({
      "src/a.ts": "// @ts-expect-error — future native plugin\n" + CLEAN_FILE,
    }), ["--check", "--allow-missing-base"]);
    expect(justified.report.metrics.unjustifiedSuppressions).toBe(0);
    expect(justified.report.metrics.justifiedSuppressions).toBe(1);
    expect(justified.exitCode).toBe(0);
  });

  it("blocks an explicit any", () => {
    const { exitCode, report } = runScorecard(fixture({
      "src/a.ts": "export function f(value: any) { return value; }\n",
    }), ["--check", "--allow-missing-base"]);
    expect(report.metrics.explicitAny).toBeGreaterThan(0);
    expect(exitCode).toBe(1);
  });
});

describe("quality scorecard report-only metrics", () => {
  it("reports the ratio, banners, and size buckets without failing", () => {
    const big = "export const x = 1;\n".repeat(900);
    const { exitCode, report } = runScorecard(fixture({
      "src/big.ts": big,
      "src/small.ts": CLEAN_FILE,
      "src/banner.ts": "// ══════════════\n" + CLEAN_FILE,
    }), ["--check", "--allow-missing-base"]);
    expect(report.metrics.production.sizeBuckets.over500).toBe(1);
    expect(report.metrics.production.sizeBuckets.over800).toBe(1);
    expect(report.metrics.bannerComments).toBe(1);
    expect(report.metrics.testToProdRatio).toBe(0);
    expect(report.status).not.toHaveProperty("bannerComments");
    expect(report.status).not.toHaveProperty("testToProdRatio");
    expect(exitCode).toBe(0);
  });

  it("separates production and test reporting", () => {
    const big = "export const x = 1;\n".repeat(900);
    const { report } = runScorecard(fixture({ "src/a.test.ts": big, "src/a.ts": CLEAN_FILE }));
    expect(report.metrics.test.sizeBuckets.over800).toBe(1);
    expect(report.metrics.production.sizeBuckets.over800).toBe(0);
    expect(report.metrics.prodFiles).toBe(1);
    expect(report.metrics.testFiles).toBe(1);
  });
});

describe("per-file production size rule", () => {
  it("fails closed without a trusted base", () => {
    const { exitCode, report } = runScorecard(fixture({ "src/a.ts": CLEAN_FILE }), ["--check"]);
    expect(report.fileSizes.evaluated).toBe(false);
    expect(report.fileSizes.reason).toMatch(/NO_TRUSTED_BASE/);
    expect(report.status.productionFileSizes).toBe("fail");
    expect(exitCode).toBe(1);
  });

  it.each([
    ["an empty base", ""],
    ["the all-zero base GitHub sends for a new branch", "0".repeat(40)],
    ["a malformed base", "not a ref; rm -rf /"],
    ["a base that does not exist", "deadbeef".repeat(5)],
  ])("fails closed on %s", (_label, base) => {
    const { exitCode, report } = runScorecard(
      fixture({ "src/a.ts": CLEAN_FILE }),
      ["--check", `--base=${base}`],
    );
    expect(report.fileSizes.evaluated).toBe(false);
    expect(exitCode).toBe(1);
  });

  it("skips the rule only through an explicit, visible opt-out", () => {
    const { exitCode, report } = runScorecard(
      fixture({ "src/a.ts": CLEAN_FILE }),
      ["--check", "--allow-missing-base"],
    );
    expect(report.fileSizes.evaluated).toBe(false);
    expect(report.fileSizes.allowedMissingBase).toBe(true);
    expect(exitCode).toBe(0);
  });

  it("blocks a production file that crosses 500 lines when changed", () => {
    const { root, baseCommit } = gitFixture({ "src/a.ts": "export const x = 1;\n".repeat(400) });
    fs.writeFileSync(path.join(root, "src/a.ts"), "export const x = 1;\n".repeat(600));
    const { exitCode, report } = runScorecard(root, ["--check", `--base=${baseCommit}`]);
    expect(report.fileSizes.regressions).toEqual([
      expect.objectContaining({ path: "src/a.ts", kind: "CROSSED_LIMIT" }),
    ]);
    expect(exitCode).toBe(1);
  });

  it("blocks growth in a production file already over 500 lines", () => {
    const { root, baseCommit } = gitFixture({ "src/a.ts": "export const x = 1;\n".repeat(700) });
    fs.writeFileSync(path.join(root, "src/a.ts"), "export const x = 1;\n".repeat(701));
    const { exitCode, report } = runScorecard(root, ["--check", `--base=${baseCommit}`]);
    expect(report.fileSizes.regressions[0]).toMatchObject({ kind: "GREW_WHILE_OVER_LIMIT" });
    expect(exitCode).toBe(1);
  });

  it("allows an over-limit production file to shrink", () => {
    const { root, baseCommit } = gitFixture({ "src/a.ts": "export const x = 1;\n".repeat(700) });
    fs.writeFileSync(path.join(root, "src/a.ts"), "export const x = 1;\n".repeat(650));
    const { exitCode, report } = runScorecard(root, ["--check", `--base=${baseCommit}`]);
    expect(report.fileSizes.regressions).toEqual([]);
    expect(exitCode).toBe(0);
  });

  it("ignores unchanged files and test files", () => {
    const { root, baseCommit } = gitFixture({
      "src/untouched.ts": "export const x = 1;\n".repeat(900),
      "src/a.test.ts": "export const x = 1;\n".repeat(400),
    });
    fs.writeFileSync(path.join(root, "src/a.test.ts"), "export const x = 1;\n".repeat(900));
    const { exitCode, report } = runScorecard(root, ["--check", `--base=${baseCommit}`]);
    expect(report.fileSizes.regressions).toEqual([]);
    expect(exitCode).toBe(0);
  });

  it("blocks a newly added production file that starts over the limit", () => {
    const { root, baseCommit } = gitFixture({ "src/a.ts": CLEAN_FILE });
    fs.writeFileSync(path.join(root, "src/added.ts"), "export const x = 1;\n".repeat(600));
    const { exitCode, report } = runScorecard(root, ["--check", `--base=${baseCommit}`]);
    expect(report.fileSizes.regressions[0]).toMatchObject({ path: "src/added.ts", kind: "NEW_FILE_OVER_LIMIT" });
    expect(exitCode).toBe(1);
  });
});

describe("scorecard scope cannot be escaped by naming or location", () => {
  const POISON = [
    "export function f(value: any) { return value; }",
    "// HACK: temporary",
    "// TODO fix this later",
    "// @ts-ignore",
    "",
  ].join("\n");

  it("governs a production module whose name merely contains .test.", () => {
    const { exitCode, report } = runScorecard(
      fixture({ "src/poison.test.impl.ts": POISON }),
      ["--check", "--allow-missing-base"],
    );
    expect(report.metrics.explicitAny).toBeGreaterThan(0);
    expect(report.metrics.hackXxxMarkers).toBeGreaterThan(0);
    expect(report.metrics.unownedTodoMarkers).toBeGreaterThan(0);
    expect(report.metrics.unjustifiedSuppressions).toBeGreaterThan(0);
    expect(exitCode).toBe(1);
  });

  it.each([["src/thing.test.ts"], ["src/thing.test.tsx"], ["src/__tests__/thing.ts"]])(
    "still exempts a real test file at %s",
    (relativePath) => {
      const { exitCode, report } = runScorecard(fixture({ [relativePath]: POISON }), ["--check", "--allow-missing-base"]);
      expect(report.metrics.explicitAny).toBe(0);
      expect(report.metrics.hackXxxMarkers).toBe(0);
      expect(exitCode).toBe(0);
    },
  );

  it("governs shared/, which ships in both the app bundle and the Worker", () => {
    const { exitCode, report } = runScorecard(fixture({ "shared/policy.js": POISON }), ["--check", "--allow-missing-base"]);
    expect(report.metrics.hackXxxMarkers).toBeGreaterThan(0);
    expect(exitCode).toBe(1);
  });
});

describe("per-file size rule counts bytes faithfully", () => {
  const line = "export const x = 1;\n";

  it("counts a newline-terminated file by its newlines", () => {
    const { report } = runScorecard(fixture({ "src/a.ts": line.repeat(600) }), ["--allow-missing-base"]);
    expect(report.metrics.production.hotspots.find((h) => h.path === "src/a.ts").lines).toBe(600);
  });

  it("catches a line added while the trailing newline is deleted", () => {
    const { root, baseCommit } = gitFixture({ "src/a.ts": line.repeat(600) });
    fs.writeFileSync(path.join(root, "src/a.ts"), line.repeat(600) + "export const y = 2;");
    const { exitCode, report } = runScorecard(root, ["--check", `--base=${baseCommit}`]);
    expect(report.fileSizes.regressions[0]).toMatchObject({
      kind: "GREW_WHILE_OVER_LIMIT", baseLines: 600, currentLines: 601,
    });
    expect(exitCode).toBe(1);
  });

  it("does not falsely block a file with trailing blank lines", () => {
    const { root, baseCommit } = gitFixture({ "src/fp.ts": line.repeat(495) + "\n\n\n\n" });
    const file = path.join(root, "src/fp.ts");
    fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace("const x = 1;", "const x = 2;"));
    const { exitCode, report } = runScorecard(root, ["--check", `--base=${baseCommit}`]);
    expect(report.fileSizes.regressions).toEqual([]);
    expect(exitCode).toBe(0);
  });

  it("does not skip a non-ASCII path", () => {
    const { root, baseCommit } = gitFixture({ "src/a.ts": CLEAN_FILE });
    fs.writeFileSync(path.join(root, "src/caf\u00e9.ts"), line.repeat(900));
    const { exitCode, report } = runScorecard(root, ["--check", `--base=${baseCommit}`]);
    expect(report.fileSizes.regressions[0]).toMatchObject({ kind: "NEW_FILE_OVER_LIMIT" });
    expect(exitCode).toBe(1);
  });
});

describe("per-file size rule follows renames", () => {
  const line = "export const x = 1;\n";

  it("does not treat a pure rename as a new oversized file", () => {
    const { root, baseCommit } = gitFixture({ "src/big.ts": line.repeat(600) });
    execFileSync("git", ["mv", "src/big.ts", "src/renamed.ts"], { cwd: root, stdio: "ignore" });
    const { exitCode, report } = runScorecard(root, ["--check", `--base=${baseCommit}`]);
    expect(report.fileSizes.regressions).toEqual([]);
    expect(exitCode).toBe(0);
  });

  it("still catches growth across a rename", () => {
    const { root, baseCommit } = gitFixture({ "src/big.ts": line.repeat(600) });
    execFileSync("git", ["mv", "src/big.ts", "src/renamed.ts"], { cwd: root, stdio: "ignore" });
    fs.writeFileSync(path.join(root, "src/renamed.ts"), line.repeat(900));
    const { exitCode, report } = runScorecard(root, ["--check", `--base=${baseCommit}`]);
    expect(report.fileSizes.regressions[0]).toMatchObject({
      kind: "GREW_WHILE_OVER_LIMIT", baseLines: 600, currentLines: 900,
    });
    expect(exitCode).toBe(1);
  });
});
