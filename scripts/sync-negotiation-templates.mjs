import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  getBundledNegotiationTemplatesPayloadEnvelope,
  NEGOTIABLE_MERCHANTS,
} from "../src/modules/negotiation.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CATALOG_PATHS = [
  path.join(ROOT, "public/data/catalog.json"),
  path.join(ROOT, "site/data/catalog.json"),
];
const CHECK_ONLY = process.argv.includes("--check");
const envelope = getBundledNegotiationTemplatesPayloadEnvelope();
const TARGET_MERCHANTS = Object.freeze([
  "Adobe Creative Cloud",
  "ADT",
  "Amazon Prime",
  "American Home Shield",
]);

function stableJson(value) {
  return `${JSON.stringify(value, null, 2)}\n`;
}

const sourceTemplates = new Map(
  NEGOTIABLE_MERCHANTS
    .filter((template) => TARGET_MERCHANTS.includes(template.merchant))
    .map((template) => [template.merchant, template]),
);
if (sourceTemplates.size !== TARGET_MERCHANTS.length) {
  throw new Error("Bundled negotiation templates are missing one or more synchronized merchants.");
}

const rendered = [];
const stalePaths = [];
for (const filePath of CATALOG_PATHS) {
  const current = await fs.readFile(filePath, "utf8");
  const catalog = JSON.parse(current);
  catalog.version = envelope.negotiationTemplatesVersion;
  catalog.generatedAt = envelope.generatedAt;

  if (!Array.isArray(catalog.NEGOTIATION_TEMPLATES)) {
    throw new Error(`${path.relative(ROOT, filePath)} has no negotiation-template array.`);
  }
  const matchCounts = new Map(TARGET_MERCHANTS.map((merchant) => [merchant, 0]));
  catalog.NEGOTIATION_TEMPLATES = catalog.NEGOTIATION_TEMPLATES.map((template) => {
    const source = sourceTemplates.get(template?.merchant);
    if (!source) return template;
    matchCounts.set(template.merchant, matchCounts.get(template.merchant) + 1);
    return source;
  });
  for (const [merchant, count] of matchCounts) {
    if (count !== 1) {
      throw new Error(`${path.relative(ROOT, filePath)} contains ${count} rows for ${merchant}; expected exactly one.`);
    }
  }

  const output = stableJson(catalog);
  if (CHECK_ONLY) {
    if (current !== output) stalePaths.push(path.relative(ROOT, filePath));
  } else {
    await fs.writeFile(filePath, output);
  }
  rendered.push(output);
}

if (rendered[0] !== rendered[1]) {
  throw new Error("Public and site catalog mirrors diverged after negotiation-template sync.");
}
if (stalePaths.length > 0) {
  throw new Error(
    `Negotiation-template catalog mirrors are stale: ${stalePaths.join(", ")}. Run node scripts/sync-negotiation-templates.mjs.`,
  );
}

console.log(
  `${CHECK_ONLY ? "Validated" : "Synced"} ${TARGET_MERCHANTS.length} negotiation templates in both catalog mirrors without changing unrelated rows or review clocks.`,
);
