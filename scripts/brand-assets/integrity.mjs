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
  buildBrandAssetIntegrityReport,
  classifyLoyaltyLogoUrl,
} from "./integrityModel.mjs";
import {
  readBundledLoyaltyCatalogInventory,
  readBundledLoyaltyLogoInventory,
  readBundledSvgInventory,
} from "./inventory.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const LOYALTY_DIR = path.join(ROOT, "site/img/loyalty-logos");
const BRAND_ASSET_DIR = path.join(ROOT, "src/modules/brandAssets");

async function loadDecoder() {
  try {
    const module = await import("sharp");
    return module.default || module;
  } catch {
    // sharp is a build-time dependency. Where it is absent every check that
    // needs it reports unverified, and unverified is not a pass.
    return null;
  }
}

function readLoyaltyAsset(name, cache) {
  if (cache.has(name)) return cache.get(name);
  const absolute = path.join(LOYALTY_DIR, name);
  let result = null;
  if (fs.existsSync(absolute)) {
    const bytes = fs.readFileSync(absolute);
    const hash = crypto.createHash("sha256").update(bytes).digest("hex").slice(0, 12);
    try {
      webpDimensions(bytes);
      result = { hash, decode: "PENDING", bytes };
    } catch {
      result = { hash, decode: "CORRUPT" };
    }
  }
  cache.set(name, result);
  return result;
}

/** Read a module's inventory through its syntax, never through its layout. */
function inventoryOf(relativePath, read) {
  return read(fs.readFileSync(path.join(ROOT, relativePath), "utf8"), relativePath);
}

