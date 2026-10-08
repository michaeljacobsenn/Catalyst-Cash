// S3g (H1, PQ2): accounted evidence history survives legitimate catalog changes.
//
// Each generation records the exact catalog bytes it was written against (content-addressed). Its
// history is judged against that catalog; qualification is judged against today's. Every write runs
// in its own `node` process through the test-only driver, and every verification in another, with a
// disposable TEST ledger shared across all runs so accounting only ever grows. K0 pins the historical
// catalog and authentic v5 parent; K1 adds the prepared L.L.Bean correction; K2 also moves BECU's source URL.

import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { readAcquisitionLedger } from "./acquisition-grant-ledger.mjs";
import { buildRewardsEvidenceTargets, rewardsEvidenceAuditOperations, runRewardsEvidenceAudit } from "./catalog-rewards-evidence-audit.mjs";
import { runRewardsEvidenceAuditConstruction as runConstructionWithStore } from "./rewards-evidence-audit-run.mjs";
import { canonicalRewardsEvidenceHistoryHash, currentRewardsParserExecution, resolveGovernedRewardsEvidencePolicy } from "./rewards-evidence-reconciliation.mjs";
import { validateReconciledRewardsEvidenceHistory as validateHistoryWithStores } from "./rewards-evidence-reconciliation-validation.mjs";
import { gitBlobId, historicalTargetContext, resolveTargetContextBytes, targetContextFor } from "./rewards-evidence-target-context.mjs";
import { installTransport } from "./test-fixtures/rewards-accounted-transport.mjs";

import { seedRewardsHistoryFixture, historicalV5PromotionFixture } from './test-helpers/rewards-history-fixture.mjs';

const HISTORICAL_V5_FIXTURE = historicalV5PromotionFixture();
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DRIVER = path.join(ROOT, "scripts/test-fixtures/rewards-accounted-run-driver.mjs");
const V6 = "rewards-semantic-evidence-v6";
const BECU = "BECU Cash Back Credit Card";
const LLBEAN = "L.L.Bean Mastercard";
const PAYPAL = "PayPal Cashback Mastercard";
const SYNCHRONY = "Synchrony Premier World Mastercard";
const NEW_BECU_URL = "https://www.becu.org/everyday-banking/credit-card/cash-back-credit-card";

const K0_BYTES = HISTORICAL_V5_FIXTURE.catalogBytes;
const K0 = JSON.parse(K0_BYTES.toString("utf8"));
const correction = JSON.parse(fs.readFileSync(path.join(ROOT, "catalog/prepared-corrections/llbean-restricted-currency.json"), "utf8"));
const K1 = structuredClone(K0);
K1.REWARDS_CATALOG[correction.cardName].currency = correction.change.to;
const K1_BYTES = Buffer.from(JSON.stringify(K1, null, 2) + "\n");
const K2 = structuredClone(K1);
K2.REWARDS_CATALOG[BECU].source = NEW_BECU_URL;
const K2_BYTES = Buffer.from(JSON.stringify(K2, null, 2) + "\n");
const targetsOf = (catalog) => buildRewardsEvidenceTargets(catalog).map((target) => ({ ...target, algorithmVersion: V6 }));
const urlIn = (catalog, cardName) => targetsOf(catalog).find((target) => target.cardName === cardName).sourceUrl;

const TMP = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "s3g-target-context-")));

