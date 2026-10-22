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
function capture(root, retentionBoundary = false) {
  const directory = rootStat(root), file = path.join(root, "catalog-control.sqlite");
  // A rollback journal needs its writer/recovery owner. Diagnostics must never recover it.
  if (fs.lstatSync(file + "-journal", { throwIfNoEntry: false })) fail("JOURNAL_REQUIRES_RECONCILIATION");
  const database = read(file), wal = read(file + "-wal", true);
  const shm = retentionBoundary ? read(file + "-shm", true) : null;
  if (retentionBoundary && Boolean(wal) !== Boolean(shm)) fail("SQLITE_SIDECARS_UNPAIRED");
  if (database.bytes.length < 100 || database.bytes.subarray(0, 16).toString() !== "SQLite format 3\0")
    fail("SQLITE_HEADER_REQUIRED");
  if (!sameStat(directory, rootStat(root))) fail("SOURCE_CHANGED");
  return { directory, database, wal, ...(retentionBoundary ? { shm } : {}) };
}
function assertSame(a, b) {
  if (!sameStat(a.directory, b.directory)) fail("SOURCE_CHANGED");
  for (const name of ["database", "wal", ...(Object.hasOwn(a, "shm") ? ["shm"] : [])]) {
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
async function inspectSnapshot(stateRoot, inspect, retentionBoundary = false) {
  if (typeof inspect !== "function") fail("TRUSTED_INSPECTOR_REQUIRED");
  const before = capture(stateRoot, retentionBoundary);
  assertSame(before, capture(stateRoot, retentionBoundary));
  const temporary = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "pilot-readonly-snapshot-"));
  fs.chmodSync(temporary, 0o700);
  let db;
  try {
    const file = path.join(temporary, "catalog-control.sqlite");
    fs.writeFileSync(file, before.database.bytes, { mode: 0o600, flag: "wx" });
    if (before.wal) fs.writeFileSync(file + "-wal", before.wal.bytes, { mode: 0o600, flag: "wx" });
    assertSame(before, capture(stateRoot, retentionBoundary));
    db = new DatabaseSync(file, { readOnly: true, allowExtension: false });
    db.exec("PRAGMA query_only=ON; PRAGMA trusted_schema=OFF");
    if (db.prepare("PRAGMA quick_check").get()?.quick_check !== "ok") fail("SQLITE_SNAPSHOT_INVALID");
    const value = await inspect(Object.freeze({ db, stateRoot }));
    assertSame(before, capture(stateRoot, retentionBoundary));
    return Object.freeze({ value, observation: Object.freeze({
      type: "pilot-readonly-database-snapshot", databaseSha256: before.database.sha256,
      walSha256: before.wal?.sha256 ?? null,
      ...(retentionBoundary ? { sourceFiles: Object.freeze(Object.fromEntries(["database", "wal", "shm"].map(name => {
        const source = before[name];
        return [name, source ? Object.freeze({ byteLength: source.bytes.length, sha256: source.sha256,
          identity: Object.freeze(Object.fromEntries(["dev", "ino", "size", "mtimeNs", "ctimeNs", "mode", "uid", "nlink"]
            .map(key => [key, String(source.stat[key])]))) }) : null];
      }))) } : {}), executionAuthority: false, claimAllowed: false,
      liveCurrentnessQualified: false,
    }) });
  } finally {
    try { db?.close(); } finally { fs.rmSync(temporary, { recursive: true, force: true }); }
  }
}

/** Existing diagnostic API keeps its original DB/WAL-only observation shape. */
export function inspectPilotReadonlySnapshot(stateRoot, inspect) { return inspectSnapshot(stateRoot, inspect); }

