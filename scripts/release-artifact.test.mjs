import { execFile, execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// These tests exercise staging and consumption mechanics in fixture roots that hold only a
// release configuration and a built bundle. The release binding is the real successor
// validation, unchanged, but its exact source-inventory comparison reads the genuine checkout
// (the fixture roots carry no Worker source). The unmocked refusal is pinned separately
// (release-artifact-release-binding-refusal.test.mjs and the child-process case below).
vi.mock("./worker-release-binding.mjs", async (importOriginal) => {
  const actual = await importOriginal();
  const { fileURLToPath: toPath } = await import("node:url");
  const repositoryRoot = toPath(new URL("..", import.meta.url));
  return {
    ...actual,
    validateWorkerReleaseBinding(input) {
      return actual.validateWorkerReleaseBinding({ ...input, root: repositoryRoot });
    },
  };
});
// Generic reservation and ledger semantics, exercised on the Worker destination. The Worker's
// production reservation guard (preparation-only scope, then a fresh authenticated live read)
// is mocked open here ONLY; it is proven unmocked in worker-release-live-observation.test.mjs
// and, with the real command wrapper, in release-preflight-worker-reserve.test.mjs.
vi.mock("./worker-release-baseline-205.mjs", async (importOriginal) => ({ ...(await importOriginal()), workerBaselinePublishProblems: () => [] }));
vi.mock("./worker-release-live-observation.mjs", async (importOriginal) => ({ ...(await importOriginal()), liveReleaseCheck: () => ({ ok: true, problems: [] }) }));

import { sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";
import { computeBundleHash, resolveDeployableContent } from "./release-bundle.mjs";
import { RELEASE_DESTINATIONS, computeDestinationContentHash } from "./release-destinations.mjs";
import {
  activeReleaseAttempt,
  reserveAttestation,
  reservedConfigPinFrom,
} from "./release-preflight.mjs";
import {
  ARTIFACT_TRANSPORT_LIMITATION,
  classifyBuildOutput,
  consumeStagedArtifact,
  describeConfig,
  stageWorkerArtifact,
  stagedConfigFrom,
  stagingDirFor,
  workerArtifactContract,
  verifyStagedArtifact,
  workerPublishArgv,
} from "./release-artifact.mjs";

// Every test builds its own root under a temporary directory. The only tests
// that invoke the real Wrangler use its `--dry-run`, which never contacts
// Cloudflare; nothing here can publish.

const runAsync = promisify(execFile);
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REAL_CONFIG = fs.readFileSync(path.join(REPO, "worker/wrangler.release.toml"), "utf8");
const ATTEMPT = "attempt-0000-1111-2222";
const STAGED_MODULE = 'export default { async fetch() { return new Response("staged"); } };\n';

let root;

/**
 * A root holding a real attested bundle and a real reserved attempt.
 *
 * Hashes are computed by the same functions the release path uses, and the
 * ledger carries an actual PENDING_RECONCILIATION record: a fixture with made-up
 * digests could not tell a bound artifact from an unbound one.
 */
function seedRoot({ module = STAGED_MODULE, config = REAL_CONFIG, extras = { "index.js.map": "{}" }, reserve = true, configPin = undefined } = {}) {
  fs.mkdirSync(path.join(root, "worker"), { recursive: true });
  fs.writeFileSync(path.join(root, "worker/wrangler.release.toml"), config);
  // Legacy mutation probes below address wrangler.toml. Hard-linking it keeps
  // those probes aimed at the deployment-only source configuration.
  fs.linkSync(path.join(root, "worker/wrangler.release.toml"), path.join(root, "worker/wrangler.toml"));
  const built = path.join(root, ".release-bundle/worker");
  fs.mkdirSync(built, { recursive: true });
  fs.writeFileSync(path.join(built, "index.js"), module);
  for (const [name, body] of Object.entries(extras)) fs.writeFileSync(path.join(built, name), body);
  // The real binary, so the staged manifest records the version this repository
  // would actually invoke.
  fs.mkdirSync(path.join(root, "node_modules/.bin"), { recursive: true });
  fs.symlinkSync(path.join(REPO, "node_modules/.bin/wrangler"), path.join(root, "node_modules/.bin/wrangler"));
  return writeAttestation({ reserve, config: configPin });
}

/**
 * Rewrite the bundle manifest and the reserved attempt for whatever is built now.
 *
 * The hashes are computed by the release path's own functions, but the pending
 * record itself is written here rather than by `reserveAttestation`. The
 * integrated fixture below uses the production reservation writer instead, so a
 * pin missing from the real record cannot be masked by this one.
 */
function writeAttestation({
  reserve = true, contentHash = null, attemptId = ATTEMPT, state = "PENDING_RECONCILIATION",
  // `undefined` means "whatever the production pin builder produces for what is
  // on disk". A test that wants an unbound or wrong pin passes it explicitly.
  config = undefined,
} = {}) {
  const bundleHash = computeBundleHash(root, "worker");
  fs.writeFileSync(path.join(root, ".release-bundle/worker.json"), JSON.stringify({
    schemaVersion: 1, destination: "worker", commit: "a".repeat(40), builtAt: "2026-09-07T00:00:00.000Z",
    bundleHash, sourceHash: computeDestinationContentHash(root, "worker"),
    excludedSuffixes: [".map"], outDir: ".release-bundle/worker",
  }, null, 2));
  const attestationDir = path.join(root, ".release-attestations");
  fs.mkdirSync(attestationDir, { recursive: true });
  const pin = config === undefined
    ? reservedConfigPinFrom("worker", resolveDeployableContent(root, "worker"))
    : config;
  fs.writeFileSync(path.join(attestationDir, "published.json"), JSON.stringify({
    published: reserve ? { worker: { pending: {
      attemptId, commit: "a".repeat(40), contentHash: contentHash ?? bundleHash,
      sourceHash: computeDestinationContentHash(root, "worker"),
      attestedAt: "2026-09-07T00:00:00.000Z", reservedAt: "2026-09-07T00:00:00.000Z",
      state, actor: "release-writer", nonce: "n".repeat(32),
      ...(pin === null ? {} : { config: pin }),
    } } } : {},
    consumedNonces: [],
  }, null, 2));
  return bundleHash;
}

const sha256Of = (value) => crypto.createHash("sha256").update(value).digest("hex");
const fileEntriesOf = (directory) => fs.readdirSync(directory).sort()
  .map((name) => [name, sha256Of(fs.readFileSync(path.join(directory, name)))]);
const artifactPath = (...parts) => path.join(stagingDirFor(root, ATTEMPT), "artifact", ...parts);
const stage = () => stageWorkerArtifact({ root, attemptId: ATTEMPT });
const verify = () => verifyStagedArtifact({ root, attemptId: ATTEMPT });

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "release-artifact-"));
});

afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(root, { recursive: true, force: true });
});

describe("the staged artifact is the attested bundle", () => {
  it("stages the entrypoint and a configuration derived from the attested one", () => {
    seedRoot();
    const staged = stage();

    expect(staged.files.map(([name]) => name).sort()).toEqual(["index.js", "wrangler.toml"]);
    expect(fs.readFileSync(artifactPath("index.js"), "utf8")).toBe(STAGED_MODULE);
    // The attested configuration with only its entrypoint restaged.
    expect(fs.readFileSync(artifactPath("wrangler.toml"), "utf8")).toBe(stagedConfigFrom(REAL_CONFIG));
    expect(describeConfig(fs.readFileSync(artifactPath("wrangler.toml"), "utf8")))
      .toMatchObject({ main: '"index.js"', compatibility_date: '"2024-12-01"', name: '"catalystcash-api"' });
    expect(verify().ok).toBe(true);
  });

  it("keeps build output that is not uploaded out of the artifact", () => {
    // Source maps are not deployed, and an unexpected file in the artifact
    // directory has to stay a real finding.
    seedRoot();
    const staged = stage();
    expect(staged.sourceMapPolicy).toMatchObject({ uploadSourceMaps: false });
    expect(staged.sourceMapPolicy.excludedFromArtifact).toContain("index.js.map");
    expect(fs.existsSync(artifactPath("index.js.map"))).toBe(false);
  });

  it("refuses to rebuild: staging copies the bundle the attestation verified", () => {
    seedRoot();
    stage();
    // Nothing re-reads worker/src, so a later source change cannot reach the
    // staged bytes.
    fs.mkdirSync(path.join(root, "worker/src"), { recursive: true });
    fs.writeFileSync(path.join(root, "worker/src/index.js"), "throw new Error('rebuilt');\n");
    expect(fs.readFileSync(artifactPath("index.js"), "utf8")).toBe(STAGED_MODULE);
    expect(verify().ok).toBe(true);
  });

  it("refuses when there is no attested bundle to stage", () => {
    fs.mkdirSync(path.join(root, "worker"), { recursive: true });
    fs.writeFileSync(path.join(root, "worker/wrangler.release.toml"), REAL_CONFIG);
    expect(() => stage()).toThrow(/NO_ATTESTED_BUNDLE/);
  });

  it("refuses a configuration whose entrypoint is ambiguous", () => {
    expect(() => stagedConfigFrom("name = 'x'\n")).toThrow(/CONFIG_MAIN_AMBIGUOUS/);
    expect(() => stagedConfigFrom('main = "a"\nmain = "b"\n')).toThrow(/CONFIG_MAIN_AMBIGUOUS/);
  });
});

describe("one attempt owns its staging", () => {
  it("will not overwrite an artifact another attempt is about to consume", () => {
    seedRoot();
    stage();
    expect(() => stage()).toThrow(/ATTEMPT_STAGING_EXISTS/);
    // The first attempt's bytes are untouched.
    expect(fs.readFileSync(artifactPath("index.js"), "utf8")).toBe(STAGED_MODULE);
  });

  it("leaves an earlier attempt's bytes alone, and stops vouching for it", () => {
    seedRoot();
    stage();
    const other = "attempt-3333-4444-5555";
    fs.writeFileSync(path.join(root, ".release-bundle/worker/index.js"), "export default { fetch() {} };\n");
    writeAttestation({ attemptId: other });
    stageWorkerArtifact({ root, attemptId: other });

    // Untouched, and no longer the active reservation — which is exactly what
    // it should say, rather than continuing to verify.
    expect(fs.readFileSync(artifactPath("index.js"), "utf8")).toBe(STAGED_MODULE);
    expect(verify().problems.join(" ")).toMatch(new RegExp(`has ${other} reserved`));
    expect(verifyStagedArtifact({ root, attemptId: other }).ok).toBe(true);
  });

  it("keeps a real child process from staging against unresolved production provenance", () => {
    // The freeze boundary is the staging directory: another build may replace
    // .release-bundle/worker all it likes, and the attempt's bytes do not move.
    seedRoot();
    stage();
    const before = fs.readFileSync(artifactPath("index.js"), "utf8");

    // A separate process, because the guard has to hold between processes and
    // not merely within one.
    const source = [
      `import { stageWorkerArtifact } from ${JSON.stringify(new URL("./release-artifact.mjs", import.meta.url).href)};`,
      "try {",
      `  stageWorkerArtifact({ root: ${JSON.stringify(root)}, attemptId: ${JSON.stringify(ATTEMPT)} });`,
      '  console.log("STAGED_AGAIN");',
      "} catch (error) {",
      '  console.log(String(error.message).split(":")[0]);',
      "}",
    ].join("\n");
    const outcome = execFileSync("node", ["--input-type=module", "-e", source], { encoding: "utf8" }).trim();

    expect(outcome).toBe("RELEASE_BINDING_INVALID");
    expect(fs.readFileSync(artifactPath("index.js"), "utf8")).toBe(before);
    expect(verify().ok).toBe(true);
  }, 60_000);

  it("refuses an attempt id that is not one", () => {
    for (const bad of ["", "short", "../escape/../..", null]) {
      expect(() => stagingDirFor(root, bad)).toThrow(/INVALID_ATTEMPT_ID/);
    }
  });

  it("refuses a manifest that names a different attempt", () => {
    seedRoot();
    stage();
    const manifestPath = path.join(stagingDirFor(root, ATTEMPT), "manifest.json");
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    fs.writeFileSync(manifestPath, JSON.stringify({ ...manifest, attemptId: "attempt-9999-8888-7777" }));
    expect(verify().problems.join(" ")).toMatch(/names attempt/);
  });
});

