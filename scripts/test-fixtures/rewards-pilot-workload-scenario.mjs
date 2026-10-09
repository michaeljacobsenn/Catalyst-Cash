// S3h-ops qualification scenario (TEST only, offline): the pilot's stress envelope on the production
// construction, in a temporary git repository with the production layout, with a commit between every
// two writes, one fresh `node` process per write, commit and measurement.
//
//   node scripts/test-fixtures/rewards-pilot-workload-scenario.mjs <results.json> [realDays=20] [scaleToDay=75]
//
// Contract: `s3h-ops/CONTRACT-s3h-ops.md` A + `CONTRACT-s3h-ops.r2-addendum.md` (C-1..C-4).
// - REAL phase (production construction, TEST ledger, retained issuer bytes): D-C7-3 as packeted (Run 1
//   over the 14 receipted rows, then up to two recovery runs over the refused cards), then one refresh
//   write per civil day over the ten pilot records with deterministic failures and bounded recovery
//   writes, a committed catalog change on day 10 (the prepared L.L.Bean correction) and one run killed
//   after its START on day 12. One TEST ledger allows 300 starts, which bounds this phase at 20 days;
//   every generation's planned outcome and start count is asserted, so budget exhaustion cannot pass as
//   a planned failure.
// - Before every write the canonical D-1 precondition is asserted; after every write the commit tool
//   commits it (TEST authorization bound to this run's temporary root), through the real `trestle scan`
//   pre-commit hook. Historical catalogs are resolved only from the repository's own history (the
//   scenario catalogs are byte-unique, so they exist in no other object store).
// - SCALE phase (store level, LABELLED): synthetic generations that copy the real per-card growth (one
//   replaced observation, one retained wrapper, one acquisition attempt per fetched card) continue the
//   same cadence to `scaleToDay`, committed through the same tool with a no-op validator. It measures
//   only what does not need semantic validity: sizes, git growth, closure, D-1, commit, recovery, clone.
// Measurements are exact; projections are fitted extrapolations, labelled as such.
//
// Internal modes (one fresh process each): `measure`, `commit`, `recover`, `closure`.

import { execFileSync, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import v8 from "node:v8";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const DRIVER = path.join(ROOT, "scripts/test-fixtures/rewards-accounted-run-driver.mjs");
const SELF = fileURLToPath(import.meta.url);
const CANONICAL = "catalog/evidence/rewards-evidence-observations.json";
const CATALOG = "public/data/catalog.json";
const STORE = "catalog/evidence/history";
const TRESTLE = "/usr/local/bin/trestle";
const sha256 = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");
const elapsed = (started) => Number(process.hrtime.bigint() - started) / 1e6;

/** The catalogs a repository's own history carries, as files named by sha256 (the map a validator may use). */
function catalogFilesFromHistory(repository, directory) {
  fs.mkdirSync(directory, { recursive: true });
  const commits = execFileSync("git", ["log", "--format=%H", "--", CATALOG], { cwd: repository, encoding: "utf8" }).trim().split("\n").filter(Boolean);
  const files = new Set();
  for (const commit of commits) {
    const bytes = execFileSync("git", ["cat-file", "blob", `${commit}:${CATALOG}`], { cwd: repository, maxBuffer: 64 << 20 });
    const file = path.join(directory, sha256(bytes) + ".json");
    if (!fs.existsSync(file)) fs.writeFileSync(file, bytes);
    files.add(file);
  }
  return [...files];
}

function testValidator(request) {
  return import("../catalog-rewards-evidence-audit.mjs").then(({ validateRewardsEvidenceArtifact }) => {
    const catalogBytes = fs.readFileSync(path.join(request.repository, CATALOG));
    const catalogBytesBySha256 = new Map(request.catalogs.map((file) => { const bytes = fs.readFileSync(file); return [sha256(bytes), bytes]; }));
    return (bytes) => validateRewardsEvidenceArtifact(JSON.parse(bytes.toString("utf8")), JSON.parse(catalogBytes.toString("utf8")), {
      freshnessSlaDays: 1, acceptTestAcquisition: true, requireAcquisitionLedgerVerification: true, acquisitionLedger: { path: request.ledger },
      currentCatalogBytes: catalogBytes, catalogBytesBySha256, historyStorePaths: [path.join(request.repository, STORE)] });
  });
}

if (["measure", "commit", "recover", "closure"].includes(process.argv[2])) {
  const request = JSON.parse(process.argv[3]);
  const out = {};
  const mode = process.argv[2];
  if (mode === "measure") {
    const { clearRewardsEvidenceHistoryMemo } = await import("../rewards-evidence-reconciliation-validation.mjs");
    const validate = await testValidator(request);
    const bytes = fs.readFileSync(path.join(request.repository, CANONICAL));
    clearRewardsEvidenceHistoryMemo();
    let started = process.hrtime.bigint();
    const cold = validate(bytes);
    out.coldMs = elapsed(started);
    out.heapUsedMb = process.memoryUsage().heapUsed / 1048576;
    started = process.hrtime.bigint();
    const warm = validate(bytes);
    out.warmMs = elapsed(started);
    out.coldErrors = cold.structuralErrors.slice(0, 5);
    out.warmErrors = warm.structuralErrors.slice(0, 5);
    out.acquisitionTest = cold.acquisitionTest;
  } else if (mode === "commit") {
    const { commitRewardsEvidenceWrite } = await import("../rewards-evidence-commit.mjs");
    const verdict = request.noop ? null : await testValidator(request);
    const started = process.hrtime.bigint();
    const validate = request.noop ? () => [] : (bytes) => verdict(bytes).structuralErrors;
    try {
      out.result = commitRewardsEvidenceWrite({ repository: request.repository, expectedHead: request.expectedHead, validate,
        authorization: { test: { root: request.root } } });
    } catch (error) {
      out.refused = error.code || "FAILED";
      out.message = String(error.message).slice(0, 600);
    }
    out.ms = elapsed(started);
  } else if (mode === "recover") {
    const { recoverRewardsEvidenceHistory } = await import("../rewards-evidence-history-store.mjs");
    const started = process.hrtime.bigint();
    const artifactPath = path.join(request.repository, CANONICAL);
    const recovered = recoverRewardsEvidenceHistory({ artifactBytes: fs.readFileSync(artifactPath), artifactPath, storePath: path.join(request.repository, STORE) });
    out.ms = elapsed(started);
    out.restored = recovered.restored.length;
    out.error = recovered.error;
  } else {
    const { rewardsEvidenceHistoryClosure } = await import("../rewards-evidence-history-store.mjs");
    const started = process.hrtime.bigint();
    const closure = rewardsEvidenceHistoryClosure({ artifactBytes: fs.readFileSync(path.join(request.repository, CANONICAL)),
      historyStorePaths: [path.join(request.repository, STORE)] });
    out.ms = elapsed(started);
    out.ancestors = closure.ancestors.length;
    out.files = closure.files.length;
    out.error = closure.error;
  }
  out.maxRssMb = process.resourceUsage().maxRSS / 1024;
  out.peakMallocedMb = v8.getHeapStatistics().peak_malloced_memory / 1048576;
  process.stdout.write(JSON.stringify(out) + "\n");
  process.exit(0);
}

const resultsPath = path.resolve(process.argv[2] || path.join(ROOT, ".local-test-logs/s3h-ops/scenario/results.json"));
const REAL_DAYS = Number(process.argv[3] || 20);
const SCALE_TO_DAY = Number(process.argv[4] || 75);
fs.mkdirSync(path.dirname(resultsPath), { recursive: true });
const TMP = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "s3hops-workload-")));
const REPO = path.join(TMP, "repository");
const LEDGER = path.join(TMP, "ledger.jsonl");
const HOOKS = path.join(TMP, "hooks");

