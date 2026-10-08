// S3f (P2 refresh, P3 retry): the accounted promotion workflow used repeatedly and recoverably.
//
// This promotion lifecycle pins the authentic retained v5 parent and historical catalog.
// Every run is TEST: a disposable ledger under the system temporary directory and the in-process
// retained-issuer transport (scripts/test-fixtures/rewards-accounted-transport.mjs). The scenario
// runs each write in its own `node` process (scripts/test-fixtures/rewards-accounted-run-driver.mjs)
// and verifies the persisted bytes in another, so nothing depends on in-memory state between runs.

import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { readAcquisitionLedger } from "./acquisition-grant-ledger.mjs";
import {
  buildRewardsEvidenceTargets, replayRewardsEvidenceObservation, rewardsEvidenceAuditOperations,
} from "./catalog-rewards-evidence-audit.mjs";
import {
  preflightAccountedRewardsAcquisition, runAccountedRewardsAcquisition,
} from "./rewards-evidence-accounted-acquisition.mjs";
import { runRewardsEvidenceAuditConstruction as runConstructionWithStore } from "./rewards-evidence-audit-run.mjs";
import {
  accountedEligibility, canonicalRewardsEvidenceHistoryHash, currentRewardsParserExecution, evaluatorSourceChange,
  reconcileRewardsEvidenceHistory, resolveGovernedRewardsEvidencePolicy, rewardsPromotionPairRefusal,
} from "./rewards-evidence-reconciliation.mjs";
import { validateReconciledRewardsEvidenceHistory as validateHistoryWithStores } from "./rewards-evidence-reconciliation-validation.mjs";
import { installTransport } from "./test-fixtures/rewards-accounted-transport.mjs";

import { seedRewardsHistoryFixture, historicalV5PromotionFixture } from './test-helpers/rewards-history-fixture.mjs';

const HISTORICAL_V5_FIXTURE = historicalV5PromotionFixture();
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DRIVER = path.join(ROOT, "scripts/test-fixtures/rewards-accounted-run-driver.mjs");
const V6 = "rewards-semantic-evidence-v6";
const SLA = 1;
const CATALOG_BYTES = HISTORICAL_V5_FIXTURE.catalogBytes;
const catalog = JSON.parse(CATALOG_BYTES.toString("utf8"));
const PARENT_BYTES = HISTORICAL_V5_FIXTURE.parentBytes;
const PARENT = JSON.parse(PARENT_BYTES);
const targets = buildRewardsEvidenceTargets(catalog).map((target) => ({ ...target, algorithmVersion: V6 }));
const targetByName = new Map(targets.map((target) => [target.cardName, target]));
const policyFor = (parent) => resolveGovernedRewardsEvidencePolicy({ parentObservations: parent.observations, targets,
  parserExecution: currentRewardsParserExecution() });
const sha256 = (value) => crypto.createHash("sha256").update(value).digest("hex");

const BECU = "BECU Cash Back Credit Card";
const PAYPAL = "PayPal Cashback Mastercard";
const SYNCHRONY = "Synchrony Premier World Mastercard";
const COSTCO = "Costco Anywhere Visa Card by Citi";
const url = (cardName) => targetByName.get(cardName).sourceUrl;

const TMP = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "s3f-lifecycle-")));

// S3h: every generation in this suite resolves its predecessors from one TEST history store, and
// every write publishes its parent there first.
const STORE = path.join(TMP, "history");
const HISTORICAL_CATALOG_FILE = path.join(TMP, "historical-catalog.json");
fs.writeFileSync(HISTORICAL_CATALOG_FILE, CATALOG_BYTES);
seedRewardsHistoryFixture(PARENT_BYTES, STORE);
function runRewardsEvidenceAuditConstruction(args) {
  return runConstructionWithStore({ ...args, options: { historyStore: STORE, ...args.options } });
}
function validateReconciledRewardsEvidenceHistory(input) {
  return validateHistoryWithStores({ historyStorePaths: [STORE], ...input });
}
afterAll(() => fs.rmSync(TMP, { recursive: true, force: true }));
const file = (name) => path.join(TMP, name);
const startsOn = (ledgerPath) => (fs.existsSync(ledgerPath) ? readAcquisitionLedger(ledgerPath).records.filter((record) => record.type === "START") : []);
const read = (name) => JSON.parse(fs.readFileSync(file(name), "utf8"));
const current = (artifact, cardName) => artifact.observations.find((observation) => observation.cardName === cardName);
const retainedFor = (artifact, cardName) => artifact.retainedHistory.filter((entry) => entry.observation.cardName === cardName);
const attemptsFor = (artifact, cardName) => (artifact.acquisitionAttempts || []).filter((entry) => entry.cardName === cardName);
const history = (artifact) => validateReconciledRewardsEvidenceHistory({ artifact, targets, acceptTestAcquisition: true });

