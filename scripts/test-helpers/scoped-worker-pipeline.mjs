// Offline composition only: real Worker route/SQL and injected provider, no HTTP.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { handleCatalogControlRoute } from "../../worker/src/routes/catalogControlRoutes.js";
import { monitorScopedOccurrences } from "../../worker/src/routes/catalogControlScopedOccurrence.js";
import { consumeScopedOccurrenceOutbox } from "../../worker/src/routes/catalogControlScopedOutbox.js";
import { dispatchScopedOccurrenceNotices } from "../../worker/src/routes/catalogControlScopedNotice.js";
import { createResendEmailTransport } from "../freshness-notification-transport.mjs";
const digest = value => crypto.createHash("sha256").update(value).digest("hex");

// Construct before admission. This adapter never creates a claim, runs execution,
// or rewrites a compiler capability; reportScoped receives the real projection.
export function createScopedWorkerPipeline({ context, authority, pilot, inventoryBinding = null, databaseRoot = null, resumeDatabase = null, readOnlyStatus = false }) {
  if (readOnlyStatus !== false && (readOnlyStatus !== true || !databaseRoot || !resumeDatabase || !inventoryBinding))
    throw new Error("SCOPED_WORKER_STATUS_ONLY_BINDING_REQUIRED");
  if (resumeDatabase && !readOnlyStatus) {
    const c = globalThis[Symbol.for("CatalystCash.current884.runtimeTest")];
    if (!c || c.role !== "native-driver" || !Object.isFrozen(c) || c.retainedPhase !== "SECOND"
      || c.anchor?.k2RetainedTestProfile !== "RETAINED_TWO_DATES" || c.root !== databaseRoot
      || c.mode !== "OFFLINE_QUALIFICATION" || c.operationalAuthorization !== false || c.authorizedStarts !== 0
      || c.counted !== false || authority.mode !== "SUPERVISED" || authority.authorityEpoch !== 2
      || inventoryBinding?.authorityEpoch !== 2)
      throw new Error("SCOPED_WORKER_RETAINED_WRITE_BINDING_REQUIRED");
  }
  const cohort = pilot.selectedRecords.map(row => row.recordId).sort();
  const date = context.occurrence.slice(6);
  const identity = digest(JSON.stringify([authority.authorityId, authority.authorityEpoch, context.selectionHash, context.cohortHash]));
  const standing = { assignmentIdentity: identity, authorityId: authority.authorityId, authorityEpoch: authority.authorityEpoch,
    cohort, cohortHash: context.cohortHash, denominator: inventoryBinding ? 341 : 339,
    ...(inventoryBinding ? { inventoryBinding: structuredClone(inventoryBinding) } : {}), owner: context.owner, selectionHash: context.selectionHash,
    timeZone: "America/New_York", windowStart: date, windowEnd: date };
  let databaseFile = null, databaseIdentity = null;
  if (databaseRoot !== null) {
    const info = fs.lstatSync(databaseRoot);
    if (fs.realpathSync(databaseRoot) !== databaseRoot || !info.isDirectory() || info.uid !== process.getuid()
      || (info.mode & 0o077) || !databaseRoot.startsWith(fs.realpathSync(process.env.TMPDIR) + path.sep)
      || !path.basename(databaseRoot).startsWith("bounded-offline-current884-")) throw new Error("SCOPED_WORKER_PRIVATE_ROOT_REQUIRED");
    databaseFile = path.join(databaseRoot, "scoped-worker-test.sqlite");
    if(resumeDatabase){
      assert.equal(resumeDatabase.file,databaseFile);databaseIdentity={...resumeDatabase.identity};
    }else{
      const fd = fs.openSync(databaseFile, "wx", 0o600);
      try { const { dev, ino, uid } = fs.fstatSync(fd); databaseIdentity = { dev, ino, uid }; }
      finally { fs.closeSync(fd); }
    }
  }
  if(resumeDatabase&&!databaseFile)throw Error("SCOPED_WORKER_DATABASE_IDENTITY_CHANGED");
  const verifyDatabaseFile = () => {
    const info = fs.lstatSync(databaseFile);
    if (!info.isFile() || info.isSymbolicLink() || fs.realpathSync(databaseFile) !== databaseFile
      || info.nlink !== 1 || (info.mode & 0o077)
      || ["dev", "ino", "uid"].some(key => info[key] !== databaseIdentity[key]))
      throw new Error("SCOPED_WORKER_DATABASE_IDENTITY_CHANGED");
  };
  if (databaseFile) verifyDatabaseFile();
  let closed = false;
  const database = new DatabaseSync(databaseFile || ":memory:", { readOnly: readOnlyStatus });
  for (const name of resumeDatabase?[]:["0029_catalog_control_heartbeats.sql", "0035_catalog_control_scoped_occurrences.sql",
    "0036_catalog_control_scoped_outbox_delivery.sql", "0037_catalog_control_scoped_occurrence_resolutions.sql", "0038_catalog_control_scoped_outbox_escalation.sql"]) {
    database.exec(fs.readFileSync(new URL(`../../worker/migrations/${name}`, import.meta.url), "utf8"));
  }
  const db = { prepare(sql) { let values = []; const statement = {
    bind(...next) { values = next; return statement; },
    async first() { return database.prepare(sql).get(...values) ?? null; },
    async all() { return { results: database.prepare(sql).all(...values) }; },
    async run() { return { meta: { changes: Number(database.prepare(sql).run(...values).changes) } }; },
  }; return statement; }, async batch(statements) {
    database.exec("BEGIN IMMEDIATE");
    try { const results = []; for (const statement of statements) results.push(await statement.run()); database.exec("COMMIT"); return results; }
    catch (error) { database.exec("ROLLBACK"); throw error; }
  } };
  const token = "fixture-".repeat(8), requests = [], submissions = [];
  // The webhook the alert lane already uses in production. Every call is captured; nothing
  // leaves the process, and the URL is never dialled because the fetch is injected.
  const webhookPosts = [];
  const env = { DB: db, CATALOG_CONTROL_SCOPED_REPORT_TOKEN: token, CATALOG_CONTROL_SCOPED_STANDING_CONFIG: JSON.stringify(standing),
    DISCORD_CATALOG_CONTROL_WEBHOOK_URL: "https://discord.com/api/webhooks/1/fixture-token" };
  const webhookFetch = async (_url, init) => { webhookPosts.push(JSON.parse(init.body).content); return new Response("", { status: 200 }); };
  const dispatch = async (body, credential = token) => {
    if (readOnlyStatus) throw new Error("SCOPED_WORKER_STATUS_ONLY_POST_REFUSED");
    const request = new Request("https://fixture.invalid/api/admin/catalog-control/scoped-occurrence-report", {
      method: "POST", headers: { Authorization: `Bearer ${credential}`, "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
    return handleCatalogControlRoute({ request, url: new URL(request.url), env, workerLog() {} });
  };
  const status = async ({ occurrence = context.occurrence, assignmentIdentity = identity } = {}) => {
    if (readOnlyStatus) {
      verifyDatabaseFile();
      if (occurrence !== context.occurrence || assignmentIdentity !== identity)
        throw new Error("SCOPED_WORKER_STATUS_ONLY_ASSOCIATION_REFUSED");
    }
    const request = new Request(`https://fixture.invalid/api/admin/catalog-control/scoped-occurrence-status?occurrence=${context.occurrence}`, { headers: { Authorization: `Bearer ${token}` } });
    const response = await handleCatalogControlRoute({ request, url: new URL(request.url), env, workerLog() {} });
    assert.equal(response.status, 200);
    return response.json();
  };
  const snapshot = () => Object.fromEntries(["reports", "incidents", "outbox"].map(name => [name,
    database.prepare(`SELECT * FROM catalog_control_scoped_occurrence_${name} ORDER BY assignment_identity, occurrence`).all()]));
  const transport = createResendEmailTransport({ authorization: "fixture authorization", fetch: async (_url, init) => {
    requests.push(init); return new Response(JSON.stringify({ id: "fixture-provider-id" }));
  } });
  const reportScoped = async payload => {
    const before = snapshot();
    assert.equal((await dispatch(payload, "wrong-fixture-credential")).status, 401);
    assert.deepEqual(snapshot(), before, "unauthenticated reporting must have no SQL effects");
    assert.equal((await dispatch(payload)).status, 201);
    submissions.push(structuredClone(payload));
  };
  if (readOnlyStatus) return Object.freeze({ status, snapshot,
    close() { if (!closed) { database.close(); closed = true; } },
    databaseReference() { verifyDatabaseFile(); return { file: databaseFile, identity: { ...databaseIdentity } }; },
  });
  return { reportScoped, status, dispatch, snapshot, submissions, requests, webhookPosts, standing, env,
    databaseReference:()=>{verifyDatabaseFile();return {file:databaseFile,identity:{...databaseIdentity}};},
    // The real production dispatcher, over the real alert lane, with only the webhook injected.
    dispatchNotices: (at) => dispatchScopedOccurrenceNotices(env, { now: new Date(at || `${date}T14:31:00.000Z`), fetchImpl: webhookFetch, standing }),
    alertRows: () => database.prepare("SELECT fingerprint, status FROM catalog_control_alert_outbox ORDER BY fingerprint").all(),
    resolutions: () => database.prepare("SELECT * FROM catalog_control_scoped_occurrence_resolutions").all(),
    outboxRows: () => database.prepare("SELECT occurrence, status, provider_id FROM catalog_control_scoped_occurrence_outbox ORDER BY occurrence").all(),
    monitor: (at = date + "T14:30:00.000Z") => monitorScopedOccurrences(env, { now: new Date(at) }),
    deliver: () => consumeScopedOccurrenceOutbox({ db, assignmentIdentity: identity, occurrence: context.occurrence,
      now: `${date}T14:31:00.000Z`, transport }),
    async verify({ compiled, claim }) {
      assert.equal(submissions.length, 1);
      const submitted = submissions[0], stored = await status();
      const expected = { occurrence: claim.occurrence, claimToken: claim.claimToken, owner: claim.owner,
        ownerEpoch: claim.ownerEpoch, selectionHash: claim.selectionHash, authorityEpoch: claim.authority.epoch,
        cohortHash: claim.authority.cohortHash };
      for (const [key, value] of Object.entries(expected)) assert.equal(compiled.reportCapability.occurrence[key], value, `original claim ${key}`);
      assert.equal(submitted.occurrence, claim.occurrence);
      assert.equal(submitted.owner, claim.owner);
      assert.equal(submitted.selectionHash, claim.selectionHash);
      assert.deepEqual(submitted.authority, { id: claim.authority.id, epoch: claim.authority.epoch, cohortHash: claim.authority.cohortHash });
      assert.deepEqual(JSON.parse(stored.report.payload_json), submitted);
      assert.equal(submitted.denominator, standing.denominator);
      if (inventoryBinding) assert.deepEqual(submitted.inventoryBinding, inventoryBinding);
      assert.equal(submitted.outcomes.filter(row => row.status === "eligible").length, compiled.accounting.eligibleRecordCount);
      assert.equal(submitted.outcomes.length, pilot.selectedRecords.length);
      assert.equal(stored.incident.status, "LATE_COMPLETED");
      assert.throws(() => database.prepare("UPDATE catalog_control_scoped_occurrence_outbox SET recipient = ?").run("replacement@example.invalid"), /immutable/);
      assert.equal((await this.deliver()).status, "sent");
      await this.deliver();
      assert.equal(requests.length, 1);
      const persisted = database.prepare("SELECT * FROM catalog_control_scoped_occurrence_outbox WHERE assignment_identity=? AND occurrence=?")
        .get(identity, context.occurrence);
      assert.deepEqual(JSON.parse(requests[0].body).to, [persisted.recipient]);
      assert.equal(requests[0].headers["Idempotency-Key"], persisted.idempotency_key);
      assert.equal(persisted.provider_id, "fixture-provider-id");
    },
    durableReopen() {
      assert.ok(databaseFile, "file-backed TEST store required for durable witness");
      const expected = snapshot();
      const expectedOutbox = database.prepare("SELECT * FROM catalog_control_scoped_occurrence_outbox ORDER BY assignment_identity, occurrence").all();
      verifyDatabaseFile(); database.close(); closed = true; verifyDatabaseFile();
      const reopened = new DatabaseSync(databaseFile, { readOnly: true });
      try {
        for (const [name, rows] of Object.entries(expected)) assert.deepEqual(
          reopened.prepare(`SELECT * FROM catalog_control_scoped_occurrence_${name} ORDER BY assignment_identity, occurrence`).all(), rows);
        assert.deepEqual(reopened.prepare("SELECT * FROM catalog_control_scoped_occurrence_outbox ORDER BY assignment_identity, occurrence").all(), expectedOutbox);
        return { fileBacked: true, readOnlyReopen: true, reports: expected.reports.length,
          incidents: expected.incidents.length, outbox: expected.outbox.length, exactPayload: true };
      } finally { reopened.close(); }
    },
    close: () => { if (!closed) { database.close(); closed = true; } },
  };
}
