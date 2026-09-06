import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import sharp from "sharp";

import {
  RETINA_TARGET_LONG_EDGE,
  resolveCardArtOutputTargets,
  resolveCardArtResolutionPolicy,
} from "./resolutionPolicy.mjs";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(SCRIPT_DIR, "../..");
const SOURCES_PATH = path.join(SCRIPT_DIR, "sources.json");
const SITE_CARD_ART_DIR = path.join(ROOT, "site/img/card-art");
const PUBLIC_CARD_ART_DIR = path.join(ROOT, "public/assets/card-art");
const MANIFEST_PATH = path.join(ROOT, "src/modules/cardArt/manifest.js");
const PUBLIC_CATALOG_PATH = path.join(ROOT, "public/data/catalog.json");
const SITE_CATALOG_PATH = path.join(ROOT, "site/data/catalog.json");

function asPosixPath(value) {
  return value.split(path.sep).join("/");
}

function contentHash(buffer) {
  return crypto.createHash("sha256").update(buffer).digest("hex").slice(0, 12);
}

function toHexChannel(value) {
  return Math.max(0, Math.min(255, Math.round(value))).toString(16).padStart(2, "0").toUpperCase();
}

function toAccentHex(pixel) {
  return `#${toHexChannel(pixel[0])}${toHexChannel(pixel[1])}${toHexChannel(pixel[2])}`;
}

async function ensureCleanSlugOutputs(dir, slug) {
  await fs.mkdir(dir, { recursive: true });
  const files = await fs.readdir(dir).catch(() => []);
  await Promise.all(
    files
      .filter((file) => file.startsWith(`${slug}.`) && file.endsWith(".webp"))
      .map((file) => fs.rm(path.join(dir, file), { force: true }))
  );
}

async function buildSizedWebp(trimmedBuffer, metadata, longEdge) {
  const resizeOptions = metadata.width >= metadata.height
    ? { width: longEdge }
    : { height: longEdge };
  return sharp(trimmedBuffer)
    .resize({ ...resizeOptions, fit: "inside", withoutEnlargement: true })
    .webp({ quality: 82 })
    .toBuffer();
}

async function longestEdgeOf(buffer) {
  const { width = 0, height = 0 } = await sharp(buffer).metadata();
  return Math.max(width, height);
}

async function isLargerThan(candidate, reference) {
  const [candidateEdge, referenceEdge] = await Promise.all([
    longestEdgeOf(candidate),
    longestEdgeOf(reference),
  ]);
  return candidateEdge > referenceEdge;
}

async function buildEntry(cardName, sourceConfig) {
  const rawPath = path.join(ROOT, sourceConfig.raw);
  const inputBuffer = await fs.readFile(rawPath);
  const trimmedBuffer = await sharp(inputBuffer)
    .rotate()
    .trim({ threshold: 8 })
    .png()
    .toBuffer();
  const metadata = await sharp(trimmedBuffer).metadata();
  if (!metadata.width || !metadata.height) {
    throw new Error(`Unable to read dimensions for ${cardName}`);
  }

  const sourceLongEdge = Math.max(metadata.width, metadata.height);
  const resolutionPolicy = resolveCardArtResolutionPolicy(cardName, sourceConfig, sourceLongEdge);
  const outputTargets = resolveCardArtOutputTargets(sourceLongEdge, resolutionPolicy);

  await ensureCleanSlugOutputs(SITE_CARD_ART_DIR, sourceConfig.slug);
  await ensureCleanSlugOutputs(PUBLIC_CARD_ART_DIR, sourceConfig.slug);

  const standardBuffer = await buildSizedWebp(
    trimmedBuffer,
    metadata,
    outputTargets.standardLongEdge
  );
  const candidateRetina = outputTargets.retinaLongEdge === null
    ? null
    : await buildSizedWebp(trimmedBuffer, metadata, outputTargets.retinaLongEdge);
  // `withoutEnlargement` means a source below the retina target produces the
  // same pixels as the standard build. Advertising those as @2x claims a
  // resolution that does not exist, and enlarging to manufacture one is exactly
  // what the no-upscale policy forbids. So when the retina build is not
  // genuinely larger, no retina variant is emitted and none is advertised.
  const retinaBuffer = candidateRetina && await isLargerThan(candidateRetina, standardBuffer)
    ? candidateRetina
    : null;
  const standardFileName = `${sourceConfig.slug}.${contentHash(standardBuffer)}.webp`;
  const retinaFileName = retinaBuffer
    ? `${sourceConfig.slug}.${contentHash(retinaBuffer)}@2x.webp`
    : null;
  await fs.writeFile(path.join(SITE_CARD_ART_DIR, standardFileName), standardBuffer);
  if (retinaBuffer && retinaFileName) {
    await fs.writeFile(path.join(SITE_CARD_ART_DIR, retinaFileName), retinaBuffer);
  }

  const bundleInApp = Boolean(sourceConfig.bundled || sourceConfig.bundleInApp);
  if (bundleInApp) {
    await fs.writeFile(path.join(PUBLIC_CARD_ART_DIR, standardFileName), standardBuffer);
  }

  const accentPixel = await sharp(trimmedBuffer)
    .resize(1, 1, { fit: "fill" })
    .removeAlpha()
    .raw()
    .toBuffer();
  const aspect = Number((metadata.width / metadata.height).toFixed(3));

  const entry = {
    slug: sourceConfig.slug,
    path: `/img/card-art/${standardFileName}`,
    ...(retinaFileName ? { retinaPath: `/img/card-art/${retinaFileName}` } : {}),
    bundled: Boolean(sourceConfig.bundled),
    aspect,
    orientation: aspect >= 1 ? "landscape" : "portrait",
    accent: toAccentHex(accentPixel),
    source: sourceConfig.source,
    sourcedAt: sourceConfig.sourcedAt,
  };
  return { entry, bundleInApp, sourceLongEdge, resolutionPolicy };
}

