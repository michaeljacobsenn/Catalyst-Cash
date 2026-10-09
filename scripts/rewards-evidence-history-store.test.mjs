// S3h: content-addressed evidence history (entry-level sharing), the iterative lineage walk and its
// in-process memo, the committed-history prerequisite and recovery, and the parser dependency pin.
// Synthetic lineages only; every store and repository lives under the system temporary directory.

import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, describe, expect, it } from "vitest";

import { runRewardsEvidenceAudit } from "./catalog-rewards-evidence-audit.mjs";
import { currentRewardsParserExecution, rewardsParserExecutionUnavailable } from "./rewards-evidence-execution.mjs";
import {
  importRewardsEvidenceHistory,
  predecessorLinkOf,
  putRewardsEvidenceHistoryGeneration,
  recoverRewardsEvidenceHistory,
  resolveRewardsEvidenceHistoryBytes,
  rewardsEvidenceHistoryClosure,
  rewardsEvidenceHistoryCommitErrors,
  rewardsEvidenceHistoryWriteDurabilityErrors,
  walkRewardsEvidenceHistory,
} from "./rewards-evidence-history-store.mjs";
import {
  canonicalRewardsEvidenceHistoryHash,
  evaluatorSourceChange,
  reconcileRewardsEvidenceHistory,
  resolveGovernedRewardsEvidencePolicy,
} from "./rewards-evidence-reconciliation.mjs";
import {
  clearRewardsEvidenceHistoryMemo,
  rewardsEvidenceHistoryMemoSize,
  validateReconciledRewardsEvidenceHistory,
} from "./rewards-evidence-reconciliation-validation.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TMP = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "s3h-history-store-")));
afterAll(() => fs.rmSync(TMP, { recursive: true, force: true }));
const AS_OF = "2026-09-27T12:00:00.000Z";
const V5 = "rewards-semantic-evidence-v5";
const V6 = "rewards-semantic-evidence-v6";
const sha256 = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");
const serialize = (value) => Buffer.from(JSON.stringify(value, null, 2) + "\n");
let directories = 0;
const directory = (name) => {
  const made = path.join(TMP, name + "-" + (directories += 1));
  fs.mkdirSync(made, { recursive: true });
  return made;
};

function observation(cardName, value, version = V5) {
  return { cardName, algorithmVersion: version, claimSetHash: "claims-" + value, rowFactHash: "facts-" + value,
    sourcePolicyHash: "policy-" + value, sourceUrl: "https://issuer.example/" + value, observedAt: "2026-09-15T12:00:00.000Z",
    evidenceCapture: { captureHash: "capture-" + value, payload: "retained-" + value.repeat(20) } };
}
function target(cardName, value) {
  return { cardName, algorithmVersion: V6, claimSetHash: "claims-" + value, rowFactHash: "facts-" + value,
    sourcePolicyHash: "policy-" + value, sourceUrl: "https://issuer.example/" + value };
}

/**
 * A legacy root of `cards` v5 observations, then `generations` reconciled children; each child
 * drops its parent's current so the cards stay retained, carried byte-equal through every
 * generation. Returns every generation's exact bytes (index 0 = root) and the targets.
 */
function lineage({ cards = 12, generations = 3, policy = null } = {}) {
  const names = Array.from({ length: cards }, (_entry, index) => "Card " + String(index).padStart(3, "0"));
  const root = { observations: names.map((name) => observation(name, "old-" + name.slice(5))), catalogDebt: [] };
  root.observationsHash = canonicalRewardsEvidenceHistoryHash(root.observations);
  const targets = names.map((name) => target(name, "new-" + name.slice(5)));
  const bytes = [serialize(root)];
  let parent = root;
  for (let index = 0; index < generations; index += 1) {
    const parentArtifactBytes = bytes.at(-1);
    const child = reconcileRewardsEvidenceHistory({ parentArtifact: parent, parentArtifactBytes, parentArtifactHash: sha256(parentArtifactBytes),
      targets, policy, asOf: AS_OF });
    bytes.push(serialize(child));
    parent = child;
  }
  return { bytes, targets, top: parent };
}

/** Put every generation but the top (the canonical file) into a store, as successive writes do. */
function storeLineage(store, bytes) {
  for (const generation of bytes.slice(0, -1)) putRewardsEvidenceHistoryGeneration(store, generation);
}
const filesIn = (store) => fs.readdirSync(store).filter((name) => name.endsWith(".json"));
const entriesIn = (store) => fs.readdirSync(path.join(store, "entries"));