// One accounted write in its own process (the driver), or one fresh-process verification.
function driver(request) {
  const result = spawnSync(process.execPath, [DRIVER, JSON.stringify({ store: STORE, catalog: HISTORICAL_CATALOG_FILE, ...request })], { encoding: "utf8", timeout: 120_000 });
  const last = result.stdout.trim().split("\n").at(-1);
  return { status: result.status, stderr: result.stderr, json: result.status === 0 && last ? JSON.parse(last) : null };
}
const runIn = (parent, out, ledger, cards, extra = {}) => driver({ mode: "run", parent: file(parent), out: file(out), ledger,
  label: "s3f", cards, maxStarts: 5 * cards.length, ...extra });
const verifyIn = (artifact, ledger, now) => driver({ mode: "verify", artifact: file(artifact), ledger, ...(now ? { now } : {}) }).json;

function rehash(artifact, field) {
  artifact[field + "Hash"] = canonicalRewardsEvidenceHistoryHash(artifact[field]);
  return artifact;
}

describe("S3f lifecycle across fresh processes (scenario A → B → C → D)", () => {
  const ledger = file("ledger.jsonl");
  const runs = {};
  beforeAll(() => {
    fs.writeFileSync(file("root.json"), HISTORICAL_V5_FIXTURE.parentBytes);
    // A: BECU promotes; PayPal answers 503 (an attempt); Synchrony no longer fits the budget.
    runs.A = runIn("root.json", "a.json", ledger, [BECU, PAYPAL, SYNCHRONY],
      { maxStarts: 6, behaviours: { [url(PAYPAL)]: { status: 503, body: "unavailable" } } });
    runs.startsAfterA = startsOn(ledger).length;
    // B: both unresolved cards retried from their retained v5 history.
    runs.B = runIn("a.json", "b.json", ledger, [PAYPAL, SYNCHRONY]);
    runs.startsAfterB = startsOn(ledger).length;
    // C: BECU refreshed by a later acquisition.
    runs.C = runIn("b.json", "c.json", ledger, [BECU]);
    // D: BECU's refresh fails (404).
    runs.D = runIn("c.json", "d.json", ledger, [BECU], { behaviours: { [url(BECU)]: { status: 404, body: "gone" } } });
  }, 240_000);

  it("L1/A: one card promotes while another fails and a third is skipped; the fresh-process verification passes", () => {
    expect(runs.A.status).toBe(0);
    expect(runs.A.json.promotionDecisions).toEqual([
      expect.objectContaining({ cardName: BECU, decision: "PROMOTED", kind: "PROMOTE_OVER_V5" }),
      expect.objectContaining({ cardName: PAYPAL, decision: "REFUSED", reason: "PROMOTION_FETCH_NOT_OK" }),
    ]);
    expect(runs.A.json.notAttempted).toEqual([SYNCHRONY]);
    const a = read("a.json");
    expect(attemptsFor(a, PAYPAL)).toHaveLength(1);
    expect(a.policyDebt).toEqual([]);
    expect(verifyIn("a.json", ledger).structuralErrors).toEqual([]);
  });

  it("L1/B: the unresolved cards are retried from retained history in a fresh process; A's result and accounting are kept", () => {
    expect(runs.B.status).toBe(0);
    expect(runs.B.json.promotionDecisions.map((decision) => [decision.cardName, decision.decision, decision.kind]))
      .toEqual([[PAYPAL, "PROMOTED", "RETRY_FROM_RETAINED"], [SYNCHRONY, "PROMOTED", "RETRY_FROM_RETAINED"]]);
    const [a, b] = [read("a.json"), read("b.json")];
    expect(current(b, BECU)).toEqual(current(a, BECU));
    expect(b.retainedResolutions.map((entry) => entry.cardName)).toEqual([PAYPAL, SYNCHRONY]);
    expect(b.dispositions.filter((entry) => entry.disposition === "RESOLVED_FROM_RETAINED_HISTORY").map((entry) => entry.cardName))
      .toEqual([PAYPAL, SYNCHRONY]);
    expect(b.accounting).toMatchObject({ retainedResolutionCount: 2, acquisitionAttemptCount: 1 });
    expect(attemptsFor(b, PAYPAL)).toEqual(attemptsFor(a, PAYPAL));
    expect(runs.startsAfterA).toBe(2);
    expect(runs.startsAfterB).toBe(4);
    expect(new Set(startsOn(ledger).map((start) => start.campaign)).size).toBeGreaterThanOrEqual(2);
    expect(verifyIn("b.json", ledger).structuralErrors).toEqual([]);
  });

  it("L1/C + L15: a later acquisition refreshes the promoted row; the old current is retained with its promotion", () => {
    expect(runs.C.json.promotionDecisions).toEqual([expect.objectContaining({ cardName: BECU, decision: "PROMOTED", kind: "REFRESH" })]);
    const [b, c] = [read("b.json"), read("c.json")];
    const [r1, r2] = [current(b, BECU), current(c, BECU)];
    expect(Date.parse(r2.observedAt)).toBeGreaterThan(Date.parse(r1.observedAt));
    const replaced = retainedFor(c, BECU).find((entry) => entry.disposition === "REPLACED_BY_NEW_OBSERVATION"
      && entry.observation.acquisition?.attemptId === r1.acquisition.attemptId);
    expect(replaced.promotion.attemptId).toBe(r2.acquisition.attemptId);
    expect(verifyIn("c.json", ledger).structuralErrors).toEqual([]);
  });

  it("L1/D + L4: a failed refresh keeps the old current byte-identical, logs the attempt, and stale stays stale", () => {
    expect(runs.D.json.promotionDecisions).toEqual([expect.objectContaining({ cardName: BECU, decision: "REFUSED" })]);
    const [c, d] = [read("c.json"), read("d.json")];
    expect(current(d, BECU)).toEqual(current(c, BECU));
    expect(attemptsFor(d, BECU)).toHaveLength(1);
    expect(d.dispositions.find((entry) => entry.cardName === BECU)).toEqual({ cardName: BECU, disposition: "CURRENT", retained: false });
    const fresh = verifyIn("d.json", ledger);
    expect(fresh.structuralErrors).toEqual([]);
    expect(fresh.promotedDebt.find((entry) => entry.cardName === BECU)).toBeUndefined();
    const later = new Date(Date.parse(current(d, BECU).observedAt) + 2 * 86_400_000).toISOString();
    const stale = verifyIn("d.json", ledger, later);
    expect(stale.promotedDebt.find((entry) => entry.cardName === BECU).debt).toContain("observation exceeds 1-day SLA");
  });

  it("L3: a card refused twice keeps two attempts, no debt, and a valid artifact", () => {
    const again = runIn("a.json", "a2.json", ledger, [PAYPAL], { behaviours: { [url(PAYPAL)]: { status: 503, body: "unavailable" } } });
    expect(again.status).toBe(0);
    const a2 = read("a2.json");
    expect(attemptsFor(a2, PAYPAL)).toHaveLength(2);
    expect(a2.policyDebt).toEqual([]);
    // An attempts-only card (no current, no debt) has no roster entry of its own beyond its retained v5.
    expect(a2.dispositions.filter((entry) => entry.cardName === PAYPAL)).toEqual([]);
    expect(verifyIn("a2.json", ledger).structuralErrors).toEqual([]);
  });

  it("L12: an interrupted run leaves the parent byte-identical and its START counted; the rerun promotes once", () => {
    const before = fs.readFileSync(file("a.json"));
    const startsBefore = startsOn(ledger).length;
    const killed = runIn("a.json", "a3.json", ledger, [PAYPAL], { behaviours: { [url(PAYPAL)]: { exit: true } } });
    expect(killed.status).toBe(137);
    expect(fs.existsSync(file("a3.json"))).toBe(false);
    expect(fs.readFileSync(file("a.json")).equals(before)).toBe(true);
    expect(startsOn(ledger).length).toBe(startsBefore + 1);
    const rerun = runIn("a.json", "a3.json", ledger, [PAYPAL]);
    expect(rerun.json.promotionDecisions).toEqual([expect.objectContaining({ cardName: PAYPAL, decision: "PROMOTED" })]);
    expect(read("a3.json").retainedResolutions).toHaveLength(1);
    expect(verifyIn("a3.json", ledger).structuralErrors).toEqual([]);
  });

  it("L6/L7: a history entry resolves once, only for a card without a parent current, only from its own entry", () => {
    const b = read("b.json");
    const [resolution] = b.retainedResolutions;
    const twice = structuredClone(b);
    twice.retainedResolutions.push({ ...resolution, attemptId: "0".repeat(32) });
    expect(history(rehash(twice, "retainedResolutions")).errors).toContain("ACQUISITION_RESOLUTION_INVALID");
    const withParentCurrent = structuredClone(b);
    withParentCurrent.retainedResolutions.push({ ...resolution, cardName: BECU });
    expect(history(rehash(withParentCurrent, "retainedResolutions")).errors).toContain("ACQUISITION_RESOLUTION_INVALID");
    const replacedEntry = retainedFor(b, BECU).find((entry) => entry.disposition === "REPLACED_BY_NEW_OBSERVATION");
    const fromReplaced = structuredClone(b);
    fromReplaced.retainedResolutions[0].history = { parentArtifactHash: replacedEntry.parentArtifactHash,
      parentObservationHash: replacedEntry.parentObservationHash };
    expect(history(rehash(fromReplaced, "retainedResolutions")).errors).toContain("ACQUISITION_RESOLUTION_INVALID");
    const foreign = structuredClone(b);
    foreign.retainedResolutions[0].history = { parentArtifactHash: "1".repeat(64), parentObservationHash: "2".repeat(64) };
    expect(history(rehash(foreign, "retainedResolutions")).errors).toContain("ACQUISITION_RESOLUTION_INVALID");
    // The resolved current itself must still meet every pair predicate.
    const weakened = structuredClone(b);
    current(weakened, PAYPAL).httpStatus = 203;
    expect(history(weakened).errors).toContain("ACQUISITION_RESOLUTION_INVALID");
    expect(history(b).errors).toEqual([]);
  });

  it("L8/L9/L17: attempts are carried byte-equal, attempt ids stay unique, and an edited attempt block fails verification", () => {
    const b = read("b.json");
    const dropped = structuredClone(b);
    dropped.acquisitionAttempts = [];
    delete dropped.acquisitionAttempts;
    delete dropped.acquisitionAttemptsHash;
    expect(history(dropped).errors).toContain("ACQUISITION_ATTEMPTS_PREDECESSOR_MISMATCH");
    const reused = structuredClone(b);
    const twin = structuredClone(current(b, PAYPAL));
    twin.observedAt = new Date(Date.parse(twin.observedAt) + 1).toISOString();
    reused.acquisitionAttempts.push({ schemaVersion: 1, cardName: PAYPAL, reason: "X", archivedAt: b.generatedAt, observation: twin });
    expect(history(rehash(reused, "acquisitionAttempts")).errors).toContain("ACQUISITION_ATTEMPT_ID_REUSED");
    const unaccountedSuccess = structuredClone(b);
    const { acquisition: _acquisition, ...plain } = current(b, PAYPAL);
    unaccountedSuccess.acquisitionAttempts.push({ schemaVersion: 1, cardName: PAYPAL, reason: "X", archivedAt: b.generatedAt, observation: plain });
    unaccountedSuccess.accounting.acquisitionAttemptCount = unaccountedSuccess.acquisitionAttempts.length;
    expect(history(rehash(unaccountedSuccess, "acquisitionAttempts")).errors).toContain("ACQUISITION_ATTEMPT_INVALID");
    for (const [key, value] of [["acquisitionAttemptCount", 5], ["retainedResolutionCount", 1]]) {
      const miscounted = structuredClone(b);
      miscounted.accounting[key] = value;
      expect(history(miscounted).errors).toContain("RECONCILIATION_ACCOUNTING_MISMATCH:" + key);
    }
    const edited = read("a.json");
    edited.acquisitionAttempts[0].observation.acquisition.starts[0].host = "www.becu.org";
    rehash(edited, "acquisitionAttempts");
    const verification = validateReconciledRewardsEvidenceHistory({ artifact: edited, targets, acceptTestAcquisition: true,
      acquisitionLedger: { path: ledger } });
    expect(verification.errors.some((error) => /ACQUISITION_LEDGER_ATTRIBUTION_MISMATCH/u.test(error))).toBe(true);
  });

  it("L5: a refresh must be strictly newer than the promoted current it replaces", async () => {
    const c = read("c.json");
    const ledgerPath = file("not-newer.jsonl");
    const selected = [targetByName.get(BECU)];
    const eligibility = new Map([[BECU, accountedEligibility({ parentArtifact: c, target: selected[0] })]]);
    expect(eligibility.get(BECU).kind).toBe("REFRESH");
    const preflight = preflightAccountedRewardsAcquisition({ selected, eligibility, maxStarts: 5, timeoutMs: 8_000,
      test: { ledgerPath, label: "not-newer" } });
    const transport = installTransport({ ledgerPath });
    let run;
    try {
      run = await runAccountedRewardsAcquisition({ preflight, selected, maxStarts: 5, timeoutMs: 8_000, freshnessSlaDays: SLA });
    } finally {
      transport.restore();
    }
    const [observation] = run.fetched;
    observation.observedAt = current(c, BECU).observedAt;
    const bytes = Buffer.from(JSON.stringify(c));
    const reconciliation = reconcileRewardsEvidenceHistory({ parentArtifact: c, parentArtifactHash: sha256(bytes), parentArtifactBytes: bytes,
      targets, policy: policyFor(c), asOf: new Date().toISOString(), newObservations: run.fetched, promotionAuthority: run.authority });
    expect(reconciliation.promotionDecisions).toEqual([expect.objectContaining({ decision: "REFUSED", reason: "PROMOTION_NOT_NEWER" })]);
    expect(reconciliation.observations.find((entry) => entry.cardName === BECU)).toEqual(current(c, BECU));
  }, 60_000);

  it("M1: a run whose ledger cannot verify the lineage's acquisitions refuses before any START", async () => {
    const bytes = fs.readFileSync(file("b.json"));
    const existing = JSON.parse(bytes);
    const otherLedger = file("other-ledger.jsonl");
    const transport = installTransport({ ledgerPath: otherLedger });
    try {
      await expect(runRewardsEvidenceAuditConstruction({
        options: { mode: "write", generatedAt: new Date().toISOString(), concurrency: 1, timeoutMs: 8_000,
          reconciliation: { parentArtifactBytes: bytes, policy: policyFor(existing) },
          accountedAcquisition: { cards: [BECU], maxStarts: 5, test: { ledgerPath: otherLedger, label: "other" }  }, catalogBytes: CATALOG_BYTES },
        catalog, freshnessSlaDays: SLA, targets, existing,
        operations: rewardsEvidenceAuditOperations({ writeArtifact: () => {}, log: () => {}, logError: () => {}, setExitCode: () => {} }) }))
        .rejects.toMatchObject({ code: "ACQUISITION_LINEAGE_UNVERIFIED" });
    } finally {
      transport.restore();
    }
    expect(transport.calls).toEqual([]);
    expect(startsOn(otherLedger)).toEqual([]);
  });

  it("C-4 (S3h): a START appended to the ledger after a cached validation is refused on the next call", () => {
    const d = read("d.json");
    const attemptId = d.observations.find((observation) => observation.cardName === BECU).acquisition.attemptId;
    const validate = () => validateReconciledRewardsEvidenceHistory({ artifact: d, targets, acceptTestAcquisition: true,
      acquisitionLedger: { path: ledger } });
    expect(validate().valid).toBe(true);
    expect(validate().valid).toBe(true);
    const saved = fs.readFileSync(ledger);
    const start = saved.toString("utf8").split("\n").find((line) => line.includes('"START"') && line.includes(attemptId));
    try {
      fs.appendFileSync(ledger, start + "\n");
      const refused = validate();
      expect(refused.valid).toBe(false);
      expect(refused.errors.some((error) => error.startsWith("ACQUISITION_LEDGER_"))).toBe(true);
    } finally {
      fs.writeFileSync(ledger, saved);
    }
    expect(validate().valid).toBe(true);
  });

  it("L1 (driver): a run's output and ledger must be temporary files", () => {
    const refused = driver({ mode: "run", parent: file("a.json"), out: path.join(ROOT, "scripts", "s3f-refused.json"), ledger,
      label: "s3f", cards: [BECU], maxStarts: 5 });
    expect(refused.status).not.toBe(0);
    expect(refused.stderr).toMatch(/driver output and ledger must be temporary files/u);
    expect(fs.existsSync(path.join(ROOT, "scripts", "s3f-refused.json"))).toBe(false);
  });

  it("L18: a plain --write never fetches a card awaiting an accounted retry", async () => {
    const bytes = fs.readFileSync(file("a.json"));
    const existing = JSON.parse(bytes);
    const transport = installTransport({ ledgerPath: file("plain.jsonl") });
    try {
      await expect(runRewardsEvidenceAuditConstruction({
        options: { mode: "write", generatedAt: new Date().toISOString(), concurrency: 1, timeoutMs: 8_000, limit: 5,
          only: "paypal cashback", acceptTestAcquisition: true, reconciliation: { parentArtifactBytes: bytes, policy: policyFor(existing) } },
        catalog, freshnessSlaDays: SLA, targets, existing,
        operations: rewardsEvidenceAuditOperations({ writeArtifact: () => {}, log: () => {}, logError: () => {}, setExitCode: () => {} }) }))
        .rejects.toThrow(/awaiting an accounted retry: PayPal Cashback Mastercard/u);
    } finally {
      transport.restore();
    }
    expect(transport.calls).toEqual([]);
  });

  it("L10/L20: a lineage produced under other evaluator sources is diagnosed, never extended; a LEGACY_ROOT parent is not checked", async () => {
    expect(evaluatorSourceChange(PARENT)).toBeNull();
    expect(evaluatorSourceChange(read("b.json"))).toBeNull();
    const drifted = read("b.json");
    drifted.reconciliationPolicy.parserSourceIdentity.sourceFiles[0].dependencyHash = "0".repeat(64);
    expect(evaluatorSourceChange(drifted)).toEqual(["scripts/catalog-rewards-evidence-audit.mjs"]);
    const bytes = Buffer.from(JSON.stringify(drifted));
    const ledgerPath = file("drift.jsonl");
    await expect(runRewardsEvidenceAuditConstruction({
      options: { mode: "write", generatedAt: new Date().toISOString(), concurrency: 1, timeoutMs: 8_000,
        reconciliation: { parentArtifactBytes: bytes, policy: policyFor(drifted) },
        accountedAcquisition: { cards: [BECU], maxStarts: 5, test: { ledgerPath, label: "drift" }  }, catalogBytes: CATALOG_BYTES },
      catalog, freshnessSlaDays: SLA, targets, existing: drifted,
      operations: rewardsEvidenceAuditOperations({ writeArtifact: () => {}, log: () => {}, logError: () => {}, setExitCode: () => {} }) }))
      .rejects.toThrow(/ACQUISITION_EVALUATOR_SOURCE_CHANGED: .*scripts\/catalog-rewards-evidence-audit\.mjs/u);
    expect(startsOn(ledgerPath)).toEqual([]);
    await expect(runRewardsEvidenceAuditConstruction({
      options: { mode: "prepare", generatedAt: new Date().toISOString(), concurrency: 1, timeoutMs: 8_000, acceptTestAcquisition: true,
        reconciliation: { parentArtifactBytes: bytes, policy: policyFor(drifted), newObservations: [] } },
      catalog, freshnessSlaDays: SLA, targets, existing: drifted,
      operations: rewardsEvidenceAuditOperations({ writeArtifact: () => {}, log: () => {}, logError: () => {}, setExitCode: () => {} }) }))
      .rejects.toThrow(/parent history is ineligible: .*EVALUATOR_SOURCE_CHANGED: scripts\/catalog-rewards-evidence-audit\.mjs/u);
  });
});

