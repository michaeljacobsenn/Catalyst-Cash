import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { signCatalogEnvelope } from "../../../shared/catalogEnvelopeSignature.js";
import { a6AuthorityLifecycleId } from "../../../shared/a6BoundedPilotAuthority.js";
import { A6_SCOPED_CAPTURE_RELEASE_BINDING, a6ScopedCaptureReleasePin } from "../../../shared/a6ScopedCaptureLiveness.js";
import { a6AuthorityControlHash, a6UnsignedAuthorityHash } from "../../../shared/a6AuthorityRevocation.js";
import { buildA6AuthorityControlRequest } from "../../../scripts/a6-authority-issuance.mjs";
import { verifyCatalogControlLiveStatusAttestation } from "./catalogControlLiveStatus.js";
import { handleCatalogControlRoute } from "./catalogControlRoutes.js";
import { A6_WITNESS_PATH, verifyAuthorityWitness } from "./catalogControlA6AuthorityWitnessSchema.js";
import { makePolicy, makeAuthority, makeTwoCardPolicy, signingMaterial } from "./catalogControlA6AuthorityTestSupport.js";
const CHALLENGE = "f".repeat(64), READ_TOKEN = "r".repeat(48);
const open = [];
afterEach(() => { for (const db of open.splice(0)) db.close(); });
async function fixture({ configured = true, issued = false, scoped = false } = {}) {
  const now = new Date(), material = await signingMaterial();
  const policy = await (scoped ? makeTwoCardPolicy : makePolicy)(material, { now });
  const pins = { "catalog-p256-2026-07-30": material.appPublicKeySpki };
  const sign = value => signCatalogEnvelope(value, { keyId: "catalog-p256-2026-07-30", privateKeyPkcs8: material.appPrivateKeyPkcs8 });
  const db = new DatabaseSync(":memory:"); open.push(db);
  // Disposable TEST tables only. No migration file, remote DB or production state is used.
  db.exec(`CREATE TABLE a6_authority_issuances(lifecycle_id TEXT,authority_epoch INTEGER,authority_id TEXT,unsigned_authority_hash TEXT,signed_authority_json TEXT);
CREATE TABLE a6_authority_controls(lifecycle_id TEXT,sequence INTEGER,unsigned_control_hash TEXT,signed_control_json TEXT,signed_successor_authority_json TEXT);
CREATE TABLE a6_active_authorities(authority_id TEXT,authority_epoch INTEGER,valid_until TEXT,active INTEGER);`);
  const queries = [];
  const DB = { prepare(sql) {
    if (!/^(SELECT|PRAGMA table_info)/.test(sql)) throw Error("TEST mutation refused");
    queries.push(sql);
    const statement = db.prepare(sql);
    return { bind(...values) { return { all: async () => ({ success: true, results: statement.all(...values) }),
      first: async () => statement.get(...values) || null, run() { throw Error("TEST write forbidden"); } }; } };
  } };
  const env = { DB, CATALOG_CONTROL_STATUS_TOKEN: READ_TOKEN, CATALOG_A6_AUTHORITY_TOKEN: "a".repeat(48),
    CATALOG_A6_AUTHORITY_CONTROL_TOKEN: "c".repeat(48), CATALOG_CONTROL_HEARTBEAT_TOKEN: "h".repeat(48),
    CATALOG_SIGNING_KEY_ID: "catalog-p256-2026-07-30",
    CATALOG_SIGNING_P256_PRIVATE_KEY_PKCS8_B64URL: material.appPrivateKeyPkcs8,
    CATALOG_PUBLIC_SOURCE_CANONICAL_HASH: "8".repeat(64),
    CF_VERSION_METADATA: { id: "78cd8c43-c409-4dbf-b443-14c959a652fb", tag: "TEST-witness", timestamp: now.toISOString() },
    CATALOG_RECORD_CONTROL_RELEASE_ID: "TEST-record-release",
    CATALOG_RECORD_CONTROL_BUNDLE_CANONICAL_HASH: "1".repeat(64), CATALOG_RECORD_CONTROL_MANIFEST_BYTES_HASH: "2".repeat(64),
    CATALOG_RECORD_CONTROL_PLAN_CANONICAL_HASH: "3".repeat(64), CATALOG_RECORD_CONTROL_CONTRACT_HASH: "4".repeat(64),
    CATALOG_RECORD_CONTROL_ENFORCEMENT_BUNDLE_HASH: "5".repeat(64),
    ...(configured ? { CATALOG_A6_ISSUANCE_POLICY_JSON: JSON.stringify(policy) } : {}) };
  const insertAuthority = async (authority, addIssuance = true, active = 1) => {
    const hash = await a6UnsignedAuthorityHash(authority);
    if (addIssuance) db.prepare("INSERT INTO a6_authority_issuances VALUES(?,?,?,?,?)")
      .run(authority.lifecycleId, authority.authorityEpoch, authority.authorityId, hash, JSON.stringify(authority));
    db.prepare("INSERT INTO a6_active_authorities VALUES(?,?,?,?)")
      .run(authority.authorityId, authority.authorityEpoch, authority.validUntil, active);
    return hash;
  };
  const authority = await sign(await makeAuthority(material, policy, now));
  if (issued) await insertAuthority(authority);
  const value = { now, material, policy, pins, sign, db, queries, DB, env, authority, insertAuthority };
  value.call = async ({ method = "GET", query = "?challenge=" + CHALLENGE, token = READ_TOKEN,
    environment = env, at = now, options = {} } = {}) => {
    const request = new Request("https://test" + A6_WITNESS_PATH + query, { method,
      headers: { Authorization: "Bearer " + token } });
    const response = await handleCatalogControlRoute({ request, url: new URL(request.url), env: environment,
      authorityWitnessOptions: { now: at, pinnedKeys: pins, ...options } });
    return { response, body: await response.json() };
  };
  return value;
}
const expected = body => Object.fromEntries(["runtimeVersion", "publicCatalogCanonicalHash", "recordControl",
  "selection", "authority", "floor", "policyBindings"].map(key => [key, body[key]]));