describe("the consumption boundary rechecks everything", () => {
  it("catches changed bytes, an omitted module and an unexpected file", () => {
    for (const [label, tamper] of [
      ["changed bytes", () => fs.writeFileSync(artifactPath("index.js"), "export default {};\n")],
      ["omitted module", () => fs.rmSync(artifactPath("index.js"))],
      ["unexpected file", () => fs.writeFileSync(artifactPath("extra.js"), "//\n")],
    ]) {
      fs.rmSync(root, { recursive: true, force: true });
      root = fs.mkdtempSync(path.join(os.tmpdir(), "release-artifact-"));
      seedRoot();
      stage();
      tamper();
      const verification = verify();
      expect(verification.ok, label).toBe(false);
      expect(verification.problems.length, label).toBeGreaterThan(0);
    }
  });

  it("catches a swapped entrypoint", () => {
    seedRoot();
    stage();
    fs.renameSync(artifactPath("index.js"), artifactPath("other.js"));
    const problems = verify().problems.join(" ");
    expect(problems).toMatch(/index\.js is attested and missing/);
    expect(problems).toMatch(/other\.js is in the artifact and not in the manifest/);
  });

  it("catches a tampered staged configuration", () => {
    seedRoot();
    stage();
    fs.writeFileSync(artifactPath("wrangler.toml"),
      fs.readFileSync(artifactPath("wrangler.toml"), "utf8").replace('compatibility_date = "2024-12-01"', 'compatibility_date = "2030-01-01"'));
    expect(verify().problems.join(" ")).toMatch(/wrangler\.toml has changed since staging/);
  });

  it("catches the attested configuration changing after staging", () => {
    // The effective configuration is bound by re-deriving it, so an edit to the
    // source config after staging fails closed rather than being deployed.
    seedRoot();
    stage();
    fs.writeFileSync(path.join(root, "worker/wrangler.toml"), `${REAL_CONFIG}\n[vars]\nSNEAKY = "1"\n`);
    const problems = verify().problems.join(" ");
    expect(problems).toMatch(/worker\/wrangler\.release\.toml has changed since the artifact was staged/);
  });

  it("catches a staged configuration that enables source-map upload the artifact does not carry", () => {
    seedRoot({ config: `${REAL_CONFIG}upload_source_maps = true\n` });
    stage();
    expect(verify().problems.join(" ")).toMatch(/enables source-map upload/);
  });

  it("catches a tooling change since staging", () => {
    seedRoot();
    stage();
    const manifestPath = path.join(stagingDirFor(root, ATTEMPT), "manifest.json");
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    fs.writeFileSync(manifestPath, JSON.stringify({ ...manifest, tooling: { ...manifest.tooling, wrangler: "0.0.1" } }));
    expect(verify().problems.join(" ")).toMatch(/wrangler is .*not the 0\.0\.1/);
  });

  it("does not invoke the tool at all when verification fails", () => {
    seedRoot();
    stage();
    fs.rmSync(artifactPath("index.js"));
    const run = vi.fn();
    const outcome = consumeStagedArtifact({ root, attemptId: ATTEMPT, run });

    expect(outcome).toMatchObject({ ok: false, consumed: false, stage: "VERIFICATION" });
    expect(run).not.toHaveBeenCalled();
  });
});

describe("invocation outcomes", () => {
  it("names the exact command, and never a real publish by default", () => {
    expect(workerPublishArgv()).toEqual([
      "deploy", "--no-bundle", "--config", "wrangler.toml", "--keep-vars", "--dry-run", "--outdir", "emitted",
    ]);
    expect(workerPublishArgv({ mode: "publish" })).toEqual([
      "deploy", "--no-bundle", "--config", "wrangler.toml", "--keep-vars",
    ]);
    expect(() => workerPublishArgv({ mode: "whatever" })).toThrow(/INVALID_PUBLISH_MODE/);
  });

  it("leaves the attempt pending when the invocation fails", () => {
    // Invoked and unsuccessful: whether anything was published is unknown, so
    // the attempt is neither confirmed nor dropped.
    seedRoot();
    stage();
    const outcome = consumeStagedArtifact({
      root, attemptId: ATTEMPT,
      run: () => ({ status: 1, stdout: "", stderr: "upload rejected" }),
    });
    expect(outcome).toMatchObject({ ok: false, consumed: false, stage: "INVOCATION", pendingReconciliation: true });
  });

  it("refuses when the tool emits a module that is not the staged one", () => {
    seedRoot();
    stage();
    const outcome = consumeStagedArtifact({
      root, attemptId: ATTEMPT,
      run: () => {
        const emitted = path.join(stagingDirFor(root, ATTEMPT), "emitted");
        fs.mkdirSync(emitted, { recursive: true });
        fs.writeFileSync(path.join(emitted, "index.js"), "export default { fetch() {} };\n");
        return { status: 0, stdout: "", stderr: "" };
      },
    });
    expect(outcome).toMatchObject({ ok: false, emittedMatchesStaged: false });
    expect(outcome.problems.join(" ")).toMatch(/not the staged module/);
  });

  it("states the limitation it cannot close offline", () => {
    expect(ARTIFACT_TRANSPORT_LIMITATION).toMatch(/not proof of what a real upload transmits/);
  });
});

describe("the real tool consumes the staged bytes", () => {
  it("emits the staged module unchanged, without rebuilding from source", async () => {
    // The decisive check. The staged module is a few bytes that Wrangler would
    // never produce from worker/src, so an emitted copy of it is proof the tool
    // consumed this artifact rather than building its own.
    root = fs.mkdtempSync(path.join(os.tmpdir(), "release-artifact-"));
    fs.mkdirSync(path.join(root, "worker/src"), { recursive: true });
    fs.writeFileSync(path.join(root, "worker/src/index.js"), "export default { fetch() { return new Response('source'); } };\n");
    seedRoot();
    stage();

    const outcome = consumeStagedArtifact({ root, attemptId: ATTEMPT });

    expect(outcome.problems ?? []).toEqual([]);
    expect(outcome).toMatchObject({ ok: true, consumed: true, stage: "DRY_RUN", emittedMatchesStaged: true });
    const emitted = fs.readFileSync(path.join(stagingDirFor(root, ATTEMPT), "emitted/index.js"), "utf8");
    expect(emitted).toBe(STAGED_MODULE);
    expect(emitted).not.toContain("source");
  }, 180_000);
});

