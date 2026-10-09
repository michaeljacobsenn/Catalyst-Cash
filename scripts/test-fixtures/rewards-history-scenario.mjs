// S3h qualification scenario (TEST only, offline): a ≥40-generation accounted lineage written one
// generation per fresh `node` process through the real construction (the accounted-run driver), with
// a TEST ledger and a TEST history store under the system temporary directory.
//
//   node scripts/test-fixtures/rewards-history-scenario.mjs <results.json>
//
// It covers promotions, failures, a retry, refreshes, a catalog change (L.L.Bean), a source-URL
// change (BECU) and its revert, a run killed after its parent was published and before its write,
// and then: missing, corrupt and substituted store files, a transfer of only the top artifact and
// the store to a clean directory (and one more generation there), a cache hit followed by an
// unavailable file or a changed ledger, a schema-3 identity, and the size of the old embedded
// format side by side. Measurements at generations 1, 10, 20, 30, 40 and the last are exact; the
// 365- and 1,000-generation figures in the results are linear projections, labelled as such.
//
// `measure` mode (internal): one fresh process validating one artifact twice, timed.

import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const DRIVER = path.join(ROOT, "scripts/test-fixtures/rewards-accounted-run-driver.mjs");
const SELF = fileURLToPath(import.meta.url);
const sha256 = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");

if (process.argv[2] === "measure") {
  const request = JSON.parse(process.argv[3]);
  const { validateRewardsEvidenceArtifact } = await import("../catalog-rewards-evidence-audit.mjs");
  const { clearRewardsEvidenceHistoryMemo, rewardsEvidenceHistoryMemoSize } = await import("../rewards-evidence-reconciliation-validation.mjs");
  const catalogBytes = fs.readFileSync(request.catalog);
  const catalog = JSON.parse(catalogBytes.toString("utf8"));
  const catalogBytesBySha256 = new Map(request.catalogs.map((file) => { const bytes = fs.readFileSync(file); return [sha256(bytes), bytes]; }));
  const artifact = JSON.parse(fs.readFileSync(request.artifact, "utf8"));
  const options = { freshnessSlaDays: 1, acceptTestAcquisition: true, acquisitionLedger: { path: request.ledger },
    currentCatalogBytes: catalogBytes, catalogBytesBySha256, historyStorePaths: [request.store] };
  const timed = (extra = {}) => {
    const started = process.hrtime.bigint();
    const result = validateRewardsEvidenceArtifact(artifact, catalog, { ...options, ...extra });
    return { ms: Number(process.hrtime.bigint() - started) / 1e6, structuralErrors: result.structuralErrors };
  };
  clearRewardsEvidenceHistoryMemo();
  const cold = timed();
  const memo = rewardsEvidenceHistoryMemoSize();
  const warm = timed();
  const out = { coldMs: cold.ms, warmMs: warm.ms, coldErrors: cold.structuralErrors, warmErrors: warm.structuralErrors, memo,
    maxRssMb: process.resourceUsage().maxRSS / 1024 };
  if (request.then === "unavailable") {
    const file = path.join(request.store, request.removeFile);
    const saved = fs.readFileSync(file);
    fs.rmSync(file);
    out.afterUnavailable = timed().structuralErrors;
    fs.writeFileSync(file, saved);
    out.afterRestore = timed().structuralErrors;
  }
  if (request.then === "ledger") {
    // The TEST ledger itself (a block binds its ledger's path): one of this lineage's START lines
    // appears twice after a cached validation; the ledger's exact bytes are restored afterwards.
    const saved = fs.readFileSync(request.ledger);
    const start = saved.toString("utf8").split("\n").find((line) => line.includes('"START"') && line.includes(request.attemptId));
    try {
      fs.appendFileSync(request.ledger, start + "\n");
      out.afterStartAppended = timed().structuralErrors;
    } finally {
      fs.writeFileSync(request.ledger, saved);
    }
    out.afterRestore = timed().structuralErrors;
  }
  process.stdout.write(JSON.stringify(out) + "\n");
  process.exit(0);
}

