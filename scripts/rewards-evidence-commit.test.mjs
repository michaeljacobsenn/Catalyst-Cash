// S3h-ops (D-1 / PQ-e): the commit between canonical runs. Synthetic lineages in temporary git
// repositories (each under its own authorized TEST root), plus one real TEST lineage for the production
// binding. This repository is touched only by the CLI refusal and the read-only plan, which must leave
// its index file, refs and lock state byte-identical.

import { execFileSync, spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { validateRewardsEvidenceArtifact } from "./catalog-rewards-evidence-audit.mjs";
import { historicalV5PromotionFixture } from "./test-helpers/rewards-history-fixture.mjs";
import { acquireExclusiveEvidenceLock } from "./catalog-rewards-evidence-security.mjs";
import {
  commitRewardsEvidenceWrite,
  evidenceCommitGrantInForce,
  evidenceCommitGrantUses,
  planRewardsEvidenceCommit,
  productionEvidenceValidator,
  RECORDED_EVIDENCE_COMMIT_GRANTS,
  REWARDS_EVIDENCE_COMMIT_ALLOWLIST,
} from "./rewards-evidence-commit.mjs";
import {
  predecessorReferenceFor,
  putRewardsEvidenceHistoryGeneration,
  recoverRewardsEvidenceHistory,
  rewardsEvidenceHistoryWriteDurabilityErrors,
} from "./rewards-evidence-history-store.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MODULE = path.join(ROOT, "scripts/rewards-evidence-commit.mjs");
const DRIVER = path.join(ROOT, "scripts/test-fixtures/rewards-accounted-run-driver.mjs");
const CANONICAL = "catalog/evidence/rewards-evidence-observations.json";
const STORE = "catalog/evidence/history";
const ok = () => [];
const temporaries = [];
afterAll(() => { for (const directory of temporaries) fs.rmSync(directory, { recursive: true, force: true }); });

const serialize = (value) => Buffer.from(JSON.stringify(value, null, 2) + "\n");
const sha256 = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");
const run = (cwd, ...args) => execFileSync("git", ["--no-optional-locks", ...args], { cwd, encoding: "utf8" }).trim();
const tmp = (prefix) => { const directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix))); temporaries.push(directory); return directory; };
const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

function configure(repository, hooks) {
  run(repository, "config", "user.name", "S3h-ops TEST");
  run(repository, "config", "user.email", "test@example.invalid");
  run(repository, "config", "commit.gpgsign", "false");
  run(repository, "config", "core.hooksPath", hooks);
}

/** An authorized TEST root holding a repository with a synthetic root canonical file and an unrelated tracked source file. */
function makeRepository() {
  const root = tmp("s3hops-commit-");
  const repository = path.join(root, "repo");
  const hooks = path.join(root, "hooks");
  fs.mkdirSync(path.join(repository, "catalog/evidence"), { recursive: true });
  fs.mkdirSync(path.join(repository, "src"), { recursive: true });
  fs.mkdirSync(hooks);
  run(repository, "init", "-q", "-b", "main");
  configure(repository, hooks);
  fs.writeFileSync(path.join(repository, CANONICAL), serialize({ schemaVersion: 1, label: "root", observations: [{ cardName: "A", n: 0 }, { cardName: "B", n: 0 }] }));
  fs.writeFileSync(path.join(repository, "src/app.js"), "export const x = 1;\n");
  run(repository, "add", "-A");
  run(repository, "commit", "-q", "-m", "init");
  return { root, repository, hooks, auth: { test: { root } } };
}
const head = (repository) => run(repository, "rev-parse", "HEAD");
const since = (repository, base) => Number(run(repository, "rev-list", "--count", `${base}..HEAD`));
const canonicalBytes = (repository) => fs.readFileSync(path.join(repository, CANONICAL));
const indexDiff = (repository) => run(repository, "diff-index", "--cached", "--name-only", "HEAD");
/** The checkout's index file bytes and mtime, the refs, and the lock file: what "unchanged" means. */
function state(repository) {
  const index = path.resolve(repository, run(repository, "rev-parse", "--git-path", "index"));
  return { index: sha256(fs.readFileSync(index)), mtime: fs.statSync(index).mtimeMs, refs: run(repository, "for-each-ref", "--format=%(refname) %(objectname)"),
    head: head(repository), lock: fs.existsSync(path.join(repository, CANONICAL + ".lock")) };
}

/** One canonical write, as the audit makes it: the parent is published to the store, then the child replaces the canonical file. */
function write(repository, n, parentBytes = canonicalBytes(repository)) {
  putRewardsEvidenceHistoryGeneration(path.join(repository, STORE), parentBytes);
  const child = serialize({ schemaVersion: 1, label: "generation " + n, predecessorReference: predecessorReferenceFor(parentBytes),
    observations: [{ cardName: "A", n }, { cardName: "B", n: 0 }], retainedHistory: [{ cardName: "A", n: n - 1 }] });
  fs.writeFileSync(path.join(repository, CANONICAL), child);
  return child;
}
const durable = (repository, bytes) => rewardsEvidenceHistoryWriteDurabilityErrors({ artifactPath: path.join(repository, CANONICAL),
  parentBytes: bytes, storePath: path.join(repository, STORE) });
const commitOn = (fixture, expectedHead, extra = {}) =>
  commitRewardsEvidenceWrite({ repository: fixture.repository, expectedHead, validate: ok, authorization: fixture.auth, ...extra });
const refusal = (fn) => { try { fn(); } catch (error) { return error.code; } return null; };
const refusalMessage = (fn) => { try { fn(); } catch (error) { return error.message; } return ""; };

const script = (fixture, expectedHead, exitAt = null) => `import { commitRewardsEvidenceWrite } from ${JSON.stringify(MODULE)};
  const result = commitRewardsEvidenceWrite({ repository: ${JSON.stringify(fixture.repository)}, expectedHead: ${JSON.stringify(expectedHead)},
    validate: () => [], authorization: { test: { root: ${JSON.stringify(fixture.root)} } }${exitAt ? `, faults: { exitAt: ${JSON.stringify(exitAt)} }` : ""} });
  process.stdout.write(JSON.stringify(result));`;
const inChild = (fixture, expectedHead, exitAt = null) =>
  spawnSync(process.execPath, ["--input-type=module", "-e", script(fixture, expectedHead, exitAt)], { encoding: "utf8" });

/** Start the commit in its own process group, wait for a hook's marker, SIGKILL the whole group. */
async function killDuringHook(fixture, expectedHead, marker) {
  const child = spawn(process.execPath, ["--input-type=module", "-e", script(fixture, expectedHead)], { detached: true, stdio: "ignore" });
  const exited = new Promise((resolve) => { child.on("exit", resolve); });
  for (let waited = 0; !fs.existsSync(marker) && waited < 20_000; waited += 50) await sleep(50);
  expect(fs.existsSync(marker)).toBe(true);
  process.kill(-child.pid, "SIGKILL");
  await exited;
  await sleep(200);
}

