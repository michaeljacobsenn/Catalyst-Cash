// Test-only driver: one accounted TEST write, or one verification, in its own `node` process.
//
//   node rewards-accounted-run-driver.mjs '<json>'
//
// run:    {"mode":"run","parent":FILE,"out":FILE,"ledger":TMP_LEDGER,"store":TMP_DIR,"label":L,"cards":[...],
//          "maxStarts":N,"timeoutMs":MS,"behaviours":{URL:{"status":S,"body":"retained"|TEXT,"alias":URL,"exit":true}},
//          "catalog":FILE?,"catalogs":[FILE...]?}
// verify: {"mode":"verify","artifact":FILE,"ledger":TMP_LEDGER,"store":TMP_DIR,"now":ISO?,"catalog":FILE?,"catalogs":[FILE...]?}
//
// "store" is the TEST history store (S3h): the run publishes its parent there before writing, and
// every validation resolves earlier generations from it.
//
// "catalog" is today's catalog (default: the repository's); "catalogs" are earlier catalogs a
// generation may name as its target context (used content-addressed: sha256-checked on resolution).
//
// The run uses the real construction, fetch and validator; only `https.request` and DNS are the
// in-process retained-issuer substitute. It writes `out` atomically and prints the run's log line.
// `"exit": true` on a URL ends the process abruptly when that request is made (after its START).

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  buildRewardsEvidenceTargets, rewardsEvidenceAuditOperations, validateRewardsEvidenceArtifact, writeRewardsEvidenceArtifactAtomically,
} from "../catalog-rewards-evidence-audit.mjs";
import { runRewardsEvidenceAuditConstruction } from "../rewards-evidence-audit-run.mjs";
import { currentRewardsParserExecution, resolveGovernedRewardsEvidencePolicy } from "../rewards-evidence-reconciliation.mjs";
import { installTransport, RESPONSES } from "./rewards-accounted-transport.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const V6 = "rewards-semantic-evidence-v6";
const SLA = 1;
const request = JSON.parse(process.argv[2]);
const catalogBytes = fs.readFileSync(request.catalog || path.join(ROOT, "public/data/catalog.json"));
const catalog = JSON.parse(catalogBytes.toString("utf8"));
const targets = buildRewardsEvidenceTargets(catalog).map((target) => ({ ...target, algorithmVersion: V6 }));
const catalogBytesBySha256 = new Map((request.catalogs || []).map((file) => {
  const bytes = fs.readFileSync(file);
  return [crypto.createHash("sha256").update(bytes).digest("hex"), bytes];
}));

function behavioursFrom(spec = {}) {
  return Object.fromEntries(Object.entries(spec).map(([url, entry]) => {
    const behaviour = {};
    if (entry.exit) behaviour.before = () => process.exit(137);
    if (entry.status !== undefined) {
      behaviour.response = { status: entry.status, headers: { "content-type": "text/html" },
        body: entry.body === "retained" ? RESPONSES.get(url).body : Buffer.from(entry.body || "") };
    }
    // Serve another URL's retained response at this URL (a source-URL change in TEST).
    if (entry.alias) behaviour.response = RESPONSES.get(entry.alias);
    return [url, behaviour];
  }));
}

const temporary = fs.realpathSync(os.tmpdir());
const underTemporary = (file) => typeof file === "string" && path.resolve(fs.realpathSync(path.dirname(path.resolve(file))), path.basename(file))
  .startsWith(temporary + path.sep);

if (request.mode === "run") {
  // TEST only: the output artifact and the ledger live under the system temporary directory.
  if (!underTemporary(request.out) || !underTemporary(request.ledger) || !underTemporary(request.store)) {
    throw new Error("driver output and ledger must be temporary files (and the history store a temporary directory)");
  }
  const parentBytes = fs.readFileSync(request.parent);
  const existing = JSON.parse(parentBytes);
  const logs = [];
  const transport = installTransport({ ledgerPath: request.ledger, behaviours: behavioursFrom(request.behaviours) });
  try {
    await runRewardsEvidenceAuditConstruction({
      options: { mode: "write", generatedAt: new Date().toISOString(), concurrency: 1, timeoutMs: request.timeoutMs ?? 8_000,
        reconciliation: { parentArtifactBytes: parentBytes, policy: resolveGovernedRewardsEvidencePolicy({
          parentObservations: existing.observations, targets, parserExecution: currentRewardsParserExecution() }) },
        accountedAcquisition: { cards: request.cards, maxStarts: request.maxStarts, test: { ledgerPath: request.ledger, label: request.label } },
        catalogBytes, catalogBytesBySha256, historyStore: request.store },
      catalog, freshnessSlaDays: SLA, targets, existing,
      operations: rewardsEvidenceAuditOperations({ writeArtifact: (artifact) => writeRewardsEvidenceArtifactAtomically(request.out, artifact),
        log: (message) => logs.push(message), logError: () => {}, setExitCode: () => {} }),
    });
  } finally {
    transport.restore();
  }
  process.stdout.write(JSON.stringify({ ...JSON.parse(logs.at(-1)).accountedAcquisition,
    transportUrls: transport.calls.map((call) => call.url) }) + "\n");
} else if (request.mode === "verify") {
  const artifact = JSON.parse(fs.readFileSync(request.artifact, "utf8"));
  const result = validateRewardsEvidenceArtifact(artifact, catalog, { freshnessSlaDays: SLA, acceptTestAcquisition: true,
    acquisitionLedger: { path: request.ledger }, currentCatalogBytes: catalogBytes, catalogBytesBySha256,
    historyStorePaths: [request.store],
    ...(request.now ? { now: new Date(request.now) } : {}) });
  process.stdout.write(JSON.stringify({ structuralErrors: result.structuralErrors, acquisitionTest: result.acquisitionTest,
    targetContextVerified: result.targetContextVerified ?? null, catalogChangedSinceGeneration: result.catalogChangedSinceGeneration ?? null,
    promotedDebt: result.promotedDebt.map((entry) => ({ cardName: entry.cardName, debt: entry.debt })) }) + "\n");
} else {
  throw new Error("unknown driver mode");
}