const quoteSqlIdentifier = value => '"' + value.replaceAll('"', '""') + '"';
const freezeLogical = value => {
  if (value && typeof value === "object") { for (const child of Object.values(value)) freezeLogical(child); Object.freeze(value); }
  return value;
};
function logicalDatabase(db) {
  let encodedBytes = 0, rowCount = 0, rawBytes = 0;
  const encode = value => {
    const text = JSON.stringify(value); encodedBytes += Buffer.byteLength(text);
    if (encodedBytes > 16 * 1024 * 1024) fail("LOGICAL_SNAPSHOT_TOO_LARGE");
    return text;
  };
  const metadataSize = (statement, maximumRows, values = []) => {
    statement.setReadBigInts(true);
    const size = statement.get(...values); rawBytes += Number(size.bytes);
    if (size.rows > BigInt(maximumRows) || rawBytes > 8 * 1024 * 1024) fail("LOGICAL_METADATA_TOO_LARGE");
  };
  metadataSize(db.prepare('SELECT COUNT(*) AS rows,COALESCE(SUM(length(CAST(type AS BLOB)) '
    + '+length(CAST(name AS BLOB))+length(CAST(tbl_name AS BLOB))+COALESCE(length(CAST(sql AS BLOB)),0)),0) AS bytes FROM sqlite_schema'), 2000);
  const schemaStatement = db.prepare('SELECT rowid,rootpage,type,name,tbl_name,sql,hex(CAST(name AS BLOB)) AS nameHex, '
    + 'hex(CAST(tbl_name AS BLOB)) AS tableHex,hex(CAST(sql AS BLOB)) AS sqlHex FROM sqlite_schema ORDER BY type,name');
  schemaStatement.setReadBigInts(true);
  const schema = schemaStatement.all().map(entry => ({ ...entry, rowid: String(entry.rowid), rootpage: String(entry.rootpage) }));
  if (schema.length > 2000) fail("LOGICAL_SCHEMA_TOO_LARGE");
  for (const entry of schema) if (Buffer.from(entry.name, "utf8").toString("hex").toUpperCase() !== entry.nameHex
    || Buffer.from(entry.tbl_name, "utf8").toString("hex").toUpperCase() !== entry.tableHex)
    fail("LOGICAL_IDENTIFIER_UNOBSERVABLE");
  encode(schema);
  const tables = [];
  for (const entry of schema.filter(row => row.type === "table")) {
    if (tables.length >= 200) fail("LOGICAL_SCHEMA_TOO_LARGE");
    const info = db.prepare("SELECT type,wr,strict FROM pragma_table_list WHERE schema='main' AND name=?").get(entry.name);
    if (!info || info.type !== "table" || ![0, 1].includes(info.wr) || ![0, 1].includes(info.strict))
      fail("LOGICAL_TABLE_UNSUPPORTED");
    metadataSize(db.prepare('SELECT COUNT(*) AS rows,COALESCE(SUM(length(CAST(name AS BLOB)) '
      + '+length(CAST(type AS BLOB))+COALESCE(length(CAST(dflt_value AS BLOB)),0)),0) AS bytes FROM pragma_table_xinfo(?)'), 512, [entry.name]);
    const columns = db.prepare('SELECT cid,name,type,"notnull" AS "notNull",dflt_value AS defaultValue,pk,hidden, '
      + 'hex(CAST(name AS BLOB)) AS nameHex,hex(CAST(type AS BLOB)) AS typeHex, '
      + 'hex(CAST(dflt_value AS BLOB)) AS defaultHex FROM pragma_table_xinfo(?) ORDER BY cid').all(entry.name);
    if (!columns.length || columns.length > 512 || columns.some(column =>
      Buffer.from(column.name, "utf8").toString("hex").toUpperCase() !== column.nameHex || ![0, 2, 3].includes(column.hidden)))
      fail("LOGICAL_COLUMNS_UNSUPPORTED");
    const names = columns.map(column => column.name.toLowerCase());
    const rowidName = info.wr ? null : ["rowid", "_rowid_", "oid"].find(name => !names.includes(name));
    if (!info.wr && !rowidName) fail("LOGICAL_ROWID_UNOBSERVABLE");
    const lengths = columns.map(column => "COALESCE(length(CAST(" + quoteSqlIdentifier(column.name) + " AS BLOB)),0)");
    const sizing = db.prepare("SELECT COUNT(*) AS rows,COALESCE(SUM(" + lengths.join("+") + "),0) AS bytes FROM " + quoteSqlIdentifier(entry.name));
    sizing.setReadBigInts(true);
    const size = sizing.get(); rawBytes += Number(size.bytes);
    if (size.rows + BigInt(rowCount) > 100000n || rawBytes > 8 * 1024 * 1024) fail("LOGICAL_SNAPSHOT_TOO_LARGE");
    const fields = columns.map((column, index) => {
      const name = quoteSqlIdentifier(column.name);
      return name + ' AS "v' + index + '",typeof(' + name + ') AS "t' + index + '",'
        + 'CASE WHEN typeof(' + name + ") IN ('text','blob') THEN hex(CAST(" + name + ' AS BLOB)) ELSE NULL END AS "b' + index + '"';
    });
    if (rowidName) fields.unshift(quoteSqlIdentifier(rowidName) + ' AS "observedRowid"');
    const statement = db.prepare("SELECT " + fields.join(",") + " FROM " + quoteSqlIdentifier(entry.name));
    statement.setReadBigInts(true);
    const encodedRows = [];
    for (const row of statement.iterate()) {
      if (++rowCount > 100000) fail("LOGICAL_SNAPSHOT_TOO_LARGE");
      const cells = columns.map((_, index) => {
        const type = row["t" + index], value = row["v" + index];
        if (type === "null" && value === null) return ["null"];
        if (type === "integer" && typeof value === "bigint") return ["integer", String(value)];
        if (type === "real" && typeof value === "number" && Number.isFinite(value)) {
          const bytes = Buffer.alloc(8); bytes.writeDoubleBE(value); return ["real", bytes.toString("hex")];
        }
        if (["text", "blob"].includes(type) && typeof row["b" + index] === "string") return [type, row["b" + index]];
        fail("LOGICAL_VALUE_UNSUPPORTED");
      });
      if (rowidName && typeof row.observedRowid !== "bigint") fail("LOGICAL_ROWID_UNOBSERVABLE");
      encodedRows.push(encode([rowidName ? String(row.observedRowid) : null, cells]));
    }
    encodedRows.sort();
    const table = { name: entry.name, withoutRowid: Boolean(info.wr), strict: Boolean(info.strict), columns,
      rows: encodedRows.map(row => JSON.parse(row)) };
    encode({ name: table.name, withoutRowid: table.withoutRowid, strict: table.strict, columns });
    tables.push(table);
  }
  const pragmas = Object.fromEntries(["schema_version", "user_version", "application_id", "encoding"]
    .map(name => [name, db.prepare("PRAGMA " + name).get()[name]]));
  return { schemaVersion: 1, type: "complete-pilot-logical-database-state", pragmas, schema, tables };
}
/** Complete read-only baseline only. No row/table membership authorizes any phase transition or write. */
export async function inspectPilotReadonlyLogicalState(stateRoot) {
  const result = await inspectPilotReadonlySnapshot(stateRoot, ({ db }) => logicalDatabase(db));
  const logicalState = result.value, logicalStateSha256 = digest(JSON.stringify(logicalState));
  return freezeLogical({ type: "pilot-readonly-logical-state-observation", logicalState, logicalStateSha256,
    databaseSnapshot: result.observation, executionAuthority: false, claimAllowed: false,
    transitionAllowed: false, liveCurrentnessQualified: false });
}

/** Read-only facts only. Caller must authenticate the original paused child, phase and zero-pruning branch.
 * No original SHM is opened through SQLite, copied to TEMP, repaired or checkpointed.
 * Stable DB/WAL/SHM bytes are checked across the existing isolated complete logical inspection.
 */
export async function inspectPilotReadonlyRetentionBoundary(stateRoot) {
  const result = await inspectSnapshot(stateRoot, ({ db }) => logicalDatabase(db), true);
  return freezeLogical({ type: "pilot-readonly-retention-boundary-observation", logicalState: result.value,
    logicalStateSha256: digest(JSON.stringify(result.value)), databaseSnapshot: result.observation,
    executionAuthority: false, claimAllowed: false, transitionAllowed: false, liveCurrentnessQualified: false });
}