const resultsPath = path.resolve(process.argv[2] || path.join(ROOT, ".local-test-logs/s3h/scenario/results.json"));
fs.mkdirSync(path.dirname(resultsPath), { recursive: true });
const TMP = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "s3h-scenario-")));
const file = (name) => path.join(TMP, name);
const STORE = file("history");
const LEDGER = file("ledger.jsonl");
const BECU = "BECU Cash Back Credit Card";
const LLBEAN = "L.L.Bean Mastercard";
const PAYPAL = "PayPal Cashback Mastercard";
const SYNCHRONY = "Synchrony Premier World Mastercard";
const NEW_BECU_URL = "https://www.becu.org/everyday-banking/credit-card/cash-back-credit-card";

const { buildRewardsEvidenceTargets } = await import("../catalog-rewards-evidence-audit.mjs");
const K0_BYTES = fs.readFileSync(path.join(ROOT, "public/data/catalog.json"));
const K0 = JSON.parse(K0_BYTES.toString("utf8"));
const correction = JSON.parse(fs.readFileSync(path.join(ROOT, "catalog/prepared-corrections/llbean-restricted-currency.json"), "utf8"));
const K1 = structuredClone(K0);
K1.REWARDS_CATALOG[correction.cardName].currency = correction.change.to;
const K2 = structuredClone(K1);
K2.REWARDS_CATALOG[BECU].source = NEW_BECU_URL;
fs.writeFileSync(file("k0.json"), K0_BYTES);
fs.writeFileSync(file("k1.json"), JSON.stringify(K1, null, 2) + "\n");
fs.writeFileSync(file("k2.json"), JSON.stringify(K2, null, 2) + "\n");
const CATALOGS = [file("k0.json"), file("k1.json"), file("k2.json")];
const urlIn = (catalog, cardName) => buildRewardsEvidenceTargets(catalog).find((target) => target.cardName === cardName).sourceUrl;
const BECU_URL = urlIn(K0, BECU);
const catalogObject = { k0: K0, k1: K1, k2: K2 };

function driver(request, { timeout = 600_000 } = {}) {
  const started = Date.now();
  const result = spawnSync(process.execPath, [DRIVER, JSON.stringify({ store: STORE, ledger: LEDGER, catalogs: CATALOGS, ...request })],
    { encoding: "utf8", timeout, maxBuffer: 64 << 20 });
  const last = result.stdout.trim().split("\n").at(-1);
  return { status: result.status, signal: result.signal, stderr: result.stderr.slice(-4000), ms: Date.now() - started,
    json: result.status === 0 && last ? JSON.parse(last) : null };
}
function measure(artifact, catalogName, extra = {}, store = STORE) {
  const result = spawnSync(process.execPath, [SELF, "measure", JSON.stringify({ artifact, catalog: file(catalogName + ".json"), catalogs: CATALOGS,
    ledger: LEDGER, store, ...extra })], { encoding: "utf8", timeout: 900_000, maxBuffer: 64 << 20 });
  if (result.status !== 0) throw new Error("measure failed: " + result.stderr.slice(-2000));
  return JSON.parse(result.stdout.trim().split("\n").at(-1));
}
const read = (name) => JSON.parse(fs.readFileSync(file(name), "utf8"));
const current = (artifact, cardName) => artifact.observations.find((observation) => observation.cardName === cardName) ?? null;
const startsOn = () => (fs.existsSync(LEDGER) ? fs.readFileSync(LEDGER, "utf8").split("\n").filter((line) => line.includes('"START"')).length : 0);
function storeStats(store = STORE) {
  const manifests = fs.readdirSync(store).filter((name) => /^[a-f0-9]{64}\.json$/u.test(name));
  const entries = fs.existsSync(path.join(store, "entries")) ? fs.readdirSync(path.join(store, "entries")) : [];
  const size = (dir, names) => names.reduce((sum, name) => sum + fs.statSync(path.join(dir, name)).size, 0);
  const manifestBytes = size(store, manifests);
  const entryBytes = size(path.join(store, "entries"), entries);
  return { generations: manifests.length, manifestBytes, entries: entries.length, entryBytes, totalBytes: manifestBytes + entryBytes,
    temporaryFiles: fs.readdirSync(store).filter((name) => name.startsWith(".tmp-")).length };
}