const verify = (value, body, options = {}) => verifyAuthorityWitness(body,
  { challenge: CHALLENGE, expected: expected(body), now: value.now, pinnedKeys: value.pins, ...options });
async function supersede(value) {
  const predecessorHash = await a6UnsignedAuthorityHash(value.authority);
  const successor = await value.sign(await makeAuthority(value.material, value.policy, value.now, {
    authorityEpoch: 2, supersedes: { authorityId: value.authority.authorityId, authorityEpoch: 1,
      unsignedAuthorityHash: predecessorHash } }));
  const floor = { sequence: 0, controlHash: null, active: { authorityId: value.authority.authorityId,
    authorityEpoch: 1, unsignedAuthorityHash: predecessorHash } };
  const control = await value.sign(await buildA6AuthorityControlRequest({ policy: value.policy, authority: value.authority,
    floor, action: "SUPERSEDE", successorAuthority: successor, now: value.now, pinnedKeys: value.pins }));
  value.db.prepare("INSERT INTO a6_authority_controls VALUES(?,?,?,?,?)").run(control.lifecycleId, control.sequence,
    await a6AuthorityControlHash(control), JSON.stringify(control), JSON.stringify(successor));
  value.db.prepare("UPDATE a6_active_authorities SET active=0").run();
  await value.insertAuthority(successor, false);
  return { control, successor };
}
describe("C97 authenticated read-only Worker authority witness", () => {
  it("authenticates the guarded two-card policy and refuses a stale scoped receipt", async () => {
    const value = await fixture({ scoped: true });
    const environment = { ...value.env, [A6_SCOPED_CAPTURE_RELEASE_BINDING]: a6ScopedCaptureReleasePin(value.policy),
      CATALOG_CONTROL_APP_SNAPSHOT_COMMIT: "b".repeat(40) };
    const { body } = await value.call({ environment });
    expect(body.selection).toMatchObject({ scope: value.policy.scope, appSnapshotCommit: value.policy.appSnapshotCommit });
    expect(await verify(value, body)).toMatchObject({ valid: true, executionAllowed: false });
    const drift = await value.call({ environment: { ...environment, [A6_SCOPED_CAPTURE_RELEASE_BINDING]: "b".repeat(64) } });
    expect(drift.body).toMatchObject({ error: "a6_witness_unavailable", executionAllowed: false });
    expect(drift.body.signature).toBeUndefined();
  });
  it("signed absence is HOLD with no invented genesis, using one SELECT snapshot and schema reads only", async () => {
    const value = await fixture(), { response, body } = await value.call();
    expect(response.status).toBe(503); expect(body).toMatchObject({ authorityState: "ABSENT",
      authority: null, floor: null, executionAllowed: false, decision: "HOLD" });
    expect(body.policyBindings.recordJudgeDelegation).toEqual({ status: "NOT_CONFIGURED", hash: null });
    expect(await verify(value, body)).toMatchObject({ valid: true, executionAllowed: false });
    expect(value.queries.filter(sql => sql.startsWith("SELECT"))).toHaveLength(1);
    expect(value.queries.filter(sql => sql.startsWith("PRAGMA"))).toHaveLength(3);
    expect(value.db.prepare("SELECT COUNT(*) AS n FROM a6_authority_issuances").get().n).toBe(0);
  });
  it("unconfigured selection is explicit unknown/HOLD, never a fabricated active or genesis floor", async () => {
    const value = await fixture({ configured: false }), { body } = await value.call();
    expect(body).toMatchObject({ authorityState: "UNCONFIGURED", selection: null, floor: null,
      authority: null, policyBindings: { issuancePolicyHash: null }, executionAllowed: false });
    expect(await verify(value, body)).toMatchObject({ valid: true, executionAllowed: false });
  });
  it("genuine signed active genesis has zero-sequence floor and remains nonexecuting", async () => {
    const value = await fixture({ issued: true }), { body } = await value.call();
    expect(body.authorityState).toBe("ACTIVE"); expect(body.floor.sequence).toBe(0);
    expect(body.floor.controlHash).toBe(null); expect(body.floor.active.authorityId).toBe(value.authority.authorityId);
    expect(await verify(value, body)).toMatchObject({ valid: true, executionAllowed: false });
    expect(body.reasons).toContain("RECORD_JUDGE_DELEGATION_NOT_ATTESTED");
  });
  it("genuine successor/control chain reconstructs the selected floor without requiring duplicate issuer rows", async () => {
    const value = await fixture({ issued: true }), { control, successor } = await supersede(value);
    const { body } = await value.call();
    expect(body.authorityState).toBe("ACTIVE"); expect(body.floor.sequence).toBe(1);
    expect(body.floor.controlHash).toBe(await a6AuthorityControlHash(control));
    expect(body.authority.authorityId).toBe(successor.authorityId);
    expect(await verify(value, body)).toMatchObject({ valid: true, executionAllowed: false });
  });
  it("expired genuine authority is historical proof/HOLD, not active permission", async () => {
    const value = await fixture({ issued: true }), at = new Date(Date.parse(value.authority.validUntil) + 1);
    const { body } = await value.call({ at });
    expect(body.authorityState).toBe("EXPIRED");
    expect(await verify(value, body, { now: at })).toMatchObject({ valid: true, executionAllowed: false });
  });
  it("terminal genuine revoke returns null active authority with its authentic floor", async () => {
    const value = await fixture({ issued: true }), hash = await a6UnsignedAuthorityHash(value.authority);
    const control = await value.sign(await buildA6AuthorityControlRequest({ policy: value.policy,
      authority: value.authority, floor: { sequence: 0, controlHash: null,
        active: { authorityId: value.authority.authorityId, authorityEpoch: 1, unsignedAuthorityHash: hash } },
      action: "REVOKE", now: value.now, pinnedKeys: value.pins }));
    value.db.prepare("INSERT INTO a6_authority_controls VALUES(?,?,?,?,?)").run(control.lifecycleId, 1,
      await a6AuthorityControlHash(control), JSON.stringify(control), null);
    value.db.prepare("UPDATE a6_active_authorities SET active=0").run();
    const { body } = await value.call();
    expect(body).toMatchObject({ authorityState: "REVOKED", authority: null, floor: { sequence: 1, active: null } });
    expect(await verify(value, body)).toMatchObject({ valid: true, executionAllowed: false });
  });
  it.each(["method", "query", "duplicate", "wrong-role", "shared-role"])("refuses %s before database access", async kind => {
    const value = await fixture(); let result;
    if (kind === "method") result = await value.call({ method: "POST" });
    if (kind === "query") result = await value.call({ query: "?challenge=" + CHALLENGE + "&lifecycle=foreign" });
    if (kind === "duplicate") result = await value.call({ query: "?challenge=" + CHALLENGE + "&challenge=" + CHALLENGE });
    if (kind === "wrong-role") result = await value.call({ token: value.env.CATALOG_A6_AUTHORITY_TOKEN });
    if (kind === "shared-role") result = await value.call({ environment: { ...value.env, ADMIN_TOKEN: READ_TOKEN } });
    expect(result.response.status).toBeGreaterThanOrEqual(400); expect(result.body.signature).toBeUndefined();
    expect(value.queries).toEqual([]);
  });
  it.each(["missing-schema", "malformed-policy", "missing-version", "wrong-signer"])("does not sign absence for %s", async kind => {
    const value = await fixture(), environment = { ...value.env };
    if (kind === "missing-schema") value.db.exec("DROP TABLE a6_active_authorities");
    if (kind === "malformed-policy") environment.CATALOG_A6_ISSUANCE_POLICY_JSON = "{}";
    if (kind === "missing-version") environment.CF_VERSION_METADATA = null;
    if (kind === "wrong-signer") environment.CATALOG_SIGNING_KEY_ID = "foreign-key";
    const { body } = await value.call({ environment });
    expect(body.signature).toBeUndefined(); expect(body.executionAllowed).toBe(false);
  });
  it.each(["index", "ghost", "bad-authority", "gap", "control-hash", "successor", "missing-genesis"])("fails closed on %s storage disagreement", async kind => {
    const value = await fixture({ issued: true });
    if (kind === "index") value.db.exec("UPDATE a6_active_authorities SET active=0");
    if (kind === "ghost") value.db.prepare("INSERT INTO a6_active_authorities VALUES(?,?,?,?)")
      .run(a6AuthorityLifecycleId(value.policy) + "-e99", 99, value.authority.validUntil, 1);
    if (kind === "bad-authority") value.db.exec("UPDATE a6_authority_issuances SET signed_authority_json='{}'");
    if (["gap", "control-hash", "successor", "missing-genesis"].includes(kind)) {
      await supersede(value);
      if (kind === "gap") value.db.exec("UPDATE a6_authority_controls SET sequence=2");
      if (kind === "control-hash") value.db.exec("UPDATE a6_authority_controls SET unsigned_control_hash='bad'");
      if (kind === "successor") value.db.exec("UPDATE a6_authority_controls SET signed_successor_authority_json='{}'");
      if (kind === "missing-genesis") value.db.exec("DELETE FROM a6_authority_issuances");
    }
    const { body } = await value.call();
    expect(body.signature).toBeUndefined(); expect(body.reason).toBe("UNREADABLE_OR_INCONSISTENT_STATE");
    expect(body.executionAllowed).toBe(false);
  });
  it.each(["challenge", "version", "catalog", "record-binding", "selection", "policy", "floor", "stale"])("valid signature cannot substitute %s protected expectations", async kind => {
      const value = await fixture({ issued: true }), { body } = await value.call(), bindings = structuredClone(expected(body));
      const options = { expected: bindings };
      if (kind === "challenge") options.challenge = "a".repeat(64);
      if (kind === "version") bindings.runtimeVersion.id = "00000000-0000-4000-8000-000000000000";
      if (kind === "catalog") bindings.publicCatalogCanonicalHash = "a".repeat(64);
      if (kind === "record-binding") bindings.recordControl.planCanonicalHash = "a".repeat(64);
      if (kind === "selection") bindings.selection.selectionHash = "a".repeat(64);
      if (kind === "policy") bindings.policyBindings.issuancePolicyHash = "a".repeat(64);
      if (kind === "floor") bindings.floor.sequence = 1;
      if (kind === "stale") options.now = new Date(value.now.getTime() + 300001);
      expect(await verify(value, body, options)).toMatchObject({ valid: false, executionAllowed: false });
    });
  it("genuinely signed successor with a contradictory predecessor hash cannot become a witness", async () => {
    const value = await fixture({ issued: true }), { control, successor } = await supersede(value);
    const contradictory = await value.sign({ ...successor, supersedes: { ...successor.supersedes,
      unsignedAuthorityHash: successor.supersedes.unsignedAuthorityHash === "a".repeat(64) ? "b".repeat(64) : "a".repeat(64) } });
    const contradictoryControl = await value.sign({ ...control, successor: { ...control.successor,
      unsignedAuthorityHash: await a6UnsignedAuthorityHash(contradictory) } });
    value.db.prepare("UPDATE a6_authority_controls SET signed_control_json=?, unsigned_control_hash=?, signed_successor_authority_json=?")
      .run(JSON.stringify(contradictoryControl), await a6AuthorityControlHash(contradictoryControl), JSON.stringify(contradictory));
    const { response, body } = await value.call();
    expect(response.status).toBe(503); expect(body.signature).toBeUndefined();
    expect(body.reason).toBe("UNREADABLE_OR_INCONSISTENT_STATE"); expect(body.executionAllowed).toBe(false);
  });
  it("genuine A/B signed substitution during key import refuses while unchanged proofs verify", async () => {
    const value = await fixture({ issued: true }), { body: signedA } = await value.call();
    const { signature: _signature, ...unsignedA } = signedA;
    const signedB = await value.sign({ ...unsignedA, publicCatalogCanonicalHash: "a".repeat(64) });
    expect(await verify(value, signedA)).toMatchObject({ valid: true, executionAllowed: false });
    expect(await verify(value, signedB)).toMatchObject({ valid: true, executionAllowed: false });
    const mutable = structuredClone(signedA), expectedA = structuredClone(expected(signedA));
    mutable.signature = structuredClone(signedB.signature);
    let imports = 0;
    const subtle = { async importKey(...args) {
      imports++; Object.assign(mutable, structuredClone(signedB));
      return globalThis.crypto.subtle.importKey(...args);
    }, verify: (...args) => globalThis.crypto.subtle.verify(...args) };
    expect(await verify(value, mutable, { expected: expectedA, subtle }))
      .toMatchObject({ valid: false, executionAllowed: false });
    expect(imports).toBe(1); expect(mutable.publicCatalogCanonicalHash).toBe(signedB.publicCatalogCanonicalHash);
  });
  it.each(["getter", "symbol", "array-property"])("witness snapshot refuses %s without invoking accessors", async kind => {
    const value = await fixture(), { body } = await value.call(); let accesses = 0;
    if (kind === "getter") Object.defineProperty(body.policyBindings, "issuancePolicyHash",
      { enumerable: true, get() { accesses++; return "a".repeat(64); } });
    if (kind === "symbol") body.policyBindings[Symbol("extra")] = 1;
    if (kind === "array-property") body.reasons.extra = "unexpected";
    expect(await verify(value, body)).toMatchObject({ valid: false, executionAllowed: false });
    expect(accesses).toBe(0);
  });
  it("a genuine future-dated control is not attested as the current effective floor", async () => {
    const value = await fixture({ issued: true }), { control } = await supersede(value);
    const future = await value.sign({ ...control, issuedAt: new Date(value.now.getTime() + 1000).toISOString() });
    value.db.prepare("UPDATE a6_authority_controls SET signed_control_json=?, unsigned_control_hash=?")
      .run(JSON.stringify(future), await a6AuthorityControlHash(future));
    const { body } = await value.call();
    expect(body.signature).toBeUndefined(); expect(body.executionAllowed).toBe(false);
  });
  it("snapshot overflow refuses truncation rather than signing a partial history", async () => {
    const value = await fixture(), lifecycle = a6AuthorityLifecycleId(value.policy);
    const insert = value.db.prepare("INSERT INTO a6_authority_issuances VALUES(?,?,?,?,?)");
    for (let epoch = 1; epoch <= 129; epoch++) insert.run(lifecycle, epoch, lifecycle + "-e" + epoch, "a".repeat(64), "{}");
    const { body } = await value.call();
    expect(body.signature).toBeUndefined(); expect(body.reason).toBe("UNREADABLE_OR_INCONSISTENT_STATE");
    expect(value.queries.filter(sql => sql.startsWith("SELECT"))).toHaveLength(1);
  });
  it("an authority not yet valid is not signed as active or absent", async () => {
    const value = await fixture({ issued: true }), at = new Date(Date.parse(value.authority.validFrom) - 1);
    const { body } = await value.call({ at });
    expect(body.signature).toBeUndefined(); expect(body.executionAllowed).toBe(false);
  });
  it("cryptographic tampering and missing protected expectations refuse a genuine payload", async () => {
    const value = await fixture({ issued: true }), { body } = await value.call(), tampered = structuredClone(body);
    const first = body.signature.value[0] === "A" ? "B" : "A";
    tampered.signature.value = first + body.signature.value.slice(1);
    expect(await verify(value, tampered)).toMatchObject({ valid: false, executionAllowed: false });
    expect(await verifyAuthorityWitness(body, { challenge: CHALLENGE, now: value.now, pinnedKeys: value.pins }))
      .toMatchObject({ valid: false, executionAllowed: false });
  });
  it("a validly re-signed unknown field cannot widen the witness contract", async () => {
    const value = await fixture(), { body } = await value.call();
    const { signature: _signature, ...unsigned } = body;
    const extra = await value.sign({ ...unsigned, servingReady: true });
    expect(await verify(value, extra)).toMatchObject({ valid: false, executionAllowed: false });
  });
  it("re-signed execution or K2 substitution is rejected and this witness cannot satisfy live-status v2", async () => {
    const value = await fixture({ issued: true }), { body } = await value.call();
    const { signature: _signature, ...unsigned } = body;
    for (const change of [{ executionAllowed: true }, { decision: "ACTIVATE" },
      { policyBindings: { ...unsigned.policyBindings, recordJudgeDelegation: { status: "ACTIVE",
        hash: unsigned.policyBindings.captureStandingPolicyHash } } }]) {
      const forged = await value.sign({ ...unsigned, ...change });
      expect(await verify(value, forged)).toMatchObject({ valid: false, executionAllowed: false });
    }
    expect(await verifyCatalogControlLiveStatusAttestation(body, { httpStatus: 503, now: value.now,
      pinnedCatalogPublicKeys: value.pins })).toMatchObject({ valid: false });
  });
});
