// C7 reconciliation candidate: lossless, deterministic, non-adopting, never fresh. The inputs are the
// authentic pinned pre-adoption observations and catalog; the v5 history is read by the pinned v5
// interpreter under a network-denied sandbox, as in the successor ledger's own tests.
import crypto from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { beforeAll, describe, expect, it } from "vitest";

import { stableHash, validateRewardsEvidenceArtifact } from "./catalog-rewards-evidence-audit.mjs";
import { buildRewardsEvidenceReceipt, rewardsSurfaceFromContract } from "./generate-rewards-evidence-receipt.mjs";
import { interpretHistoricalV5 } from "./rewards-evidence-successor-ledger.mjs";
import { canonicalRewardsEvidenceHistoryHash } from "./rewards-evidence-reconciliation.mjs";
import {
  C7_AS_OF_FLOOR,
  C7_DISPOSITIONS,
  buildC7CandidateCatalog,
  buildC7ReconciliationCandidate,
} from "./rewards-evidence-c7-reconciliation-candidate.mjs";
import { historicalV5PromotionFixture } from "./test-helpers/rewards-history-fixture.mjs";
import { validateRewardsEvidenceReceipt } from "../src/modules/rewardsEvidenceRuntime.js";

const darwinSandbox = process.platform === "darwin" && fs.existsSync("/usr/bin/sandbox-exec");
const sha256 = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");
const PARENT_PATH = "catalog/evidence/rewards-evidence-observations.json";
const CATALOG_PATH = "public/data/catalog.json";
const RECEIPT_PATH = "src/modules/rewardsEvidenceReceipt.js";
const AS_OF = "2026-09-26T12:00:00.000Z";
const refusal = async (promise) => { try { await promise; } catch (error) { return error; } throw new Error("expected a refusal"); };

describe("buildC7CandidateCatalog", () => {
  const canonical = JSON.parse(historicalV5PromotionFixture().catalogBytes);
  it("changes exactly the two restricted-program rows from CASH, and nothing else", () => {
    const { catalog, changes } = buildC7CandidateCatalog(canonical);
    expect(changes).toEqual([
      { cardName: "L.L.Bean Mastercard", field: "/currency", from: "CASH", to: "LLBEAN_BEAN_BUCKS" },
      { cardName: "T-Mobile Visa", field: "/currency", from: "CASH", to: "TMOBILE_REWARDS" },
    ]);
    const reverted = structuredClone(catalog);
    reverted.REWARDS_CATALOG["L.L.Bean Mastercard"].currency = "CASH";
    reverted.REWARDS_CATALOG["T-Mobile Visa"].currency = "CASH";
    expect(stableHash(reverted)).toBe(stableHash(canonical));
    expect(canonical.REWARDS_CATALOG["L.L.Bean Mastercard"].currency).toBe("CASH");
  });
  it("refuses to reapply the historical currency correction to the adopted current catalog", () => {
    const current = JSON.parse(fs.readFileSync(CATALOG_PATH, "utf8"));
    expect(current.REWARDS_CATALOG["L.L.Bean Mastercard"].currency).toBe("LLBEAN_BEAN_BUCKS");
    expect(current.REWARDS_CATALOG["T-Mobile Visa"].currency).toBe("TMOBILE_REWARDS");
    expect(() => buildC7CandidateCatalog(current)).toThrow("C7_CANDIDATE_ROW_NOT_CASH");
  });
  it("refuses a row that is not CASH, or a program the admitted facts do not name for the card", () => {
    const notCash = structuredClone(canonical);
    notCash.REWARDS_CATALOG["T-Mobile Visa"].currency = "POINTS";
    expect(() => buildC7CandidateCatalog(notCash)).toThrow("C7_CANDIDATE_ROW_NOT_CASH");
    const missing = structuredClone(canonical);
    delete missing.REWARDS_CATALOG["L.L.Bean Mastercard"];
    expect(() => buildC7CandidateCatalog(missing)).toThrow("C7_CANDIDATE_ROW_NOT_CASH");
  });
});

