import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { pathToFileURL } from "node:url";
import { withScopedGitHubJournalStorage, readHeldScopedGitHubStorageAdmission } from "./github-evidence-grant-storage.mjs";
import { githubEvidenceHash, GITHUB_EVIDENCE_PREFIX_SHA256, GITHUB_EVIDENCE_GRANT_ID } from "./github-evidence-grant-scope.mjs";

const prefix = fs.readFileSync(new URL("./test-fixtures/approved-github-evidence-prefix-884.jsonl", import.meta.url));
const approval = fs.readFileSync(new URL("./test-fixtures/approved-github-evidence-authorization-20261008.json", import.meta.url));
const ATTEMPT = "a".repeat(32), URL0 = "https://platform.openai.com/docs/guides/your-data";
const mirrorName = p => p + "." + GITHUB_EVIDENCE_GRANT_ID + ".checkpoints.jsonl";
const haltName = p => p + "." + GITHUB_EVIDENCE_GRANT_ID + ".halt.jsonl";
function fixture(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "github-evidence-storage-test-")));
  const ledgerPath = path.join(dir, "ledger.jsonl"), approvalPath = path.join(dir, "approval.json"), evidenceRoot = path.join(dir, "evidence");
  fs.writeFileSync(ledgerPath, prefix, { flag: "wx", mode: 0o600 });
  fs.writeFileSync(approvalPath, approval, { flag: "wx", mode: 0o600 });
  let at = Date.parse("2026-10-08T20:26:47.000Z");
  const paths = { ledgerPath, approvalPath, evidenceRoot, testClock: () => new Date(at).toISOString() };
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return { dir, paths, shift: ms => { at += ms; },
    run: callback => withScopedGitHubJournalStorage(paths, callback),
    journal: () => fs.readFileSync(path.join(evidenceRoot, "journal.jsonl")),
    ledger: () => fs.readFileSync(ledgerPath), lock: () => fs.existsSync(ledgerPath + ".lock") };
}
function start(session) {
  session.appendEvent({ event: "ATTEMPT", targetId: "policy:0", attemptId: ATTEMPT });
  session.appendEvent({ event: "PENDING", attemptId: ATTEMPT, hop: 1, url: URL0 });
  return session.appendEvent({ event: "START", attemptId: ATTEMPT, hop: 1 });
}
function finish(session, status = 200) {
  session.appendEvent({ event: "RESPONSE", attemptId: ATTEMPT, hop: 1, status, bodySHA256: githubEvidenceHash(Buffer.from("retained")), location: null });
  session.appendEvent({ event: "FINISH", attemptId: ATTEMPT });
}

test("issuance binds approval/prefix, durable mirrored checkpoints and releases completed lock", async t => {
  const f = fixture(t);
  const value = await f.run(s => s.snapshot());
  assert.equal(value.newStarts, 0); assert.equal(value.totalStarts, 884); assert.equal(value.operationalAuthorization, false);
  assert.equal(value.filesystemOnly, true); assert.equal(f.lock(), false);
  const journal = JSON.parse(f.journal()); assert.equal(journal.event, "ISSUED");
  assert.deepEqual(fs.readFileSync(path.join(f.paths.evidenceRoot, "checkpoints.jsonl")), fs.readFileSync(mirrorName(f.paths.ledgerPath)));
  assert.equal(githubEvidenceHash(f.ledger()), GITHUB_EVIDENCE_PREFIX_SHA256);
});

test("one physical START is fsynced before return and reconciled under the same lock", async t => {
  const f = fixture(t);
  await f.run(s => {
    const state = start(s); assert.equal(state.totalStarts, 885); assert.equal(f.lock(), true);
    assert.equal(f.ledger().toString().trim().split("\n").length, 885);
    finish(s);
  });
  assert.equal(f.lock(), false);
  const result = await f.run(s => s.snapshot()); assert.equal(result.newStarts, 1);
});

