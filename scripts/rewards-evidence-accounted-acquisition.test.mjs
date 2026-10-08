// S3e (D-C7-1): accounted acquisition and narrow promotion, offline.
//
// This historical promotion regression pins the authentic v5 parent and catalog; the current v6 refusal is separate.
// Every run here is TEST: a disposable ledger under the system temporary directory, the real
// construction, the real fetch and the real validator, with `https.request` and DNS replaced
// in-process *before* the admitted-transport guard installs (the guard then refuses every TLS
// connection and socket outright). Responses are the retained issuer bytes of the 2026-09-11/12
// release-evidence package; Alliant's PDF is rebuilt from its retained normalized capture (no raw
// PDF was retained) and read by the real `pdftotext`. The canonical parent artifact and catalog
// are read, never written. Nothing leaves the process and the approved ledger is never touched.

import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import dnsModule from "node:dns";
import dnsPromises from "node:dns/promises";
import fs from "node:fs";
import https from "node:https";
import os from "node:os";
import path from "node:path";
import tls from "node:tls";
import { fileURLToPath } from "node:url";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { ACCOUNTED_CONSUMER_CAMPAIGN_PREFIXES, reconcileAccountedCapturesForConsumer } from "./acquisition-accounted-consumers.mjs";
import { APPROVED_ACQUISITION_LEDGER } from "./acquisition-approved-extension.mjs";
import {
  accountedStartAttribution, createAccountedRequestScheduler, readAcquisitionLedger, reconcileAccountedCaptures,
} from "./acquisition-grant-ledger.mjs";
import {
  buildRewardsEvidenceTargets, parseRewardsEvidenceAuditArgs, replayRewardsEvidenceObservation, rewardsEvidenceAuditOperations,
  runRewardsEvidenceAudit, stableHash, validateRewardsEvidenceArtifact as validateArtifactWithStores,
} from "./catalog-rewards-evidence-audit.mjs";
import { reconcileRegistrationJournal } from "./freshness-pilot-registration-capture.mjs";
import {
  accountedDryRuns, deriveRewardsAcquisitionAttemptId, preflightAccountedRewardsAcquisition,
  REWARDS_ACQUISITION_CAMPAIGN_PREFIX, REWARDS_ACQUISITION_PRODUCTION_LEDGER_IDENTITY, rewardsAcquisitionBlockErrors,
  rewardsAcquisitionIdentityHash, runAccountedRewardsAcquisition, verifyRewardsAcquisitionAgainstLedger,
} from "./rewards-evidence-accounted-acquisition.mjs";
import { runRewardsEvidenceAuditConstruction as runConstructionWithStore } from "./rewards-evidence-audit-run.mjs";
import { installTransport, RESPONSES } from "./test-fixtures/rewards-accounted-transport.mjs";
import {
  accountedEligibility, currentRewardsParserExecution, evaluatorSourceChange, reconcileRewardsEvidenceHistory, resolveGovernedRewardsEvidencePolicy,
} from "./rewards-evidence-reconciliation.mjs";
import { validateReconciledRewardsEvidenceHistory as validateHistoryWithStores } from "./rewards-evidence-reconciliation-validation.mjs";

import { seedRewardsHistoryFixture, historicalV5PromotionFixture } from './test-helpers/rewards-history-fixture.mjs';

const HISTORICAL_V5_FIXTURE = historicalV5PromotionFixture();
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const V6 = "rewards-semantic-evidence-v6";
const SLA = 1;
const CATALOG_BYTES = HISTORICAL_V5_FIXTURE.catalogBytes;
const catalog = JSON.parse(CATALOG_BYTES.toString("utf8"));
const PARENT_BYTES = HISTORICAL_V5_FIXTURE.parentBytes;
const PARENT = JSON.parse(PARENT_BYTES);
const targets = buildRewardsEvidenceTargets(catalog).map((target) => ({ ...target, algorithmVersion: V6 }));
const targetByName = new Map(targets.map((target) => [target.cardName, target]));
const sha256 = (value) => crypto.createHash("sha256").update(value).digest("hex");
const policyFor = (parent) => resolveGovernedRewardsEvidencePolicy({ parentObservations: parent.observations, targets,
  parserExecution: currentRewardsParserExecution() });

const COSTCO = "Costco Anywhere Visa Card by Citi";
const COSTCO_BUSINESS = "Costco Anywhere Visa Business Card by Citi";
const MILEUP = "American Airlines AAdvantage MileUp Card";
const ALLIANT = "Alliant Cashback Visa Signature Credit Card";
const BECU = "BECU Cash Back Credit Card";
const PAYPAL = "PayPal Cashback Mastercard";
const SYNCHRONY = "Synchrony Premier World Mastercard";

const PDFTOTEXT = !spawnSync("pdftotext", ["-v"]).error;
// CI images carry no poppler; locally (the exact and verify gates) the real extractor is required.
const PDF_REQUIRED = !(process.env.CI && !PDFTOTEXT);

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "s3e-accounted-"));

// S3h: every generation in this suite resolves its predecessors from one TEST history store, and
// every write publishes its parent there first.
const STORE = path.join(TMP, "history");
seedRewardsHistoryFixture(PARENT_BYTES, STORE);
function runRewardsEvidenceAuditConstruction(args) {
  return runConstructionWithStore({ ...args, options: { historyStore: STORE, ...args.options } });
}
function validateReconciledRewardsEvidenceHistory(input) {
  return validateHistoryWithStores({ historyStorePaths: [STORE], ...input });
}
function validateRewardsEvidenceArtifact(artifact, catalogValue, options = {}) {
  return validateArtifactWithStores(artifact, catalogValue, { historyStorePaths: [STORE], ...options });
}
const freshLedger = (name, seed = "") => {
  const file = path.join(fs.realpathSync(TMP), name + "-" + crypto.randomUUID() + ".jsonl");
  if (seed) fs.writeFileSync(file, seed);
  return file;
};
const startsOn = (ledgerPath) => (fs.existsSync(ledgerPath) ? readAcquisitionLedger(ledgerPath).records.filter((record) => record.type === "START") : []);
const seedStarts = (count, at = "2026-09-01T00:00:00.000Z") => Array.from({ length: count },
  () => JSON.stringify({ type: "START", at, campaign: "seed", host: "seed.example", transport: "https.request" }) + "\n").join("");

function testOperations(written, logs) {
  return rewardsEvidenceAuditOperations({ writeArtifact: (artifact) => written.push(JSON.parse(JSON.stringify(artifact))),
    log: (message) => logs.push(message), logError: () => {}, setExitCode: () => {} });
}

async function accountedRun({ cards, maxStarts = 5 * cards.length, ledgerPath, parentBytes = PARENT_BYTES, timeoutMs = 8_000,
  behaviours, operations = null, label = "s3e", runTargets = targets, catalogBytes = CATALOG_BYTES, catalogValue = catalog }) {
  const existing = JSON.parse(parentBytes);
  const written = [];
  const logs = [];
  const transport = installTransport({ ledgerPath, behaviours });
  try {
    const result = await runRewardsEvidenceAuditConstruction({
      options: { mode: "write", generatedAt: new Date().toISOString(), concurrency: 1, timeoutMs,
        reconciliation: { parentArtifactBytes: parentBytes, policy: resolveGovernedRewardsEvidencePolicy({
          parentObservations: existing.observations, targets: runTargets, parserExecution: currentRewardsParserExecution() }) },
        accountedAcquisition: { cards, maxStarts, test: { ledgerPath, label } }, catalogBytes },
      catalog: catalogValue, freshnessSlaDays: SLA, targets: runTargets, existing, operations: operations || testOperations(written, logs) });
    return { result, artifact: written.at(-1) ?? null, written, calls: transport.calls,
      run: JSON.parse(logs.at(-1)).accountedAcquisition };
  } finally {
    transport.restore();
  }
}