describe("the CLI writes one envelope, only outside the repository, never over a file", () => {
  // Both refusals happen before any input is read or any interpreter runs.
  const cli = (out) => spawnSync(process.execPath, ["scripts/rewards-evidence-c7-reconciliation-candidate.mjs", "--as-of", AS_OF, "--out", out],
    { encoding: "utf8", timeout: 60_000 });
  it("refuses a path inside the repository, including one reached through a symlinked directory", () => {
    const stray = "scripts/c7-envelope-should-not-exist.json";
    // If a broken guard lets the CLI write it, this test fails and removes only the file it caused.
    expect(fs.existsSync(stray)).toBe(false);
    try {
      refusesInside();
    } finally { if (fs.existsSync(stray)) fs.rmSync(stray); }
  });
  function refusesInside() {
    const inside = cli("scripts/c7-envelope-should-not-exist.json");
    expect(inside.status).not.toBe(0);
    expect(inside.stderr).toContain("C7_OUTPUT_INSIDE_REPOSITORY");
    expect(fs.existsSync("scripts/c7-envelope-should-not-exist.json")).toBe(false);
    const outside = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "c7-cli-")));
    try {
      fs.symlinkSync(path.resolve("scripts"), path.join(outside, "link"));
      const linked = cli(path.join(outside, "link", "c7-envelope-should-not-exist.json"));
      expect(linked.status).not.toBe(0);
      expect(linked.stderr).toContain("C7_OUTPUT_INSIDE_REPOSITORY");
      expect(fs.existsSync("scripts/c7-envelope-should-not-exist.json")).toBe(false);
    } finally { fs.rmSync(outside, { recursive: true, force: true }); }
  }
  it("refuses an existing output file and leaves it unchanged", () => {
    const outside = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "c7-cli-")));
    try {
      const existing = path.join(outside, "envelope.json");
      fs.writeFileSync(existing, "keep");
      const result = cli(existing);
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain("C7_OUTPUT_EXISTS");
      expect(fs.readFileSync(existing, "utf8")).toBe("keep");
    } finally { fs.rmSync(outside, { recursive: true, force: true }); }
  });
});

