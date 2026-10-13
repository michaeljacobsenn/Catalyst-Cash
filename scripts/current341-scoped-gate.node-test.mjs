// Exact SOURCE-only gate entry. No runtime child, acquisition or operational authority.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import net from "node:net";
import http from "node:http";
import https from "node:https";
import tls from "node:tls";
import dns from "node:dns";
import dgram from "node:dgram";
import childProcess from "node:child_process";
import crypto from "node:crypto";
import { pathToFileURL } from "node:url";
import { test } from "node:test";

const c = globalThis[Symbol.for("CatalystCash.current884.runtimeTest")];
if (!c || !["scoped-gate-preflight", "scoped-gate"].includes(c.role)
  || c.operationalAuthorization !== false || c.authorizedStarts !== 0 || c.counted !== false)
  throw new Error("SCOPED_GATE_BOUNDARY_REQUIRED");
const hash = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const ledger = c.descriptor.ledgerPath, initial = fs.readFileSync(ledger);
const sameLedger = () => {
  assert.equal(hash(fs.readFileSync(ledger)), hash(initial));
  assert.equal(fs.existsSync(ledger + ".lock"), false);
};
if (c.role === "scoped-gate-preflight") {
  const fd = fs.openSync(path.join(c.root, "scoped-gate-real-fsync.txt"), "wx", 0o600);
  try { fs.writeSync(fd, "TEST"); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  const dir = fs.openSync(c.root, "r");
  try { fs.fsyncSync(dir); } finally { fs.closeSync(dir); }
  await new Promise((resolve, reject) => {
    const socket = net.connect({ host: "127.0.0.1", port: 9 });
    const timer = setTimeout(() => { socket.destroy(); reject(new Error("OS_NETWORK_DENIAL_NOT_PROVEN")); }, 2000);
    socket.once("connect", () => { clearTimeout(timer); socket.destroy(); reject(new Error("OS_NETWORK_DENIAL_NOT_PROVEN")); });
    socket.once("error", error => { clearTimeout(timer); socket.destroy();
      if (["EPERM", "EACCES", "EAFNOSUPPORT"].includes(error.code)) resolve(); else reject(error); });
  });
  sameLedger();
  console.log("CURRENT341_GATE_PREFLIGHT " + JSON.stringify({ realFsync: true, OSNetworkDenied: true,
    outsideWriteDenied: true, protectedReadDenied: true, nullSinkAuthenticated: true, starts: 884, counted: false }));
} else {
  const helper = await import("./test-helpers/current341-scoped-gate-fixture.mjs");
  const gate = await import("./test-helpers/scoped-qualification-bootstrap.mjs");
  const { sha256Canonical } = await import("./catalog-maintenance-adapter-contracts.mjs");
  const { a6UnsignedAuthorityHash } = await import("../shared/a6AuthorityRevocation.js");
  const { admitAuthenticatedScopedOccurrence } = await import("./freshness-scoped-admission.mjs");
  const { runScopedOccurrence } = await import("./freshness-scoped-occurrence.mjs");
  let pair, token, facade, evidence;
  const fixed = { root: path.join(c.root, "protected-selector"), stageDirectory: c.gate.stageDirectory,
    authorityFile: path.join(c.root, "scoped-execution.json"), expectedCurrentHash: null };
  await test("all SOURCE/candidate/stage START and recovery primitives refuse before caller hooks or ledger I/O", async () => {
    let hooks = 0;
    const hostile = new Proxy({}, { get() { hooks++; throw new Error("CALLER_HOOK"); } });
    for (const base of [c.implementationRoot, c.candidateRoot, c.gate.runtimeRoot]) {
      const runtime = base !== c.implementationRoot;
      const module = await import(pathToFileURL(path.join(base, runtime
        ? "lib/acquisition-grant-ledger.mjs" : "scripts/acquisition-grant-ledger.mjs")).href);
      for (const name of ["readAcquisitionLedger", "acquisitionState", "admitBoundedWatcherStart", "recoverBoundedWatcherAppend",
        "safeAcquisitionLedgerAggregate", "installAcquisitionAccounting", "createAccountedRequestScheduler", "reconcileAccountedCaptures"]) {
        assert.throws(() => module[name](hostile), /GATE_START_REFUSED/);
        assert.throws(() => module[name]({ ledgerPath: "/never-open-this", qualification: true }), /GATE_START_REFUSED/);
      }
      const bounded = await import(pathToFileURL(path.join(base, runtime
        ? "lib/a6-bounded-watcher-admission.mjs" : "scripts/a6-bounded-watcher-admission.mjs")).href);
      const admission = bounded.createBoundedWatcherAdmission(hostile);
      for (const name of ["admitBoundedWatcherStart", "recoverBoundedWatcherAppend", "safeAcquisitionLedgerAggregate"])
        assert.throws(() => admission[name](hostile), /GATE_START_REFUSED/);
    }
    assert.equal(hooks, 0); sameLedger();
  });
  await test("network/runtime children and hostile readonly Git vectors refuse; physical outside writes denied", () => {
    for (const call of [() => fetch("https://example.invalid"), () => http.get("http://example.invalid"),
      () => https.request("https://example.invalid"), () => net.connect(9), () => tls.connect(9),
      () => dns.lookup("example.invalid"), () => dgram.createSocket("udp4")])
      assert.throws(call, /RUNTIME_TEST_TRANSPORT_REFUSED/);
    for (const name of ["spawn", "spawnSync", "exec", "execSync", "execFile", "fork"])
      assert.throws(() => childProcess[name](process.execPath, ["-e", ""]), /RUNTIME_TEST_CHILD_REFUSED/);
    const env = { PATH: "/usr/bin:/bin:/usr/sbin:/sbin", HOME: c.root, LANG: "C", LC_ALL: "C",
      GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_ATTR_NOSYSTEM: "1",
      GIT_OPTIONAL_LOCKS: "0", GIT_PAGER: "cat", GIT_NO_REPLACE_OBJECTS: "1" };
    const argv = ["-c", "core.fsmonitor=false", "-c", "core.hooksPath=/dev/null", "rev-parse", "HEAD"];
    const options = { cwd: c.implementationRoot, encoding: "utf8", maxBuffer: 32 * 1024 * 1024, env };
    assert.equal(childProcess.execFileSync("git", argv, options).trim(), c.tuple.implementation.commit);
    for (const bad of [{ ...options, env: { ...env, GIT_CONFIG_COUNT: "1" } },
      { ...options, env: { ...env, PATH: "/untrusted" } }, { ...options, shell: true },
      { ...options, cwd: c.root }, { ...options, maxBuffer: 1 }])
      assert.throws(() => childProcess.execFileSync("git", argv, bad), /GATE_GIT_REFUSED|RUNTIME_TEST_CHILD_REFUSED/);
    assert.throws(() => childProcess.execFileSync("git", ["status"], options), /RUNTIME_TEST_CHILD_REFUSED/);
    assert.throws(() => fs.openSync(c.root + "-forbidden.txt", "w"), error => error.code === "EPERM");
    sameLedger();
  });
  await test("fixed readonly plist utility parses only exact authenticated bytes and rejects caller hooks/options", () => {
    const input = fs.readFileSync(path.join(c.gate.stageDirectory, "bounded-disabled.plist"));
    const args = ["-convert", "json", "-o", "-", "--", "-"], options = { input, maxBuffer: 32 * 1024 * 1024 };
    const config = JSON.parse(childProcess.execFileSync("plutil", args, options));
    assert.equal(config.Disabled, true);
    assert.equal(sha256Canonical(config),
      sha256Canonical(JSON.parse(fs.readFileSync(path.join(c.gate.stageDirectory, "selection.json"))).config));
    let hooks = 0;
    const accessor = Object.defineProperty({ maxBuffer: options.maxBuffer }, "input",
      { enumerable: true, get() { hooks++; return input; } });
    const hostileBuffer = Buffer.from(input);
    Object.defineProperty(hostileBuffer, "length", { get() { hooks++; return input.length; } });
    for (const bad of [accessor, new Proxy(options, {}), { ...options, input: new Proxy(input, {}) },
      { ...options, input: hostileBuffer }, { ...options, input: Buffer.concat([input, Buffer.from("\n")]) },
      { ...options, maxBuffer: 1 }, { ...options, shell: true }, { ...options, env: {} },
      { ...options, [Symbol("unreviewed")]: true }])
      assert.throws(() => childProcess.execFileSync("plutil", args, bad), /GATE_PLIST_REFUSED/);
    const accessorArgs = Object.defineProperty([...args], "0", { get() { hooks++; return args[0]; } });
    const extraArgs = Object.defineProperty([...args], "unreviewed", { value: true });
    const symbolArgs = Object.assign([...args], { [Symbol("unreviewed")]: true });
    for (const bad of [["-convert", "xml1", "-o", "-", "--", "-"],
      ["-convert", "json", "-o", "-", "--", "/never-open"], new Array(6), accessorArgs, extraArgs, symbolArgs,
      new Proxy(args, { get() { hooks++; return ""; } })])
      assert.throws(() => childProcess.execFileSync("plutil", bad, options), /GATE_PLIST_REFUSED|OWN_DATA_REQUIRED/);
    assert.equal(hooks, 0); sameLedger();
  });
  await test("original pure issuance creates independently pinned post-stage pair and private pointer only", async () => {
    pair = await helper.produceCurrent341ScopedGatePair(c);
    const before = fs.readFileSync(fixed.authorityFile);
    const wrong = await pair.signExecution({ ...pair.execution, selectionHash: "e".repeat(64) });
    fs.writeFileSync(fixed.authorityFile, JSON.stringify(wrong));
    try {
      const bad = await gate.bootstrapScopedQualification(pair.pins);
      await assert.rejects(gate.issueCurrent341ScopedExecution(bad), /STAGE_PAIR_MISMATCH/);
    } finally { fs.writeFileSync(fixed.authorityFile, before); }
    token = await gate.issueCurrent341ScopedExecution(pair.bootstrap);
    await assert.rejects(gate.issueCurrent341ScopedExecution(pair.bootstrap), /BOOTSTRAP_REQUIRED/);
    facade = (await gate.verifiedScopedQualification(pair.bootstrap)).selector;
    const pointer = await facade.cutoverExecutableSelection(fixed);
    assert.equal(pointer.state, "COMMITTED"); assert.equal(pointer.scheduled, false);
    evidence = { admissionCanonicalHash: await a6UnsignedAuthorityHash(pair.admission),
      executionCanonicalHash: await a6UnsignedAuthorityHash(pair.execution), executionBytesHash: hash(before) };
    assert.notEqual(evidence.admissionCanonicalHash, evidence.executionCanonicalHash);
    sameLedger();
  });
  await test("opaque capability refuses serialization, query-module copies, accessors and foreign paths", async () => {
    let hooks = 0;
    const hostile = new Proxy({}, { get() { hooks++; throw new Error("CALLER_HOOK"); } });
    for (const forged of [{}, JSON.parse(JSON.stringify(token)), null])
      await assert.rejects(gate.resolveCurrent341ScopedExecution(forged, "supervised", hostile), /CAPABILITY_REQUIRED/);
    const accessor = Object.defineProperty({}, "root", { get() { hooks++; return fixed.root; } });
    for (const value of [accessor, new Proxy(fixed, {})])
      await assert.rejects(gate.resolveCurrent341ScopedExecution(token, "cutover", [value]), /OWN_DATA_REQUIRED/);
    for (const field of ["root", "stageDirectory", "authorityFile"])
      await assert.rejects(gate.resolveCurrent341ScopedExecution(token, "cutover", [{ ...fixed, [field]: "/never-open" }]), /OPERATION_REFUSED/);
    const duplicate = await import(pathToFileURL(path.join(c.implementationRoot,
      "scripts/test-helpers/scoped-qualification-bootstrap.mjs")).href + "?duplicate-gate");
    await assert.rejects(duplicate.issueCurrent341ScopedExecution(pair.bootstrap), /BOOTSTRAP_REQUIRED/);
    await assert.rejects(duplicate.bootstrapScopedQualification(pair.pins), /CANONICAL_HELPER_REQUIRED/);
    assert.equal(hooks, 0); sameLedger();
  });
  await test("pair signature/policy/time, immutable prefix and floor tamper refuse without a runtime child", async () => {
    for (const fault of ["signature", "expired", "policy", "prefix", "floor"]) {
      const file = fault === "prefix" ? ledger : fault === "floor"
        ? path.join(c.root, "scoped-execution-state/a6-authority-revocations/genesis.json")
        : fault === "policy" ? path.join(c.root, "scoped-policy.json") : fixed.authorityFile;
      const before = fs.readFileSync(file);
      let bytes;
      if (fault === "prefix") bytes = before.subarray(0, -1);
      else if (fault === "floor") bytes = Buffer.from("{}");
      else {
        const value = JSON.parse(before);
        if (fault === "signature") value.signature = {};
        if (fault === "policy") value.budget.globalCeiling = 1300;
        if (fault === "expired") {
          const expired = await pair.signExecution({ ...value, validUntil: new Date(Date.now() - 1000).toISOString() });
          bytes = Buffer.from(JSON.stringify(expired));
        } else bytes = Buffer.from(JSON.stringify(value));
      }
      fs.writeFileSync(file, bytes);
      try { await assert.rejects(gate.resolveCurrent341ScopedExecution(token, "cutover", [fixed])); }
      finally { fs.writeFileSync(file, before); }
    }
    sameLedger();
  });
  await test("schema3 TWO capacity refuses approved TEN scope before any claim, executor or report", async () => {
    const { A6_PILOT_SCOPES } = await import("../shared/a6PilotScopes.js");
    const now = new Date().toISOString(), root = path.join(c.root, "maintenance");
    const assignment = { selectionHash: c.gate.selectionHash, cohort: pair.owner.cohort, stageRoot: fixed.root };
    const admitted = await admitAuthenticatedScopedOccurrence({ assignment, owner: pair.owner.owner, ownerEpoch: 1, now,
      trusted: { authority: pair.admission, policy: pair.policy, pinnedKeys: pair.owner.admissionKeys,
        floorRoot: path.join(pair.admission.stateRoot, "a6-authority-revocations"), cohort: pair.owner.cohort } });
    const cohort = [...A6_PILOT_SCOPES.EXACT_TEN_RECORD_CAPTURE.recordIds].sort();
    const before = fs.readFileSync(path.join(root, "scoped-occurrences.json"));
    let executed = 0, reports = 0;
    // Deliberately forged NEGATIVE compact projection, never used for positive admission.
    const wrong = { ...admitted.authority, cohortHash: hash(Buffer.from(JSON.stringify(cohort))) };
    await assert.rejects(runScopedOccurrence({ root, owner: pair.owner.owner, epoch: 1, now,
      assignment: { ...assignment, cohort }, authority: wrong, admissionAuthorityHash: admitted.authorityHash,
      authorityEvidence: evidence, execute: async () => { executed++; }, report: async () => { reports++; } }),
      /a6_allocation_capacity_binding_invalid/);
    assert.equal(executed, 0); assert.equal(reports, 0);
    assert.equal(hash(fs.readFileSync(path.join(root, "scoped-occurrences.json"))), hash(before));
    sameLedger();
  });
  await test("original durable CLAIMED row reserves once before awaits and remains consumed after terminal refusal", async () => {
    const now = new Date().toISOString();
    const assignment = { selectionHash: c.gate.selectionHash, cohort: pair.owner.cohort, stageRoot: fixed.root };
    const admitted = await admitAuthenticatedScopedOccurrence({ assignment, owner: pair.owner.owner, ownerEpoch: 1, now,
      trusted: { authority: pair.admission, policy: pair.policy, pinnedKeys: pair.owner.admissionKeys,
        floorRoot: path.join(pair.admission.stateRoot, "a6-authority-revocations"), cohort: pair.owner.cohort } });
    let release, originalClaim;
    let reachedResolve, reachedReject;
    const reached = new Promise((resolve, reject) => { reachedResolve = resolve; reachedReject = reject; });
    const pending = runScopedOccurrence({ root: path.join(c.root, "maintenance"), owner: pair.owner.owner, epoch: 1, now,
      assignment, authority: admitted.authority, admissionAuthorityHash: admitted.authorityHash, authorityEvidence: evidence,
      execute: async (_root, claim) => { originalClaim = claim; reachedResolve();
        await new Promise(resolve => { release = resolve; }); throw new Error("SCOPED_TEST_CHILD_BOUNDARY_NOT_QUALIFIED"); },
      report: async () => {} });
    pending.then(() => { if (!originalClaim) reachedReject(new Error("ORIGINAL_CLAIM_NOT_REACHED")); }, reachedReject);
    await reached;
    const call = claim => facade.supervisedExecutableSelection(fixed.root, { claim, authorityHash: evidence.executionCanonicalHash });
    try {
      for (const changed of [{ ...originalClaim, claimToken: "foreign-token" }, { ...originalClaim, owner: "foreign-owner" },
        { ...originalClaim, ownerEpoch: 2 }, { ...originalClaim, selectionHash: "f".repeat(64) },
        { ...originalClaim, authorityEvidence: { ...evidence, executionBytesHash: "f".repeat(64) } }])
        await assert.rejects(call(changed), /DURABLE_CLAIM_REQUIRED|AUTHORITY_EVIDENCE_MISMATCH/);
      const stateFile = path.join(c.root, "maintenance/scoped-occurrences.json"), before = fs.readFileSync(stateFile);
      const state = JSON.parse(before); state.rows[0].authority.id = "foreign-id";
      fs.writeFileSync(stateFile, JSON.stringify(state));
      try { await assert.rejects(call(originalClaim), /DURABLE_CLAIM_REQUIRED/); }
      finally { fs.writeFileSync(stateFile, before); }
      const first = call(originalClaim), concurrent = call(originalClaim);
      await assert.rejects(concurrent, /CLAIM_ALREADY_RESERVED/);
      await assert.rejects(first, /SCOPED_TEST_CHILD_BOUNDARY_NOT_QUALIFIED/);
      await assert.rejects(call(originalClaim), /CLAIM_ALREADY_RESERVED/);
    } finally { release(); }
    const ended = await pending; assert.equal(ended.status, "FAILED");
    assert.equal(fs.existsSync(pair.owner.offlineTransport.log), false); sameLedger();
    console.log("CURRENT341_SCOPED_GATE " + JSON.stringify({ implementationCommit: c.tuple.implementation.commit,
      applicationCommit: c.tuple.application.commit, selectionHash: c.gate.selectionHash,
      originalRuntimeRootHash: c.productionRuntimeRootHash, executingTestData: c.runtimeOverlay,
      selected: 2, denominator: 341, starts: 884, childInvocations: 0, readonlyFormatUtilityExecuted: true, durableClaim: true,
      reservedInvocations: 1, executionQualified: false, operationalAuthorization: false, counted: false }));
  });
}
