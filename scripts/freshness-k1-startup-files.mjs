// Closed-SQLite TEST startup comparison only. This module executes nothing and grants no authority.
import crypto from "node:crypto";
import path from "node:path";
import { assertK1OriginalFailedStartupSql } from "./freshness-k1-startup-sql.mjs";
const hash = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const fail = () => { throw Object.assign(new Error("K1_TEST_STARTUP_FILES_REFUSED"), { code: "K1_TEST_STARTUP_FILES_REFUSED" }); };
const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const sameIdentity = (a, b, length) => equal(a.identity.slice(0, length), b.identity.slice(0, length));
function privateEntry(value, kind, uid) {
  if (!value || value.kind !== kind || !Array.isArray(value.identity) || value.identity.length !== 8
    || value.identity.some(part => typeof part !== "string" || !/^[0-9]+$/.test(part))
    || value.identity[2] !== uid || BigInt(value.identity[3]) !== BigInt(kind === "file" ? 0o100600 : 0o40700)
    || kind === "file" && (value.identity[4] !== "1" || !/^[a-f0-9]{64}$/.test(value.sha256 ?? ""))) fail();
}
/** Complete typed SQL equality precedes the sole database-file physical-byte allowance. No WAL/SHM allowance exists. */
export function assertK1OriginalFailedStartupFiles({ before, after, stateRoot, proofPath, frame, logicalBefore, logicalAfter, sourceIds }) {
  assertK1OriginalFailedStartupSql({ before: logicalBefore, after: logicalAfter, frame, sourceIds });
  if (!(before instanceof Map) || !(after instanceof Map) || typeof stateRoot !== "string" || !path.isAbsolute(stateRoot)
    || path.resolve(stateRoot) !== stateRoot || typeof proofPath !== "string"
    || path.dirname(proofPath) !== path.join(stateRoot, "pilot-anchor-renewal", "capture-proofs")
    || !/^accounting-proof-[0-9TZ.-]+-[a-f0-9]{8}\.json$/.test(path.basename(proofPath))
    || typeof frame.proofBytes !== "string" || Buffer.byteLength(frame.proofBytes) > 2048
    || frame.namespace !== path.join(stateRoot, "artifacts", "inflight", frame.attempt.attemptId)
    || frame.failureSucceeded !== true || frame.ledgerClosed !== true || frame.released !== true
    || frame.executionAuthority !== false || frame.captureAllowed !== false) fail();
  const database = path.join(stateRoot, "catalog-control.sqlite"), priorRoot = before.get(stateRoot);
  if (!priorRoot || before.has(proofPath) || before.has(frame.namespace)) fail();
  const uid = priorRoot.identity[2]; privateEntry(priorRoot, "directory", uid);
  // Both sides must be closed: never learn or forgive arbitrary shared-memory/sidecar changes.
  for (const suffix of ["-wal", "-shm", "-journal"])
    if (before.has(database + suffix) || after.has(database + suffix)) fail();
  for (const file of new Set([...before.keys(), ...after.keys()]))
    if (file === path.join(stateRoot, ".run-lock") || file.startsWith(path.join(stateRoot, ".run-lock") + path.sep)) fail();
  const originalDatabase = before.get(database), finalDatabase = after.get(database);
  privateEntry(originalDatabase, "file", uid); privateEntry(finalDatabase, "file", uid);
  if (!sameIdentity(originalDatabase, finalDatabase, 5)) fail(); // Same inode/owner/mode/link count; only committed physical layout may vary.
  const expected = new Map(before), touched = new Set([stateRoot, path.dirname(proofPath), path.dirname(frame.namespace)]);
  const dirs = [path.join(stateRoot, "artifacts"), ...["inflight", "attempts", "diagnostics"].map(name => path.join(stateRoot, "artifacts", name)),
    path.dirname(proofPath), frame.namespace];
  for (const folder of dirs) {
    const current = after.get(folder), prior = before.get(folder);
    privateEntry(current, "directory", uid);
    if (prior) {
      if (folder === frame.namespace || !sameIdentity(prior, current, 4)) fail();
    } else {
      expected.set(folder, current); touched.add(path.dirname(folder));
    }
  }
  for (const folder of touched) {
    const current = after.get(folder), prior = expected.get(folder);
    privateEntry(current, "directory", uid);
    if (!prior || !sameIdentity(prior, current, 4)) fail();
    expected.set(folder, current); // Only original operations' exact parents may have size/link/time metadata changes.
  }
  const proof = after.get(proofPath); privateEntry(proof, "file", uid);
  if (proof.sha256 !== hash(frame.proofBytes) || proof.identity[5] !== String(Buffer.byteLength(frame.proofBytes))) fail();
  expected.set(proofPath, proof); expected.set(database, finalDatabase);
  const ordered = rows => [...rows].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
  if (!equal(ordered(expected), ordered(after))) fail();
}