// S3h: every generation in this suite resolves its predecessors from one TEST history store, and
// every write publishes its parent there first.
const STORE = path.join(TMP, "history");
seedRewardsHistoryFixture(HISTORICAL_V5_FIXTURE.parentBytes, STORE);
function runRewardsEvidenceAuditConstruction(args) {
  return runConstructionWithStore({ ...args, options: { historyStore: STORE, ...args.options } });
}
function validateReconciledRewardsEvidenceHistory(input) {
  return validateHistoryWithStores({ historyStorePaths: [STORE], ...input });
}
afterAll(() => fs.rmSync(TMP, { recursive: true, force: true }));
const file = (name) => path.join(TMP, name);
fs.writeFileSync(file("k0.json"), K0_BYTES);
fs.writeFileSync(file("k1.json"), K1_BYTES);
fs.writeFileSync(file("k2.json"), K2_BYTES);
const ledger = file("ledger.jsonl");
const startsOn = () => (fs.existsSync(ledger) ? readAcquisitionLedger(ledger).records.filter((record) => record.type === "START").length : 0);
const read = (name) => JSON.parse(fs.readFileSync(file(name), "utf8"));
const current = (artifact, cardName) => artifact.observations.find((observation) => observation.cardName === cardName);
const retainedFor = (artifact, cardName) => artifact.retainedHistory.filter((entry) => entry.observation.cardName === cardName);
const catalogs = [file("k0.json"), file("k1.json"), file("k2.json")];

function driver(request) {
  const result = spawnSync(process.execPath, [DRIVER, JSON.stringify({ store: STORE, ...request })], { encoding: "utf8", timeout: 180_000 });
  const last = result.stdout.trim().split("\n").at(-1);
  return { status: result.status, stderr: result.stderr, json: result.status === 0 && last ? JSON.parse(last) : null };
}
const run = (parent, out, catalogName, cards, extra = {}) => driver({ mode: "run", parent: file(parent), out: file(out), ledger, label: "s3g",
  cards, maxStarts: 5 * cards.length, catalog: file(catalogName), catalogs, ...extra });
const verify = (artifact, catalogName, extra = {}) => driver({ mode: "verify", artifact: file(artifact), ledger, catalog: file(catalogName),
  catalogs, ...extra }).json;
const debtCards = (verification) => new Set(verification.promotedDebt.map((entry) => entry.cardName));
const debtOf = (verification, cardName) => verification.promotedDebt.find((entry) => entry.cardName === cardName)?.debt ?? null;