describe("rewards-evidence commit between runs: positive path", () => {
  it("P1: commits exactly the canonical file and its uncommitted history (mode 100644, trailers); D-1 then holds", () => {
    const fixture = makeRepository();
    const expectedHead = head(fixture.repository);
    const child = write(fixture.repository, 1);
    expect(durable(fixture.repository, child).length).toBeGreaterThan(0);
    const result = commitOn(fixture, expectedHead);
    expect(result.outcome).toBe("COMMITTED");
    expect(run(fixture.repository, "rev-parse", "HEAD^")).toBe(expectedHead);
    const raw = run(fixture.repository, "diff-tree", "-r", "--no-commit-id", "HEAD^", "HEAD").split("\n");
    expect(raw.every((line) => line.split(" ")[1] === "100644")).toBe(true);
    const changed = raw.map((line) => line.split("\t")[1]).sort();
    expect(changed).toEqual([...result.files].sort());
    expect(result.files[0]).toBe(CANONICAL);
    expect(changed.length).toBeGreaterThan(1);
    expect(changed.every((file) => REWARDS_EVIDENCE_COMMIT_ALLOWLIST.some((pattern) => pattern.test(file)))).toBe(true);
    expect(Buffer.from(execFileSync("git", ["show", "HEAD:" + CANONICAL], { cwd: fixture.repository })).equals(child)).toBe(true);
    expect(durable(fixture.repository, child)).toEqual([]);
    expect(indexDiff(fixture.repository)).toBe("");
    const body = run(fixture.repository, "log", "-1", "--format=%B");
    expect(body).toContain("Rewards-Evidence-Commit: 1");
    expect(body).toContain("Rewards-Evidence-Artifact: " + sha256(child));
    expect(body).toContain("Rewards-Evidence-Authorization: TEST");
  });

  it("P2: run → commit → run → commit; each write's D-1 precondition holds before it", () => {
    const fixture = makeRepository();
    const first = head(fixture.repository);
    for (let n = 1; n <= 3; n += 1) {
      expect(durable(fixture.repository, canonicalBytes(fixture.repository))).toEqual([]);
      const expectedHead = head(fixture.repository);
      const child = write(fixture.repository, n);
      expect(commitOn(fixture, expectedHead).outcome).toBe("COMMITTED");
      expect(durable(fixture.repository, child)).toEqual([]);
    }
    expect(since(fixture.repository, first)).toBe(3);
  });

  it("P3: unrelated modified and untracked files stay uncommitted and byte-identical; orphan store files are not committed", () => {
    const fixture = makeRepository();
    const expectedHead = head(fixture.repository);
    write(fixture.repository, 1);
    fs.writeFileSync(path.join(fixture.repository, "src/app.js"), "export const x = 2;\n");
    fs.writeFileSync(path.join(fixture.repository, "notes.txt"), "draft\n");
    const orphan = putRewardsEvidenceHistoryGeneration(path.join(fixture.repository, STORE), serialize({ schemaVersion: 1, label: "orphan", observations: [] }));
    expect(orphan.created).toBe(true);
    expect(commitOn(fixture, expectedHead).outcome).toBe("COMMITTED");
    const changed = run(fixture.repository, "diff-tree", "-r", "--name-only", "--no-commit-id", "HEAD^", "HEAD").split("\n");
    expect(changed).not.toContain("src/app.js");
    expect(changed).not.toContain("notes.txt");
    expect(changed).not.toContain(`${STORE}/${orphan.hash}.json`);
    expect(fs.readFileSync(path.join(fixture.repository, "src/app.js"), "utf8")).toBe("export const x = 2;\n");
    expect(fs.readFileSync(path.join(fixture.repository, "notes.txt"), "utf8")).toBe("draft\n");
    expect(run(fixture.repository, "ls-files", "--", `${STORE}/${orphan.hash}.json`)).toBe("");
    expect(run(fixture.repository, "diff", "--name-only")).toBe("src/app.js");
  });

  it("P4: hooks run and are never bypassed", () => {
    const fixture = makeRepository();
    const expectedHead = head(fixture.repository);
    write(fixture.repository, 1);
    const marker = path.join(fixture.root, "hook-ran");
    fs.writeFileSync(path.join(fixture.hooks, "pre-commit"), `#!/bin/sh\nprintf '%s' "$GIT_LITERAL_PATHSPECS" > ${JSON.stringify(marker)}\n`, { mode: 0o755 });
    expect(commitOn(fixture, expectedHead).outcome).toBe("COMMITTED");
    expect(fs.existsSync(marker)).toBe(true);
    // The hook sees git's ordinary pathspec behaviour (review r2 L-4).
    expect(fs.readFileSync(marker, "utf8")).toBe("");
  });

  it("P5: every git call goes through PATH (shim log): exactly one commit, the expected plumbing, nothing forbidden, the remote untouched", () => {
    const fixture = makeRepository();
    const bare = path.join(fixture.root, "remote.git");
    execFileSync("git", ["init", "-q", "--bare", bare]);
    run(fixture.repository, "remote", "add", "origin", bare);
    run(fixture.repository, "push", "-q", "origin", "main");
    const remoteBefore = run(bare, "rev-parse", "main");
    const expectedHead = head(fixture.repository);
    write(fixture.repository, 1);
    const shim = path.join(fixture.root, "shim");
    fs.mkdirSync(shim);
    const log = path.join(shim, "argv.log");
    const realGit = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
    fs.writeFileSync(path.join(shim, "git"), `#!/usr/bin/env node\nconst fs = require("node:fs"), cp = require("node:child_process");\nconst args = process.argv.slice(2);\nfs.appendFileSync(${JSON.stringify(log)}, JSON.stringify(args) + "\\n");\nconst result = cp.spawnSync(${JSON.stringify(realGit)}, args, { stdio: "inherit" });\nprocess.exit(result.status ?? 1);\n`, { mode: 0o755 });
    const savedPath = process.env.PATH;
    process.env.PATH = shim + path.delimiter + savedPath;
    let result;
    try { result = commitOn(fixture, expectedHead); } finally { process.env.PATH = savedPath; }
    expect(result.outcome).toBe("COMMITTED");
    expect(run(bare, "rev-parse", "main")).toBe(remoteBefore);
    const subcommand = (words) => {
      for (let index = 0; index < words.length; index += 1) {
        if (words[index] === "-C" || words[index] === "-c") { index += 1; continue; }
        if (!words[index].startsWith("-")) return words[index];
      }
      return "";
    };
    const invocations = fs.readFileSync(log, "utf8").trim().split("\n").map(line => JSON.parse(line));
    const names = invocations.map(subcommand);
    const allowed = new Set(["rev-parse", "ls-tree", "cat-file", "diff-index", "diff-tree", "rev-list", "log", "read-tree", "hash-object",
      "update-index", "commit", "show", "symbolic-ref", "ls-files"]);
    expect(names.filter((name) => !allowed.has(name))).toEqual([]);
    expect(names.filter((name) => name === "commit").length).toBe(1);
    for (const needed of ["read-tree", "hash-object", "update-index", "diff-tree"]) expect(names).toContain(needed);
    const commitLine = invocations.find((line) => subcommand(line) === "commit");
    expect(commitLine).toContain("--no-gpg-sign");
    for (const forbidden of ["--no-verify", "--amend", "-a", "--all", "-o", "--only", "-i", "--include"]) {
      expect(commitLine.map(argument => argument.split("=")[0])).not.toContain(forbidden);
    }
  });

  it("P6: a linked worktree commits in its own index; its merge marker (via --git-path) refuses", () => {
    const fixture = makeRepository();
    const worktree = path.join(fixture.root, "worktree");
    run(fixture.repository, "worktree", "add", "-q", "-b", "side", worktree);
    const worktreeFixture = { ...fixture, repository: worktree };
    const expectedHead = head(worktree);
    write(worktree, 1);
    const merge = path.resolve(worktree, run(worktree, "rev-parse", "--git-path", "MERGE_HEAD"));
    expect(merge).not.toBe(path.join(worktree, ".git/MERGE_HEAD"));
    fs.writeFileSync(merge, expectedHead + "\n");
    expect(refusal(() => commitOn(worktreeFixture, expectedHead))).toBe("REWARDS_EVIDENCE_COMMIT_OPERATION_IN_PROGRESS");
    fs.rmSync(merge);
    expect(commitOn(worktreeFixture, expectedHead).outcome).toBe("COMMITTED");
    expect(head(fixture.repository)).not.toBe(head(worktree));
    expect(indexDiff(worktree)).toBe("");
  });

  it("P7: an aborted run (parent put published, canonical file unchanged) is NOTHING_TO_COMMIT; the orphans stay untracked", () => {
    const fixture = makeRepository();
    const expectedHead = head(fixture.repository);
    putRewardsEvidenceHistoryGeneration(path.join(fixture.repository, STORE), canonicalBytes(fixture.repository));
    const before = state(fixture.repository);
    expect(commitOn(fixture, expectedHead).outcome).toBe("NOTHING_TO_COMMIT");
    expect(state(fixture.repository)).toEqual(before);
    expect(run(fixture.repository, "ls-files", "--", STORE)).toBe("");
  });
});

