import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";

import { sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";
import { computeBundleHash } from "./release-bundle.mjs";
import { computeDestinationContentHash } from "./release-destinations.mjs";
import {
  consumeStagedArtifact,
  stageWorkerArtifact,
  stagedConfigFrom,
  stagingDirFor,
  workerArtifactContract,
} from "./release-artifact.mjs";
import { reservedConfigPinFrom } from "./release-preflight.mjs";
import { releaseBindingFingerprint } from "./worker-release-binding.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CONFIG = fs.readFileSync(path.join(ROOT, "worker/wrangler.release.toml"), "utf8");
const ATTEMPT = "attempt-binding-refusal-01";
// The fixture roots carry no Worker source, so the accepted baseline's exact source-inventory
// comparison cannot pass in them: the real (unmocked) binding refuses.
const UNREVIEWED_SOURCE_PROBLEMS = ["WORKER_CANDIDATE_SOURCE_UNREADABLE"];
const STALE_FINGERPRINT = "0".repeat(64);

let root;

function sha256(bytes) {
  return crypto.createHash("sha256").update(bytes).digest("hex");
}

function seedAttempt() {
  fs.mkdirSync(path.join(root, "worker"), { recursive: true });
  fs.writeFileSync(path.join(root, "worker/wrangler.release.toml"), CONFIG);
  const built = path.join(root, ".release-bundle/worker");
  fs.mkdirSync(built, { recursive: true });
  fs.writeFileSync(path.join(built, "index.js"), "export default { fetch() {} };\n");
  const bundleHash = computeBundleHash(root, "worker");
  const sourceHash = computeDestinationContentHash(root, "worker");
  fs.writeFileSync(path.join(root, ".release-bundle/worker.json"), JSON.stringify({
    schemaVersion: 1,
    destination: "worker",
    commit: "a".repeat(40),
    builtAt: "2026-09-15T00:00:00.000Z",
    bundleHash,
    sourceHash,
    excludedSuffixes: [".map"],
    outDir: ".release-bundle/worker",
  }));
  const config = reservedConfigPinFrom("worker", {
    sourceConfig: { path: "worker/wrangler.release.toml", bytes: CONFIG },
  });
  fs.mkdirSync(path.join(root, ".release-attestations"), { recursive: true });
  fs.writeFileSync(path.join(root, ".release-attestations/published.json"), JSON.stringify({
    published: { worker: { pending: {
      attemptId: ATTEMPT,
      commit: "a".repeat(40),
      contentHash: bundleHash,
      sourceHash,
      attestedAt: "2026-09-15T00:00:00.000Z",
      reservedAt: "2026-09-15T00:00:00.000Z",
      state: "PENDING_RECONCILIATION",
      actor: "release-writer",
      nonce: "n".repeat(32),
      config,
    } } },
    consumedNonces: [],
  }));
}

function seedCompleteStagedFixture(fingerprint) {
  const contract = workerArtifactContract();
  const stagingDir = stagingDirFor(root, ATTEMPT);
  const artifactDir = path.join(stagingDir, "artifact");
  const sourceHash = computeDestinationContentHash(root, "worker");
  const sourceConfig = fs.readFileSync(path.join(root, "worker/wrangler.release.toml"), "utf8");
  const stagedConfig = stagedConfigFrom(sourceConfig, contract);
  const module = fs.readFileSync(path.join(root, ".release-bundle/worker/index.js"));
  const config = reservedConfigPinFrom("worker", {
    sourceConfig: { path: "worker/wrangler.release.toml", bytes: sourceConfig },
  });
  fs.mkdirSync(artifactDir, { recursive: true });
  fs.mkdirSync(path.join(stagingDir, "excluded"));
  fs.writeFileSync(path.join(artifactDir, "index.js"), module);
  fs.writeFileSync(path.join(artifactDir, "wrangler.toml"), stagedConfig);
  const files = [
    ["index.js", sha256(module)],
    ["wrangler.toml", sha256(stagedConfig)],
  ];
  const bundleHash = computeBundleHash(root, "worker");
  const manifest = {
    schemaVersion: 4,
    destination: "worker",
    attemptId: ATTEMPT,
    owner: "fixture-owner",
    stagedAt: "2026-09-15T00:00:00.000Z",
    entrypoint: "index.js",
    files,
    artifactHash: sha256Canonical(files),
    attempt: {
      attemptId: ATTEMPT,
      commit: "a".repeat(40),
      contentHash: bundleHash,
      sourceHash,
      reservedAt: "2026-09-15T00:00:00.000Z",
      nonce: "n".repeat(32),
      config,
    },
    attested: { contentHash: bundleHash, sourceHash, commit: "a".repeat(40) },
    copyHash: bundleHash,
    // The exclusion list must be the contract's own, or consumption reports that
    // drift as a second problem and this test stops isolating the binding refusal.
    moduleContract: { required: ["index.js"], buildOnly: [], excludeSuffixes: [...workerArtifactContract().excludeSuffixes] },
    config: {
      name: "wrangler.toml",
      sourcePath: "worker/wrangler.release.toml",
      sourceBytesHash: sha256(sourceConfig),
      stagedBytesHash: sha256(stagedConfig),
      settings: {},
      releaseBindingFingerprint: fingerprint,
    },
    tooling: { wrangler: null, node: process.version },
    sourceMapPolicy: { uploadSourceMaps: false, excludedFromArtifact: [] },
  };
  fs.writeFileSync(path.join(stagingDir, "manifest.json"), JSON.stringify(manifest));
  fs.writeFileSync(path.join(stagingDir, "staging-state.json"), JSON.stringify({
    state: "COMPLETE", attemptId: ATTEMPT, owner: "fixture-owner",
    claimedAt: "2026-09-15T00:00:00.000Z", completedAt: "2026-09-15T00:00:00.000Z",
  }));
}

describe("Worker artifact release binding refusal", () => {
  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("refuses a release whose Worker source is not the reviewed source before any artifact staging occurs", () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "release-binding-refusal-"));
    seedAttempt();

    expect(() => stageWorkerArtifact({ root, attemptId: ATTEMPT })).toThrow(
      /RELEASE_BINDING_INVALID: WORKER_CANDIDATE_SOURCE_UNREADABLE/,
    );
    expect(fs.existsSync(stagingDirFor(root, ATTEMPT))).toBe(false);
  });

  it("refuses the genuine reviewed source with one byte changed before any artifact staging occurs", () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "release-binding-refusal-"));
    // The sources go in first, so the fixture's bundle and attempt are computed over them and
    // the only refusal left is the release binding's.
    for (const relative of ["public/data/catalog.json", "shared", "worker/src"]) {
      fs.cpSync(path.join(ROOT, relative), path.join(root, relative), { recursive: true });
    }
    const changed = path.join(root, "worker/src/index.js");
    fs.writeFileSync(changed, fs.readFileSync(changed, "utf8") + "\n");
    seedAttempt();

    expect(() => stageWorkerArtifact({ root, attemptId: ATTEMPT })).toThrow(
      /RELEASE_BINDING_INVALID: WORKER_SOURCE_DIFF_NOT_REVIEWED, WORKER_SOURCE_INVENTORY_NOT_REVIEWED/,
    );
    expect(fs.existsSync(stagingDirFor(root, ATTEMPT))).toBe(false);
  });

  it("refuses a publish while the accepted baseline is preparation-only, before verifying or invoking anything", () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "release-binding-refusal-"));
    seedAttempt();
    seedCompleteStagedFixture(releaseBindingFingerprint());
    const before = fs.readFileSync(path.join(root, ".release-attestations/published.json"), "utf8");
    const run = vi.fn();

    const outcome = consumeStagedArtifact({ root, attemptId: ATTEMPT, mode: "publish", run });

    expect(outcome).toEqual({ ok: false, consumed: false, stage: "SCOPE", problems: ["WORKER_BASELINE_SCOPE_PREPARATION_ONLY"] });
    expect(run).not.toHaveBeenCalled();
    expect(fs.readFileSync(path.join(root, ".release-attestations/published.json"), "utf8")).toBe(before);
  });

  it.each([
    ["current", releaseBindingFingerprint()],
    ["stale", STALE_FINGERPRINT],
  ])("refuses %s baseline fingerprint at consumption before invoking Wrangler", (_identity, fingerprint) => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "release-binding-refusal-"));
    seedAttempt();
    seedCompleteStagedFixture(fingerprint);
    const run = vi.fn();

    const outcome = consumeStagedArtifact({ root, attemptId: ATTEMPT, run });

    expect(outcome).toMatchObject({ ok: false, consumed: false, stage: "VERIFICATION" });
    expect(outcome.problems).toHaveLength(1);
    expect(outcome.problems[0]).toBe(`release binding is invalid: ${UNREVIEWED_SOURCE_PROBLEMS.join(", ")}`);
    expect(run).not.toHaveBeenCalled();
  });
});
