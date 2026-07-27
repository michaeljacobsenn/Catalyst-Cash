import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const MODULE_ROOT = path.join(ROOT, "src/modules");
const RAW_MULTIPLIER_TOKEN = /\bgetCardMultiplier\b/g;

const RAW_MULTIPLIER_ALLOWLIST = new Map([
  ["src/modules/rewardsCatalog.js", {
    role: "canonical implementation",
    tokenCount: 3,
    guard: null,
  }],
  ["src/modules/cardEarnProfile.ts", {
    role: "explicit manual-preview branch",
    tokenCount: 2,
    guard: /manualPreview\s*\?\s*getCardMultiplier[\s\S]{0,500}:\s*getVerifiedCardMultiplier/,
  }],
  ["src/modules/loyaltyEstimation.ts", {
    role: "explicit manual-preview branch",
    tokenCount: 2,
    guard: /manualPreview\s*\?\s*getCardMultiplier[\s\S]{0,500}:\s*getVerifiedCardMultiplier/,
  }],
  ["src/modules/tabs/transactionFeed/helpers.ts", {
    role: "explicit manual-preview branch",
    tokenCount: 2,
    guard: /evidenceMode\s*===\s*"manual-preview"\s*\?\s*getCardMultiplier[\s\S]{0,500}:\s*getVerifiedCardMultiplier/,
  }],
]);

function walk(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) return walk(absolute);
    return entry.isFile() ? [absolute] : [];
  });
}

function isProductionModule(filePath) {
  const relative = path.relative(ROOT, filePath).split(path.sep).join("/");
  return /\.(?:js|jsx|ts|tsx)$/.test(relative) &&
    !/(?:^|\/)__tests__(?:\/|$)/.test(relative) &&
    !/\.(?:test|spec)\.[^.]+$/.test(relative);
}

function rawMultiplierFiles() {
  return new Map(walk(MODULE_ROOT)
    .filter(isProductionModule)
    .flatMap((absolute) => {
      const source = fs.readFileSync(absolute, "utf8");
      const tokenCount = source.match(RAW_MULTIPLIER_TOKEN)?.length || 0;
      if (tokenCount === 0) return [];
      const relative = path.relative(ROOT, absolute).split(path.sep).join("/");
      return [[relative, { source, tokenCount }]];
    }));
}

describe("automatic rewards multiplier trust boundary", () => {
  it("keeps raw multiplier access inside the canonical implementation or an exact manual-preview branch", () => {
    const actual = rawMultiplierFiles();
    expect([...actual.keys()].sort()).toEqual([...RAW_MULTIPLIER_ALLOWLIST.keys()].sort());

    for (const [filePath, expectation] of RAW_MULTIPLIER_ALLOWLIST) {
      const match = actual.get(filePath);
      expect(match, `${filePath} must remain present for its allowlisted ${expectation.role}`).toBeTruthy();
      expect(match?.tokenCount, `${filePath} added or removed a raw multiplier reference`).toBe(expectation.tokenCount);
      if (expectation.guard) {
        expect(match?.source, `${filePath} raw access must stay paired with its verified automatic branch`)
          .toMatch(expectation.guard);
      }
    }
  });
});
