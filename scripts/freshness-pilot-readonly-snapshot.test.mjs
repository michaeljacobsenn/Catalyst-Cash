import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { inspectPilotReadonlySnapshot, inspectPilotReadonlyLogicalState, inspectPilotReadonlyRetentionBoundary } from "./freshness-pilot-readonly-snapshot.mjs";
let root, file, writer;
const hash = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const tree = () => fs.readdirSync(root).sort().map(name => {
  const stat = fs.lstatSync(path.join(root, name));
  return [name, stat.mode, stat.ino, hash(fs.readFileSync(path.join(root, name)))];
});
beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pilot-readonly-TEST-")));
  fs.chmodSync(root, 0o700); file = path.join(root, "catalog-control.sqlite");
  writer = new DatabaseSync(file); fs.chmodSync(file, 0o600);
  writer.exec("CREATE TABLE marker(value TEXT); INSERT INTO marker VALUES('registered')");
});
afterEach(() => { vi.restoreAllMocks(); writer?.close(); writer = null; fs.rmSync(root, { recursive: true, force: true }); });
describe("C106 isolated pilot database inspection without migration or original SQLite open", () => {
  it("reads a closed rollback-mode DB while every original file remains exact and SQL writes refuse", async () => {
    writer.close(); writer = null;
    const before = tree(); let copyPath;
    const result = await inspectPilotReadonlySnapshot(root, ({ db, stateRoot }) => {
      expect(stateRoot).toBe(root); copyPath = db.location();
      expect(copyPath).not.toBe(file);
      expect(() => db.exec("INSERT INTO marker VALUES('forbidden')")).toThrow();
      expect(() => db.exec("CREATE TEMP TABLE forbidden(value)")).toThrow();
      return db.prepare("SELECT value FROM marker").get().value;
    });
    expect(result.value).toBe("registered");
    expect(result.observation).toMatchObject({ walSha256: null, executionAuthority: false,
      claimAllowed: false, liveCurrentnessQualified: false });
    expect(tree()).toEqual(before); expect(fs.existsSync(path.dirname(copyPath))).toBe(false);
  });
  it("includes committed WAL rows while the original writer stays open and original sidecars stay exact", async () => {
    writer.exec("PRAGMA journal_mode=WAL; INSERT INTO marker VALUES('WAL-only')");
    for (const name of fs.readdirSync(root)) fs.chmodSync(path.join(root, name), 0o600);
    const before = tree();
    const result = await inspectPilotReadonlySnapshot(root, ({ db }) => db.prepare("SELECT value FROM marker ORDER BY rowid").all());
    expect(result.value.map(row => row.value)).toEqual(["registered", "WAL-only"]);
    expect(result.observation.walSha256).toMatch(/^[a-f0-9]{64}$/);
    expect(tree()).toEqual(before);
  });
  it("refuses concurrent WAL commit after inspection rather than returning stale currentness", async () => {
    writer.exec("PRAGMA journal_mode=WAL; INSERT INTO marker VALUES('first')");
    for (const name of fs.readdirSync(root)) fs.chmodSync(path.join(root, name), 0o600);
    await expect(inspectPilotReadonlySnapshot(root, async ({ db }) => {
      expect(db.prepare("SELECT COUNT(*) AS n FROM marker").get().n).toBe(2);
      await Promise.resolve(); writer.exec("INSERT INTO marker VALUES('later')");
      return "must not escape";
    })).rejects.toThrow("SOURCE_CHANGED");
  });
  it("refuses changed source bytes during copying before the inspector runs", async () => {
    writer.close(); writer = null;
    const original = fs.writeFileSync.bind(fs); let mutated = false, calls = 0;
    vi.spyOn(fs, "writeFileSync").mockImplementation((target, ...args) => {
      const result = original(target, ...args);
      if (!mutated && typeof target === "string" && target !== file && target.endsWith("catalog-control.sqlite")) {
        mutated = true; const db = new DatabaseSync(file);
        try { db.exec("INSERT INTO marker VALUES('raced')"); } finally { db.close(); }
      }
      return result;
    });
    await expect(inspectPilotReadonlySnapshot(root, () => { calls++; })).rejects.toThrow("SOURCE_CHANGED");
    expect(mutated).toBe(true); expect(calls).toBe(0);
  });
  it.each(["missing", "symlink", "hardlink", "public", "journal"])("refuses %s input without inspector or state repair", async kind => {
    writer.close(); writer = null;
    if (kind === "missing") fs.renameSync(file, file + ".retained");
    if (kind === "symlink") { fs.renameSync(file, file + ".retained"); fs.symlinkSync(file + ".retained", file); }
    if (kind === "hardlink") fs.linkSync(file, file + ".retained");
    if (kind === "public") fs.chmodSync(file, 0o644);
    if (kind === "journal") fs.writeFileSync(file + "-journal", "unreconciled", { mode: 0o600 });
    const before = tree(); let calls = 0;
    await expect(inspectPilotReadonlySnapshot(root, () => { calls++; })).rejects.toThrow();
    expect(calls).toBe(0); expect(tree()).toEqual(before);
  });
  it("cleans only its newly created private TEMP copy on inspector refusal", async () => {
    writer.close(); writer = null; const before = tree(); let copyPath;
    await expect(inspectPilotReadonlySnapshot(root, ({ db }) => {
      copyPath = db.location(); throw new Error("TEST verifier refusal");
    })).rejects.toThrow("TEST verifier refusal");
    expect(tree()).toEqual(before); expect(fs.existsSync(path.dirname(copyPath))).toBe(false);
  });
});

