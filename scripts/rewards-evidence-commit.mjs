// S3h-ops (D-1 / PQ-e): commit one validated canonical rewards-evidence write, and every history file
// its lineage needs, before the next canonical write. PREPARED, NOT ACTIVATED.
//
//   node scripts/rewards-evidence-commit.mjs --plan                          (read-only)
//   node scripts/rewards-evidence-commit.mjs --commit --expected-head <oid>
//
// A canonical write refuses unless its parent and that parent's history are committed at HEAD (D-1).
// This is the step in between: it commits exactly the canonical observations file and the uncommitted
// files of its history closure, so the next write's precondition holds.
//
// The guarantee, stated exactly. Foreign content is PREVENTED for this tool's own actions: it never
// stages anything in the checkout's index; its commit is made from a private index holding HEAD's tree
// plus exactly the planned blobs, stored byte-exact. Foreign content added by a hook or by another git
// client during the commit is DETECTED afterwards (the commit's parent, paths, modes and blobs are
// re-verified) and reported as POSTCONDITION_FAILED, never as success and never repaired.
//
// It never pushes, fetches, resets, checks out, stashes, amends, rebases, signs, skips hooks, writes
// config, edits source, deploys or schedules. The CLI operates on this repository only.
//
// Authority: `RECORDED_EVIDENCE_COMMIT_GRANTS` is empty, so every commit outside a TEST repository
// refuses (`REWARDS_EVIDENCE_COMMIT_NOT_AUTHORIZED`). Recording a grant is Michael's PQ-e decision, a
// reviewed commit; it permits operator-invoked commits on one branch, a bounded number of times, in a
// window. Unattended use additionally needs scheduler activation, which nothing here provides.

import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { APPROVED_ACQUISITION_LEDGER } from "./acquisition-approved-extension.mjs";
import { validateRewardsEvidenceArtifact } from "./catalog-rewards-evidence-audit.mjs";
import { acquireExclusiveEvidenceLock } from "./catalog-rewards-evidence-security.mjs";
import {
  predecessorLinkOf,
  REWARDS_EVIDENCE_HISTORY_RELATIVE_PATH,
  rewardsEvidenceHistoryClosure,
  rewardsEvidenceHistoryCommitErrors,
  rewardsEvidenceHistoryWriteDurabilityErrors,
} from "./rewards-evidence-history-store.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const REWARDS_EVIDENCE_CANONICAL_RELATIVE_PATH = "catalog/evidence/rewards-evidence-observations.json";
const CATALOG_RELATIVE_PATH = "public/data/catalog.json";

/**
 * Recorded PQ-e grants, each exactly { grantId, decision: "PQ-e", branch: "refs/heads/<name>",
 * effectiveFrom, expiresAt, maxCommits }. Empty: the capability is prepared, and no commit outside a
 * TEST repository is authorized.
 */
export const RECORDED_EVIDENCE_COMMIT_GRANTS = Object.freeze([]);

/** The only paths this tool ever commits. */
export const REWARDS_EVIDENCE_COMMIT_ALLOWLIST = Object.freeze([
  /^catalog\/evidence\/rewards-evidence-observations\.json$/u,
  /^catalog\/evidence\/history\/[a-f0-9]{64}\.json$/u,
  /^catalog\/evidence\/history\/entries\/[a-f0-9]{64}\.json$/u,
]);

const OID = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u;
const GRANT_KEYS = "branch,decision,effectiveFrom,expiresAt,grantId,maxCommits";
const MAX_GRANT_WINDOW_MS = 72 * 3600 * 1000;
const RESTORE_HINT = "git restore --staged -- catalog/evidence";
// Variables that would redirect git to another repository, index or object store, or inject config
// (a hooks path, signing). Removed for the duration of a call; the store helpers inherit the environment.
const REDIRECTING = new Set(["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_OBJECT_DIRECTORY", "GIT_ALTERNATE_OBJECT_DIRECTORIES",
  "GIT_COMMON_DIR", "GIT_NAMESPACE", "GIT_PREFIX", "GIT_CEILING_DIRECTORIES", "GIT_DISCOVERY_ACROSS_FILESYSTEM"]);
const WRITE_CONFIG = ["-c", "core.fsync=committed,reference", "-c", "gc.auto=0", "-c", "maintenance.auto=false"];
const MARKERS = ["index.lock", "MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD", "REBASE_HEAD", "rebase-merge", "rebase-apply", "BISECT_LOG", "sequencer"];

const sha256 = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");
const refuse = (code, detail = "") => Object.assign(new Error(code + (detail ? ": " + detail : "")), { code });
const allowlisted = (relative) => REWARDS_EVIDENCE_COMMIT_ALLOWLIST.some((pattern) => pattern.test(relative));
const inside = (child, parent) => child === parent || child.startsWith(parent + path.sep);

function withCleanGitEnvironment(fn) {
  const saved = {};
  for (const key of Object.keys(process.env)) {
    if (REDIRECTING.has(key) || key.startsWith("GIT_CONFIG")) {
      saved[key] = process.env[key];
      delete process.env[key];
    }
  }
  // The store helpers call git themselves: replace refs must not falsify their views either (review r3 N-3).
  const hadNoReplace = Object.hasOwn(process.env, "GIT_NO_REPLACE_OBJECTS");
  const savedNoReplace = process.env.GIT_NO_REPLACE_OBJECTS;
  process.env.GIT_NO_REPLACE_OBJECTS = "1";
  try {
    return fn();
  } finally {
    if (hadNoReplace) process.env.GIT_NO_REPLACE_OBJECTS = savedNoReplace; else delete process.env.GIT_NO_REPLACE_OBJECTS;
    Object.assign(process.env, saved);
  }
}

