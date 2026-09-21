// Run only through the exact governed harness, after the reviewed source freeze.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { offlineRoot } from "./test-helpers/bounded-offline.mjs";
import { verifyExactInputs, resolveExactTuple } from "./freshness-exact-tuple.mjs";

const selector = await import(process.env.OPTION_B_SELECTION_MODULE);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const frozenApp = process.env.OPTION_B_FROZEN_APP;
const manifest = JSON.parse(fs.readFileSync(process.env.OPTION_B_MANIFEST));
const fullTuple = resolveExactTuple(manifest.localMaintenanceTuple, process.env.OPTION_B_CANDIDATE_ROOT);
const bridge = (flag, stage, args) => spawnSync(process.execPath, [path.join(root, "scripts/freshness-maintenance-bridge.mjs"), flag, stage, ...args], { encoding: "utf8", timeout: 120_000 });
const cli = (stage, args) => bridge("--stage", stage, args);
const notify = (stage, args) => bridge("--notification-stage", stage, args);
test("exact stage and simulated maintenance bridge bind wrappers and reject dependency/product drift", async t => {
  // Admission precedes test state creation; .tmp-* is the committed ignored test area.
  verifyExactInputs(root, fullTuple.implementation, { generated: true });
  const maintenanceRoot = fs.mkdtempSync(path.join(root, ".tmp-m3-maintenance-"));
  t.after(() => fs.rmSync(maintenanceRoot, { recursive: true, force: true }));
  const direct = args => spawnSync(process.execPath, [path.join(root, "scripts/freshness-local-maintenance.mjs"), ...args], { encoding: "utf8", timeout: 15_000 });
  const initialized = direct(["init", "--root", maintenanceRoot, "--owner", "synthetic-tuple-owner"]);
  assert.equal(initialized.status, 0, initialized.stderr);
  const checked = direct(["status", "--root", maintenanceRoot]);
  assert.equal(checked.status, 0, checked.stderr);
  verifyExactInputs(root, fullTuple.implementation, { generated: true });
  const f = offlineRoot(t);
  const stage = await selector.stageExecutableSelection({ output: path.join(f.root, "stage"), candidateRoot: process.env.OPTION_B_CANDIDATE_ROOT, manifestFile: process.env.OPTION_B_MANIFEST, frozenApp, priorRuntime: process.env.OPTION_B_PRIOR_RUNTIME, fullPlist: process.env.OPTION_B_FULL_PLIST });
  assert.equal(stage.app.applicationSnapshotCommit, manifest.localMaintenanceTuple.application.commit);
  assert.equal(stage.config.Disabled, true);
  assert.equal(stage.scheduled, false);
  // The scheduled entrypoint names this generated selector, not the canonical one,
  // and its bytes are pinned by the same stage that named it.
  const selectorPath = fileURLToPath(process.env.OPTION_B_SELECTION_MODULE);
  assert.deepEqual(stage.config.ProgramArguments,
    [process.execPath, selectorPath, "--supervised", "<protected-selection-root>"]);
  assert.notEqual(selectorPath, path.join(root, "scripts/option-b-protected-selection.mjs"));
  assert.equal(stage.dependencies[path.relative(root, selectorPath)],
    createHash("sha256").update(fs.readFileSync(selectorPath)).digest("hex"));
  const relaunched = spawnSync(process.execPath, [selectorPath, "--verify", stage.directory], { encoding: "utf8", timeout: 120_000 });
  assert.equal(relaunched.status, 0, relaunched.stderr);
  assert.equal(JSON.parse(relaunched.stdout).selectionHash, stage.selectionHash);
  assert.equal((await selector.verifyExecutableSelection(stage.directory)).selectionHash, stage.selectionHash);
  const args = ["status", "--root", maintenanceRoot];
  const positive = cli(stage.directory, args);
  assert.equal(positive.status, 0, positive.stderr);
  assert.equal(JSON.parse(positive.stdout).binding.digest, manifest.localMaintenanceTuple.digest);
  assert.equal(JSON.parse(positive.stdout).authority, "NONE");
  const outbox = fs.readFileSync(path.join(maintenanceRoot, "outbox.json"));
  const ledger = fs.readFileSync(f.ledgerPath);
  const wakeArgs = ["wake", "--root", maintenanceRoot, "--owner", "synthetic-tuple-owner", "--epoch", "1", "--now", new Date().toISOString(), "--online", "true"];
  const awake = cli(stage.directory, wakeArgs);
  assert.equal(awake.status, 1); assert.match(awake.stderr, /SYNTHETIC_TRANSPORT_REQUIRED/);
  // The production notification entrypoint binds the same tuple and mirrors the
  // refusal: no fixture result here, no wake without a transport, and no network
  // reachable from a credential reference the resolver will not accept.
  const bound = notify(stage.directory, args);
  assert.equal(bound.status, 0, bound.stderr);
  assert.equal(JSON.parse(bound.stdout).binding.digest, manifest.localMaintenanceTuple.digest);
  assert.equal(JSON.parse(bound.stdout).mode, "PRODUCTION_NOTIFICATION");
  assert.equal(JSON.parse(bound.stdout).operationalCredit, "NONE");
  // The run names the outbox it dispatched, and the scheduled wrapper can pin it.
  assert.equal(JSON.parse(bound.stdout).outbox.root, fs.realpathSync(maintenanceRoot));
  const pinned = notify(stage.directory, ["--expect-root", maintenanceRoot, ...args]);
  assert.equal(pinned.status, 0, pinned.stderr);
  assert.equal(JSON.parse(pinned.stdout).outbox.root, fs.realpathSync(maintenanceRoot));
  const mispinned = notify(stage.directory, ["--expect-root", root, ...args]);
  assert.equal(mispinned.status, 1); assert.match(mispinned.stderr, /PRODUCTION_OUTBOX_ROOT_MISMATCH/);
  for (const [extra, pattern] of [
    [["--fake-result", "ACCEPTED"], /PRODUCTION_TRANSPORT_REQUIRED/],
    [[], /PRODUCTION_TRANSPORT_REQUIRED/],
    [["--transport", "resend", "--credential-ref", "file:/nonexistent/key"], /CREDENTIAL_FILE_OUTSIDE_ALLOWED_DIRECTORY/],
  ]) {
    const refused = notify(stage.directory, [...wakeArgs, ...extra]);
    assert.equal(refused.status, 1); assert.match(refused.stderr, pattern);
  }
  assert.equal(notify(stage.directory, ["enqueue", "--root", maintenanceRoot]).status, 1);
  for (const [file, pattern] of [
    [path.join(root, "scripts/freshness-notification-outbox.mjs"), /TRACKED_INPUT_DRIFT/],
    [path.join(frozenApp, "src/modules/ota/releaseAdmission.js"), /frozen application|frozen checkout|TRACKED_INPUT_DRIFT/],
  ]) {
    const before = fs.readFileSync(file);
    try {
      fs.appendFileSync(file, "\n// synthetic dependency drift\n");
      const refused = cli(stage.directory, args);
      assert.equal(refused.status, 1); assert.match(refused.stderr, pattern);
      const refusedProduction = notify(stage.directory, args);
      assert.equal(refusedProduction.status, 1); assert.match(refusedProduction.stderr, pattern);
    } finally { fs.writeFileSync(file, before); }
  }
  assert.deepEqual(fs.readFileSync(path.join(maintenanceRoot, "outbox.json")), outbox);
  assert.deepEqual(fs.readFileSync(f.ledgerPath), ledger);
  assert.equal((await selector.verifyExecutableSelection(stage.directory)).selectionHash, stage.selectionHash);
  console.log(JSON.stringify({ exactTuple: manifest.localMaintenanceTuple.digest, stageHash: stage.selectionHash, applicationCommit: stage.app.applicationSnapshotCommit, implementationCommit: manifest.localMaintenanceTuple.implementation.commit, candidateRootHash: stage.candidate.rootHash, runtimeLoaded: path.join(stage.directory, "runtime"), enabled: false, scheduledProgram: selectorPath, transport: "SYNTHETIC_ONLY via --stage; PRODUCTION_NOTIFICATION via --notification-stage, no send exercised here" }));
});