describe("the artifact is bound to the attempt that was reserved", () => {
  it("refuses shared bytes that changed between reserving and staging", () => {
    // The cut the old code missed entirely: the reservation attests one bundle
    // and staging copies another, while the manifest still names the first.
    seedRoot();
    fs.writeFileSync(path.join(root, ".release-bundle/worker/index.js"),
      "export default { fetch() { return new Response('B'); } };\n");
    expect(() => stage()).toThrow(/NO_ATTESTED_BUNDLE/);

    // Even with the bundle manifest rewritten to match B, the reservation still
    // attests A, and that is the record staging has to agree with.
    const bundleHash = computeBundleHash(root, "worker");
    const manifestPath = path.join(root, ".release-bundle/worker.json");
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    fs.writeFileSync(manifestPath, JSON.stringify({ ...manifest, bundleHash }));
    expect(() => stage()).toThrow(/ATTESTED_CONTENT_CHANGED/);
    expect(fs.existsSync(stagingDirFor(root, ATTEMPT))).toBe(false);
  });

  it("refuses a configuration that changed between reserving and staging", () => {
    seedRoot();
    fs.writeFileSync(path.join(root, "worker/wrangler.toml"), `${REAL_CONFIG}\n[vars]\nSNEAKY = "1"\n`);
    // wrangler.toml is one of the destination's published paths, so the source
    // hash the bundle was attested against no longer holds.
    expect(() => stage()).toThrow(/NO_ATTESTED_BUNDLE/);
  });

  it("refuses a wrong, absent or already-resolved attempt", () => {
    for (const [label, seed, attemptId] of [
      ["nonexistent", () => seedRoot({ reserve: false }), ATTEMPT],
      ["wrong", () => seedRoot(), "attempt-9999-8888-7777"],
      ["resolved", () => { seedRoot(); writeAttestation({ state: "CONFIRMED" }); }, ATTEMPT],
    ]) {
      fs.rmSync(root, { recursive: true, force: true });
      root = fs.mkdtempSync(path.join(os.tmpdir(), "release-artifact-"));
      seed();
      expect(() => stageWorkerArtifact({ root, attemptId }), label)
        .toThrow(/NO_ACTIVE_ATTEMPT|ATTEMPT_MISMATCH|ATTEMPT_NOT_PENDING/);
    }
  });

  it("refuses a rewritten manifest and replacement files at consumption", () => {
    // Self-consistency is what the old check proved. The reservation lives
    // outside this directory and cannot be rewritten from inside it.
    seedRoot();
    stage();
    const replacement = "export default { fetch() { return new Response('B'); } };\n";
    fs.writeFileSync(artifactPath("index.js"), replacement);
    const manifestPath = path.join(stagingDirFor(root, ATTEMPT), "manifest.json");
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    const files = [["index.js", crypto.createHash("sha256").update(replacement).digest("hex")],
      manifest.files.find(([name]) => name === "wrangler.toml")];
    fs.writeFileSync(manifestPath, JSON.stringify({
      ...manifest, files, artifactHash: manifest.artifactHash,
    }, null, 2));

    const problems = verify().problems.join(" ");
    expect(problems).toMatch(/the staged copy hashes/);
    expect(verify().ok).toBe(false);
  });

  it("refuses when the module contract's required module is gone", () => {
    seedRoot();
    stage();
    fs.rmSync(artifactPath("index.js"));
    expect(verify().problems.join(" ")).toMatch(/contract requires index\.js/);
  });

  it("refuses build output the module contract does not classify", () => {
    // Quietly setting an unknown output aside would make the upload set
    // whatever the build happened to emit.
    seedRoot({ extras: { "index.js.map": "{}", "extra.wasm": "\0asm" } });
    expect(() => stage()).toThrow(/UNSUPPORTED_BUILD_OUTPUT/);
  });

  it("records the module contract it staged against", () => {
    seedRoot();
    const staged = stage();
    expect(staged.moduleContract.required).toEqual(["index.js"]);
    expect(staged.moduleContract.buildOnly).toEqual(["index.js.map"]);
    expect(staged.copyHash).toBe(staged.attested.contentHash);
    expect(staged.attempt.attemptId).toBe(ATTEMPT);
  });
});

