// Disposable child Git metadata probes; no actual source, ledger, grant or transport changes.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { afterEach, it } from "vitest";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const roots = [];
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });
function fixture(kind, domain = "historical") {
  const namespace = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), domain === "historical" ? "current341-historical-basis-" : "current341-frozen-readonly-")));
  roots.push(namespace); fs.chmodSync(namespace, 0o700);
  const source = path.join(namespace, "source"); fs.mkdirSync(path.join(source, "scripts"), { recursive: true });
  const git = args => execFileSync("/usr/bin/git", args, { cwd: source, encoding: "utf8" }).trim();
  git(["init", "--quiet"]);
  const manifest = path.join(namespace, "manifest.json"), marker = path.join(namespace, "filter-executed");
  fs.writeFileSync(manifest, "{}\n", { mode: 0o600 });
  fs.copyFileSync(path.join(ROOT, "scripts/test-fixtures/approved-ledger-prefix-884.jsonl"),
    path.join(namespace, "historical-full884.jsonl")); fs.chmodSync(path.join(namespace, "historical-full884.jsonl"), 0o600);
  fs.writeFileSync(path.join(namespace, "historical-lapse-witness.jsonl"), "TEST_ONLY\n", { mode: 0o600 });
  const script = path.join(source, "scripts/option-b-current-inventory-package.mjs");
  fs.writeFileSync(script, `
import fs from "node:fs";
import { execFileSync } from "node:child_process";
const bytes = execFileSync("git", ["status", "--porcelain", "--untracked-files=all"],
  { cwd: process.env.CC_HISTORICAL341_FROZEN_ROOT || process.env.CC_FROZEN_CLI_ROOT, maxBuffer: 1024 * 1024 });
if (bytes.length) throw new Error("DIRTY_SOURCE");
console.log("READONLY_CHILD_STATUS_TEST_ONLY");
`);
  git(["add", "."]); git(["-c", "user.name=TEST", "-c", "user.email=test@example.invalid", "commit", "--quiet", "-m", "TEST"]);
  const hook = path.join(source, ".git/filter.sh");
  fs.writeFileSync(hook, "#!/bin/sh\ntouch '" + marker + "'\n" + (kind === "clean" ? "cat\n" : "exit 1\n"), { mode: 0o700 });
  fs.writeFileSync(path.join(source, ".git/info/attributes"), "scripts/* filter=unsealed\n");
  git(["config", "filter.unsealed." + kind, hook]);
  // Change only stat metadata: the tracked bytes still equal the committed Git object.
  const stat = fs.statSync(script); fs.utimesSync(script, stat.atime, new Date(stat.mtimeMs - 20000));
  const old = path.join(namespace, "old-preload.mjs");
  fs.writeFileSync(old, execFileSync("/usr/bin/git",
    ["show", "122bf0887bbd4e3bb829861411374625698e99c1:scripts/current341-historical-replay-preload.mjs"], { cwd: ROOT }));
  const invoke = preload => spawnSync(process.execPath, ["--permission", "--allow-fs-read=*",
    "--allow-child-process", "--import", preload, script, "--check", "--manifest=" + manifest],
    { encoding: "utf8", timeout: 15000, env: { PATH: "/usr/bin:/bin", TMPDIR: namespace,
      CC_HISTORICAL341_NAMESPACE: namespace, CC_HISTORICAL341_FROZEN_ROOT: source, CC_HISTORICAL341_MANIFEST: manifest } });
  const actualInvoke = () => spawnSync(process.execPath, ["--permission", "--allow-fs-read=*",
    "--allow-child-process", "--import", path.join(ROOT, "scripts/current341-frozen-readonly-preload.mjs"),
    script, "--check", "--manifest=" + manifest], { encoding: "utf8", timeout: 15000,
    env: { PATH: "/usr/bin:/bin", TMPDIR: namespace, CC_FROZEN_CLI_ROOT: source,
      CC_FROZEN_CLI_NAMESPACE: namespace, CC_FROZEN_CLI_MANIFEST: manifest } });
  return { namespace, source, script, marker, old, invoke, actualInvoke, git };
}
it.each(["clean", "process"])("old child executes unsealed %s filter; current child authenticates clean bytes without it", kind => {
  const f = fixture(kind), old = f.invoke(f.old);
  assert.equal(fs.existsSync(f.marker), true, old.stderr);
  if (kind === "clean") assert.equal(old.status, 0, old.stderr);
  fs.unlinkSync(f.marker);
  const current = f.invoke(path.join(ROOT, "scripts/current341-historical-replay-preload.mjs"));
  assert.equal(current.status, 0, current.stderr);
  assert.equal(current.stdout.trim(), "READONLY_CHILD_STATUS_TEST_ONLY");
  assert.equal(fs.existsSync(f.marker), false);
});
it.each(["tracked-bytes", "staged-bytes", "untracked", "mode"])("current child refuses %s drift without filter execution", fault => {
  const f = fixture("clean");
  if (fault === "tracked-bytes" || fault === "staged-bytes") fs.appendFileSync(f.script, "// TEST dirty\n");
  if (fault === "staged-bytes") f.git(["-c", "filter.unsealed.clean=", "add", "."]);
  if (fault === "untracked") fs.writeFileSync(path.join(f.source, "extra.js"), "TEST\n");
  if (fault === "mode") fs.chmodSync(f.script, 0o755);
  const child = f.invoke(path.join(ROOT, "scripts/current341-historical-replay-preload.mjs"));
  assert.notEqual(child.status, 0);
  assert.match(child.stderr, /CHILD_SOURCE_DIRTY/);
  assert.equal(fs.existsSync(f.marker), false);
});