// The plan: [catalog, cards, behaviours]. BECU under K2 is served its retained response at the new URL.
const fail404 = (url) => ({ [url]: { status: 404, body: "gone" } });
const becuMoved = { [NEW_BECU_URL]: { alias: BECU_URL } };
const plan = [
  ["k0", [BECU, LLBEAN, PAYPAL, SYNCHRONY], { [urlIn(K0, SYNCHRONY)]: { status: 503, body: "unavailable" } }], // 1: promotions + a failure
  ["k0", [SYNCHRONY], {}],                                   // 2: retry from retained history
  ["k0", [BECU], {}], ["k0", [PAYPAL], {}], ["k0", [SYNCHRONY], {}], // 3–5: refreshes
  ["k0", [BECU], fail404(BECU_URL)],                         // 6: a failed refresh (attempt)
  ["k0", [BECU], {}], ["k0", [PAYPAL, SYNCHRONY], {}], ["k0", [LLBEAN], {}],          // 7–9
  ["k1", [SYNCHRONY], {}],                                   // 10: catalog change (L.L.Bean)
  ["k1", [LLBEAN], {}],                                      // 11: re-acquired for its corrected target
  ["k1", [BECU], {}], ["k1", [PAYPAL], {}], ["k1", [SYNCHRONY], {}],                  // 12–14
  ["k1", [PAYPAL], {}],                                      // 15 (preceded by an interrupted attempt)
  ["k1", [BECU], {}], ["k1", [LLBEAN], {}], ["k1", [PAYPAL], fail404(urlIn(K1, PAYPAL))], ["k1", [SYNCHRONY], {}], // 16–19
  ["k2", [PAYPAL], {}],                                      // 20: source-URL change (BECU)
  ["k2", [BECU], becuMoved],                                 // 21: re-acquired at the new URL
  ["k2", [SYNCHRONY], {}], ["k2", [LLBEAN], {}], ["k2", [BECU], becuMoved], ["k2", [PAYPAL], {}],               // 22–25
  ["k2", [SYNCHRONY], {}], ["k2", [BECU], becuMoved], ["k2", [LLBEAN], {}], ["k2", [PAYPAL, SYNCHRONY], {}],    // 26–29
  ["k1", [PAYPAL], {}],                                      // 30: the URL change reverted
  ["k1", [BECU], {}],                                        // 31: re-acquired at the old URL
  ["k1", [SYNCHRONY], {}], ["k1", [LLBEAN], {}], ["k1", [PAYPAL], {}], ["k1", [BECU], fail404(BECU_URL)],        // 32–35
  ["k1", [BECU], {}], ["k1", [SYNCHRONY], {}], ["k1", [PAYPAL], {}], ["k1", [LLBEAN], {}], ["k1", [BECU], {}],  // 36–40
  ["k1", [SYNCHRONY, PAYPAL], {}], ["k1", [BECU], {}],       // 41–42
];
const MEASURE_AT = new Set([1, 10, 20, 30, 40, plan.length]);

const results = { startedAt: new Date().toISOString(), tmp: TMP, generations: [], measurements: [], checks: [], failures: [] };
const check = (name, ok, detail = null) => {
  results.checks.push({ name, ok: Boolean(ok), ...(detail === null ? {} : { detail }) });
  if (!ok) results.failures.push(name);
};
const save = () => fs.writeFileSync(resultsPath, JSON.stringify(results, null, 2) + "\n");

