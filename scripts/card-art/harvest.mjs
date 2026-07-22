// Card-art sourcing harvester.
//
// Finds candidate faces for catalog cards that lack art, gates them against
// the pipeline's resolution/aspect floors, and emits a staging dir + contact
// sheet for the human audit. It NEVER writes sources.json or the raw dir -
// approving a candidate means copying it into assets/card-art-raw and adding
// a sources.json entry with real provenance, same as any other wave.
//
// Usage:
//   node scripts/card-art/harvest.mjs --todo
//     Match every uncovered catalog card against the offeroptimist dataset
//     (MIT + Commons Clause; the sanctioned discovery aid), download hits,
//     gate them, and write scripts/card-art/harvest-out/.
//   node scripts/card-art/harvest.mjs --card "Exact Catalog Key" --url https://...
//     Gate a manually found candidate URL for one card.
//
// Gates (mirrors build.mjs):
//   - long edge < 360px is blocked unless Michael approves that exact asset
//   - long edge 360-479px is review-only and can ship only as native-only
//   - long edge >= 480px is eligible for the normal standard output
//   - long edge >= 960px is the crisp-retina target (below = debt)
//   - aspect 1.55-1.62 landscape or its portrait inverse (flag outside)

import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

import {
  classifyHarvestedCardArtSource,
} from "./resolutionPolicy.mjs";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(SCRIPT_DIR, "../..");
const PUBLIC_CATALOG_PATH = path.join(ROOT, "public/data/catalog.json");
const OUT_DIR = path.join(SCRIPT_DIR, "harvest-out");
const OO_DATASET_URL =
  "https://raw.githubusercontent.com/andenacitelli/credit-card-bonuses-api/main/exports/data.json";
const OO_IMAGE_BASE = "https://offeroptimist.com";

const LANDSCAPE_MIN = 1.55;
const LANDSCAPE_MAX = 1.62;

const USER_AGENT = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)";