describe("C132 complete logical database baseline without authority", () => {
  it("retains exact SQL types, maximum integers, double bits and malformed UTF8 bytes without original writes", async () => {
    writer.exec("CREATE TABLE typed(i INTEGER,r REAL,t TEXT,b BLOB,n); "
      + "INSERT INTO typed VALUES(9223372036854775807,1.0000000000000002,CAST(X'ff80' AS TEXT),X'00ff',NULL)");
    writer.close(); writer = null; const before = tree();
    const result = await inspectPilotReadonlyLogicalState(root), table = result.logicalState.tables.find(row => row.name === "typed");
    const double = Buffer.alloc(8); double.writeDoubleBE(1.0000000000000002);
    expect(table.rows).toEqual([["1", [["integer", "9223372036854775807"], ["real", double.toString("hex")],
      ["text", "FF80"], ["blob", "00FF"], ["null"]]]]);
    expect(result).toMatchObject({ executionAuthority: false, claimAllowed: false, transitionAllowed: false, liveCurrentnessQualified: false });
    expect(Object.isFrozen(table.rows[0][1][0])).toBe(true); expect(tree()).toEqual(before);
  });
  it("detects unrelated row, trigger, view, schema and version changes rather than granting table-wide permission", async () => {
    let previous = (await inspectPilotReadonlyLogicalState(root)).logicalStateSha256;
    for (const sql of ["CREATE TABLE unrelated(id INTEGER PRIMARY KEY,value TEXT)", "INSERT INTO unrelated VALUES(1,'held')",
      "UPDATE unrelated SET value='changed'", "CREATE VIEW unreadable_view AS SELECT never_call()",
      "CREATE TRIGGER extra_event AFTER INSERT ON marker BEGIN INSERT INTO unrelated VALUES(2,NEW.value); END",
      "PRAGMA user_version=32", "PRAGMA application_id=42", "DELETE FROM unrelated"]) {
      writer.exec(sql); const before = tree(); const observed = await inspectPilotReadonlyLogicalState(root);
      expect(observed.logicalStateSha256).not.toBe(previous); expect(observed.transitionAllowed).toBe(false);
      previous = observed.logicalStateSha256; expect(tree()).toEqual(before);
    }
  });
  it("compares complete committed WAL state independently of checkpoint page layout", async () => {
    writer.exec("PRAGMA journal_mode=WAL; INSERT INTO marker VALUES('WAL-only')");
    for (const name of fs.readdirSync(root)) fs.chmodSync(path.join(root, name), 0o600);
    const before = tree(), first = await inspectPilotReadonlyLogicalState(root); expect(tree()).toEqual(before);
    writer.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    const checkpointed = tree(), second = await inspectPilotReadonlyLogicalState(root);
    expect(first.logicalStateSha256).toBe(second.logicalStateSha256);
    expect(first.databaseSnapshot.databaseSha256).not.toBe(second.databaseSnapshot.databaseSha256);
    expect(tree()).toEqual(checkpointed);
    writer.exec("INSERT INTO marker VALUES('new committed row')");
    expect((await inspectPilotReadonlyLogicalState(root)).logicalStateSha256).not.toBe(first.logicalStateSha256);
  });
  it("observes quoted identifiers, generated columns and WITHOUT ROWID primary keys without executing views", async () => {
    writer.exec("CREATE TABLE \"quote\"\"name\"(\"a\"\"b\" TEXT,n INTEGER,doubled INTEGER GENERATED ALWAYS AS(n*2) STORED,PRIMARY KEY(\"a\"\"b\",n)) WITHOUT ROWID; INSERT INTO \"quote\"\"name\"(\"a\"\"b\",n) VALUES('selected',3); CREATE VIEW must_not_execute AS SELECT never_call()");
    const before = tree(), result = await inspectPilotReadonlyLogicalState(root);
    const table = result.logicalState.tables.find(row => row.name === 'quote"name');
    expect(table.withoutRowid).toBe(true);
    expect(table.rows).toEqual([[null, [["text", "73656C6563746564"], ["integer", "3"], ["integer", "6"]]]]);
    expect(result.logicalState.schema.some(entry => entry.type === "view" && entry.name === "must_not_execute")).toBe(true);
    expect(tree()).toEqual(before);
  });
  it.each(["virtual", "shadowed-rowid", "too-many-columns", "oversize"])("refuses unobservable or unbounded %s state", async kind => {
    if (kind === "virtual") writer.exec("CREATE VIRTUAL TABLE external_content USING fts5(body)");
    if (kind === "shadowed-rowid") writer.exec("CREATE TABLE inaccessible(rowid,_rowid_,oid)");
    if (kind === "too-many-columns") writer.exec("CREATE TABLE wide(" + Array.from({ length: 513 }, (_, index) => "c" + index).join(",") + ")");
    if (kind === "oversize") writer.exec("CREATE TABLE oversized(b); INSERT INTO oversized VALUES(zeroblob(9000000))");
    const before = tree(); await expect(inspectPilotReadonlyLogicalState(root)).rejects.toThrow(/LOGICAL_/);
    expect(tree()).toEqual(before);
  });
});