const ALLIANT = "Alliant Cashback Visa Signature Credit Card";
const MILEUP = "American Airlines AAdvantage MileUp Card";
const BECU = "BECU Cash Back Credit Card";
const COSTCO_BUSINESS = "Costco Anywhere Visa Business Card by Citi";
const COSTCO = "Costco Anywhere Visa Card by Citi";
const FNBO = "FNBO Evergreen Rewards Visa Card";
const INK = "Ink Business Preferred";
const LLBEAN = "L.L.Bean Mastercard";
const ONEPAY = "OnePay CashRewards World Mastercard";
const PAYPAL = "PayPal Cashback Mastercard";
const PRIME = "Prime Visa";
const SW_PLUS = "Southwest Rapid Rewards Plus";
const SW_PRIORITY = "Southwest Rapid Rewards Priority";
const SYNCHRONY = "Synchrony Premier World Mastercard";
const TMOBILE = "T-Mobile Visa";
/** The ten pilot records (`catalog/option-b-pilot-manifest.json`). T-Mobile's first fetch is a first acquisition, gated by D-C7-4 in operation. */
const PILOT = [MILEUP, BECU, COSTCO_BUSINESS, COSTCO, FNBO, LLBEAN, ONEPAY, PAYPAL, SYNCHRONY, TMOBILE];
/** The 14 D-C7-3 rows. */
const D_C7_3 = [ALLIANT, MILEUP, BECU, COSTCO_BUSINESS, COSTCO, FNBO, INK, LLBEAN, ONEPAY, PAYPAL, PRIME, SW_PLUS, SW_PRIORITY, SYNCHRONY];
/** No retained TEST response: refused offline at the first hop. */
const UNSERVABLE = new Set([INK, PRIME, SW_PLUS, SW_PRIORITY]);
const HOPS = { [COSTCO_BUSINESS]: 2, [COSTCO]: 2, [INK]: 2 };
const capFor = (cards) => cards.reduce((sum, card) => sum + (HOPS[card] || 1), 0) + 4;
/** Planned starts: a refused-at-first-hop card costs one, a served card its hops. */
const plannedStarts = (cards, failing) => cards.reduce((sum, card) => sum + (failing.has(card) || UNSERVABLE.has(card) ? 1 : HOPS[card] || 1), 0);

const { buildRewardsEvidenceTargets } = await import("../catalog-rewards-evidence-audit.mjs");
// Byte-unique scenario catalogs: K0′ is today's catalog plus one newline (the same catalog value), K1′
// carries the prepared L.L.Bean correction. Neither exists in this repository's object store.
const K0_BYTES = Buffer.concat([fs.readFileSync(path.join(ROOT, CATALOG)), Buffer.from("\n")]);
const K0 = JSON.parse(K0_BYTES.toString("utf8"));
const correction = JSON.parse(fs.readFileSync(path.join(ROOT, "catalog/prepared-corrections/llbean-restricted-currency.json"), "utf8"));
const K1 = structuredClone(K0);
K1.REWARDS_CATALOG[correction.cardName].currency = correction.change.to;
const K1_BYTES = Buffer.from(JSON.stringify(K1, null, 2) + "\n");
const urlOf = (catalog, card) => buildRewardsEvidenceTargets(catalog).find((target) => target.cardName === card).sourceUrl;

const git = (...args) => execFileSync("git", args, { cwd: REPO, encoding: "utf8", maxBuffer: 256 << 20 }).trim();
fs.mkdirSync(path.join(REPO, "catalog/evidence"), { recursive: true });
fs.mkdirSync(path.join(REPO, "public/data"), { recursive: true });
fs.mkdirSync(HOOKS);
// The real hook of this repository (C-3): `trestle scan` over the working tree.
fs.writeFileSync(path.join(HOOKS, "pre-commit"), `#!/bin/sh\n"${TRESTLE}" scan\n`, { mode: 0o755 });
git("init", "-q", "-b", "main");
git("config", "user.name", "S3h-ops TEST");
git("config", "user.email", "test@example.invalid");
git("config", "commit.gpgsign", "false");
git("config", "core.hooksPath", HOOKS);
git("config", "gc.auto", "0");
fs.copyFileSync(path.join(ROOT, CANONICAL), path.join(REPO, CANONICAL));
fs.writeFileSync(path.join(REPO, CATALOG), K0_BYTES);
fs.copyFileSync(path.join(ROOT, "catalog/surface-contract.json"), path.join(REPO, "catalog/surface-contract.json"));
git("add", "-A");
git("commit", "-q", "-m", "LEGACY_ROOT and catalog K0′");

