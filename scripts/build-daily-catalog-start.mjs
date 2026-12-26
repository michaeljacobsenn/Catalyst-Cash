// Builds the first daily catalog from the reviewed catalog in this repository.
//   node scripts/build-daily-catalog-start.mjs [output file]
//
// Apart from the limits in daily-catalog-start-corrections.mjs it adds no facts, and it claims no checks: every section starts with an empty list of checks, which the
// app requires, and no row has a checked date, so new app builds keep it hidden until the daily job has confirmed it. The Worker accepts this exact content, by the
// hash pinned as CATALOG_PIPELINE_RELEASE_HASH, as the only possible first version.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { ROW_FRESHNESS_KEY, automatedCatalogSections } from "../shared/catalogRowFreshness.js";
import { getBundledPublicCardIncentivesPayloadEnvelope } from "../src/modules/publicCardIncentiveCatalog.js";
import { catalogSourceCanonicalHash } from "../worker/src/lib/catalogSourceIntegrity.js";
import { correctedStartCards } from "./daily-catalog-start-corrections.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// The Worker sets the first group itself. The daily catalog replaces the second with per-row dates.
const NOT_CONTENT = [
  "schemaVersion", "version", "catalogVersion", "generatedAt", "reviewedAt", "signature", "publicKey",
  "payload", "RECORD_CURRENTNESS", "REWARDS_EVIDENCE", "serverCatalog",
];

export async function buildDailyCatalogStart(root = ROOT) {
  const reviewed = JSON.parse(fs.readFileSync(path.join(root, "site/data/catalog.json"), "utf8"));
  const content = {
    ...Object.fromEntries(Object.entries(reviewed).filter(([key]) => !NOT_CONTENT.includes(key))),
    REWARDS_CATALOG: correctedStartCards(reviewed.REWARDS_CATALOG),
    // A daily update cannot add a section, so the incentives shipped in the app start here too.
    PUBLIC_CARD_INCENTIVES: getBundledPublicCardIncentivesPayloadEnvelope().payload.PUBLIC_CARD_INCENTIVES,
    [ROW_FRESHNESS_KEY]: { schemaVersion: 1, type: "catalog-row-freshness", rows: Object.fromEntries([...automatedCatalogSections(), "VALUATIONS"].map((section) => [section, {}])) },
  };
  return { content, hash: await catalogSourceCanonicalHash(content) };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { content, hash } = await buildDailyCatalogStart();
  if (process.argv[2]) fs.writeFileSync(process.argv[2], JSON.stringify(content));
  console.log(hash);
}