test("each redirect consumes another paced START with target attribution", async t => {
  const f = fixture(t);
  await f.run(s => {
    start(s);
    s.appendEvent({ event: "RESPONSE", attemptId: ATTEMPT, hop: 1, status: 302, bodySHA256: githubEvidenceHash(Buffer.alloc(0)), location: "/docs/data" });
    f.shift(500);
    s.appendEvent({ event: "PENDING", attemptId: ATTEMPT, hop: 2, url: "https://platform.openai.com/docs/data" });
    assert.equal(s.appendEvent({ event: "START", attemptId: ATTEMPT, hop: 2 }).totalStarts, 886);
    s.appendEvent({ event: "RESPONSE", attemptId: ATTEMPT, hop: 2, status: 200, bodySHA256: githubEvidenceHash(Buffer.from("data")), location: null });
    s.appendEvent({ event: "FINISH", attemptId: ATTEMPT });
  });
  assert.equal(f.lock(), false);
});

test("coherent ledger+journal rollback cannot cross surviving immutable mirror checkpoints", async t => {
  const f = fixture(t); let before;
  await f.run(s => { before = f.journal(); start(s); finish(s); });
  fs.writeFileSync(f.paths.ledgerPath, prefix); fs.writeFileSync(path.join(f.paths.evidenceRoot, "journal.jsonl"), before);
  await assert.rejects(f.run(() => {}), /ROLLBACK_OR_UNRECONCILED/); assert.equal(f.lock(), true);
});

test("journal and local checkpoint rollback is refused against separate source witness", async t => {
  const f = fixture(t); let local;
  await f.run(s => { local = fs.readFileSync(path.join(f.paths.evidenceRoot, "checkpoints.jsonl")); start(s); finish(s); });
  fs.writeFileSync(path.join(f.paths.evidenceRoot, "checkpoints.jsonl"), local);
  await assert.rejects(f.run(() => {}), /WITNESS_MISMATCH/); assert.equal(f.lock(), true);
});

test("clock rollback creates a durable halt and retains the shared lock", async t => {
  const f = fixture(t); await f.run(() => {}); f.shift(-500);
  await assert.rejects(f.run(() => {}), /CLOCK_ROLLBACK/);
  assert.equal(f.lock(), true);
  assert.equal(JSON.parse(fs.readFileSync(haltName(f.paths.ledgerPath))).reason, "CLOCK_ROLLBACK");
  f.shift(1000); await assert.rejects(f.run(() => {}), /EEXIST/);
});

test("unresolved physical START cannot return a released admission", async t => {
  const f = fixture(t); await assert.rejects(f.run(s => start(s)), /UNFINISHED_ATTEMPT/);
  assert.equal(f.lock(), true); assert.equal(f.ledger().toString().trim().split("\n").length, 885);
  await assert.rejects(f.run(() => {}), /EEXIST/);
});

test("old lock owner and unknown crash state are never automatically reclaimed", async t => {
  const f = fixture(t); fs.mkdirSync(f.paths.ledgerPath + ".lock", { mode: 0o700 });
  fs.writeFileSync(path.join(f.paths.ledgerPath + ".lock", "owner.json"), '{"pid":999999,"token":"old","pending":true}', { mode: 0o600 });
  await assert.rejects(f.run(() => {}), /EEXIST/); assert.equal(f.lock(), true);
  assert.deepEqual(f.ledger(), prefix);
});

test("torn journal after a clean checkpoint is refused", async t => {
  const f = fixture(t); await f.run(() => {});
  fs.appendFileSync(path.join(f.paths.evidenceRoot, "journal.jsonl"), '{"event":');
  await assert.rejects(f.run(() => {}), /ROLLBACK_OR_UNRECONCILED/); assert.equal(f.lock(), true);
});

test("ledger symlinks are refused without START consumption", async t => {
  const f = fixture(t), original = path.join(f.dir, "original");
  fs.renameSync(f.paths.ledgerPath, original); fs.symlinkSync(original, f.paths.ledgerPath);
  await assert.rejects(f.run(() => {}), /ELOOP|FILE_UNSAFE/);
  assert.deepEqual(fs.readFileSync(original), prefix);
});

test("ledger hardlinks are refused without START consumption", async t => {
  const f = fixture(t); fs.linkSync(f.paths.ledgerPath, path.join(f.dir, "linked"));
  await assert.rejects(f.run(() => {}), /FILE_UNSAFE/); assert.deepEqual(f.ledger(), prefix);
});

