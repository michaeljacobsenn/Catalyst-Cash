import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  ARTIFACT_TRANSPORT_LIMITATION,
  consumeStagedArtifact,
  describeConfig,
  stageWorkerArtifact,
  stagedConfigFrom,
  stagingDirFor,
  verifyStagedArtifact,
  workerPublishArgv,
} from "./release-artifact.mjs";

// Every test builds its own root under a temporary directory. The only tests
// that invoke the real Wrangler use its `--dry-run`, which never contacts
// Cloudflare; nothing here can publish.

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REAL_CONFIG = fs.readFileSync(path.join(REPO, "worker/wrangler.toml"), "utf8");
const ATTEMPT = "attempt-0000-1111-2222";
const STAGED_MODULE = 'export default { async fetch() { return new Response("staged"); } };\n';

let root;

/** A root holding an already-attested bundle, the way release-bundle.mjs leaves one. */
function seedRoot({ module = STAGED_MODULE, config = REAL_CONFIG, extras = { "index.js.map": "{}" } } = {}) {
  fs.mkdirSync(path.join(root, "worker"), { recursive: true });
  fs.writeFileSync(path.join(root, "worker/wrangler.toml"), config);
  const built = path.join(root, ".release-bundle/worker");
  fs.mkdirSync(built, { recursive: true });
  fs.writeFileSync(path.join(built, "index.js"), module);
  for (const [name, body] of Object.entries(extras)) fs.writeFileSync(path.join(built, name), body);
  fs.writeFileSync(path.join(root, ".release-bundle/worker.json"), JSON.stringify({
    schemaVersion: 1, destination: "worker", commit: "a".repeat(40), builtAt: "2026-09-07T00:00:00.000Z",
    bundleHash: "b".repeat(64), sourceHash: "c".repeat(64), excludedSuffixes: [".map"], outDir: ".release-bundle/worker",
  }, null, 2));
  // The real binary, so the staged manifest records the version this repository
  // would actually invoke.
  fs.mkdirSync(path.join(root, "node_modules/.bin"), { recursive: true });
  fs.symlinkSync(path.join(REPO, "node_modules/.bin/wrangler"), path.join(root, "node_modules/.bin/wrangler"));
}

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
    fs.writeFileSync(path.join(root, "worker/wrangler.toml"), REAL_CONFIG);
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

  it("keeps a second attempt's artifact separate from the first", () => {
    seedRoot();
    stage();
    const other = "attempt-3333-4444-5555";
    fs.writeFileSync(path.join(root, ".release-bundle/worker/index.js"), "export default { fetch() {} };\n");
    stageWorkerArtifact({ root, attemptId: other });

    expect(fs.readFileSync(artifactPath("index.js"), "utf8")).toBe(STAGED_MODULE);
    expect(verify().ok).toBe(true);
    expect(verifyStagedArtifact({ root, attemptId: other }).ok).toBe(true);
  });

  it("survives a second local build racing the artifact it is about to consume", () => {
    // The freeze boundary is the staging directory: another build may replace
    // .release-bundle/worker all it likes, and the attempt's bytes do not move.
    seedRoot();
    stage();
    const before = fs.readFileSync(artifactPath("index.js"), "utf8");
    fs.writeFileSync(path.join(root, ".release-bundle/worker/index.js"),
      "export default { fetch() { return new Response('rebuilt'); } };\n");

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

    expect(outcome).toBe("ATTEMPT_STAGING_EXISTS");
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
    expect(problems).toMatch(/worker\/wrangler\.toml has changed since the artifact was staged/);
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
    seedRoot();
    fs.mkdirSync(path.join(root, "worker/src"), { recursive: true });
    fs.writeFileSync(path.join(root, "worker/src/index.js"), "export default { fetch() { return new Response('source'); } };\n");
    stage();

    const outcome = consumeStagedArtifact({ root, attemptId: ATTEMPT });

    expect(outcome.problems ?? []).toEqual([]);
    expect(outcome).toMatchObject({ ok: true, consumed: true, stage: "DRY_RUN", emittedMatchesStaged: true });
    const emitted = fs.readFileSync(path.join(stagingDirFor(root, ATTEMPT), "emitted/index.js"), "utf8");
    expect(emitted).toBe(STAGED_MODULE);
    expect(emitted).not.toContain("source");
  }, 180_000);
});
