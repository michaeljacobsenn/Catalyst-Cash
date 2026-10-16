// Local pilot inspection only: never opens the original SQLite file through SQLite or runs migrations.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

const fail = code => { throw new Error("pilot readonly snapshot: " + code); };
const digest = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const sameStat = (a, b) => ["dev", "ino", "size", "mtimeNs", "ctimeNs", "mode", "uid", "nlink"]
  .every(key => a[key] === b[key]);
function rootStat(root) {
  if (typeof root !== "string" || !path.isAbsolute(root) || path.resolve(root) !== root
    || fs.realpathSync(root) !== root) fail("PRIVATE_CANONICAL_ROOT_REQUIRED");
  const stat = fs.lstatSync(root, { bigint: true });
  if (!stat.isDirectory() || stat.uid !== BigInt(process.getuid()) || (stat.mode & 0o077n) !== 0n)
    fail("PRIVATE_CANONICAL_ROOT_REQUIRED");
  return stat;
}
function read(file, optional = false) {
  let fd;
  try { fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW); }
  catch (error) { if (optional && error.code === "ENOENT") return null; fail("PRIVATE_REGULAR_FILE_REQUIRED"); }
  try {
    const before = fs.fstatSync(fd, { bigint: true });
    if (!before.isFile() || before.uid !== BigInt(process.getuid()) || before.nlink !== 1n
      || (before.mode & 0o077n) !== 0n || before.size > 256n * 1024n * 1024n)
      fail("PRIVATE_REGULAR_FILE_REQUIRED");
    const bytes = fs.readFileSync(fd), after = fs.fstatSync(fd, { bigint: true });
    const named = fs.lstatSync(file, { bigint: true });
    if (!sameStat(before, after) || !sameStat(after, named) || BigInt(bytes.length) !== after.size)
      fail("SOURCE_CHANGED");
    return { bytes, stat: after, sha256: digest(bytes) };
  } finally { fs.closeSync(fd); }
}
function capture(root) {
  const directory = rootStat(root), file = path.join(root, "catalog-control.sqlite");
  // A rollback journal needs its writer/recovery owner. Diagnostics must never recover it.
  if (fs.lstatSync(file + "-journal", { throwIfNoEntry: false })) fail("JOURNAL_REQUIRES_RECONCILIATION");
  const database = read(file), wal = read(file + "-wal", true);
  if (database.bytes.length < 100 || database.bytes.subarray(0, 16).toString() !== "SQLite format 3\0")
    fail("SQLITE_HEADER_REQUIRED");
  if (!sameStat(directory, rootStat(root))) fail("SOURCE_CHANGED");
  return { directory, database, wal };
}
function assertSame(a, b) {
  if (!sameStat(a.directory, b.directory)) fail("SOURCE_CHANGED");
  for (const name of ["database", "wal"]) {
    if (Boolean(a[name]) !== Boolean(b[name]) || (a[name]
      && (!sameStat(a[name].stat, b[name].stat) || !a[name].bytes.equals(b[name].bytes)))) fail("SOURCE_CHANGED");
  }
}
/**
 * Trusted internal inspector only. Copy the complete stable DB/WAL pair into private TEMP,
 * then open that copy read-only. WAL sidecar recovery may touch TEMP, never the original root.
 * Artifacts stay under the original stateRoot for the unchanged native verifying readers.
 * No result is a capability, native-ledger brand, live currentness or signing permission.
 */
export async function inspectPilotReadonlySnapshot(stateRoot, inspect) {
  if (typeof inspect !== "function") fail("TRUSTED_INSPECTOR_REQUIRED");
  const before = capture(stateRoot);
  assertSame(before, capture(stateRoot));
  const temporary = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "pilot-readonly-snapshot-"));
  fs.chmodSync(temporary, 0o700);
  let db;
  try {
    const file = path.join(temporary, "catalog-control.sqlite");
    fs.writeFileSync(file, before.database.bytes, { mode: 0o600, flag: "wx" });
    if (before.wal) fs.writeFileSync(file + "-wal", before.wal.bytes, { mode: 0o600, flag: "wx" });
    assertSame(before, capture(stateRoot));
    db = new DatabaseSync(file, { readOnly: true, allowExtension: false });
    db.exec("PRAGMA query_only=ON; PRAGMA trusted_schema=OFF");
    if (db.prepare("PRAGMA quick_check").get()?.quick_check !== "ok") fail("SQLITE_SNAPSHOT_INVALID");
    const value = await inspect(Object.freeze({ db, stateRoot }));
    assertSame(before, capture(stateRoot));
    return Object.freeze({ value, observation: Object.freeze({
      type: "pilot-readonly-database-snapshot", databaseSha256: before.database.sha256,
      walSha256: before.wal?.sha256 ?? null, executionAuthority: false, claimAllowed: false,
      liveCurrentnessQualified: false,
    }) });
  } finally {
    try { db?.close(); } finally { fs.rmSync(temporary, { recursive: true, force: true }); }
  }
}