async function directRun({ cards, ledgerPath, behaviours, timeoutMs = 8_000, maxStarts = 5 * cards.length }) {
  const selected = cards.map((cardName) => targetByName.get(cardName));
  const test = { ledgerPath, label: "direct" };
  const preflight = preflightAccountedRewardsAcquisition({ selected, eligibility: eligibilityFor(PARENT, selected), maxStarts, timeoutMs, test });
  const transport = installTransport({ ledgerPath, behaviours });
  try {
    return { ...await runAccountedRewardsAcquisition({ preflight, selected, maxStarts, timeoutMs, freshnessSlaDays: SLA }),
      calls: transport.calls };
  } finally {
    transport.restore();
  }
}

function eligibilityFor(parentArtifact, selected) {
  return new Map(selected.map((target) => [target.cardName, accountedEligibility({ parentArtifact, target })]));
}

function reconcileWith({ newObservations, promotionAuthority, parent = PARENT, policy }) {
  const bytes = parent === PARENT ? PARENT_BYTES : Buffer.from(JSON.stringify(parent));
  return reconcileRewardsEvidenceHistory({ parentArtifact: parent, parentArtifactHash: sha256(bytes), parentArtifactBytes: bytes,
    targets, policy: policy === undefined ? policyFor(parent) : policy, asOf: new Date().toISOString(), newObservations, promotionAuthority });
}

const decisionFor = (reconciliation, cardName) => reconciliation.promotionDecisions.find((decision) => decision.cardName === cardName);
const retainedFor = (artifact, cardName) => artifact.retainedHistory.filter((entry) => entry.observation.cardName === cardName);
const currentFor = (artifact, cardName) => artifact.observations.find((observation) => observation.cardName === cardName);
const debtFor = (artifact, cardName) => artifact.policyDebt.find((entry) => entry.observation.cardName === cardName);
const validateTest = (artifact, ledgerPath, extra = {}) => validateRewardsEvidenceArtifact(artifact, catalog,
  { freshnessSlaDays: SLA, acquisitionLedger: ledgerPath ? { path: ledgerPath } : null, acceptTestAcquisition: true, ...extra });
const rehash = (artifact) => {
  artifact.observationsHash = stableHash(artifact.observations);
  return artifact;
};

afterAll(() => fs.rmSync(TMP, { recursive: true, force: true }));

describe("S3e accounted acquisition: harness preconditions", () => {
  it("the substitute reaches the audit's resolver: node:dns/promises is node:dns's promises object", () => {
    expect(dnsPromises).toBe(dnsModule.promises);
  });
  it.runIf(PDF_REQUIRED)("the real PDF extractor is present (required outside CI)", () => {
    expect(PDFTOTEXT).toBe(true);
  });
});

describe("current v6 lineage stays distinct from the historical v5 promotion fixture", () => {
  it("refuses the retained current v6 lineage after parser dependency changes before any START", async () => {
    const bytes = fs.readFileSync(path.join(ROOT, "catalog/evidence/rewards-evidence-observations.json"));
    const existing = JSON.parse(bytes);
    expect(existing.algorithmVersion).toBe(V6);
    const sourceChanges = evaluatorSourceChange(existing);
    expect(sourceChanges).toEqual(["dependency:node_modules/source-map-js", "dependency:node_modules/undici"]);
    seedRewardsHistoryFixture(bytes, STORE);
    const ledgerPath = freshLedger("current-v6-lineage");
    fs.writeFileSync(ledgerPath, "");
    const before = fs.readFileSync(ledgerPath);
    const catalogBytes = fs.readFileSync(path.join(ROOT, "public/data/catalog.json"));
    const catalogValue = JSON.parse(catalogBytes);
    const runTargets = buildRewardsEvidenceTargets(catalogValue).map(target => ({ ...target, algorithmVersion: V6 }));
    const written = [];
    const logs = [];
    const transport = installTransport({ ledgerPath });
    try {
      await expect(runRewardsEvidenceAuditConstruction({
        options: { mode: "write", generatedAt: new Date().toISOString(), concurrency: 1, timeoutMs: 8_000,
          reconciliation: { parentArtifactBytes: bytes, policy: resolveGovernedRewardsEvidencePolicy({
            parentObservations: existing.observations, targets: runTargets, parserExecution: currentRewardsParserExecution() }) },
          accountedAcquisition: { cards: [BECU], maxStarts: 5, test: { ledgerPath, label: "current-v6-lineage" } }, catalogBytes },
        catalog: catalogValue, freshnessSlaDays: SLA, targets: runTargets, existing, operations: testOperations(written, logs),
      })).rejects.toMatchObject({
        code: "ACQUISITION_EVALUATOR_SOURCE_CHANGED", message: expect.stringContaining(sourceChanges.join(", ")),
      });
    } finally {
      transport.restore();
    }
    expect(transport.calls).toEqual([]);
    expect(startsOn(ledgerPath)).toEqual([]);
    expect(written).toEqual([]);
    expect(fs.readFileSync(ledgerPath)).toEqual(before);
    expect(fs.readFileSync(path.join(ROOT, "catalog/evidence/rewards-evidence-observations.json"))).toEqual(bytes);
  }, 30_000);
});