function git(root, args, { env = {}, input = undefined, allowFailure = false, write = false, hooks = false } = {}) {
  // `hooks`: the commit, whose hooks must see git's ordinary pathspec behaviour (review r2 L-4).
  const result = spawnSync("git", ["--no-optional-locks", "--no-replace-objects", "-C", root, ...(write ? WRITE_CONFIG : []), ...args],
    { env: { ...process.env, ...(hooks ? {} : { GIT_LITERAL_PATHSPECS: "1" }), GIT_TERMINAL_PROMPT: "0", ...env }, input, maxBuffer: 512 * 1024 * 1024 });
  if (result.error) throw result.error;
  if (result.status !== 0 && !allowFailure) {
    throw refuse("REWARDS_EVIDENCE_COMMIT_GIT_FAILED", `git ${args[0]}: ${String(result.stderr).trim().slice(0, 400)}`);
  }
  return { status: result.status, stdout: result.stdout, stderr: String(result.stderr) };
}
const gitText = (root, args, options) => git(root, args, options).stdout.toString("utf8").trim();
const realGitPath = (root, relative) => path.resolve(root, gitText(root, ["rev-parse", relative]));

function objectFormat(root) {
  return gitText(root, ["rev-parse", "--show-object-format"]) === "sha256" ? "sha256" : "sha1";
}
function blobId(bytes, format) {
  return crypto.createHash(format).update(Buffer.concat([Buffer.from("blob " + bytes.length + "\0"), bytes])).digest("hex");
}

/** `rev`'s regular-file (mode 100644) blob ids under `relative`, as { path -> blob id }. */
function regularTreeBlobs(root, rev, relative) {
  const listing = git(root, ["ls-tree", "-r", "-z", rev, "--", relative]).stdout.toString("utf8");
  const blobs = new Map();
  for (const line of listing.split("\0")) {
    const match = /^100644 blob ([a-f0-9]{40,64})\t(.+)$/u.exec(line);
    if (match) blobs.set(match[2], match[1]);
  }
  return blobs;
}

/** `rev`'s blob ids under `relative`, as { path -> blob id }. */
function treeBlobs(root, rev, relative) {
  const listing = git(root, ["ls-tree", "-r", "-z", rev, "--", relative]).stdout.toString("utf8");
  const blobs = new Map();
  for (const line of listing.split("\0")) {
    const match = /^\d+ blob ([a-f0-9]{40,64})\t(.+)$/u.exec(line);
    if (match) blobs.set(match[2], match[1]);
  }
  return blobs;
}
function showBlob(root, rev, relative) {
  const result = git(root, ["cat-file", "blob", rev + ":" + relative], { allowFailure: true });
  return result.status === 0 ? result.stdout : null;
}

/** Raw diff lines ("-z"): { path -> { mode, blob } } where blob is null for a deletion (or a path missing on the right). */
function parseRaw(raw) {
  const fields = raw.split("\0");
  const changes = new Map();
  for (let index = 0; index + 1 < fields.length; index += 2) {
    const [, dstMode, , dstBlob] = fields[index].split(" ");
    changes.set(fields[index + 1], { mode: dstMode, blob: /^0+$/u.test(dstBlob) ? null : dstBlob });
  }
  return changes;
}
const commitChanges = (root, parent, child) =>
  parseRaw(git(root, ["diff-tree", "-r", "-z", "--no-renames", "--no-commit-id", parent, child]).stdout.toString("utf8"));
/** The index (the checkout's, or `env`'s private one) against HEAD. */
const stagedDifferences = (root, env = {}) =>
  parseRaw(git(root, ["diff-index", "--cached", "-z", "--no-renames", "HEAD"], { env }).stdout.toString("utf8"));

/** A regular, non-symlink, non-executable file whose real path is the path itself. */
function readEvidenceFile(root, relative) {
  const absolute = path.join(root, relative);
  let stat;
  try { stat = fs.lstatSync(absolute); } catch { throw refuse("REWARDS_EVIDENCE_COMMIT_FILE_INVALID", relative + " is missing"); }
  if (!stat.isFile() || stat.isSymbolicLink() || fs.realpathSync(absolute) !== absolute) {
    throw refuse("REWARDS_EVIDENCE_COMMIT_FILE_INVALID", relative + " must be a regular file, not a link");
  }
  if ((stat.mode & 0o111) !== 0) throw refuse("REWARDS_EVIDENCE_COMMIT_FILE_INVALID", relative + " must not be executable");
  return fs.readFileSync(absolute);
}

