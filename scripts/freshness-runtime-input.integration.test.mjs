import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { gzipSync, gunzipSync } from "node:zlib";
import { afterEach, beforeEach, expect, it } from "vitest";
import { exportRuntimeInput, prepareRuntimeInput } from "./freshness-runtime-input.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const input = path.join(repo, "scripts/runtime-patches/base-runtime.json.gz");
const reviewedFullInput = JSON.parse(fs.readFileSync(path.join(repo, "scripts/runtime-patches/full-window-run.pins.json")));
const hash = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");
let root;
beforeEach(() => { root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "runtime-input-integration-"))); });
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }); });

it("prepares through the real CLI without personal paths and exports identical inventory bytes", async () => {
  const output = path.join(root, "prepared");
  const run = spawnSync(process.execPath, [path.join(repo, "scripts/freshness-runtime-input.mjs"), "prepare", output], {
    cwd: root, env: { PATH: process.env.PATH, HOME: root }, encoding: "utf8", timeout: 30000,
  });
  expect(run.status, run.stderr).toBe(0);
  const result = JSON.parse(run.stdout);
  expect(result).toMatchObject({
    status: "INACTIVE", installed: false, scheduled: false, paidExecution: false,
    inputFileCount: 696,
    inputRootHash: "d0c8354fb7a991b9a787d44b4b906db0f30c8308f5738f6c10f3e2e7d05a7a32",
    // Re-pinned for rendered record-proof locators (2026-09-23): the prepared tree differs from the
    // previous pin (7a0f92c8…, reproduced exactly from e15731be) only in lib/catalog-record-html-proof.mjs,
    // lib/record-control.mjs and the package manifest's records of their hashes — the pinned
    // scripts/runtime-patches/record-proof-rendered.patch.
    // Re-pinned for the shared HTML5 interpretation (S3b, 2026-09-25): reproduced twice from each
    // commit, the tree differs from 7ea959f8… (2fb4f58b) only in lib/catalog-record-html-proof.mjs,
    // lib/record-control.mjs and the new lib/source-visible-html.mjs (each equal to its pin in
    // scripts/runtime-patches/source-visible-html.pins.json), lib/acquisition-grant-ledger.mjs (the
    // committed accounted-admission script), the 119 files of the pinned parse5/entities closure,
    // and the package manifest and candidate record of those bytes.
    // Re-pinned for the reader's occurrence-counting optimization (S3b, 2026-09-25): reproduced twice,
    // the tree differs from 03e9cfec… (29d15a06) only in lib/catalog-record-html-proof.mjs (equal to
    // its layer pin) and the package manifest and candidate record of its hash.
    // Re-pinned for reviewed identity aliases (S3c, 2026-09-25): reproduced twice, and 9370f107… reproduced
    // from 7213fa3f; the tree differs only in lib/catalog-record-html-proof.mjs and lib/record-control.mjs
    // (each equal to its layer pin) and the package manifest and candidate record of their hashes.
    // Re-pinned for the approved pilot scopes (R2, 2026-09-30): reproduced twice from 8a5b99c7, and c5a38066…
    // reproduced from bc98c898; the tree differs only in the new lib/a6-pilot-scopes.mjs (byte-equal to
    // shared/a6PilotScopes.js), lib/a6-bounded-watcher-admission.mjs, lib/a6-pilot-allocation.mjs,
    // lib/bounded-campaign.mjs and lib/bounded-pilot-authorization.mjs (the bounded-executable patch files), and
    // the package manifest and candidate record of those bytes.
    // Re-pinned for the scope table's pure construction (R2 bundle fix, 2026-09-30): reproduced twice from 66073309,
    // and 682bba15… reproduced from e1f0573a; the tree differs only in lib/a6-pilot-scopes.mjs (byte-equal to
    // shared/a6PilotScopes.js) and the package manifest and candidate record of its hash.
    // Re-pinned for G0 and G3 (2026-10-01): f939e63a… reproduced from 52a77226; G0 (b97a04a1, the K-A signing
    // key pin) moved it to 38954bea… (reproduced from b97a04a1 and 21db60ff; the tree differs only in
    // lib/catalog-signing-keys.mjs and the package manifest and candidate record), which this pin missed; G3 (the
    // pinned scripts/runtime-patches/pilot-anchor-capture.patch) then differs from 38954bea… only in run.mjs,
    // lib/request-admission.mjs, lib/secure-transport.mjs (each equal to its after-pin; the last two carry the
    // pre-resolution admission check of review B1), the new lib/pilot-cohort-manifest.mjs (byte-equal to
    // scripts/runtime-patches/pilot-anchor/cohort-manifest.mjs) and the package manifest and candidate record.
    // Reproduced twice.
    // Reproduced twice with the reservation/capacity and catalog admission policy dependencies.
    // Adding the byte-identical policy changes only that module and the runtime manifest.
    // Defaulted admission resolver only; twice reproduced, predecessor authority is test-only.
    // Versioned inventory admission: reproduced twice; only the bounded child reader,
    // two inventory modules and their package-manifest entries change. Production selector pins stay unchanged.
    // Direct inventory constants retain the original protocol identities without a collection wrapper.
    // Reproduced twice; only the two inventory modules and their manifest entries differ from 74347e8a….
    // Recovered reviewed capacity/allocation admission: only the two corresponding runtime modules
    // and their manifest entries differ from the retained63958 tree; inactive CLI output is reverified.
    // Global500ms pacing: original reconstruction changes only secure transport, its tests,
    // the existing run-argument fixture correction and their package-manifest entries.
    // Current runtime layers match full-window-run.pins.json inputRootHash;
    // retain the exact exported inventory comparisons below.
    // C259 adds the held BarkBox diagnostic export to the accounted ledger module.
    // The regenerated inactive input matches the independently verified FULL input pin.
    outputRootHash: reviewedFullInput.inputRootHash,
  });
  const archived = fs.readFileSync(input);
  const before = hash(archived);
  const exported = path.join(root, "export.gz");
  await exportRuntimeInput(path.join(output, "base"), exported);
  // gzip's OS header differs by host; the complete decoded inventory must not.
  // Buffer.equals avoids enumerating millions of bytes in Vitest's deep matcher.
  expect(gunzipSync(fs.readFileSync(exported)).equals(gunzipSync(archived))).toBe(true);
  expect(hash(fs.readFileSync(input))).toBe(before);
  const status = fs.readFileSync(path.join(output, "candidate/status.json"));
  const replay = spawnSync(process.execPath, [path.join(repo, "scripts/freshness-runtime-input.mjs"), "prepare", output], {
    cwd: root, env: { PATH: process.env.PATH, HOME: root }, encoding: "utf8", timeout: 30000,
  });
  expect(replay.status).not.toBe(0);
  expect(fs.readFileSync(path.join(output, "candidate/status.json"))).toEqual(status);
}, 40000);

