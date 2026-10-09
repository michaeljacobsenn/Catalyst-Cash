import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import {
  BRAND_ASSET_FINDING,
  buildBrandAssetIntegrityReport,
} from "./integrityModel.mjs";
import {
  readBundledLoyaltyCatalogInventory,
  readBundledLoyaltyLogoInventory,
  readBundledSvgInventory,
} from "./inventory.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const read = (relative) => fs.readFileSync(path.join(ROOT, relative), "utf8");
const LOGO_ASSETS = read("src/modules/loyaltyProgramLogoAssets.ts");
const SVG_MAP = read("src/modules/brandAssets/index.ts");
const LOYALTY_CATALOG = read("src/modules/loyaltyProgramCatalog.js");

// The exact edits the review used. Both are valid formatting, and both silently
// removed a delivered asset from a gate that now has to pass.
const REFLOWED_LOGO_ASSETS = LOGO_ASSETS.replace(
  '{ catalogId: "marriott-bonvoy"',
  '{\n    catalogId:\n      "marriott-bonvoy"',
);
const REINDENTED_SVG_MAP = SVG_MAP.replace(/^ {2}([a-z0-9]+): new URL/gm, "    $1: new URL");

describe("inventories survive formatting", () => {
  it("reads the same loyalty logos before and after an entry is reflowed", () => {
    const before = readBundledLoyaltyLogoInventory(LOGO_ASSETS);
    const after = readBundledLoyaltyLogoInventory(REFLOWED_LOGO_ASSETS);
    expect(before.complete).toBe(true);
    expect(after.complete).toBe(true);
    expect(after.entries).toEqual(before.entries);
    // The entry the line-oriented reader used to drop while still reporting a
    // complete inventory.
    expect(after.entries.some((entry) => entry.catalogId === "marriott-bonvoy")).toBe(true);
  });

  it("reads the same svg map after its indentation changes", () => {
    const before = readBundledSvgInventory(SVG_MAP);
    const after = readBundledSvgInventory(REINDENTED_SVG_MAP);
    expect(before.complete).toBe(true);
    expect(after.entries).toEqual(before.entries);
    expect(after.entries.length).toBeGreaterThan(0);
  });

  it("binds each svg map to the kind the registry itself declares", () => {
    // Not to a variable-naming convention: the registry is the authority on
    // which map serves which kind.
    const inventory = readBundledSvgInventory(SVG_MAP);
    expect(Object.keys(inventory.assets).sort()).toEqual(["asset", "institution", "issuer", "merchant"]);
    expect(inventory.assets.institution.ally).toBe("ally.svg");
    expect(inventory.assets.merchant.netflix).toBe("netflix.svg");
  });

  it("reads the bundled loyalty catalog, keeping programs that carry no logo", () => {
    const inventory = readBundledLoyaltyCatalogInventory(LOYALTY_CATALOG);
    expect(inventory.complete).toBe(true);
    expect(inventory.entries.length).toBeGreaterThan(inventory.entries.filter((entry) => entry.logoUrl).length);
    expect(inventory.entries.some((entry) => entry.id === "chase-ultimate-rewards" && entry.logoUrl === null)).toBe(true);
  });
});