describe("S3h store format: entry-level sharing, exact bytes, fail closed (S-1, H1–H3, H6)", () => {
  it("stores a generation as a manifest of shared entries and reconstructs its exact bytes", () => {
    const store = directory("store");
    const { bytes } = lineage({ cards: 12, generations: 3 });
    const first = putRewardsEvidenceHistoryGeneration(store, bytes[0]);
    expect(first).toMatchObject({ created: true, repaired: false, format: "manifest", entriesCreated: 12 });
    for (const generation of bytes.slice(1, 3)) putRewardsEvidenceHistoryGeneration(store, generation);
    // Each observation is stored once, however many generations carry it.
    const retainedEntries = new Set(bytes.slice(1, 3).flatMap((generation) => JSON.parse(generation).retainedHistory
      .map((entry) => sha256(JSON.stringify(entry)))));
    expect(retainedEntries.size).toBe(12);
    const manifest = JSON.parse(fs.readFileSync(path.join(store, sha256(bytes[2]) + ".json")));
    expect(manifest).toMatchObject({ $rewardsEvidenceHistoryManifest: 1, byteLength: bytes[2].length, serialization: "json-2-space-lf" });
    expect(manifest.body.retainedHistory.$entries).toHaveLength(12);
    for (const generation of bytes.slice(0, 3)) {
      const resolved = resolveRewardsEvidenceHistoryBytes({ hash: sha256(generation), byteLength: generation.length }, { historyStorePaths: [store] });
      expect(resolved.bytes.equals(generation)).toBe(true);
    }
    // Idempotent: nothing is rewritten, and no temporary file is left behind.
    expect(putRewardsEvidenceHistoryGeneration(store, bytes[1])).toMatchObject({ created: false, repaired: false });
    expect(fs.readdirSync(store).filter((name) => name.startsWith(".tmp-"))).toEqual([]);
  });

  it("stores bytes that a manifest would not reproduce whole, and still resolves them exactly", () => {
    const store = directory("store");
    const compact = Buffer.from(JSON.stringify({ observations: [observation("Compact", "x")] }));
    expect(putRewardsEvidenceHistoryGeneration(store, compact)).toMatchObject({ format: "whole" });
    expect(fs.readFileSync(path.join(store, sha256(compact) + ".json")).equals(compact)).toBe(true);
    expect(resolveRewardsEvidenceHistoryBytes({ hash: sha256(compact) }, { historyStorePaths: [store] }).bytes.equals(compact)).toBe(true);
    const lookalike = serialize({ observations: { $entries: [] } });
    expect(putRewardsEvidenceHistoryGeneration(store, lookalike)).toMatchObject({ format: "whole" });
  });

  it("refuses a missing, corrupt or substituted file, naming the file; nothing is substituted", () => {
    const store = directory("store");
    const { bytes, targets, top } = lineage({ generations: 3 });
    storeLineage(store, bytes);
    const validate = () => validateReconciledRewardsEvidenceHistory({ artifact: top, targets, historyStorePaths: [store] });
    expect(validate()).toEqual({ valid: true, errors: [] });
    const parentHash = sha256(bytes[2]);
    const manifestFile = path.join(store, parentHash + ".json");
    const manifestBytes = fs.readFileSync(manifestFile);
    // Missing generation file.
    fs.rmSync(manifestFile);
    expect(validate().errors).toEqual(["RECONCILIATION_PREDECESSOR_UNAVAILABLE:" + parentHash]);
    // Substituted: another real generation's exact bytes under this name.
    fs.writeFileSync(manifestFile, bytes[1]);
    expect(validate().errors).toEqual(["RECONCILIATION_PREDECESSOR_CORRUPT:" + parentHash]);
    // Substituted at the same length: only the hash tells them apart.
    const sameLength = Buffer.from(bytes[2].toString("utf8").replace("retained-", "retainEd-"));
    expect(sameLength.length).toBe(bytes[2].length);
    fs.writeFileSync(manifestFile, sameLength);
    expect(validate().errors).toEqual(["RECONCILIATION_PREDECESSOR_CORRUPT:" + parentHash]);
    expect(resolveRewardsEvidenceHistoryBytes({ hash: parentHash, byteLength: bytes[2].length },
      { historyBytesBySha256: new Map([[parentHash, sameLength]]), historyStorePaths: [] }).error)
      .toBe("RECONCILIATION_PREDECESSOR_CORRUPT:" + parentHash);
    // Corrupt manifest (one entry hash swapped for another real entry).
    const manifest = JSON.parse(manifestBytes);
    const [firstEntry, secondEntry] = manifest.body.retainedHistory.$entries;
    manifest.body.retainedHistory.$entries[0] = secondEntry;
    fs.writeFileSync(manifestFile, JSON.stringify(manifest));
    expect(validate().errors).toEqual(["RECONCILIATION_PREDECESSOR_CORRUPT:" + parentHash]);
    // A manifest that still reconstructs the generation but is not its one serialization is corrupt too.
    fs.writeFileSync(manifestFile, Buffer.concat([manifestBytes, Buffer.from(" ")]));
    expect(validate().errors).toEqual(["RECONCILIATION_PREDECESSOR_CORRUPT:" + parentHash]);
    const inlined = JSON.parse(manifestBytes);
    inlined.body.policyDebt = [];
    fs.writeFileSync(manifestFile, JSON.stringify(inlined) + "\n");
    expect(validate().errors).toEqual(["RECONCILIATION_PREDECESSOR_CORRUPT:" + parentHash]);
    fs.writeFileSync(manifestFile, manifestBytes);
    expect(validate()).toEqual({ valid: true, errors: [] });
    // A missing or a corrupt entry names the entry.
    const entryFile = path.join(store, "entries", firstEntry + ".json");
    const entryBytes = fs.readFileSync(entryFile);
    fs.rmSync(entryFile);
    expect(validate().errors).toEqual([`RECONCILIATION_PREDECESSOR_UNAVAILABLE:${parentHash}/entries/${firstEntry}`]);
    fs.writeFileSync(entryFile, Buffer.concat([entryBytes, Buffer.from(" ")]));
    expect(validate().errors).toEqual([`RECONCILIATION_PREDECESSOR_CORRUPT:${parentHash}/entries/${firstEntry}`]);
    // An entry in another serialization under its own hash (a manifest naming it would still
    // reconstruct the generation) is refused: entries are accepted in their one serialization only.
    const spaced = Buffer.from(JSON.stringify(JSON.parse(entryBytes), null, 1));
    fs.writeFileSync(path.join(store, "entries", sha256(spaced) + ".json"), spaced);
    const aliased = JSON.parse(manifestBytes);
    aliased.body.retainedHistory.$entries[0] = sha256(spaced);
    fs.writeFileSync(manifestFile, JSON.stringify(aliased) + "\n");
    fs.writeFileSync(entryFile, entryBytes);
    expect(validate().errors).toEqual([`RECONCILIATION_PREDECESSOR_CORRUPT:${parentHash}/entries/${sha256(spaced)}`]);
    fs.writeFileSync(manifestFile, manifestBytes);
    // A put repairs it (content addressing makes that safe), and the lineage is valid again.
    fs.rmSync(manifestFile);
    expect(putRewardsEvidenceHistoryGeneration(store, bytes[2])).toMatchObject({ created: true });
    expect(fs.readFileSync(entryFile).equals(entryBytes)).toBe(true);
    expect(validate()).toEqual({ valid: true, errors: [] });
  });

  it("H5: the walk refuses a cycle and a lineage longer than its bound", () => {
    const chain = { A: "B", B: "C", C: "A" };
    const step = (name) => ({ record: name, parent: { hash: name + "-hash", value: chain[name] } });
    // A → B → C → A: A's hash is seen again.
    expect(walkRewardsEvidenceHistory("A", (name) => ({ record: name, parent: { hash: chain[name], value: chain[name] } }), { topHash: "A" }))
      .toEqual({ records: ["A", "B", "C"], error: "RECONCILIATION_PREDECESSOR_CYCLE" });
    expect(walkRewardsEvidenceHistory("A", step, { maxGenerations: 2 }).error).toBe("RECONCILIATION_PREDECESSOR_CHAIN_TOO_LONG");
    const endless = (index) => ({ record: null, parent: { hash: "h" + index, value: index + 1 } });
    expect(walkRewardsEvidenceHistory(0, endless, { maxGenerations: 1_000 })).toMatchObject({ error: "RECONCILIATION_PREDECESSOR_CHAIN_TOO_LONG" });
  });
});

