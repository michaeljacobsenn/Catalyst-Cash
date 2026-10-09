// Demonstration harness (TEST only, offline): does a counted day's compile depend on the rewards-evidence
// artifact? For each pilot record it builds a FULL anchor over the record's retained page (the production
// anchor build, TEST keys), intakes it and runs the production compile, at a chosen instant. It reports the
// compile's own per-record verdicts beside what record evidence saw of the rewards artifact, so a run on a
// swapped artifact that the consumers never read cannot pass as a demonstration. A record that fails before the
// compile names the stage it failed at: its verdict says nothing about what the compile reads. Each compiled row
// is hashed twice: whole, and without its provenance (which names this run's disposable TEST keys, so it differs
// between any two runs); only the second is comparable across runs.
//
//   node scripts/test-fixtures/rewards-evidence-cycle-dependence.mjs '{"asOf":ISO,"anchorAt":ISO,"out":FILE}'
//
// Optional (PR2): "records": [recordId, ...] limits the run; "pageFiles": { recordId: FILE } reads that record's
// page from another capture file of the same shape (e.g. an UNSIGNED 2026-09-24 discovery capture), so a
// candidate source can be measured; "receiptDir": DIR writes each record's compiled receipt there, so the app's
// own validator can judge it. Neither changes what the compile reads from this checkout.
//
// It reads the rewards artifact, its history store and the catalog of the checkout it lives in (the modules'
// own root), exactly as the compile does. It never writes to that checkout; run it in a disposable clone
// whose catalog/evidence holds the variant under test. Nothing here is counted or published.

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { buildCatalogRecordEvidence } from "../catalog-record-evidence.mjs";
import { buildCatalogRecordWatchPlan } from "../catalog-record-watch-plan.mjs";
import { validateRewardsEvidenceArtifact } from "../catalog-rewards-evidence-audit.mjs";
import { assemblePilotAnchorFromPublishedAttempt } from "../freshness-pilot-anchor-build.mjs";
import { pilotCohortFromManifest, projectPilotRecordWatchPlan } from "../freshness-pilot-plan-projection.mjs";
import { validatePilotProofSpec } from "../freshness-pilot-proof-spec.mjs";
import {
  compileAuthenticatedNativeRewardsConsumerReceipt, intakeAuthenticatedNativeRewardsRelease,
} from "../rewards-native-record-consumer-compiler.mjs";
import {
  createDisposableNativeRewards, disposableAnchorAssemblyInputs, disposableRecordJudgeSigner, publishDisposableFullAttempt,
} from "../test-helpers/disposable-native-rewards.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const request = JSON.parse(process.argv[2]);
// Outputs never land in the checkout the modules read (review PR2-r1 #7).
const realTarget = (target) => {
  let directory = path.resolve(target);
  const rest = [];
  while (!fs.existsSync(directory)) { rest.unshift(path.basename(directory)); directory = path.dirname(directory); }
  return path.join(fs.realpathSync(directory), ...rest);
};
for (const target of [request.out, request.receiptDir].filter(Boolean)) {
  const resolved = realTarget(target);
  if (resolved === ROOT || resolved.startsWith(ROOT + path.sep)) throw new Error("output inside the checkout: " + target);
}
const SNAPSHOT = "e".repeat(40);
const read = (relative) => fs.readFileSync(path.join(ROOT, relative));
const sha256 = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");
const MANIFEST = JSON.parse(read("catalog/option-b-pilot-manifest.json"));
const SPEC = validatePilotProofSpec(JSON.parse(read("catalog/pilot-record-proof-spec.json")));

// The retained issuer pages of the ten pilot records (the same packages the cohort tests pin).
const PAGES = {
  "rewards-card:american-airlines-aadvantage-mileup-card": "aadvantage-mileup-capture-1.json",
  "rewards-card:becu-cash-back-credit-card": "becu-cash-back-capture-5.json",
  "rewards-card:costco-anywhere-visa-business-card-by-citi": "costco-anywhere-visa-business-capture-6.json",
  "rewards-card:costco-anywhere-visa-card-by-citi": "costco-anywhere-visa-capture-7.json",
  "rewards-card:fnbo-evergreen-rewards-visa-card": "fnbo-credit-cards-capture-8.json",
  "rewards-card:l-l-bean-mastercard": "llbean-capture-9.json",
  "rewards-card:onepay-cashrewards-world-mastercard": "onepay-cashrewards-capture-10.json",
  "rewards-card:paypal-cashback-mastercard": "paypal-cashback-capture-11.json",
  "rewards-card:synchrony-premier-world-mastercard": "synchrony-mastercards-capture-13.json",
  "rewards-card:t-mobile-visa": "t-mobile-visa-capture-14.json",
};
function page(recordId) {
  const override = request.pageFiles?.[recordId];
  const retained = JSON.parse(override ? fs.readFileSync(override, "utf8")
    : read(path.join("scripts/test-fixtures/retained-evidence", PAGES[recordId])));
  const response = retained.captures.find((capture) => capture.status === 200);
  return response ? Buffer.from(response.bodyBase64, "base64") : null;
}

// The compiler's own card-name → record-id rule (rewards-native-record-consumer-compiler.mjs).
const recordIdOf = (cardName) => "rewards-card:" + cardName.normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
  .replace(/&/g, " and ").replace(/\+/g, " plus ").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