/** Rasterise an SVG and report whether it drew anything. */
async function renderSvgWith(sharp, source) {
  if (!sharp) return { status: "UNVERIFIED" };
  try {
    const { data, info } = await sharp(Buffer.from(source), { density: 144 })
      .resize(64, 64, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .raw().ensureAlpha().toBuffer({ resolveWithObject: true });
    let ink = 0;
    for (let index = 3; index < data.length; index += info.channels) if (data[index] > 8) ink += 1;
    return { status: "RENDERED", ink };
  } catch (error) {
    return { status: "UNRENDERABLE", reason: String(error?.message || error).split("\n")[0].slice(0, 120) };
  }
}

async function main() {
  const sharp = await loadDecoder();
  const registry = JSON.parse(fs.readFileSync(path.join(ROOT, "catalog/sections/brand-asset-registry.json"), "utf8"));
  const catalog = JSON.parse(fs.readFileSync(path.join(ROOT, "public/data/catalog.json"), "utf8"));
  const cache = new Map();
  const released = (catalog.LOYALTY_PROGRAMS || []).filter((program) => program.logoUrl);
  const logoInventory = inventoryOf("src/modules/loyaltyProgramLogoAssets.ts", readBundledLoyaltyLogoInventory);
  const catalogInventory = inventoryOf("src/modules/loyaltyProgramCatalog.js", readBundledLoyaltyCatalogInventory);
  const svgInventory = inventoryOf("src/modules/brandAssets/index.ts", readBundledSvgInventory);
  const bundledCatalog = catalogInventory.entries.filter((program) => program.logoUrl);
  const bundledAssets = { entries: logoInventory.entries };
  const files = fs.existsSync(LOYALTY_DIR) ? fs.readdirSync(LOYALTY_DIR).filter((name) => name.endsWith(".webp")) : [];

  // Decode every file any of the three inventories can name, before the model asks.
  const wanted = new Set([
    ...[...released, ...bundledCatalog].map((program) => classifyLoyaltyLogoUrl(program.logoUrl).name),
    ...bundledAssets.entries.map((entry) => entry.file),
  ].filter(Boolean));
  for (const name of wanted) {
    const asset = readLoyaltyAsset(name, cache);
    if (!asset || asset.decode !== "PENDING") continue;
    if (!sharp) {
      asset.decode = "UNVERIFIED";
    } else {
      try {
        // A real decode of the pixel data, not a header read.
        await sharp(asset.bytes).raw().toBuffer();
        asset.decode = "DECODED";
      } catch {
        asset.decode = "CORRUPT";
      }
    }
    delete asset.bytes;
  }

  // Rendering is async and the model is not, so every SVG is rasterised first.
  const svgAssets = svgInventory.assets;
  const renders = new Map();
  const readSvg = (kind, file) => {
    const directory = kind === "merchant" ? "merchants" : "institutions";
    const absolute = path.join(BRAND_ASSET_DIR, directory, file);
    return fs.existsSync(absolute) ? fs.readFileSync(absolute, "utf8") : null;
  };
  for (const identifiers of Object.values(svgAssets)) {
    for (const file of Object.values(identifiers)) {
      for (const kind of ["merchant", "institution"]) {
        const source = readSvg(kind, file);
        if (source != null && !renders.has(source)) renders.set(source, await renderSvgWith(sharp, source));
      }
    }
  }
  for (const icon of Object.values(registry.officialIcons)) {
    const source = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${icon.viewBox}">`
      + `<path d="${icon.path}" fill="${icon.fill}"/></svg>`;
    if (!renders.has(source)) renders.set(source, await renderSvgWith(sharp, source));
  }
  const renderSvg = (source) => renders.get(source) ?? { status: "UNVERIFIED" };

  // Reachability from the resolver: BrandMark consults an official icon only for
  // merchants, and suppresses the bundled asset whenever one exists.
  const officialIconWins = (kind, identifier) => kind === "merchant"
    && Boolean(registry.officialIcons[identifier]);

  const report = buildBrandAssetIntegrityReport({
    inventories: [
      { name: "loyaltyProgramLogoAssets.ts", complete: logoInventory.complete, reason: logoInventory.reason },
      { name: "loyaltyProgramCatalog.js", complete: catalogInventory.complete, reason: catalogInventory.reason },
      { name: "brandAssets/index.ts", complete: svgInventory.complete, reason: svgInventory.reason },
    ],
    loyalty: {
      released,
      bundledCatalog,
      bundledAssets,
      files,
      readAsset: (name) => readLoyaltyAsset(name, cache),
    },
    bundledSvgs: { assets: svgAssets, readSvg, renderSvg, officialIconWins },
    officialIcons: { icons: registry.officialIcons, renderSvg },
    domains: registry.domains,
    domainMetadata: registry.domainMetadata,
  });

  const { families } = report;
  console.log(`loyalty logos: ${families.loyaltyLogos.releasedClaims} released claims, `
    + `${families.loyaltyLogos.bundledCatalogClaims} bundled-catalog claims, `
    + `${families.loyaltyLogos.bundledAssetCount} bundled assets, ${files.length} files on disk`);
  console.log(`bundled svgs: ${families.bundledSvgs.rows.length} files`);
  console.log(`official icons: ${families.officialIcons.rows.length}`);
  console.log(`domain-backed marks: ${families.domains.total} shape-checked `
    + `(${Object.entries(families.domains.counts).map(([kind, count]) => `${kind} ${count}`).join(", ")})`);
  for (const entry of report.findings) console.log(`  FINDING  ${entry.family} ${entry.code}: ${entry.detail}`);
  for (const entry of report.advisories) console.log(`  advisory ${entry.family} ${entry.code}: ${entry.detail}`);
  if (families.loyaltyLogos.retentionCandidates.length > 0) {
    // Preserve, never clean up: removing a file an installed client still
    // references is a release failure.
    console.log(`retention candidates (preserve): ${families.loyaltyLogos.retentionCandidates.join(", ")}`);
  }
  console.log(`\n${report.affectedSubjectCount} of ${report.subjectCount} subject(s) affected by `
    + `${report.findingCount} finding(s); ${report.advisoryCount} advisory signal(s)`);
  console.log("not established here:");
  for (const limit of report.notEstablishedHere) console.log(`  - ${limit}`);
  process.exitCode = report.integrityFullyVerified ? 0 : 1;
}

await main();