describe("S3h memo: cached checks never mask missing data or a changed context (C-4, H7, H8)", () => {
  it("re-resolves every predecessor on a hit, caches valid results only, and keys on targets and TEST acceptance", () => {
    const store = directory("store");
    const { bytes, targets, top } = lineage({ generations: 4 });
    storeLineage(store, bytes);
    clearRewardsEvidenceHistoryMemo();
    const validate = (extra = {}) => validateReconciledRewardsEvidenceHistory({ artifact: top, targets, historyStorePaths: [store], ...extra });
    expect(validate()).toEqual({ valid: true, errors: [] });
    // The top is never memoized; its three reconciled ancestors are.
    expect(rewardsEvidenceHistoryMemoSize()).toBe(3);
    expect(validate()).toEqual({ valid: true, errors: [] });
    expect(rewardsEvidenceHistoryMemoSize()).toBe(3);
    // A cached ancestor whose file disappears is refused on the next call.
    const deep = path.join(store, sha256(bytes[1]) + ".json");
    const saved = fs.readFileSync(deep);
    fs.rmSync(deep);
    expect(validate().errors).toEqual(["RECONCILIATION_PREDECESSOR_INELIGIBLE:RECONCILIATION_PREDECESSOR_INELIGIBLE:"
      + "RECONCILIATION_PREDECESSOR_UNAVAILABLE:" + sha256(bytes[1])]);
    fs.writeFileSync(deep, saved);
    expect(validate()).toEqual({ valid: true, errors: [] });
    // Other targets are other keys: recomputed, refused, and the failures are not cached.
    const moved = targets.map((entry, index) => (index === 0 ? { ...entry, sourceUrl: entry.sourceUrl + "/moved" } : entry));
    // Only the first generation is judged against a moved target (the later ones carry retained
    // history only), so under the new key the two later ancestors are valid and cached, the failing
    // one is not, and the refusal is the same on every call.
    const refused = validate({ targets: moved });
    expect(refused.valid).toBe(false);
    expect(refused.errors.every((error) => error.startsWith("RECONCILIATION_PREDECESSOR_INELIGIBLE:"))).toBe(true);
    expect(rewardsEvidenceHistoryMemoSize()).toBe(5);
    expect(validate({ targets: moved })).toEqual(refused);
    expect(rewardsEvidenceHistoryMemoSize()).toBe(5);
    // TEST acceptance is part of the key.
    expect(validate({ acceptTestAcquisition: true })).toEqual({ valid: true, errors: [] });
    expect(rewardsEvidenceHistoryMemoSize()).toBe(8);
    // Review M-1: the same targets array changed in place is a different key, never a cached answer.
    const reused = structuredClone(targets);
    expect(validate({ targets: reused })).toEqual({ valid: true, errors: [] });
    reused[0].sourceUrl += "/moved-in-place";
    expect(validate({ targets: reused })).toEqual(refused);
  });
});