describe("C133 independent metadata-bound correction", () => {
  it.each(["raw-schema-size", "schema-row-count", "column-default"])("preflights %s before loading metadata bodies", async kind => {
    if (kind === "raw-schema-size") writer.exec("CREATE TABLE large_schema(value TEXT DEFAULT '" + "x".repeat(9000000) + "')");
    if (kind === "schema-row-count") writer.exec(Array.from({ length: 2001 }, (_, index) => "CREATE VIEW v" + index + " AS SELECT 1;").join(""));
    if (kind === "column-default") writer.exec("CREATE TABLE large_default(value TEXT DEFAULT '" + "x".repeat(5000000) + "')");
    const before = tree(), originalPrepare = DatabaseSync.prototype.prepare;
    let schemaBodies = 0, columnBodies = 0;
    vi.spyOn(DatabaseSync.prototype, "prepare").mockImplementation(function(sql, ...args) {
      const statement = originalPrepare.call(this, sql, ...args);
      if (sql.startsWith("SELECT rowid,rootpage")) return {
        setReadBigInts: value => statement.setReadBigInts(value),
        all: (...values) => { schemaBodies++; return statement.all(...values); },
      };
      if (sql.startsWith("SELECT cid,name,type")) return {
        all: (...values) => { columnBodies++; return statement.all(...values); },
      };
      return statement;
    });
    await expect(inspectPilotReadonlyLogicalState(root)).rejects.toThrow("LOGICAL_METADATA_TOO_LARGE");
    expect(schemaBodies).toBe(kind === "column-default" ? 1 : 0);
    expect(columnBodies).toBe(0); expect(tree()).toEqual(before);
  });
});