describe.skipIf(!darwinSandbox)("the C7 candidate over the real retained evidence (pinned v5 interpreter, network-denied)", () => {
  const { parentBytes: parentArtifactBytes, catalogBytes: canonicalCatalogBytes } = historicalV5PromotionFixture();
  const receiptBytes = execFileSync("git", ["cat-file", "blob", "feca46b7cf055fde9d73cd2c9c70bf281b2c24e0"]);
  if (sha256(receiptBytes) !== "1ed08dd3999b9c5ec62a9a9987fec0a7e70d322aacaf1b9ab3ebc3dba3a5afe3") {
    throw new Error("HISTORICAL_C7_RECEIPT_REFUSED");
  }
  const historicalReceipt = JSON.parse(receiptBytes.toString("utf8")
    .match(/export const REWARDS_EVIDENCE_RECEIPT = Object\.freeze\((\{.*\})\);\s*$/s)[1]);
  const parent = JSON.parse(parentArtifactBytes.toString("utf8"));
  const canonicalBefore = [PARENT_PATH, CATALOG_PATH, RECEIPT_PATH].map((file) => sha256(fs.readFileSync(file)));
  let historicalInterpretation, envelope;
  const build = (overrides = {}) => buildC7ReconciliationCandidate({ parentArtifactBytes, canonicalCatalogBytes, asOf: AS_OF,
    historicalInterpretation, bundledReceipt: historicalReceipt, ...overrides });

  beforeAll(async () => {
    historicalInterpretation = interpretHistoricalV5({ parentArtifactBytes, productionCatalogBytes: canonicalCatalogBytes });
    envelope = await build();
  }, 600_000);

  it("accounts for every retained observation exactly once, and promotes none", () => {
    expect(envelope.accounting).toEqual({ parentObservationCount: 220, REBOUND: 179, REBOUND_FROM_RAW: 2, REJECTED_FOR_REBINDING: 2,
      UNRESOLVED_NEEDS_ACQUISITION: 37, retainedHistoryCount: 220, policyDebtCount: 181, currentObservationCount: 0, retainedCatalogDebtCount: 170 });
    expect(envelope.bindings.map((row) => row.index)).toEqual(parent.observations.map((_, index) => index));
    expect(envelope.bindings.map((row) => row.parentObservationHash)).toEqual(parent.observations.map((observation) => stableHash(observation)));
    const artifact = envelope.reconciledArtifact.artifact;
    expect(artifact.retainedHistory.map((entry) => entry.parentObservationHash).sort())
      .toEqual(parent.observations.map((observation) => canonicalRewardsEvidenceHistoryHash(observation)).sort());
    expect(artifact.retainedHistory.map((entry) => entry.observation).sort((a, b) => a.cardName < b.cardName ? -1 : 1))
      .toEqual([...parent.observations].sort((a, b) => a.cardName < b.cardName ? -1 : 1));
    expect(artifact.observations).toEqual([]);
    expect(artifact.retainedCatalogDebt).toEqual(parent.catalogDebt);
    // S3h: referenced by hash and length, not embedded.
    expect(artifact.predecessorReference).toEqual({ schemaVersion: 2,
      parentArtifactHash: crypto.createHash("sha256").update(parentArtifactBytes).digest("hex"), parentByteLength: parentArtifactBytes.length });
    const rebound = envelope.bindings.filter((row) => row.candidateObservationHash).map((row) => row.candidateObservationHash).sort();
    expect(artifact.policyDebt.map((entry) => stableHash(entry.observation)).sort()).toEqual(rebound);
    expect(new Set(artifact.policyDebt.map((entry) => entry.disposition))).toEqual(new Set(["SEMANTIC_SUCCESSOR_REQUIRED", "EXACT_DERIVATIVE"]));
  });

  it("makes nothing fresh: every successor reading keeps its parent's instant, and the residual is read no earlier than the floor", async () => {
    const parentByHash = new Map(parent.observations.map((observation) => [stableHash(observation), observation]));
    for (const entry of envelope.reconciledArtifact.artifact.policyDebt) {
      const parentObservation = parentByHash.get(entry.observation.replayedFromObservationHash);
      expect(parentObservation, entry.observation.cardName).toBeDefined();
      expect(entry.observation.observedAt).toBe(parentObservation.observedAt);
      expect(entry.observation.replayedFromAlgorithmVersion).toBe("rewards-semantic-evidence-v5");
    }
    for (const asOf of ["2026-09-12T12:00:00.000Z", "2026-09-26T04:09:34.999Z", "not-a-date", undefined]) {
      expect((await refusal(build({ asOf }))).code, String(asOf)).toBe("C7_AS_OF_BELOW_FLOOR");
    }
    expect(C7_AS_OF_FLOOR).toBe("2026-09-26T04:09:35.000Z");
    expect(envelope.residual).toMatchObject({ asOf: AS_OF, errorCount: 15, structuralErrors: [],
      byKind: { "release-eligible rewards evidence debt for <card>": 15 } });
    expect(envelope.residual.receiptedRowDebt).toHaveLength(15);
    expect(envelope.residual.receiptedRowDebt.every((row) => JSON.stringify(row.debt) === JSON.stringify(["missing observation"]))).toBe(true);
  });

  it("re-observes the restricted rows from their retained raw responses as the same retrieval event, with lineage and unresolved flags", () => {
    const raw = envelope.bindings.filter((row) => row.disposition === C7_DISPOSITIONS.REBOUND_FROM_RAW);
    expect(raw.map((row) => row.cardName)).toEqual(["L.L.Bean Mastercard", "T-Mobile Visa"]);
    const debt = new Map(envelope.reconciledArtifact.artifact.policyDebt.map((entry) => [entry.observation.cardName, entry.observation]));
    for (const row of raw) {
      const parentObservation = parent.observations[row.index];
      const observation = debt.get(row.cardName);
      for (const field of ["observedAt", "contentHash", "etag", "finalUrl", "redirectCount", "redirectHosts"]) {
        expect(observation[field], `${row.cardName} ${field}`).toEqual(parentObservation[field]);
      }
      expect(observation.algorithmVersion).toBe("rewards-semantic-evidence-v6");
      expect(observation.semanticStatus).toBe("VERIFIED");
      expect(row.evidence.observedAt).toBe(parentObservation.observedAt);
      expect(row.evidence.packageObservedAt).not.toBe(row.evidence.observedAt);
      expect(row.evidence.transport).toBe("TEST_IN_MEMORY_RETAINED_RESPONSE");
    }
    expect(debt.get("L.L.Bean Mastercard").claimResults.every((claim) => claim.status === "PROVED")).toBe(true);
    expect(raw.find((row) => row.cardName === "T-Mobile Visa").unresolved)
      .toEqual(expect.arrayContaining(["UNRESOLVED_CURRENTNESS", "TOKEN_ADOPTION_NOT_DECIDABLE_ON_CURRENT_EVIDENCE"]));
    expect(raw.find((row) => row.cardName === "L.L.Bean Mastercard").unresolved).toEqual([]);
  });

  it("keeps the historical discrepancies and the missing captures as they are: never re-read, never dropped", () => {
    const rejected = envelope.bindings.filter((row) => row.disposition === C7_DISPOSITIONS.REJECTED_FOR_REBINDING);
    expect(rejected.map((row) => row.cardName).sort()).toEqual(["Marriott Bonvoy Boundless", "TD Cash Credit Card"]);
    for (const row of rejected) {
      expect(row.candidateObservationHash).toBeNull();
      expect(row.evidence.ownIdentityReplay.equalsRecorded).toBe(false);
      expect(row.evidence.successorEvaluation).not.toBeNull();
    }
    const unresolved = envelope.bindings.filter((row) => row.disposition === C7_DISPOSITIONS.UNRESOLVED_NEEDS_ACQUISITION);
    expect(unresolved).toHaveLength(37);
    expect(unresolved.every((row) => row.candidateObservationHash === null && row.parentCaptureHash === null)).toBe(true);
    const debtNames = new Set(envelope.reconciledArtifact.artifact.policyDebt.map((entry) => entry.observation.cardName));
    for (const row of [...rejected, ...unresolved]) expect(debtNames.has(row.cardName), row.cardName).toBe(false);
  });

  it("lists every unchanged-facts record whose claim set changes under v6, receipted ones marked", () => {
    expect(envelope.claimSetChanges).toHaveLength(15);
    const receipted = envelope.claimSetChanges.filter((row) => row.receipted).map((row) => row.cardName).sort();
    expect(receipted).toEqual(["Costco Anywhere Visa Business Card by Citi", "Costco Anywhere Visa Card by Citi", "Prime Visa"]);
    expect(envelope.claimSetChanges.every((row) => row.v5ClaimSetHash !== row.v6ClaimSetHash)).toBe(true);
  });

  it("is a review envelope no validator, generator or runtime accepts as evidence", () => {
    const catalog = JSON.parse(canonicalCatalogBytes.toString("utf8"));
    expect(envelope.type).toBe("rewards-evidence-c7-reconciliation-candidate");
    expect(envelope.operationalAuthorization).toBe(false);
    expect(Object.hasOwn(envelope, "observations") || Object.hasOwn(envelope, "algorithmVersion") || Object.hasOwn(envelope, "rows")).toBe(false);
    expect(validateRewardsEvidenceArtifact(envelope, catalog, { now: new Date(AS_OF), freshnessSlaDays: 1 }).structuralErrors.length).toBeGreaterThan(0);
    const surface = rewardsSurfaceFromContract(JSON.parse(fs.readFileSync("catalog/surface-contract.json", "utf8")));
    let receipt = null;
    try { receipt = buildRewardsEvidenceReceipt({ artifact: envelope, catalog, surface, now: new Date(AS_OF) }); } catch { receipt = null; }
    expect(receipt === null || Object.keys(receipt.rows || {}).length === 0).toBe(true);
    expect(validateRewardsEvidenceReceipt(envelope, catalog.REWARDS_CATALOG)).toBe(false);
  });

  it("refuses inputs other than the reviewed bytes, and never writes a canonical file", async () => {
    const altered = Buffer.from(parentArtifactBytes);
    altered[altered.length - 2] = altered[altered.length - 2] === 0x20 ? 0x0a : 0x20;
    expect((await refusal(build({ parentArtifactBytes: altered }))).code).toBe("C7_PARENT_NOT_THE_REVIEWED_BYTES");
    expect((await refusal(build({ canonicalCatalogBytes: Buffer.concat([canonicalCatalogBytes, Buffer.from(" ")]) }))).code)
      .toBe("C7_CATALOG_NOT_THE_REVIEWED_BYTES");
    const otherInterpretation = structuredClone(historicalInterpretation);
    otherInterpretation.entries[0] = { ...otherInterpretation.entries[0], index: 1 };
    expect((await refusal(build({ historicalInterpretation: otherInterpretation }))).message).toMatch(/LEDGER_HISTORICAL_INTERPRETATION_UNBOUND/u);
    // A different evaluator registry reading (one digest changed) is a different ledger: refused on the pinned reading.
    const { readEvaluatorIdentityRegistry } = await import("./rewards-evidence-evaluator-identity.mjs");
    const registry = structuredClone(readEvaluatorIdentityRegistry());
    const v5 = registry.identities.find((entry) => entry.algorithmVersion === "rewards-semantic-evidence-v5");
    v5.conformance.digest = "0".repeat(64);
    expect((await refusal(build({ registry }))).code).toBe("C7_LEDGER_NOT_THE_REVIEWED_READING");
    const currentReceipt = (await import("../src/modules/rewardsEvidenceReceipt.js")).REWARDS_EVIDENCE_RECEIPT;
    expect((await refusal(build({ bundledReceipt: currentReceipt }))).code).toBe("C7_RECEIPT_READING_CHANGED");
    const receiptOther = structuredClone(historicalReceipt);
    delete receiptOther.rows[Object.keys(receiptOther.rows)[0]];
    expect((await refusal(build({ bundledReceipt: receiptOther }))).code).toBe("C7_RECEIPT_READING_CHANGED");
    expect([PARENT_PATH, CATALOG_PATH, RECEIPT_PATH].map((file) => sha256(fs.readFileSync(file)))).toEqual(canonicalBefore);
  }, 600_000);

  it("is deterministic: the same inputs and instant give byte-identical envelopes", async () => {
    const again = await build();
    expect(JSON.stringify(again)).toBe(JSON.stringify(envelope));
    expect(again.candidateHash).toBe(envelope.candidateHash);
  }, 600_000);
});