describe("S3e clean promotion through the real construction (T1–T4)", () => {
  const cards = [COSTCO, ...(PDFTOTEXT ? [ALLIANT] : []), MILEUP];
  const timeoutMs = 4_000;
  let ledgerPath;
  let outcome;
  beforeAll(async () => {
    ledgerPath = freshLedger("main");
    // Costco's second hop answers after 1.5 s: inside its own 4 s deadline, but only because the 5 s
    // same-host pacing wait before it is outside that deadline. Hosts run citi, citi, alliant, citi:
    // the last citi start is paced from the previous citi start (5 s), not from alliant's (2 s).
    outcome = await accountedRun({ cards, ledgerPath, timeoutMs,
      behaviours: { "https://www.citi.com/credit-cards/costco-anywhere-visa-card": { delayMs: 1_500 } } });
  }, 120_000);

  it("T1: each card is fetched fresh, promoted over its v5 parent, and the artifact validates against the ledger", () => {
    const { artifact, run } = outcome;
    expect(run.promotionDecisions.map((decision) => [decision.cardName, decision.decision]).sort())
      .toEqual(cards.map((cardName) => [cardName, "PROMOTED"]).sort());
    for (const cardName of cards) {
      const current = currentFor(artifact, cardName);
      expect(current).toMatchObject({ algorithmVersion: V6, fetchStatus: "OK", httpStatus: 200, semanticStatus: "VERIFIED",
        acquisition: { kind: "ACCOUNTED_ACQUISITION_V1", test: true, grantId: "TEST:s3e", timeoutMs } });
      const [retained] = retainedFor(artifact, cardName);
      expect(retained).toMatchObject({ disposition: "REPLACED_BY_NEW_OBSERVATION",
        observation: { algorithmVersion: "rewards-semantic-evidence-v5" }, promotion: { attemptId: current.acquisition.attemptId } });
    }
    const validation = validateTest(artifact, ledgerPath);
    expect(validation.structuralErrors).toEqual([]);
    expect(validation.acquisitionTest).toBe(true);
    expect(validation.promotedDebt.map((entry) => entry.cardName)).not.toEqual(expect.arrayContaining(cards));
    expect(outcome.written).toHaveLength(1);
  });

  it("T1/M10: promotion takes precedence over the Costco exact-derivative profile (the unselected twin keeps it)", () => {
    expect(retainedFor(outcome.artifact, COSTCO)[0].disposition).toBe("REPLACED_BY_NEW_OBSERVATION");
    expect(retainedFor(outcome.artifact, COSTCO_BUSINESS)[0].disposition).toBe("EXACT_DERIVATIVE");
  });

  it("T2/B1: the observation instant lies inside its last START's window, and Costco's redirect was paced before it", () => {
    for (const cardName of cards) {
      const current = currentFor(outcome.artifact, cardName);
      const last = Date.parse(current.acquisition.starts.at(-1).at);
      const observedAt = Date.parse(current.observedAt);
      expect(observedAt).toBeGreaterThanOrEqual(last);
      expect(observedAt).toBeLessThanOrEqual(last + timeoutMs);
    }
    const costco = currentFor(outcome.artifact, COSTCO);
    expect(costco.redirectCount).toBe(1);
    expect(costco.acquisition.starts.map((start) => start.host)).toEqual(["www.citi.com", "www.citi.com"]);
    expect(Date.parse(costco.observedAt) - Date.parse(costco.acquisition.starts[0].at)).toBeGreaterThan(5_000);
  });

  it("T3/H2: the ledger shows the shared run pacing (A→A, A→B→A) and every request found its START already on the ledger", () => {
    const starts = startsOn(ledgerPath);
    expect(starts).toHaveLength(cards.length + 1);
    const at = starts.map((start) => Date.parse(start.at));
    for (let index = 1; index < starts.length; index += 1) {
      expect(at[index] - at[index - 1]).toBeGreaterThanOrEqual(2_000);
      const previousSameHost = starts.slice(0, index).map((start, position) => [start.host, at[position]])
        .filter(([host]) => host === starts[index].host).at(-1);
      if (previousSameHost) expect(at[index] - previousSameHost[1]).toBeGreaterThanOrEqual(5_000);
    }
    expect(outcome.calls.length).toBe(starts.length);
    expect(outcome.calls.every((call) => call.startedBeforeRequest)).toBe(true);
  });

  it.runIf(PDFTOTEXT)("T4/H3: Alliant's PDF is read by the real extractor after the guard is restored, and promotes", () => {
    expect(currentFor(outcome.artifact, ALLIANT)).toMatchObject({ contentType: "application/pdf", semanticStatus: "VERIFIED",
      acquisition: { starts: [expect.objectContaining({ host: "www.alliantcreditunion.org" })] } });
  });

  it("T23: the written bytes re-validate, and a later run (another timeout, the card not re-fetched) keeps it CURRENT byte-for-byte", async () => {
    const bytes = Buffer.from(JSON.stringify(outcome.artifact, null, 2) + "\n");
    expect(validateTest(JSON.parse(bytes), ledgerPath).structuralErrors).toEqual([]);
    const existing = JSON.parse(bytes);
    const written = [];
    const logs = [];
    const prepared = await runRewardsEvidenceAuditConstruction({
      options: { mode: "prepare", generatedAt: new Date().toISOString(), concurrency: 3, timeoutMs: 9_000, acceptTestAcquisition: true,
        reconciliation: { parentArtifactBytes: bytes, policy: policyFor(existing), newObservations: [] } },
      catalog, freshnessSlaDays: SLA, targets, existing, operations: testOperations(written, logs) });
    expect(prepared.structuralErrors).toEqual([]);
    expect(currentFor(prepared.artifact, COSTCO)).toEqual(currentFor(outcome.artifact, COSTCO));
    // Prepare writes nothing (S3h): its parent is not in the store, so it is resolved from memory, and
    // without those bytes the prepared generation is unavailable, never assumed valid.
    expect(validateTest(prepared.artifact, ledgerPath).structuralErrors)
      .toEqual(["reconciled history: RECONCILIATION_PREDECESSOR_UNAVAILABLE:" + crypto.createHash("sha256").update(bytes).digest("hex")]);
    expect(validateTest(prepared.artifact, ledgerPath, { historyBytesBySha256: new Map([[crypto.createHash("sha256").update(bytes).digest("hex"), bytes]]) })
      .structuralErrors).toEqual([]);
    expect(written).toEqual([]);
  });

  it("T24/H7: a plain --write that would fetch a promoted card refuses before any transport; the bytes are unchanged", async () => {
    const bytes = Buffer.from(JSON.stringify(outcome.artifact, null, 2) + "\n");
    const existing = JSON.parse(bytes);
    const transport = installTransport({ ledgerPath: freshLedger("h7") });
    try {
      await expect(runRewardsEvidenceAuditConstruction({
        options: { mode: "write", generatedAt: new Date().toISOString(), concurrency: 1, timeoutMs: 8_000, limit: 5,
          only: "costco anywhere visa card by citi", acceptTestAcquisition: true,
          reconciliation: { parentArtifactBytes: bytes, policy: policyFor(existing) } },
        catalog, freshnessSlaDays: SLA, targets, existing, operations: testOperations([], []) }))
        .rejects.toThrow(/promoted current evidence; only an accounted run refreshes it/u);
    } finally {
      transport.restore();
    }
    expect(transport.calls).toEqual([]);
    expect(Buffer.from(JSON.stringify(existing, null, 2) + "\n").equals(bytes)).toBe(true);
  });

  it("T24/H7: a replay leaves promoted cards alone (none is replayed, so nothing demotes them)", async () => {
    const bytes = Buffer.from(JSON.stringify(outcome.artifact, null, 2) + "\n");
    const existing = JSON.parse(bytes);
    await expect(runRewardsEvidenceAuditConstruction({
      options: { mode: "replay", generatedAt: new Date().toISOString(), concurrency: 1, timeoutMs: 8_000, acceptTestAcquisition: true,
        reconciliation: { parentArtifactBytes: bytes, policy: policyFor(existing) } },
      catalog, freshnessSlaDays: SLA, targets, existing, operations: testOperations([], []) }))
      .rejects.toThrow(/No contract-matching rewards evidence captures were available for replay/u);
  });

  it("T25/M11/M12: TEST evidence validates only with acceptTestAcquisition; relabelled as production it fails any ledger verification", () => {
    expect(validateRewardsEvidenceArtifact(outcome.artifact, catalog, { freshnessSlaDays: SLA }).structuralErrors)
      .toEqual(expect.arrayContaining([expect.stringMatching(/ACQUISITION_TEST_NOT_ACCEPTED/u)]));
    const relabelled = structuredClone(outcome.artifact);
    for (const observation of relabelled.observations) {
      Object.assign(observation.acquisition, { test: false, grantId: "approved-extension-600-20260910",
        ledgerIdentity: REWARDS_ACQUISITION_PRODUCTION_LEDGER_IDENTITY });
    }
    rehash(relabelled);
    const structural = validateRewardsEvidenceArtifact(relabelled, catalog, { freshnessSlaDays: SLA });
    expect(structural.structuralErrors).toEqual([]);
    expect(structural.acquisitionLedgerVerified).toBe(false);
    expect(validateRewardsEvidenceArtifact(relabelled, catalog, { freshnessSlaDays: SLA, acquisitionLedger: { path: ledgerPath } })
      .structuralErrors).toEqual(expect.arrayContaining([expect.stringMatching(/ACQUISITION_LEDGER_NOT_APPROVED/u)]));
    expect(validateRewardsEvidenceArtifact(relabelled, catalog, { freshnessSlaDays: SLA, requireAcquisitionLedgerVerification: true })
      .structuralErrors).toContain("acquisition ledger verification is required and did not pass");
  });

  it("T26/L14: a replay of a promoted observation carries no acquisition, and one re-added to a replay is refused", () => {
    const promoted = currentFor(outcome.artifact, COSTCO);
    const replay = replayRewardsEvidenceObservation(targetByName.get(COSTCO), promoted);
    expect(Object.hasOwn(replay, "acquisition")).toBe(false);
    expect(replay.replayedFromObservationHash).toBe(stableHash(promoted));
    expect(rewardsAcquisitionBlockErrors({ ...replay, acquisition: promoted.acquisition }, { acceptTestAcquisition: true }))
      .toContain("ACQUISITION_ON_REPLAYED_OBSERVATION");
  });

  it("T28: a promoted current without its promotion record, or with a different one, is not accounted", () => {
    for (const edit of [
      (entry) => { delete entry.promotion; },
      (entry) => { entry.promotion.startsSha256 = "0".repeat(64); },
      (entry) => { entry.disposition = "SEMANTIC_SUCCESSOR_REQUIRED"; },
    ]) {
      const artifact = structuredClone(outcome.artifact);
      edit(retainedFor(artifact, COSTCO)[0]);
      artifact.retainedHistoryHash = crypto.createHash("sha256").update(JSON.stringify(sortKeys(artifact.retainedHistory))).digest("hex");
      const history = validateReconciledRewardsEvidenceHistory({ artifact, targets, acceptTestAcquisition: true });
      expect(history.errors).toContain("PARENT_OBSERVATION_NOT_ACCOUNTED");
    }
  });

  it("X02: a promotion record on a retained entry that is not REPLACED_BY_NEW_OBSERVATION, or repeated, is invalid", () => {
    const history = (artifact) => validateReconciledRewardsEvidenceHistory({ artifact, targets, acceptTestAcquisition: true }).errors;
    expect(history(outcome.artifact)).toEqual([]);
    for (const cardName of [COSTCO_BUSINESS, MILEUP]) {
      const artifact = structuredClone(outcome.artifact);
      // Costco Business is EXACT_DERIVATIVE; MileUp's own entry is promoted: both then carry Costco's record.
      retainedFor(artifact, cardName)[0].promotion = structuredClone(retainedFor(artifact, COSTCO)[0].promotion);
      artifact.retainedHistoryHash = crypto.createHash("sha256").update(JSON.stringify(sortKeys(artifact.retainedHistory))).digest("hex");
      expect(history(artifact)).toContain("ACQUISITION_PROMOTION_RECORD_INVALID");
    }
  });

  it("T15 (validator): the written artifact stops verifying when the ledger gains a START with its attempt id", () => {
    const original = fs.readFileSync(ledgerPath);
    const attemptId = currentFor(outcome.artifact, MILEUP).acquisition.attemptId;
    try {
      fs.appendFileSync(ledgerPath, JSON.stringify({ type: "START", at: new Date().toISOString(),
        campaign: currentFor(outcome.artifact, MILEUP).acquisition.campaign, host: "www.citi.com",
        transport: accountedStartAttribution(attemptId, 2) }) + "\n");
      expect(validateTest(outcome.artifact, ledgerPath).structuralErrors)
        .toEqual(expect.arrayContaining([expect.stringMatching(/ACQUISITION_LEDGER_ATTRIBUTION_MISMATCH/u)]));
    } finally {
      fs.writeFileSync(ledgerPath, original);
    }
    expect(validateTest(outcome.artifact, ledgerPath).structuralErrors).toEqual([]);
  });

  it("T22: a block copied onto another card, a duplicated attempt id, or edited STARTs are refused structurally", () => {
    const costco = currentFor(outcome.artifact, COSTCO);
    const mileup = currentFor(outcome.artifact, MILEUP);
    expect(rewardsAcquisitionBlockErrors({ ...mileup, acquisition: costco.acquisition }, { acceptTestAcquisition: true }))
      .toEqual(expect.arrayContaining(["ACQUISITION_ATTEMPT_ID_NOT_DERIVED"]));
    const duplicated = structuredClone(outcome.artifact);
    const twin = structuredClone(currentFor(duplicated, COSTCO));
    twin.observedAt = new Date(Date.parse(twin.observedAt) + 1).toISOString();
    debtFor(duplicated, COSTCO) ?? duplicated.policyDebt.push({ schemaVersion: 1, disposition: "SEMANTIC_SUCCESSOR_REQUIRED",
      archivedAt: new Date().toISOString(), targetHash: "0".repeat(64), observation: twin });
    expect(validateReconciledRewardsEvidenceHistory({ artifact: duplicated, targets, acceptTestAcquisition: true }).errors)
      .toContain("ACQUISITION_ATTEMPT_ID_REUSED");
    const edited = structuredClone(costco);
    edited.acquisition.starts[1].host = "online.citi.com";
    expect(rewardsAcquisitionBlockErrors(edited, { acceptTestAcquisition: true })).toContain("ACQUISITION_HOPS_MISMATCH");
    const dropped = structuredClone(costco);
    dropped.acquisition.starts.pop();
    expect(rewardsAcquisitionBlockErrors(dropped, { acceptTestAcquisition: true })).toContain("ACQUISITION_HOPS_MISMATCH");
    for (const shift of [-1, costco.acquisition.timeoutMs + 1]) {
      const moved = structuredClone(costco);
      moved.observedAt = new Date(Date.parse(costco.acquisition.starts.at(-1).at) + shift).toISOString();
      expect(rewardsAcquisitionBlockErrors(moved, { acceptTestAcquisition: true })).toContain("ACQUISITION_OBSERVED_OUTSIDE_WINDOW");
    }
  });

  it("C3: a block's own timeout is bound into its attempt id", () => {
    const costco = structuredClone(currentFor(outcome.artifact, COSTCO));
    costco.acquisition.timeoutMs = 9_000;
    expect(rewardsAcquisitionBlockErrors(costco, { acceptTestAcquisition: true })).toContain("ACQUISITION_ATTEMPT_ID_NOT_DERIVED");
  });
});

