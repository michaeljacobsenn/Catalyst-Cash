import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, describe, expect, it } from "vitest";

import {
  discoverNonAstMaintainedAssets,
  matchesMaintainedAssetGlob,
} from "./catalog-non-ast-inventory.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const temporaryRoots = [];

afterEach(() => {
  for (const root of temporaryRoots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

function fixtureRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "catalog-non-ast-"));
  temporaryRoots.push(root);
  return root;
}

function write(root, relative, content = "fixture\n") {
  const absolute = path.join(root, relative);
  fs.mkdirSync(path.dirname(absolute), { recursive: true });
  fs.writeFileSync(absolute, content);
}

function writeRegistry(root, overrides = {}) {
  const registry = {
    schemaVersion: 1,
    registryVersion: "2026-07-25.1",
    scanRoots: ["public"],
    groups: [{
      id: "published-pages",
      signal: "asset-group:published-pages",
      surfaceId: "PUBLISHED_PRODUCT_AND_POLICY_CLAIMS",
      include: ["public/*.html"],
    }],
    coveredElsewhere: [],
    ...overrides,
  };
  write(root, "catalog/non-ast-maintained-assets.json", JSON.stringify(registry, null, 2) + "\n");
}

describe("non-AST maintained asset inventory", () => {
  it("owns every configured native, static, spreadsheet, proof, and binary asset in the real repository", () => {
    const result = discoverNonAstMaintainedAssets(ROOT);
    expect(result.errors).toEqual([]);
    expect(result.assets.length).toBeGreaterThan(750);
    expect(result.assets).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: "ios/App/App/Info.plist", surfaceId: "PRIVACY_SECURITY_AND_DATA_HANDLING_POLICY" }),
      expect.objectContaining({ path: "public/CatalystCash-Setup-Template.xlsx", surfaceId: "SETUP_DEFAULT_REGISTRY" }),
      expect.objectContaining({ path: "site/privacy/index.html", surfaceId: "PUBLISHED_PRODUCT_AND_POLICY_CLAIMS" }),
      expect.objectContaining({ path: "site/img/card-art/chase-sapphire-preferred.d0bf140a985b.webp", surfaceId: "CARD_ART" }),
    ]));
    expect(new Set(result.assets.map((asset) => asset.path)).size).toBe(result.assets.length);
  });

  it("implements root and nested glob semantics without crossing path segments for one star", () => {
    expect(matchesMaintainedAssetGlob("site/**/*.html", "site/index.html")).toBe(true);
    expect(matchesMaintainedAssetGlob("site/**/*.html", "site/privacy/index.html")).toBe(true);
    expect(matchesMaintainedAssetGlob("site/*.html", "site/privacy/index.html")).toBe(false);
    expect(matchesMaintainedAssetGlob("site/img/**", "site/img/shots/audit.png")).toBe(true);
  });

  it("fails closed when a new maintained file is neither owned nor covered elsewhere", () => {
    const root = fixtureRoot();
    write(root, "public/index.html");
    write(root, "public/new-policy.dat");
    writeRegistry(root);
    expect(discoverNonAstMaintainedAssets(root).errors).toContain(
      "UNOWNED_NON_AST_MAINTAINED_ASSET public/new-policy.dat",
    );
  });

  it("rejects ambiguous ownership instead of silently choosing a surface", () => {
    const root = fixtureRoot();
    write(root, "public/index.html");
    writeRegistry(root, {
      groups: [
        {
          id: "published-pages",
          signal: "asset-group:published-pages",
          surfaceId: "PUBLISHED_PRODUCT_AND_POLICY_CLAIMS",
          include: ["public/*.html"],
        },
        {
          id: "runtime-pages",
          signal: "asset-group:runtime-pages",
          surfaceId: "APP_RUNTIME_CONFIG",
          include: ["public/index.html"],
        },
      ],
    });
    expect(discoverNonAstMaintainedAssets(root).errors).toContain(
      "AMBIGUOUS_NON_AST_MAINTAINED_ASSET public/index.html",
    );
  });

  it("rejects stale patterns and symlinks so policy cannot appear broader than its actual census", () => {
    const root = fixtureRoot();
    write(root, "public/index.html");
    writeRegistry(root, {
      groups: [{
        id: "published-pages",
        signal: "asset-group:published-pages",
        surfaceId: "PUBLISHED_PRODUCT_AND_POLICY_CLAIMS",
        include: ["public/*.html", "public/*.pdf"],
      }],
    });
    fs.symlinkSync("index.html", path.join(root, "public", "alias.html"));
    const errors = discoverNonAstMaintainedAssets(root).errors;
    expect(errors).toContain("NON_AST_STALE_PATTERN groups[0].include public/*.pdf");
    expect(errors).toContain("NON_AST_SYMLINK_NOT_ALLOWED public/alias.html");
  });
});