describe("S3f eligibility and log rules (unit level)", () => {
  const v5 = PARENT.observations.find((observation) => observation.cardName === BECU);
  const entry = (observation, disposition = "SEMANTIC_SUCCESSOR_REQUIRED", parentArtifactHash = "a".repeat(64)) => ({
    schemaVersion: 1, disposition, archivedAt: "2026-09-26T00:00:00.000Z", parentArtifactHash,
    parentObservationHash: canonicalRewardsEvidenceHistoryHash(observation), currentTargetHash: "c".repeat(64), observation });

  it("L11/L19: no history, ambiguous history, v6 history, a v6 current without acquisition and inherited debt are ineligible", () => {
    const target = targetByName.get(BECU);
    const kind = (parentArtifact) => accountedEligibility({ parentArtifact, target });
    expect(kind({ observations: [], retainedHistory: [] })).toEqual({ kind: "INELIGIBLE", reason: "NO_UNRESOLVED_HISTORY" });
    expect(kind({ observations: [], retainedHistory: [entry(v5), entry(v5, "EXACT_DERIVATIVE", "b".repeat(64))] }))
      .toEqual({ kind: "INELIGIBLE", reason: "AMBIGUOUS_HISTORY" });
    // S3g: a promoted v6 predecessor is re-acquired (retargeted when its target changed, re-acquired after a
    // reverted catalog change); a v6 predecessor with no acquisition is never promotable.
    const promotedFor = (identity) => ({ ...v5, ...identity, algorithmVersion: V6, acquisition: {} });
    expect(kind({ observations: [], retainedHistory: [entry(promotedFor({ rowFactHash: "moved" }))] }))
      .toEqual({ kind: "RETARGET_FROM_RETAINED", reason: null });
    const sameTarget = promotedFor({ cardName: target.cardName, sourceUrl: target.sourceUrl, claimSetHash: target.claimSetHash,
      rowFactHash: target.rowFactHash, sourcePolicyHash: target.sourcePolicyHash });
    // S3g review C-1: a catalog change that was reverted leaves a same-target promoted predecessor; it is re-acquired.
    expect(kind({ observations: [], retainedHistory: [entry(sameTarget)] })).toEqual({ kind: "REACQUIRE_FROM_RETAINED", reason: null });
    expect(kind({ observations: [], retainedHistory: [entry({ ...v5, algorithmVersion: V6 })] }))
      .toEqual({ kind: "INELIGIBLE", reason: "HISTORY_NOT_PROMOTABLE" });
    expect(kind({ observations: [], retainedHistory: [entry(v5)] })).toEqual({ kind: "RETRY_FROM_RETAINED", reason: null });
    expect(kind({ observations: [], retainedHistory: [entry(v5, "REPLACED_BY_NEW_OBSERVATION")] }))
      .toEqual({ kind: "INELIGIBLE", reason: "NO_UNRESOLVED_HISTORY" });
    expect(kind({ observations: [], retainedHistory: [entry(v5)], retainedResolutions: [{ history: {
      parentArtifactHash: "a".repeat(64), parentObservationHash: canonicalRewardsEvidenceHistoryHash(v5) } }] }))
      .toEqual({ kind: "INELIGIBLE", reason: "NO_UNRESOLVED_HISTORY" });
    expect(kind({ observations: [{ ...v5, algorithmVersion: V6 }] })).toEqual({ kind: "INELIGIBLE", reason: "CURRENT_NOT_PROMOTABLE" });
    expect(kind({ observations: [v5], policyDebt: [{ observation: { cardName: BECU } }] }))
      .toEqual({ kind: "INELIGIBLE", reason: "INHERITED_POLICY_DEBT" });
  });

  it("L18: an attempt refused before admission has no block and is never a successful fetch; it is never debt", async () => {
    const ledgerPath = file("zero-start.jsonl");
    const selected = [targetByName.get(BECU)];
    const eligibility = new Map([[BECU, accountedEligibility({ parentArtifact: PARENT, target: selected[0] })]]);
    const preflight = preflightAccountedRewardsAcquisition({ selected, eligibility, maxStarts: 5, timeoutMs: 8_000,
      test: { ledgerPath, label: "zero" } });
    const transport = installTransport({ ledgerPath });
    let run;
    try {
      run = await runAccountedRewardsAcquisition({ preflight, selected, maxStarts: 5, timeoutMs: 8_000, freshnessSlaDays: SLA });
    } finally {
      transport.restore();
    }
    const { acquisition: _acquisition, ...unadmitted } = run.fetched[0];
    const blocked = { ...unadmitted, fetchStatus: "SECURITY_BLOCKED", semanticStatus: "EVIDENCE_DEBT", httpStatus: null };
    const reconciliation = reconcileRewardsEvidenceHistory({ parentArtifact: PARENT, parentArtifactHash: sha256(PARENT_BYTES),
      parentArtifactBytes: PARENT_BYTES, targets, policy: policyFor(PARENT), asOf: new Date().toISOString(),
      newObservations: [blocked], promotionAuthority: run.authority });
    expect(reconciliation.policyDebt).toEqual([]);
    expect(reconciliation.acquisitionAttempts).toEqual([expect.objectContaining({ cardName: BECU, reason: "PROMOTION_FETCH_NOT_OK" })]);
    expect(Object.hasOwn(reconciliation.acquisitionAttempts[0].observation, "acquisition")).toBe(false);
  }, 60_000);
});