/** The grant in force at `now` in its exact shape, or null. Malformed entries never count. */
export function evidenceCommitGrantInForce(grants, now = new Date()) {
  const at = now.getTime();
  return (grants || []).find((grant) => {
    if (!grant || typeof grant !== "object" || Object.keys(grant).sort().join(",") !== GRANT_KEYS) return false;
    if (grant.decision !== "PQ-e" || typeof grant.grantId !== "string" || !/^[a-z0-9][a-z0-9-]{7,95}$/u.test(grant.grantId)) return false;
    if (typeof grant.branch !== "string" || !/^refs\/heads\/[A-Za-z0-9._/-]{1,200}$/u.test(grant.branch)) return false;
    if (!Number.isSafeInteger(grant.maxCommits) || grant.maxCommits < 1 || grant.maxCommits > 10) return false;
    const from = Date.parse(grant.effectiveFrom);
    const until = Date.parse(grant.expiresAt);
    // The window is bounded by the D-C7-3 packet's 72 hours.
    return Number.isFinite(from) && Number.isFinite(until) && from < until && until - from <= MAX_GRANT_WINDOW_MS && from <= at && at < until;
  }) ?? null;
}

function ownRepository() {
  try {
    const top = fs.realpathSync(gitText(ROOT, ["rev-parse", "--show-toplevel"]));
    return { top, common: fs.realpathSync(realGitPath(top, "--git-common-dir")) };
  } catch {
    return { top: fs.realpathSync(ROOT), common: fs.realpathSync(ROOT) };
  }
}

/** Commits reachable from HEAD carrying this grant's authorization line (the same line scan that recognises the tool's commits). */
export function evidenceCommitGrantUses(root, grantId) {
  const line = new RegExp(`^Rewards-Evidence-Authorization: ${grantId}$`, "mu");
  return git(root, ["log", "--format=%B%x00", "HEAD"]).stdout.toString("utf8").split("\0").filter((body) => line.test(body)).length;
}

/** "TEST" or the grant id. Checked before the lock and before any git write. */
function authorize(repository, authorization, now) {
  if (authorization && typeof authorization === "object" && Object.keys(authorization).join(",") === "test") {
    const test = authorization.test;
    if (!test || typeof test !== "object" || Object.keys(test).join(",") !== "root" || typeof test.root !== "string") {
      throw refuse("REWARDS_EVIDENCE_COMMIT_NOT_AUTHORIZED", "a TEST authorization names its temporary root");
    }
    // TEST only: the repository and its object store inside the harness's own temporary root, which is
    // inside the system temporary directory and disjoint from this repository.
    let root;
    try { root = fs.realpathSync(test.root); } catch { throw refuse("REWARDS_EVIDENCE_COMMIT_NOT_AUTHORIZED", "TEST root is missing"); }
    const temporary = fs.realpathSync(os.tmpdir());
    const own = ownRepository();
    if (root === temporary || !inside(root, temporary)) throw refuse("REWARDS_EVIDENCE_COMMIT_NOT_AUTHORIZED", "TEST root must be inside the temporary directory");
    for (const mine of [own.top, own.common]) {
      if (inside(mine, root) || inside(root, mine)) throw refuse("REWARDS_EVIDENCE_COMMIT_NOT_AUTHORIZED", "TEST root overlaps this repository");
    }
    const common = fs.realpathSync(realGitPath(repository, "--git-common-dir"));
    if (!inside(repository, root) || !inside(common, root)) {
      throw refuse("REWARDS_EVIDENCE_COMMIT_NOT_AUTHORIZED", "TEST repository and its object store must be inside the TEST root");
    }
    return { authority: "TEST", grant: null };
  }
  if (authorization !== null && authorization !== undefined) throw refuse("REWARDS_EVIDENCE_COMMIT_NOT_AUTHORIZED", "unknown authorization");
  const grant = evidenceCommitGrantInForce(RECORDED_EVIDENCE_COMMIT_GRANTS, now);
  if (!grant) throw refuse("REWARDS_EVIDENCE_COMMIT_NOT_AUTHORIZED", "no recorded PQ-e grant is in force (prepared, not activated)");
  if (repository !== ownRepository().top) throw refuse("REWARDS_EVIDENCE_COMMIT_NOT_AUTHORIZED", "a recorded grant applies to this repository only");
  const branch = git(repository, ["symbolic-ref", "-q", "HEAD"], { allowFailure: true }).stdout.toString("utf8").trim();
  if (branch !== grant.branch) throw refuse("REWARDS_EVIDENCE_COMMIT_NOT_AUTHORIZED", `the grant binds ${grant.branch}; HEAD is ${branch || "detached"}`);
  return { authority: grant.grantId, grant };
}

function assertNoOperationInProgress(root) {
  // Worktree-aware: a linked worktree keeps its index, lock and sequencer state under its own git dir.
  for (const marker of MARKERS) {
    if (fs.existsSync(path.resolve(root, gitText(root, ["rev-parse", "--git-path", marker])))) {
      throw refuse("REWARDS_EVIDENCE_COMMIT_OPERATION_IN_PROGRESS", marker);
    }
  }
}

function trailersOf(root, rev) {
  const trailers = {};
  for (const line of gitText(root, ["log", "-1", "--format=%B", rev]).split("\n")) {
    const match = /^(Rewards-Evidence-[A-Za-z]+): (\S+)$/u.exec(line.trim());
    if (match) trailers[match[1]] = match[2];
  }
  return trailers;
}
/** The trailers as git itself parses them (the last paragraph only). */
function gitParsedTrailers(root, rev) {
  const trailers = {};
  for (const line of gitText(root, ["log", "-1", "--format=%(trailers:only=true,unfold=true)", rev]).split("\n")) {
    const match = /^(Rewards-Evidence-[A-Za-z]+): (\S+)$/u.exec(line.trim());
    if (match) trailers[match[1]] = match[2];
  }
  return trailers;
}
const parentsOf = (root, rev) => gitText(root, ["rev-list", "--parents", "-n", "1", rev]).split(" ").slice(1);