function sortKeys(value) {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
      .map(([key, nested]) => [key, sortKeys(nested)]));
  }
  return value;
}

describe("S3e promotion predicates, one refusal each (T6–T15)", () => {
  let ledgerPath;
  let becu;
  beforeAll(async () => {
    ledgerPath = freshLedger("predicates");
    becu = await directRun({ cards: [BECU], ledgerPath });
  }, 60_000);

  it("control: this run's own observation promotes", () => {
    expect(decisionFor(reconcileWith({ newObservations: becu.fetched, promotionAuthority: becu.authority }), BECU))
      .toMatchObject({ decision: "PROMOTED" });
  });

  it("T6: without an authority the replacement stays policy debt, as before D-C7-1", () => {
    const reconciliation = reconcileWith({ newObservations: becu.fetched, promotionAuthority: null });
    expect(reconciliation.promotionDecisions).toEqual([]);
    expect(reconciliation.observations.find((observation) => observation.cardName === BECU)).toBeUndefined();
    expect(reconciliation.policyDebt.map((entry) => entry.observation.cardName)).toContain(BECU);
  });

  it("T7: a look-alike authority is not one", () => {
    const [observation] = becu.fetched;
    const forged = { decide: () => ({ promote: true, promotion: { attemptId: observation.acquisition.attemptId, startsSha256: "0".repeat(64) } }) };
    expect(decisionFor(reconcileWith({ newObservations: becu.fetched, promotionAuthority: forged }), BECU))
      .toEqual({ cardName: BECU, decision: "REFUSED", kind: "PROMOTE_OVER_V5", reason: "PROMOTION_AUTHORITY_UNRECOGNIZED" });
  });

  it("T8: a copy of this run's observation is not this run's observation", () => {
    expect(decisionFor(reconcileWith({ newObservations: [structuredClone(becu.fetched[0])], promotionAuthority: becu.authority }), BECU))
      .toMatchObject({ decision: "REFUSED", reason: "PROMOTION_NOT_THIS_RUN" });
  });

  it("T12: a replayed or revalidated observation never promotes, even this run's own object", () => {
    const [observation] = becu.fetched;
    for (const [field, reason] of [["replayedFromObservationHash", "PROMOTION_REPLAYED"], ["conditionalRevalidation", "PROMOTION_CONDITIONAL"]]) {
      observation[field] = "x";
      try {
        expect(decisionFor(reconcileWith({ newObservations: becu.fetched, promotionAuthority: becu.authority }), BECU)).toMatchObject({ reason });
      } finally {
        delete observation[field];
      }
    }
  });

  it("T13: a parent that is not v5 is not replaced", () => {
    const parent = structuredClone(PARENT);
    parent.observations.find((observation) => observation.cardName === BECU).algorithmVersion = V6;
    delete parent.observationsHash;
    expect(decisionFor(reconcileWith({ newObservations: becu.fetched, promotionAuthority: becu.authority, parent }), BECU))
      .toMatchObject({ reason: "PROMOTION_PARENT_NOT_V5" });
  });

  it("T14: without a valid policy for the evaluator running now nothing promotes", () => {
    expect(decisionFor(reconcileWith({ newObservations: becu.fetched, promotionAuthority: becu.authority, policy: null }), BECU))
      .toMatchObject({ reason: "PROMOTION_POLICY_INVALID" });
  });

  it("T9/T10/T11: a 304, a 203 and an unverified 200 are recorded with their STARTs and never promote", async () => {
    const url = targetByName.get(BECU).sourceUrl;
    const body = RESPONSES.get(url).body;
    for (const [response, reason] of [
      [{ status: 304, headers: {}, body: Buffer.alloc(0) }, "PROMOTION_FETCH_NOT_OK"],
      [{ status: 203, headers: { "content-type": "text/html" }, body }, "PROMOTION_HTTP_NOT_200"],
      [{ status: 200, headers: { "content-type": "text/html" }, body: Buffer.from("<html><body>BECU Cash Back Credit Card</body></html>") },
        "PROMOTION_NOT_VERIFIED"],
    ]) {
      const run = await directRun({ cards: [BECU], ledgerPath: freshLedger("status"), behaviours: { [url]: { response } } });
      expect(run.fetched[0].acquisition.starts).toHaveLength(1);
      expect(Object.hasOwn(run.fetched[0], "conditionalRevalidation")).toBe(false);
      expect(decisionFor(reconcileWith({ newObservations: run.fetched, promotionAuthority: run.authority }), BECU)).toMatchObject({ reason });
    }
  }, 60_000);

  it("T15: an extra START with the attempt id, a rewritten baseline, or a clock set back refuses promotion", async () => {
    const extra = await directRun({ cards: [BECU], ledgerPath: freshLedger("extra") });
    const [observation] = extra.fetched;
    fs.appendFileSync(extra.ledgerPath, JSON.stringify({ ...observation.acquisition.starts[0], transport: accountedStartAttribution(observation.acquisition.attemptId, 2) }) + "\n");
    expect(decisionFor(reconcileWith({ newObservations: extra.fetched, promotionAuthority: extra.authority }), BECU).reason)
      .toMatch(/PROMOTION_LEDGER_MISMATCH:.*ACQUISITION_LEDGER_ATTRIBUTION_MISMATCH/u);

    const rewrittenPath = freshLedger("rewritten", seedStarts(1));
    const rewritten = await directRun({ cards: [BECU], ledgerPath: rewrittenPath });
    fs.writeFileSync(rewrittenPath, fs.readFileSync(rewrittenPath, "utf8").replace("seed.example", "seed.examplf"));
    expect(decisionFor(reconcileWith({ newObservations: rewritten.fetched, promotionAuthority: rewritten.authority }), BECU).reason)
      .toMatch(/ACQUISITION_BASELINE_REWRITTEN/u);

    const future = await directRun({ cards: [BECU], ledgerPath: freshLedger("future", seedStarts(1, "2099-01-01T00:00:00.000Z")) });
    expect(decisionFor(reconcileWith({ newObservations: future.fetched, promotionAuthority: future.authority }), BECU).reason)
      .toMatch(/ACQUISITION_CLOCK_REGRESSION/u);
  }, 60_000);

  it("T27 (old STARTs): an earlier run's observation never promotes under a later run's authority", async () => {
    const later = await directRun({ cards: [BECU], ledgerPath: freshLedger("later") });
    expect(decisionFor(reconcileWith({ newObservations: becu.fetched, promotionAuthority: later.authority }), BECU))
      .toMatchObject({ reason: "PROMOTION_NOT_THIS_RUN" });
  }, 60_000);
});