const results = { startedAt: new Date().toISOString(), tmp: TMP, realDays: REAL_DAYS, scaleToDay: SCALE_TO_DAY, writes: [], measurements: [], checks: [], failures: [] };
const check = (name, ok, detail = null) => {
  results.checks.push({ name, ok: Boolean(ok), ...(detail === null ? {} : { detail }) });
  if (!ok) results.failures.push(name);
};
const save = () => fs.writeFileSync(resultsPath, JSON.stringify(results, null, 2) + "\n");
const startsOn = () => (fs.existsSync(LEDGER) ? fs.readFileSync(LEDGER, "utf8").split("\n").filter((line) => line.includes('"START"')).length : 0);

function child(args, timeout = 3_600_000) {
  const result = spawnSync(process.execPath, args, { encoding: "utf8", timeout, maxBuffer: 64 << 20 });
  const last = (result.stdout || "").trim().split("\n").at(-1);
  let json = null;
  try { json = result.status === 0 && last ? JSON.parse(last) : null; } catch { json = null; }
  return { status: result.status, signal: result.signal, stderr: (result.stderr || "").slice(-3000), json };
}
let catalogFiles = catalogFilesFromHistory(REPO, path.join(TMP, "catalogs-from-history"));
const refreshCatalogFiles = () => { catalogFiles = catalogFilesFromHistory(REPO, path.join(TMP, "catalogs-from-history")); };
const context = (repository = REPO, files = catalogFiles) => ({ repository, catalogs: files, ledger: LEDGER, root: TMP });
function storeStats(repository = REPO) {
  const store = path.join(repository, STORE);
  if (!fs.existsSync(store)) return { manifests: 0, manifestBytes: 0, entries: 0, entryBytes: 0, totalBytes: 0, largestFileBytes: 0 };
  const sizes = (directory, names) => names.map((name) => fs.statSync(path.join(directory, name)).size);
  const manifests = sizes(store, fs.readdirSync(store).filter((name) => /^[a-f0-9]{64}\.json$/u.test(name)));
  const entries = fs.existsSync(path.join(store, "entries")) ? sizes(path.join(store, "entries"), fs.readdirSync(path.join(store, "entries"))) : [];
  const sum = (list) => list.reduce((total, size) => total + size, 0);
  return { manifests: manifests.length, manifestBytes: sum(manifests), entries: entries.length, entryBytes: sum(entries),
    totalBytes: sum(manifests) + sum(entries), largestFileBytes: Math.max(0, ...manifests, ...entries) };
}
function gitObjects(repository = REPO) {
  const lines = execFileSync("git", ["count-objects", "-v"], { cwd: repository, encoding: "utf8" }).trim().split("\n");
  const value = Object.fromEntries(lines.map((line) => line.split(": ")).map(([key, number]) => [key, Number(number)]));
  return { looseKb: value.size, packKb: value["size-pack"], count: value.count };
}

const { predecessorReferenceFor, putRewardsEvidenceHistoryGeneration, rewardsEvidenceHistoryWriteDurabilityErrors,
  rewardsEvidenceHistoryCommitErrors } = await import("../rewards-evidence-history-store.mjs");
let previousCounts = { retainedHistory: 0, acquisitionAttempts: 0 };
let generation = 0;

function d1Check(label) {
  const canonicalPath = path.join(REPO, CANONICAL);
  const started = process.hrtime.bigint();
  const durability = rewardsEvidenceHistoryWriteDurabilityErrors({ artifactPath: canonicalPath, parentBytes: fs.readFileSync(canonicalPath), storePath: path.join(REPO, STORE) });
  const ms = elapsed(started);
  check(`${label}: D-1 holds before the write`, durability.length === 0, durability.slice(0, 3));
  return Math.round(ms);
}
function commitBetweenRuns(record, { noop = false } = {}) {
  const headBefore = git("rev-parse", "HEAD");
  const committed = child([SELF, "commit", JSON.stringify({ ...context(), expectedHead: headBefore, noop })]);
  record.commitMs = committed.json ? Math.round(committed.json.ms) : null;
  record.commitRssMb = committed.json ? Math.round(committed.json.maxRssMb) : null;
  record.commitOutcome = committed.json?.result?.outcome ?? committed.json?.refused ?? ("STATUS " + committed.status + " " + committed.stderr.slice(-300));
  record.committedFiles = committed.json?.result?.files?.length ?? null;
  check(`G${generation}: committed between runs`, record.commitOutcome === "COMMITTED", committed.json?.message ?? record.commitOutcome);
  check(`G${generation}: the commit's parent is the expected HEAD`, git("rev-parse", "HEAD^") === headBefore);
  const touched = git("diff-tree", "-r", "--name-only", "--no-commit-id", "HEAD^", "HEAD").split("\n");
  check(`G${generation}: the commit touches evidence paths only`, touched.every((file) => file === CANONICAL || file.startsWith(STORE + "/")), touched.slice(0, 3));
}
function refusedOf(record) {
  return [...record.decisions.filter((entry) => entry[1] !== "PROMOTED").map((entry) => entry[0]), ...(record.notAttempted || [])];
}

