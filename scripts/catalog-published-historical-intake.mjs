import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { checkPublishedReceiptCrossHistory } from "./catalog-published-receipt-cross-history-check.mjs";
import { canonicalPublishedIntakeRoot, publishedIntakeGit, createPublishedIntakeReader, safePublishedIntakePath } from "./catalog-published-current-projection.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TARGET = "da15f6b832c7a4c56f22af2dcf7e5c40a74a41b8";
const TREE = "385f9616716ae67f8923bfef733a49157a8541ba";
const PINS = Object.freeze({
  "scripts/catalog-published-receipt-cross-history-check.mjs": "ac40f8c6cde708bdf812e15a1989d9a8c4f718d870cd44edce3d17761e0e385b",
  "scripts/catalog-published-receipt-cross-history-attestation.mjs": "98f67eaf103bd5725822ef7c41d84ce9a409ebb8043af33c114b1b73faa124c4",
});
const HISTORICAL_MANIFEST = "catalog/evidence/published-factual-claims.json";
const HISTORICAL_MANIFEST_SHA = "a548bcc858a2235df9729e688d272b292c98648e25a34475abdb69a2bb3c1609";
export function historicalPublishedInputPaths(root = ROOT) {
  const bytes = publishedIntakeGit(canonicalPublishedIntakeRoot(root),
    ["cat-file", "blob", TARGET + ":" + HISTORICAL_MANIFEST], "buffer");
  if (crypto.createHash("sha256").update(bytes).digest("hex") !== HISTORICAL_MANIFEST_SHA) {
    throw new Error("historical published intake manifest changed");
  }
  const manifest = JSON.parse(bytes.toString("utf8"));
  if (manifest.schemaVersion !== 1 || manifest.claimShards?.length !== 18
    || manifest.pageInventory?.length !== 18) throw new Error("historical published intake roster changed");
  const inputs = [
    "package.json", HISTORICAL_MANIFEST,
    "catalog/evidence/published-pages-delivery-proof.json",
    "catalog/evidence/app-store-connect-storefront-proof.json",
    ...manifest.claimShards.map(row => row.path),
    ...manifest.pageInventory.map(row => row.canonicalPath),
  ].map(safePublishedIntakePath);
  if (new Set(inputs).size !== 40) throw new Error("historical published intake input closure changed");
  return Object.freeze(inputs.sort());
}
export function proveHistoricalPublishedIntake(root = ROOT) {
  const canonical = canonicalPublishedIntakeRoot(root);
  const readers = [...new Set([canonical, ROOT])].map(createPublishedIntakeReader);
  const assertPins = () => {
    for (const reader of readers) {
      for (const [relative, expected] of Object.entries(PINS)) {
        const hash = crypto.createHash("sha256").update(reader.read(relative)).digest("hex");
        if (hash !== expected) throw new Error("historical published intake checker pin changed");
      }
      reader.assertUnchanged();
    }
  };
  assertPins();
  if (publishedIntakeGit(canonical, ["rev-parse", TARGET + "^{tree}"]).trim() !== TREE) {
    throw new Error("historical published intake tree changed");
  }
  const inputs = historicalPublishedInputPaths(canonical);
  const parent = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "published-historical-intake-"));
  const temporary = path.join(parent, "snapshot");
  try {
    publishedIntakeGit(canonical, [
      "-c", "core.hooksPath=/dev/null", "clone", "--shared", "--no-checkout", "--quiet",
      "--", canonical, temporary,
    ]);
    // Materialize the complete pinned checker's data closure, not unrelated historical assets.
    // Current physical inventory proof remains mandatory and uses the full current checkout.
    publishedIntakeGit(temporary, [
      "-c", "core.hooksPath=/dev/null", "sparse-checkout", "set", "--no-cone",
      "--", ...inputs.map(relative => "/" + relative),
    ]);
    publishedIntakeGit(temporary, ["-c", "core.hooksPath=/dev/null", "checkout", "--detach", "--quiet", TARGET]);
    if (publishedIntakeGit(temporary, ["rev-parse", "HEAD"]).trim() !== TARGET
      || publishedIntakeGit(temporary, ["rev-parse", "HEAD^{tree}"]).trim() !== TREE) {
      throw new Error("historical published intake snapshot changed");
    }
    // The current pinned checker reads historical data; no historical JavaScript executes.
    const result = checkPublishedReceiptCrossHistory(temporary);
    assertPins();
    return result;
  } finally { fs.rmSync(parent, { recursive: true, force: true }); }
}
