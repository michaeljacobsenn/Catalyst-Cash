import path from "node:path";
import { fileURLToPath } from "node:url";

import { sha256Bytes, sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";
import { proveHistoricalPublishedIntake } from "./catalog-published-historical-intake.mjs";
import {
  buildPublishedCurrentIntakeProjection, canonicalPublishedIntakeRoot,
  createPublishedIntakeReader, createPublishedIntakeSnapshotReader, publishedIntakeGit,
} from "./catalog-published-current-projection.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const RECEIPT = "catalog/evidence/published-current-intake-v1.json";
const RECEIPT_SHA256 = "001cc5b88febe7d88fb7ca4dbc9e47f13f706efddb8b6dc5b6e1464f42ae7fc5";
const HISTORICAL_HASH = "c0f89f65a5636e6a3e563f3ba89043b7b656238bc0425718c89a5f81680176da";
const RECEIPT_KEYS = [
  "schemaVersion", "type", "supersedesHistoricalAttestationCanonicalHash",
  "sourceSnapshotCommit", "sourceSnapshotTree", "projectionCanonicalHash",
  "packageProjectionFields", "pageCount", "mirrorCount", "shardCount",
  "pageClaimCount", "appStoreClaimCount", "appVersion", "appBuild",
  "consumerActivation", "disposition",
];
function refuse(message) { throw new Error("published current intake: " + message); }
export function checkCurrentPublishedIntake(root = ROOT) {
  const canonical = canonicalPublishedIntakeRoot(root);
  const actual = createPublishedIntakeReader(canonical);
  const bytes = actual.read(RECEIPT);
  if (sha256Bytes(bytes) !== RECEIPT_SHA256) refuse("unregistered receipt bytes");
  const receipt = JSON.parse(bytes.toString("utf8"));
  if (JSON.stringify(Object.keys(receipt).sort()) !== JSON.stringify([...RECEIPT_KEYS].sort())
    || receipt.schemaVersion !== 1 || receipt.type !== "published-current-intake-receipt"
    || receipt.supersedesHistoricalAttestationCanonicalHash !== HISTORICAL_HASH
    || receipt.consumerActivation !== "none"
    || receipt.disposition !== "audit-only-not-deployment-proof") refuse("receipt schema or authority changed");
  if (publishedIntakeGit(canonical, ["rev-parse", "--verify", receipt.sourceSnapshotCommit + "^{commit}"]).trim()
    !== receipt.sourceSnapshotCommit
    || publishedIntakeGit(canonical, ["rev-parse", receipt.sourceSnapshotCommit + "^{tree}"]).trim()
    !== receipt.sourceSnapshotTree) refuse("source snapshot identity changed");
  publishedIntakeGit(canonical, ["merge-base", "--is-ancestor", receipt.sourceSnapshotCommit, "HEAD"]);
  const current = buildPublishedCurrentIntakeProjection(actual.read, actual.listInventory);
  const snapshotReader = createPublishedIntakeSnapshotReader(canonical, receipt.sourceSnapshotCommit);
  const snapshot = buildPublishedCurrentIntakeProjection(snapshotReader.read, snapshotReader.listInventory);
  const hash = sha256Canonical(current);
  if (hash !== receipt.projectionCanonicalHash || sha256Canonical(snapshot) !== hash) {
    refuse("physical current and source snapshot projections differ");
  }
  const counts = {
    pageCount: current.pages.length,
    mirrorCount: current.pages.reduce((total, page) => total + page.mirrorPaths.length, 0),
    shardCount: 18, pageClaimCount: current.pageClaimCount,
    appStoreClaimCount: current.appStoreClaims.length,
    appVersion: current.appVersion, appBuild: current.appBuild,
    packageProjectionFields: current.packageProjectionFields,
  };
  for (const [key, value] of Object.entries(counts)) {
    if (JSON.stringify(value) !== JSON.stringify(receipt[key])) refuse("receipt projection field differs");
  }
  actual.assertUnchanged();
  return Object.freeze({
    schemaVersion: 1, type: "published-current-intake-check-result",
    receiptSHA256: RECEIPT_SHA256,
    sourceSnapshotCommit: receipt.sourceSnapshotCommit, sourceSnapshotTree: receipt.sourceSnapshotTree,
    projectionCanonicalHash: hash, ...counts,
    consumerActivation: "none", disposition: "audit-only-not-deployment-proof",
  });
}
export function checkPublishedIntake(root = ROOT) {
  // Both substantive proofs are mandatory; no catch/fallback can relabel a refusal.
  const historical = proveHistoricalPublishedIntake(root);
  const current = checkCurrentPublishedIntake(root);
  if (historical.attestationCanonicalHash !== HISTORICAL_HASH) refuse("historical proof differs");
  return Object.freeze({
    schemaVersion: 1, type: "published-history-and-current-intake-check-result",
    historical, current, consumerActivation: "none", disposition: "audit-only-not-deployment-proof",
  });
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.length !== 2) refuse("CLI accepts no overrides");
  console.log("Published historical and current intake passed:", JSON.stringify(checkPublishedIntake()));
}