fs.copyFileSync(path.join(ROOT, "catalog/evidence/rewards-evidence-observations.json"), file("g0.json"));
let previousStarts = 0;
let previousCounts = { retainedHistory: 0, acquisitionAttempts: 0, retainedResolutions: 0 };
for (let generation = 1; generation <= plan.length; generation += 1) {
  const [catalogName, cards, behaviours] = plan[generation - 1];
  const parentName = `g${generation - 1}.json`;
  const outName = `g${generation}.json`;
  if (generation === 15) {
    // Killed after its START (and after the parent was published), before its write.
    const parentBefore = fs.readFileSync(file(parentName));
    const storeBefore = storeStats();
    const startsBefore = startsOn();
    const killed = driver({ mode: "run", parent: file(parentName), out: file("g15-interrupted.json"), label: "s3h", cards,
      maxStarts: 5 * cards.length, catalog: file(catalogName + ".json"), behaviours: { [urlIn(catalogObject[catalogName], PAYPAL)]: { exit: true } } });
    check("G15 interrupted: the process died", killed.status === 137, killed.status);
    check("G15 interrupted: nothing written", !fs.existsSync(file("g15-interrupted.json")));
    check("G15 interrupted: the parent is byte-identical", fs.readFileSync(file(parentName)).equals(parentBefore));
    check("G15 interrupted: its START is counted", startsOn() === startsBefore + 1, [startsBefore, startsOn()]);
    const storeAfter = storeStats();
    check("G15 interrupted: the store holds at most the parent's correct files, no temporary file",
      storeAfter.generations <= storeBefore.generations + 1 && storeAfter.temporaryFiles === 0, { storeBefore, storeAfter });
    previousStarts = startsOn();
  }
  const run = driver({ mode: "run", parent: file(parentName), out: file(outName), label: "s3h", cards, maxStarts: 5 * cards.length,
    catalog: file(catalogName + ".json"), behaviours });
  const record = { generation, catalog: catalogName, cards, runMs: run.ms, status: run.status };
  if (run.status !== 0) {
    record.stderr = run.stderr;
    results.generations.push(record);
    check(`G${generation}: run succeeded`, false, run.stderr.slice(-1500));
    save();
    break;
  }
  record.decisions = run.json.promotionDecisions.map((decision) => [decision.cardName, decision.decision, decision.kind ?? null, decision.reason ?? null]);
  const [parent, child] = [read(parentName), read(outName)];
  const childBytes = fs.readFileSync(file(outName));
  record.artifactBytes = childBytes.length;
  record.starts = startsOn();
  check(`G${generation}: the ledger only grows`, record.starts >= previousStarts, [previousStarts, record.starts]);
  previousStarts = record.starts;
  const counts = { retainedHistory: child.retainedHistory.length, acquisitionAttempts: (child.acquisitionAttempts || []).length,
    retainedResolutions: (child.retainedResolutions || []).length };
  record.counts = counts;
  check(`G${generation}: carried history and accounting only grow`, Object.entries(counts).every(([key, value]) => value >= previousCounts[key]),
    { previousCounts, counts });
  previousCounts = counts;
  check(`G${generation}: references its parent's exact bytes`, child.predecessorReference?.parentArtifactHash === sha256(fs.readFileSync(file(parentName)))
    && child.predecessorEnvelope === undefined);
  check(`G${generation}: the parent is in the store`, fs.existsSync(path.join(STORE, sha256(fs.readFileSync(file(parentName))) + ".json")));
  // Rows this run did not touch are carried byte-identical (unless the catalog moved them).
  const moved = new Set(catalogName === "k2" || plan[generation - 2]?.[0] === "k2" ? [BECU] : []);
  if (catalogName !== plan[generation - 2]?.[0]) moved.add(LLBEAN);
  const untouched = [BECU, LLBEAN, PAYPAL, SYNCHRONY].filter((cardName) => !cards.includes(cardName) && !moved.has(cardName) && current(parent, cardName));
  check(`G${generation}: untouched rows byte-identical`, untouched.every((cardName) =>
    JSON.stringify(current(parent, cardName)) === JSON.stringify(current(child, cardName))), untouched);
  if (MEASURE_AT.has(generation)) {
    const measured = measure(file(outName), catalogName);
    const stats = storeStats();
    results.measurements.push({ generation, artifactBytes: childBytes.length, store: stats, coldMs: measured.coldMs, warmMs: measured.warmMs,
      memoizedAncestors: measured.memo, maxRssMb: measured.maxRssMb, driverRunMs: run.ms });
    check(`G${generation}: fresh-process validation passes (cold and warm)`, measured.coldErrors.length === 0 && measured.warmErrors.length === 0,
      measured.coldErrors.slice(0, 5));
  }
  results.generations.push(record);
  save();
}