describe("S3e transport guard, budget and interrupted runs (T5, T17, T27, C6)", () => {
  it("T5/H4: an unadmitted request aborts the whole run; nothing is written and earlier cards are not kept", async () => {
    const ledgerPath = freshLedger("rogue");
    const paypal = targetByName.get(PAYPAL).sourceUrl;
    const outcome = accountedRun({ cards: [BECU, PAYPAL], ledgerPath,
      behaviours: { [paypal]: { before: () => https.request({ hostname: "www.paypal.com", path: "/second" }).end() } } });
    await expect(outcome).rejects.toMatchObject({ code: "ACQUISITION_TRANSPORT_UNADMITTED" });
    expect(startsOn(ledgerPath)).toHaveLength(2);
  }, 60_000);

  it("T5/H4: a refusal a library swallowed still aborts the run (the guard's violation log)", async () => {
    const ledgerPath = freshLedger("swallowed");
    const becu = targetByName.get(BECU).sourceUrl;
    const written = [];
    await expect(accountedRun({ cards: [BECU], ledgerPath, operations: testOperations(written, []),
      behaviours: { [becu]: { before: () => { try { dnsModule.promises.resolve4("www.becu.org"); } catch { /* swallowed */ } } } } }))
      .rejects.toMatchObject({ code: "ACQUISITION_TRANSPORT_UNADMITTED" });
    expect(written).toEqual([]);
  }, 60_000);

  it("M12: in TEST, even the admitted request's own TLS connection is refused (nothing but the substitute can answer)", async () => {
    const ledgerPath = freshLedger("tls");
    const becu = targetByName.get(BECU).sourceUrl;
    const written = [];
    // Were it allowed, it would reach only a closed local port: the lookup is pinned to 127.0.0.1:9.
    const duringRequest = () => {
      tls.connect({ host: "www.becu.org", servername: "www.becu.org", port: 9, lookup: (_host, _options, callback) => callback(null, "127.0.0.1", 4) })
        .on("error", () => {});
    };
    await expect(accountedRun({ cards: [BECU], ledgerPath, operations: testOperations(written, []), behaviours: { [becu]: { duringRequest } } }))
      .rejects.toMatchObject({ code: "ACQUISITION_TRANSPORT_UNADMITTED" });
    expect(written).toEqual([]);
  }, 60_000);

  it("T17/M9: the run budget reserves a whole chain per card; a card that no longer fits is not attempted", async () => {
    const ledgerPath = freshLedger("budget");
    const { artifact, run } = await accountedRun({ cards: [BECU, PAYPAL, SYNCHRONY], maxStarts: 6, ledgerPath });
    expect(run.notAttempted).toEqual([SYNCHRONY]);
    expect(run.startsSpent).toBe(2);
    expect(startsOn(ledgerPath)).toHaveLength(2);
    expect(currentFor(artifact, BECU)).toBeDefined();
    expect(currentFor(artifact, SYNCHRONY)).toBeUndefined();
    expect(retainedFor(artifact, SYNCHRONY)[0].disposition).toBe("SEMANTIC_SUCCESSOR_REQUIRED");
  }, 60_000);

  it("C6: when another consumer spends the allowance mid-run, the next card is not attempted and the fetched cards are kept", async () => {
    const ledgerPath = freshLedger("contended", seedStarts(294));
    const becu = targetByName.get(BECU).sourceUrl;
    const foreign = () => fs.appendFileSync(ledgerPath, seedStarts(3).replaceAll("\"seed\"", "\"pilot-real-page-registration-other\""));
    const { artifact, run } = await accountedRun({ cards: [BECU, PAYPAL], maxStarts: 6, ledgerPath, behaviours: { [becu]: { before: foreign } } });
    expect(run.notAttempted).toEqual([PAYPAL]);
    expect(run.promotionDecisions).toEqual([expect.objectContaining({ cardName: BECU, decision: "PROMOTED" })]);
    expect(currentFor(artifact, BECU)).toBeDefined();
  }, 60_000);

  it("T27/L16: a failed write leaves its STARTs spent and nothing written; a re-run with a new nonce promotes", async () => {
    const ledgerPath = freshLedger("interrupted");
    const failing = rewardsEvidenceAuditOperations({ writeArtifact: () => { throw new Error("disk full"); }, log: () => {}, logError: () => {}, setExitCode: () => {} });
    await expect(accountedRun({ cards: [BECU], ledgerPath, operations: failing })).rejects.toThrow("disk full");
    expect(startsOn(ledgerPath)).toHaveLength(1);
    const rerun = await accountedRun({ cards: [BECU], ledgerPath });
    expect(rerun.run.promotionDecisions).toEqual([expect.objectContaining({ decision: "PROMOTED" })]);
    const campaigns = new Set(startsOn(ledgerPath).map((start) => start.campaign));
    expect(campaigns.size).toBe(2);
    expect(currentFor(rerun.artifact, BECU).acquisition.starts).toHaveLength(1);
  }, 60_000);

  it("T27/L16: a ledger that becomes unreadable mid-run aborts it after its first card; nothing is written", async () => {
    const ledgerPath = freshLedger("torn");
    const becu = targetByName.get(BECU).sourceUrl;
    const written = [];
    await expect(accountedRun({ cards: [BECU, PAYPAL], ledgerPath, operations: testOperations(written, []),
      behaviours: { [becu]: { before: () => fs.appendFileSync(ledgerPath, "{torn\n") } } }))
      .rejects.toMatchObject({ code: "ACQUISITION_ACCOUNTING_UNREADABLE" });
    expect(written).toEqual([]);
    expect(startsOn(ledgerPath)).toHaveLength(1);
  }, 60_000);
});

