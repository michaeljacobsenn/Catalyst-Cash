#!/usr/bin/env node
// Read-only verification of every advertised card-art asset. No writes and no
// network: it reads the catalog, hashes and decodes the files on disk, and
// reports what disagrees.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { buildCardArtIntegrityReport, retainedCardArtFiles } from "./integrityModel.mjs";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(SCRIPT_DIR, "../..");

// Where each destination's bytes live. `served` is what the site and the app
// fetch; `bundled` ships inside the app package.
export const CARD_ART_DESTINATIONS = Object.freeze({
  served: "site/img/card-art",
  bundled: "public/assets/card-art",
});

/**
 * Dimensions from the RIFF/WebP header. Throws on anything that is not WebP.
 *
 * This establishes the container and its declared size. It is deliberately not
 * called a decode: a well-formed header says nothing about whether the pixel
 * data is intact.
 */
export function webpDimensions(bytes) {
  if (bytes.length < 30 || bytes.toString("ascii", 0, 4) !== "RIFF" || bytes.toString("ascii", 8, 12) !== "WEBP") {
    throw new Error("not a WebP file");
  }
  const format = bytes.toString("ascii", 12, 16);
  if (format === "VP8X") {
    return { width: bytes.readUIntLE(24, 3) + 1, height: bytes.readUIntLE(27, 3) + 1 };
  }
  if (format === "VP8 ") {
    return { width: bytes.readUInt16LE(26) & 0x3fff, height: bytes.readUInt16LE(28) & 0x3fff };
  }
  if (format === "VP8L") {
    const bits = bytes.readUInt32LE(21);
    return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
  }
  throw new Error(`unsupported WebP chunk ${format}`);
}

async function loadDecoder() {
  try {
    const module = await import("sharp");
    return module.default || module;
  } catch {
    // sharp is a build-time dependency. Where it is absent, presence, identity
    // and header dimensions are still checked, and decode is reported
    // UNVERIFIED rather than treated as a pass.
    return null;
  }
}

async function inspect(absolute, sharp) {
  let bytes;
  try {
    bytes = fs.readFileSync(absolute);
  } catch {
    return null;
  }
  const hash = crypto.createHash("sha256").update(bytes).digest("hex").slice(0, 12);
  let width = null;
  let height = null;
  try {
    ({ width, height } = webpDimensions(bytes));
  } catch {
    return { hash, decode: "CORRUPT", width: null, height: null };
  }
  if (!sharp) return { hash, decode: "UNVERIFIED", width, height };
  try {
    // A real decode of the pixel data, not a header read.
    await sharp(bytes).raw().toBuffer();
    return { hash, decode: "DECODED", width, height };
  } catch {
    return { hash, decode: "CORRUPT", width, height };
  }
}

/**
 * Where each file is actually requested from, derived from
 * src/modules/cardArt/index.ts rather than assumed.
 *
 *  - The catalog payload is what the site and every OTA client read, so an
 *    advertised standard or retina path must exist where it is served.
 *  - The bundled manifest is what ships in the app. `resolveEntrySrc` returns a
 *    single local `src` for a bundled entry and no `srcSet`, and `fallbackSrc`
 *    resolves to the same local standard path, so a local retina file is never
 *    requested. Requiring one would report a delivery failure that no code path
 *    can cause.
 */
const SERVED_PLACEMENTS = () => ["served"];
const BUNDLED_PLACEMENTS = (entry, kind) => (kind === "standard" ? ["bundled"] : []);

async function main() {
  const sharp = await loadDecoder();
  const catalog = JSON.parse(fs.readFileSync(path.join(ROOT, "public/data/catalog.json"), "utf8"));
  const mirror = JSON.parse(fs.readFileSync(path.join(ROOT, "site/data/catalog.json"), "utf8"));
  const bundledManifest = (await import(path.join(ROOT, "src/modules/cardArt/manifest.js"))).CARD_ART_MANIFEST;
  const entries = catalog.CARD_ART || {};

  // Every file in every destination is inspected once, up front, so the model
  // can stay synchronous and free of IO.
  const assets = new Map();
  for (const [destination, relative] of Object.entries(CARD_ART_DESTINATIONS)) {
    for (const name of readDirectory(relative)) {
      assets.set(`${destination}/${name}`, await inspect(path.join(ROOT, relative, name), sharp));
    }
  }
  const readAsset = (destination, fileName) => assets.get(`${destination}/${fileName}`) ?? null;

  const served = buildCardArtIntegrityReport({
    entries,
    requiredDestinations: SERVED_PLACEMENTS,
    readAsset,
    mirrorEntries: mirror.CARD_ART || {},
  });
  const bundled = buildCardArtIntegrityReport({
    entries: bundledManifest,
    requiredDestinations: BUNDLED_PLACEMENTS,
    readAsset,
  });

  const retained = {};
  for (const [destination, relative] of Object.entries(CARD_ART_DESTINATIONS)) {
    const present = readDirectory(relative);
    retained[destination] = retainedCardArtFiles(
      destination === "bundled" ? bundledManifest : entries,
      present,
    );
  }

  const findingCount = served.findingCount + bundled.findingCount;
  const summary = {
    schemaVersion: 2,
    type: "card-art-integrity-report",
    findingCount,
    affectedEntryCount: served.affectedEntryCount + bundled.affectedEntryCount,
    integrityFullyVerified: served.integrityFullyVerified && bundled.integrityFullyVerified,
    decoder: sharp ? "sharp" : null,
    served,
    bundled,
    retained,
  };

  if (process.argv.includes("--json")) {
    process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
  } else {
    render("served catalog", served);
    render("bundled manifest", bundled);
    console.log(`\nDecoder: ${sharp ? "sharp" : "absent — decode reported UNVERIFIED, which is not a pass"}`);
    for (const [destination, files] of Object.entries(retained)) {
      console.log(`Retained locally in ${destination}: ${files.length} file(s) — keep, do not delete`);
    }
    console.log("Local retention says nothing about what the CDN still serves.");
    console.log(`\nIntegrity fully verified: ${summary.integrityFullyVerified}`);
    console.log(`Not established here: ${served.notEstablishedHere.join("; ")}.`);
  }
  if (!summary.integrityFullyVerified) process.exitCode = 1;
}

function readDirectory(relative) {
  try {
    return fs.readdirSync(path.join(ROOT, relative));
  } catch {
    return [];
  }
}

function render(label, report) {
  console.log(`\n${label}: ${report.okCount}/${report.entryCount} entries clean`
    + `, ${report.affectedEntryCount} affected by ${report.findingCount} finding(s)`);
  for (const [code, count] of Object.entries(report.findingsByCode).sort()) {
    console.log(`  ${code}: ${count}`);
  }
  for (const row of report.rows.filter((entry) => !entry.ok).slice(0, 20)) {
    for (const item of row.findings) console.log(`  - ${item.detail}`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