describe("one attempt gets one writer", () => {
  const child = (label, other, barrier, attemptId) => {
    const mine = path.join(barrier, `${label}.at-claim`);
    const theirs = path.join(barrier, `${other}.at-claim`);
    const source = [
      `import { stageWorkerArtifact } from ${JSON.stringify(new URL("./release-artifact.mjs", import.meta.url).href)};`,
      'import fs from "node:fs";',
      // Both processes stamp their arrival, read the other's, and then wait for
      // the same computed instant. Polling alone left them milliseconds apart,
      // which is enough for one to finish before the other looks — the exact
      // reason the previous overlap test proved nothing.
      `fs.writeFileSync(${JSON.stringify(mine)}, String(Date.now()));`,
      "const spin = (until) => { while (Date.now() < until) { /* deliberate busy wait */ } };",
      "const read = (file) => { const until = Date.now() + 5000;",
      "  while (Date.now() < until) { try { return Number(fs.readFileSync(file, 'utf8')); } catch { /* not yet */ } }",
      "  throw new Error('RENDEZVOUS_TIMEOUT'); };",
      `const beforeClaim = () => spin(Math.max(read(${JSON.stringify(mine)}), read(${JSON.stringify(theirs)})) + 250);`,
      "try {",
      `  const staged = stageWorkerArtifact({ root: ${JSON.stringify(root)}, attemptId: ${JSON.stringify(attemptId)},`,
      `    owner: ${JSON.stringify(label)}, beforeClaim });`,
      '  console.log("STAGED " + staged.owner);',
      "} catch (error) {",
      '  console.log(String(error.message).split(":")[0]);',
      "}",
    ].join("\n");
    // Asynchronous on purpose: execFileSync would run these one after the
    // other, which is the very thing that made an earlier overlap test prove
    // nothing about simultaneous writers.
    return runAsync("node", ["--input-type=module", "-e", source], { encoding: "utf8" })
      .then(({ stdout }) => stdout.trim());
  };

  it("refuses both real child processes before either can stage unresolved provenance (supplemental)", async () => {
    seedRoot();
    // Supplemental, and deliberately not the proof. The exclusivity contract
    // is asserted deterministically above; this exercises two real processes,
    // whose interleaving is a property of the machine rather than of the code,
    // so it is kept short and its rendezvous fails loudly if they never meet.
    for (const round of [1, 2]) {
      const attemptId = `attempt-race-${round}-000000`;
      writeAttestation({ attemptId });
      const barrier = fs.mkdtempSync(path.join(os.tmpdir(), "stage-barrier-"));
      try {
        // Alternated, so a machine that consistently favours whichever process
        // is spawned first cannot make every round come out the same way.
        const pair = [child("one", "two", barrier, attemptId), child("two", "one", barrier, attemptId)];
        const outcomes = (await Promise.all(round % 2 === 0 ? pair.reverse() : pair)).sort();

        expect(outcomes, `round ${round}`).toEqual([
          "RELEASE_BINDING_INVALID",
          "RELEASE_BINDING_INVALID",
        ]);
        expect(fs.existsSync(stagingDirFor(root, attemptId)), `round ${round}`).toBe(false);
      } finally {
        fs.rmSync(barrier, { recursive: true, force: true });
      }
    }
  }, 120_000);

  it("claims exclusively: a second claim for the same attempt cannot succeed", () => {
    // The deterministic statement of the contract. mkdir without `recursive`
    // either creates the directory or fails, so a second claim has no path to
    // success — no timing, no repetition and no machine luck involved.
    seedRoot();
    stage();
    expect(() => stage()).toThrow(/ATTEMPT_STAGING_EXISTS/);

    // And against a bare directory, which is what a crashed claimant leaves.
    const other = "attempt-claim-contract-01";
    writeAttestation({ attemptId: other });
    fs.mkdirSync(stagingDirFor(root, other), { recursive: true });
    expect(() => stageWorkerArtifact({ root, attemptId: other })).toThrow(/ATTEMPT_STAGING_EXISTS/);
  });

  it("refuses to consume an interrupted staging, and will not overwrite it", () => {
    // A claim with no completion marker is a staging that stopped partway. Its
    // bytes are unknown, so they are neither used nor replaced.
    seedRoot();
    const stagingDir = stagingDirFor(root, ATTEMPT);
    fs.mkdirSync(stagingDir, { recursive: true });
    fs.writeFileSync(path.join(stagingDir, "staging-state.json"),
      JSON.stringify({ state: "CLAIMING", attemptId: ATTEMPT, owner: "crashed", claimedAt: "2026-09-07T00:00:00.000Z" }));

    const verification = verify();
    expect(verification.ok).toBe(false);
    expect(verification.problems.join(" ")).toMatch(/CLAIMING.*needs reconciliation/);
    expect(() => stage()).toThrow(/ATTEMPT_STAGING_EXISTS/);
    expect(JSON.parse(fs.readFileSync(path.join(stagingDir, "staging-state.json"), "utf8")).owner).toBe("crashed");
  });

  it("does not invoke the tool for an interrupted staging", () => {
    seedRoot();
    const stagingDir = stagingDirFor(root, ATTEMPT);
    fs.mkdirSync(stagingDir, { recursive: true });
    fs.writeFileSync(path.join(stagingDir, "staging-state.json"),
      JSON.stringify({ state: "CLAIMING", attemptId: ATTEMPT, owner: "crashed" }));
    const run = vi.fn();
    expect(consumeStagedArtifact({ root, attemptId: ATTEMPT, run })).toMatchObject({ ok: false, stage: "VERIFICATION" });
    expect(run).not.toHaveBeenCalled();
  });

  it("leaves the claim explicit when the shared build is replaced mid-copy", () => {
    // The copy is rehashed against the pinned identity, so a build swapped
    // underneath it cannot be staged as if it were the attested one.
    seedRoot();
    const built = path.join(root, ".release-bundle/worker/index.js");
    expect(() => stageWorkerArtifact({
      root, attemptId: ATTEMPT,
      beforeClaim: () => fs.writeFileSync(built, "export default { fetch() { return new Response('swapped'); } };\n"),
    })).toThrow(/INCOMPLETE_COPY/);

    const stagingDir = stagingDirFor(root, ATTEMPT);
    expect(JSON.parse(fs.readFileSync(path.join(stagingDir, "staging-state.json"), "utf8")).state).toBe("CLAIMING");
    expect(verify().ok).toBe(false);
  });
});

describe("configuration is pinned to the reservation, not read again later", () => {
  it("refuses a configuration that changes after the inputs were resolved", () => {
    // The review's probe: approved-worker / 2024-12-01 becomes different-worker
    // / 2025-12-01 after resolution and before copying. Nothing about the
    // reservation changed, and the old code staged the new configuration and
    // verified clean.
    seedRoot();
    const swap = () => fs.writeFileSync(path.join(root, "worker/wrangler.toml"),
      REAL_CONFIG.replace('name = "catalystcash-api"', 'name = "different-worker"')
        .replace('compatibility_date = "2024-12-01"', 'compatibility_date = "2025-12-01"'));

    expect(() => stageWorkerArtifact({ root, attemptId: ATTEMPT, beforeClaim: swap }))
      .toThrow(/SOURCE_CHANGED_DURING_STAGING/);

    // The claim is left explicit rather than tidied away.
    const stagingDir = stagingDirFor(root, ATTEMPT);
    expect(JSON.parse(fs.readFileSync(path.join(stagingDir, "staging-state.json"), "utf8")).state).toBe("CLAIMING");
    expect(verify().ok).toBe(false);
  });

  it("stages the configuration resolved at the start, not the one on disk later", () => {
    // Even where the swap is reverted before the post-copy check, the bytes
    // staged are the ones that were resolved and reserved.
    seedRoot();
    const swapAndBack = () => {
      fs.writeFileSync(path.join(root, "worker/wrangler.toml"),
        REAL_CONFIG.replace('name = "catalystcash-api"', 'name = "different-worker"'));
      fs.writeFileSync(path.join(root, "worker/wrangler.toml"), REAL_CONFIG);
    };
    const staged = stageWorkerArtifact({ root, attemptId: ATTEMPT, beforeClaim: swapAndBack });

    expect(staged.config.settings.name).toBe('"catalystcash-api"');
    expect(fs.readFileSync(artifactPath("wrangler.toml"), "utf8")).toBe(stagedConfigFrom(REAL_CONFIG));
    expect(verify().ok).toBe(true);
  });

  it("refuses when the reservation pins different inputs", () => {
    seedRoot();
    const attestationPath = path.join(root, ".release-attestations/published.json");
    const ledger = JSON.parse(fs.readFileSync(attestationPath, "utf8"));
    ledger.published.worker.pending.sourceHash = "f".repeat(64);
    fs.writeFileSync(attestationPath, JSON.stringify(ledger, null, 2));

    expect(() => stage()).toThrow(/RESERVED_SOURCE_MISMATCH/);
  });

  it("refuses at consumption when the artifact claims inputs the reservation did not pin", () => {
    seedRoot();
    stage();
    const manifestPath = path.join(stagingDirFor(root, ATTEMPT), "manifest.json");
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    fs.writeFileSync(manifestPath, JSON.stringify({
      ...manifest, attested: { ...manifest.attested, sourceHash: "f".repeat(64) },
    }, null, 2));

    expect(verify().problems.join(" ")).toMatch(/pins inputs/);
  });
});