describe("S3h import and transfer (H9, H10)", () => {
  it("imports an embedded (S3e–S3g) lineage losslessly, each ancestor addressable, idempotently", () => {
    const { bytes } = lineage({ generations: 2 });
    // The S3g format: each child embeds its parent's exact bytes (which embed theirs).
    const embeddedBytes = [bytes[0]];
    for (const generation of bytes.slice(1)) {
      const artifact = JSON.parse(generation);
      delete artifact.predecessorReference;
      artifact.predecessorEnvelope = { schemaVersion: 1, parentArtifactHash: sha256(embeddedBytes.at(-1)),
        parentArtifactBytesBase64: embeddedBytes.at(-1).toString("base64") };
      embeddedBytes.push(serialize(artifact));
    }
    const store = directory("store");
    const imported = importRewardsEvidenceHistory({ artifactBytes: embeddedBytes[2], storePath: store });
    expect(imported).toEqual([sha256(embeddedBytes[1]), sha256(embeddedBytes[0])]);
    for (const generation of embeddedBytes.slice(0, 2)) {
      expect(resolveRewardsEvidenceHistoryBytes({ hash: sha256(generation), byteLength: generation.length }, { historyStorePaths: [store] })
        .bytes.equals(generation)).toBe(true);
    }
    const before = [...filesIn(store), ...entriesIn(store)].sort();
    expect(importRewardsEvidenceHistory({ artifactBytes: embeddedBytes[2], storePath: store })).toEqual(imported);
    expect([...filesIn(store), ...entriesIn(store)].sort()).toEqual(before);
    expect(predecessorLinkOf(JSON.parse(embeddedBytes[2]))).toMatchObject({ kind: "embedded", hash: sha256(embeddedBytes[1]) });
  });

  it("validates from a clean directory holding only the top artifact and a copy of the store", () => {
    const store = directory("store");
    const { bytes, targets } = lineage({ generations: 5 });
    storeLineage(store, bytes);
    const clean = directory("transfer");
    fs.writeFileSync(path.join(clean, "top.json"), bytes.at(-1));
    fs.cpSync(store, path.join(clean, "history"), { recursive: true });
    fs.rmSync(store, { recursive: true });
    const artifact = JSON.parse(fs.readFileSync(path.join(clean, "top.json")));
    expect(validateReconciledRewardsEvidenceHistory({ artifact, targets, historyStorePaths: [path.join(clean, "history")] }))
      .toEqual({ valid: true, errors: [] });
    expect(rewardsEvidenceHistoryClosure({ artifactBytes: bytes.at(-1), historyStorePaths: [path.join(clean, "history")] }))
      .toMatchObject({ ancestors: bytes.slice(0, -1).map(sha256).reverse(), error: null });
  });
});