describe("an inventory it cannot read whole is not a smaller inventory", () => {
  it("blocks on a spread, a computed key and a non-literal url", () => {
    for (const [label, mutate] of [
      ["spread", (text) => text.replace('{ catalogId: "aeroplan"', "{ ...shared, catalogId: \"aeroplan\"")],
      ["computed url", (text) => text.replace(
        'src: new URL("../../site/img/loyalty-logos/aeroplan.de2c2ba06d09.webp?no-inline", import.meta.url).href',
        "src: buildLogoUrl(\"aeroplan\")",
      )],
    ]) {
      const inventory = readBundledLoyaltyLogoInventory(mutate(LOGO_ASSETS));
      expect(inventory.complete, label).toBe(false);
      expect(inventory.reason, label).toBeTruthy();
    }
  });

  it("blocks on a duplicate entry rather than silently keeping one", () => {
    const duplicated = LOGO_ASSETS.replace(
      /(\{ catalogId: "aeroplan"[^\n]*\n)/,
      "$1$1",
    );
    const inventory = readBundledLoyaltyLogoInventory(duplicated);
    expect(inventory.complete).toBe(false);
    expect(inventory.reason).toContain("aeroplan");
  });

  it("blocks when the declaration it needs is not there at all", () => {
    for (const [text, reader] of [
      [LOGO_ASSETS.replace("BUNDLED_LOYALTY_PROGRAM_LOGOS", "SOMETHING_ELSE"), readBundledLoyaltyLogoInventory],
      [SVG_MAP.replace("export const brandAssetRegistry", "const somethingElse"), readBundledSvgInventory],
      [LOYALTY_CATALOG.replace("BUNDLED_LOYALTY_PROGRAMS", "SOMETHING_ELSE"), readBundledLoyaltyCatalogInventory],
    ]) {
      const inventory = reader(text);
      expect(inventory.complete).toBe(false);
      expect(inventory.entries).toEqual([]);
    }
  });

  it("turns an unreadable inventory into a blocking finding, not a clean run", () => {
    const inventory = readBundledLoyaltyLogoInventory(LOGO_ASSETS.replace("BUNDLED_LOYALTY_PROGRAM_LOGOS", "OTHER"));
    const report = buildBrandAssetIntegrityReport({
      inventories: [{ name: "loyaltyProgramLogoAssets.ts", complete: inventory.complete, reason: inventory.reason }],
      loyalty: { released: [], bundledCatalog: [], bundledAssets: { entries: inventory.entries }, files: [], readAsset: () => null },
      bundledSvgs: { assets: {}, readSvg: () => null, renderSvg: () => ({ status: "RENDERED", ink: 1 }), officialIconWins: () => false },
      officialIcons: { icons: {}, renderSvg: () => ({ status: "RENDERED", ink: 1 }) },
      domains: {},
      domainMetadata: {},
    });
    expect(report.findings.map((entry) => entry.code)).toContain(BRAND_ASSET_FINDING.INVENTORY_UNREADABLE);
    expect(report.integrityFullyVerified).toBe(false);
  });
});

describe("reformatting does not hide a broken asset", () => {
  it("still fails a missing mapped bundle asset after the source is reflowed", () => {
    // The whole point of the reader change: the audit has to keep seeing the
    // entry, so the entry's missing file keeps failing.
    const inventory = readBundledLoyaltyLogoInventory(REFLOWED_LOGO_ASSETS);
    const marriott = inventory.entries.find((entry) => entry.catalogId === "marriott-bonvoy");
    const report = buildBrandAssetIntegrityReport({
      inventories: [{ name: "loyaltyProgramLogoAssets.ts", complete: inventory.complete, reason: inventory.reason }],
      loyalty: {
        released: [],
        bundledCatalog: [],
        bundledAssets: { entries: inventory.entries },
        files: [],
        readAsset: (name) => (name === marriott.file ? null : { hash: "aaaaaaaaaaaa", decode: "DECODED" }),
      },
      bundledSvgs: { assets: {}, readSvg: () => null, renderSvg: () => ({ status: "RENDERED", ink: 1 }), officialIconWins: () => false },
      officialIcons: { icons: {}, renderSvg: () => ({ status: "RENDERED", ink: 1 }) },
      domains: {},
      domainMetadata: {},
    });
    const missing = report.findings.filter((entry) => entry.code === BRAND_ASSET_FINDING.MISSING_FILE);
    expect(missing).toHaveLength(1);
    expect(missing[0].detail).toContain(marriott.file);
  });
});

describe("the command itself", () => {
  it("runs against the real repository and passes", () => {
    // The gate as the lane runs it, not a stand-in for it.
    const output = execFileSync("node", ["scripts/brand-assets/integrity.mjs"], { cwd: ROOT, encoding: "utf8" });
    expect(output).toMatch(/0 finding\(s\)/);
    expect(output).toMatch(/loyalty logos: \d+ released claims/);
    expect(output).toMatch(/not established here:/);
  }, 120_000);
});