describe("S3f refresh predicate (unit level)", () => {
  it("a promoted predecessor (same target: refresh; changed target: retarget) must be older than the replacement", () => {
    const target = targetByName.get(BECU);
    const promoted = { ...target, observedAt: "2026-09-26T00:00:00.000Z", acquisition: {} };
    const replacement = { ...target, fetchStatus: "OK", httpStatus: 200, semanticStatus: "VERIFIED", acquisition: {},
      observedAt: "2026-09-26T00:00:01.000Z" };
    const policy = policyFor(PARENT);
    expect(rewardsPromotionPairRefusal({ parent: promoted, replacement, target, policy })).toBeNull();
    // S3g: a changed target no longer refuses the pair; the replacement is fresh evidence for today's target.
    expect(rewardsPromotionPairRefusal({ parent: { ...promoted, rowFactHash: "moved" }, replacement, target, policy })).toBeNull();
    expect(rewardsPromotionPairRefusal({ parent: { ...promoted, rowFactHash: "moved" },
      replacement: { ...replacement, observedAt: promoted.observedAt }, target, policy })).toBe("PROMOTION_NOT_NEWER");
    expect(rewardsPromotionPairRefusal({ parent: promoted, replacement: { ...replacement, observedAt: promoted.observedAt }, target, policy }))
      .toBe("PROMOTION_NOT_NEWER");
  });
});

