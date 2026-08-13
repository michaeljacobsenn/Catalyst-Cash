import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const SENTINEL_MARKER = "VITEST_TMP_SENTINEL_MUST_NOT_BE_DISCOVERED";
const workspaceRoot = fileURLToPath(new URL("../", import.meta.url));
const sentinelDirectory = path.join(workspaceRoot, "tmp", "vitest-discovery-boundary-sentinel");
const sentinelPath = path.join(sentinelDirectory, "sentinel.test.js");
const collectionPath = path.join(sentinelDirectory, "collection.json");
const vitestRunner = path.join(workspaceRoot, "node_modules", "vitest", "vitest.mjs");
const viteConfigPath = path.join(workspaceRoot, "vite.config.js");
const positiveControlPath = path.join(workspaceRoot, "tests", "vitest-discovery-boundary-positive.test.js");

async function collectConfiguredTestFiles() {
  return new Promise((resolve, reject) => {
    let output = "";
    const child = spawn(process.execPath, [
      vitestRunner,
      "list",
      "--filesOnly",
      "--json",
      collectionPath,
      "--root",
      workspaceRoot,
      "--config",
      viteConfigPath,
    ], {
      cwd: workspaceRoot,
      env: process.env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const observe = (chunk) => {
      output += String(chunk);
    };
    child.stdout.on("data", observe);
    child.stderr.on("data", observe);
    child.once("error", reject);
    child.once("close", async (code) => {
      if (code !== 0) {
        reject(new Error(`Vitest collection failed with exit ${code}: ${output}`));
        return;
      }
      try {
        const collected = JSON.parse(await fs.readFile(collectionPath, "utf8"));
        resolve(collected.map((entry) => entry.file).filter(Boolean));
      } catch (error) {
        reject(error);
      }
    });
  });
}

describe("Vitest discovery boundary", () => {
  it("collects the intended tests-root control without a tmp sentinel", async () => {
    await fs.rm(sentinelDirectory, { recursive: true, force: true });
    await fs.mkdir(sentinelDirectory, { recursive: true });
    await fs.writeFile(
      sentinelPath,
      `import { test } from "vitest"; test("${SENTINEL_MARKER}", () => { throw new Error("${SENTINEL_MARKER}"); });\n`,
      "utf8",
    );
    try {
      const collected = await collectConfiguredTestFiles();
      expect(collected).toContain(positiveControlPath);
      expect(collected).not.toContain(sentinelPath);
    } finally {
      await fs.rm(sentinelDirectory, { recursive: true, force: true });
    }
  }, 60_000);
});