test("unsafe ledger permissions are refused before issuance", async t => {
  const f = fixture(t); fs.chmodSync(f.paths.ledgerPath, 0o644);
  await assert.rejects(f.run(() => {}), /FILE_UNSAFE/); assert.deepEqual(f.ledger(), prefix);
});

test("approval receipt drift is refused before issuance", async t => {
  const f = fixture(t); fs.appendFileSync(f.paths.approvalPath, " ");
  await assert.rejects(f.run(() => {}), /APPROVAL_DRIFT/); assert.deepEqual(f.ledger(), prefix);
});

test("TEST clock cannot be installed on the canonical ledger or outside owned TEST paths", async t => {
  const f = fixture(t);
  await assert.rejects(withScopedGitHubJournalStorage({ ...f.paths,
    ledgerPath: "/Users/michaeljacobsen/Desktop/CatalystCash Docs/Testing and QA/real-source-evidence-20260910/acquisition-ledger.jsonl" }, () => {}), /TEST_CLOCK_FORBIDDEN/);
  await assert.rejects(withScopedGitHubJournalStorage({ ...f.paths, evidenceRoot: os.tmpdir() }, () => {}), /TEST_PATH_FORBIDDEN/);
});

test("expired unissued grants leave the journal empty and make zero STARTS", async t => {
  const f = fixture(t); f.shift(86_400_000);
  await assert.rejects(f.run(() => {}), /CLOCK_OUTSIDE_WINDOW/);
  assert.equal(f.journal().length, 0); assert.deepEqual(f.ledger(), prefix); assert.equal(f.lock(), true);
});

test("caller-supplied URL cannot escape the exact target before a START", async t => {
  const f = fixture(t);
  await assert.rejects(f.run(s => {
    s.appendEvent({ event: "ATTEMPT", targetId: "policy:0", attemptId: ATTEMPT });
    s.appendEvent({ event: "PENDING", attemptId: ATTEMPT, hop: 1, url: "https://example.org/" });
  }), /HOP_BINDING/);
  assert.deepEqual(f.ledger(), prefix); assert.equal(f.lock(), true);
});

test("403 halts later attempts even after response reconciliation", async t => {
  const f = fixture(t); await f.run(s => { start(s); finish(s, 403); });
  await assert.rejects(f.run(() => {}), /STATE_NOT_ADMISSIBLE/);
  assert.equal(f.ledger().toString().trim().split("\n").length, 885);
});

test("inode replacement during an owned session refuses the next append", async t => {
  const f = fixture(t);
  await assert.rejects(f.run(s => {
    fs.renameSync(f.paths.ledgerPath, path.join(f.dir, "old-ledger"));
    fs.writeFileSync(f.paths.ledgerPath, prefix, { mode: 0o600 });
    s.appendEvent({ event: "ATTEMPT", targetId: "policy:0", attemptId: ATTEMPT });
  }), /FILE_REPLACED/);
  assert.deepEqual(f.ledger(), prefix); assert.equal(f.lock(), true);
});

test("new hardlink or permission exposure during a session refuses the next mutation", async t => {
  const f = fixture(t);
  await assert.rejects(f.run(s => {
    fs.linkSync(path.join(f.paths.evidenceRoot, "journal.jsonl"), path.join(f.dir, "journal-link"));
    s.appendEvent({ event: "ATTEMPT", targetId: "policy:0", attemptId: ATTEMPT });
  }), /FILE_REPLACED/);
  assert.deepEqual(f.ledger(), prefix);
  const other = fixture(t);
  await assert.rejects(other.run(s => {
    fs.chmodSync(other.paths.ledgerPath, 0o644);
    s.appendEvent({ event: "ATTEMPT", targetId: "policy:0", attemptId: ATTEMPT });
  }), /FILE_REPLACED/);
});