/** One accounted write (fresh process) on the committed canonical file, its planned outcome asserted, then its commit (fresh process). */
function write({ day, kind, catalog, cards, fail = [], kill = null, expectPromoted }) {
  const canonicalPath = path.join(REPO, CANONICAL);
  const parentBytes = fs.readFileSync(canonicalPath);
  const record = { day, kind, cards: cards.length, fail, d1Ms: d1Check(`day ${day} ${kind}`) };
  const behaviours = Object.fromEntries(fail.map((card) => [urlOf(catalog, card), { status: 503, body: "unavailable" }]));
  if (kill) behaviours[urlOf(catalog, kill)] = { exit: true };
  const startsBefore = startsOn();
  const request = { mode: "run", parent: canonicalPath, out: canonicalPath, ledger: LEDGER, store: path.join(REPO, STORE), label: "s3hops",
    cards, maxStarts: capFor(cards), catalog: path.join(REPO, CATALOG), catalogs: catalogFiles, behaviours };
  const started = Date.now();
  const run = child([DRIVER, JSON.stringify(request)]);
  record.runMs = Date.now() - started;
  record.status = run.status;
  record.startsSpent = startsOn() - startsBefore;
  if (kill) {
    check(`day ${day}: the killed run died after its START`, run.status === 137, run.status);
    check(`day ${day}: the killed run left the canonical file byte-identical`, fs.readFileSync(canonicalPath).equals(parentBytes));
    check(`day ${day}: the killed run's STARTs are counted`, record.startsSpent > 0 && record.startsSpent <= capFor(cards), record.startsSpent);
    results.writes.push(record);
    return null;
  }
  if (run.status !== 0) {
    record.stderr = run.stderr;
    results.writes.push(record);
    check(`day ${day} ${kind}: run succeeded`, false, run.stderr.slice(-1500));
    save();
    throw new Error("run failed on day " + day + ": " + run.stderr.slice(-600));
  }
  generation += 1;
  record.generation = generation;
  record.decisions = run.json.promotionDecisions.map((decision) => [decision.cardName, decision.decision, decision.kind ?? null]);
  record.notAttempted = run.json.notAttempted;
  const refused = refusedOf(record);
  const failing = new Set([...fail]);
  // The planned outcome, exactly: promoted, refused and the start count (C-1).
  check(`G${generation} (${kind}, day ${day}): planned outcome`, record.decisions.filter((entry) => entry[1] === "PROMOTED").length === expectPromoted
    && refused.every((card) => failing.has(card) || UNSERVABLE.has(card)) && record.notAttempted.length === 0,
    { decisions: record.decisions, notAttempted: record.notAttempted });
  check(`G${generation}: planned starts`, record.startsSpent === plannedStarts(cards, failing), [record.startsSpent, plannedStarts(cards, failing)]);
  const childBytes = fs.readFileSync(canonicalPath);
  const artifact = JSON.parse(childBytes.toString("utf8"));
  record.artifactBytes = childBytes.length;
  record.starts = startsOn();
  const counts = { retainedHistory: artifact.retainedHistory.length, acquisitionAttempts: (artifact.acquisitionAttempts || []).length };
  check(`G${generation}: carried history and accounting only grow`, Object.entries(counts).every(([key, value]) => value >= previousCounts[key]), { previousCounts, counts });
  previousCounts = counts;
  check(`G${generation}: references the committed parent's exact bytes`, artifact.predecessorReference?.parentArtifactHash === sha256(parentBytes));
  commitBetweenRuns(record);
  results.writes.push(record);
  save();
  return record;
}

function measure(label, day) {
  const measured = child([SELF, "measure", JSON.stringify(context())]);
  const closure = child([SELF, "closure", JSON.stringify(context())]);
  const entry = { label, day, generation, artifactBytes: fs.statSync(path.join(REPO, CANONICAL)).size, store: storeStats(), git: gitObjects(),
    commits: Number(git("rev-list", "--count", "HEAD")), starts: startsOn(),
    coldMs: measured.json?.coldMs ?? null, warmMs: measured.json?.warmMs ?? null, validationRssMb: measured.json?.maxRssMb ?? null,
    validationHeapMb: measured.json?.heapUsedMb ?? null, closureMs: closure.json?.ms ?? null, closureFiles: closure.json?.files ?? null,
    lastWrite: results.writes.filter((write) => write.generation).at(-1) };
  results.measurements.push(entry);
  check(`${label}: fresh-process validation passes (cold and warm)`, measured.json && measured.json.coldErrors.length === 0 && measured.json.warmErrors.length === 0,
    measured.json ? measured.json.coldErrors : measured.stderr.slice(-800));
  save();
  return entry;
}

// ---------------- REAL phase ----------------
let record = write({ day: 0, kind: "D-C7-3 run 1", catalog: K0, cards: D_C7_3, expectPromoted: 10 });
for (let recovery = 1; recovery <= 2 && refusedOf(record).length > 0; recovery += 1) {
  record = write({ day: 0, kind: `D-C7-3 recovery ${recovery}`, catalog: K0, cards: refusedOf(record), expectPromoted: 0 });
}
measure("after D-C7-3", 0);
const failuresFor = (day) => {
  const fail = [];
  if (day % 3 === 0) fail.push(PILOT[(day / 3) % PILOT.length]);
  if (day % 7 === 0 && !fail.includes(PILOT[(day / 7 + 5) % PILOT.length])) fail.push(PILOT[(day / 7 + 5) % PILOT.length]);
  return fail;
};
const REAL_MEASURE = new Set([5, 10, 15, REAL_DAYS]);
for (let day = 1; day <= REAL_DAYS; day += 1) {
  if (day === 10) {
    // The catalog changes by a committed, non-evidence commit (C-4): HEAD moves; the next commit names the new HEAD.
    fs.writeFileSync(path.join(REPO, CATALOG), K1_BYTES);
    git("add", CATALOG);
    git("commit", "-q", "-m", "catalog K1′ (the prepared L.L.Bean correction)");
    refreshCatalogFiles();
  }
  const catalog = day >= 10 ? K1 : K0;
  const fail = failuresFor(day);
  if (day === 12) write({ day, kind: "refresh (killed)", catalog, cards: PILOT, kill: BECU });
  record = write({ day, kind: "refresh", catalog, cards: PILOT, fail, expectPromoted: PILOT.length - fail.length });
  let refused = refusedOf(record);
  if (refused.length > 0) {
    const again = day % 7 === 0 ? [refused[0]] : [];
    record = write({ day, kind: "recovery 1", catalog, cards: refused, fail: again, expectPromoted: refused.length - again.length });
    refused = refusedOf(record);
    if (refused.length > 0) write({ day, kind: "recovery 2", catalog, cards: refused, expectPromoted: refused.length });
  }
  if (REAL_MEASURE.has(day)) measure(`real day ${day}`, day);
}

const decisionsOf = (predicate) => results.writes.filter((write) => write.generation && predicate(write)).flatMap((write) => write.decisions);
check("day 1: T-Mobile's first acquisition promoted from its retained v5 (G1 reconciled it); the other nine refreshed", (() => {
  const day1 = results.writes.find((write) => write.day === 1 && write.kind === "refresh").decisions;
  return day1.some((entry) => entry[0] === TMOBILE && entry[2] === "RETRY_FROM_RETAINED" && entry[1] === "PROMOTED")
    && day1.filter((entry) => entry[2] === "REFRESH" && entry[1] === "PROMOTED").length === 9;
})());
check("day 10: L.L.Bean re-acquired for its corrected target (RETARGET)", decisionsOf((write) => write.day === 10)
  .some((entry) => entry[0] === LLBEAN && entry[2] === "RETARGET" && entry[1] === "PROMOTED"));
