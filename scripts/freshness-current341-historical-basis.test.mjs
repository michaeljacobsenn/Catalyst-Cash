// HISTORICAL TEST namespace and disposable probes only; no actual ledger/source authority changes.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync, execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { afterEach, it } from "vitest";
import { verifyHistoricalCurrent341Basis, verifyHistorical341LedgerContinuation,
  HISTORICAL_CURRENT341_LEDGER as history } from "./freshness-current341-historical-basis.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const historical = fs.readFileSync(path.join(ROOT, "scripts/test-fixtures/approved-ledger-prefix-884.jsonl"));
const preload = path.join(ROOT, "scripts/current341-historical-replay-preload.mjs");
const roots = [];
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });
function temp() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "current341-historical-basis-")));
  fs.chmodSync(root, 0o700); roots.push(root); return root;
}
it("keeps full884 historical bytes distinct from a complete885 continuation", () => {
  const base = verifyHistorical341LedgerContinuation(historical);
  const appended = Buffer.concat([historical, Buffer.from(JSON.stringify({ type: "START",
    at: "2026-10-12T12:00:00.000Z", campaign: "TEST_LOCAL_CONTINUATION_ONLY", host: null, transport: "https" }) + "\n")]);
  const next = verifyHistorical341LedgerContinuation(appended);
  assert.equal(base.rows, 884); assert.equal(next.rows, 885);
  assert.equal(base.bytes, history.bytes); assert.equal(base.sha256, history.sha256);
  assert.notEqual(next.sha256, history.sha256); assert.equal(historical.length, history.bytes);
});
it.each(["truncated", "changed-prefix", "torn", "empty-line"])("refuses unreadable historical continuity: %s", fault => {
  const bytes = fault === "truncated" ? historical.subarray(0, -1)
    : fault === "changed-prefix" ? Buffer.from(historical)
      : Buffer.concat([historical, Buffer.from(fault === "torn" ? "TEST" : "\n")]);
  if (fault === "changed-prefix") bytes[30] ^= 1;
  assert.throws(() => verifyHistorical341LedgerContinuation(bytes), /ACTUAL_HISTORY_CHANGED/);
});
it.each(["ledgerPath", "ledgerBytes", "resolveGrant", "preload", "clock"])(
  "rejects caller override %s before reading inputs", key => {
    assert.throws(() => verifyHistoricalCurrent341Basis({ frozenRoot: "/untrusted", manifestPath: "/untrusted",
      sourceCommit: "0".repeat(40), [key]: "override" }), /EXACT_OPTIONS_REQUIRED/);
  });

