import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterAll, describe, expect, it } from "vitest";

import { assessMigrationEligibility } from "./rewards-semantic-evidence-v6-candidate.mjs";
import { buildRewardsEvidenceTargets, evaluateNormalizedRewardsCapture } from "./catalog-rewards-evidence-audit.mjs";
import { encodeNormalizedEvidenceCapture } from "./catalog-rewards-evidence-security.mjs";
import { createHistoricalV6DerivationFixture } from "./test-helpers/v6-derivation-historical-fixture.mjs";

const SOURCE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const historicalFixture = createHistoricalV6DerivationFixture(SOURCE_ROOT);
const ROOT = historicalFixture.root;
const { buildV6CandidateFromRetainedState } = await import(
  pathToFileURL(path.join(ROOT, "scripts/rewards-semantic-evidence-v6-derivation.mjs")).href);
const priorPrototype = process.env.CC_V6_REJECTED_PROTOTYPE;
process.env.CC_V6_REJECTED_PROTOTYPE = priorPrototype
  || path.join(SOURCE_ROOT, "scripts/fixtures/rewards-v6-historical/rejected-prototype.json");
afterAll(() => {
  historicalFixture.cleanup();
  if (priorPrototype === undefined) delete process.env.CC_V6_REJECTED_PROTOTYPE;
  else process.env.CC_V6_REJECTED_PROTOTYPE = priorPrototype;
});
const ARTIFACT_PATH = path.join(ROOT, "catalog/evidence/rewards-evidence-observations.json");
const CATALOG_PATH = path.join(ROOT, "public/data/catalog.json");
const WORKER = "scripts/rewards-semantic-evidence-v6-historical-worker.mjs";
const DERIVATION = pathToFileURL(path.join(ROOT, "scripts/rewards-semantic-evidence-v6-derivation.mjs")).href;
const SANDBOX_EXEC = "/usr/bin/sandbox-exec";
const NO_NETWORK_PROFILE = "(version 1) (allow default) (deny network*)";
const sha256 = (value) => crypto.createHash("sha256").update(value).digest("hex");
const retainedInputEnv = () => process.env.CC_V6_REJECTED_PROTOTYPE
  ? { CC_V6_REJECTED_PROTOTYPE: process.env.CC_V6_REJECTED_PROTOTYPE } : {};

function worker(artifact) {
  const artifactBytes = Buffer.from(JSON.stringify(artifact)); const catalogBytes = fs.readFileSync(CATALOG_PATH);
  const input = JSON.stringify({ artifactBase64: artifactBytes.toString("base64"), artifactSha256: sha256(artifactBytes), catalogBase64: catalogBytes.toString("base64"), catalogSha256: sha256(catalogBytes) });
  const result = spawnSync(SANDBOX_EXEC, ["-p", NO_NETWORK_PROFILE, process.execPath, "--experimental-vm-modules", WORKER, "--stdin-snapshot"], { cwd: ROOT, input, encoding: "utf8", maxBuffer: 16 * 1024 * 1024, env: { PATH: process.env.PATH, HISTORICAL_NETWORK_SANDBOX: "macos-sandbox-exec-deny-network" } });
  expect(result.status).toBe(0); return JSON.parse(result.stdout).evaluations;
}
function writerChild(action, output, trustedBase = path.dirname(output)) {
  const program = `import fs from "node:fs"; import { buildV6CandidateFromRetainedState, writeV6CandidatePartition } from ${JSON.stringify(DERIVATION)}; const [action, output, trustedBase] = process.argv.slice(1); const partition = buildV6CandidateFromRetainedState(); try { if (action === "existing") fs.mkdirSync(output); if (action === "cleanup") fs.writeFileSync = () => { throw new Error("fixture write failure"); }; if (action === "traversal") partition.files.push({ relative: "../escape.json", content: "{}\\n" }); writeV6CandidatePartition({ output, partition, trustedBase }); console.log("UNEXPECTED_SUCCESS"); } catch (error) { console.error(error.code || error.message); }`;
  return spawnSync(process.execPath, ["--input-type=module", "-e", program, action, output, trustedBase], { cwd: ROOT, encoding: "utf8", maxBuffer: 32 * 1024 * 1024, env: { PATH: process.env.PATH, ...retainedInputEnv() } });
}

