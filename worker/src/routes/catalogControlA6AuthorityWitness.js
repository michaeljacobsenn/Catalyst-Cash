// Authenticated observation only: no issuer/control calls, mutations, alerts, migrations or execution permission.
import { a6AuthorityLifecycleId, a6IssuancePolicyHash } from "../../../shared/a6BoundedPilotAuthority.js";
import { a6AuthorityControlHash, a6UnsignedAuthorityHash, replayA6AuthorityControlChain, verifySignedA6Authority } from "../../../shared/a6AuthorityRevocation.js";
import { canonicalCatalogJson } from "../../../shared/catalogEnvelopeSignature.js";
import { c341A6Signer, c341A6Trust, c341IsolatedWorkerContext } from "./catalogControlC341PilotContext.js";
import { areAuthorityTokensSeparated, catalogControlA6AuthorityInternals } from "./catalogControlA6Authority.js";
import { isAuthorized, jsonResponse } from "./catalogControlSchema.js";
import { normalizeCatalogControlRuntimeVersion } from "./catalogControlRuntimeVersion.js";
import { catalogRecordControlBindingFromEnv, normalizeCatalogRecordControlBinding } from "./catalogRecordControlBinding.js";
import { A6_WITNESS_PATH, A6_WITNESS_TYPE, authorityWitnessReasons, signAuthorityWitness } from "./catalogControlA6AuthorityWitnessSchema.js";
const LIMIT = 128;
const STORAGE = Object.freeze({
  a6_authority_issuances: ["lifecycle_id", "authority_epoch", "authority_id", "unsigned_authority_hash", "signed_authority_json"],
  a6_authority_controls: ["lifecycle_id", "sequence", "unsigned_control_hash", "signed_control_json", "signed_successor_authority_json"],
  a6_active_authorities: ["authority_id", "authority_epoch", "valid_until", "active"],
});
const SNAPSHOT_SQL = `SELECT
(SELECT COUNT(*) FROM a6_authority_issuances WHERE lifecycle_id = ?) AS issuanceCount,
(SELECT COUNT(*) FROM a6_authority_controls WHERE lifecycle_id = ?) AS controlCount,
(SELECT COUNT(*) FROM a6_active_authorities WHERE authority_id LIKE ?) AS activeIndexCount,
(SELECT json_group_array(json_object('epoch',authority_epoch,'id',authority_id,'hash',unsigned_authority_hash,'signed',signed_authority_json))
 FROM (SELECT * FROM a6_authority_issuances WHERE lifecycle_id = ? ORDER BY authority_epoch LIMIT 129)) AS issuances,
(SELECT json_group_array(json_object('sequence',sequence,'hash',unsigned_control_hash,'signed',signed_control_json,'successor',signed_successor_authority_json))
 FROM (SELECT * FROM a6_authority_controls WHERE lifecycle_id = ? ORDER BY sequence LIMIT 129)) AS controls,
(SELECT json_group_array(json_object('id',authority_id,'epoch',authority_epoch,'until',valid_until,'active',active))
 FROM (SELECT * FROM a6_active_authorities WHERE authority_id LIKE ? ORDER BY authority_epoch LIMIT 129)) AS activeIndex`;