describe("the verifier's policy comes from the contract, not the manifest", () => {
  it("refuses a decoy configuration and a hidden module", () => {
    // The review's probe, exactly: keep an approved copy at checked.toml, put an
    // unapproved config at wrangler.toml naming a replacement entrypoint, add
    // replacement.map, and rewrite the manifest to verify checked.toml and
    // exclude .toml. The old verifier read the decoy and passed.
    seedRoot();
    stage();
    const approved = fs.readFileSync(artifactPath("wrangler.toml"), "utf8");
    fs.writeFileSync(artifactPath("checked.toml"), approved);
    fs.writeFileSync(artifactPath("wrangler.toml"),
      approved.replace('name = "catalystcash-api"', 'name = "unapproved-worker"')
        .replace('main = "index.js"', 'main = "replacement.map"'));
    fs.writeFileSync(artifactPath("replacement.map"), "export default { fetch() {} };\n");

    const manifestPath = path.join(stagingDirFor(root, ATTEMPT), "manifest.json");
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    const files = fileEntriesOf(path.join(stagingDirFor(root, ATTEMPT), "artifact"));
    fs.writeFileSync(manifestPath, JSON.stringify({
      ...manifest,
      files,
      artifactHash: manifest.artifactHash,
      config: { ...manifest.config, name: "checked.toml", stagedBytesHash: sha256Of(approved) },
      moduleContract: { ...manifest.moduleContract, excludeSuffixes: [".map", ".toml"] },
    }, null, 2));

    const problems = verify().problems.join(" ");
    expect(verify().ok).toBe(false);
    // It reads the file the invocation reads, and it refuses the extra bytes.
    expect(problems).toMatch(/checked\.toml is in the artifact and the contract does not allow it/);
    expect(problems).toMatch(/replacement\.map is in the artifact and the contract does not allow it/);
    expect(problems).toMatch(/wrangler\.toml is not the attested configuration/);
    expect(problems).toMatch(/the manifest nominates checked\.toml/);
    expect(problems).toMatch(/module contract this build does not implement/);
  });

  it("checks the configuration the invocation names, whatever the manifest says", () => {
    expect(workerPublishArgv()).toContain(workerArtifactContract().configName);
    expect(workerArtifactContract().configName).toBe("wrangler.toml");
  });

  it("refuses an entrypoint the staged configuration redirects", () => {
    seedRoot();
    stage();
    const approved = fs.readFileSync(artifactPath("wrangler.toml"), "utf8");
    fs.writeFileSync(artifactPath("wrangler.toml"), approved.replace('main = "index.js"', 'main = "elsewhere.js"'));
    const problems = verify().problems.join(" ");
    expect(problems).toMatch(/names elsewhere\.js as its entrypoint/);
  });

  it("refuses build output set aside on the wrong side of the contract", () => {
    seedRoot();
    stage();
    const stagingDir = stagingDirFor(root, ATTEMPT);
    fs.copyFileSync(path.join(stagingDir, "artifact/index.js"), path.join(stagingDir, "excluded/index.js"));
    expect(verify().problems.join(" ")).toMatch(/index\.js is required and was set aside/);
  });
});