/**
 * The plan for the working canonical file on `base`: the files (canonical first) with their blob ids
 * that are not committed at `base`. Refuses anything that is not exactly one qualified write on
 * `base`'s canonical blob with a complete, resolvable, allowlisted history. Read-only.
 */
function planOn(root, base, { artifactBytes, validate, format }) {
  const storeRelative = REWARDS_EVIDENCE_HISTORY_RELATIVE_PATH;
  const storePath = path.join(root, storeRelative);
  const baseCanonical = showBlob(root, base, REWARDS_EVIDENCE_CANONICAL_RELATIVE_PATH);
  let artifact;
  try { artifact = JSON.parse(artifactBytes.toString("utf8")); } catch { throw refuse("REWARDS_EVIDENCE_COMMIT_FILE_INVALID", "canonical file is not JSON"); }
  const link = predecessorLinkOf(artifact);
  if (!baseCanonical || link.kind !== "reference" || link.hash !== sha256(baseCanonical) || link.byteLength !== baseCanonical.length) {
    throw refuse("REWARDS_EVIDENCE_COMMIT_NOT_A_CHILD_OF_HEAD", "the canonical file must be exactly one write on HEAD's canonical blob");
  }
  if (fs.existsSync(storePath) && (fs.lstatSync(storePath).isSymbolicLink() || fs.realpathSync(storePath) !== storePath)) {
    throw refuse("REWARDS_EVIDENCE_COMMIT_FILE_INVALID", storeRelative + " must not be a link");
  }
  const closure = rewardsEvidenceHistoryClosure({ artifactBytes, historyStorePaths: [storePath] });
  if (closure.error) throw refuse("REWARDS_EVIDENCE_COMMIT_HISTORY_UNAVAILABLE", closure.error);
  const committed = treeBlobs(root, base, storeRelative);
  const files = [{ path: REWARDS_EVIDENCE_CANONICAL_RELATIVE_PATH, blob: blobId(artifactBytes, format) }];
  const seen = new Set();
  for (const file of closure.files) {
    const relative = path.relative(root, path.join(fs.realpathSync(file.storePath), file.name)).split(path.sep).join("/");
    if (seen.has(relative)) continue;
    seen.add(relative);
    if (!allowlisted(relative)) throw refuse("REWARDS_EVIDENCE_COMMIT_PATH_NOT_ALLOWED", relative);
    const blob = blobId(readEvidenceFile(root, relative), format);
    const atBase = committed.get(relative);
    if (atBase === blob) continue;
    // Committed history is immutable: a different committed blob under a content address is a conflict.
    if (atBase) throw refuse("REWARDS_EVIDENCE_COMMIT_HISTORY_CONFLICT", relative);
    files.push({ path: relative, blob });
  }
  const errors = validate(artifactBytes);
  if (!Array.isArray(errors)) throw refuse("REWARDS_EVIDENCE_COMMIT_UNQUALIFIED", "the validator returned no verdict");
  if (errors.length > 0) throw refuse("REWARDS_EVIDENCE_COMMIT_UNQUALIFIED", errors.slice(0, 5).join("; "));
  return { parentSha256: sha256(baseCanonical), files };
}

/** Does `changes` (a commit's diff) equal the plan exactly: the same paths, mode 100644 and the planned blobs? */
function equalsPlan(changes, files) {
  return changes.size === files.length && files.every((file) => changes.get(file.path)?.blob === file.blob && changes.get(file.path)?.mode === "100644");
}

/**
 * The checkout's index differs from HEAD only by this tool's own leftover: HEAD is an evidence commit
 * and every staged difference is one of its paths still at the parent's state. Refreshes those paths
 * to HEAD, or refuses FOREIGN_STAGED_CHANGES.
 */
function refreshLeftover(root, head, staged) {
  if (staged.size === 0) return;
  const parents = parentsOf(root, head);
  if (parents.length !== 1 || trailersOf(root, head)["Rewards-Evidence-Commit"] !== "1") {
    throw refuse("REWARDS_EVIDENCE_COMMIT_FOREIGN_STAGED_CHANGES", [...staged.keys()].slice(0, 5).join(", "));
  }
  const changed = commitChanges(root, parents[0], head);
  const beforeBlobs = treeBlobs(root, parents[0], "catalog/evidence");
  for (const [relative, entry] of staged) {
    const before = beforeBlobs.get(relative) ?? null;
    if (!changed.has(relative) || entry.blob !== before) throw refuse("REWARDS_EVIDENCE_COMMIT_FOREIGN_STAGED_CHANGES", relative);
  }
  refreshCheckoutIndex(root, head, [...staged.keys()]);
}

/**
 * The given paths in the checkout's index made equal to `head` (whose blobs they are); verified. Only
 * regular (mode 100644) entries at `head` are written: any other refuses, naming them, and writes nothing,
 * so an index entry is never written unlike HEAD (review r5, the second caller of review r3 N-2).
 */
