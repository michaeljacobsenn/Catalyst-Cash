import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterAll, describe, expect, it, vi } from "vitest";

import { buildV6CandidateFromRetainedState as buildCurrentV6Candidate } from "./rewards-semantic-evidence-v6-derivation.mjs";
import { createHistoricalV6DerivationFixture } from "./test-helpers/v6-derivation-historical-fixture.mjs";
import { assessMigrationEligibility, compareClaimSets } from "./rewards-semantic-evidence-v6-candidate.mjs";
import { PINNED_INPUTS, PINNED_PARENT_COMMIT } from "./rewards-semantic-evidence-v6-provenance.mjs";
import { buildRewardsEvidenceReceipt } from "./generate-rewards-evidence-receipt.mjs";
import { buildRewardsEvidenceTargets, evaluateNormalizedRewardsCapture, stableHash } from "./catalog-rewards-evidence-audit.mjs";
import { encodeNormalizedEvidenceCapture } from "./catalog-rewards-evidence-security.mjs";

const SOURCE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const historicalFixture = createHistoricalV6DerivationFixture(SOURCE_ROOT);
const ROOT = historicalFixture.root;
const { buildV6CandidateFromRetainedState, installedPackageFileInventory,
  validateV6CandidatePartitionFromTrustedState, writeV6CandidatePartition } =
  await import(pathToFileURL(path.join(ROOT, "scripts/rewards-semantic-evidence-v6-derivation.mjs")).href);
const { loadPinnedParentInputs, validatePinnedParentSnapshot } =
  await import(pathToFileURL(path.join(ROOT, "scripts/rewards-semantic-evidence-v6-provenance.mjs")).href);
const priorPrototype = process.env.CC_V6_REJECTED_PROTOTYPE;
process.env.CC_V6_REJECTED_PROTOTYPE = priorPrototype
  || path.join(SOURCE_ROOT, "scripts/fixtures/rewards-v6-historical/rejected-prototype.json");
afterAll(() => {
  historicalFixture.cleanup();
  if (priorPrototype === undefined) delete process.env.CC_V6_REJECTED_PROTOTYPE;
  else process.env.CC_V6_REJECTED_PROTOTYPE = priorPrototype;
});
const WORKER = "scripts/rewards-semantic-evidence-v6-historical-worker.mjs";
const ARTIFACT_PATH = path.join(ROOT, "catalog/evidence/rewards-evidence-observations.json");
const CATALOG_PATH = path.join(ROOT, "public/data/catalog.json");
const OUTPUT_NAME = "corrected-v6-partition-r3";
// The longest proof took 22-25s on hosted macOS in November 2026 and 34-36s in December.
const HISTORICAL_TIMEOUT_MS = 60_000;
const sha256 = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");

function rows(partition) { return partition.files.flatMap((file) => JSON.parse(file.content).rows); }
function documents(partition) { return new Map(partition.files.map((file) => [file.relative, JSON.parse(file.content)])); }
function fixtureRoot() { return fs.mkdtempSync(path.join(os.tmpdir(), "cc-v6-writer-")); }
function historicalWorker(artifact) {
  const artifactBytes = Buffer.from(JSON.stringify(artifact)); const catalogBytes = fs.readFileSync(CATALOG_PATH);
  const input = JSON.stringify({ artifactBase64: artifactBytes.toString("base64"), artifactSha256: sha256(artifactBytes), catalogBase64: catalogBytes.toString("base64"), catalogSha256: sha256(catalogBytes) });
  const result = spawnSync("/usr/bin/sandbox-exec", ["-p", "(version 1) (allow default) (deny network*)", process.execPath, "--experimental-vm-modules", WORKER, "--stdin-snapshot"], { cwd: ROOT, input, encoding: "utf8", maxBuffer: 16 * 1024 * 1024, env: { PATH: process.env.PATH, HISTORICAL_NETWORK_SANDBOX: "macos-sandbox-exec-deny-network" } });
  expect(result.status).toBe(0); return JSON.parse(result.stdout);
}
function validInactiveReceiptInputs(version = "rewards-semantic-evidence-v6") {
  const catalog = JSON.parse(fs.readFileSync(CATALOG_PATH)); const surface = { freshness: { tightDays: 1 } }; const targets = buildRewardsEvidenceTargets(catalog); const target = targets[0];
  const observations = [{ cardName: target.cardName, cohort: target.cohort, sourceUrl: target.sourceUrl, sourceOrigin: target.sourceOrigin, claimSetHash: target.claimSetHash, rowFactHash: target.rowFactHash, sourcePolicyHash: target.sourcePolicyHash, algorithmVersion: version, observedAt: "2026-09-16T00:00:00.000Z", fetchStatus: "OK", semanticStatus: "VERIFIED", semanticReason: null, contentHash: "a".repeat(64), evidenceCapture: { captureHash: "b".repeat(64) }, identityProof: { status: "PROVED" }, claimResults: target.claims.map((claim) => ({ claimId: claim.id, status: "PROVED" })) }];
  const artifact = { schemaVersion: 2, algorithmVersion: version, generatedAt: "2026-09-16T00:00:00.000Z", rewardsCatalogHash: stableHash(catalog.REWARDS_CATALOG), surfaceContractHash: "c".repeat(64), sourceRegistryHash: stableHash(targets.map((entry) => ({ cardName: entry.cardName, sourcePolicyHash: entry.sourcePolicyHash }))), policy: { freshnessSlaDays: 1 }, catalogDebt: [], catalogDebtHash: stableHash([]), observations, observationsHash: stableHash(observations) };
  return { artifact, catalog, surface };
}