describe("the configuration consumed is the configuration reserved", () => {
  /**
   * The review's probe, exactly.
   *
   * Stage, then repoint `worker/wrangler.toml` at a different Worker and
   * compatibility date, restage its normal derivation, and correct only the
   * manifest's own config hashes, file list and artifact hash. The attested
   * block and the whole reserved ledger are left untouched, and `index.js` is
   * never touched, so the copied-bundle hash — which excludes the generated
   * configuration — still agrees. Against the previous commit this verified
   * `ok:true, problems:[]`.
   */
  function rewriteAfterStaging(nextConfig) {
    const stagingDir = stagingDirFor(root, ATTEMPT);
    const artifactDir = path.join(stagingDir, "artifact");
    fs.writeFileSync(path.join(root, "worker/wrangler.toml"), nextConfig);
    fs.writeFileSync(path.join(artifactDir, "wrangler.toml"), stagedConfigFrom(nextConfig));
    const manifestPath = path.join(stagingDir, "manifest.json");
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    const files = fileEntriesOf(artifactDir);
    fs.writeFileSync(manifestPath, JSON.stringify({
      ...manifest,
      files,
      artifactHash: sha256Canonical(files),
      config: {
        ...manifest.config,
        sourceBytesHash: sha256Of(nextConfig),
        stagedBytesHash: sha256Of(stagedConfigFrom(nextConfig)),
      },
    }, null, 2));
    return manifest;
  }

  const REPOINTED = REAL_CONFIG
    .replace('name = "catalystcash-api"', 'name = "different-worker"')
    .replace('compatibility_date = "2024-12-01"', 'compatibility_date = "2025-12-01"');

  it("refuses a post-staging rewrite of the source, the staged config and the manifest", () => {
    seedRoot();
    stage();
    expect(verify().problems).toEqual([]);

    const before = rewriteAfterStaging(REPOINTED);
    // Nothing the manifest could not restate has changed.
    const after = JSON.parse(fs.readFileSync(path.join(stagingDirFor(root, ATTEMPT), "manifest.json"), "utf8"));
    expect(after.attested).toEqual(before.attested);
    expect(fs.readFileSync(artifactPath("index.js"), "utf8")).toBe(STAGED_MODULE);
    expect(describeConfig(fs.readFileSync(artifactPath("wrangler.toml"), "utf8")))
      .toMatchObject({ name: '"different-worker"', compatibility_date: '"2025-12-01"' });

    const outcome = verify();
    expect(outcome.ok).toBe(false);
    // The refusal names the ledger, not the manifest: every manifest-anchored
    // check agrees with the rewrite, which is the whole point of it.
    expect(outcome.problems.join(" ")).toMatch(/the wrangler\.toml the tool will load hashes .* reserved/);
  });

  it("refuses the rewrite without invoking the tool", () => {
    seedRoot();
    stage();
    rewriteAfterStaging(REPOINTED);
    const run = vi.fn();

    const outcome = consumeStagedArtifact({ root, attemptId: ATTEMPT, run });
    expect(run).not.toHaveBeenCalled();
    expect(outcome).toMatchObject({ ok: false, consumed: false, stage: "VERIFICATION" });
  });

  it("refuses an attempt reserved before the configuration was pinned", () => {
    // The absent field is the whole case: an old record must not be handed the
    // new guarantee by a comparison that skips when the pin is missing.
    seedRoot({ configPin: null });
    expect(() => stage()).toThrow(/UNBOUND_RESERVED_CONFIG.*reserved without a configuration pin/s);
  });

  it("refuses at consumption when the pin disappears after staging", () => {
    seedRoot();
    stage();
    const ledgerPath = path.join(root, ".release-attestations/published.json");
    const ledger = JSON.parse(fs.readFileSync(ledgerPath, "utf8"));
    delete ledger.published.worker.pending.config;
    fs.writeFileSync(ledgerPath, JSON.stringify(ledger, null, 2));

    const run = vi.fn();
    expect(verify().problems.join(" ")).toMatch(/reserved without a configuration pin/);
    expect(consumeStagedArtifact({ root, attemptId: ATTEMPT, run }).stage).toBe("VERIFICATION");
    expect(run).not.toHaveBeenCalled();
  });

  it("refuses a pin of a version this build does not implement", () => {
    seedRoot();
    const pinned = reservedConfigPinFrom("worker", resolveDeployableContent(root, "worker"));
    writeAttestation({ config: { ...pinned, pinVersion: 99 } });
    expect(() => stage()).toThrow(/UNBOUND_RESERVED_CONFIG.*pin is version 99/s);
  });

  it("refuses a pin that describes a file other than the one the tool reads", () => {
    seedRoot();
    const pinned = reservedConfigPinFrom("worker", resolveDeployableContent(root, "worker"));
    writeAttestation({ config: { ...pinned, name: "checked.toml" } });
    expect(() => stage()).toThrow(/UNBOUND_RESERVED_CONFIG.*checked\.toml/s);
  });

  it("refuses when the reservation pinned a different configuration", () => {
    // A pin built from bytes that are not the ones on disk: staging refuses
    // rather than staging the working tree's configuration under that attempt.
    seedRoot();
    writeAttestation({
      config: reservedConfigPinFrom("worker", {
        sourceConfig: { path: "worker/wrangler.release.toml", bytes: REPOINTED },
      }),
    });
    expect(() => stage()).toThrow(/RESERVED_CONFIG_MISMATCH/);
  });

  it("refuses at consumption when the reserved configuration is swapped under a staged artifact", () => {
    seedRoot();
    stage();
    const ledgerPath = path.join(root, ".release-attestations/published.json");
    const ledger = JSON.parse(fs.readFileSync(ledgerPath, "utf8"));
    ledger.published.worker.pending.config = reservedConfigPinFrom("worker", {
      sourceConfig: { path: "worker/wrangler.release.toml", bytes: REPOINTED },
    });
    fs.writeFileSync(ledgerPath, JSON.stringify(ledger, null, 2));

    const problems = verify().problems.join(" ");
    expect(problems).toMatch(/the wrangler\.toml the tool will load hashes/);
    expect(problems).toMatch(/worker\/wrangler\.release\.toml hashes .* reserved/);
  });

  it("still consumes an isolated module after unrelated worker/src changes", () => {
    // The accepted property this must not cost: staging does not re-enter
    // worker/src, and pinning the configuration does not turn consumption into a
    // current-checkout check of everything else.
    seedRoot();
    stage();
    fs.mkdirSync(path.join(root, "worker/src"), { recursive: true });
    fs.writeFileSync(path.join(root, "worker/src/index.js"), "throw new Error('rebuilt later');\n");

    expect(computeDestinationContentHash(root, "worker"))
      .not.toBe(activeReleaseAttempt({ root, destination: "worker" }).sourceHash);
    expect(verify().problems).toEqual([]);
  });
});