function git(repository, ...args) {
  return execFileSync("git", args, { cwd: repository, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

describe("S3h committed history and recovery before commit (C-3)", () => {
  it("review R3-2: a canonical write refuses, before any fetch or write, a parent that is not HEAD's canonical blob (D-1)", async () => {
    const canonicalPath = path.join(ROOT, "catalog/evidence/rewards-evidence-observations.json");
    const before = fs.readFileSync(canonicalPath);
    // Not HEAD's blob, and not the canonical file's content either: were D-1 ever removed, the run would
    // still stop at its input check (parent bytes that do not match the parent), before any selection,
    // fetch, publish or write. The test can never reach the network.
    const head = JSON.parse(execFileSync("git", ["show", "HEAD:catalog/evidence/rewards-evidence-observations.json"], { cwd: ROOT,
      maxBuffer: 64 << 20 }).toString("utf8"));
    const notHead = Buffer.from(JSON.stringify({ ...head, s3hDurabilityProbe: true }, null, 2) + "\n");
    await expect(runRewardsEvidenceAudit({ mode: "write", reconciliation: { parentArtifactBytes: notHead } }))
      .rejects.toMatchObject({ code: "REWARDS_EVIDENCE_HISTORY_NOT_DURABLE" });
    expect(fs.readFileSync(canonicalPath).equals(before)).toBe(true);
  });


  it("proves the exact referenced bytes are committed; survives git clean through recovery from HEAD", () => {
    const repository = directory("repo");
    git(repository, "init", "-q");
    git(repository, "config", "user.email", "test@example.invalid");
    git(repository, "config", "user.name", "S3h test");
    git(repository, "commit", "-q", "--allow-empty", "-m", "init");
    const evidence = path.join(repository, "catalog/evidence");
    fs.mkdirSync(evidence, { recursive: true });
    const canonical = path.join(evidence, "rewards-evidence-observations.json");
    const store = path.join(evidence, "history");
    const { bytes } = lineage({ generations: 3 });
    // Generation 1 is the committed canonical file; its own parent (the root) is committed in the store.
    putRewardsEvidenceHistoryGeneration(store, bytes[0]);
    fs.writeFileSync(canonical, bytes[1]);
    expect(rewardsEvidenceHistoryWriteDurabilityErrors({ artifactPath: canonical, parentBytes: bytes[1], storePath: store }))
      .toEqual(expect.arrayContaining([expect.stringMatching(/^REWARDS_EVIDENCE_HISTORY_PARENT_UNCOMMITTED:/u),
        expect.stringMatching(/^REWARDS_EVIDENCE_HISTORY_UNTRACKED:catalog\/evidence\/history\//u)]));
    git(repository, "add", "-A");
    git(repository, "commit", "-q", "-m", "generation 1");
    expect(rewardsEvidenceHistoryWriteDurabilityErrors({ artifactPath: canonical, parentBytes: bytes[1], storePath: store })).toEqual([]);
    // The write: the parent is put, the child becomes the canonical file; neither is committed yet.
    putRewardsEvidenceHistoryGeneration(store, bytes[1]);
    fs.writeFileSync(canonical, bytes[2]);
    const untracked = rewardsEvidenceHistoryCommitErrors({ artifactBytes: bytes[2], storePath: store });
    expect(untracked).toContain(`REWARDS_EVIDENCE_HISTORY_UNTRACKED:catalog/evidence/history/${sha256(bytes[1])}.json`);
    // `git clean` removes the untracked put; the lineage is then unavailable, naming what is missing.
    git(repository, "clean", "-fdxq");
    expect(fs.existsSync(path.join(store, sha256(bytes[1]) + ".json"))).toBe(false);
    expect(rewardsEvidenceHistoryClosure({ artifactBytes: bytes[2], historyStorePaths: [store] }).error)
      .toBe("RECONCILIATION_PREDECESSOR_UNAVAILABLE:" + sha256(bytes[1]));
    // Recovery: the parent is HEAD's canonical blob, verified by hash, and put again.
    expect(recoverRewardsEvidenceHistory({ artifactBytes: bytes[2], artifactPath: canonical, storePath: store }))
      .toEqual({ restored: [sha256(bytes[1])], error: null });
    expect(rewardsEvidenceHistoryClosure({ artifactBytes: bytes[2], historyStorePaths: [store] }).error).toBeNull();
    git(repository, "add", "-A");
    git(repository, "commit", "-q", "-m", "generation 2");
    expect(rewardsEvidenceHistoryCommitErrors({ artifactBytes: bytes[2], storePath: store })).toEqual([]);
    // Tracked is not enough: the working bytes must be the committed blob.
    const manifestFile = path.join(store, sha256(bytes[1]) + ".json");
    fs.writeFileSync(manifestFile, bytes[1]);
    expect(rewardsEvidenceHistoryCommitErrors({ artifactBytes: bytes[2], storePath: store }))
      .toEqual([`REWARDS_EVIDENCE_HISTORY_UNCOMMITTED_BYTES:catalog/evidence/history/${sha256(bytes[1])}.json`]);
    git(repository, "checkout", "--", ".");
    // Review L-1: a failure nothing committed can repair ends at once, and writes nothing.
    const wrongLength = JSON.parse(bytes[2]);
    wrongLength.predecessorReference.parentByteLength += 1;
    const started = Date.now();
    expect(recoverRewardsEvidenceHistory({ artifactBytes: serialize(wrongLength), artifactPath: canonical, storePath: store }))
      .toEqual({ restored: [], error: "RECONCILIATION_PREDECESSOR_CORRUPT:" + sha256(bytes[1]) });
    expect(Date.now() - started).toBeLessThan(5_000);
    // Review R3-1: a damaged store file whose exact bytes are HEAD's canonical blob is repaired, and
    // that repair is reported as restored, not as a failure.
    fs.writeFileSync(canonical, bytes[1]);
    git(repository, "commit", "-q", "-am", "canonical = generation 1");
    const damaged = path.join(store, sha256(bytes[1]) + ".json");
    fs.writeFileSync(damaged, JSON.stringify({ corrupt: true }));
    expect(recoverRewardsEvidenceHistory({ artifactBytes: bytes[2], artifactPath: canonical, storePath: store }))
      .toEqual({ restored: [sha256(bytes[1])], error: null });
    expect(rewardsEvidenceHistoryCommitErrors({ artifactBytes: bytes[2], storePath: store })).toEqual([]);
    // A lost committed entry is restored from HEAD's store.
    const entry = entriesIn(store)[0];
    fs.rmSync(path.join(store, "entries", entry));
    expect(recoverRewardsEvidenceHistory({ artifactBytes: bytes[2], artifactPath: canonical, storePath: store }).error).toBeNull();
    expect(rewardsEvidenceHistoryCommitErrors({ artifactBytes: bytes[2], storePath: store })).toEqual([]);
  });
});

describe("S3h-ops recovery of a lost working store: one verified batch, then the lineage walk", () => {
  function committedLineage(generations) {
    const repository = directory("bulk-repo");
    git(repository, "init", "-q");
    git(repository, "config", "user.email", "test@example.invalid");
    git(repository, "config", "user.name", "S3h-ops test");
    const evidence = path.join(repository, "catalog/evidence");
    fs.mkdirSync(evidence, { recursive: true });
    const canonical = path.join(evidence, "rewards-evidence-observations.json");
    const store = path.join(evidence, "history");
    const { bytes } = lineage({ generations });
    // Committed write by write: each canonical file with its parent's put (D-1 between runs).
    fs.writeFileSync(canonical, bytes[0]);
    git(repository, "add", "-A");
    git(repository, "commit", "-q", "-m", "root");
    for (let index = 1; index < bytes.length; index += 1) {
      putRewardsEvidenceHistoryGeneration(store, bytes[index - 1]);
      fs.writeFileSync(canonical, bytes[index]);
      git(repository, "add", "-A");
      git(repository, "commit", "-q", "-m", "generation " + index);
    }
    return { repository, canonical, store, bytes };
  }
  const committedStoreFiles = (repository) => git(repository, "ls-tree", "-r", "--name-only", "HEAD", "--", "catalog/evidence/history").trim().split("\n").filter(Boolean);

  it("restores every missing committed file in one pass (including one outside this lineage), verified; the store equals HEAD", () => {
    const { repository, canonical, store, bytes } = committedLineage(6);
    // A committed store file this lineage never names: only the batch pass can restore it.
    const other = lineage({ cards: 3, generations: 1 }).bytes[0];
    const orphan = putRewardsEvidenceHistoryGeneration(store, other);
    git(repository, "add", "-A");
    git(repository, "commit", "-q", "-m", "an unrelated committed generation");
    const committed = committedStoreFiles(repository);
    fs.rmSync(store, { recursive: true, force: true });
    const recovered = recoverRewardsEvidenceHistory({ artifactBytes: bytes.at(-1), artifactPath: canonical, storePath: store });
    expect(recovered.error).toBeNull();
    expect(recovered.restored).toContain(orphan.hash);
    expect(recovered.restored.length).toBe(committed.length);
    expect(git(repository, "status", "--porcelain", "--", "catalog").trim()).toBe("");
    expect(rewardsEvidenceHistoryClosure({ artifactBytes: bytes.at(-1), historyStorePaths: [store] }).error).toBeNull();
    expect(rewardsEvidenceHistoryCommitErrors({ artifactBytes: bytes.at(-1), storePath: store })).toEqual([]);
  });

  it("never publishes a committed entry or manifest that does not verify; the lineage walk then names it", () => {
    const { repository, canonical, store, bytes } = committedLineage(3);
    const entry = entriesIn(store)[0];
    const entryFile = path.join(store, "entries", entry);
    fs.writeFileSync(entryFile, "{\"tampered\":true}");
    git(repository, "commit", "-q", "-am", "a wrong blob under an entry's content address");
    fs.rmSync(store, { recursive: true, force: true });
    const recovered = recoverRewardsEvidenceHistory({ artifactBytes: bytes.at(-1), artifactPath: canonical, storePath: store });
    expect(fs.existsSync(entryFile)).toBe(false);
    expect(recovered.restored).not.toContain("entries/" + entry.replace(/\.json$/u, ""));
    expect(recovered.error).toMatch(new RegExp(`^RECONCILIATION_PREDECESSOR_UNAVAILABLE:[a-f0-9]{64}/entries/${entry.replace(/\.json$/u, "")}$`, "u"));

    const second = committedLineage(3);
    const manifest = filesIn(second.store)[0];
    const manifestFile = path.join(second.store, manifest);
    const parsed = JSON.parse(fs.readFileSync(manifestFile, "utf8"));
    parsed.byteLength += 1;
    fs.writeFileSync(manifestFile, JSON.stringify(parsed) + "\n");
    git(second.repository, "commit", "-q", "-am", "a manifest that no longer reconstructs its generation");
    fs.rmSync(second.store, { recursive: true, force: true });
    const again = recoverRewardsEvidenceHistory({ artifactBytes: second.bytes.at(-1), artifactPath: second.canonical, storePath: second.store });
    expect(fs.existsSync(manifestFile)).toBe(false);
    expect(again.error).not.toBeNull();
  });
});

function parserRoot(name, { lockPackages, installed }) {
  const root = directory(name);
  for (const file of ["scripts/catalog-rewards-evidence-audit.mjs", "scripts/catalog-rewards-evidence-security.mjs", "shared/restrictedRewardPrograms.js"]) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.copyFileSync(path.join(ROOT, file), path.join(root, file));
  }
  fs.writeFileSync(path.join(root, "package-lock.json"), JSON.stringify({ lockfileVersion: 3, packages: { "": {}, ...lockPackages } }));
  for (const [lockPath, version] of Object.entries(installed)) {
    fs.mkdirSync(path.join(root, lockPath), { recursive: true });
    fs.writeFileSync(path.join(root, lockPath, "package.json"), JSON.stringify({ version }));
  }
  return root;
}
const locked = (version, extra = {}) => ({ version, integrity: "sha512-" + version, ...extra });
const JSDOM_LOCK = {
  "node_modules/jsdom": locked("28.1.0", { dependencies: { a: "^1", c: "^3" }, peerDependencies: { canvas: "^3" },
    peerDependenciesMeta: { canvas: { optional: true } } }),
  "node_modules/a": locked("1.0.0", { dependencies: { b: "^2" } }),
  "node_modules/b": locked("1.0.0"),
  "node_modules/a/node_modules/b": locked("2.0.0"),
  // Three levels: jsdom's own nested c needs d, which Node finds in jsdom's node_modules (not c's, not the root's).
  "node_modules/jsdom/node_modules/c": locked("3.0.0", { dependencies: { d: "^2" } }),
  "node_modules/jsdom/node_modules/d": locked("2.5.0"),
  "node_modules/d": locked("1.5.0"),
};
const JSDOM_INSTALLED = { "node_modules/jsdom": "28.1.0", "node_modules/a": "1.0.0", "node_modules/b": "1.0.0", "node_modules/a/node_modules/b": "2.0.0",
  "node_modules/jsdom/node_modules/c": "3.0.0", "node_modules/jsdom/node_modules/d": "2.5.0", "node_modules/d": "1.5.0" };

describe("S3h-ops (PQ-c): jsdom is pinned exactly; an upgrade is a deliberate, reviewed change", () => {
  it("package.json names jsdom's exact version, and it equals the lock's root spec, the locked version and the installed version", () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
    const lock = JSON.parse(fs.readFileSync(path.join(ROOT, "package-lock.json"), "utf8"));
    const spec = manifest.devDependencies?.jsdom ?? manifest.dependencies?.jsdom;
    expect(spec).toMatch(/^\d+\.\d+\.\d+$/u);
    expect(lock.packages[""].devDependencies?.jsdom ?? lock.packages[""].dependencies?.jsdom).toBe(spec);
    expect(lock.packages["node_modules/jsdom"].version).toBe(spec);
    expect(JSON.parse(fs.readFileSync(path.join(ROOT, "node_modules/jsdom/package.json"), "utf8")).version).toBe(spec);
    // The pin is what makes an upgrade deliberate; the identity still refuses any closure change.
    expect(currentRewardsParserExecution().dependencyClosure.packages.find((entry) => entry.path === "node_modules/jsdom").version).toBe(spec);
  });
});

describe("S3h parser dependency identity (schema 4, C-5, H11, H12)", () => {
  it("pins the locked closure resolved the Node way, with optional peers recorded", () => {
    const root = parserRoot("closure", { lockPackages: JSDOM_LOCK, installed: JSDOM_INSTALLED });
    const execution = currentRewardsParserExecution({ root });
    expect(execution.schemaVersion).toBe(4);
    // a's `b` is its own nested 2.0.0, not the hoisted 1.0.0.
    expect(execution.dependencyClosure.packages).toEqual([
      { path: "node_modules/a", version: "1.0.0", integrity: "sha512-1.0.0" },
      { path: "node_modules/a/node_modules/b", version: "2.0.0", integrity: "sha512-2.0.0" },
      { path: "node_modules/jsdom", version: "28.1.0", integrity: "sha512-28.1.0" },
      { path: "node_modules/jsdom/node_modules/c", version: "3.0.0", integrity: "sha512-3.0.0" },
      { path: "node_modules/jsdom/node_modules/d", version: "2.5.0", integrity: "sha512-2.5.0" },
    ]);
    expect(execution.dependencyClosure.optionalDependenciesAbsent).toEqual(["node_modules/jsdom -> canvas"]);
    expect(rewardsParserExecutionUnavailable({ root })).toBeNull();
    // Residual, stated: a same-version edit of an installed file is not detected.
    fs.writeFileSync(path.join(root, "node_modules/a/index.js"), "patched");
    expect(currentRewardsParserExecution({ root }).sourceHash).toBe(execution.sourceHash);
  });

  it("includes an installed optional peer, and refuses one installed but not locked", () => {
    const withCanvas = parserRoot("canvas", { lockPackages: { ...JSDOM_LOCK, "node_modules/canvas": locked("3.1.0") },
      installed: { ...JSDOM_INSTALLED, "node_modules/canvas": "3.1.0" } });
    const execution = currentRewardsParserExecution({ root: withCanvas });
    expect(execution.dependencyClosure.packages.map((entry) => entry.path)).toContain("node_modules/canvas");
    expect(execution.dependencyClosure.optionalDependenciesAbsent).toEqual([]);
    const without = currentRewardsParserExecution({ root: parserRoot("no-canvas", { lockPackages: JSDOM_LOCK, installed: JSDOM_INSTALLED }) });
    expect(execution.dependencyClosure.closureHash).not.toBe(without.dependencyClosure.closureHash);
    // The closure is part of the identity digest a policy records, not only a side field.
    expect(execution.sourceFiles).toEqual(without.sourceFiles);
    expect(execution.sourceHash).not.toBe(without.sourceHash);
    const unlocked = parserRoot("canvas-unlocked", { lockPackages: JSDOM_LOCK, installed: { ...JSDOM_INSTALLED, "node_modules/canvas": "3.1.0" } });
    expect(currentRewardsParserExecution({ root: unlocked })).toBeNull();
    expect(rewardsParserExecutionUnavailable({ root: unlocked })).toBe("PARSER_DEPENDENCY_CLOSURE_MISMATCH:node_modules/canvas");
  });

  it("review L-3: an optional peer Node would load from above the root is a mismatch, not absent", () => {
    const other = path.join(directory("ancestor2"), "inner");
    fs.renameSync(parserRoot("ancestor2-root", { lockPackages: JSDOM_LOCK, installed: JSDOM_INSTALLED }), other);
    fs.mkdirSync(path.join(path.dirname(other), "node_modules/canvas"), { recursive: true });
    fs.writeFileSync(path.join(path.dirname(other), "node_modules/canvas/package.json"), JSON.stringify({ name: "canvas", version: "3.1.0" }));
    expect(currentRewardsParserExecution({ root: other })).toBeNull();
    expect(rewardsParserExecutionUnavailable({ root: other })).toBe("PARSER_DEPENDENCY_CLOSURE_MISMATCH:node_modules/jsdom -> canvas");
  });

  it("fails closed with a distinct diagnosis on an installed version that differs from the lock", () => {
    const drifted = parserRoot("drift", { lockPackages: JSDOM_LOCK, installed: { ...JSDOM_INSTALLED, "node_modules/a/node_modules/b": "2.0.1" } });
    expect(currentRewardsParserExecution({ root: drifted })).toBeNull();
    expect(rewardsParserExecutionUnavailable({ root: drifted })).toBe("PARSER_DEPENDENCY_CLOSURE_MISMATCH:node_modules/a/node_modules/b");
    const noLock = parserRoot("no-lock", { lockPackages: JSDOM_LOCK, installed: JSDOM_INSTALLED });
    fs.rmSync(path.join(noLock, "package-lock.json"));
    expect(rewardsParserExecutionUnavailable({ root: noLock })).toBe("PARSER_DEPENDENCY_CLOSURE_MISMATCH:package-lock.json");
    const noSources = parserRoot("no-sources", { lockPackages: JSDOM_LOCK, installed: JSDOM_INSTALLED });
    fs.rmSync(path.join(noSources, "shared"), { recursive: true });
    expect(rewardsParserExecutionUnavailable({ root: noSources })).toBe("PARSER_EXECUTION_UNAVAILABLE");
  });

  it("H12: a lineage recorded under schema 3 (or another closure) is refused with one diagnosis, never blessed", () => {
    const current = currentRewardsParserExecution();
    const { bytes, targets } = lineage({ generations: 1 });
    const policy = resolveGovernedRewardsEvidencePolicy({ parentObservations: JSON.parse(bytes[0]).observations, targets, parserExecution: current });
    const schema3 = structuredClone(policy);
    schema3.parserSourceIdentity = { schemaVersion: 3, algorithmVersion: current.algorithmVersion, sourceFiles: current.sourceFiles,
      sourceHash: "3".repeat(64) };
    for (const [recorded, expected] of [
      [schema3, /^RECONCILIATION_EVALUATOR_IDENTITY_CHANGED:PARSER_EXECUTION_SCHEMA_3_TO_4,dependency:node_modules\//u],
      [{ ...structuredClone(policy), parserSourceIdentity: { ...structuredClone(current), dependencyClosure: {
        ...structuredClone(current.dependencyClosure), packages: current.dependencyClosure.packages.map((entry) =>
          (entry.path === "node_modules/jsdom" ? { ...entry, version: "28.0.0" } : entry)) } } },
      /^RECONCILIATION_EVALUATOR_IDENTITY_CHANGED:dependency:node_modules\/jsdom$/u],
    ]) {
      // Written under the running identity, then recorded as if written under the older one.
      const child = reconcileRewardsEvidenceHistory({ parentArtifact: JSON.parse(bytes[0]), parentArtifactBytes: bytes[0],
        parentArtifactHash: sha256(bytes[0]), targets, policy, asOf: AS_OF });
      child.reconciliationPolicy = recorded;
      const result = validateReconciledRewardsEvidenceHistory({ artifact: child, targets,
        historyBytesBySha256: new Map([[sha256(bytes[0]), bytes[0]]]), historyStorePaths: [] });
      expect(result.valid).toBe(false);
      expect(result.errors).toHaveLength(1);
      expect(result.errors[0]).toMatch(expected);
      expect(evaluatorSourceChange(child).join(",")).toBe(result.errors[0].slice("RECONCILIATION_EVALUATOR_IDENTITY_CHANGED:".length));
    }
  });
});