check("real phase: total starts within one TEST ledger (< 300)", startsOn() < 300, startsOn());

// End-of-real-phase checks.
const topBytes = fs.readFileSync(path.join(REPO, CANONICAL));
check("real end: the lineage is committed-clean", rewardsEvidenceHistoryCommitErrors({ artifactBytes: topBytes, storePath: path.join(REPO, STORE) }).length === 0);
check("real end: nothing under catalog/ is uncommitted", git("status", "--porcelain", "--", "catalog") === "");
const { productionEvidenceValidator } = await import("../rewards-evidence-commit.mjs");
const productionVerdict = productionEvidenceValidator(REPO)(topBytes);
check("real end: the production binding refuses TEST evidence", productionVerdict.includes("ACQUISITION_TEST_EVIDENCE"), productionVerdict.slice(0, 3));

function recoveries(label) {
  const out = {};
  const manifests = fs.readdirSync(path.join(REPO, STORE)).filter((name) => /^[a-f0-9]{64}\.json$/u.test(name));
  fs.rmSync(path.join(REPO, STORE, manifests[Math.floor(manifests.length / 2)]));
  const single = child([SELF, "recover", JSON.stringify({ repository: REPO })]);
  out.single = single.json ?? { stderr: single.stderr };
  check(`${label} recovery: one lost file restored from HEAD`, single.json?.error === null && single.json.restored === 1, single.json);
  check(`${label} recovery: the restored store equals HEAD`, git("status", "--porcelain", "--", "catalog") === "");
  fs.rmSync(path.join(REPO, STORE), { recursive: true, force: true });
  let started = process.hrtime.bigint();
  git("restore", "--source=HEAD", "--", STORE);
  out.wholeByGitRestoreMs = Math.round(elapsed(started));
  check(`${label} recovery: the whole working store restored by git from HEAD`, git("status", "--porcelain", "--", "catalog") === "");
  fs.rmSync(path.join(REPO, STORE), { recursive: true, force: true });
  started = process.hrtime.bigint();
  const whole = child([SELF, "recover", JSON.stringify({ repository: REPO })], 1_800_000);
  out.wholeByLibrary = whole.json ?? { status: whole.status, signal: whole.signal, wallMs: Math.round(elapsed(started)), stderr: whole.stderr.slice(-300) };
  check(`${label} recovery: the whole working store restored by recoverRewardsEvidenceHistory`, whole.json?.error === null, out.wholeByLibrary);
  const clean = git("status", "--porcelain", "--", "catalog") === "";
  check(`${label} recovery: the library-recovered store equals HEAD`, clean);
  if (!clean) git("restore", "--source=HEAD", "--", STORE);
  return out;
}
results.recoveryReal = recoveries("real");
measure("real end (after recoveries)", REAL_DAYS);

// Transfer (C-4): a clone; its catalog map built only from the clone's own history; cold validation;
// one more write and commit there. Negative: a copy whose history lacks K0′ refuses.
{
  const cloneRoot = path.join(TMP, "transfer");
  const clone = path.join(cloneRoot, "clone");
  fs.mkdirSync(cloneRoot);
  const started = process.hrtime.bigint();
  execFileSync("git", ["clone", "-q", "--no-local", REPO, clone]);
  const cloneMs = elapsed(started);
  for (const [key, value] of [["user.name", "S3h-ops TEST"], ["user.email", "test@example.invalid"], ["core.hooksPath", HOOKS], ["commit.gpgsign", "false"]]) {
    execFileSync("git", ["config", key, value], { cwd: clone });
  }
  const cloneCatalogs = catalogFilesFromHistory(clone, path.join(cloneRoot, "catalogs-from-clone-history"));
  check("transfer: the clone's own history carries both scenario catalogs", cloneCatalogs.length === 2
    && cloneCatalogs.some((file) => file.endsWith(sha256(K0_BYTES) + ".json")) && cloneCatalogs.some((file) => file.endsWith(sha256(K1_BYTES) + ".json")));
  const transferred = child([SELF, "measure", JSON.stringify(context(clone, cloneCatalogs))]);
  check("transfer: cold validation in the clone (map from its own history)", transferred.json?.coldErrors.length === 0, transferred.json?.coldErrors ?? transferred.stderr.slice(-400));
  const cloneCanonical = path.join(clone, CANONICAL);
  const further = child([DRIVER, JSON.stringify({ mode: "run", parent: cloneCanonical, out: cloneCanonical, ledger: LEDGER, store: path.join(clone, STORE),
    label: "s3hops", cards: [PAYPAL], maxStarts: capFor([PAYPAL]), catalog: path.join(clone, CATALOG), catalogs: cloneCatalogs, behaviours: {} })]);
  check("transfer: a further write in the clone", further.status === 0, further.stderr.slice(-400));
  const cloneHead = execFileSync("git", ["rev-parse", "HEAD"], { cwd: clone, encoding: "utf8" }).trim();
  const furtherCommit = child([SELF, "commit", JSON.stringify({ ...context(clone, cloneCatalogs), expectedHead: cloneHead })]);
  check("transfer: committed in the clone", furtherCommit.json?.result?.outcome === "COMMITTED", furtherCommit.json?.message ?? furtherCommit.stderr.slice(-400));
  const furtherValid = child([SELF, "measure", JSON.stringify(context(clone, cloneCatalogs))]);
  check("transfer: the further generation validates", furtherValid.json?.coldErrors.length === 0, furtherValid.json?.coldErrors);
  // Negative: the same top generation and store in a repository whose history holds only K1′.
  const squashed = path.join(cloneRoot, "squashed");
  fs.mkdirSync(path.join(squashed, "catalog/evidence"), { recursive: true });
  fs.mkdirSync(path.join(squashed, "public/data"), { recursive: true });
  fs.copyFileSync(path.join(REPO, CANONICAL), path.join(squashed, CANONICAL));
  fs.cpSync(path.join(REPO, STORE), path.join(squashed, STORE), { recursive: true });
  fs.writeFileSync(path.join(squashed, CATALOG), K1_BYTES);
  for (const args of [["init", "-q", "-b", "main"], ["config", "user.name", "T"], ["config", "user.email", "t@example.invalid"], ["add", "-A"],
    ["-c", "core.hooksPath=/dev/null", "commit", "-q", "-m", "squashed"]]) execFileSync("git", args, { cwd: squashed });
  const squashedCatalogs = catalogFilesFromHistory(squashed, path.join(cloneRoot, "catalogs-from-squashed-history"));
  const negative = child([SELF, "measure", JSON.stringify(context(squashed, squashedCatalogs))]);
  check("transfer negative: a copy whose history lacks K0′ refuses, for the missing target context",
    negative.json && negative.json.coldErrors.some((error) => /TARGET_CONTEXT_UNAVAILABLE|targetContext cannot be resolved/u.test(error)), negative.json?.coldErrors?.slice(0, 2));
  results.transfer = { cloneMs: Math.round(cloneMs), coldMs: transferred.json?.coldMs ?? null, cloneGit: gitObjects(clone),
    negativeErrors: negative.json?.coldErrors?.slice(0, 2) ?? null };
}