describe("S3f carried policy debt is never re-judged (C1, L14)", () => {
  const prepare = async (parentBytes, newObservations, policy) => {
    const existing = JSON.parse(parentBytes);
    return runRewardsEvidenceAuditConstruction({
      options: { mode: "prepare", generatedAt: new Date().toISOString(), concurrency: 1, timeoutMs: 8_000,
        reconciliation: { parentArtifactBytes: parentBytes, policy, newObservations } },
      catalog, freshnessSlaDays: SLA, targets, existing,
      operations: rewardsEvidenceAuditOperations({ writeArtifact: () => {}, log: () => {}, logError: () => {}, setExitCode: () => {} }) });
  };
  const replayOf = (cardName) => replayRewardsEvidenceObservation(targetByName.get(cardName),
    PARENT.observations.find((observation) => observation.cardName === cardName));

  it("Costco EXACT_DERIVATIVE debt stays valid in the second generation, with nothing re-fetched", async () => {
    const first = await prepare(PARENT_BYTES, [replayOf(COSTCO)], policyFor(PARENT));
    expect(first.structuralErrors).toEqual([]);
    expect(first.artifact.policyDebt.map((entry) => [entry.observation.cardName, entry.disposition])).toEqual([[COSTCO, "EXACT_DERIVATIVE"]]);
    const firstBytes = Buffer.from(JSON.stringify(first.artifact, null, 2) + "\n");
    const second = await prepare(firstBytes, [], policyFor(first.artifact));
    expect(second.structuralErrors).toEqual([]);
  });

  it("BLOCKED_POLICY debt stays valid in the second generation under a valid policy", async () => {
    const first = await prepare(PARENT_BYTES, [replayOf(BECU)], null);
    expect(first.artifact.policyDebt.map((entry) => entry.disposition)).toEqual(["BLOCKED_POLICY"]);
    const firstBytes = Buffer.from(JSON.stringify(first.artifact, null, 2) + "\n");
    const second = await prepare(firstBytes, [], policyFor(first.artifact));
    expect(second.structuralErrors).toEqual([]);
  });
});