const invalid = () => { throw new TypeError("a6_witness_snapshot_invalid"); };
const digest = async value => {
  const bytes = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonicalCatalogJson(value)));
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, "0")).join("");
};
async function snapshot(db, lifecycleId) {
  if (!db) invalid();
  for (const [table, columns] of Object.entries(STORAGE)) {
    const info = await db.prepare("PRAGMA table_info(" + table + ")").bind().all();
    if (info?.success === false || !Array.isArray(info?.results)
      || !columns.every(column => info.results.some(row => row.name === column))) invalid();
  }
  const prefix = lifecycleId ? lifecycleId + "-e%" : "";
  const row = await db.prepare(SNAPSHOT_SQL).bind(lifecycleId, lifecycleId, prefix, lifecycleId, lifecycleId, prefix).first();
  if (!row) invalid();
  const result = {};
  for (const [count, key] of [["issuanceCount", "issuances"], ["controlCount", "controls"], ["activeIndexCount", "activeIndex"]]) {
    if (!Number.isSafeInteger(row[count]) || row[count] < 0 || row[count] > LIMIT
      || typeof row[key] !== "string" || new TextEncoder().encode(row[key]).length > 1024 * 1024) invalid();
    try { result[key] = JSON.parse(row[key]); } catch { invalid(); }
    if (!Array.isArray(result[key]) || result[key].length !== row[count]) invalid();
  }
  return result;
}
function decode(value) {
  if (typeof value !== "string" || new TextEncoder().encode(value).length > 65536) invalid();
  try { return JSON.parse(value); } catch { invalid(); }
}
async function observe(records, policy, now, trust) {
  if (!policy) return { state: "UNCONFIGURED", authority: null, floor: null };
  const lifecycleId = a6AuthorityLifecycleId(policy);
  if (!records.issuances.length) {
    if (records.controls.length || records.activeIndex.length) invalid();
    return { state: "ABSENT", authority: null, floor: null };
  }
  const verified = new Map();
  for (const row of records.issuances) {
    const authority = decode(row.signed);
    await verifySignedA6Authority(authority, policy, { now, ...trust, restoreOnly: true });
    const hash = await a6UnsignedAuthorityHash(authority);
    if (authority.lifecycleId !== lifecycleId || row.id !== authority.authorityId || row.epoch !== authority.authorityEpoch
      || row.hash !== hash || verified.has(row.id)) invalid();
    verified.set(row.id, { authority, hash });
  }
  const genesis = verified.get(lifecycleId + "-e1");
  if (!genesis) invalid();
  const controls = records.controls.map(row => decode(row.signed));
  if (controls.some(control => Date.parse(control.issuedAt) > now.getTime())) invalid();
  const chain = await replayA6AuthorityControlChain({ genesis: { authorityId: genesis.authority.authorityId,
    authorityEpoch: 1, unsignedAuthorityHash: genesis.hash }, controls, policy, now, ...trust });
  const known = new Map([[genesis.authority.authorityId, genesis]]);
  for (let index = 0; index < controls.length; index++) {
    const control = controls[index], row = records.controls[index];
    // The shared replay verifies signature, sequence, previous hash, target and terminal revoke.
    if (row.sequence !== control.sequence || row.hash !== await a6AuthorityControlHash(control)) invalid();
    if (control.action === "SUPERSEDE") {
      const authority = decode(row.successor);
      await verifySignedA6Authority(authority, policy, { now, ...trust, restoreOnly: true });
      const hash = await a6UnsignedAuthorityHash(authority);
      if (authority.authorityId !== control.successor.authorityId || authority.authorityEpoch !== control.successor.authorityEpoch
        || hash !== control.successor.unsignedAuthorityHash || known.has(authority.authorityId)
        || authority.supersedes?.authorityId !== control.authorityId
        || authority.supersedes?.authorityEpoch !== control.authorityEpoch
        || authority.supersedes?.unsignedAuthorityHash !== control.unsignedAuthorityHash) invalid();
      known.set(authority.authorityId, { authority, hash });
    } else if (row.successor !== null) invalid();
  }
  for (const [id, value] of verified) {
    if (!known.has(id) || known.get(id).hash !== value.hash) invalid();
  }
  if (records.activeIndex.length !== known.size) invalid();
  const indexIds = new Set();
  for (const row of records.activeIndex) {
    const value = known.get(row.id), active = chain.active?.authorityId === row.id;
    if (!value || indexIds.has(row.id) || row.epoch !== value.authority.authorityEpoch
      || row.until !== value.authority.validUntil || row.active !== (active ? 1 : 0)) invalid();
    indexIds.add(row.id);
  }
  const floor = { lifecycleId, sequence: chain.sequence, controlHash: chain.controlHash, active: chain.active };
  if (!chain.active) return { state: "REVOKED", authority: null, floor };
  const current = known.get(chain.active.authorityId);
  if (!current || current.hash !== chain.active.unsignedAuthorityHash) invalid();
  const authority = { authorityId: current.authority.authorityId, authorityEpoch: current.authority.authorityEpoch,
    unsignedAuthorityHash: current.hash, validFrom: current.authority.validFrom, validUntil: current.authority.validUntil };
  const expired = Date.parse(authority.validUntil) <= now.getTime();
  if (!expired) await verifySignedA6Authority(current.authority, policy, { now, ...trust });
  return { state: expired ? "EXPIRED" : "ACTIVE", authority, floor };
}
export async function handleCatalogControlA6AuthorityWitness({ request, url, env, options = {} }) {
  if (url.pathname !== A6_WITNESS_PATH) return null;
  if (request.method !== "GET") return jsonResponse({ error: "method_not_allowed" }, 405);
  const token = String(env?.CATALOG_CONTROL_STATUS_TOKEN || "").trim();
  if (token.length < 43 || token.length > 512) return jsonResponse({ error: "a6_witness_read_role_unavailable" }, 503);
  if (!areAuthorityTokensSeparated(env, token, "CATALOG_CONTROL_STATUS_TOKEN"))
    return jsonResponse({ error: "a6_witness_roles_not_separated" }, 503);
  if (!isAuthorized(request, token)) return jsonResponse({ error: "unauthorized" }, 401);
  const entries = [...url.searchParams.entries()];
  if (entries.length !== 1 || entries[0][0] !== "challenge" || !/^[a-f0-9]{64}$/.test(entries[0][1]))
    return jsonResponse({ error: "a6_witness_query_invalid" }, 400);
  try {
    const now = options.now || new Date();
    const isolated = c341IsolatedWorkerContext(env);
    const trust = c341A6Trust(env);
    if (!isolated && options.pinnedKeys) trust.pinnedKeys = options.pinnedKeys;
    const runtimeVersion = normalizeCatalogControlRuntimeVersion(env?.CF_VERSION_METADATA);
    const recordControl = normalizeCatalogRecordControlBinding(catalogRecordControlBindingFromEnv(env));
    const publicCatalogCanonicalHash = String(env?.CATALOG_PUBLIC_SOURCE_CANONICAL_HASH || "").trim();
    if (!runtimeVersion || !recordControl || !/^[a-f0-9]{64}$/.test(publicCatalogCanonicalHash)) invalid();
    const encoded = String(env?.CATALOG_A6_ISSUANCE_POLICY_JSON || "").trim();
    const policy = encoded ? catalogControlA6AuthorityInternals.loadPolicy(env) : null;
    if (catalogControlA6AuthorityInternals.usesScopedCaptureReleaseBinding(env)
      && (!policy || !catalogControlA6AuthorityInternals.hasCaptureReleaseBinding(env, policy))) invalid();
    const lifecycleId = policy ? a6AuthorityLifecycleId(policy) : null;
    const records = await snapshot(env?.DB, lifecycleId);
    const state = await observe(records, policy, now, trust);
    const selection = policy ? Object.fromEntries(["scope", "appSnapshotCommit", "manifestDigest", "runtimeRootHash",
      "selectionHash", "sourceGroupsHash", "releaseBindingHash"].map(key => [key, policy[key]])) : null;
    const unsigned = { schemaVersion: isolated ? 2 : 1, type: A6_WITNESS_TYPE, challenge: entries[0][1], attestedAt: now.toISOString(),
      workerName: isolated?.target.workerName ?? "catalystcash-api",
      ...(isolated ? { targetDigest: isolated.target.targetDigest } : {}), runtimeVersion, publicCatalogCanonicalHash, recordControl,
      selection: selection ? { lifecycleId, ...selection } : null, authorityState: state.state,
      authority: state.authority, floor: state.floor,
      policyBindings: { issuancePolicyHash: policy ? await a6IssuancePolicyHash(policy) : null,
        captureStandingPolicyHash: policy?.standingPolicy ? await digest(policy.standingPolicy) : null,
        recordJudgeDelegation: { status: "NOT_CONFIGURED", hash: null } },
      decision: "HOLD", reasons: authorityWitnessReasons(state.state), executionAllowed: false };
    const signed = await signAuthorityWitness(unsigned, env, { ...options, now, pinnedKeys: trust.pinnedKeys,
      ...(isolated ? { target: isolated.target, signer: c341A6Signer(env) } : {}) });
    return jsonResponse(signed, 503);
  } catch {
    return jsonResponse({ error: "a6_witness_unavailable", reason: "UNREADABLE_OR_INCONSISTENT_STATE",
      executionAllowed: false }, 503);
  }
}