describe("v6 completion regressions", () => {
  it("runs retained captures through both evaluators for allowed anchors and borrowed siblings", () => {
    const artifact = JSON.parse(fs.readFileSync(ARTIFACT_PATH)); const targets = buildRewardsEvidenceTargets(JSON.parse(fs.readFileSync(CATALOG_PATH))); const target = targets.find((entry) => entry.cardName === "Prime Business Card"); const awsClaimId = "bonus:0:merchantBrand:1:aws";
    const allowedCapture = { text: "Prime Business Card earns 5% cash back at Amazon Web Services.", blocks: [{ headings: ["Prime Business Card"], text: "Prime Business Card earns 5% cash back at Amazon Web Services." }] };
    const allowedArtifact = structuredClone(artifact); allowedArtifact.observations.find((entry) => entry.cardName === target.cardName).evidenceCapture = encodeNormalizedEvidenceCapture(allowedCapture);
    const historical = worker(allowedArtifact)[target.cardName]; const current = evaluateNormalizedRewardsCapture(target.cardName, target.claims, allowedCapture);
    expect(historical.claimResults.find((claim) => claim.claimId === awsClaimId)).toMatchObject({ status: "MISSING" }); expect(current.claimResults.find((claim) => claim.claimId === awsClaimId)).toMatchObject({ status: "PROVED", matchedAnchor: "amazon web services", matchedValueToken: "5%" });
    const observation = { evidenceCapture: {}, semanticStatus: historical.semanticStatus, semanticReason: historical.semanticReason, identityProof: historical.identityProof, claimResults: historical.claimResults };
    expect(assessMigrationEligibility({ observation, reproducedHistorical: historical, rawSuccessor: current, claimComparison: { ok: true, diff: [{ claimId: awsClaimId, anchorGroup: 0, added: ["amazon web services"] }] } })).toMatchObject({ semanticMigrationEligible: true, reason: "ALL_CLAIM_DELTAS_INDIVIDUALLY_JUSTIFIED", allowedSemanticDelta: { claimDeltas: [{ claimId: awsClaimId, individuallyJustified: true, exactAllowedAnchor: true }] } });
    const siblingCapture = { text: "Amazon Business Card earns 5% cash back at Amazon Web Services.", blocks: [{ headings: ["Amazon Business Card"], text: "Amazon Business Card earns 5% cash back at Amazon Web Services." }] };
    const siblingArtifact = structuredClone(artifact); siblingArtifact.observations.find((entry) => entry.cardName === target.cardName).evidenceCapture = encodeNormalizedEvidenceCapture(siblingCapture);
    expect(worker(siblingArtifact)[target.cardName]).toMatchObject({ semanticStatus: "EVIDENCE_DEBT", semanticReason: "PRODUCT_IDENTITY_MISSING" }); expect(evaluateNormalizedRewardsCapture(target.cardName, target.claims, siblingCapture)).toMatchObject({ semanticStatus: "EVIDENCE_DEBT", semanticReason: "PRODUCT_IDENTITY_MISSING" });
  }, 30_000);

  it("refuses an unrelated already-proved claim block change beside an allowed AWS improvement", () => {
    const identityProof = { status: "PROVED", expectedTerms: ["prime"], matchedTerms: ["prime"], minimumTerms: 1, requiresExactPhrase: true, exactPhraseProof: { status: "PROVED", phrase: "prime business card", matchedPhrase: "prime business card", aliasUsed: false } }; const observation = { evidenceCapture: {}, semanticStatus: "VERIFIED", semanticReason: null, identityProof, claimResults: [{ claimId: "aws", status: "MISSING" }, { claimId: "already", status: "PROVED", matchedAnchor: "same", matchedValueToken: "5%", evidenceBlockHash: "a".repeat(64), excerpt: "same proof" }] }; const successor = structuredClone(observation); successor.claimResults[0] = { claimId: "aws", status: "PROVED", matchedAnchor: "amazon web services", matchedValueToken: "5%", evidenceBlockHash: "b".repeat(64), excerpt: "allowed proof" }; successor.claimResults[1].evidenceBlockHash = "c".repeat(64);
    const eligibility = assessMigrationEligibility({ observation, reproducedHistorical: observation, rawSuccessor: successor, claimComparison: { ok: true, diff: [{ claimId: "aws", anchorGroup: 0, added: ["amazon web services"] }] } });
    expect(eligibility).toMatchObject({ semanticMigrationEligible: false, reason: "CLAIM_DELTA_NOT_INDIVIDUALLY_JUSTIFIED" }); expect(eligibility.allowedSemanticDelta.claimDeltas).toEqual(expect.arrayContaining([expect.objectContaining({ claimId: "aws", individuallyJustified: true }), expect.objectContaining({ claimId: "already", individuallyJustified: false })]));
  });

  it("rejects a proof association change even when statuses are unchanged", () => {
    const identityProof = { status: "PROVED", expectedTerms: ["prime", "business"], matchedTerms: ["prime", "business"], minimumTerms: 2, requiresExactPhrase: false, exactPhraseProof: { status: "PROVED", phrase: "prime business card", matchedPhrase: "prime business card", aliasUsed: false } }; const observation = { evidenceCapture: {}, semanticStatus: "VERIFIED", semanticReason: null, identityProof, claimResults: [{ claimId: "allowed", status: "PROVED", matchedAnchor: "old", matchedValueToken: "5%" }] }; const successor = structuredClone(observation); successor.claimResults[0].matchedAnchor = "new";
    expect(assessMigrationEligibility({ observation, reproducedHistorical: observation, rawSuccessor: successor, claimComparison: { ok: true, diff: [{ claimId: "allowed", anchorGroup: 0, added: ["new"] }] } })).toMatchObject({ semanticMigrationEligible: false, reason: "CLAIM_DELTA_NOT_INDIVIDUALLY_JUSTIFIED" });
  });

  it("exercises writer existing, ancestor-symlink, traversal, and cleanup states in disposable subprocesses", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "cc-v6-subprocess-"));
    try {
      for (const [action, expected] of [["existing", "V6_OUTPUT_ROOT_UNSAFE_OR_EXISTS"], ["traversal", "V6_OUTPUT_RELATIVE_PATH_INVALID"], ["cleanup", "fixture write failure"]]) { const logicalBase = path.join(root, action); fs.mkdirSync(logicalBase, { recursive: true }); const base = fs.realpathSync(logicalBase); const output = path.join(base, "corrected-v6-partition-r3"); const result = writerChild(action, output, base); expect(result.status).toBe(0); expect(result.stderr).toContain(expected); expect(fs.existsSync(output)).toBe(action === "existing"); }
      const logicalRealBase = path.join(root, "real", "base"); const linkedAncestor = path.join(root, "linked"); fs.mkdirSync(logicalRealBase, { recursive: true }); const realBase = fs.realpathSync(logicalRealBase); fs.symlinkSync(path.join(root, "real"), linkedAncestor); const escapedOutput = path.join(linkedAncestor, "base", "corrected-v6-partition-r3"); const result = writerChild("ancestor-symlink", escapedOutput, realBase); expect(result.status).toBe(0); expect(result.stderr).toContain("V6_OUTPUT_ROOT_UNSAFE_OR_EXISTS"); expect(fs.existsSync(path.join(realBase, "corrected-v6-partition-r3"))).toBe(false);
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
  }, 90_000);

  it("streams the complete large manifest through the ordinary CLI and rejects a forged marker outside sandbox-exec", () => {
    const normal = spawnSync(process.execPath, ["scripts/rewards-semantic-evidence-v6-derivation.mjs", "--print-manifest"], { cwd: ROOT, encoding: "utf8", maxBuffer: 32 * 1024 * 1024, env: { PATH: process.env.PATH, ...retainedInputEnv() } });
    const expected = JSON.stringify(buildV6CandidateFromRetainedState().manifest, null, 2) + "\n";
    expect(normal.status).toBe(0); expect(Buffer.byteLength(normal.stdout)).toBeGreaterThan(65_536); expect(JSON.parse(normal.stdout).inventory).toMatchObject({ rawEvaluationDeltaCount: 183, effectiveSemanticDeltaCount: 0 }); expect(normal.stdout).toBe(expected);
    const forged = spawnSync(process.execPath, ["scripts/rewards-semantic-evidence-v6-derivation.mjs", "--print-manifest"], { cwd: ROOT, encoding: "utf8", maxBuffer: 32 * 1024 * 1024, env: { PATH: process.env.PATH, V6_CLI_NETWORK_SANDBOX: "macos-sandbox-exec-deny-network" } });
    expect(forged.status).not.toBe(0); expect(forged.stderr).toContain("V6_NETWORK_SANDBOX_QUALIFICATION_REQUIRED");
  }, 60_000);
});