function isolationProbe({ fault = null } = {}) {
  const namespace = temp(), foreign = temp(), source = path.join(foreign, "source");
  fs.mkdirSync(path.join(source, "scripts"), { recursive: true });
  const file = path.join(namespace, "historical-full884.jsonl");
  fs.writeFileSync(file, historical, { mode: 0o600 });
  if (fault === "wronghash") { const bytes = Buffer.from(historical); bytes[30] ^= 1; fs.writeFileSync(file, bytes); }
  if (fault === "publicmode") fs.chmodSync(file, 0o644);
  if (fault === "hardlink") fs.linkSync(file, path.join(namespace, "second-link.jsonl"));
  if (fault === "symlink") {
    const actual = path.join(namespace, "actual.jsonl"); fs.renameSync(file, actual); fs.symlinkSync(actual, file);
  }
  fs.writeFileSync(path.join(namespace, "historical-lapse-witness.jsonl"), "TEST_DISPOSABLE_WITNESS_ONLY\n", { mode: 0o600 });
  const manifest = path.join(namespace, "manifest.json");
  fs.writeFileSync(manifest, "{}\n", { mode: 0o600 });
  const marker = path.join(foreign, "never-written");
  const hook = path.join(foreign, "fsmonitor-hook.sh");
  fs.writeFileSync(hook, "#!/bin/sh\ntouch '" + marker + "'\n", { mode: 0o700 });
  execFileSync("git", ["init", "--quiet"], { cwd: source });
  execFileSync("git", ["config", "core.fsmonitor", hook], { cwd: source });
  const script = path.join(source, "scripts/option-b-current-inventory-package.mjs");
  // This substitute is only a labelled disposable isolation probe. The parent rejects its Git identity.
  fs.writeFileSync(script, `
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import tls from "node:tls";
import dns from "node:dns";
import dnsPromises from "node:dns/promises";
import dgram from "node:dgram";
import childProcess from "node:child_process";
const refused = action => assert.throws(action, /TRANSPORT_FORBIDDEN/);
refused(() => fetch("http://127.0.0.1:9/"));
refused(() => http.request("http://127.0.0.1:9/"));
refused(() => https.get("https://127.0.0.1:9/"));
refused(() => net.connect(9, "127.0.0.1"));
refused(() => tls.connect(9, "127.0.0.1"));
refused(() => dns.lookup("localhost", () => {}));
refused(() => dnsPromises.lookup("localhost"));
refused(() => dgram.createSocket("udp4"));
assert.throws(() => childProcess.spawn(process.execPath, ["-e", "throw 0"]), /CHILD_PROCESS_FORBIDDEN/);
assert.throws(() => childProcess.execFileSync("git", ["status"], { cwd: "/" }), /CHILD_PROCESS_FORBIDDEN/);
childProcess.execFileSync("git", ["status", "--porcelain"], { cwd: process.env.CC_HISTORICAL341_FROZEN_ROOT });
assert.throws(() => fs.writeFileSync(${JSON.stringify(marker)}, "bad"), /Access to this API has been restricted/);
const ledger = ${JSON.stringify(history.path)};
const bytes = fs.readFileSync(ledger);
assert.equal(bytes.length, 141259);
const fd = fs.openSync(ledger + ".grant-lapses.jsonl", fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
assert.equal(fs.readFileSync(fd, "utf8"), "TEST_DISPOSABLE_WITNESS_ONLY\\n"); fs.closeSync(fd);
assert.throws(() => fs.openSync(ledger + ".grant-lapses.jsonl", "wx", 0o600), /HISTORICAL_WRITE_FORBIDDEN/);
assert.throws(() => fs.writeFileSync(process.env.CC_HISTORICAL341_NAMESPACE + "/never-written", "bad"), /Access to this API has been restricted/);
console.log(JSON.stringify({ domain: "TEST_ISOLATION_ONLY", historicalRows: bytes.toString().split("\\n").length - 1, networkDispatches: 0, outsideWrites: 0 }));
`);
  const gitOptions = { cwd: source };
  execFileSync("git", ["-c", "core.fsmonitor=false", "-c", "core.hooksPath=/dev/null", "add", "."], gitOptions);
  execFileSync("git", ["-c", "core.fsmonitor=false", "-c", "core.hooksPath=/dev/null",
    "-c", "user.name=TEST", "-c", "user.email=test@example.invalid", "commit", "--quiet", "-m", "TEST isolation"], gitOptions);
  const child = spawnSync(process.execPath, ["--permission", "--allow-fs-read=*",
    "--allow-child-process", "--import", preload, script, "--check", "--manifest=" + manifest],
    { env: { PATH: "/usr/bin:/bin", TMPDIR: namespace, CC_HISTORICAL341_NAMESPACE: namespace,
      CC_HISTORICAL341_FROZEN_ROOT: source, CC_HISTORICAL341_MANIFEST: manifest }, encoding: "utf8" });
  assert.equal(fs.existsSync(marker), false);
  return { child, namespace, source, manifest };
}
it("native child denies transport/foreign writes/executors and virtualizes only historical ledger/lapse", () => {
  const { child, namespace, source, manifest } = isolationProbe();
  assert.equal(child.status, 0, child.stderr);
  assert.deepEqual(JSON.parse(child.stdout), { domain: "TEST_ISOLATION_ONLY", historicalRows: 884,
    networkDispatches: 0, outsideWrites: 0 });
  assert.equal(fs.readFileSync(path.join(namespace, "historical-lapse-witness.jsonl"), "utf8"), "TEST_DISPOSABLE_WITNESS_ONLY\n");
  assert.throws(() => verifyHistoricalCurrent341Basis({ frozenRoot: source, manifestPath: manifest,
    sourceCommit: "0".repeat(40) }), /EXACT_COMMIT_REQUIRED/);
});
it.each(["wronghash", "publicmode", "hardlink", "symlink"])("refuses historical snapshot %s before probe executes", fault => {
  const { child, namespace } = isolationProbe({ fault });
  assert.notEqual(child.status, 0);
  assert.match(child.stderr, /HISTORICAL_(?:FILE|BYTES)_REFUSED/);
  assert.equal(fs.readFileSync(path.join(namespace, "historical-lapse-witness.jsonl"), "utf8"), "TEST_DISPOSABLE_WITNESS_ONLY\n");
});

const frozenRoot = process.env.CURRENT341_FROZEN_SOURCE_ROOT;
const manifestPath = process.env.CURRENT341_PREPARATION_MANIFEST;
const sourceCommit = process.env.CURRENT341_HISTORICAL_SOURCE_COMMIT;
it.runIf(Boolean(frozenRoot && manifestPath && sourceCommit))(
  "mounted original frozen CLI reconstructs history and preserves fullactualusage/lapse with zero authority", () => {
    const before = fs.readFileSync(history.path);
    const lapseFile = history.path + ".grant-lapses.jsonl";
    const lapseBefore = fs.existsSync(lapseFile) ? fs.readFileSync(lapseFile) : null;
    const hooks = { NODE_OPTIONS: process.env.NODE_OPTIONS, NODE_PATH: process.env.NODE_PATH };
    process.env.NODE_OPTIONS = "--require=/untrusted-hook-must-not-run.cjs"; process.env.NODE_PATH = "/untrusted-module-root";
    try {
      const result = verifyHistoricalCurrent341Basis({ frozenRoot, manifestPath, sourceCommit });
      assert.equal(result.domain, "HISTORICAL_BASIS_ONLY");
      assert.equal(result.reconstruction, "ORIGINAL_FROZEN_CLI_EXPLICIT_HISTORICAL_LEDGER_VIEW");
      assert.equal(result.historicalLedger.starts, 884);
      assert.equal(result.fullCurrentUsage.bytes, before.length);
      assert.equal(result.fullCurrentUsage.starts, 884);
      assert.equal(result.recordInventory.recordDenominator, 341);
      assert.equal(result.authorizedStarts, 0); assert.equal(result.operationalAuthorization, false);
      assert.equal(result.operationallyReady, false);
      console.log("HISTORICAL_BASIS_MOUNTED_RECEIPT " + JSON.stringify(result));
      assert.deepEqual(fs.readFileSync(history.path), before);
      assert.deepEqual(fs.existsSync(lapseFile) ? fs.readFileSync(lapseFile) : null, lapseBefore);
      assert.equal(execFileSync("git", ["status", "--porcelain"], { cwd: frozenRoot }).length, 0);
    } finally {
      for (const [key, value] of Object.entries(hooks)) {
        if (value === undefined) delete process.env[key]; else process.env[key] = value;
      }
    }
  }, 90000);