describe("rewards-evidence commit between runs: refusals (the checkout's index, refs and lock unchanged)", () => {
  it("N1: authorization — no recorded grant; TEST only inside its own temporary root, disjoint from this repository; checked before the lock", () => {
    expect(RECORDED_EVIDENCE_COMMIT_GRANTS).toEqual([]);
    expect(Object.isFrozen(RECORDED_EVIDENCE_COMMIT_GRANTS)).toBe(true);
    const fixture = makeRepository();
    const expectedHead = head(fixture.repository);
    write(fixture.repository, 1);
    const before = state(fixture.repository);
    const code = (extra) => refusal(() => commitRewardsEvidenceWrite({ repository: fixture.repository, expectedHead, validate: ok, ...extra }));
    expect(code({})).toBe("REWARDS_EVIDENCE_COMMIT_NOT_AUTHORIZED");
    expect(code({ validate: null })).toBe("REWARDS_EVIDENCE_COMMIT_NOT_AUTHORIZED");
    expect(code({ authorization: { test: true } })).toBe("REWARDS_EVIDENCE_COMMIT_NOT_AUTHORIZED");
    expect(code({ authorization: { test: { root: fixture.root, extra: 1 } } })).toBe("REWARDS_EVIDENCE_COMMIT_NOT_AUTHORIZED");
    expect(code({ authorization: { test: { root: tmp("s3hops-other-root-") } } })).toBe("REWARDS_EVIDENCE_COMMIT_NOT_AUTHORIZED");
    expect(state(fixture.repository)).toEqual(before);
    // This repository, under any TEST root.
    expect(refusal(() => commitRewardsEvidenceWrite({ repository: ROOT, expectedHead: head(ROOT), validate: ok, authorization: fixture.auth })))
      .toBe("REWARDS_EVIDENCE_COMMIT_NOT_AUTHORIZED");
    // TMPDIR pointed at an ancestor of this repository: the root overlaps it.
    const savedTmp = process.env.TMPDIR;
    const ancestor = path.dirname(fs.realpathSync(ROOT));
    process.env.TMPDIR = path.dirname(ancestor);
    try {
      expect(refusal(() => commitRewardsEvidenceWrite({ repository: ROOT, expectedHead: head(ROOT), validate: ok, authorization: { test: { root: ancestor } } })))
        .toBe("REWARDS_EVIDENCE_COMMIT_NOT_AUTHORIZED");
    } finally {
      if (savedTmp === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = savedTmp;
    }
    // A TEST root that contains this repository's top level AND its common directory, so only the
    // overlap rule can refuse (review r3 N-5; in a linked worktree the common-dir rule otherwise hides it).
    const own = { top: fs.realpathSync(run(ROOT, "rev-parse", "--show-toplevel")),
      common: fs.realpathSync(path.resolve(ROOT, run(ROOT, "rev-parse", "--git-common-dir"))) };
    let container = own.top;
    while (!(own.common === container || own.common.startsWith(container + path.sep))) {
      expect(path.dirname(container)).not.toBe(container);
      container = path.dirname(container);
    }
    process.env.TMPDIR = path.dirname(container);
    try {
      expect(refusalMessage(() => commitRewardsEvidenceWrite({ repository: ROOT, expectedHead: head(ROOT), validate: () => ["never reached"],
        authorization: { test: { root: container } } }))).toMatch(/^REWARDS_EVIDENCE_COMMIT_NOT_AUTHORIZED: TEST root overlaps this repository/u);
    } finally {
      if (savedTmp === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = savedTmp;
    }
    expect(fs.existsSync(path.join(ROOT, CANONICAL + ".lock"))).toBe(false);
    // A temporary linked worktree whose object store lies outside the authorized root.
    const outside = tmp("s3hops-outside-root-");
    const worktree = path.join(outside, "worktree");
    run(fixture.repository, "worktree", "add", "-q", "-b", "elsewhere", worktree);
    write(worktree, 1);
    expect(refusal(() => commitRewardsEvidenceWrite({ repository: worktree, expectedHead: head(worktree), validate: ok, authorization: { test: { root: outside } } })))
      .toBe("REWARDS_EVIDENCE_COMMIT_NOT_AUTHORIZED");
    expect(fs.existsSync(path.join(worktree, CANONICAL + ".lock"))).toBe(false);
    // TEST needs a validator.
    expect(refusal(() => commitRewardsEvidenceWrite({ repository: fixture.repository, expectedHead, validate: null, authorization: fixture.auth })))
      .toBe("REWARDS_EVIDENCE_COMMIT_UNQUALIFIED");
  });

  it("N1b: a grant counts only in its exact shape, on its branch, inside its window", () => {
    const grant = { grantId: "pq-e-test-20261001", decision: "PQ-e", branch: "refs/heads/main", effectiveFrom: "2026-10-01T00:00:00.000Z",
      expiresAt: "2026-10-04T00:00:00.000Z", maxCommits: 3 };
    const at = new Date("2026-10-02T00:00:00Z");
    expect(evidenceCommitGrantInForce([], at)).toBeNull();
    expect(evidenceCommitGrantInForce([grant], at)).toBe(grant);
    expect(evidenceCommitGrantInForce([grant], new Date("2026-09-30T23:59:59Z"))).toBeNull();
    expect(evidenceCommitGrantInForce([grant], new Date("2026-10-04T00:00:00Z"))).toBeNull();
    for (const bad of [{ decision: "D-C7-3" }, { unattended: true }, { expiresAt: grant.effectiveFrom }, { expiresAt: "2026-10-04T00:00:00.001Z" },
      { branch: "main" }, { branch: "HEAD" },
      { maxCommits: 0 }, { maxCommits: 11 }, { maxCommits: 2.5 }, { grantId: "x" }]) {
      expect(evidenceCommitGrantInForce([{ ...grant, ...bad }], at)).toBeNull();
    }
    const { maxCommits: _omitted, ...withoutScope } = grant;
    expect(evidenceCommitGrantInForce([withoutScope], at)).toBeNull();
  });

  it("N1c: the TEST root must lie inside the temporary directory (TMPDIR is trusted: recorded residual)", () => {
    const outer = tmp("s3hops-tmpdir-");
    const inner = path.join(outer, "inner");
    fs.mkdirSync(inner);
    const root = path.join(outer, "r");
    const repository = path.join(root, "repo");
    fs.mkdirSync(path.join(repository, "catalog/evidence"), { recursive: true });
    run(repository, "init", "-q", "-b", "main");
    configure(repository, path.join(root, "hooks"));
    fs.writeFileSync(path.join(repository, CANONICAL), serialize({ schemaVersion: 1, observations: [] }));
    run(repository, "add", "-A");
    run(repository, "commit", "-q", "-m", "init");
    const expectedHead = head(repository);
    write(repository, 1);
    const savedTmp = process.env.TMPDIR;
    process.env.TMPDIR = inner;
    try {
      expect(refusalMessage(() => commitRewardsEvidenceWrite({ repository, expectedHead, validate: ok, authorization: { test: { root } } })))
        .toMatch(/^REWARDS_EVIDENCE_COMMIT_NOT_AUTHORIZED: TEST root must be inside the temporary directory/u);
      process.env.TMPDIR = root;
      expect(refusalMessage(() => commitRewardsEvidenceWrite({ repository, expectedHead, validate: ok, authorization: { test: { root } } })))
        .toMatch(/^REWARDS_EVIDENCE_COMMIT_NOT_AUTHORIZED: TEST root must be inside the temporary directory/u);
    } finally {
      if (savedTmp === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = savedTmp;
    }
  });

  it("N1d (review r2 M-4): grant uses are counted by the tool's own line scan, even when a hook appends a paragraph", () => {
    const fixture = makeRepository();
    const grantId = "pq-e-test-20261001";
    for (const n of [1, 2]) {
      fs.writeFileSync(path.join(fixture.repository, `n${n}.txt`), String(n));
      run(fixture.repository, "add", "-A");
      run(fixture.repository, "commit", "-q", "--cleanup=verbatim", "-m",
        `evidence ${n}\n\nRewards-Evidence-Commit: 1\nRewards-Evidence-Authorization: ${grantId}\n\nAppended by a commit-msg hook.`);
    }
    expect(evidenceCommitGrantUses(fixture.repository, grantId)).toBe(2);
    expect(evidenceCommitGrantUses(fixture.repository, grantId + "-other")).toBe(0);
  });

  it("N2: the evidence lock held by a live owner refuses before any git write", () => {
    const fixture = makeRepository();
    const expectedHead = head(fixture.repository);
    write(fixture.repository, 1);
    const release = acquireExclusiveEvidenceLock(path.join(fixture.repository, CANONICAL + ".lock"));
    const before = state(fixture.repository);
    try {
      expect(refusal(() => commitOn(fixture, expectedHead))).toBe("REWARDS_EVIDENCE_COMMIT_OWNERSHIP_CONFLICT");
      expect(state(fixture.repository)).toEqual(before);
    } finally { release(); }
  });

  it("N3: HEAD moved (expected HEAD captured before the write): an unrelated commit, a spoofed trailer commit, a partial evidence commit", () => {
    const fixture = makeRepository();
    const expectedHead = head(fixture.repository);
    write(fixture.repository, 1);
    fs.writeFileSync(path.join(fixture.repository, "src/app.js"), "export const x = 4;\n");
    run(fixture.repository, "commit", "-q", "-am", "unrelated");
    expect(refusal(() => commitOn(fixture, expectedHead))).toBe("REWARDS_EVIDENCE_COMMIT_UNEXPECTED_HEAD");

    const spoof = makeRepository();
    const spoofBase = head(spoof.repository);
    const child = write(spoof.repository, 1);
    fs.writeFileSync(path.join(spoof.repository, "src/app.js"), "export const x = 5;\n");
    run(spoof.repository, "add", "-A");
    run(spoof.repository, "commit", "-q", "-m", `spoof\n\nRewards-Evidence-Commit: 1\nRewards-Evidence-Artifact: ${sha256(child)}`);
    expect(refusal(() => commitOn(spoof, spoofBase))).toBe("REWARDS_EVIDENCE_COMMIT_UNEXPECTED_HEAD");

    // Trailers and the canonical blob right, but the history files missing: not this write's commit.
    const partial = makeRepository();
    const partialBase = head(partial.repository);
    const partialChild = write(partial.repository, 1);
    run(partial.repository, "add", CANONICAL);
    run(partial.repository, "commit", "-q", "-m", `partial\n\nRewards-Evidence-Commit: 1\nRewards-Evidence-Artifact: ${sha256(partialChild)}`);
    expect(refusal(() => commitOn(partial, partialBase))).toBe("REWARDS_EVIDENCE_COMMIT_UNEXPECTED_HEAD");
    // With the new HEAD: the canonical file is committed but its history is not.
    expect(refusal(() => commitOn(partial, head(partial.repository)))).toBe("REWARDS_EVIDENCE_COMMIT_PARTIAL_COMMIT_AT_HEAD");
  });

  it("N3b: the exact plan with every trailer well-formed and git-parsed, but another Artifact value, is not this write's commit", () => {
    const fixture = makeRepository();
    const expectedHead = head(fixture.repository);
    const child = write(fixture.repository, 1);
    expect(commitOn(fixture, expectedHead).outcome).toBe("COMMITTED");
    const message = run(fixture.repository, "log", "-1", "--format=%B");
    const forged = message.replace(`Rewards-Evidence-Artifact: ${sha256(child)}`, `Rewards-Evidence-Artifact: ${"0".repeat(64)}`);
    expect(forged).not.toBe(message);
    run(fixture.repository, "commit", "-q", "--amend", "--no-verify", "-m", forged);
    expect(run(fixture.repository, "log", "-1", "--format=%(trailers:key=Rewards-Evidence-Artifact,valueonly=true)")).toBe("0".repeat(64));
    expect(refusal(() => commitOn(fixture, expectedHead))).toBe("REWARDS_EVIDENCE_COMMIT_UNEXPECTED_HEAD");
    expect(since(fixture.repository, expectedHead)).toBe(1);
  });

  it("N4: a foreign staged change, or a staged evidence path, refuses and the index file is byte-identical", () => {
    const fixture = makeRepository();
    const expectedHead = head(fixture.repository);
    write(fixture.repository, 1);
    fs.writeFileSync(path.join(fixture.repository, "src/app.js"), "export const x = 6;\n");
    run(fixture.repository, "add", "src/app.js");
    const before = state(fixture.repository);
    expect(refusal(() => commitOn(fixture, expectedHead))).toBe("REWARDS_EVIDENCE_COMMIT_FOREIGN_STAGED_CHANGES");
    expect(state(fixture.repository)).toEqual(before);

    const second = makeRepository();
    const secondHead = head(second.repository);
    write(second.repository, 1);
    run(second.repository, "add", CANONICAL);
    const secondBefore = state(second.repository);
    expect(refusal(() => commitOn(second, secondHead))).toBe("REWARDS_EVIDENCE_COMMIT_FOREIGN_STAGED_CHANGES");
    expect(state(second.repository)).toEqual(secondBefore);
  });

  it("N3c (review r3 N-3): a partial commit at HEAD masked by a replace ref is still PARTIAL_COMMIT_AT_HEAD; the variable is restored", () => {
    const fixture = makeRepository();
    write(fixture.repository, 1);
    const files = run(fixture.repository, "ls-files", "-o", "--exclude-standard", "--", STORE).split("\n").filter(Boolean);
    const entry = files.find((relative) => relative.includes("/entries/"));
    expect(entry).toBeTruthy();
    run(fixture.repository, "add", "--", CANONICAL, ...files.filter((relative) => relative !== entry));
    run(fixture.repository, "commit", "-q", "--no-verify", "-m", "partial (manual)");
    const partial = head(fixture.repository);
    const fakeIndex = path.join(fixture.root, "fake-index");
    const inFake = { cwd: fixture.repository, encoding: "utf8", env: { ...process.env, GIT_INDEX_FILE: fakeIndex } };
    execFileSync("git", ["read-tree", partial], inFake);
    execFileSync("git", ["add", "--", entry], inFake);
    const tree = execFileSync("git", ["write-tree"], inFake).trim();
    const fake = execFileSync("git", ["commit-tree", tree, "-p", `${partial}~1`, "-m", "partial (manual)"], { cwd: fixture.repository, encoding: "utf8" }).trim();
    run(fixture.repository, "replace", partial, fake);
    expect(run(fixture.repository, "ls-tree", "-r", "--name-only", "HEAD", "--", entry)).toBe(entry);
    const had = Object.hasOwn(process.env, "GIT_NO_REPLACE_OBJECTS");
    expect(refusal(() => commitOn(fixture, partial))).toBe("REWARDS_EVIDENCE_COMMIT_PARTIAL_COMMIT_AT_HEAD");
    expect(Object.hasOwn(process.env, "GIT_NO_REPLACE_OBJECTS")).toBe(had);
  });

  it("N5: a hook that stages a foreign file: POSTCONDITION_FAILED naming it (never success, never repaired)", () => {
    const fixture = makeRepository();
    const expectedHead = head(fixture.repository);
    write(fixture.repository, 1);
    fs.writeFileSync(path.join(fixture.repository, "src/app.js"), "export const x = 3;\n");
    fs.writeFileSync(path.join(fixture.hooks, "pre-commit"), "#!/bin/sh\ngit add src/app.js\n", { mode: 0o755 });
    const message = refusalMessage(() => commitOn(fixture, expectedHead));
    expect(message).toMatch(/^REWARDS_EVIDENCE_COMMIT_POSTCONDITION_FAILED/u);
    expect(message).toContain("src/app.js");
    // Review r2 M-2: the tool's own planned paths are back in step with HEAD; only the foreign path is named as stale.
    expect(indexDiff(fixture.repository)).toBe("src/app.js");
    expect(message).toContain("git restore --staged -- catalog/evidence");
  });

  it("N5b: a commit-msg hook that appends a paragraph (git no longer parses the trailers): POSTCONDITION_FAILED; evidence paths refreshed", () => {
    const fixture = makeRepository();
    const expectedHead = head(fixture.repository);
    write(fixture.repository, 1);
    fs.writeFileSync(path.join(fixture.hooks, "commit-msg"), "#!/bin/sh\nprintf '\\nAppended by a hook.\\n' >> \"$1\"\n", { mode: 0o755 });
    expect(refusal(() => commitOn(fixture, expectedHead))).toBe("REWARDS_EVIDENCE_COMMIT_POSTCONDITION_FAILED");
    expect(since(fixture.repository, expectedHead)).toBe(1);
    expect(indexDiff(fixture.repository)).toBe("");
    // Review r3 N-1: the refused commit is not recognised on retry either.
    fs.rmSync(path.join(fixture.hooks, "commit-msg"));
    expect(refusal(() => commitOn(fixture, expectedHead))).toBe("REWARDS_EVIDENCE_COMMIT_UNEXPECTED_HEAD");
    expect(since(fixture.repository, expectedHead)).toBe(1);
  });

  it("N5c (review r3 N-2): a hook that commits a planned path executable: that index entry is not written unlike HEAD; named stale", () => {
    const fixture = makeRepository();
    const expectedHead = head(fixture.repository);
    write(fixture.repository, 1);
    const entryAt = (rev) => run(fixture.repository, "ls-tree", rev, "--", CANONICAL).split("\t")[0].replace(" blob ", " ");
    const before = entryAt(expectedHead);
    fs.writeFileSync(path.join(fixture.hooks, "pre-commit"), `#!/bin/sh\ngit update-index --chmod=+x ${CANONICAL}\n`, { mode: 0o755 });
    const message = refusalMessage(() => commitOn(fixture, expectedHead));
    expect(message).toMatch(/^REWARDS_EVIDENCE_COMMIT_POSTCONDITION_FAILED/u);
    expect(since(fixture.repository, expectedHead)).toBe(1);
    expect(entryAt("HEAD")).toMatch(/^100755 /u);
    // The checkout index keeps expectedHead's entry for that path (never the planned blob as 100644 against HEAD's 100755);
    // the history paths, committed as planned, are refreshed; only the canonical path is named.
    expect(run(fixture.repository, "ls-files", "-s", "--", CANONICAL).replace(/ 0\t.*$/u, "")).toBe(before);
    expect(indexDiff(fixture.repository)).toBe(CANONICAL);
    expect(message).toContain(CANONICAL);
    fs.rmSync(path.join(fixture.hooks, "pre-commit"));
    expect(refusal(() => commitOn(fixture, expectedHead))).toBe("REWARDS_EVIDENCE_COMMIT_UNEXPECTED_HEAD");
    // Review r5: the new-HEAD retry does not write the entry either (the leftover refresh is mode-aware); it names the path.
    const retry = refusalMessage(() => commitOn(fixture, head(fixture.repository)));
    expect(retry).toMatch(/^REWARDS_EVIDENCE_COMMIT_POSTCONDITION_FAILED: not a regular file at /u);
    expect(retry).toContain("git restore --staged -- catalog/evidence");
    expect(run(fixture.repository, "ls-files", "-s", "--", CANONICAL).replace(/ 0\t.*$/u, "")).toBe(before);
    expect(fs.existsSync(path.join(fixture.repository, CANONICAL + ".lock"))).toBe(false);
  });

  it("N5d (review r5 C-2): a commit-msg hook that rewrites only the Authorization value: refused, and never recognised on retry", () => {
    const fixture = makeRepository();
    const expectedHead = head(fixture.repository);
    write(fixture.repository, 1);
    fs.writeFileSync(path.join(fixture.hooks, "commit-msg"),
      "#!/bin/sh\nsed -i.bak 's/^Rewards-Evidence-Authorization: .*/Rewards-Evidence-Authorization: forged-value/' \"$1\"; rm -f \"$1.bak\"\n", { mode: 0o755 });
    expect(refusal(() => commitOn(fixture, expectedHead))).toBe("REWARDS_EVIDENCE_COMMIT_POSTCONDITION_FAILED");
    expect(run(fixture.repository, "log", "-1", "--format=%(trailers:key=Rewards-Evidence-Authorization,valueonly=true)")).toBe("forged-value");
    fs.rmSync(path.join(fixture.hooks, "commit-msg"));
    expect(refusal(() => commitOn(fixture, expectedHead))).toBe("REWARDS_EVIDENCE_COMMIT_UNEXPECTED_HEAD");
    expect(since(fixture.repository, expectedHead)).toBe(1);
  });

  it("N6: a hook that makes its own commit: COMMIT_FAILED; the retry does not recognise it; no duplicate", () => {
    const fixture = makeRepository();
    const expectedHead = head(fixture.repository);
    write(fixture.repository, 1);
    fs.writeFileSync(path.join(fixture.hooks, "pre-commit"), "#!/bin/sh\ngit commit -q --no-verify -m hijack\n", { mode: 0o755 });
    expect(refusal(() => commitOn(fixture, expectedHead))).toBe("REWARDS_EVIDENCE_COMMIT_COMMIT_FAILED");
    expect(since(fixture.repository, expectedHead)).toBe(1);
    expect(run(fixture.repository, "log", "-1", "--format=%s")).toBe("hijack");
    // Review r2 M-2: the checkout's index is not left holding a revert of the evidence paths.
    expect(indexDiff(fixture.repository)).toBe("");
    fs.rmSync(path.join(fixture.hooks, "pre-commit"));
    expect(refusal(() => commitOn(fixture, expectedHead))).toBe("REWARDS_EVIDENCE_COMMIT_UNEXPECTED_HEAD");
    expect(since(fixture.repository, expectedHead)).toBe(1);
  });

  it("N7: a hook that refuses: HOOK_REFUSED, HEAD unchanged, the index file byte-identical; the retry commits once", () => {
    const fixture = makeRepository();
    const expectedHead = head(fixture.repository);
    write(fixture.repository, 1);
    fs.writeFileSync(path.join(fixture.hooks, "pre-commit"), "#!/bin/sh\necho refused-by-hook >&2\nexit 1\n", { mode: 0o755 });
    const before = state(fixture.repository);
    expect(refusal(() => commitOn(fixture, expectedHead))).toBe("REWARDS_EVIDENCE_COMMIT_HOOK_REFUSED");
    expect(state(fixture.repository)).toEqual(before);
    fs.rmSync(path.join(fixture.hooks, "pre-commit"));
    expect(commitOn(fixture, expectedHead).outcome).toBe("COMMITTED");
    expect(since(fixture.repository, expectedHead)).toBe(1);
  });

  it("N8: an unqualified output refuses (TEST validator verdict required)", () => {
    const fixture = makeRepository();
    const expectedHead = head(fixture.repository);
    write(fixture.repository, 1);
    const before = state(fixture.repository);
    expect(refusal(() => commitOn(fixture, expectedHead, { validate: () => ["structural: something"] }))).toBe("REWARDS_EVIDENCE_COMMIT_UNQUALIFIED");
    expect(refusal(() => commitOn(fixture, expectedHead, { validate: () => undefined }))).toBe("REWARDS_EVIDENCE_COMMIT_UNQUALIFIED");
    expect(state(fixture.repository)).toEqual(before);
  });

  it("N9: not exactly one write on HEAD's canonical blob (two writes without a commit; a hand edit) refuses", () => {
    const fixture = makeRepository();
    const expectedHead = head(fixture.repository);
    const first = write(fixture.repository, 1);
    write(fixture.repository, 2, first);
    const before = state(fixture.repository);
    expect(refusal(() => commitOn(fixture, expectedHead))).toBe("REWARDS_EVIDENCE_COMMIT_NOT_A_CHILD_OF_HEAD");
    fs.writeFileSync(path.join(fixture.repository, CANONICAL), serialize({ schemaVersion: 1, label: "hand edit", observations: [] }));
    expect(refusal(() => commitOn(fixture, expectedHead))).toBe("REWARDS_EVIDENCE_COMMIT_NOT_A_CHILD_OF_HEAD");
    expect(state(fixture.repository)).toEqual(before);
  });

  it("N9b: a child of a different parent of the same byte length as HEAD's canonical blob refuses (hash, not length)", () => {
    const fixture = makeRepository();
    const expectedHead = head(fixture.repository);
    const headBytes = canonicalBytes(fixture.repository);
    const impostor = Buffer.from(headBytes.toString("utf8").replace('"root"', '"ROOT"'));
    expect(impostor.length).toBe(headBytes.length);
    expect(impostor.equals(headBytes)).toBe(false);
    write(fixture.repository, 1, impostor);
    const before = state(fixture.repository);
    expect(refusal(() => commitOn(fixture, expectedHead))).toBe("REWARDS_EVIDENCE_COMMIT_NOT_A_CHILD_OF_HEAD");
    expect(state(fixture.repository)).toEqual(before);
  });

  it("N10: committed history is immutable — a closure file committed with other bytes refuses", () => {
    const fixture = makeRepository();
    write(fixture.repository, 1);
    const entries = fs.readdirSync(path.join(fixture.repository, STORE, "entries"));
    const victim = path.join(STORE, "entries", entries[0]);
    const good = fs.readFileSync(path.join(fixture.repository, victim));
    fs.writeFileSync(path.join(fixture.repository, victim), "{}");
    run(fixture.repository, "add", victim);
    run(fixture.repository, "commit", "-q", "-m", "a wrong blob under a content address");
    fs.writeFileSync(path.join(fixture.repository, victim), good);
    expect(refusal(() => commitOn(fixture, head(fixture.repository)))).toBe("REWARDS_EVIDENCE_COMMIT_HISTORY_CONFLICT");
  });

  it("N11: a lost closure file refuses naming it; recovery from HEAD restores it; the retry commits the same plan", () => {
    const fixture = makeRepository();
    const expectedHead = head(fixture.repository);
    const child = write(fixture.repository, 1);
    const planned = planRewardsEvidenceCommit({ repository: fixture.repository, validate: ok }).files;
    const manifests = fs.readdirSync(path.join(fixture.repository, STORE)).filter((name) => name.endsWith(".json"));
    fs.rmSync(path.join(fixture.repository, STORE, manifests[0]));
    const message = refusalMessage(() => commitOn(fixture, expectedHead));
    expect(message).toMatch(/^REWARDS_EVIDENCE_COMMIT_HISTORY_UNAVAILABLE/u);
    expect(message).toContain(manifests[0].replace(/\.json$/u, ""));
    const recovered = recoverRewardsEvidenceHistory({ artifactBytes: child, artifactPath: path.join(fixture.repository, CANONICAL), storePath: path.join(fixture.repository, STORE) });
    expect(recovered.error).toBeNull();
    const result = commitOn(fixture, expectedHead);
    expect(result.outcome).toBe("COMMITTED");
    expect(result.files).toEqual(planned);
  });

  it("N12: operation markers, a stale index.lock, a symlinked / missing / unparseable / executable canonical file, skip-worktree, no expected HEAD", () => {
    const fixture = makeRepository();
    const expectedHead = head(fixture.repository);
    write(fixture.repository, 1);
    const code = () => refusal(() => commitOn(fixture, expectedHead));
    for (const marker of ["MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD", "REBASE_HEAD", "index.lock"]) {
      const file = path.resolve(fixture.repository, run(fixture.repository, "rev-parse", "--git-path", marker));
      fs.writeFileSync(file, expectedHead + "\n");
      expect(code()).toBe("REWARDS_EVIDENCE_COMMIT_OPERATION_IN_PROGRESS");
      fs.rmSync(file);
    }
    expect(refusal(() => commitRewardsEvidenceWrite({ repository: fixture.repository, validate: ok, authorization: fixture.auth })))
      .toBe("REWARDS_EVIDENCE_COMMIT_EXPECTED_HEAD_REQUIRED");
    const canonical = path.join(fixture.repository, CANONICAL);
    const saved = fs.readFileSync(canonical);
    fs.chmodSync(canonical, 0o755);
    expect(code()).toBe("REWARDS_EVIDENCE_COMMIT_FILE_INVALID");
    fs.chmodSync(canonical, 0o644);
    fs.writeFileSync(canonical, "{ not json");
    expect(code()).toBe("REWARDS_EVIDENCE_COMMIT_FILE_INVALID");
    fs.rmSync(canonical);
    expect(code()).toBe("REWARDS_EVIDENCE_COMMIT_FILE_INVALID");
    const real = path.join(fixture.root, "real.json");
    fs.writeFileSync(real, saved);
    fs.symlinkSync(real, canonical);
    expect(code()).toBe("REWARDS_EVIDENCE_COMMIT_FILE_INVALID");
    fs.rmSync(canonical);
    fs.writeFileSync(canonical, saved);
    run(fixture.repository, "update-index", "--skip-worktree", CANONICAL);
    expect(code()).toBe("REWARDS_EVIDENCE_COMMIT_FILE_INVALID");
    run(fixture.repository, "update-index", "--no-skip-worktree", CANONICAL);
    expect(commitOn(fixture, expectedHead).outcome).toBe("COMMITTED");
  });

  it("N13: inherited GIT_DIR / GIT_INDEX_FILE / GIT_CONFIG_* are ignored during the call and restored after", () => {
    const fixture = makeRepository();
    const decoy = makeRepository();
    const decoyBefore = state(decoy.repository);
    const expectedHead = head(fixture.repository);
    write(fixture.repository, 1);
    const marker = path.join(fixture.root, "hook-ran");
    fs.writeFileSync(path.join(fixture.hooks, "pre-commit"), `#!/bin/sh\ntouch ${JSON.stringify(marker)}\n`, { mode: 0o755 });
    const saved = { ...process.env };
    Object.assign(process.env, { GIT_DIR: path.join(decoy.repository, ".git"), GIT_INDEX_FILE: path.join(decoy.root, "bogus-index"),
      GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "core.hooksPath", GIT_CONFIG_VALUE_0: "/dev/null" });
    let result;
    try {
      result = commitOn(fixture, expectedHead);
      expect(process.env.GIT_DIR).toBe(path.join(decoy.repository, ".git"));
      expect(process.env.GIT_CONFIG_KEY_0).toBe("core.hooksPath");
    } finally {
      for (const key of ["GIT_DIR", "GIT_INDEX_FILE", "GIT_CONFIG_COUNT", "GIT_CONFIG_KEY_0", "GIT_CONFIG_VALUE_0"]) {
        if (saved[key] === undefined) delete process.env[key]; else process.env[key] = saved[key];
      }
    }
    expect(result.outcome).toBe("COMMITTED");
    expect(fs.existsSync(marker)).toBe(true); // the injected hooksPath override did not bypass the hook
    expect(since(fixture.repository, expectedHead)).toBe(1);
    expect(state(decoy.repository)).toEqual(decoyBefore);
  });
});

describe("rewards-evidence commit between runs: interruption (real kills) and retry (no duplicate)", () => {
  it("R1: the process ends just before the commit — nothing committed, index untouched; a fresh-process retry commits once", () => {
    const fixture = makeRepository();
    const expectedHead = head(fixture.repository);
    write(fixture.repository, 1);
    const before = state(fixture.repository);
    expect(inChild(fixture, expectedHead, "beforeCommit").status).toBe(137);
    expect({ ...state(fixture.repository), lock: false }).toEqual({ ...before, lock: false });
    const retry = inChild(fixture, expectedHead);
    expect(JSON.parse(retry.stdout).outcome).toBe("COMMITTED");
    expect(since(fixture.repository, expectedHead)).toBe(1);
  });

  it("R2: SIGKILL of the whole process group during the pre-commit hook — no commit; the fresh-process retry commits once", async () => {
    const fixture = makeRepository();
    const expectedHead = head(fixture.repository);
    write(fixture.repository, 1);
    const before = state(fixture.repository);
    const marker = path.join(fixture.root, "in-hook");
    fs.writeFileSync(path.join(fixture.hooks, "pre-commit"), `#!/bin/sh\ntouch ${JSON.stringify(marker)}\nsleep 30\n`, { mode: 0o755 });
    await killDuringHook(fixture, expectedHead, marker);
    expect(head(fixture.repository)).toBe(expectedHead);
    expect({ ...state(fixture.repository), lock: false }).toEqual({ ...before, lock: false });
    fs.rmSync(path.join(fixture.hooks, "pre-commit"));
    expect(JSON.parse(inChild(fixture, expectedHead).stdout).outcome).toBe("COMMITTED");
    expect(since(fixture.repository, expectedHead)).toBe(1);
  }, 60_000);

  it("R3: SIGKILL after the ref moved (during post-commit) — the retry reports ALREADY_COMMITTED, refreshes the index, commits nothing", async () => {
    const fixture = makeRepository();
    const expectedHead = head(fixture.repository);
    const child = write(fixture.repository, 1);
    const marker = path.join(fixture.root, "in-post-commit");
    fs.writeFileSync(path.join(fixture.hooks, "post-commit"), `#!/bin/sh\ntouch ${JSON.stringify(marker)}\nsleep 30\n`, { mode: 0o755 });
    await killDuringHook(fixture, expectedHead, marker);
    fs.rmSync(path.join(fixture.hooks, "post-commit"));
    expect(since(fixture.repository, expectedHead)).toBe(1);
    expect(indexDiff(fixture.repository)).not.toBe(""); // the checkout's index was never refreshed
    const retry = JSON.parse(inChild(fixture, expectedHead).stdout);
    expect(retry.outcome).toBe("ALREADY_COMMITTED");
    expect(since(fixture.repository, expectedHead)).toBe(1);
    expect(indexDiff(fixture.repository)).toBe("");
    expect(durable(fixture.repository, child)).toEqual([]);
    expect(JSON.parse(inChild(fixture, head(fixture.repository)).stdout).outcome).toBe("NOTHING_TO_COMMIT");
    // Recognition re-runs the validator.
    expect(refusal(() => commitOn(fixture, expectedHead, { validate: () => ["no"] }))).toBe("REWARDS_EVIDENCE_COMMIT_UNQUALIFIED");
  }, 60_000);

  it("R3b (review r2 L-3): a retry after the ref moved ignores an unrelated staged path, leaving it staged", () => {
    const fixture = makeRepository();
    const expectedHead = head(fixture.repository);
    write(fixture.repository, 1);
    expect(inChild(fixture, expectedHead, "afterCommit").status).toBe(137);
    fs.writeFileSync(path.join(fixture.repository, "src/app.js"), "export const x = 9;\n");
    run(fixture.repository, "add", "src/app.js");
    expect(commitOn(fixture, expectedHead).outcome).toBe("ALREADY_COMMITTED");
    expect(indexDiff(fixture.repository)).toBe("src/app.js");
    expect(since(fixture.repository, expectedHead)).toBe(1);
  });

  it("R4: after success — the same expected HEAD reports ALREADY_COMMITTED; the new HEAD NOTHING_TO_COMMIT; the plan is read-only", () => {
    const fixture = makeRepository();
    const expectedHead = head(fixture.repository);
    write(fixture.repository, 1);
    const plan = planRewardsEvidenceCommit({ repository: fixture.repository, validate: ok });
    expect(plan.outcome).toBe("WOULD_COMMIT");
    expect(plan.files[0]).toBe(CANONICAL);
    const result = commitOn(fixture, expectedHead);
    expect(result.files).toEqual(plan.files);
    expect(commitOn(fixture, expectedHead).outcome).toBe("ALREADY_COMMITTED");
    const before = state(fixture.repository);
    expect(commitOn(fixture, head(fixture.repository)).outcome).toBe("NOTHING_TO_COMMIT");
    expect(planRewardsEvidenceCommit({ repository: fixture.repository, validate: ok }).outcome).toBe("NOTHING_TO_COMMIT");
    expect(state(fixture.repository)).toEqual(before);
    expect(since(fixture.repository, expectedHead)).toBe(1);
  });
});

describe("rewards-evidence commit: the production binding on a real TEST lineage", () => {
  let lineage;
  beforeAll(() => {
    // An authentic historical v5 input pair in an owned temporary LEGACY_ROOT,
    // followed by one new accounted TEST write. This never extends the retained
    // production v6 lineage under the patched parser dependency closure.
    const root = tmp("s3hops-binding-");
    const repository = path.join(root, "repo");
    for (const relative of ["catalog/surface-contract.json"]) {
      fs.mkdirSync(path.dirname(path.join(repository, relative)), { recursive: true });
      fs.copyFileSync(path.join(ROOT, relative), path.join(repository, relative));
    }
    const historical = historicalV5PromotionFixture();
    for (const [relative, bytes] of [[CANONICAL, historical.parentBytes], ["public/data/catalog.json", historical.catalogBytes]]) {
      fs.mkdirSync(path.dirname(path.join(repository, relative)), { recursive: true });
      fs.writeFileSync(path.join(repository, relative), bytes);
    }
    run(repository, "init", "-q", "-b", "main");
    configure(repository, path.join(root, "hooks"));
    run(repository, "add", "-A");
    run(repository, "commit", "-q", "-m", "LEGACY_ROOT");
    const canonical = path.join(repository, CANONICAL);
    const ledger = path.join(root, "ledger.jsonl");
    const result = spawnSync(process.execPath, [DRIVER, JSON.stringify({ mode: "run", parent: canonical, out: canonical, ledger,
      store: path.join(repository, STORE), label: "s3hops-binding", cards: ["PayPal Cashback Mastercard"], maxStarts: 5,
      catalog: path.join(repository, "public/data/catalog.json"), catalogs: [], behaviours: {} })], { encoding: "utf8" });
    expect(result.status, result.stderr.slice(-1500)).toBe(0);
    lineage = { root, repository, ledger, bytes: fs.readFileSync(canonical) };
  }, 120_000);

  it("B1: the lineage is valid under its TEST ledger, and the production binding refuses it (TEST evidence; no ledger)", () => {
    const catalogBytes = fs.readFileSync(path.join(lineage.repository, "public/data/catalog.json"));
    const underTest = validateRewardsEvidenceArtifact(JSON.parse(lineage.bytes.toString("utf8")), JSON.parse(catalogBytes.toString("utf8")), {
      freshnessSlaDays: 1, currentCatalogBytes: catalogBytes, historyStorePaths: [path.join(lineage.repository, STORE)],
      acquisitionLedger: { path: lineage.ledger }, acceptTestAcquisition: true, requireAcquisitionLedgerVerification: true });
    expect(underTest.structuralErrors).toEqual([]);
    expect(underTest.acquisitionTest).toBe(true);
    const production = productionEvidenceValidator(lineage.repository)(lineage.bytes);
    expect(production.length).toBeGreaterThan(0);
    expect(production).toContain("ACQUISITION_TEST_EVIDENCE");
    // On the matching catalog, the target-context checks do not fire (so B2's refusal is discriminating).
    expect(production).not.toContain("TARGET_CONTEXT_NOT_HEAD_CATALOG");
    expect(production).not.toContain("TARGET_CONTEXT_NOT_VERIFIED");
    const noLedger = productionEvidenceValidator(lineage.repository, { ledgerPath: path.join(lineage.root, "absent.jsonl") })(lineage.bytes);
    expect(noLedger).toContain("ACQUISITION_LEDGER_NOT_VERIFIED");
  });

  it("B2: the production binding judges against HEAD's catalog: a changed committed catalog is refused as not the target context", () => {
    const catalogPath = path.join(lineage.repository, "public/data/catalog.json");
    const saved = fs.readFileSync(catalogPath);
    const before = run(lineage.repository, "rev-parse", "HEAD");
    fs.appendFileSync(catalogPath, "\n");
    run(lineage.repository, "commit", "-q", "-m", "catalog bytes changed", "--", "public/data/catalog.json");
    try {
      expect(productionEvidenceValidator(lineage.repository)(lineage.bytes)).toContain("TARGET_CONTEXT_NOT_HEAD_CATALOG");
    } finally {
      fs.writeFileSync(catalogPath, saved);
      run(lineage.repository, "commit", "-q", "-m", "catalog restored", "--", "public/data/catalog.json");
      expect(run(lineage.repository, "rev-parse", "HEAD")).not.toBe(before);
    }
  });

  it("B3: a TEST-authorized commit judged by the production binding is refused, not committed", () => {
    const expectedHead = run(lineage.repository, "rev-parse", "HEAD");
    const before = state(lineage.repository);
    expect(refusal(() => commitRewardsEvidenceWrite({ repository: lineage.repository, expectedHead,
      validate: productionEvidenceValidator(lineage.repository), authorization: { test: { root: lineage.root } } }))).toBe("REWARDS_EVIDENCE_COMMIT_UNQUALIFIED");
    expect(state(lineage.repository)).toEqual(before);
  });
});

describe("rewards-evidence commit CLI on this repository", () => {
  it("C1: --commit refuses NOT_AUTHORIZED before any lock or git write; the index file, refs and lock state are byte-identical", () => {
    const before = state(ROOT);
    const result = spawnSync(process.execPath, [MODULE, "--commit", "--expected-head", head(ROOT)], { cwd: ROOT, encoding: "utf8" });
    expect(result.status).toBe(1);
    expect(JSON.parse(result.stderr.trim()).refused).toBe("REWARDS_EVIDENCE_COMMIT_NOT_AUTHORIZED");
    expect(state(ROOT)).toEqual(before);
  });

  it("C2: --plan is read-only; the CLI accepts no other argument shapes", () => {
    const before = state(ROOT);
    const plan = spawnSync(process.execPath, [MODULE, "--plan"], { cwd: ROOT, encoding: "utf8" });
    expect([0, 1]).toContain(plan.status);
    for (const args of [["--commit"], ["--commit", "--expected-head", head(ROOT), "--test"], ["--plan", "--repository", "/tmp"]]) {
      const refused = spawnSync(process.execPath, [MODULE, ...args], { cwd: ROOT, encoding: "utf8" });
      expect(refused.status).toBe(1);
      expect(JSON.parse(refused.stderr.trim()).refused).toBe("REWARDS_EVIDENCE_COMMIT_USAGE");
    }
    expect(state(ROOT)).toEqual(before);
  });
});

// PR1: the recorded-grant path, rehearsed. A disposable clone of this repository carries the working bytes and then
// exactly the proposed activation commit (one entry in RECORDED_EVIDENCE_COMMIT_GRANTS, on the grant's branch). The
// operator CLI then runs in the clone as it would in the operator worktree: the real implementation, the real grant
// wiring and the production validator; no TEST authority and no override. No evidence commit can succeed offline
// (the production binding refuses TEST evidence), so the cases are the refusals around it.
describe("rewards-evidence commit: the recorded-grant path in a disposable clone with the activation commit", () => {
  const GRANT_ID = "pq-e-rehearsal-" + crypto.randomBytes(4).toString("hex");
  const BRANCH = "refs/heads/operator/pr1-rehearsal";
  let clone;
  const cli = () => {
    const result = spawnSync(process.execPath, [path.join(clone, "scripts/rewards-evidence-commit.mjs"), "--commit", "--expected-head", head(clone)],
      { cwd: clone, encoding: "utf8" });
    return result.status === 0 ? { outcome: JSON.parse(result.stdout).outcome } : JSON.parse(result.stderr.trim().split("\n").at(-1));
  };
  const seedUse = (paragraph = "") => run(clone, "commit", "-q", "--allow-empty", "-m",
    `earlier evidence commit\n\nRewards-Evidence-Commit: 1\nRewards-Evidence-Authorization: ${GRANT_ID}${paragraph}`);

  beforeAll(() => {
    const root = tmp("s3hops-grant-rehearsal-");
    clone = path.join(root, "clone");
    run(root, "clone", "-q", "--shared", "--no-checkout", ROOT, clone);
    run(clone, "checkout", "-q", "--detach", head(ROOT));
    // The bytes under test are this checkout's working bytes (a mutant checkout's included), not only its HEAD.
    const changed = [...run(ROOT, "diff", "--name-only", "HEAD").split("\n"), ...run(ROOT, "ls-files", "--others", "--exclude-standard", "--", "scripts").split("\n")]
      .filter((relative) => relative && fs.existsSync(path.join(ROOT, relative)));
    for (const relative of changed) {
      fs.mkdirSync(path.dirname(path.join(clone, relative)), { recursive: true });
      fs.copyFileSync(path.join(ROOT, relative), path.join(clone, relative));
    }
    fs.symlinkSync(path.join(ROOT, "node_modules"), path.join(clone, "node_modules"));
    const hooks = path.join(root, "hooks");
    fs.mkdirSync(hooks);
    configure(clone, hooks);
    run(clone, "checkout", "-q", "-b", BRANCH.slice("refs/heads/".length));
    run(clone, "add", "-A", "--", ...(changed.length ? changed : ["package.json"]));
    run(clone, "commit", "-q", "--allow-empty", "-m", "working bytes under test");
    // The activation commit, as proposed: one grant, its branch, a window inside 72 h, maxCommits.
    const module = path.join(clone, "scripts/rewards-evidence-commit.mjs");
    const source = fs.readFileSync(module, "utf8");
    const now = Date.now();
    const grant = { grantId: GRANT_ID, decision: "PQ-e", branch: BRANCH, effectiveFrom: new Date(now - 3_600_000).toISOString(),
      expiresAt: new Date(now + 7_200_000).toISOString(), maxCommits: 2 };
    const activated = source.replace("export const RECORDED_EVIDENCE_COMMIT_GRANTS = Object.freeze([]);",
      `export const RECORDED_EVIDENCE_COMMIT_GRANTS = Object.freeze([Object.freeze(${JSON.stringify(grant)})]);`);
    expect(activated).not.toBe(source);
    fs.writeFileSync(module, activated);
    run(clone, "commit", "-q", "-am", "PQ-e: record the evidence-commit grant (rehearsal)");
    write(clone, 1);
  }, 180_000);

  it("G1: under the grant the production validator judges the write (a synthetic, non-production artifact refused); nothing committed", () => {
    seedUse();
    const before = state(clone);
    const refused = cli();
    // The production validator's own judgement of the synthetic artifact, not a TEST validator's.
    expect(refused).toMatchObject({ refused: "REWARDS_EVIDENCE_COMMIT_UNQUALIFIED",
      message: expect.stringContaining("surfaceContractHash does not match the current REWARDS_CATALOG contract") });
    expect(state(clone)).toEqual(before);
  }, 120_000);

  it("G2: a grant that has used its commits refuses NOT_AUTHORIZED before validation; the hook-appended paragraph still counts", () => {
    seedUse("\n\nA paragraph a hook appended.");
    const before = state(clone);
    const refused = cli();
    expect(refused.refused).toBe("REWARDS_EVIDENCE_COMMIT_NOT_AUTHORIZED");
    expect(refused.message).toContain(`grant ${GRANT_ID} has used its 2 commits`);
    expect(state(clone)).toEqual(before);
  }, 120_000);

  it("G2b: a used-up grant still reaches NOTHING_TO_COMMIT when the working file is committed", () => {
    // The budget check sits after the retry outcomes: a grant with no commits left must not block a caller
    // whose write is already committed (here: the working file restored to HEAD's bytes).
    expect(evidenceCommitGrantUses(clone, GRANT_ID)).toBe(2); // used up (G1 and G2 each seeded one use)
    run(clone, "checkout", "-q", "--", CANONICAL);
    run(clone, "clean", "-q", "-fd", "--", "catalog/evidence");
    const before = state(clone);
    expect(cli()).toEqual({ outcome: "NOTHING_TO_COMMIT" });
    expect(state(clone)).toEqual(before);
  }, 120_000);

  it("G3: an injected validator is refused under a grant, before the lock", () => {
    const script = `import { commitRewardsEvidenceWrite } from ${JSON.stringify(path.join(clone, "scripts/rewards-evidence-commit.mjs"))};
      try { commitRewardsEvidenceWrite({ repository: ${JSON.stringify(clone)}, expectedHead: ${JSON.stringify(head(clone))}, validate: () => [] }); }
      catch (error) { process.stdout.write(error.message); }`;
    const out = spawnSync(process.execPath, ["--input-type=module", "-e", script], { cwd: clone, encoding: "utf8" }).stdout;
    expect(out).toBe("REWARDS_EVIDENCE_COMMIT_NOT_AUTHORIZED: only TEST may supply a validator");
    expect(fs.existsSync(path.join(clone, CANONICAL + ".lock"))).toBe(false);
  }, 120_000);

  it("G4: the grant binds its branch: a detached HEAD and another branch refuse before the lock", () => {
    run(clone, "checkout", "-q", "--detach");
    expect(cli()).toMatchObject({ refused: "REWARDS_EVIDENCE_COMMIT_NOT_AUTHORIZED",
      message: expect.stringContaining(`the grant binds ${BRANCH}; HEAD is detached`) });
    run(clone, "checkout", "-q", "-b", "operator/other");
    expect(cli()).toMatchObject({ refused: "REWARDS_EVIDENCE_COMMIT_NOT_AUTHORIZED",
      message: expect.stringContaining(`HEAD is refs/heads/operator/other`) });
    expect(fs.existsSync(path.join(clone, CANONICAL + ".lock"))).toBe(false);
  }, 120_000);
});