describe("S3e refusals before any START (T18, T19, C2, M12)", () => {
  const refusedWithNothingSpent = async (options, pattern) => {
    const ledgerPath = options.ledgerPath ?? freshLedger("refused");
    await expect(accountedRun({ ledgerPath, ...options })).rejects.toThrow(pattern);
    expect(startsOn(ledgerPath)).toEqual([]);
  };

  it("T18: a v6, promoted or missing parent, inherited policy debt, or a run budget outside [5, remaining] refuses", async () => {
    const v6Parent = structuredClone(PARENT);
    v6Parent.observations.find((observation) => observation.cardName === BECU).algorithmVersion = V6;
    delete v6Parent.observationsHash;
    await refusedWithNothingSpent({ cards: [BECU], parentBytes: Buffer.from(JSON.stringify(v6Parent)) }, /ACQUISITION_CARD_INELIGIBLE: .*CURRENT_NOT_PROMOTABLE/u);
    const missing = structuredClone(PARENT);
    missing.observations = missing.observations.filter((observation) => observation.cardName !== BECU);
    delete missing.observationsHash;
    await refusedWithNothingSpent({ cards: [BECU], parentBytes: Buffer.from(JSON.stringify(missing)) }, /ACQUISITION_CARD_INELIGIBLE: .*NO_UNRESOLVED_HISTORY/u);
    await refusedWithNothingSpent({ cards: [BECU], maxStarts: 4 }, /ACQUISITION_RUN_BUDGET_INVALID/u);
    await refusedWithNothingSpent({ cards: [BECU], maxStarts: 400 }, /ACQUISITION_RUN_BUDGET_INVALID/u);
    await refusedWithNothingSpent({ cards: [BECU, BECU.replace("BECU", "Nope")] }, /not an allowed target/u);

    // Inherited policy debt now arises only from a non-accounted replacement (S3f: accounted refusals
    // are attempts), so the debt parent is built by the non-writing prepare construction.
    const fetched = (await directRun({ cards: [BECU], ledgerPath: freshLedger("debt-source") })).fetched[0];
    const { acquisition: _acquisition, ...unaccounted } = fetched;
    const prepared = await runRewardsEvidenceAuditConstruction({
      options: { mode: "prepare", generatedAt: new Date().toISOString(), concurrency: 1, timeoutMs: 8_000,
        reconciliation: { parentArtifactBytes: PARENT_BYTES, policy: policyFor(PARENT), newObservations: [unaccounted] } },
      catalog, freshnessSlaDays: SLA, targets, existing: PARENT, operations: testOperations([], []) });
    expect(debtFor(prepared.artifact, BECU)).toBeDefined();
    const withDebtBytes = Buffer.from(JSON.stringify(prepared.artifact, null, 2) + "\n");
    await refusedWithNothingSpent({ cards: [BECU], parentBytes: withDebtBytes }, /ACQUISITION_CARD_INELIGIBLE: .*INHERITED_POLICY_DEBT/u);
  }, 90_000);

  it("C2: an accounted run refuses a construction handed a substitute fetch or validator", async () => {
    for (const substitute of [{ fetchObservation: async () => ({}) }, { validateArtifact: () => ({ structuralErrors: [] }) }]) {
      const operations = { ...testOperations([], []), ...substitute };
      await refusedWithNothingSpent({ cards: [BECU], operations }, /ACQUISITION_OPERATIONS_SUBSTITUTED/u);
    }
  });

  it("M12: a TEST ledger at the approved path or outside the temporary directory is refused; production never runs under the test runner", () => {
    const selected = [targetByName.get(BECU)];
    const eligibility = eligibilityFor(PARENT, selected);
    for (const ledgerPath of [APPROVED_ACQUISITION_LEDGER, path.join(ROOT, "scripts", "s3e-refused.jsonl")]) {
      expect(() => preflightAccountedRewardsAcquisition({ selected, eligibility, maxStarts: 5, timeoutMs: 8_000, test: { ledgerPath, label: "x" } }))
        .toThrow(expect.objectContaining({ code: "ACQUISITION_TEST_LEDGER_REFUSED" }));
    }
    expect(() => preflightAccountedRewardsAcquisition({ selected, eligibility, maxStarts: 5, timeoutMs: 8_000 }))
      .toThrow(expect.objectContaining({ code: "ACQUISITION_PRODUCTION_UNDER_TEST_RUNNER" }));
  });

  it("M12: the canonical audit entry refuses TEST acquisition and ledger selection", async () => {
    for (const extra of [{ accountedAcquisition: { cards: [BECU], maxStarts: 5, test: { ledgerPath: freshLedger("entry"), label: "x" } } },
      { acceptTestAcquisition: true }, { acquisitionLedger: { path: "/tmp/x" } },
      // S3h: the canonical entry reads and writes only the repository's history store.
      { historyStore: "/tmp/x" }, { historyStorePaths: ["/tmp/x"] }, { historyBytesBySha256: new Map() }]) {
      await expect(runRewardsEvidenceAudit({ mode: "write", ...extra })).rejects.toThrow(/not accepted by the canonical audit entry/u);
    }
  });

  it("T19/M9: the CLI takes an exact card allowlist and a start budget, and nothing that widens the run", () => {
    expect(parseRewardsEvidenceAuditArgs(["--write", "--accounted-acquisition", "--card", BECU, "--card", PAYPAL, "--max-starts", "10"]))
      .toMatchObject({ mode: "write", concurrency: 1, accountedAcquisition: { cards: [BECU, PAYPAL], maxStarts: 10 } });
    const refused = [
      ["--write", "--accounted-acquisition", "--card", BECU],
      ["--write", "--accounted-acquisition", "--card", BECU, "--card", BECU, "--max-starts", "10"],
      ["--write", "--accounted-acquisition", "--card", BECU, "--max-starts", "10", "--only", "becu"],
      ["--write", "--accounted-acquisition", "--card", BECU, "--max-starts", "10", "--limit", "3"],
      ["--write", "--accounted-acquisition", "--card", BECU, "--max-starts", "10", "--concurrency", "2"],
      ["--write", "--accounted-acquisition", "--card", BECU, "--max-starts", "10", "--cohort", "promoted"],
      ["--replay", "--accounted-acquisition", "--card", BECU, "--max-starts", "10"],
      ["--write", "--card", BECU, "--max-starts", "10"],
    ];
    for (const args of refused) expect(() => parseRewardsEvidenceAuditArgs(args)).toThrow();
    expect(Object.hasOwn(parseRewardsEvidenceAuditArgs(["--write", "--accounted-acquisition", "--card", BECU, "--max-starts", "10"])
      .accountedAcquisition, "test")).toBe(false);
  });

  it("C7/R3-3: the dry-run authority promotes only the synthetic TEST observations it built, which production validation refuses", () => {
    const [failed, promoted] = accountedDryRuns([targetByName.get(BECU)], { timeoutMs: 8_000 });
    // The failed outcome runs under an authority that promotes nothing (S3f: accounted refusals are attempts).
    expect(failed.authority.decide(failed.observations[0])).toMatchObject({ promote: false });
    expect(promoted.observations[0].acquisition).toMatchObject({ test: true, grantId: "TEST:dry-run" });
    expect(decisionFor(reconcileWith({ newObservations: promoted.observations, promotionAuthority: promoted.authority }), BECU))
      .toMatchObject({ decision: "PROMOTED" });
    expect(rewardsAcquisitionBlockErrors(promoted.observations[0])).toContain("ACQUISITION_TEST_NOT_ACCEPTED");
    const copy = [{ ...promoted.observations[0] }];
    expect(decisionFor(reconcileWith({ newObservations: copy, promotionAuthority: promoted.authority }), BECU))
      .toMatchObject({ reason: "PROMOTION_NOT_THIS_RUN" });
  });

  it("R3-1: a run starts only from this module's own preflight; a hand-built one (even naming the approved ledger) spends nothing", async () => {
    const ledgerPath = freshLedger("handmade");
    const transport = installTransport({ ledgerPath });
    try {
      for (const preflight of [
        { ledgerPath, runNonce: "a".repeat(32), campaign: REWARDS_ACQUISITION_CAMPAIGN_PREFIX + "a".repeat(32), test: null },
        { ledgerPath: APPROVED_ACQUISITION_LEDGER, runNonce: "a".repeat(32), campaign: REWARDS_ACQUISITION_CAMPAIGN_PREFIX + "a".repeat(32), test: null },
        { ledgerPath, runNonce: "a".repeat(32), campaign: REWARDS_ACQUISITION_CAMPAIGN_PREFIX + "a".repeat(32), test: { ledgerPath, label: "x" } },
      ]) {
        await expect(runAccountedRewardsAcquisition({ preflight, selected: [targetByName.get(BECU)], maxStarts: 5, timeoutMs: 8_000,
          freshnessSlaDays: SLA })).rejects.toMatchObject({ code: "ACQUISITION_PREFLIGHT_REQUIRED" });
      }
    } finally {
      transport.restore();
    }
    expect(transport.calls).toEqual([]);
    expect(startsOn(ledgerPath)).toEqual([]);
  });

  it("N2: a preflight is single-use; a second run from it spends nothing and leaves the first run's promotions intact", async () => {
    const ledgerPath = freshLedger("reused");
    const selected = [targetByName.get(BECU)];
    const preflight = preflightAccountedRewardsAcquisition({ selected, eligibility: eligibilityFor(PARENT, selected), maxStarts: 5, timeoutMs: 8_000,
      test: { ledgerPath, label: "reused" } });
    const transport = installTransport({ ledgerPath });
    try {
      const first = await runAccountedRewardsAcquisition({ preflight, selected, maxStarts: 5, timeoutMs: 8_000, freshnessSlaDays: SLA });
      await expect(runAccountedRewardsAcquisition({ preflight, selected, maxStarts: 5, timeoutMs: 8_000, freshnessSlaDays: SLA }))
        .rejects.toMatchObject({ code: "ACQUISITION_PREFLIGHT_REQUIRED" });
      expect(startsOn(ledgerPath)).toHaveLength(1);
      expect(transport.calls).toHaveLength(1);
      expect(decisionFor(reconcileWith({ newObservations: first.fetched, promotionAuthority: first.authority }), BECU))
        .toMatchObject({ decision: "PROMOTED" });
    } finally {
      transport.restore();
    }
  }, 60_000);

  it("N1: the dry run's synthetic observations cannot be edited in place", () => {
    const [, promoted] = accountedDryRuns([targetByName.get(BECU)], { timeoutMs: 8_000 });
    const [observation] = promoted.observations;
    expect(() => { observation.semanticStatus = "EVIDENCE_DEBT"; }).toThrow(TypeError);
    expect(() => { observation.acquisition.test = false; }).toThrow(TypeError);
    expect(() => { observation.acquisition.starts[0].host = "evil.example"; }).toThrow(TypeError);
  });

  it("R3-2 (X01): a dry run that fails refuses the run before any START", async () => {
    // Targets that no longer match the catalog's source registry: the artifact the run would write
    // is invalid whatever it fetches, so the dry runs catch it before anything is spent.
    const drifted = targets.map((target) => (target.cardName === PAYPAL ? { ...target, sourcePolicyHash: "0".repeat(64) } : target));
    const ledgerPath = freshLedger("dry-run");
    await expect(accountedRun({ cards: [BECU], ledgerPath, runTargets: drifted }))
      .rejects.toThrow(/dry run \(FAILED\) failed before any request/u);
    expect(startsOn(ledgerPath)).toEqual([]);
  });
});