describe("a reservation written by the release path itself", () => {
  /**
   * Reserve through `reserveAttestation`, the function the deploy script calls.
   *
   * The other fixtures hand-write published.json; this one does not, so a pin
   * the production record fails to carry shows up here instead of being
   * supplied by the test.
   */
  function reserveForReal() {
    seedRoot({ reserve: false });
    const deployableContent = resolveDeployableContent(root, "worker");
    const facts = {
      destination: "worker",
      head: "a".repeat(40),
      actualContentHash: deployableContent.hash,
      deployableContent,
      worktreeDirtyPaths: [],
      attestation: { nonce: "n".repeat(32), verifiedAt: new Date().toISOString(), actor: "release-writer" },
    };
    const reservation = reserveAttestation({
      root,
      destination: "worker",
      facts,
      attestationDir: path.join(root, ".release-attestations"),
      currentFacts: () => facts,
    });
    return { reservation, deployableContent };
  }

  it("carries the content and input pins staging needs", () => {
    const { deployableContent } = reserveForReal();
    const attempt = activeReleaseAttempt({ root, destination: "worker" });

    expect(attempt.state).toBe("PENDING_RECONCILIATION");
    expect(attempt.contentHash).toBe(deployableContent.hash);
    expect(attempt.sourceHash).toBe(deployableContent.sourceHash);
  });

  it("pins the configuration, and pins the staged form it will be consumed as", () => {
    // Written by the production reservation writer, not by the fixture: a pin
    // the real path forgets to record fails here.
    reserveForReal();
    const attempt = activeReleaseAttempt({ root, destination: "worker" });

    expect(attempt.config).toMatchObject({
      pinVersion: 1, path: "worker/wrangler.release.toml", name: "wrangler.toml", entrypoint: "index.js",
      sourceBytesHash: sha256Of(REAL_CONFIG),
      stagedBytesHash: sha256Of(stagedConfigFrom(REAL_CONFIG)),
    });
  });

  it("stages and consumes end to end from that reservation", async () => {
    const { reservation } = reserveForReal();
    const staged = stageWorkerArtifact({ root, attemptId: reservation.attemptId });

    expect(staged.attempt.attemptId).toBe(reservation.attemptId);
    expect(staged.attested.sourceHash).toBe(staged.attempt.sourceHash);
    // The configuration the tool will load is the staged form the reservation
    // pinned, end to end from the production writer.
    expect(staged.attempt.config.stagedBytesHash)
      .toBe(sha256Of(fs.readFileSync(path.join(stagingDirFor(root, reservation.attemptId), "artifact/wrangler.toml"))));
    const verification = verifyStagedArtifact({ root, attemptId: reservation.attemptId });
    expect(verification.problems).toEqual([]);

    const outcome = consumeStagedArtifact({ root, attemptId: reservation.attemptId });
    expect(outcome).toMatchObject({ ok: true, consumed: true, stage: "DRY_RUN", emittedMatchesStaged: true });
    expect(fs.readFileSync(path.join(stagingDirFor(root, reservation.attemptId), "emitted/index.js"), "utf8"))
      .toBe(STAGED_MODULE);
    expect(describeConfig(fs.readFileSync(
      path.join(stagingDirFor(root, reservation.attemptId), "artifact/wrangler.toml"), "utf8",
    ))).toMatchObject({ name: '"catalystcash-api"', compatibility_date: '"2024-12-01"' });
  }, 180_000);

  it("refuses the post-staging rewrite against a real reservation, before invoking anything", () => {
    const { reservation } = reserveForReal();
    stageWorkerArtifact({ root, attemptId: reservation.attemptId });
    const stagingDir = stagingDirFor(root, reservation.attemptId);
    const repointed = REAL_CONFIG
      .replace('name = "catalystcash-api"', 'name = "different-worker"')
      .replace('compatibility_date = "2024-12-01"', 'compatibility_date = "2025-12-01"');
    fs.writeFileSync(path.join(root, "worker/wrangler.toml"), repointed);
    fs.writeFileSync(path.join(stagingDir, "artifact/wrangler.toml"), stagedConfigFrom(repointed));
    const manifestPath = path.join(stagingDir, "manifest.json");
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    const files = fileEntriesOf(path.join(stagingDir, "artifact"));
    fs.writeFileSync(manifestPath, JSON.stringify({
      ...manifest,
      files,
      artifactHash: sha256Canonical(files),
      config: { ...manifest.config, sourceBytesHash: sha256Of(repointed),
        stagedBytesHash: sha256Of(stagedConfigFrom(repointed)) },
    }, null, 2));

    const run = vi.fn();
    const outcome = consumeStagedArtifact({ root, attemptId: reservation.attemptId, run });
    expect(run).not.toHaveBeenCalled();
    expect(outcome).toMatchObject({ ok: false, consumed: false, stage: "VERIFICATION" });
    expect(outcome.problems.join(" ")).toMatch(/the tool will load hashes .* reserved/);
  });

  it("refuses a configuration change made after that reservation", () => {
    const { reservation } = reserveForReal();
    fs.writeFileSync(path.join(root, "worker/wrangler.toml"),
      REAL_CONFIG.replace('compatibility_date = "2024-12-01"', 'compatibility_date = "2025-12-01"'));

    expect(() => stageWorkerArtifact({ root, attemptId: reservation.attemptId }))
      .toThrow(/NO_ATTESTED_BUNDLE|RESERVED_SOURCE_MISMATCH/);
  });
});

// R1. Two modules decide which build outputs are left out of the content hash:
// the destination's bundle rule, which the attestation hashes with, and the
// artifact contract, which the staged copy is rehashed with. They are separate
// on purpose — the verifier must not read its policy out of a manifest — but a
// change to one and not the other means the attested hash and the staged hash
// stop describing the same bytes, and the first thing that notices is a deploy
// refusing itself at INCOMPLETE_COPY. So the agreement is pinned here, and a
// README-bearing bundle is staged end to end rather than reasoned about.
describe("the two build-only exclusion rules agree", () => {
  it("excludes exactly the same suffixes in the bundle rule and the artifact contract", () => {
    const contract = workerArtifactContract();
    expect([...RELEASE_DESTINATIONS.worker.bundle.excludeSuffixes]).toEqual([...contract.excludeSuffixes]);
  });

  it("excludes every build-only output, in both rules", () => {
    const contract = workerArtifactContract();
    const excluded = (list, name) => list.some((suffix) => name.endsWith(suffix));
    for (const name of ["index.js.map", "README.md"]) {
      expect(classifyBuildOutput(name, contract)).toBe("BUILD_ONLY");
      expect(excluded(contract.excludeSuffixes, name)).toBe(true);
      expect(excluded([...RELEASE_DESTINATIONS.worker.bundle.excludeSuffixes], name)).toBe(true);
    }
  });

  it("excludes nothing that is uploaded or that the deployment is configured by", () => {
    // The exclusion list shrinks what integrity covers. Deployable code and the
    // configuration the tool actually reads must never fall inside it, whatever
    // else is added later.
    const contract = workerArtifactContract();
    const excluded = (list, name) => list.some((suffix) => name.endsWith(suffix));
    for (const name of [...contract.requiredModules, contract.configName]) {
      expect(classifyBuildOutput(name, contract)).not.toBe("BUILD_ONLY");
      expect(excluded(contract.excludeSuffixes, name)).toBe(false);
      expect(excluded([...RELEASE_DESTINATIONS.worker.bundle.excludeSuffixes], name)).toBe(false);
    }
  });

  it("stages a build that carries Wrangler's timestamped README and still matches the attested hash", () => {
    // The real defect: Wrangler writes this file beside the module with the
    // build time in it, so the deploy-time rebuild hashed differently from the
    // attestation. Staging it here is the case no unit test covered.
    const bundleHash = seedRoot({
      extras: { "index.js.map": "{}", "README.md": "Built 2026-09-21T02:00:00.000Z\n" },
    });
    const staged = stage();

    expect(staged.copyHash).toBe(bundleHash);
    expect(staged.files.map(([name]) => name).sort()).toEqual(["index.js", "wrangler.toml"]);
    expect(staged.moduleContract.buildOnly.sort()).toEqual(["README.md", "index.js.map"]);
    expect(fs.existsSync(artifactPath("README.md"))).toBe(false);
    expect(verify().ok).toBe(true);
  });

  it("still notices a build output that is neither uploaded nor build-only", () => {
    // The exclusion is narrow: an unrecognised file is a refusal, not a shrug,
    // so widening the build-only set by accident cannot pass quietly.
    expect(classifyBuildOutput("extra.txt", workerArtifactContract())).toBe("UNSUPPORTED");
    seedRoot({ extras: { "index.js.map": "{}", "extra.txt": "unexpected\n" } });
    expect(() => stage()).toThrow(/UNSUPPORTED|extra\.txt/);
  });
});
