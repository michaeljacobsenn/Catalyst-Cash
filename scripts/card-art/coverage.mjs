import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getCatalogArtCoverageKeys } from "./coverageModel.mjs";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(SCRIPT_DIR, "../..");
const PUBLIC_CATALOG_PATH = path.join(ROOT, "public/data/catalog.json");
const SOURCES_PATH = path.join(SCRIPT_DIR, "sources.json");

function printList(title, values, limit = 40) {
  console.log(`\n${title} (${values.length})`);
  if (values.length === 0) {
    console.log("  None");
    return;
  }
  for (const value of values.slice(0, limit)) console.log(`  - ${value}`);
  if (values.length > limit) console.log(`  ... ${values.length - limit} more`);
}

async function main() {
  const catalog = JSON.parse(await fs.readFile(PUBLIC_CATALOG_PATH, "utf8"));
  const sourceConfig = JSON.parse(await fs.readFile(SOURCES_PATH, "utf8"));
  const rewardsCatalog = catalog.REWARDS_CATALOG || {};
  const cardArt = catalog.CARD_ART || {};
  const catalogKeys = getCatalogArtCoverageKeys(rewardsCatalog);
  const artKeys = Object.keys(cardArt).sort((a, b) => a.localeCompare(b));
  const coveredCatalogKeys = catalogKeys.filter((key) => cardArt[key]);
  const missing = catalogKeys.filter((key) => !cardArt[key]);
  const dangling = artKeys.filter((key) => !rewardsCatalog[key]);
  const priorityTodo = sourceConfig.priorityTodo || [];
  const priorityMissing = priorityTodo.filter((key) => !cardArt[key]);

  console.log(`Card art assets: ${artKeys.length} total`);
  console.log(`Eligible rewards-catalog coverage: ${coveredCatalogKeys.length}/${catalogKeys.length}`);
  printList("Priority batch still missing art", priorityMissing);
  printList("Catalog cards without art", missing);
  printList("Manifest keys not in REWARDS_CATALOG", dangling);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