const ACTUAL_LEDGER = "/Users/michaeljacobsen/Desktop/CatalystCash Docs/Testing and QA/real-source-evidence-20260910/acquisition-ledger.jsonl";
function verifyCurrentDomainRead(f, ledger) {
  // Deliberately invalid historical bytes cannot affect this different child's actual reads.
  fs.writeFileSync(path.join(f.namespace, "historical-full884.jsonl"), "NOT_A_HISTORICAL_LEDGER\n");
  const before = fs.readFileSync(ledger), expectedActualHash = crypto.createHash("sha256").update(before).digest("hex");
  fs.appendFileSync(f.script, '\nimport crypto from "node:crypto";\nconst ledger=' + JSON.stringify(ledger) + ';\n'
    + 'const actual=fs.readFileSync(ledger);\n'
    + 'if(crypto.createHash("sha256").update(actual).digest("hex") !== ' + JSON.stringify(expectedActualHash) + ')throw new Error("ACTUAL_USAGE_SUBSTITUTED");\n'
    + 'if(process.permission.has("fs.write",ledger))throw new Error("ACTUAL_WRITE_ALLOWED");\n');
  f.git(["-c", "filter.unsealed.clean=", "-c", "filter.unsealed.process=", "add", "."]);
  f.git(["-c", "filter.unsealed.clean=", "-c", "filter.unsealed.process=",
    "-c", "user.name=TEST", "-c", "user.email=test@example.invalid", "commit", "--quiet", "-m", "TEST actual-domain"]);
  const child = f.actualInvoke();
  assert.equal(child.status, 0, child.stderr);
  assert.equal(fs.existsSync(f.marker), false);
  assert.deepEqual(fs.readFileSync(ledger), before);
}

it.each(["clean", "process"])("[portable TEST file] readonly child ignores %s filter without historical substitution", kind => {
  const f = fixture(kind, "actual"), file = path.join(f.namespace, "current-domain-TEST-file.jsonl");
  fs.writeFileSync(file, "PUBLIC_TEST_CURRENT_DOMAIN_BYTES_NOT_AN_ACQUISITION_LEDGER\n", { mode: 0o600 });
  verifyCurrentDomainRead(f, file);
});
// Hosted jobs cannot receive private actual-ledger bytes. This separate mounted
// proof must pass locally when present; its absence is an explicit hosted skip.
it.runIf(fs.existsSync(ACTUAL_LEDGER)).each(["clean", "process"])("[mounted actual ledger] child ignores %s filter without historical ledger substitution", kind => {
  verifyCurrentDomainRead(fixture(kind, "actual"), ACTUAL_LEDGER);
});
