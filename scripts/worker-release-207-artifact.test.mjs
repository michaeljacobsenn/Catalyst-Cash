// Configured exact-byte artifact qualification. Uses a private disposable ledger only.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { beforeEach, afterEach, describe, expect, it } from "vitest";
import { RELEASE_DESTINATIONS, computeDestinationContentHash } from "./release-destinations.mjs";
import { computeBundleHash, resolveDeployableContent } from "./release-bundle.mjs";
import { reserveAttestation } from "./release-preflight.mjs";
import { sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";
import { stageWorkerArtifact, verifyStagedArtifact, stagingDirFor, stagedConfigFrom, workerPublishArgv } from "./release-artifact.mjs";
import { validateWorker207ReleaseBinding, validateWorkerReleaseBinding } from "./worker-release-binding.mjs";

const candidate = process.env.WORKER207_TEST_CANDIDATE_ROOT;
let root;
beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), "worker207-artifact-test-")); });
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }); });
const validate = (config, argv = workerPublishArgv({ mode: "publish" })) =>
  validateWorker207ReleaseBinding({ root, configToml: config, argv,
    sourceSha256: computeDestinationContentHash(root, "worker"), bundleSha256: computeBundleHash(root, "worker") });

it("refuses unavailable exact preparation inputs", () => {
  const result = validate("");
  expect(result.ok).toBe(false);
  expect(result.problems).toContain("WORKER_207_PREPARATION_INPUT_UNAVAILABLE");
  expect(result.publicationAllowed).toBe(false);
});

describe.runIf(Boolean(candidate))("actual pinned 207 successor artifact", () => {
  let config, attemptId;
  beforeEach(() => {
    for (const name of RELEASE_DESTINATIONS.worker.publishedPaths) {
      fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
      fs.cpSync(path.join(candidate, name), path.join(root, name), { recursive: true });
    }
    fs.mkdirSync(path.join(root, ".release-bundle"), { recursive: true });
    fs.cpSync(path.join(candidate, ".release-bundle/worker"), path.join(root, ".release-bundle/worker"), { recursive: true });
    fs.copyFileSync(path.join(candidate, ".release-bundle/worker.json"), path.join(root, ".release-bundle/worker.json"));
    fs.mkdirSync(path.join(root, "node_modules/.bin"), { recursive: true });
    fs.symlinkSync(path.join(candidate, "node_modules/.bin/wrangler"), path.join(root, "node_modules/.bin/wrangler"));
    config = stagedConfigFrom(fs.readFileSync(path.join(root, "worker/wrangler.release.toml"), "utf8"));
    const content = resolveDeployableContent(root, "worker");
    expect(content.reason).toBe(null);
    const facts = { head: content.commit, actualContentHash: content.hash, deployableContent: content,
      attestation: { verifiedAt: new Date().toISOString(), actor: "release-writer", nonce: crypto.randomUUID() } };
    attemptId = reserveAttestation({ root, destination: "worker", facts,
      currentFacts: () => ({ ...facts, worktreeDirtyPaths: [] }) }).attemptId;
  });

  it("stages and verifies exact bytes through the real validator while historical admission still refuses", () => {
    expect(validate(config)).toMatchObject({ ok: true, publicationAllowed: false });
    expect(validateWorkerReleaseBinding({ configToml: config, argv: workerPublishArgv({ mode: "publish" }) }).ok).toBe(false);
    stageWorkerArtifact({ root, attemptId });
    expect(verifyStagedArtifact({ root, attemptId }).ok).toBe(true);
    const manifestFile = path.join(stagingDirFor(root, attemptId), "manifest.json");
    const manifest = JSON.parse(fs.readFileSync(manifestFile));
    manifest.config.releaseBindingFingerprint = "0".repeat(64);
    fs.writeFileSync(manifestFile, JSON.stringify(manifest));
    expect(verifyStagedArtifact({ root, attemptId }).ok).toBe(false);
  });

  it("refuses a different upload even when its scratch manifest and reservation agree and ambient bytes remain pinned", () => {
    stageWorkerArtifact({ root, attemptId });
    const directory = stagingDirFor(root, attemptId), artifact = path.join(directory, "artifact");
    fs.appendFileSync(path.join(artifact, "index.js"), "\n// different reserved TEST upload\n");
    const entries = fs.readdirSync(artifact).sort().map(name => [name,
      crypto.createHash("sha256").update(fs.readFileSync(path.join(artifact, name))).digest("hex")]);
    const replacementHash = sha256Canonical(entries.filter(([name]) => name !== "wrangler.toml"));
    const manifestFile = path.join(directory, "manifest.json"), manifest = JSON.parse(fs.readFileSync(manifestFile));
    manifest.files = entries; manifest.artifactHash = sha256Canonical(entries); manifest.copyHash = replacementHash;
    manifest.attested.contentHash = replacementHash; manifest.attempt.contentHash = replacementHash;
    fs.writeFileSync(manifestFile, JSON.stringify(manifest));
    const ledgerFile = path.join(root, ".release-attestations/published.json"), ledger = JSON.parse(fs.readFileSync(ledgerFile));
    ledger.published.worker.pending.contentHash = replacementHash;
    fs.writeFileSync(ledgerFile, JSON.stringify(ledger));
    expect(validate(config).ok).toBe(true);
    const result = verifyStagedArtifact({ root, attemptId });
    expect(result.ok).toBe(false);
    expect(result.problems).toEqual(["release binding is invalid: WORKER_207_ARTIFACT_BUNDLE_DRIFT"]);
  });

  it.each(["source", "module", "extra-module", "config", "argv"])("refuses exact %s drift", fault => {
    let argv = workerPublishArgv({ mode: "publish" });
    if (fault === "source") fs.appendFileSync(path.join(root, "worker/src/index.js"), "\n// changed TEST input\n");
    if (fault === "module") fs.appendFileSync(path.join(root, ".release-bundle/worker/index.js"), "\n// changed TEST module\n");
    if (fault === "extra-module") fs.writeFileSync(path.join(root, ".release-bundle/worker/extra.js"), "export default {};\n");
    if (fault === "config") config += "\n[vars]\nUNEXPECTED = 1\n";
    if (fault === "argv") argv.push("--env", "other");
    expect(validate(config, argv)).toMatchObject({ ok: false, publicationAllowed: false });
  });
});