describe("S3g lifecycle across a catalog change and a source-URL change (fresh processes)", () => {
  const runs = {};
  const starts = {};
  beforeAll(() => {
    fs.writeFileSync(file("root.json"), HISTORICAL_V5_FIXTURE.parentBytes);
    // A (K0): BECU, L.L.Bean and PayPal promote; Synchrony answers 503.
    runs.A = run("root.json", "a.json", "k0.json", [BECU, LLBEAN, PAYPAL, SYNCHRONY],
      { behaviours: { [urlIn(K0, SYNCHRONY)]: { status: 503, body: "unavailable" } } });
    starts.A = startsOn();
    // B (K1, the L.L.Bean correction adopted): Synchrony is retried.
    runs.B = run("a.json", "b.json", "k1.json", [SYNCHRONY]);
    starts.B = startsOn();
    // C (K1): L.L.Bean re-acquired for its corrected target.
    runs.C = run("b.json", "c.json", "k1.json", [LLBEAN]);
    starts.C = startsOn();
    // D (K2, BECU's source moved): BECU re-acquired at the new URL.
    runs.D = run("c.json", "d.json", "k2.json", [BECU], { behaviours: { [NEW_BECU_URL]: { alias: urlIn(K0, BECU) } } });
    starts.D = startsOn();
  }, 300_000);

  it("A: each generation records the exact catalog it was written against", () => {
    expect(runs.A.status).toBe(0);
    expect(runs.A.json.promotionDecisions.filter((decision) => decision.decision === "PROMOTED").map((decision) => decision.cardName).sort())
      .toEqual([BECU, LLBEAN, PAYPAL].sort());
    expect(read("a.json").targetContext).toEqual(targetContextFor(K0_BYTES));
    expect(verify("a.json", "k0.json")).toMatchObject({ structuralErrors: [], targetContextVerified: true, catalogChangedSinceGeneration: false });
  });

  it("G2/G3: under the corrected catalog, A stays structurally valid; only L.L.Bean stops qualifying", () => {
    const underK1 = verify("a.json", "k1.json");
    expect(underK1).toMatchObject({ structuralErrors: [], targetContextVerified: true, catalogChangedSinceGeneration: true });
    expect(debtOf(underK1, LLBEAN)).toContain("observation does not match current source, row, policy, algorithm, and claim roster");
    expect(debtCards(underK1).has(BECU)).toBe(false);
    expect(debtCards(underK1).has(PAYPAL)).toBe(false);
  });

  it("G1/B: the next generation under K1 carries unrelated rows byte-identical and retains L.L.Bean's old evidence", () => {
    expect(runs.B.status).toBe(0);
    expect(runs.B.json.promotionDecisions).toEqual([expect.objectContaining({ cardName: SYNCHRONY, decision: "PROMOTED", kind: "RETRY_FROM_RETAINED" })]);
    const [a, b] = [read("a.json"), read("b.json")];
    expect(b.targetContext).toEqual(targetContextFor(K1_BYTES));
    expect(current(b, BECU)).toEqual(current(a, BECU));
    expect(current(b, PAYPAL)).toEqual(current(a, PAYPAL));
    expect(current(b, LLBEAN)).toBeUndefined();
    expect(retainedFor(b, LLBEAN).find((entry) => entry.observation.acquisition?.attemptId === current(a, LLBEAN).acquisition.attemptId))
      .toMatchObject({ disposition: "SEMANTIC_SUCCESSOR_REQUIRED" });
    const underK1 = verify("b.json", "k1.json");
    expect(underK1.structuralErrors).toEqual([]);
    expect(debtOf(underK1, LLBEAN)).toContain("missing observation");
  });

  it("G6/C: fresh TEST evidence re-acquires L.L.Bean for its corrected target only; the old evidence stays history", () => {
    expect(runs.C.json.promotionDecisions).toEqual([expect.objectContaining({ cardName: LLBEAN, decision: "PROMOTED", kind: "RETARGET_FROM_RETAINED" })]);
    const [a, c] = [read("a.json"), read("c.json")];
    const renewed = current(c, LLBEAN);
    const corrected = targetsOf(K1).find((target) => target.cardName === LLBEAN);
    expect([renewed.rowFactHash, renewed.claimSetHash]).toEqual([corrected.rowFactHash, corrected.claimSetHash]);
    expect(Date.parse(renewed.observedAt)).toBeGreaterThan(Date.parse(current(a, LLBEAN).observedAt));
    expect(c.retainedResolutions.find((entry) => entry.cardName === LLBEAN).attemptId).toBe(renewed.acquisition.attemptId);
    expect(retainedFor(c, LLBEAN).some((entry) => entry.observation.acquisition?.attemptId === current(a, LLBEAN).acquisition.attemptId)).toBe(true);
    const underK1 = verify("c.json", "k1.json");
    expect(underK1.structuralErrors).toEqual([]);
    expect(debtCards(underK1).has(LLBEAN)).toBe(false);
    // The corrected evidence does not qualify for the old target.
    expect(debtOf(verify("c.json", "k0.json"), LLBEAN)).toContain("observation does not match current source, row, policy, algorithm, and claim roster");
  });

  it("G8/D (PQ2): a moved source URL is a new target: fetched at the new URL only, the old URL stays in history", () => {
    expect(runs.D.status).toBe(0);
    expect(runs.D.json.promotionDecisions).toEqual([expect.objectContaining({ cardName: BECU, decision: "PROMOTED", kind: "RETARGET" })]);
    expect(runs.D.json.transportUrls).toEqual([NEW_BECU_URL]);
    const [c, d] = [read("c.json"), read("d.json")];
    expect(current(d, BECU).sourceUrl).toBe(NEW_BECU_URL);
    const old = retainedFor(d, BECU).find((entry) => entry.observation.acquisition?.attemptId === current(c, BECU).acquisition.attemptId);
    expect(old).toMatchObject({ disposition: "REPLACED_BY_NEW_OBSERVATION", observation: { sourceUrl: urlIn(K0, BECU) } });
    expect(Date.parse(current(d, BECU).observedAt)).toBeGreaterThan(Date.parse(current(c, BECU).observedAt));
    const underK2 = verify("d.json", "k2.json");
    expect(underK2.structuralErrors).toEqual([]);
    expect(debtCards(underK2).has(BECU)).toBe(false);
    expect(current(d, PAYPAL)).toEqual(current(c, PAYPAL));
  });

  it("accounting only grows across every run and catalog change", () => {
    expect([starts.A, starts.B, starts.C, starts.D]).toEqual([4, 5, 6, 7]);
    expect(new Set(readAcquisitionLedger(ledger).records.map((record) => record.campaign)).size).toBe(4);
  });

  it("C1: a changed promoted current is re-acquired in the same run (RETARGET); the old one is retained as replaced", () => {
    const direct = run("a.json", "a-retarget.json", "k1.json", [LLBEAN]);
    expect(direct.json.promotionDecisions).toEqual([expect.objectContaining({ cardName: LLBEAN, decision: "PROMOTED", kind: "RETARGET" })]);
    const retargeted = read("a-retarget.json");
    // The v6 current promoted in A is the one replaced here (A's own v5 predecessor was replaced in A).
    const replaced = retainedFor(retargeted, LLBEAN).find((entry) => entry.disposition === "REPLACED_BY_NEW_OBSERVATION"
      && entry.observation.acquisition?.attemptId === current(read("a.json"), LLBEAN).acquisition.attemptId);
    expect(replaced.promotion.attemptId).toBe(current(retargeted, LLBEAN).acquisition.attemptId);
    expect(verify("a-retarget.json", "k1.json").structuralErrors).toEqual([]);
  }, 120_000);

  it("C-1: a catalog change that is reverted (K0 → K1 → K0) leaves the card re-acquirable, strictly newer, nothing transferred", () => {
    const reverted = run("b.json", "b-reverted.json", "k0.json", [LLBEAN]);
    expect(reverted.json.promotionDecisions).toEqual([expect.objectContaining({ cardName: LLBEAN, decision: "PROMOTED", kind: "REACQUIRE_FROM_RETAINED" })]);
    const [a, b0] = [read("a.json"), read("b-reverted.json")];
    expect(Date.parse(current(b0, LLBEAN).observedAt)).toBeGreaterThan(Date.parse(current(a, LLBEAN).observedAt));
    expect(current(b0, LLBEAN).acquisition.attemptId).not.toBe(current(a, LLBEAN).acquisition.attemptId);
    expect(verify("b-reverted.json", "k0.json").structuralErrors).toEqual([]);
  }, 120_000);

  it("L-1: resolved historical targets are frozen; a caller cannot change a later resolution", () => {
    const sources = { algorithmVersion: V6, catalogBytesBySha256: new Map([[targetContextFor(K1_BYTES).catalogSha256, K1_BYTES]]) };
    const first = historicalTargetContext(targetContextFor(K1_BYTES), sources);
    expect(() => { first.targets[0].allowedHosts.push("evil.example"); }).toThrow(TypeError);
    expect(historicalTargetContext(targetContextFor(K1_BYTES), sources).targets[0].allowedHosts).not.toContain("evil.example");
  });

  it("a failed retarget keeps the card out of current and logs the attempt; a later run succeeds; an interrupted one changes nothing", () => {
    const failed = run("c.json", "d-failed.json", "k2.json", [BECU], { behaviours: { [NEW_BECU_URL]: { status: 503, body: "unavailable" } } });
    expect(failed.json.promotionDecisions).toEqual([expect.objectContaining({ cardName: BECU, decision: "REFUSED" })]);
    const d1 = read("d-failed.json");
    expect(current(d1, BECU)).toBeUndefined();
    expect(d1.acquisitionAttempts.filter((entry) => entry.cardName === BECU)).toHaveLength(1);
    expect(verify("d-failed.json", "k2.json").structuralErrors).toEqual([]);
    const before = fs.readFileSync(file("d-failed.json"));
    const killed = run("d-failed.json", "d-killed.json", "k2.json", [BECU], { behaviours: { [NEW_BECU_URL]: { exit: true } } });
    expect(killed.status).toBe(137);
    expect(fs.existsSync(file("d-killed.json"))).toBe(false);
    expect(fs.readFileSync(file("d-failed.json")).equals(before)).toBe(true);
    const later = run("d-failed.json", "d-later.json", "k2.json", [BECU], { behaviours: { [NEW_BECU_URL]: { alias: urlIn(K0, BECU) } } });
    expect(later.json.promotionDecisions).toEqual([expect.objectContaining({ cardName: BECU, decision: "PROMOTED", kind: "RETARGET_FROM_RETAINED" })]);
    expect(verify("d-later.json", "k2.json").structuralErrors).toEqual([]);
  }, 180_000);

  it("G4/G10: a context that cannot be resolved to its exact bytes fails closed", () => {
    // B is written under K1, which exists nowhere but in the supplied map (it is not committed).
    const history = (artifact, sources = {}) => validateReconciledRewardsEvidenceHistory({ artifact, targets: targetsOf(K1),
      acceptTestAcquisition: true, ...sources });
    const b = read("b.json");
    expect(history(b, { catalogBytesBySha256: new Map([[targetContextFor(K1_BYTES).catalogSha256, K1_BYTES]]) }).errors).toEqual([]);
    expect(history(b).errors).toEqual(["RECONCILIATION_TARGET_CONTEXT_UNAVAILABLE"]);
    // A map entry under K1's hash that holds other bytes is refused by the hash check.
    expect(history(b, { catalogBytesBySha256: new Map([[targetContextFor(K1_BYTES).catalogSha256, K2_BYTES]]) }).errors)
      .toEqual(["RECONCILIATION_TARGET_CONTEXT_UNAVAILABLE"]);
    expect(resolveTargetContextBytes({ ...targetContextFor(K1_BYTES), catalogGitBlob: gitBlobId(K2_BYTES) },
      { catalogBytesBySha256: new Map([[targetContextFor(K1_BYTES).catalogSha256, K1_BYTES]]) })).toBeNull();
    // Via the artifact validator in a fresh process: without K1 the context is unresolvable.
    const bare = driver({ mode: "verify", artifact: file("b.json"), ledger, catalog: file("k0.json"), catalogs: [] }).json;
    expect(bare.structuralErrors).toEqual(expect.arrayContaining(["targetContext cannot be resolved to the exact catalog bytes it names"]));
  });

  it("G5: a generation cannot be re-pointed at another real catalog", () => {
    const b = read("b.json");
    const repointed = { ...b, targetContext: targetContextFor(K0_BYTES) };
    expect(validateReconciledRewardsEvidenceHistory({ artifact: repointed, targets: targetsOf(K0), acceptTestAcquisition: true }).errors)
      .toEqual(["RECONCILIATION_TARGET_CONTEXT_MISMATCH"]);
    const edited = { ...b, targetContext: { ...b.targetContext, catalogSha256: "0".repeat(64) } };
    expect(validateReconciledRewardsEvidenceHistory({ artifact: edited, targets: targetsOf(K1), acceptTestAcquisition: true,
      catalogBytesBySha256: new Map([[targetContextFor(K1_BYTES).catalogSha256, K1_BYTES]]) }).errors)
      .toEqual(["RECONCILIATION_TARGET_CONTEXT_UNAVAILABLE"]);
  });

  it("old-target evidence injected for the new target is refused; a production write needs the committed catalog", async () => {
    const a = read("a.json");
    const aBytes = fs.readFileSync(file("a.json"));
    const policy = resolveGovernedRewardsEvidencePolicy({ parentObservations: a.observations, targets: targetsOf(K1),
      parserExecution: currentRewardsParserExecution() });
    const operations = rewardsEvidenceAuditOperations({ writeArtifact: () => {}, log: () => {}, logError: () => {}, setExitCode: () => {} });
    await expect(runRewardsEvidenceAuditConstruction({
      options: { mode: "prepare", generatedAt: new Date().toISOString(), concurrency: 1, timeoutMs: 8_000, acceptTestAcquisition: true,
        catalogBytes: K1_BYTES, catalogBytesBySha256: new Map([[targetContextFor(K0_BYTES).catalogSha256, K0_BYTES]]),
        reconciliation: { parentArtifactBytes: aBytes, policy, newObservations: [current(a, LLBEAN)] } },
      catalog: K1, freshnessSlaDays: 1, targets: targetsOf(K1), existing: a, operations })).rejects.toThrow(/does not match its current target/u);
    const transport = installTransport({ ledgerPath: file("uncommitted.jsonl") });
    try {
      await expect(runRewardsEvidenceAuditConstruction({
        options: { mode: "write", generatedAt: new Date().toISOString(), concurrency: 1, timeoutMs: 8_000, catalogBytes: K1_BYTES,
          reconciliation: { parentArtifactBytes: aBytes, policy }, accountedAcquisition: { cards: [LLBEAN], maxStarts: 5 } },
        catalog: K1, freshnessSlaDays: 1, targets: targetsOf(K1), existing: a, operations })).rejects.toMatchObject({ code: "ACQUISITION_CATALOG_UNCOMMITTED" });
    } finally {
      transport.restore();
    }
    expect(transport.calls).toEqual([]);
  });

  it("C2: catalog sources are bound to the catalog in use, and never accepted at the canonical entry", async () => {
    const a = read("a.json");
    const operations = rewardsEvidenceAuditOperations({ writeArtifact: () => {}, log: () => {}, logError: () => {}, setExitCode: () => {} });
    await expect(runRewardsEvidenceAuditConstruction({
      options: { mode: "prepare", generatedAt: new Date().toISOString(), concurrency: 1, timeoutMs: 8_000, acceptTestAcquisition: true,
        catalogBytes: K0_BYTES, reconciliation: { parentArtifactBytes: fs.readFileSync(file("a.json")), policy: null, newObservations: [] } },
      catalog: K1, freshnessSlaDays: 1, targets: targetsOf(K1), existing: a, operations })).rejects.toThrow(/catalog bytes are not the catalog this run uses/u);
    for (const extra of [{ catalogBytes: K1_BYTES }, { catalogBytesBySha256: new Map() },
      { historyStore: STORE }, { historyStorePaths: [STORE] }, { historyBytesBySha256: new Map() }]) {
      await expect(runRewardsEvidenceAudit({ mode: "status", ...extra })).rejects.toThrow(/not accepted by the canonical audit entry/u);
    }
  });

  it("the historical context is content-addressed: its targets are those of exactly its bytes", () => {
    const context = historicalTargetContext(targetContextFor(K1_BYTES), { algorithmVersion: V6,
      catalogBytesBySha256: new Map([[crypto.createHash("sha256").update(K1_BYTES).digest("hex"), K1_BYTES]]) });
    expect(context.targets.find((target) => target.cardName === LLBEAN).rowFactHash)
      .toBe(targetsOf(K1).find((target) => target.cardName === LLBEAN).rowFactHash);
    expect(canonicalRewardsEvidenceHistoryHash(context.targets.map((target) => target.cardName)))
      .toBe(canonicalRewardsEvidenceHistoryHash(targetsOf(K1).map((target) => target.cardName)));
  });
});