// Real-repository commit timing (C-3b): a shared clone of this repository at HEAD, the real hook, the
// first generation (Run 1 over LEGACY_ROOT) and its closure written there, committed by the tool.
{
  const realRoot = path.join(TMP, "real-repository");
  const clone = path.join(realRoot, "clone");
  fs.mkdirSync(realRoot);
  execFileSync("git", ["clone", "-q", "--shared", "--no-checkout", ROOT, clone]);
  execFileSync("git", ["checkout", "-q", "--detach", execFileSync("git", ["rev-parse", "HEAD"], { cwd: ROOT, encoding: "utf8" }).trim()], { cwd: clone });
  for (const [key, value] of [["user.name", "S3h-ops TEST"], ["user.email", "test@example.invalid"], ["core.hooksPath", HOOKS], ["commit.gpgsign", "false"]]) {
    execFileSync("git", ["config", key, value], { cwd: clone });
  }
  let started = process.hrtime.bigint();
  const hook = spawnSync(TRESTLE, ["scan"], { cwd: clone, encoding: "utf8" });
  results.realRepositoryHook = { ms: Math.round(elapsed(started)), status: hook.status, tail: (hook.stderr || hook.stdout || "").slice(-300) };
  // Replay the first generation's write there: the parent's put, then the canonical file.
  const firstCommit = git("rev-list", "--reverse", "HEAD").split("\n")[1];
  const g1 = execFileSync("git", ["show", `${firstCommit}:${CANONICAL}`], { cwd: REPO, maxBuffer: 256 << 20 });
  const legacy = fs.readFileSync(path.join(clone, CANONICAL));
  check("real repository: the clone's canonical file is LEGACY_ROOT (G1's parent)", JSON.parse(g1).predecessorReference.parentArtifactHash === sha256(legacy));
  putRewardsEvidenceHistoryGeneration(path.join(clone, STORE), legacy);
  fs.writeFileSync(path.join(clone, CANONICAL), g1);
  const expectedHead = execFileSync("git", ["rev-parse", "HEAD"], { cwd: clone, encoding: "utf8" }).trim();
  started = process.hrtime.bigint();
  const committed = child([SELF, "commit", JSON.stringify({ repository: clone, root: realRoot, expectedHead, noop: true, catalogs: [], ledger: LEDGER })]);
  results.realRepositoryCommit = { wallMs: Math.round(elapsed(started)), outcome: committed.json?.result?.outcome ?? committed.json?.refused ?? committed.stderr.slice(-300),
    toolMs: committed.json?.ms ?? null, files: committed.json?.result?.files?.length ?? null, message: committed.json?.message ?? null };
  check("real repository: the first evidence commit through the real hook", committed.json?.result?.outcome === "COMMITTED", results.realRepositoryCommit);
}
save();

// ---------------- SCALE phase (store level; LABELLED; not semantically valid) ----------------
// The real per-card growth of a refresh without failures (review r2 M-1): the reference the synthetic
// generations must reproduce within ±25 %.
const generated = results.writes.filter((write) => write.generation);
const refreshGrowth = generated.map((write, index) => ({ write, previous: generated[index - 1] }))
  .filter(({ write, previous }) => previous && write.kind === "refresh" && write.fail.length === 0 && write.day >= 2)
  .map(({ write, previous }) => (write.artifactBytes - previous.artifactBytes) / write.cards);
results.realPerCard = { refreshBytesPerCard: refreshGrowth.reduce((sum, value) => sum + value, 0) / refreshGrowth.length, samples: refreshGrowth.length };
let syntheticSerial = 0;
/**
 * One store-level generation shaped like a real refresh: for each fetched card its current observation
 * is archived as a REPLACED_BY_NEW_OBSERVATION wrapper (the real wrapper shape) and replaced by a new
 * observation; each failed card leaves one acquisition attempt, as a refused fetch does.
 */
