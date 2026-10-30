import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { afterEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import { initializeCalendar } from "./freshness-calendar-owner.mjs";
import { initializeOutbox } from "./freshness-notification-outbox.mjs";
import { ANCHOR_RENEWAL_CONFIG, SIGNING_PATH } from "./freshness-pilot-anchor-renewal.mjs";
import { buildInactiveOperationsPackage, operationsHash, operationsPackageCLI, writeInactiveOperationsPackage,
  verifyInactiveOperationsPackage, MONITOR_CRONS } from "./freshness-inactive-operations-package.mjs";

const roots = [];
const json = value => JSON.stringify(value, null, 2) + "\n";
function fixture() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "inactive-ops-package-")));
  roots.push(root);
  const repository = path.join(root, "repository"), stage = path.join(root, "stage"), maintenance = path.join(root, "maintenance");
  for (const directory of [repository, stage, maintenance]) fs.mkdirSync(directory, { mode: 0o700 });
  fs.mkdirSync(path.join(repository, "scripts"));
  for (const name of ["freshness-pilot-daily-cycle.mjs", "freshness-maintenance-bridge.mjs", "freshness-pilot-wake.mjs"])
    fs.writeFileSync(path.join(repository, "scripts", name), "// Fixture target; never executed.\n");
  const git = args => execFileSync("git", ["-C", repository, ...args], { encoding: "utf8" }).trim();
  git(["init", "-q"]); git(["add", "."]);
  git(["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-qm", "fixture"]);
  const commit = git(["rev-parse", "HEAD"]), runtimeRootHash = "a".repeat(64), manifestDigest = "b".repeat(64);
  const selectionBody = { candidate: { rootHash: runtimeRootHash }, manifestDigest,
    app: { applicationSnapshotCommit: commit, checkout: repository }, scheduled: false, config: { Disabled: true } };
  const selectionHash = operationsHash(json(selectionBody));
  initializeOutbox(maintenance, "ops-owner");
  initializeCalendar(maintenance, { owner: "ops-owner", now: "2026-10-11T13:00:00.000Z" });
  const content = { runtimeDescriptor: { rootHash: runtimeRootHash }, selection: { ...selectionBody, selectionHash },
    renewalDescriptor: { schemaVersion: 1, type: "pilot-anchor-renewal", activation: "INACTIVE",
      signingPath: SIGNING_PATH.SUPERVISED, stateRoot: maintenance, ledgerPath: path.join(maintenance, "acquisition-ledger.jsonl"),
      appSnapshotCommit: commit, ownerPrincipalId: "ops-owner", ownerEpoch: 1, expectedHosts: ["www.onepay.com", "www.paypal.com"],
      expectedSourceCount: 2, maximumStarts: 10, environmentModule: null, environmentModuleSha256: null,
      delegation: null, revocation: null }, calendar: JSON.parse(fs.readFileSync(path.join(maintenance, "calendar.json"))),
    outbox: JSON.parse(fs.readFileSync(path.join(maintenance, "outbox.json"))), priorLaunchConfig: "prior configuration bytes\n" };
  const inputs = {};
  for (const [role, value] of Object.entries(content)) {
    const directory = ["calendar", "outbox"].includes(role) ? maintenance : stage;
    const fileName = role === "renewalDescriptor" ? ANCHOR_RENEWAL_CONFIG : role + ".json";
    const file = path.join(directory, fileName), bytes = typeof value === "string" ? value : json(value);
    fs.writeFileSync(file, bytes, { mode: 0o600 });
    inputs[role] = { path: file, sha256: operationsHash(bytes) };
  }
  const spec = { schemaVersion: 1, implementationRoot: repository, implementationCommit: commit,
    applicationRoot: repository, applicationCommit: commit, runtimeRootHash, selectionHash, manifestDigest,
    maintenanceRoot: maintenance, owner: "ops-owner", epoch: 1,
    credentialReferences: { send: "keychain:ops-send", report: "keychain:ops-report", captureLiveness: "keychain:ops-liveness",
      authority: "keychain:ops-authority", authorityControl: "keychain:ops-control" }, inputs };
  const specFile = path.join(root, "spec.json"), output = path.join(root, "package.json");
  fs.writeFileSync(specFile, json(spec));
  return { root, repository, stage, maintenance, spec, specFile, output, git };
}
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });
test("exact bound inactive proposal targets real existing entrypoint names, with separate requested DST monitor", () => {
  const f = fixture(), result = writeInactiveOperationsPackage(f), saved = JSON.parse(fs.readFileSync(f.output));
  assert.equal(result.verified, true);
  for (const flag of ["active", "installed", "scheduled", "launchAllowed"]) assert.equal(saved[flag], false);
  for (const proposal of Object.values(saved.launchdProposals)) {
    assert.equal(proposal.Disabled, true);
    for (const key of ["RunAtLoad", "StartCalendarInterval", "KeepAlive", "StartInterval"]) assert.equal(proposal[key], undefined);
    assert.ok(fs.existsSync(proposal.ProgramArguments[1]));
    assert.ok(!proposal.ProgramArguments.includes("--launch-preflight"));
  }
  const renewalRoot=path.dirname(f.spec.inputs.renewalDescriptor.path);
  assert.deepEqual(saved.launchdProposals.daily.ProgramArguments,[process.execPath,path.join(f.repository,"scripts/freshness-pilot-daily-cycle.mjs"),"--root",renewalRoot]);
  assert.deepEqual(saved.launchdProposals.wake.ProgramArguments,[process.execPath,path.join(f.repository,"scripts/freshness-pilot-wake.mjs"),"--root",renewalRoot]);
  assert.deepEqual(saved.launchdProposals.daily.dynamicArguments,[]);assert.deepEqual(saved.launchdProposals.wake.dynamicArguments,[]);
  assert.equal(saved.entrypoints["scripts/freshness-pilot-wake.mjs"].sha256,operationsHash(fs.readFileSync(path.join(f.repository,"scripts/freshness-pilot-wake.mjs"))));
  assert.equal(saved.workerRequest.authorized, false);
  assert.equal(saved.workerRequest.bindings.CATALOG_CONTROL_SCOPED_MONITOR_TICK_BINDING, MONITOR_CRONS.join(","));
  assert.equal(saved.spec.inputs.priorLaunchConfig.sha256, operationsHash(fs.readFileSync(f.spec.inputs.priorLaunchConfig.path)));
  assert.ok(saved.rules.blocks.some(item => item.includes("must NEVER be resent")));
  assert.ok(saved.rules.repair.some(item => item.includes("No fabricated")));
});
test("input and entrypoint pins reject mutations while original prior config stays byte identical", () => {
  const f = fixture(), prior = fs.readFileSync(f.spec.inputs.priorLaunchConfig.path);
  writeInactiveOperationsPackage(f);
  fs.appendFileSync(path.join(f.repository, "scripts/freshness-maintenance-bridge.mjs"), "// drift\n");
  assert.throws(() => verifyInactiveOperationsPackage(f.output), /OPS_SNAPSHOT_DIRTY/);
  assert.deepEqual(fs.readFileSync(f.spec.inputs.priorLaunchConfig.path), prior);
});
for (const role of ["runtimeDescriptor", "selection", "renewalDescriptor", "calendar", "outbox", "priorLaunchConfig"]) {
  test(role + " tamper, missing file and alias refuse", () => {
    const f = fixture(), file = f.spec.inputs[role].path, bytes = fs.readFileSync(file);
    writeInactiveOperationsPackage(f);
    fs.appendFileSync(file, " ");
    assert.throws(() => verifyInactiveOperationsPackage(f.output), /OPS_INPUT_CHANGED/);
    fs.unlinkSync(file);
    assert.throws(() => verifyInactiveOperationsPackage(f.output), /ENOENT/);
    const other = path.join(f.root, "alias-target");
    fs.writeFileSync(other, bytes); fs.symlinkSync(other, file);
    assert.throws(() => verifyInactiveOperationsPackage(f.output), /OPS_PATH_UNSAFE/);
  });
}
test("changed commit, selection, owner, renewal and raw credential values refuse before output", () => {
  for (const mutate of [
    spec => { spec.implementationCommit = "c".repeat(40); },
    spec => { spec.selectionHash = "c".repeat(64); },
    spec => { spec.owner = "other-owner"; },
    spec => { spec.credentialReferences.send = "literal-credential-value"; },
    spec => { spec.inputs.renewalDescriptor.sha256 = "c".repeat(64); },
  ]) {
    const f = fixture(); mutate(f.spec);
    assert.throws(() => buildInactiveOperationsPackage(f.spec), /OPS_/);
    assert.equal(fs.existsSync(f.output), false);
  }
});
test("package flag, target, schedule, rule or worker-request changes never pass verifier", () => {
  const f = fixture(); writeInactiveOperationsPackage(f);
  const original = JSON.parse(fs.readFileSync(f.output));
  for (const mutate of [
    saved => { saved.active = true; },
    saved => { saved.installed = true; },
    saved => { saved.scheduled = true; },
    saved => { saved.launchAllowed = true; },
    saved => { saved.launchdProposals.daily.Disabled = false; },
    saved => { saved.launchdProposals.daily.RunAtLoad = true; },
    saved => { saved.launchdProposals.wake.Disabled = false; },
    saved => { saved.launchdProposals.daily.ProgramArguments.push("--supervised-by","caller-name"); },
    saved => { saved.workerRequest.authorized = true; },
    saved => { saved.rules.blocks = []; },
    saved => { saved.launchdProposals.notification.ProgramArguments[1] = "/bin/sh"; },
  ]) {
    const saved = structuredClone(original); mutate(saved);
    fs.writeFileSync(f.output, json(saved));
    assert.throws(() => verifyInactiveOperationsPackage(f.output), /OPS_PACKAGE_CHANGED/);
  }
});
test("preparation and verification cannot call network; launch refuses before reading any path", () => {
  const f = fixture(), before = fs.readFileSync(f.spec.inputs.outbox.path), oldFetch = globalThis.fetch;
  globalThis.fetch = () => { throw new Error("NETWORK_PROHIBITED"); };
  try {
    writeInactiveOperationsPackage(f);
    assert.equal(verifyInactiveOperationsPackage(f.output).operationalCredit, "NONE");
    assert.throws(() => operationsPackageCLI(["--launch", "/missing-path"]), /OPS_LIVE_INVOCATION_REFUSED/);
    assert.throws(() => operationsPackageCLI(["--activate", f.output]), /OPS_USAGE/);
  } finally { globalThis.fetch = oldFetch; }
  assert.deepEqual(fs.readFileSync(f.spec.inputs.outbox.path), before);
  assert.deepEqual(fs.readdirSync(f.root).sort(), ["maintenance", "package.json", "repository", "spec.json", "stage"]);
});
test("real process launch exits78 without loading targets, network, or reading credentials", () => {
  const script = fileURLToPath(new URL("./freshness-inactive-operations-package.mjs", import.meta.url));
  const result = spawnSync(process.execPath, [script, "--launch", "/missing-file"], { encoding: "utf8" });
  assert.equal(result.status, 78);
  assert.match(result.stderr, /OPS_LIVE_INVOCATION_REFUSED/);
  assert.equal(result.stdout, "");
});
test("exclusive output creation cannot overwrite previous config or package", () => {
  const f = fixture(), before = fs.readFileSync(f.spec.inputs.priorLaunchConfig.path);
  assert.throws(() => writeInactiveOperationsPackage({ ...f, output: f.spec.inputs.priorLaunchConfig.path }), /OPS_OUTPUT_EXISTS/);
  assert.deepEqual(fs.readFileSync(f.spec.inputs.priorLaunchConfig.path), before);
  writeInactiveOperationsPackage(f);
  const saved = fs.readFileSync(f.output);
  assert.throws(() => writeInactiveOperationsPackage(f), /OPS_OUTPUT_EXISTS/);
  assert.deepEqual(fs.readFileSync(f.output), saved);
});
test("active renewal and stale epoch refuse even when their exact input hashes match", () => {
  for (const role of ["renewalDescriptor", "calendar", "outbox"]) {
    const f = fixture(), file = f.spec.inputs[role].path, state = JSON.parse(fs.readFileSync(file));
    if (role === "renewalDescriptor") state.activation = "ACTIVE"; else state.epoch = 2;
    fs.writeFileSync(file, json(state)); f.spec.inputs[role].sha256 = operationsHash(fs.readFileSync(file));
    assert.throws(() => buildInactiveOperationsPackage(f.spec), /OPS_RENEWAL_NOT_INACTIVE|OPS_OWNER_MISMATCH/);
  }
});
test("real outbox absent ownership is accepted but invalid ownership and calendar custody are refused", () => {
  const original = fixture();
  assert.equal(JSON.parse(fs.readFileSync(original.spec.inputs.outbox.path)).ownership, undefined);
  assert.equal(buildInactiveOperationsPackage(original.spec).status, "INACTIVE");
  for (const role of ["calendar", "outbox"]) {
    for (const ownership of ["QUIESCED", "TRANSFERRED", "INVALID", null, false, ""]) {
      const f = fixture(), file = f.spec.inputs[role].path, state = JSON.parse(fs.readFileSync(file));
      state.ownership = ownership;
      fs.writeFileSync(file, json(state)); f.spec.inputs[role].sha256 = operationsHash(fs.readFileSync(file));
      assert.throws(() => buildInactiveOperationsPackage(f.spec), /OPS_OWNER_MISMATCH|INVALID_CALENDAR_STATE/);
    }
  }
});