describe("S3e structural checks the main paths do not reach (R3-2)", () => {
  const becuBlock = async () => {
    const run = await directRun({ cards: [BECU], ledgerPath: freshLedger("structural", seedStarts(2)) });
    return run;
  };

  it("X08: a production-labelled block must carry the approved grant and the approved ledger identity", async () => {
    const [observation] = (await becuBlock()).fetched;
    const production = { ...observation, acquisition: { ...observation.acquisition, test: false,
      grantId: "approved-extension-600-20260910", ledgerIdentity: REWARDS_ACQUISITION_PRODUCTION_LEDGER_IDENTITY } };
    expect(rewardsAcquisitionBlockErrors(production)).toEqual([]);
    expect(rewardsAcquisitionBlockErrors({ ...production, acquisition: { ...production.acquisition, ledgerIdentity: "0".repeat(64) } }))
      .toEqual(["ACQUISITION_GRANT_INVALID"]);
    expect(rewardsAcquisitionBlockErrors({ ...production, acquisition: { ...production.acquisition, grantId: "original-300" } }))
      .toEqual(["ACQUISITION_GRANT_INVALID"]);
  }, 60_000);

  it("X06: a baseline that claims the attempt's own STARTs is refused", async () => {
    const run = await becuBlock();
    const [observation] = run.fetched;
    const bytes = fs.readFileSync(run.ledgerPath);
    const moved = { ...observation.acquisition, baseline: { byteLength: bytes.length, prefixSha256: sha256(bytes), starts: 3 } };
    expect(verifyRewardsAcquisitionAgainstLedger(observation.acquisition, { ledgerPath: run.ledgerPath, acceptTestAcquisition: true })).toEqual([]);
    expect(verifyRewardsAcquisitionAgainstLedger(moved, { ledgerPath: run.ledgerPath, acceptTestAcquisition: true }))
      .toEqual(["ACQUISITION_START_BEFORE_BASELINE"]);
  }, 60_000);

  it("X03: a legacy (non-reconciled) artifact never carries an acquisition block", async () => {
    const [observation] = (await becuBlock()).fetched;
    const legacy = structuredClone(PARENT);
    legacy.observations.find((entry) => entry.cardName === BECU).acquisition = observation.acquisition;
    rehash(legacy);
    expect(validateRewardsEvidenceArtifact(PARENT, catalog, { freshnessSlaDays: SLA }).structuralErrors)
      .not.toContain("acquisition blocks are carried only by a reconciled artifact");
    expect(validateRewardsEvidenceArtifact(legacy, catalog, { freshnessSlaDays: SLA }).structuralErrors)
      .toContain("acquisition blocks are carried only by a reconciled artifact");
  }, 60_000);

  it("X04: a registration attempt outside its own namespace is a violation", () => {
    const ledgerPath = freshLedger("outside");
    fs.writeFileSync(ledgerPath, "");
    const attempts = [{ attemptId: "9".repeat(32), campaign: "someone-else-" + "9".repeat(32),
      baseline: { starts: 0, byteLength: 0, prefixSha256: sha256("") }, maximumStarts: 1, startsAdmitted: 0 }];
    expect(reconcileAccountedCapturesForConsumer({ ledgerPath, attempts, consumer: "registration" }).violations)
      .toEqual(["CAMPAIGN_OUTSIDE_NAMESPACE:" + "9".repeat(32)]);
    expect(reconcileAccountedCapturesForConsumer({ ledgerPath, consumer: "registration",
      attempts: [{ ...attempts[0], campaign: ACCOUNTED_CONSUMER_CAMPAIGN_PREFIXES.registration + "9".repeat(32) }] }).violations).toEqual([]);
  });
});