function slugify(name) {
  return String(name)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function normalizeForMatch(name) {
  return String(name)
    .toLowerCase()
    .replace(/\b(the|from|card|credit|mastercard|visa|american express|amex|signature|world|elite|infinite|preferred)\b/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function matchScore(a, b) {
  const wordsA = new Set(normalizeForMatch(a).split(" ").filter(Boolean));
  const wordsB = new Set(normalizeForMatch(b).split(" ").filter(Boolean));
  if (!wordsA.size || !wordsB.size) return 0;
  let overlap = 0;
  for (const word of wordsA) if (wordsB.has(word)) overlap += 1;
  return overlap / Math.max(wordsA.size, wordsB.size);
}

async function fetchBuffer(url) {
  const response = await fetch(url, { headers: { "user-agent": USER_AGENT }, redirect: "follow" });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}

async function gateCandidate(buffer) {
  const metadata = await sharp(buffer).metadata();
  const width = metadata.width || 0;
  const height = metadata.height || 0;
  const longEdge = Math.max(width, height);
  const aspect = height > 0 ? width / height : 0;
  const landscapeAspect = aspect >= 1 ? aspect : aspect > 0 ? 1 / aspect : 0;
  const aspectOk = landscapeAspect >= LANDSCAPE_MIN && landscapeAspect <= LANDSCAPE_MAX;
  const resolutionVerdict = classifyHarvestedCardArtSource(longEdge);
  return {
    width,
    height,
    aspect: Number(aspect.toFixed(4)),
    verdict:
      resolutionVerdict === "reject-below-minimum"
        ? resolutionVerdict
        : !aspectOk
          ? "review-aspect"
          : resolutionVerdict,
  };
}

async function loadUncoveredCards() {
  const catalog = JSON.parse(await fs.readFile(PUBLIC_CATALOG_PATH, "utf8"));
  const rewardsCatalog = catalog.REWARDS_CATALOG || {};
  const cardArt = catalog.CARD_ART || {};
  return Object.keys(rewardsCatalog).filter((key) => !cardArt[key]).sort((a, b) => a.localeCompare(b));
}

async function loadOfferOptimistIndex() {
  const data = JSON.parse((await fetchBuffer(OO_DATASET_URL)).toString("utf8"));
  return data
    .filter((entry) => entry.imageUrl)
    .map((entry) => ({
      name: `${entry.issuer || ""} ${entry.name || ""}`.trim(),
      shortName: entry.name || "",
      imageUrl: entry.imageUrl.startsWith("http") ? entry.imageUrl : `${OO_IMAGE_BASE}${entry.imageUrl}`,
    }));
}

async function writeContactSheet(results, sheetPath) {
  const tiles = results.filter((row) => row.file);
  if (!tiles.length) return;
  const TILE_W = 220;
  const TILE_H = 145;
  const LABEL_H = 26;
  const PAD = 10;
  const COLS = Math.min(6, tiles.length);
  const rows = Math.ceil(tiles.length / COLS);
  const width = COLS * (TILE_W + PAD) + PAD;
  const height = rows * (TILE_H + LABEL_H + PAD) + PAD;
  const composites = [];
  const labelSvgs = [];
  for (let index = 0; index < tiles.length; index += 1) {
    const tile = tiles[index];
    const x = PAD + (index % COLS) * (TILE_W + PAD);
    const y = PAD + Math.floor(index / COLS) * (TILE_H + LABEL_H + PAD);
    const resized = await sharp(await fs.readFile(tile.file))
      .resize(TILE_W, TILE_H, { fit: "inside" })
      .png()
      .toBuffer();
    const meta = await sharp(resized).metadata();
    composites.push({
      input: resized,
      left: x + Math.floor((TILE_W - (meta.width || TILE_W)) / 2),
      top: y + Math.floor((TILE_H - (meta.height || TILE_H)) / 2),
    });
    const label = `${tile.card} (${tile.gate.width}x${tile.gate.height} ${tile.gate.verdict})`;
    labelSvgs.push(
      `<text x="${x}" y="${y + TILE_H + 16}" font-family="Helvetica" font-size="11" fill="black">${label
        .slice(0, 44)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")}</text>`
    );
  }
  composites.push({
    input: Buffer.from(`<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">${labelSvgs.join("")}</svg>`),
    left: 0,
    top: 0,
  });
  await sharp({ create: { width, height, channels: 3, background: "#ffffff" } })
    .composite(composites)
    .png()
    .toFile(sheetPath);
}

async function main() {
  const args = process.argv.slice(2);
  const todoMode = args.includes("--todo");
  const cardArg = args.find((arg) => arg.startsWith("--card="))?.slice(7) || args[args.indexOf("--card") + 1];
  const urlArg = args.find((arg) => arg.startsWith("--url="))?.slice(6) || args[args.indexOf("--url") + 1];

  await fs.mkdir(OUT_DIR, { recursive: true });
  const results = [];

  if (todoMode) {
    const uncovered = await loadUncoveredCards();
    console.log(`Uncovered catalog cards: ${uncovered.length}`);
    const index = await loadOfferOptimistIndex();
    for (const card of uncovered) {
      let best = null;
      for (const candidate of index) {
        const score = Math.max(matchScore(card, candidate.name), matchScore(card, candidate.shortName));
        if (!best || score > best.score) best = { ...candidate, score };
      }
      if (!best || best.score < 0.6) {
        results.push({ card, status: "no-match", bestGuess: best ? `${best.name} (${best.score.toFixed(2)})` : null });
        continue;
      }
      try {
        const buffer = await fetchBuffer(best.imageUrl);
        const gate = await gateCandidate(buffer);
        const ext = path.extname(new URL(best.imageUrl).pathname) || ".png";
        const file = path.join(OUT_DIR, `${slugify(card)}${ext}`);
        await fs.writeFile(file, buffer);
        results.push({ card, status: "candidate", matchedName: best.name, score: Number(best.score.toFixed(2)), sourceImage: best.imageUrl, file, gate });
      } catch (error) {
        results.push({ card, status: "fetch-failed", sourceImage: best.imageUrl, error: String(error.message || error) });
      }
    }
  } else if (cardArg && urlArg) {
    const buffer = await fetchBuffer(urlArg);
    const gate = await gateCandidate(buffer);
    const ext = path.extname(new URL(urlArg).pathname) || ".png";
    const file = path.join(OUT_DIR, `${slugify(cardArg)}${ext}`);
    await fs.writeFile(file, buffer);
    results.push({ card: cardArg, status: "candidate", sourceImage: urlArg, file, gate });
  } else {
    console.log("Usage: harvest.mjs --todo | --card \"Catalog Key\" --url <imageUrl>");
    process.exit(1);
  }

  const reportPath = path.join(OUT_DIR, "harvest-report.json");
  await fs.writeFile(reportPath, `${JSON.stringify({ generatedAt: new Date().toISOString(), results }, null, 2)}\n`);
  const sheetPath = path.join(OUT_DIR, "harvest-contact-sheet.png");
  await writeContactSheet(results, sheetPath);

  const byStatus = {};
  for (const row of results) byStatus[row.gate?.verdict || row.status] = (byStatus[row.gate?.verdict || row.status] || 0) + 1;
  console.log("Harvest summary:", byStatus);
  console.log(`Report  -> ${reportPath}`);
  console.log(`Sheet   -> ${sheetPath}`);
  console.log("Next: audit the sheet, copy approved raws into assets/card-art-raw/, add sources.json entries, run card-art:build.");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