const last = plan.length;
const top = `g${last}.json`;
if (results.generations.length === last && results.generations.every((entry) => entry.status === 0)) {
  const decisionsOf = (generation) => results.generations[generation - 1].decisions;
  check("G1: three promotions and one failed attempt", decisionsOf(1).filter((entry) => entry[1] === "PROMOTED").length === 3
    && decisionsOf(1).some((entry) => entry[0] === SYNCHRONY && entry[1] === "REFUSED"), decisionsOf(1));
  check("G2: Synchrony retried from retained history", decisionsOf(2).some((entry) => entry[0] === SYNCHRONY && entry[2] === "RETRY_FROM_RETAINED"), decisionsOf(2));
  check("G6: the failed refresh is refused, BECU stays current", decisionsOf(6).every((entry) => entry[1] === "REFUSED")
    && JSON.stringify(current(read("g6.json"), BECU)) === JSON.stringify(current(read("g5.json"), BECU)), decisionsOf(6));
  check("G11: L.L.Bean re-acquired for its corrected target", decisionsOf(11).some((entry) => entry[0] === LLBEAN && entry[1] === "PROMOTED"), decisionsOf(11));
  check("G21: BECU re-acquired at its new URL", decisionsOf(21).some((entry) => entry[0] === BECU && entry[1] === "PROMOTED")
    && current(read("g21.json"), BECU)?.sourceUrl === NEW_BECU_URL, decisionsOf(21));
  check("G31: BECU re-acquired after the revert", decisionsOf(31).some((entry) => entry[0] === BECU && entry[1] === "PROMOTED")
    && current(read("g31.json"), BECU)?.sourceUrl === BECU_URL, decisionsOf(31));

  // C-4: a cache hit followed by an unavailable file, and by a changed ledger (same process).
  const topArtifact = read(top);
  const deepHash = sha256(fs.readFileSync(file("g10.json")));
  const attemptId = current(topArtifact, BECU).acquisition.attemptId;
  const c4a = measure(file(top), "k1", { then: "unavailable", removeFile: deepHash + ".json" });
  check("C-4: a cached lineage whose file disappears is refused on the next call", c4a.coldErrors.length === 0
    && c4a.afterUnavailable.some((error) => error.includes("RECONCILIATION_PREDECESSOR_UNAVAILABLE:" + deepHash))
    && c4a.afterRestore.length === 0, c4a.afterUnavailable);
  const c4b = measure(file(top), "k1", { then: "ledger", attemptId });
  check("C-4: a START appended after a cached validation is refused on the next call", c4b.coldErrors.length === 0
    && c4b.afterStartAppended.length > 0 && c4b.afterRestore.length === 0, c4b.afterStartAppended);

  // Negatives on a copy of the store: missing, corrupt, substituted (fresh-process verification).
  const negativeStore = file("history-negative");
  fs.cpSync(STORE, negativeStore, { recursive: true });
  const verifyWith = (store, artifactName = top, catalogName = "k1") => driver({ mode: "verify", artifact: file(artifactName),
    catalog: file(catalogName + ".json"), store }).json;
  const g20Hash = sha256(fs.readFileSync(file("g20.json")));
  const target = path.join(negativeStore, g20Hash + ".json");
  const saved = fs.readFileSync(target);
  fs.rmSync(target);
  let errors = verifyWith(negativeStore).structuralErrors;
  check("negative: a missing store file refuses, naming it", errors.some((error) => error.endsWith("RECONCILIATION_PREDECESSOR_UNAVAILABLE:" + g20Hash)), errors);
  fs.writeFileSync(target, Buffer.concat([saved, Buffer.from(" ")]));
  errors = verifyWith(negativeStore).structuralErrors;
  check("negative: a corrupt store file refuses", errors.some((error) => error.endsWith("RECONCILIATION_PREDECESSOR_CORRUPT:" + g20Hash)), errors);
  fs.writeFileSync(target, fs.readFileSync(file("g19.json")));
  errors = verifyWith(negativeStore).structuralErrors;
  check("negative: another real generation substituted under the name refuses", errors.some((error) => error.endsWith("RECONCILIATION_PREDECESSOR_CORRUPT:" + g20Hash)), errors);
  fs.writeFileSync(target, saved);
  const entryName = JSON.parse(saved).body.observations.$entries[0];
  const entryFile = path.join(negativeStore, "entries", entryName + ".json");
  const entrySaved = fs.readFileSync(entryFile);
  fs.writeFileSync(entryFile, entrySaved.toString("utf8").replace(/"/u, " \""));
  errors = verifyWith(negativeStore).structuralErrors;
  // The entry is shared: the first generation (top-down) whose manifest uses it names it.
  check("negative: a corrupt shared entry refuses, naming it", errors.some((error) => new RegExp(`CORRUPT:[a-f0-9]{64}/entries/${entryName}$`, "u").test(error)), errors);
  fs.writeFileSync(entryFile, entrySaved);
  check("negative store restored validates", verifyWith(negativeStore).structuralErrors.length === 0);

  // A schema-3 parser identity is refused with one diagnosis (fresh process).
  const schema3 = structuredClone(topArtifact);
  schema3.reconciliationPolicy.parserSourceIdentity.schemaVersion = 3;
  delete schema3.reconciliationPolicy.parserSourceIdentity.dependencyClosure;
  fs.writeFileSync(file("schema3.json"), JSON.stringify(schema3, null, 2) + "\n");
  errors = verifyWith(STORE, "schema3.json").structuralErrors.filter((error) => error.startsWith("reconciled history: "));
  check("schema 3 → 4: refused with one diagnosis", errors.length === 1 && errors[0].startsWith("reconciled history: RECONCILIATION_EVALUATOR_IDENTITY_CHANGED:PARSER_EXECUTION_SCHEMA_3_TO_4"),
    errors.map((error) => error.slice(0, 160)));

  // Transfer: only the top artifact, the store, the ledger and the catalogs, into a clean directory;
  // the original store is removed; a cold fresh-process validation and one more generation there.
  const clean = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "s3h-transfer-")));
  fs.copyFileSync(file(top), path.join(clean, "top.json"));
  fs.cpSync(STORE, path.join(clean, "history"), { recursive: true });
  const moveStore = file("history-original");
  fs.renameSync(STORE, moveStore);
  const transferred = driver({ mode: "verify", artifact: path.join(clean, "top.json"), catalog: file("k1.json"), store: path.join(clean, "history") }).json;
  check("transfer: cold validation from the clean directory", transferred?.structuralErrors.length === 0, transferred?.structuralErrors?.slice(0, 5));
  const further = driver({ mode: "run", parent: path.join(clean, "top.json"), out: path.join(clean, "next.json"), label: "s3h", cards: [PAYPAL],
    maxStarts: 5, catalog: file("k1.json"), store: path.join(clean, "history"), behaviours: {} });
  check("transfer: a further generation written there", further.status === 0, further.stderr.slice(-800));
  const furtherVerified = further.status === 0
    ? driver({ mode: "verify", artifact: path.join(clean, "next.json"), catalog: file("k1.json"), store: path.join(clean, "history") }).json : null;
  check("transfer: the further generation validates", furtherVerified?.structuralErrors.length === 0, furtherVerified?.structuralErrors?.slice(0, 5));
  fs.renameSync(moveStore, STORE);
  results.transfer = { clean, topBytes: fs.statSync(path.join(clean, "top.json")).size, store: storeStats(path.join(clean, "history")) };

  // The old embedded format, side by side, from the same generations (each embeds its parent's embedded bytes).
  const embedded = [fs.readFileSync(file("g0.json"))];
  results.embeddedComparison = [];
  for (let generation = 1; generation <= 8; generation += 1) {
    const artifact = read(`g${generation}.json`);
    delete artifact.predecessorReference;
    artifact.predecessorEnvelope = { schemaVersion: 1, parentArtifactHash: sha256(embedded.at(-1)), parentArtifactBytesBase64: embedded.at(-1).toString("base64") };
    embedded.push(Buffer.from(JSON.stringify(artifact, null, 2) + "\n"));
    results.embeddedComparison.push({ generation, embeddedBytes: embedded.at(-1).length, referenceBytes: fs.statSync(file(`g${generation}.json`)).size });
  }
}

