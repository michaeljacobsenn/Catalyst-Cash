import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(SCRIPT_DIR, "..");
const SOURCE_DIR = path.join(
  ROOT,
  "output",
  "playwright",
  "visual-pass-core-surfaces",
  "iphone-max",
);
const OUTPUT_DIR = path.join(ROOT, "site", "img", "shots");

const SHOTS = {
  "audit.png": "audit-home-top.png",
  "audit-result.png": "audit-result-top.png",
  "ask-ai.png": "chat-history-top.png",
  "backup.png": "backup-top.png",
  "best-card.png": "best-card-result-top.png",
  "bills.png": "bills-top.png",
  "budget.png": "budget-top.png",
  "home.png": "dashboard-site-top.png",
  "ledger.png": "ledger-top.png",
};

async function updateScreenshot(outputName, sourceName) {
  const sourcePath = path.join(SOURCE_DIR, sourceName);
  const outputPath = path.join(OUTPUT_DIR, outputName);
  const metadata = await sharp(sourcePath).metadata();

  if (metadata.width !== 430 || metadata.height !== 932) {
    throw new Error(
      sourceName + " must be 430x932; received " + (metadata.width || "unknown") + "x" + (metadata.height || "unknown") + ".",
    );
  }

  await sharp(sourcePath)
    .resize(860, 1864, { fit: "fill", kernel: sharp.kernel.lanczos3 })
    .png({ compressionLevel: 9 })
    .toFile(outputPath);

  console.log("Updated site/img/shots/" + outputName + " from " + sourceName);
}

await fs.mkdir(OUTPUT_DIR, { recursive: true });
for (const [outputName, sourceName] of Object.entries(SHOTS)) {
  await updateScreenshot(outputName, sourceName);
}

console.log("Updated " + Object.keys(SHOTS).length + " website screenshots.");