test("cross-process contention cannot enter an already owned transaction", async t => {
  const f = fixture(t);
  const moduleUrl = pathToFileURL(path.resolve("scripts/github-evidence-grant-storage.mjs")).href;
  const source = "import {withScopedGitHubJournalStorage} from " + JSON.stringify(moduleUrl)
    + "; const paths=" + JSON.stringify({ ledgerPath: f.paths.ledgerPath, approvalPath: f.paths.approvalPath, evidenceRoot: f.paths.evidenceRoot })
    + "; paths.testClock=()=> '2026-10-08T20:26:47.000Z'; await withScopedGitHubJournalStorage(paths, async()=> {console.log('OWNED'); await new Promise(r=>setTimeout(r,500));});";
  const process = spawn(globalThis.process.execPath, ["--input-type=module", "-e", source], { stdio: ["ignore", "pipe", "pipe"] });
  const errors = []; process.stderr.on("data", chunk => errors.push(chunk));
  const closed = new Promise(resolve => process.once("close", code => resolve(code)));
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("child did not acquire")), 5000);
    process.stdout.once("data", chunk => { clearTimeout(timer); assert.match(String(chunk), /OWNED/); resolve(); });
    process.once("error", reject);
  });
  await assert.rejects(f.run(() => {}), /EEXIST/);
  assert.equal(await closed, 0, Buffer.concat(errors).toString()); assert.equal(f.lock(), false);
  assert.deepEqual(f.ledger(), prefix);
});

test("same-inode approval drift is refused at mutation admission", async t => {
  const f = fixture(t);
  await assert.rejects(f.run(s => {
    const before = fs.statSync(f.paths.approvalPath);
    fs.appendFileSync(f.paths.approvalPath, " ");
    assert.equal(fs.statSync(f.paths.approvalPath).ino, before.ino);
    s.appendEvent({ event: "ATTEMPT", targetId: "policy:0", attemptId: ATTEMPT });
  }), /APPROVAL_DRIFT/);
  assert.deepEqual(f.ledger(), prefix); assert.equal(f.lock(), true);
  assert.equal(f.journal().toString().trim().split("\n").length, 1);
});

for (const status of [403, 429]) test("unfinished halted " + status + " response retains the shared lock", async t => {
  const f = fixture(t);
  await assert.rejects(f.run(s => {
    start(s);
    const result = s.appendEvent({ event: "RESPONSE", attemptId: ATTEMPT, hop: 1,
      status, bodySHA256: githubEvidenceHash(Buffer.from("retained")), location: null });
    assert.equal(result.status, "HALTED"); assert.equal(result.uncertain, true);
  }), /UNFINISHED_ATTEMPT/);
  assert.equal(f.lock(), true); assert.equal(f.ledger().toString().trim().split("\n").length, 885);
  await assert.rejects(f.run(() => {}), /EEXIST/);
});

test("active-session coherent four-file rollback cannot refund a consumed START", async t => {
  const f = fixture(t);
  await assert.rejects(f.run(s => {
    const files = [f.paths.ledgerPath, path.join(f.paths.evidenceRoot, "journal.jsonl"),
      path.join(f.paths.evidenceRoot, "checkpoints.jsonl"), mirrorName(f.paths.ledgerPath)];
    const retained = files.map(name => ({ name, bytes: fs.readFileSync(name), inode: fs.statSync(name).ino }));
    start(s); finish(s);
    for (const file of retained) {
      fs.writeFileSync(file.name, file.bytes);
      assert.equal(fs.statSync(file.name).ino, file.inode);
    }
    s.appendEvent({ event: "ATTEMPT", targetId: "policy:1", attemptId: "b".repeat(32) });
  }), /ACTIVE_SESSION_ROLLBACK/);
  assert.equal(f.lock(), true);
  await assert.rejects(f.run(() => {}), /EEXIST/);
});