// Projections (extrapolations from the measured points; labelled, not promised). Validation reads
// and re-hashes every ancestor, so its time is modelled per MB of the summed generation sizes (review
// L-2), not linearly in the generation count; sizes, entries and manifests grow per fetched card.
const points = results.measurements;
if (points.length >= 2 && results.generations.length === plan.length) {
  const rootBytes = fs.statSync(file("g0.json")).size;
  const sizes = [rootBytes, ...results.generations.map((entry) => entry.artifactBytes)];
  const summed = (generation) => sizes.slice(0, generation + 1).reduce((sum, bytes) => sum + bytes, 0);
  const last = points.at(-1);
  const steady = points[1];
  const fetchedBetween = results.generations.slice(steady.generation, last.generation).reduce((sum, entry) => sum + entry.cards.length, 0);
  const perCard = {
    artifactBytes: (last.artifactBytes - steady.artifactBytes) / fetchedBetween,
    entryBytes: (last.store.entryBytes - steady.store.entryBytes) / fetchedBetween,
    manifestBytesPerRetainedEntry: 70,
  };
  const msPerSummedMb = { cold: last.coldMs / (summed(last.generation) / 1e6), warm: last.warmMs / (summed(last.generation) / 1e6) };
  const manifestBase = last.store.manifestBytes / last.store.generations;
  const project = (generations, cardsPerGeneration) => {
    const artifactAt = (generation) => last.artifactBytes + perCard.artifactBytes * cardsPerGeneration * (generation - last.generation);
    let summedBytes = 0;
    let manifests = 0;
    for (let generation = 1; generation <= generations; generation += 1) {
      summedBytes += Math.max(rootBytes, artifactAt(generation));
      manifests += manifestBase + perCard.manifestBytesPerRetainedEntry * cardsPerGeneration * (generation - last.generation);
    }
    const entries = last.store.entryBytes + perCard.entryBytes * cardsPerGeneration * (generations - last.generation);
    return { artifactMB: artifactAt(generations) / 1e6, entriesMB: entries / 1e6, manifestsMB: manifests / 1e6,
      storeMB: (entries + manifests) / 1e6, coldValidationS: msPerSummedMb.cold * summedBytes / 1e9, warmValidationS: msPerSummedMb.warm * summedBytes / 1e9 };
  };
  const scenarioCadence = fetchedBetween / (last.generation - steady.generation);
  results.projections = {
    label: "EXTRAPOLATIONS from the measured points, not measurements; validation time modelled per MB of summed generation sizes",
    measuredRates: { perFetchedCard: perCard, msPerSummedMb, scenarioCardsPerGeneration: scenarioCadence },
    scenarioCadence: Object.fromEntries([365, 1000].map((generations) => [generations, project(generations, scenarioCadence)])),
    fourteenCardsPerDay: Object.fromEntries([90, 365, 1000].map((generations) => [generations, project(generations, 14)])),
  };
}
results.finishedAt = new Date().toISOString();
results.passed = results.failures.length === 0 && results.generations.length === plan.length;
save();
process.stdout.write(JSON.stringify({ passed: results.passed, failures: results.failures, generations: results.generations.length,
  measurements: results.measurements, projections: results.projections }, null, 2) + "\n");
process.exit(results.passed ? 0 : 1);
