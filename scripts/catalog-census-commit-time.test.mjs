import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { commitTimeMs, historicalCensusProgram } from "./catalog-census-commit-time.mjs";
import { createCatalogFloorHistoryReplay } from "./catalog-floor-history-replay.mjs";

const directories = [];
afterEach(() => { for (const directory of directories.splice(0)) fs.rmSync(directory, { recursive: true, force: true }); });

describe("retained census replay clock", () => {
  it("accepts only a plain commit time", () => {
    expect(commitTimeMs("1789000000\n")).toBe(1789000000000);
    for (const invalid of ["", "0", "-5", "1.5", "1e9", "now", "9999999999999"]) expect(commitTimeMs(invalid)).toBeNull();
  });

  it("runs the census as of its commit without changing the caller's clock", () => {
    const directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "census-clock-")));
    directories.push(directory);
    const census = path.join(directory, "census.mjs");
    fs.writeFileSync(census, `console.log(JSON.stringify([Date.now(), new Date().getTime(), new Date("2026-10-23").getTime(), process.argv.slice(2)]));`);
    const before = Date.now();
    const output = execFileSync(process.execPath, ["--input-type=module", "--eval", historicalCensusProgram(census, 1789000000000)], { encoding: "utf8" });
    expect(JSON.parse(output)).toEqual([1789000000000, 1789000000000, Date.parse("2026-10-23"), ["--json"]]);
    expect(Date.now()).toBeGreaterThanOrEqual(before);
  });

  it("replays a retained commit whose exemptions have since expired to its pinned bytes", () => {
    const root = path.resolve(import.meta.dirname, "..");
    const policy = JSON.parse(fs.readFileSync(path.join(root, "scripts/catalog-floor-exact-history-policy.json")));
    const [first] = policy.interval;
    const { sourceAttestation } = JSON.parse(fs.readFileSync(path.join(root, first.artifactPath)));
    const replay = createCatalogFloorHistoryReplay({ root, dependencyLockSha256: policy.dependencyLockSha256 });
    try {
      const { sourceSummary } = replay.read(first.targetCommit, { ...sourceAttestation, tree: first.targetTree });
      expect(sourceSummary.inventoryHash).toBe(policy.floor.acceptedInventoryHash);
    } finally {
      replay.close();
    }
  }, 120000);
});