describe("S3e consumer namespaces on one ledger (T20, T21, C1)", () => {
  const rewardsStart = (ledgerPath) => {
    const attemptId = crypto.randomBytes(16).toString("hex");
    const scheduler = createAccountedRequestScheduler({ ledgerPath, campaign: REWARDS_ACQUISITION_CAMPAIGN_PREFIX + "a".repeat(32), attemptId,
      maximumStarts: 1, sameHostDelayMs: 0, anyHostDelayMs: 0 });
    return scheduler("www.citi.com", async () => {}).then(() => { scheduler.close(); return attemptId; });
  };

  it("T20: a rewards START does not stop registration captures; without the consumer filter it would (as before)", async () => {
    const ledgerPath = freshLedger("shared");
    await rewardsStart(ledgerPath);
    expect(reconcileAccountedCaptures({ ledgerPath, attempts: [] }).violations).toEqual([expect.stringMatching(/^UNATTRIBUTED_START:/u)]);
    expect(reconcileAccountedCapturesForConsumer({ ledgerPath, attempts: [], consumer: "registration" }).violations).toEqual([]);
    const journalDirectory = path.join(fs.realpathSync(TMP), "journal-" + crypto.randomUUID());
    const runtimeLedger = { db: { prepare: () => ({ get: () => ({ row: 0 }), all: () => [] }) } };
    const journal = reconcileRegistrationJournal({ journalDirectory, acquisitionLedgerPath: ledgerPath, runtimeLedger });
    expect(journal).toMatchObject({ violations: [], stopsInForce: [] });
  });

  it("T20: a START in no registered namespace is still unattributed for registration", async () => {
    const ledgerPath = freshLedger("unknown");
    const scheduler = createAccountedRequestScheduler({ ledgerPath, campaign: "someone-else", attemptId: "b".repeat(32),
      maximumStarts: 1, sameHostDelayMs: 0, anyHostDelayMs: 0 });
    await scheduler("www.citi.com", async () => {});
    scheduler.close();
    expect(reconcileAccountedCapturesForConsumer({ ledgerPath, attempts: [], consumer: "registration" }).violations)
      .toEqual([expect.stringMatching(/^UNATTRIBUTED_START:/u)]);
  });

  it("C1: a START naming a known registration attempt under a rewards campaign is still a campaign mismatch", async () => {
    const ledgerPath = freshLedger("mismatch");
    const attemptId = "c".repeat(32);
    const scheduler = createAccountedRequestScheduler({ ledgerPath, campaign: REWARDS_ACQUISITION_CAMPAIGN_PREFIX + "d".repeat(32), attemptId,
      maximumStarts: 1, sameHostDelayMs: 0, anyHostDelayMs: 0 });
    await scheduler("www.paypal.com", async () => {});
    scheduler.close();
    const attempts = [{ attemptId, campaign: ACCOUNTED_CONSUMER_CAMPAIGN_PREFIXES.registration + attemptId,
      baseline: { starts: 0, byteLength: 0, prefixSha256: sha256("") }, maximumStarts: 0, startsAdmitted: null }];
    expect(reconcileAccountedCapturesForConsumer({ ledgerPath, attempts, consumer: "registration" }).violations)
      .toEqual(expect.arrayContaining(["CAMPAIGN_MISMATCH:" + attemptId, "ALLOWANCE_EXCEEDED:" + attemptId]));
  });

  it("T21 (i): a block citing copied registration STARTs is outside the rewards namespace", () => {
    const target = targetByName.get(PAYPAL);
    const identity = { ...target, algorithmVersion: V6 };
    const runNonce = "e".repeat(32);
    const attemptId = deriveRewardsAcquisitionAttemptId({ runNonce, cardName: PAYPAL, sourceUrl: target.sourceUrl,
      identityHash: rewardsAcquisitionIdentityHash(identity), timeoutMs: 8_000 });
    const campaign = ACCOUNTED_CONSUMER_CAMPAIGN_PREFIXES.registration + attemptId;
    const observation = { ...identity, fetchStatus: "OK", observedAt: "2026-09-26T00:00:01.000Z", redirectCount: 0, redirectHosts: ["www.paypal.com"],
      acquisition: { schemaVersion: 1, kind: "ACCOUNTED_ACQUISITION_V1", grantId: "TEST:x", ledgerIdentity: "0".repeat(64), test: true,
        campaign, runNonce, attemptId, timeoutMs: 8_000, baseline: { starts: 0, byteLength: 0, prefixSha256: sha256("") },
        starts: [{ type: "START", at: "2026-09-26T00:00:00.000Z", campaign, host: "www.paypal.com", transport: accountedStartAttribution(attemptId, 1) }] } };
    expect(rewardsAcquisitionBlockErrors(observation, { acceptTestAcquisition: true })).toEqual(["ACQUISITION_CAMPAIGN_OUTSIDE_NAMESPACE"]);
  });

  it("T21 (ii): the rewards campaign with an attempt id that is not derived is refused on its own", () => {
    const target = targetByName.get(PAYPAL);
    const identity = { ...target, algorithmVersion: V6 };
    const runNonce = "f".repeat(32);
    const attemptId = "1".repeat(32);
    const campaign = REWARDS_ACQUISITION_CAMPAIGN_PREFIX + runNonce;
    const observation = { ...identity, fetchStatus: "OK", observedAt: "2026-09-26T00:00:01.000Z", redirectCount: 0, redirectHosts: ["www.paypal.com"],
      acquisition: { schemaVersion: 1, kind: "ACCOUNTED_ACQUISITION_V1", grantId: "TEST:x", ledgerIdentity: "0".repeat(64), test: true,
        campaign, runNonce, attemptId, timeoutMs: 8_000, baseline: { starts: 0, byteLength: 0, prefixSha256: sha256("") },
        starts: [{ type: "START", at: "2026-09-26T00:00:00.000Z", campaign, host: "www.paypal.com", transport: accountedStartAttribution(attemptId, 1) }] } };
    expect(rewardsAcquisitionBlockErrors(observation, { acceptTestAcquisition: true })).toEqual(["ACQUISITION_ATTEMPT_ID_NOT_DERIVED"]);
  });
});