describe("C148 independently observed retention DB/WAL/SHM facts", () => {
  const wal = () => {
    writer.exec("PRAGMA journal_mode=WAL; INSERT INTO marker VALUES('retention-boundary')");
    for (const name of fs.readdirSync(root)) fs.chmodSync(path.join(root, name), 0o600);
  };
  it("reports actual original sidecar sizes and identity while opening SQLite only on TEMP copies", async () => {
    wal(); const before = tree(), originalPrepare = DatabaseSync.prototype.prepare, opened = [];
    vi.spyOn(DatabaseSync.prototype, "prepare").mockImplementation(function (...args) { opened.push(this.location()); return originalPrepare.apply(this, args); });
    const result = await inspectPilotReadonlyRetentionBoundary(root);
    for (const [name, suffix] of [["database", ""], ["wal", "-wal"], ["shm", "-shm"]]) {
      const stat = fs.lstatSync(file + suffix, { bigint: true }), value = result.databaseSnapshot.sourceFiles[name];
      expect(value.byteLength).toBe(Number(stat.size)); expect(value.identity.ino).toBe(String(stat.ino));
      expect(value.sha256).toBe(hash(fs.readFileSync(file + suffix))); expect(Object.isFrozen(value.identity)).toBe(true);
    }
    expect(opened.length).toBeGreaterThan(0); expect(opened.every(p => p !== file && !p.startsWith(root + path.sep))).toBe(true);
    expect(result.logicalState.tables.find(t => t.name === "marker").rows.length).toBe(2);
    expect(result).toMatchObject({ executionAuthority: false, claimAllowed: false, transitionAllowed: false, liveCurrentnessQualified: false });
    expect(tree()).toEqual(before);
  });
  it("observes a closed database with both sidecars absent without creating them", async () => {
    writer.close(); writer = null; const before = tree();
    const result = await inspectPilotReadonlyRetentionBoundary(root);
    expect(result.databaseSnapshot.sourceFiles.wal).toBeNull(); expect(result.databaseSnapshot.sourceFiles.shm).toBeNull();
    expect(tree()).toEqual(before);
  });
  it.each(["shm-only", "wal-only"])("refuses an unpaired %s sidecar without repairing it", async kind => {
    writer.close(); writer = null;
    fs.writeFileSync(file + (kind === "shm-only" ? "-shm" : "-wal"), Buffer.alloc(32), { flag: "wx", mode: 0o600 });
    const before = tree(); await expect(inspectPilotReadonlyRetentionBoundary(root)).rejects.toThrow("SQLITE_SIDECARS_UNPAIRED");
    expect(tree()).toEqual(before);
  });
  it.each(["public", "symlink", "hardlink"])("refuses %s SHM before any private SQL inspection", async kind => {
    wal(); const shm = file + "-shm", retained = shm + ".retained";
    if (kind === "public") fs.chmodSync(shm, 0o644);
    if (kind === "symlink") { fs.renameSync(shm, retained); fs.symlinkSync(retained, shm); }
    if (kind === "hardlink") fs.linkSync(shm, retained);
    const before = tree(), sql = vi.spyOn(DatabaseSync.prototype, "prepare");
    try { await expect(inspectPilotReadonlyRetentionBoundary(root)).rejects.toThrow("PRIVATE_REGULAR_FILE_REQUIRED"); expect(sql).not.toHaveBeenCalled(); expect(tree()).toEqual(before); }
    finally { if (kind === "symlink") { fs.unlinkSync(shm); fs.renameSync(retained, shm); } if (kind === "hardlink") fs.unlinkSync(retained); fs.chmodSync(shm, 0o600); }
  });
  it.each(["bytes", "identity", "size"])("refuses SHM %s drift during isolated inspection", async kind => {
    wal(); const shm = file + "-shm", retained = shm + ".retained", original = fs.readFileSync(shm);
    const prepare = DatabaseSync.prototype.prepare; let mutated = false;
    vi.spyOn(DatabaseSync.prototype, "prepare").mockImplementation(function (...args) {
      if (!mutated && this.location() !== file) {
        mutated = true;
        if (kind === "identity") { fs.renameSync(shm, retained); fs.writeFileSync(shm, original, { flag: "wx", mode: 0o600 }); }
        if (kind === "size") fs.truncateSync(shm, original.length - 1);
        if (kind === "bytes") { const changed = Buffer.from(original); changed[changed.length - 1] ^= 1; fs.writeFileSync(shm, changed); }
      }
      return prepare.apply(this, args);
    });
    try { await expect(inspectPilotReadonlyRetentionBoundary(root)).rejects.toThrow("SOURCE_CHANGED"); expect(mutated).toBe(true); }
    finally { if (kind === "identity") { fs.unlinkSync(shm); fs.renameSync(retained, shm); } else fs.writeFileSync(shm, original); }
  });
  it("preserves the existing diagnostic observation shape rather than adding retention authority", async () => {
    wal(); const result = await inspectPilotReadonlySnapshot(root, () => "same API");
    expect(result.observation.sourceFiles).toBeUndefined(); expect(result.value).toBe("same API");
  });
});