const { asOf, anchorAt } = request;
const recordIds = request.records ?? MANIFEST.selectedRecords.map((row) => row.recordId);
const parent = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pr1-dependence-")));

// What the consumers see of the rewards artifact at this instant.
const artifactBytes = read("catalog/evidence/rewards-evidence-observations.json");
const artifact = JSON.parse(artifactBytes);
const catalog = JSON.parse(read("public/data/catalog.json"));
const validation = validateRewardsEvidenceArtifact(artifact, catalog, { now: new Date(asOf), freshnessSlaDays: 1,
  enforcePromotedGate: false, historyStorePaths: [path.join(ROOT, "catalog/evidence/history")] });
const evidence = await buildCatalogRecordEvidence({ asOf });
const appPlan = await buildCatalogRecordWatchPlan({ generatedAt: anchorAt });

const results = [];
for (const recordId of recordIds) {
  const bytes = page(recordId);
  const recordEvidence = evidence.rows.find((row) => row.recordId === recordId);
  const entry = { recordId, recordEvidence: recordEvidence
    ? { state: recordEvidence.state, reasonCodes: recordEvidence.reasonCodes, evidenceAdapters: (recordEvidence.evidence || []).map((item) => item.adapterId) }
    : null };
  if (!bytes) { results.push({ ...entry, compile: { error: "NO_RETAINED_200_PAGE" } }); continue; }
  let f;
  let stage = "fixture";
  try {
    f = await createDisposableNativeRewards({ now: anchorAt, snapshot: SNAPSHOT, parent, selected: [recordId],
      realPages: { [recordId]: bytes }, proofSpecRecords: SPEC.records,
      planFactory: async ({ hashJson }) => projectPilotRecordWatchPlan({ appPlan, cohort: pilotCohortFromManifest(MANIFEST),
        hashJson, generatedAt: anchorAt }).plan,
      recordExpiryOffsetsMs: { [recordId]: 86_400_000 } });
    stage = "publish";
    const published = await publishDisposableFullAttempt(f, { now: anchorAt, retrievedAtFor: () => anchorAt });
    stage = "anchor";
    const inputs = await disposableAnchorAssemblyInputs(f, { now: anchorAt, published });
    const anchor = await assemblePilotAnchorFromPublishedAttempt({ ...inputs, appSnapshotCommit: SNAPSHOT,
      signRecordJudge: await disposableRecordJudgeSigner(f, { attemptId: published.attempt.attemptId }) });
    if (!f.ledger.getMeta("governed_release_id")) f.ledger.setMeta("governed_release_id", inputs.releaseId);
    stage = "intake";
    const capability = await intakeAuthenticatedNativeRewardsRelease({ nativeRuntimeRoot: f.runtimeRoot,
      releaseDirectory: anchor.directory, ledger: f.ledger, appSnapshotCommit: SNAPSHOT, asOf });
    stage = "compile";
    const compiled = await compileAuthenticatedNativeRewardsConsumerReceipt({ capability, asOf });
    const outcome = compiled.outcomes.find((candidate) => candidate.recordId === recordId) ?? null;
    if (request.receiptDir) {
      fs.writeFileSync(path.join(request.receiptDir, recordId.replace(/[^a-z0-9-]/gu, "_") + ".json"), JSON.stringify(compiled.receipt));
    }
    const rows = Object.values(compiled.receipt.rows);
    const withoutProvenance = rows.length === 1 ? (({ recordEvidenceProvenance, ...rest }) => rest)(rows[0]) : null;
    results.push({ ...entry, compile: { stage: "compiled", runtimeBindingPrepared: outcome?.runtimeBindingPrepared ?? null,
      reasonCodes: outcome?.reasonCodes ?? null, receiptRowSha256: rows.length === 1 ? sha256(JSON.stringify(rows[0])) : null,
      rowWithoutProvenanceSha256: withoutProvenance ? sha256(JSON.stringify(withoutProvenance)) : null,
      receiptSurfaceContractHash: compiled.receipt.surfaceContractHash, receiptRows: rows.length } });
  } catch (error) {
    results.push({ ...entry, compile: { stage: "failed-before-verdict:" + stage, error: String(error.message).slice(0, 400) } });
  } finally {
    f?.cleanup?.();
  }
}
fs.rmSync(parent, { recursive: true, force: true });

const prepared = results.filter((result) => result.compile.runtimeBindingPrepared === true).length;
const output = {
  asOf, anchorAt,
  inputs: { artifactSha256: sha256(artifactBytes), catalogSha256: sha256(read("public/data/catalog.json")),
    artifactKind: artifact.predecessorReference ? "RECONCILED_GENERATION" : "LEGACY_ROOT",
    structuralErrors: validation.structuralErrors.slice(0, 12), structuralErrorCount: validation.structuralErrors.length,
    promotedDebt: validation.promotedDebt.length,
    pilotObservedAt: Object.fromEntries((artifact.observations || [])
      .filter((observation) => recordIds.includes(recordIdOf(observation.cardName)))
      .map((observation) => [observation.cardName, observation.observedAt])) },
  planCanonicalHash: appPlan.planCanonicalHash,
  records: results,
  coverage: { prepared, selected: recordIds.length },
};
fs.writeFileSync(request.out, JSON.stringify(output, null, 2) + "\n");
process.stdout.write(`prepared ${prepared}/${recordIds.length}\n`);