describe("corrected v6 derivation with authentic historical input fixtures", () => {
  it("keeps the exact historical input pair separate from the current retained v6 state", () => {
    expect(historicalFixture.fixtureInputSHA256).toEqual({
      "catalog/evidence/rewards-evidence-observations.json": "0d2f74651fe7fde260a9b40e7300284bc3ba2402f19e048a5f2e0d5394a2b909",
      "public/data/catalog.json": "909f86ea519392f423adff9f5826c0ef00a6753aff1f8c863939e70ba7d026e5",
    });
    const currentPaths = ["catalog/evidence/rewards-evidence-observations.json", "public/data/catalog.json"];
    const before = currentPaths.map(name => fs.readFileSync(path.join(SOURCE_ROOT, name)));
    expect(JSON.parse(before[0]).algorithmVersion).toBe("rewards-semantic-evidence-v6");
    expect(() => buildCurrentV6Candidate()).toThrow("V6_PARENT_INPUT_OBJECT_BYTES_MISMATCH");
    currentPaths.forEach((name, index) => expect(fs.readFileSync(path.join(SOURCE_ROOT, name))).toEqual(before[index]));
  // Hosted macOS ran this complete refusal proof in 5709ms, exceeding the
  // default 5000ms ceiling; local native/code proofs measured 3769/3306ms.
  // Use the existing finite historical-proof budget; every assertion is retained.
  }, HISTORICAL_TIMEOUT_MS);

  it("preserves raw evaluations while classifying actual retained effective semantic outcomes", () => {
    const first = buildV6CandidateFromRetainedState(); const second = buildV6CandidateFromRetainedState(); const sizes = first.files.map((file) => Buffer.byteLength(file.content)); const exceptions = first.files.filter((file) => file.rowCompleteException); const allRows = rows(first); const changed = allRows.filter((row) => row.claimComparison.diff.length); const observed = changed.filter((row) => row.parent); const captured = observed.filter((row) => row.parent.evidence.evidenceCaptureHash); const actualInventory = (subset) => ({ targetCount: subset.length, anchorGroupCount: subset.reduce((sum, row) => sum + row.claimComparison.diff.length, 0), cardNames: subset.map((row) => row.target.cardName) });
    expect(second.manifest).toEqual(first.manifest); expect(first.files).toHaveLength(177); expect(exceptions).toHaveLength(9); expect(sizes.every((size) => size <= 32 * 1024)).toBe(true); expect(first.files.filter((file) => !file.rowCompleteException).every((file) => Buffer.byteLength(file.content) <= 24 * 1024)).toBe(true);
    expect(first.manifest.inventory).toMatchObject({ currentTargetCount: 324, parentObservationCount: 220, retainedCaptureCount: 183, reevaluatedCaptureCount: 183, rawEvaluationDeltaCount: 183, effectiveSemanticDeltaCount: 0, eligibleSemanticMigrationCount: 0 }); expect(first.manifest.inventory.claimDriftInventories).toEqual({ currentTargets: actualInventory(changed), retainedObservations: actualInventory(observed), captureBearingTargets: actualInventory(captured) }); expect(first.manifest.preservation.rejectedPrototype).toMatchObject({ sha256: "cd5f049b84e6ef74f09609d6ff7023146728e30e42c0e9950c4199112b2bc221" }); expect(first.manifest.reproductionEvidence.recordedHistoricalDiscrepancies.map((entry) => entry.cardName)).toEqual(["Marriott Bonvoy Boundless", "TD Cash Credit Card"]);
    expect(validateV6CandidatePartitionFromTrustedState({ manifest: first.manifest, documents: documents(first) })).toMatchObject({ rowCount: 324, shardCount: 177 });
    const capturedRows = allRows.filter((row) => row.disposition.kind === "REEVALUATED_CAPTURE"); expect(capturedRows.filter((row) => row.disposition.migrationEligibility.reason === "NO_SEMANTIC_OUTCOME_CHANGE")).toHaveLength(181);
    const td = allRows.find((row) => row.target.cardName === "TD Cash Credit Card");
    expect(td.disposition.rawEvaluationBindings).toMatchObject({ retainedRecorded: { semanticStatus: "EVIDENCE_DEBT" }, reproducedHistorical: { semanticStatus: "VERIFIED" }, rawSuccessor: { semanticStatus: "VERIFIED" } });
    expect(td.disposition.rawEvaluationBindings.retainedRecorded).not.toHaveProperty("evidenceCapture"); expect(td.parent.evidence.evidenceCaptureHash).toMatch(/^[a-f0-9]{64}$/);
    expect(td.disposition.migrationEligibility).toMatchObject({ semanticMigrationEligible: false, reason: "LEGACY_RECORDED_HISTORICAL_DISCREPANCY" });
  }, HISTORICAL_TIMEOUT_MS);

  it("covers internal JavaScript and CSS package bytes without mutating installed dependencies", () => {
    const fixture = fixtureRoot(); const packageRoot = path.join(fixture, "node_modules", "fixture-package"); const internal = path.join(packageRoot, "lib", "internal.js"); const stylesheet = path.join(packageRoot, "browser", "default-stylesheet.css");
    try {
      fs.mkdirSync(path.dirname(internal), { recursive: true }); fs.mkdirSync(path.dirname(stylesheet), { recursive: true }); fs.writeFileSync(path.join(packageRoot, "package.json"), JSON.stringify({ name: "fixture-package", main: "index.js" })); fs.writeFileSync(path.join(packageRoot, "index.js"), "module.exports = require('./lib/internal.js');\n"); fs.writeFileSync(internal, "module.exports = 'first';\n"); fs.writeFileSync(stylesheet, "body { color: black; }\n");
      const first = installedPackageFileInventory(packageRoot); fs.writeFileSync(stylesheet, "body { color: blue; }\n"); const second = installedPackageFileInventory(packageRoot);
      expect(first.map((file) => file.relative)).toEqual(["browser/default-stylesheet.css", "index.js", "lib/internal.js", "package.json"]); expect(second).not.toEqual(first); expect(second.find((file) => file.relative === "browser/default-stylesheet.css")?.sha256).not.toBe(first.find((file) => file.relative === "browser/default-stylesheet.css")?.sha256);
    } finally { fs.rmSync(fixture, { recursive: true, force: true }); }
  });

  it("rejects an actual wrong-sibling business capture through historical and current evaluators", () => {
    const artifact = JSON.parse(fs.readFileSync(ARTIFACT_PATH)); const observation = artifact.observations.find((entry) => entry.cardName === "Prime Business Card");
    const wrongSiblingCapture = { text: "Amazon Business Card earn rewards on every purchase", blocks: [{ headings: ["Amazon Business Card"], text: "Amazon Business Card earn rewards on every purchase" }] };
    const alteredArtifact = structuredClone(artifact); alteredArtifact.observations.find((entry) => entry.cardName === "Prime Business Card").evidenceCapture = encodeNormalizedEvidenceCapture(wrongSiblingCapture);
    const historical = historicalWorker(alteredArtifact).evaluations["Prime Business Card"];
    const currentTarget = buildRewardsEvidenceTargets(JSON.parse(fs.readFileSync(CATALOG_PATH))).find((entry) => entry.cardName === "Prime Business Card");
    const current = evaluateNormalizedRewardsCapture("Prime Business Card", currentTarget.claims, wrongSiblingCapture);
    expect(historical).toMatchObject({ semanticStatus: "EVIDENCE_DEBT", semanticReason: "PRODUCT_IDENTITY_MISSING" }); expect(current).toMatchObject({ semanticStatus: "EVIDENCE_DEBT", semanticReason: "PRODUCT_IDENTITY_MISSING" });
    const recordedFromHistorical = { ...observation, evidenceCapture: encodeNormalizedEvidenceCapture(wrongSiblingCapture), semanticStatus: historical.semanticStatus, semanticReason: historical.semanticReason, identityProof: historical.identityProof, claimResults: historical.claimResults };
    expect(assessMigrationEligibility({ observation: recordedFromHistorical, reproducedHistorical: historical, rawSuccessor: current, claimComparison: { ok: true, diff: [] } })).toMatchObject({ semanticMigrationEligible: false, reason: "NO_SEMANTIC_OUTCOME_CHANGE" });
  }, HISTORICAL_TIMEOUT_MS);

  it("rejects a real business-variant sibling claim borrowed into a different roster", () => {
    const targets = buildRewardsEvidenceTargets(JSON.parse(fs.readFileSync(CATALOG_PATH))); const primeBusiness = targets.find((entry) => entry.cardName === "Prime Business Card").claims; const amazonBusinessDining = targets.find((entry) => entry.cardName === "Amazon Business Card").claims.find((claim) => claim.id === "rate:dining");
    expect(compareClaimSets("Prime Business Card", primeBusiness, [...primeBusiness, structuredClone(amazonBusinessDining)])).toMatchObject({ ok: false, reason: "CLAIM_ROSTER_CHANGED" });
  });

  it("rejects identity association expansion even when both statuses are PROVED", () => {
    const observation = { evidenceCapture: {}, semanticStatus: "VERIFIED", semanticReason: null, identityProof: { status: "PROVED", expectedTerms: ["prime", "business"], matchedTerms: ["prime", "business"], minimumTerms: 2, requiresExactPhrase: true, exactPhraseProof: { status: "PROVED", phrase: "prime business card" } }, claimResults: [{ claimId: "allowed", status: "MISSING" }] };
    const historical = structuredClone(observation); const expanded = structuredClone(observation); expanded.identityProof.exactPhraseProof.phrase = "prime business card plus"; expanded.claimResults = [{ claimId: "allowed", status: "PROVED" }];
    expect(assessMigrationEligibility({ observation, reproducedHistorical: historical, rawSuccessor: expanded, claimComparison: { ok: true, diff: [{ claimId: "allowed" }] } })).toMatchObject({ semanticMigrationEligible: false, reason: "IDENTITY_ASSOCIATION_CHANGED" });
  });

  it("rejects a caller-rebuilt self-consistent partition against a fresh trusted reload", () => {
    const partition = buildV6CandidateFromRetainedState(); const altered = structuredClone(partition); altered.manifest.inventory.currentTargetCount = 999; altered.manifest.manifestHash = stableHash(Object.fromEntries(Object.entries(altered.manifest).filter(([key]) => key !== "manifestHash")));
    expect(() => validateV6CandidatePartitionFromTrustedState({ manifest: altered.manifest, documents: documents(altered) })).toThrow("V6_PARTITION_MANIFEST_BINDING_INVALID");
  }, HISTORICAL_TIMEOUT_MS);

  it("reads the parent inputs as historical evidence from the parent commit, authenticated, independent of later working-tree changes", () => {
    const inputs = loadPinnedParentInputs(ROOT);
    const historical = (relative) => JSON.parse(spawnSync("git", ["show", `${PINNED_PARENT_COMMIT}:${relative}`], { cwd: ROOT, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }).stdout);
    expect(inputs.surfaceContract).toEqual(historical("catalog/surface-contract.json"));
    // The working-tree contract has since gained unrelated units; the parent's REWARDS_CATALOG surface is what the artifact recorded.
    const current = JSON.parse(fs.readFileSync(path.join(ROOT, "catalog/surface-contract.json"), "utf8"));
    const rewards = (contract) => contract.surfaces.find((surface) => surface.id === "REWARDS_CATALOG");
    expect(stableHash(rewards(inputs.surfaceContract))).toBe(JSON.parse(fs.readFileSync(ARTIFACT_PATH, "utf8")).surfaceContractHash);
    expect(typeof stableHash(rewards(current))).toBe("string");
  });

  it("refuses a substituted, mismatched or unavailable historical parent input", () => {
    const refuse = (options, relative = "catalog/surface-contract.json") =>
      expect(() => loadPinnedParentInputs(ROOT, options)).toThrow("V6_PARENT_INPUT_PIN_FAILED: " + relative);
    // A blob other than the pinned one at the parent commit (as if the history were rewritten).
    refuse({ pins: { ...PINNED_INPUTS, surfaceContract: { ...PINNED_INPUTS.surfaceContract, blob: "0".repeat(40) } } });
    // The pinned blob whose bytes do not hash to the pinned sha256.
    refuse({ pins: { ...PINNED_INPUTS, surfaceContract: { ...PINNED_INPUTS.surfaceContract, sha256: "0".repeat(64) } } });
    // Another commit (here HEAD, whose contract differs) or an unknown one.
    const head = spawnSync("git", ["rev-parse", "HEAD"], { cwd: ROOT, encoding: "utf8" }).stdout.trim();
    // HEAD is the actual current implementation commit; its current catalog is not this pinned historical input.
    refuse({ commit: head }, "public/data/catalog.json");
    refuse({ commit: "f".repeat(40) }, "public/data/catalog.json");
    // A root that is not a checkout of this history.
    expect(() => loadPinnedParentInputs(fixtureRoot())).toThrow("V6_PARENT_INPUT_PIN_FAILED: public/data/catalog.json");
  });

  it("still refuses when the current REWARDS_CATALOG contract drifts from the one the parent artifact recorded, and only then", () => {
    // The working-tree contract is still current input to the audit's targets and validator; a REWARDS_CATALOG
    // drift must refuse, while other surfaces (e.g. the G0 census additions) may change.
    const contractPath = path.join(ROOT, "catalog/surface-contract.json");
    const realRead = fs.readFileSync;
    const withContract = (mutate, run) => {
      const contract = JSON.parse(realRead.call(fs, contractPath, "utf8")); mutate(contract);
      const spy = vi.spyOn(fs, "readFileSync").mockImplementation((file, ...rest) =>
        (path.resolve(String(file)) === contractPath ? (rest[0] ? JSON.stringify(contract) : Buffer.from(JSON.stringify(contract))) : realRead.call(fs, file, ...rest)));
      try { return run(); } finally { spy.mockRestore(); }
    };
    const artifactBytes = fs.readFileSync(ARTIFACT_PATH); const artifact = JSON.parse(artifactBytes);
    // The parent's own targets, from the sandboxed historical v5 worker, exactly as the derivation passes them.
    const historicalTargets = historicalWorker(artifact).targets;
    const validate = () => validatePinnedParentSnapshot({ artifact, artifactBytes, ...loadPinnedParentInputs(ROOT), historicalTargets });
    const drifted = (drift) => withContract((contract) => drift(contract.surfaces.find((surface) => surface.id === "REWARDS_CATALOG")), validate);
    // The validator now reports the surface-contract drift, which is outside the parent's exact expected-error set.
    expect(() => drifted((surface) => { surface.reviewNote = "drifted"; })).toThrow("V6_PARENT_VALIDATOR_ERRORS_UNEXPECTED");
    expect(() => drifted((surface) => { surface.freshness.tightDays += 1; })).toThrow("V6_PARENT_VALIDATOR_ERRORS_UNEXPECTED");
    // Control: the substitution itself, with no change, is accepted.
    expect(() => withContract(() => {}, validate)).not.toThrow();
    expect(() => withContract((contract) => { contract.surfaces.find((surface) => surface.id !== "REWARDS_CATALOG").owner = "someone-else"; }, validate))
      .not.toThrow();
  }, HISTORICAL_TIMEOUT_MS);

  it("binds parent object identity to exact trusted bytes", () => {
    const artifactBytes = fs.readFileSync(ARTIFACT_PATH); const artifact = JSON.parse(artifactBytes); const altered = structuredClone(artifact); altered.generatedAt = "2026-01-01T00:00:00.000Z";
    expect(() => validatePinnedParentSnapshot({ artifact: altered, artifactBytes, ...loadPinnedParentInputs(ROOT), historicalTargets: buildRewardsEvidenceTargets(JSON.parse(fs.readFileSync(CATALOG_PATH))) })).toThrow("V6_PARENT_ARTIFACT_OBJECT_BYTES_MISMATCH");
  });

  it("rejects a valid-shape historical v5 artifact at the current v6 receipt version boundary", () => {
    const receiptInputs = validInactiveReceiptInputs("rewards-semantic-evidence-v5"); expect(() => buildRewardsEvidenceReceipt({ ...receiptInputs, now: new Date("2026-09-16T00:00:00.000Z"), verifiedPromotedCardNames: [] })).toThrow("algorithmVersion is stale");
  });

  it("rejects traversal before any authorized output effect", () => {
    const fixture = fixtureRoot(); const canonicalFixture = fs.realpathSync(fixture); const output = path.join(canonicalFixture, OUTPUT_NAME); const partition = buildV6CandidateFromRetainedState(); const traversalPartition = { ...partition, files: [...partition.files, { relative: "../escape.json", content: "{}\n" }] };
    try {
      expect(() => writeV6CandidatePartition({ output, partition: traversalPartition, trustedBase: canonicalFixture })).toThrow("V6_OUTPUT_RELATIVE_PATH_INVALID"); expect(fs.existsSync(output)).toBe(false);
    } finally { fs.rmSync(fixture, { recursive: true, force: true }); }
  }, HISTORICAL_TIMEOUT_MS);

  it("uses canonical disposable bases for existing output, symlink ancestors, and cleanup", () => {
    const fixture = fixtureRoot(); const canonicalFixture = fs.realpathSync(fixture); const output = path.join(canonicalFixture, OUTPUT_NAME); const cleanupFixture = fixtureRoot(); const canonicalCleanupFixture = fs.realpathSync(cleanupFixture); const cleanupOutput = path.join(canonicalCleanupFixture, OUTPUT_NAME); const partition = buildV6CandidateFromRetainedState();
    try {
      fs.mkdirSync(output); expect(() => writeV6CandidatePartition({ output, partition, trustedBase: canonicalFixture })).toThrow("V6_OUTPUT_ROOT_UNSAFE_OR_EXISTS"); fs.rmSync(output, { recursive: true });
      const realParent = path.join(canonicalFixture, "real"); const linkedParent = path.join(canonicalFixture, "linked"); fs.mkdirSync(realParent); fs.symlinkSync(realParent, linkedParent); const linkedOutput = path.join(linkedParent, OUTPUT_NAME);
      expect(() => writeV6CandidatePartition({ output: linkedOutput, partition, trustedBase: linkedParent })).toThrow("V6_OUTPUT_CANONICAL_BASE_INVALID");
      const writer = vi.spyOn(fs, "writeFileSync").mockImplementationOnce(() => { throw new Error("fixture write failure"); });
      expect(() => writeV6CandidatePartition({ output: cleanupOutput, partition, trustedBase: canonicalCleanupFixture })).toThrow("fixture write failure"); expect(fs.existsSync(cleanupOutput)).toBe(false); writer.mockRestore();
    } finally { fs.rmSync(fixture, { recursive: true, force: true }); fs.rmSync(cleanupFixture, { recursive: true, force: true }); }
  }, HISTORICAL_TIMEOUT_MS);

  it("refuses repository output before inspecting a missing external QA base", () => {
    const destination = path.join(ROOT, "candidate");
    const missingBase = path.join(os.tmpdir(), "v6-never-created-" + crypto.randomUUID());
    expect(() => writeV6CandidatePartition({ output: destination, partition: null, trustedBase: missingBase }))
      .toThrow("V6_OUTPUT_ROOT_UNSAFE_OR_EXISTS");
    expect(fs.existsSync(destination)).toBe(false);
    expect(fs.existsSync(missingBase)).toBe(false);
  });

  it("refuses repository output in a real subprocess without creating it", () => {
    const destination = path.join(ROOT, "candidate"); const result = spawnSync(process.execPath, ["scripts/rewards-semantic-evidence-v6-derivation.mjs", "--write", destination], { cwd: ROOT, encoding: "utf8", maxBuffer: 32 * 1024 * 1024, env: { PATH: process.env.PATH,
      ...(process.env.CC_V6_REJECTED_PROTOTYPE ? { CC_V6_REJECTED_PROTOTYPE: process.env.CC_V6_REJECTED_PROTOTYPE } : {}) } });
    expect(result.status).not.toBe(0); expect(result.stderr).toContain("V6_OUTPUT_ROOT_UNSAFE_OR_EXISTS"); expect(fs.existsSync(destination)).toBe(false);
  }, HISTORICAL_TIMEOUT_MS);
});