function refreshCheckoutIndex(root, head, paths) {
  if (paths.length === 0) return;
  const blobs = regularTreeBlobs(root, head, "catalog/evidence");
  const irregular = paths.filter((relative) => !blobs.has(relative));
  if (irregular.length > 0) {
    throw refuse("REWARDS_EVIDENCE_COMMIT_POSTCONDITION_FAILED",
      `not a regular file at ${head}: ${irregular.slice(0, 8).join(", ")} (inspect, then \`${RESTORE_HINT}\` for evidence paths)`);
  }
  const lines = paths.map((relative) => `100644 ${blobs.get(relative)}\t${relative}`).join("\n") + "\n";
  git(root, ["update-index", "--index-info"], { input: lines, write: true });
  const left = [...stagedDifferences(root).keys()].filter((relative) => paths.includes(relative));
  if (left.length > 0) throw refuse("REWARDS_EVIDENCE_COMMIT_POSTCONDITION_FAILED", "index refresh left " + left.join(", "));
}

function durabilityErrors(root, artifactBytes) {
  return rewardsEvidenceHistoryWriteDurabilityErrors({ artifactPath: path.join(root, REWARDS_EVIDENCE_CANONICAL_RELATIVE_PATH),
    parentBytes: artifactBytes, storePath: path.join(root, REWARDS_EVIDENCE_HISTORY_RELATIVE_PATH) });
}

function messageFor(plan, artifactBytes, authority) {
  return [
    `chore(rewards-evidence): commit accounted evidence write ${sha256(artifactBytes).slice(0, 12)}`,
    "",
    `The canonical rewards-evidence observations file and the ${plan.files.length - 1} history file(s) its lineage`,
    "needs, committed before the next canonical write (D-1). Evidence paths only.",
    "",
    "Rewards-Evidence-Commit: 1",
    `Rewards-Evidence-Artifact: ${sha256(artifactBytes)}`,
    `Rewards-Evidence-Parent: ${plan.parentSha256}`,
    `Rewards-Evidence-Files: ${plan.files.length}`,
    `Rewards-Evidence-Authorization: ${authority}`,
    "",
  ].join("\n");
}

function resolveRepository(repository) {
  const real = fs.realpathSync(repository);
  const top = fs.realpathSync(gitText(real, ["rev-parse", "--show-toplevel"]));
  if (top !== real) throw refuse("REWARDS_EVIDENCE_COMMIT_REPOSITORY_INVALID", "the repository must be a work tree's top level");
  return real;
}

function readCanonical(root) {
  const bytes = readEvidenceFile(root, REWARDS_EVIDENCE_CANONICAL_RELATIVE_PATH);
  try { JSON.parse(bytes.toString("utf8")); } catch { throw refuse("REWARDS_EVIDENCE_COMMIT_FILE_INVALID", "canonical file is not JSON"); }
  return bytes;
}

/** HEAD's canonical blob equals the working file: complete (NOTHING_TO_COMMIT) or a partial manual commit. */
function assertCommittedLineage(root, artifactBytes) {
  const errors = rewardsEvidenceHistoryCommitErrors({ artifactBytes, storePath: path.join(root, REWARDS_EVIDENCE_HISTORY_RELATIVE_PATH) });
  if (errors.some((error) => error.startsWith("REWARDS_EVIDENCE_HISTORY_UNAVAILABLE:"))) {
    throw refuse("REWARDS_EVIDENCE_COMMIT_HISTORY_UNAVAILABLE", errors.slice(0, 3).join("; "));
  }
  if (errors.length > 0) throw refuse("REWARDS_EVIDENCE_COMMIT_PARTIAL_COMMIT_AT_HEAD", errors.slice(0, 5).join("; "));
}

/**
 * Read-only: what a commit would do now. { outcome: "NOTHING_TO_COMMIT" | "WOULD_COMMIT", head, files }.
 * `validate` defaults to the production binding.
 */
export function planRewardsEvidenceCommit({ repository = ROOT, validate = null }) {
  return withCleanGitEnvironment(() => {
    const root = resolveRepository(repository);
    const format = objectFormat(root);
    const head = gitText(root, ["rev-parse", "--verify", "HEAD^{commit}"]);
    const artifactBytes = readCanonical(root);
    const headCanonical = showBlob(root, "HEAD", REWARDS_EVIDENCE_CANONICAL_RELATIVE_PATH);
    if (headCanonical && headCanonical.equals(artifactBytes)) {
      assertCommittedLineage(root, artifactBytes);
      return { outcome: "NOTHING_TO_COMMIT", head, artifactSha256: sha256(artifactBytes), files: [] };
    }
    const plan = planOn(root, "HEAD", { artifactBytes, validate: validate || productionEvidenceValidator(root), format });
    return { outcome: "WOULD_COMMIT", head, artifactSha256: sha256(artifactBytes), files: plan.files.map((file) => file.path) };
  });
}

/**
 * Commit the working canonical file and its uncommitted history closure on `expectedHead`.
 * Returns { outcome: "COMMITTED" | "ALREADY_COMMITTED" | "NOTHING_TO_COMMIT", commit, parent,
 * artifactSha256, files, authorization }; refuses with a `REWARDS_EVIDENCE_COMMIT_*` code otherwise.
 * `validate` and `faults` (end the process at "beforeCommit" or "afterCommit") are honoured only
 * under a TEST authorization; under a grant the production binding is always used.
 */