function syntheticWrite(day, kind, cards, failed = []) {
  const canonicalPath = path.join(REPO, CANONICAL);
  const parentBytes = fs.readFileSync(canonicalPath);
  const record = { day, kind, synthetic: true, cards: cards.length, fail: failed, d1Ms: d1Check(`scale day ${day} ${kind}`) };
  const started = process.hrtime.bigint();
  const artifact = JSON.parse(parentBytes.toString("utf8"));
  const archivedAt = new Date().toISOString();
  const template = artifact.retainedHistory.findLast((wrapper) => wrapper.disposition === "REPLACED_BY_NEW_OBSERVATION");
  const retainedBefore = artifact.retainedHistory.length;
  for (const card of cards) {
    syntheticSerial += 1;
    const index = artifact.observations.findIndex((observation) => observation.cardName === card);
    const current = artifact.observations[index];
    artifact.retainedHistory.push({ ...structuredClone(template), archivedAt, parentArtifactHash: sha256(parentBytes),
      parentObservationHash: sha256(Buffer.from(JSON.stringify(current))), observation: structuredClone(current) });
    artifact.observations[index] = { ...structuredClone(current), observedAt: archivedAt, syntheticGeneration: syntheticSerial };
  }
  for (const card of failed) {
    const current = artifact.observations.find((observation) => observation.cardName === card);
    (artifact.acquisitionAttempts ||= []).push({ schemaVersion: 1, cardName: card, reason: "PROMOTION_FETCH_NOT_OK", archivedAt, observation: structuredClone(current) });
  }
  artifact.generatedAt = archivedAt;
  artifact.predecessorReference = predecessorReferenceFor(parentBytes);
  putRewardsEvidenceHistoryGeneration(path.join(REPO, STORE), parentBytes);
  const childBytes = Buffer.from(JSON.stringify(artifact, null, 2) + "\n");
  fs.writeFileSync(canonicalPath, childBytes);
  record.buildMs = Math.round(elapsed(started));
  generation += 1;
  record.generation = generation;
  record.artifactBytes = childBytes.length;
  check(`G${generation} (scale): one retained wrapper per fetched card`, artifact.retainedHistory.length - retainedBefore === cards.length);
  if (kind === "refresh" && failed.length === 0 && cards.length > 0) {
    const perCard = (childBytes.length - parentBytes.length) / cards.length;
    record.bytesPerCard = Math.round(perCard);
    check(`G${generation} (scale): growth per card within ±25 % of the real refresh rate`,
      Math.abs(perCard - results.realPerCard.refreshBytesPerCard) <= 0.25 * results.realPerCard.refreshBytesPerCard,
      [Math.round(perCard), Math.round(results.realPerCard.refreshBytesPerCard)]);
  }
  commitBetweenRuns(record, { noop: true });
  results.writes.push(record);
  return record;
}
const SCALE_MEASURE = new Set([30, 45, 60, SCALE_TO_DAY]);
for (let day = REAL_DAYS + 1; day <= SCALE_TO_DAY; day += 1) {
  const fail = failuresFor(day);
  syntheticWrite(day, "refresh", PILOT.filter((card) => !fail.includes(card)), fail);
  if (fail.length > 0) {
    syntheticWrite(day, "recovery 1", day % 7 === 0 ? fail.slice(1) : fail, day % 7 === 0 ? [fail[0]] : []);
    if (day % 7 === 0) syntheticWrite(day, "recovery 2", [fail[0]]);
  }
  if (SCALE_MEASURE.has(day)) {
    const closure = child([SELF, "closure", JSON.stringify(context())]);
    const entry = { label: `scale day ${day}`, day, generation, synthetic: true, artifactBytes: fs.statSync(path.join(REPO, CANONICAL)).size, store: storeStats(),
      git: gitObjects(), commits: Number(git("rev-list", "--count", "HEAD")), closureMs: closure.json?.ms ?? null, closureRssMb: closure.json?.maxRssMb ?? null,
      closureFiles: closure.json?.files ?? null, closureError: closure.json?.error ?? closure.stderr.slice(-200), lastWrite: results.writes.at(-1) };
    check(`scale day ${day}: the closure resolves`, closure.json?.error === null, entry.closureError);
    results.measurements.push(entry);
    save();
  }
}
const scaleTopBytes = fs.readFileSync(path.join(REPO, CANONICAL));
check("scale end: the lineage is committed-clean", rewardsEvidenceHistoryCommitErrors({ artifactBytes: scaleTopBytes, storePath: path.join(REPO, STORE) }).length === 0);
results.recoveryScale = recoveries("scale");
{
  const cloneRoot = path.join(TMP, "transfer-scale");
  fs.mkdirSync(cloneRoot);
  const started = process.hrtime.bigint();
  execFileSync("git", ["clone", "-q", "--no-local", REPO, path.join(cloneRoot, "clone")]);
  results.cloneScale = { ms: Math.round(elapsed(started)), git: gitObjects(path.join(cloneRoot, "clone")) };
}
const gcStarted = process.hrtime.bigint();
const beforeGc = gitObjects();
git("gc", "-q");
results.gc = { ms: Math.round(elapsed(gcStarted)), before: beforeGc, after: gitObjects() };

// ---------------- Projections (fitted EXTRAPOLATIONS) ----------------
function quadraticFit(points) {
  // Least squares y = a + b x + c x² (normal equations, 3×3, Cramer's rule).
  const s = (f) => points.reduce((sum, [x, y]) => sum + f(x, y), 0);
  const m = [[points.length, s((x) => x), s((x) => x * x)], [s((x) => x), s((x) => x * x), s((x) => x ** 3)], [s((x) => x * x), s((x) => x ** 3), s((x) => x ** 4)]];
  const v = [s((x, y) => y), s((x, y) => x * y), s((x, y) => x * x * y)];
  const det = (a) => a[0][0] * (a[1][1] * a[2][2] - a[1][2] * a[2][1]) - a[0][1] * (a[1][0] * a[2][2] - a[1][2] * a[2][0]) + a[0][2] * (a[1][0] * a[2][1] - a[1][1] * a[2][0]);
  const d = det(m);
  const replace = (column) => m.map((row, index) => row.map((value, j) => (j === column ? v[index] : value)));
  const [a, b, c] = [0, 1, 2].map((column) => det(replace(column)) / d);
  return { a, b, c, at: (x) => a + b * x + c * x * x };
}
function runway(points, limit, { horizon = 3650 } = {}) {
  if (points.length < 4) return { insufficientPoints: points.length };
  const fit = quadraticFit(points);
  const [lastX, lastY] = points.at(-1);
  const [prevX, prevY] = points.at(-2);
  const slope = (lastY - prevY) / (lastX - prevX);
  const worse = (x) => Math.max(fit.at(x), lastY + slope * (x - lastX));
  let limitDay = null;
  let halfDay = null;
  for (let x = 0; x <= horizon; x += 1) {
    if (halfDay === null && worse(x) >= limit / 2) halfDay = x;
    if (limitDay === null && worse(x) >= limit) { limitDay = x; break; }
  }
  return { points: points.length, fit: { a: fit.a, b: fit.b, c: fit.c }, lastIntervalSlope: slope, at75: worse(75), at180: worse(180), at365: worse(365),
    halfLimitDay: halfDay, limitDay, limit };
}
const pointsOf = (key) => results.measurements.filter((entry) => !entry.label.includes("after recoveries") && entry[key] !== null && entry[key] !== undefined)
  .map((entry) => [entry.day, entry[key]]);