test("actual consumer filenames cannot be replaced by a pinned alias", () => {
  for (const role of ["selection", "renewalDescriptor", "calendar", "outbox"]) {
    const f = fixture(), source = f.spec.inputs[role].path, renamed = path.join(path.dirname(source), "other-" + path.basename(source));
    fs.copyFileSync(source, renamed);
    f.spec.inputs[role] = { path: renamed, sha256: operationsHash(fs.readFileSync(renamed)) };
    assert.throws(() => buildInactiveOperationsPackage(f.spec), /OPS_CONSUMER_PATH_MISMATCH|OPS_OWNER_MISMATCH/);
  }
});
test("declared snapshot refuses modified, staged or untracked source before preparing output", () => {
  for (const mutation of ["modified", "staged", "untracked"]) {
    const f = fixture();
    const target = path.join(f.repository, "scripts", mutation === "untracked" ? "extra.mjs" : "freshness-pilot-daily-cycle.mjs");
    fs.appendFileSync(target, "// source drift\n");
    if (mutation === "staged") f.git(["add", target]);
    assert.throws(() => buildInactiveOperationsPackage(f.spec), /OPS_SNAPSHOT_DIRTY/);
    assert.equal(fs.existsSync(f.output), false);
  }
});
test("renewal owner and application snapshot remain bound under rehashed inputs", () => {
  for (const field of ["ownerPrincipalId", "ownerEpoch", "appSnapshotCommit"]) {
    const f = fixture(), file = f.spec.inputs.renewalDescriptor.path, state = JSON.parse(fs.readFileSync(file));
    state[field] = field === "ownerEpoch" ? 2 : field === "appSnapshotCommit" ? "e".repeat(40) : "other-owner";
    fs.writeFileSync(file, json(state)); f.spec.inputs.renewalDescriptor.sha256 = operationsHash(fs.readFileSync(file));
    assert.throws(() => buildInactiveOperationsPackage(f.spec), /OPS_RENEWAL_BINDING_MISMATCH/);
  }
});