// iCloud/Finder sync on this repo's Desktop location resurrects deleted files
// as "name 2.webp" conflict copies during rebuilds; they would ship as site
// dead weight (Pages uploads all of site/) or app-bundle bloat.
async function sweepConflictCopies(dir) {
  const files = await fs.readdir(dir).catch(() => []);
  const strays = files.filter((file) => / \d+\.webp$/.test(file));
  await Promise.all(strays.map((file) => fs.rm(path.join(dir, file), { force: true })));
  return strays.length;
}

async function writeManifest(manifest) {
  await fs.mkdir(path.dirname(MANIFEST_PATH), { recursive: true });
  const content = [
    "/* Generated by scripts/card-art/build.mjs. Do not edit manually. */",
    `export const CARD_ART_MANIFEST = ${JSON.stringify(manifest, null, 2)};`,
    "export default CARD_ART_MANIFEST;",
    "",
  ].join("\n");
  await fs.writeFile(MANIFEST_PATH, content);
}

async function writeCatalogPayload(manifest) {
  const catalog = JSON.parse(await fs.readFile(PUBLIC_CATALOG_PATH, "utf8"));
  catalog.CARD_ART = manifest;
  const payload = `${JSON.stringify(catalog, null, 2)}\n`;
  await Promise.all([
    fs.writeFile(PUBLIC_CATALOG_PATH, payload),
    fs.writeFile(SITE_CATALOG_PATH, payload),
  ]);
}

async function main() {
  const strictRes = process.argv.includes("--strict-res");
  const sourceConfig = JSON.parse(await fs.readFile(SOURCES_PATH, "utf8"));
  const entries = Object.entries(sourceConfig.sources || {});
  if (entries.length === 0) throw new Error("No card art sources configured.");

  const built = await Promise.all(
    entries.map(async ([cardName, config]) => [cardName, await buildEntry(cardName, config)])
  );
  const manifest = Object.fromEntries(
    built.map(([cardName, { entry }]) => [cardName, entry]).sort(([a], [b]) => a.localeCompare(b))
  );
  const bundledManifest = Object.fromEntries(
    built
      .filter(([, result]) => result.bundleInApp)
      .map(([cardName, { entry }]) => [cardName, { ...entry, bundled: true }])
      .sort(([a], [b]) => a.localeCompare(b))
  );

  await writeManifest(bundledManifest);
  await writeCatalogPayload(manifest);

  const sweptCount =
    (await sweepConflictCopies(SITE_CARD_ART_DIR)) + (await sweepConflictCopies(PUBLIC_CARD_ART_DIR));
  if (sweptCount > 0) {
    console.log(`Swept ${sweptCount} iCloud/Finder conflict cop${sweptCount === 1 ? "y" : "ies"} (" 2.webp").`);
  }

  const belowRetina = built
    .filter(([, { sourceLongEdge }]) => sourceLongEdge < RETINA_TARGET_LONG_EDGE)
    .sort(([, a], [, b]) => a.sourceLongEdge - b.sourceLongEdge);
  if (belowRetina.length > 0) {
    console.log(`\nResolution report (source long edge < ${RETINA_TARGET_LONG_EDGE}px -> soft on retina; never upscaled):`);
    for (const [cardName, { sourceLongEdge, resolutionPolicy }] of belowRetina) {
      const severity = resolutionPolicy.severity || "below-retina";
      console.log(`  ${severity.padEnd(26)} ${String(sourceLongEdge).padStart(4)}px  ${cardName}`);
    }
    console.log(`Re-source these at >= ${RETINA_TARGET_LONG_EDGE}px long edge (official issuer assets only).`);
  }

  console.log(`\nBuilt ${built.length} card art ${built.length === 1 ? "entry" : "entries"}.`);
  const approvedNativeOnly = belowRetina.filter(([, result]) => result.resolutionPolicy.nativeOnly);
  console.log(`Low-res sources -> ${belowRetina.length}`);
  console.log(`Approved native-only below-base sources -> ${approvedNativeOnly.length}`);
  console.log(`Bundled manifest entries -> ${Object.keys(bundledManifest).length}`);
  console.log(`Manifest -> ${asPosixPath(path.relative(ROOT, MANIFEST_PATH))}`);
  console.log(`Catalog payload -> ${asPosixPath(path.relative(ROOT, PUBLIC_CATALOG_PATH))}`);
  console.log(`Catalog mirror -> ${asPosixPath(path.relative(ROOT, SITE_CATALOG_PATH))}`);

  const strictResolutionFailures = belowRetina.filter(([, result]) => !result.resolutionPolicy.nativeOnly);
  if (strictRes && strictResolutionFailures.length > 0) {
    console.error(`\n--strict-res: failing because ${strictResolutionFailures.length} non-native source(s) are below ${RETINA_TARGET_LONG_EDGE}px.`);
    process.exit(1);
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