for (const stage of ["ledger", "journal", "local-checkpoint", "mirror-checkpoint"]) {
  test("an injected " + stage + " fsync failure retains consumption and the shared lock", async t => {
    const f = fixture(t);
    const originalSync = fs.fsyncSync;
    let armed = false, injected = false, returned = false;
    const target = stage === "ledger" ? f.paths.ledgerPath
      : stage === "journal" ? path.join(f.paths.evidenceRoot, "journal.jsonl")
        : stage === "local-checkpoint" ? path.join(f.paths.evidenceRoot, "checkpoints.jsonl")
          : mirrorName(f.paths.ledgerPath);
    fs.fsyncSync = function (fd) {
      if (armed && !injected && fs.fstatSync(fd).ino === fs.statSync(target).ino) {
        injected = true;
        throw Object.assign(new Error("injected " + stage + " fsync failure"), { code: "EIO" });
      }
      return originalSync.call(this, fd);
    };
    try {
      await assert.rejects(f.run(s => {
        s.appendEvent({ event: "ATTEMPT", targetId: "policy:0", attemptId: ATTEMPT });
        s.appendEvent({ event: "PENDING", attemptId: ATTEMPT, hop: 1, url: URL0 });
        armed = true;
        s.appendEvent({ event: "START", attemptId: ATTEMPT, hop: 1 });
        returned = true;
      }), /injected .* fsync failure/);
    } finally { fs.fsyncSync = originalSync; }
    assert.equal(injected, true); assert.equal(returned, false); assert.equal(f.lock(), true);
    assert.equal(f.ledger().toString().trim().split("\n").length, 885);
    await assert.rejects(f.run(() => {}), /EEXIST/);
  });
}

test("held admission proves only live filesystem custody and keeps TEST origin explicit", async t => {
  const f = fixture(t); let escaped;
  await f.run(session => {
    escaped = session;
    const admission = readHeldScopedGitHubStorageAdmission(session);
    assert.equal(Object.isFrozen(admission), true);
    assert.equal(admission.canonicalPaths, false);
    assert.equal(admission.filesystemOnly, true);
    assert.equal(admission.operationalAuthorization, false);
    assert.equal(admission.approvalReceiptSHA256, githubEvidenceHash(approval));
    assert.equal(admission.ledgerPrefixSHA256, GITHUB_EVIDENCE_PREFIX_SHA256);
    assert.equal(admission.state.totalStarts, 884);
    assert.equal(f.lock(), true);
  });
  assert.throws(() => readHeldScopedGitHubStorageAdmission(escaped), /HELD_SESSION_REQUIRED/);
  assert.deepEqual(f.ledger(), prefix);
});

test("forged admission methods are never invoked", () => {
  let calls = 0;
  const fake = Object.freeze({ snapshot: () => { calls++; return { canonicalPaths: true }; } });
  assert.throws(() => readHeldScopedGitHubStorageAdmission(fake), /HELD_SESSION_REQUIRED/);
  assert.throws(() => readHeldScopedGitHubStorageAdmission(null), /HELD_SESSION_REQUIRED/);
  assert.equal(calls, 0);
});

test("cloned snapshots, copied methods and proxy wrappers cannot borrow live custody", async t => {
  const f = fixture(t);
  await f.run(session => {
    for (const fake of [
      JSON.parse(JSON.stringify(session.snapshot())),
      { ...session },
      new Proxy(session, {}),
      Object.create(session),
    ]) assert.throws(() => readHeldScopedGitHubStorageAdmission(fake), /HELD_SESSION_REQUIRED/);
    assert.equal(readHeldScopedGitHubStorageAdmission(session).state.newStarts, 0);
  });
});

test("throwing callbacks revoke custody while preserving the uncertain crash lock", async t => {
  const f = fixture(t); let escaped;
  await assert.rejects(f.run(session => {
    escaped = session;
    readHeldScopedGitHubStorageAdmission(session);
    throw new Error("TEST operation aborted");
  }), /TEST operation aborted/);
  assert.throws(() => readHeldScopedGitHubStorageAdmission(escaped), /HELD_SESSION_REQUIRED/);
  assert.equal(f.lock(), true); assert.deepEqual(f.ledger(), prefix);
});

test("a genuine held admission still refuses physical ledger replacement", async t => {
  const f = fixture(t); let escaped;
  await assert.rejects(f.run(session => {
    escaped = session;
    fs.renameSync(f.paths.ledgerPath, path.join(f.dir, "retained-original"));
    fs.writeFileSync(f.paths.ledgerPath, prefix, { flag: "wx", mode: 0o600 });
    readHeldScopedGitHubStorageAdmission(session);
  }), /FILE_REPLACED/);
  assert.throws(() => readHeldScopedGitHubStorageAdmission(escaped), /HELD_SESSION_REQUIRED/);
  assert.equal(f.lock(), true); assert.deepEqual(f.ledger(), prefix);
});