export function commitRewardsEvidenceWrite({ repository = ROOT, expectedHead, validate = null, authorization = null, now = new Date(), faults = null }) {
  return withCleanGitEnvironment(() => {
    const root = resolveRepository(repository);
    // `now` is honoured only under TEST (review r2 L-1): a grant is judged on the real clock.
    const { authority, grant } = authorize(root, authorization, authorization?.test ? now : new Date());
    if (typeof expectedHead !== "string" || !OID.test(expectedHead)) throw refuse("REWARDS_EVIDENCE_COMMIT_EXPECTED_HEAD_REQUIRED");
    if (authority !== "TEST" && validate !== null) throw refuse("REWARDS_EVIDENCE_COMMIT_NOT_AUTHORIZED", "only TEST may supply a validator");
    if (authority === "TEST" && typeof validate !== "function") throw refuse("REWARDS_EVIDENCE_COMMIT_UNQUALIFIED", "a validator is required");
    const verdict = authority === "TEST" ? validate : productionEvidenceValidator(root);
    const exitAt = authority === "TEST" ? faults?.exitAt ?? null : null;
    const lockPath = path.join(root, REWARDS_EVIDENCE_CANONICAL_RELATIVE_PATH + ".lock");
    let release;
    try {
      release = acquireExclusiveEvidenceLock(lockPath);
    } catch (error) {
      throw refuse("REWARDS_EVIDENCE_COMMIT_OWNERSHIP_CONFLICT", error.message);
    }
    const lockBytes = fs.readFileSync(lockPath);
    let scratch = null;
    try {
      assertNoOperationInProgress(root);
      const format = objectFormat(root);
      const head = gitText(root, ["rev-parse", "--verify", "HEAD^{commit}"]);
      const artifactBytes = readCanonical(root);
      const staged = stagedDifferences(root);
      const headCanonical = showBlob(root, "HEAD", REWARDS_EVIDENCE_CANONICAL_RELATIVE_PATH);
      const artifactSha256 = sha256(artifactBytes);

      if (head === expectedHead && headCanonical && headCanonical.equals(artifactBytes)) {
        // NOTHING_TO_COMMIT: the working file is committed with its whole lineage; an aborted run's
        // orphan puts stay untouched. Only this tool's own leftover in the index is refreshed.
        assertCommittedLineage(root, artifactBytes);
        refreshLeftover(root, head, new Map([...staged].filter(([relative]) => allowlisted(relative))));
        return { outcome: "NOTHING_TO_COMMIT", commit: head, parent: null, artifactSha256, files: [], authorization: authority };
      }

      if (head !== expectedHead) {
        // ALREADY_COMMITTED: HEAD is this tool's commit of exactly this file on expectedHead (a retry
        // after an interrupted or completed commit). The plan is recomputed against expectedHead.
        const parents = parentsOf(root, head);
        const trailers = trailersOf(root, head);
        const recognised = parents.length === 1 && parents[0] === expectedHead && trailers["Rewards-Evidence-Commit"] === "1"
          && trailers["Rewards-Evidence-Artifact"] === artifactSha256 && headCanonical && headCanonical.equals(artifactBytes);
        // The same trailer set the postcondition requires, under both parsers (review r3 N-1).
        const parsed = gitParsedTrailers(root, head);
        const trailerKeys = ["Rewards-Evidence-Commit", "Rewards-Evidence-Artifact", "Rewards-Evidence-Parent", "Rewards-Evidence-Files", "Rewards-Evidence-Authorization"];
        if (!recognised) throw refuse("REWARDS_EVIDENCE_COMMIT_UNEXPECTED_HEAD", `HEAD is ${head}, expected ${expectedHead}`);
        const plan = planOn(root, expectedHead, { artifactBytes, validate: verdict, format });
        const trailersExact = trailerKeys.every((key) => trailers[key] !== undefined && parsed[key] === trailers[key])
          && trailers["Rewards-Evidence-Parent"] === plan.parentSha256 && trailers["Rewards-Evidence-Files"] === String(plan.files.length)
          // The authority this call holds, not any value: a commit whose Authorization a hook rewrote is not this tool's (review r5 C-2).
          && trailers["Rewards-Evidence-Authorization"] === authority;
        if (!trailersExact || !equalsPlan(commitChanges(root, expectedHead, head), plan.files)) {
          throw refuse("REWARDS_EVIDENCE_COMMIT_UNEXPECTED_HEAD", `HEAD ${head} is not exactly this write's commit on ${expectedHead}`);
        }
        const durability = durabilityErrors(root, artifactBytes);
        if (durability.length > 0) throw refuse("REWARDS_EVIDENCE_COMMIT_POSTCONDITION_FAILED", durability.slice(0, 5).join("; "));
        refreshLeftover(root, head, new Map([...staged].filter(([relative]) => allowlisted(relative))));
        return { outcome: "ALREADY_COMMITTED", commit: head, parent: expectedHead, artifactSha256, files: plan.files.map((file) => file.path),
          authorization: authority };
      }

      // A grant's budget, before any validation is spent (PR1). A used-up grant still reaches the two retry
      // outcomes above. The recount under the lock below stays: HEAD is re-verified there, so it reads this history.
      if (grant && evidenceCommitGrantUses(root, authority) >= grant.maxCommits) {
        throw refuse("REWARDS_EVIDENCE_COMMIT_NOT_AUTHORIZED", `grant ${authority} has used its ${grant.maxCommits} commits`);
      }

      // Preconditions 4–8, then the commit.
      if (staged.size > 0) throw refuse("REWARDS_EVIDENCE_COMMIT_FOREIGN_STAGED_CHANGES", [...staged.keys()].slice(0, 5).join(", "));
      const plan = planOn(root, "HEAD", { artifactBytes, validate: verdict, format });
      const flags = git(root, ["ls-files", "-v", "-z", "--", ...plan.files.map((file) => file.path)]).stdout.toString("utf8").split("\0").filter(Boolean);
      const hidden = flags.filter((line) => line[0] === "S" || /^[a-z]/u.test(line));
      if (hidden.length > 0) throw refuse("REWARDS_EVIDENCE_COMMIT_FILE_INVALID", "skip-worktree or assume-unchanged: " + hidden[0].slice(2));
      scratch = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "rewards-evidence-commit-"));
      const privateIndex = { GIT_INDEX_FILE: path.join(scratch, "index") };
      git(root, ["read-tree", expectedHead], { env: privateIndex, write: true });
      const written = gitText(root, ["hash-object", "-w", "--no-filters", "--stdin-paths"], { write: true,
        input: plan.files.map((file) => file.path).join("\n") + "\n" }).split("\n");
      if (written.length !== plan.files.length || written.some((blob, index) => blob !== plan.files[index].blob)) {
        throw refuse("REWARDS_EVIDENCE_COMMIT_FILE_INVALID", "an evidence file changed while it was being committed");
      }
      git(root, ["update-index", "--index-info"], { env: privateIndex, write: true,
        input: plan.files.map((file) => `100644 ${file.blob}\t${file.path}`).join("\n") + "\n" });
      if (!equalsPlan(stagedDifferences(root, privateIndex), plan.files)) {
        throw refuse("REWARDS_EVIDENCE_COMMIT_POSTCONDITION_FAILED", "the private index is not exactly the plan");
      }
      const messageFile = path.join(scratch, "message");
      fs.writeFileSync(messageFile, messageFor(plan, artifactBytes, authority));
      if (exitAt === "beforeCommit") process.exit(137);
      // The last moment before the ref moves: the lock excludes this tool's writers, not other git clients.
      if (gitText(root, ["rev-parse", "--verify", "HEAD^{commit}"]) !== expectedHead) throw refuse("REWARDS_EVIDENCE_COMMIT_UNEXPECTED_HEAD", "HEAD moved");
      if (!fs.existsSync(lockPath) || !fs.readFileSync(lockPath).equals(lockBytes)) throw refuse("REWARDS_EVIDENCE_COMMIT_OWNERSHIP_CONFLICT", "the evidence lock changed");
      if (grant) {
        // The grant authorize() found, re-judged on a fresh clock and recounted under the lock (review r3 N-4).
        if (evidenceCommitGrantInForce([grant], new Date()) !== grant) throw refuse("REWARDS_EVIDENCE_COMMIT_NOT_AUTHORIZED", `grant ${authority} is no longer in force`);
        if (evidenceCommitGrantUses(root, authority) >= grant.maxCommits) {
          throw refuse("REWARDS_EVIDENCE_COMMIT_NOT_AUTHORIZED", `grant ${authority} has used its ${grant.maxCommits} commits`);
        }
      }
      const committed = git(root, ["commit", "-q", "--no-gpg-sign", "--no-edit", "--cleanup=verbatim", "-F", messageFile],
        { env: privateIndex, allowFailure: true, write: true, hooks: true });
      const after = gitText(root, ["rev-parse", "--verify", "HEAD^{commit}"]);
      if (after === expectedHead) {
        // Nothing moved; the checkout's index was never touched. git's own last line decides the kind.
        const lastLine = committed.stderr.trim().split("\n").filter(Boolean).at(-1) ?? "";
        throw refuse(/^(?:fatal|error):/u.test(lastLine) ? "REWARDS_EVIDENCE_COMMIT_COMMIT_FAILED" : "REWARDS_EVIDENCE_COMMIT_HOOK_REFUSED",
          committed.stderr.trim().slice(-400) || "git commit made no commit");
      }
      if (exitAt === "afterCommit") process.exit(137);
      // After HEAD moved, every refusal first restores this tool's invariant (index = HEAD on its own
      // planned paths, where HEAD holds the planned blob) and names whatever else is stale (review r2 M-2).
      const refuseAfterCommit = (code, detail) => {
        const atHead = regularTreeBlobs(root, after, "catalog/evidence");
        const refreshable = plan.files.filter((file) => atHead.get(file.path) === file.blob).map((file) => file.path);
        try { refreshCheckoutIndex(root, after, refreshable); } catch { /* reported below as stale */ }
        const stale = [...stagedDifferences(root).keys()];
        throw refuse(code, `${detail}; HEAD is now ${after}; not repaired`
          + (stale.length ? `; the checkout index still differs from HEAD at ${stale.slice(0, 8).join(", ")} (inspect, then \`${RESTORE_HINT}\` for evidence paths)` : ""));
      };
      // HEAD moved but git failed: someone else's commit (a hook's, or a concurrent client's), even if its
      // tree happens to equal the plan. Never success; never repaired.
      if (committed.status !== 0) refuseAfterCommit("REWARDS_EVIDENCE_COMMIT_COMMIT_FAILED", `git failed: ${committed.stderr.trim().slice(-300)}`);
      // Postconditions: this tool's commit (its trailers, as git parses them too) on expectedHead, exactly
      // the plan, D-1 for the next write.
      const parents = parentsOf(root, after);
      const changes = commitChanges(root, expectedHead, after);
      const trailers = trailersOf(root, after);
      const parsed = gitParsedTrailers(root, after);
      const expectedTrailers = { "Rewards-Evidence-Commit": "1", "Rewards-Evidence-Artifact": artifactSha256, "Rewards-Evidence-Parent": plan.parentSha256,
        "Rewards-Evidence-Files": String(plan.files.length), "Rewards-Evidence-Authorization": authority };
      const trailersExact = Object.entries(expectedTrailers).every(([key, value]) => trailers[key] === value && parsed[key] === value);
      if (parents.length !== 1 || parents[0] !== expectedHead || !equalsPlan(changes, plan.files) || !trailersExact) {
        const unexpected = [...changes.keys()].filter((relative) => !plan.files.some((file) => file.path === relative));
        refuseAfterCommit("REWARDS_EVIDENCE_COMMIT_POSTCONDITION_FAILED",
          `commit ${after} is not exactly the plan on ${expectedHead}${unexpected.length ? " (unexpected: " + unexpected.slice(0, 5).join(", ") + ")" : ""}`);
      }
      const durability = durabilityErrors(root, artifactBytes);
      if (durability.length > 0) refuseAfterCommit("REWARDS_EVIDENCE_COMMIT_POSTCONDITION_FAILED", durability.slice(0, 5).join("; "));
      refreshCheckoutIndex(root, after, plan.files.map((file) => file.path));
      return { outcome: "COMMITTED", commit: after, parent: expectedHead, artifactSha256, files: plan.files.map((file) => file.path), authorization: authority };
    } finally {
      if (scratch) fs.rmSync(scratch, { recursive: true, force: true });
      release();
    }
  });
}

