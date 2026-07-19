import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { getBundledPublicWelcomeBonusesPayloadEnvelope } from "../src/modules/publicWelcomeBonusCatalog.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CATALOG_PATHS = [
  path.join(ROOT, "public/data/catalog.json"),
  path.join(ROOT, "site/data/catalog.json"),
];
const CHECK_ONLY = process.argv.includes("--check");

function stableJson(value) {
  return `${JSON.stringify(value, null, 2)}\n`;
}

const envelope = getBundledPublicWelcomeBonusesPayloadEnvelope();
const bonuses = envelope.payload?.PUBLIC_WELCOME_BONUSES;
if (!Array.isArray(bonuses) || bonuses.length === 0) {
  throw new Error("Bundled public welcome-bonus payload is empty.");
}

const rendered = [];
const stalePaths = [];
for (const filePath of CATALOG_PATHS) {
  const current = await fs.readFile(filePath, "utf8");
  const catalog = JSON.parse(current);
  catalog.version = envelope.publicWelcomeBonusesVersion;
  catalog.generatedAt = envelope.generatedAt;
  catalog.PUBLIC_WELCOME_BONUSES = bonuses;
  const output = stableJson(catalog);
  if (CHECK_ONLY) {
    if (current !== output) stalePaths.push(path.relative(ROOT, filePath));
  } else {
    await fs.writeFile(filePath, output);
  }
  rendered.push(output);
}

if (rendered[0] !== rendered[1]) {
  throw new Error("Public and site catalog mirrors diverged after welcome-bonus sync.");
}
if (stalePaths.length > 0) {
  throw new Error(
    `Welcome-bonus catalog mirrors are stale: ${stalePaths.join(", ")}. Run npm run catalog:welcome-bonuses:sync.`,
  );
}

console.log(
  `${CHECK_ONLY ? "Validated" : "Synced"} ${bonuses.length} public welcome bonuses at ${envelope.publicWelcomeBonusesVersion} in both catalog mirrors.`,
);