it("reproduces the hosted Linux gzip header difference without changing inventory bytes", () => {
  const archived = fs.readFileSync(input);
  const linux = Buffer.from(archived);
  expect(archived[9]).toBe(19);
  linux[9] = 3;
  expect(hash(archived)).toBe("760ec279a8f5ced002c702966ac9a220cdaef84d2705a11942d8bc0c799f8988");
  expect(hash(linux)).toBe("7d5429176b07e48dd776abfa0de93107dedc01be8eff024361c0229a280d0869");
  expect(gunzipSync(linux).equals(gunzipSync(archived))).toBe(true);
});

it("rejects changed content even when the archive retains the expected rootHash field", async () => {
  const files = JSON.parse(gunzipSync(fs.readFileSync(input)));
  const entry = files.find(([name]) => name === "package.json");
  entry[1] = Buffer.from("{}").toString("base64");
  const altered = path.join(root, "altered.gz");
  fs.writeFileSync(altered, gzipSync(JSON.stringify(files)));
  const output = path.join(root, "refused");
  await expect(prepareRuntimeInput(output, altered)).rejects.toThrow();
  expect(fs.existsSync(path.join(output, "candidate"))).toBe(false);
});

it("refuses Prompts output through a symlinked parent before allocating anything", async () => {
  const prompts = path.join(root, "Prompts");
  fs.mkdirSync(prompts);
  fs.symlinkSync(prompts, path.join(root, "alias"));
  await expect(prepareRuntimeInput(path.join(root, "alias/new"))).rejects.toThrow("UNSAFE_RUNTIME_OUTPUT");
  expect(fs.readdirSync(prompts)).toEqual([]);
});