/**
 * The production verdict on a canonical write: the canonical validator against HEAD's committed
 * catalog, the repository's store and the approved ledger (null when this machine has none), which
 * must verify every accounted acquisition. TEST evidence is refused. The new generation's target
 * context must be HEAD's catalog. Returns the errors ([] = qualified).
 */
export function productionEvidenceValidator(repository = ROOT, { ledgerPath = APPROVED_ACQUISITION_LEDGER } = {}) {
  return (artifactBytes) => withCleanGitEnvironment(() => {
    let catalogBytes;
    let freshnessSlaDays;
    let artifact;
    try {
      catalogBytes = showBlob(repository, "HEAD", CATALOG_RELATIVE_PATH);
      if (!catalogBytes) throw new Error("HEAD has no " + CATALOG_RELATIVE_PATH);
      const contract = JSON.parse(showBlob(repository, "HEAD", "catalog/surface-contract.json")?.toString("utf8") ?? "null");
      freshnessSlaDays = Number(contract?.surfaces?.find((surface) => surface.id === "REWARDS_CATALOG")?.freshness?.tightDays);
      artifact = JSON.parse(artifactBytes.toString("utf8"));
    } catch (error) {
      return ["REWARDS_EVIDENCE_COMMIT_VALIDATION_INPUT_UNREADABLE: " + error.message];
    }
    const result = validateRewardsEvidenceArtifact(artifact, JSON.parse(catalogBytes.toString("utf8")), {
      freshnessSlaDays, currentCatalogBytes: catalogBytes, historyStorePaths: [path.join(repository, REWARDS_EVIDENCE_HISTORY_RELATIVE_PATH)],
      acquisitionLedger: fs.existsSync(ledgerPath) ? { path: ledgerPath } : null, requireAcquisitionLedgerVerification: true,
    });
    const errors = [...result.structuralErrors];
    if (result.acquisitionTest !== false) errors.push("ACQUISITION_TEST_EVIDENCE");
    // With `requireAcquisitionLedgerVerification`, the validator reports false (never null) for any
    // accounted acquisition it could not verify against the ledger, including when there is no ledger.
    if (result.acquisitionLedgerVerified === false) errors.push("ACQUISITION_LEDGER_NOT_VERIFIED");
    if (result.targetContextVerified === false) errors.push("TARGET_CONTEXT_NOT_VERIFIED");
    if (artifact.targetContext?.catalogSha256 !== sha256(catalogBytes)) errors.push("TARGET_CONTEXT_NOT_HEAD_CATALOG");
    return errors;
  });
}

function isMainModule() {
  return Boolean(process.argv[1]) && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
}

if (isMainModule()) {
  const args = process.argv.slice(2);
  const valueOf = (flag) => { const index = args.indexOf(flag); return index < 0 ? undefined : args[index + 1]; };
  try {
    let result;
    if (args[0] === "--plan" && args.length === 1) {
      result = planRewardsEvidenceCommit({ repository: ROOT });
    } else if (args[0] === "--commit" && args.length === 3 && args[1] === "--expected-head") {
      // No repository override, no TEST authorization, no validator: this repository, under a recorded grant only.
      result = commitRewardsEvidenceWrite({ repository: ROOT, expectedHead: valueOf("--expected-head") });
    } else {
      throw refuse("REWARDS_EVIDENCE_COMMIT_USAGE", "use --plan or --commit --expected-head <oid>");
    }
    process.stdout.write(JSON.stringify(result) + "\n");
  } catch (error) {
    process.stderr.write(JSON.stringify({ refused: error.code || "REWARDS_EVIDENCE_COMMIT_FAILED", message: error.message }) + "\n");
    process.exitCode = 1;
  }
}
