// Offline audit of every brand graphic that is not card art.
//
// Reads the repository and nothing else: no network, no CDN, no icon service.
// Run with `npm run brand-assets:integrity`.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { webpDimensions } from "../card-art/integrity.mjs";
import {
  BRAND_ASSET_FINDING,
  assetFileName,
  buildBrandAssetIntegrityReport,
} from "./integrityModel.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const LOYALTY_DIR = path.join(ROOT, "site/img/loyalty-logos");
const BRAND_ASSET_DIR = path.join(ROOT, "src/modules/brandAssets");

async function loadDecoder() {
  try {
    const module = await import("sharp");
    return module.default || module;
  } catch {
    // sharp is a build-time dependency. Where it is absent, presence, identity
    // and header dimensions are still checked and decode is reported unverified
    // rather than passed.
    return null;
  }
}

function inspectLoyaltyAsset(name, sharp, cache) {
  if (cache.has(name)) return cache.get(name);
  const absolute = path.join(LOYALTY_DIR, name);
  let result = null;
  if (fs.existsSync(absolute)) {
    const bytes = fs.readFileSync(absolute);
    const hash = crypto.createHash("sha256").update(bytes).digest("hex").slice(0, 12);
    let width = null;
    let height = null;
    try {
      ({ width, height } = webpDimensions(bytes));
    } catch {
      result = { hash, decode: "CORRUPT", width: null, height: null };
    }
    if (!result) result = { hash, decode: sharp ? "PENDING" : "UNVERIFIED", width, height, bytes };
  }
  cache.set(name, result);
  return result;
}

/** Parse the bundled loyalty table one entry per line, so entries cannot bleed. */
function readBundledLoyaltyPrograms() {
  const source = fs.readFileSync(path.join(ROOT, "src/modules/loyaltyProgramCatalog.js"), "utf8");
  const programs = [];
  for (const line of source.split("\n")) {
    const id = /^\s*\{ id: "([a-z0-9-]+)"/.exec(line);
    if (!id) continue;
    const logo = /logoUrl: "([^"]+)"/.exec(line);
    programs.push({ id: id[1], logoUrl: logo ? logo[1] : null });
  }
  return programs;
}

/** The loyalty logos the app bundles, keyed by catalog id. */
function readBundledLoyaltyAssetIds() {
  const source = fs.readFileSync(path.join(ROOT, "src/modules/loyaltyProgramLogoAssets.ts"), "utf8");
  return new Set([...source.matchAll(/catalogId: "([a-z0-9-]+)"/g)].map((match) => match[1]));
}

/** The bundled SVG map, read from the module that declares it. */
function readBundledSvgMap() {
  const source = fs.readFileSync(path.join(BRAND_ASSET_DIR, "index.ts"), "utf8");
  const assets = { merchant: {}, institution: {}, issuer: {}, asset: {} };
  const kindOf = { merchants: "merchant", institutions: "institution" };
  for (const match of source.matchAll(/^\s{2}([a-z0-9]+): new URL\("\.\/(merchants|institutions)\/([^"]+)"/gm)) {
    assets[kindOf[match[2]]][match[1]] = match[3];
  }
  return assets;
}

async function main() {
  const sharp = await loadDecoder();
  const registry = JSON.parse(fs.readFileSync(path.join(ROOT, "catalog/sections/brand-asset-registry.json"), "utf8"));
  const catalog = JSON.parse(fs.readFileSync(path.join(ROOT, "public/data/catalog.json"), "utf8"));
  const cache = new Map();
  const released = (catalog.LOYALTY_PROGRAMS || []).filter((program) => program.logoUrl);
  const bundled = readBundledLoyaltyPrograms().filter((program) => program.logoUrl);
  const files = fs.existsSync(LOYALTY_DIR) ? fs.readdirSync(LOYALTY_DIR).filter((name) => name.endsWith(".webp")) : [];

  // Decode every advertised file once, before the model asks about it.
  for (const program of [...released, ...bundled]) {
    const name = assetFileName(program.logoUrl);
    const asset = name ? inspectLoyaltyAsset(name, sharp, cache) : null;
    if (!asset || asset.decode !== "PENDING") continue;
    try {
      // A real decode of the pixel data, not a header read.
      await sharp(asset.bytes).raw().toBuffer();
      asset.decode = "DECODED";
    } catch {
      asset.decode = "CORRUPT";
    }
    delete asset.bytes;
  }

  // Reachability from the resolver: BrandMark consults an official icon only for
  // merchants, and suppresses the bundled asset whenever one exists.
  const officialIconWins = (kind, identifier) => kind === "merchant"
    && Boolean(registry.officialIcons[identifier]);

  const report = buildBrandAssetIntegrityReport({
    loyalty: {
      released,
      bundled,
      files,
      readAsset: (name) => inspectLoyaltyAsset(name, sharp, cache),
      bundledAssetIds: readBundledLoyaltyAssetIds(),
    },
    bundledSvgs: {
      assets: readBundledSvgMap(),
      readSvg: (kind, file) => {
        const directory = kind === "merchant" ? "merchants" : "institutions";
        const absolute = path.join(BRAND_ASSET_DIR, directory, file);
        return fs.existsSync(absolute) ? fs.readFileSync(absolute, "utf8") : null;
      },
      officialIconWins,
    },
    officialIcons: registry.officialIcons,
    domains: registry.domains,
    domainMetadata: registry.domainMetadata,
  });

  const { families } = report;
  console.log(`loyalty logos: ${families.loyaltyLogos.releasedWithLogo} released, `
    + `${families.loyaltyLogos.bundledWithLogo} bundled, ${files.length} files, `
    + `${families.loyaltyLogos.retained.length} retained for older clients`);
  console.log(`bundled svgs: ${families.bundledSvgs.rows.length} files`);
  console.log(`official icons: ${families.officialIcons.rows.length}`);
  console.log(`domain-backed marks: ${families.domains.total} `
    + `(${Object.entries(families.domains.counts).map(([k, v]) => `${k} ${v}`).join(", ")})`);
  if (report.decodeUnverifiedCount > 0) {
    console.log(`decode unverified for ${report.decodeUnverifiedCount} file(s): sharp is unavailable here`);
  }
  for (const entry of report.findings) {
    console.log(`  ${entry.family} ${entry.code}: ${entry.detail}`);
  }
  if (families.loyaltyLogos.retained.length > 0) {
    // Retained, never cleanup: removing a file an installed client still
    // references is a release failure, not tidying.
    console.log(`retained loyalty files (rollback window, do not remove): ${families.loyaltyLogos.retained.join(", ")}`);
  }
  console.log(`\n${report.affectedSubjectCount} of ${report.subjectCount} subject(s) affected by `
    + `${report.findingCount} finding(s)`);
  console.log("not established here:");
  for (const limit of report.notEstablishedHere) console.log(`  - ${limit}`);
  const blocking = report.findings.filter((entry) => entry.code !== BRAND_ASSET_FINDING.SHADOWED_BUNDLED_ASSET
    && entry.code !== BRAND_ASSET_FINDING.MUTABLE_ASSET_URL
    && entry.code !== BRAND_ASSET_FINDING.ICON_CONTRAST_BELOW_MINIMUM);
  process.exitCode = blocking.length > 0 ? 1 : 0;
}

await main();