for (const entry of results.measurements) {
  entry.artifactMb = entry.artifactBytes / 1e6;
  entry.storeMb = entry.store.totalBytes / 1e6;
  entry.largestMb = entry.store.largestFileBytes / 1e6;
  entry.gitMb = (entry.git.looseKb + entry.git.packKb) / 1024;
  entry.closureS = entry.closureMs === null ? null : entry.closureMs / 1e3;
  // L5 is a real cycle (write + D-1 + commit); scale points have no real write, so they carry none (review r2 M-3).
  entry.cycleS = !entry.synthetic && entry.lastWrite?.commitMs != null && entry.lastWrite?.d1Ms != null && entry.lastWrite?.runMs != null
    ? (entry.lastWrite.commitMs + entry.lastWrite.d1Ms + entry.lastWrite.runMs) / 1e3 : null;
  entry.commitS = entry.lastWrite?.commitMs != null ? entry.lastWrite.commitMs / 1e3 : null;
  entry.d1S = entry.lastWrite?.d1Ms != null ? entry.lastWrite.d1Ms / 1e3 : null;
}
// Semantic validation beyond the real phase: per MB of summed generation sizes (the reviewed model),
// the summed sizes taken from the measured (real, then scale-phase) artifact sizes.
const sizes = [fs.statSync(path.join(ROOT, CANONICAL)).size, ...results.writes.filter((write) => write.generation).map((write) => write.artifactBytes)];
const summedMbAt = (day) => sizes.slice(0, results.writes.filter((write) => write.generation && write.day <= day).length + 1).reduce((sum, bytes) => sum + bytes, 0) / 1e6;
const realValidation = results.measurements.filter((entry) => entry.coldMs !== null && entry.coldMs !== undefined && !entry.label.includes("after recoveries"));
const lastReal = realValidation.at(-1);
const msPerSummedMb = { cold: lastReal.coldMs / summedMbAt(lastReal.day), warm: lastReal.warmMs / summedMbAt(lastReal.day) };
const coldPoints = [...realValidation.map((entry) => [entry.day, entry.coldMs / 1e3]),
  ...results.measurements.filter((entry) => entry.synthetic).map((entry) => [entry.day, msPerSummedMb.cold * summedMbAt(entry.day) / 1e3])];
results.projections = {
  label: "EXTRAPOLATIONS: quadratic least squares and the last-interval slope, the worse of the two; day 0 = D-C7-3 Run 1; points after day "
    + REAL_DAYS + " are store-level (scale phase); cold validation after day " + REAL_DAYS + " is modelled per MB of summed generation sizes",
  msPerSummedMb,
  L1_artifactMb: runway(pointsOf("artifactMb"), 25),
  L2_largestFileMb: runway(pointsOf("largestMb"), 25),
  L3_coldValidationS: runway(coldPoints, 60),
  L3_warmValidationS: runway(realValidation.map((entry) => [entry.day, entry.warmMs / 1e3]), 30),
  L5_cycleS_writeD1Commit_realPointsOnly: runway(pointsOf("cycleS"), 300),
  L5_commitS_component: runway(pointsOf("commitS"), 300),
  L5_d1S_component: runway(pointsOf("d1S"), 300),
  L4_validationRssMb: runway(pointsOf("validationRssMb"), 2048),
  L7_wholeStoreRecoveryByLibrary: { real: results.recoveryReal?.wholeByLibrary?.ms ?? null, scale: results.recoveryScale?.wholeByLibrary?.ms ?? null,
    days: [REAL_DAYS, SCALE_TO_DAY], lastIntervalSlopeMsPerDay: results.recoveryReal?.wholeByLibrary?.ms && results.recoveryScale?.wholeByLibrary?.ms
      ? (results.recoveryScale.wholeByLibrary.ms - results.recoveryReal.wholeByLibrary.ms) / (SCALE_TO_DAY - REAL_DAYS) : null, limitMs: 60_000 },
  L6_storeMb: runway(pointsOf("storeMb"), 250),
  L6_gitMbBeforeGc: runway(pointsOf("gitMb"), 250),
  closureS: runway(pointsOf("closureS"), 60),
};
// The practical limits (contract A.3) are part of `passed` (review r2 L-9).
for (const entry of results.measurements) {
  check(`${entry.label}: L1 canonical artifact ≤ 25 MB`, entry.artifactMb <= 25, entry.artifactMb);
  check(`${entry.label}: L2 largest store file ≤ 25 MB`, entry.largestMb <= 25, entry.largestMb);
  check(`${entry.label}: L6 working-tree store ≤ 250 MB`, entry.storeMb <= 250, entry.storeMb);
  if (entry.coldMs != null) check(`${entry.label}: L3 cold ≤ 60 s, warm ≤ 30 s`, entry.coldMs <= 60_000 && entry.warmMs <= 30_000, [entry.coldMs, entry.warmMs]);
  if (entry.validationRssMb != null) check(`${entry.label}: L4 peak RSS ≤ 2 GB`, entry.validationRssMb <= 2048, entry.validationRssMb);
  if (entry.cycleS != null) check(`${entry.label}: L5 cycle ≤ 300 s`, entry.cycleS <= 300, entry.cycleS);
}
for (const [label, recovery] of [["real", results.recoveryReal], ["scale", results.recoveryScale]]) {
  check(`${label}: L7 whole-store recovery ≤ 60 s (library and git)`, recovery?.wholeByLibrary?.ms <= 60_000 && recovery?.wholeByGitRestoreMs <= 60_000,
    [recovery?.wholeByLibrary?.ms, recovery?.wholeByGitRestoreMs]);
}
check("L7 transfer clone ≤ 60 s", results.transfer?.cloneMs <= 60_000 && results.cloneScale?.ms <= 60_000, [results.transfer?.cloneMs, results.cloneScale?.ms]);
check("L6 packed repository growth ≤ 250 MB", results.gc.after.packKb / 1024 <= 250, results.gc.after.packKb / 1024);
results.finishedAt = new Date().toISOString();
results.passed = results.failures.length === 0;
save();
process.stdout.write(JSON.stringify({ passed: results.passed, failures: results.failures.slice(0, 20), generations: generation, starts: startsOn(),
  measurements: results.measurements.map((entry) => ({ label: entry.label, gen: entry.generation, artifactMb: entry.artifactMb, storeMb: entry.storeMb,
    gitMb: entry.gitMb, coldS: entry.coldMs ? entry.coldMs / 1e3 : null, closureS: entry.closureS, cycleS: entry.cycleS })) }, null, 2) + "\n");
process.exit(results.passed ? 0 : 1);
