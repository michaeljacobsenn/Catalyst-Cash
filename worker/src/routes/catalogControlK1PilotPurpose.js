import { a6AuthorityLifecycleId, a6IssuancePolicyHash, validateA6IssuancePolicy } from "../../../shared/a6BoundedPilotAuthority.js";
import { a6AuthorityControlHash, a6UnsignedAuthorityHash, replayA6AuthorityControlChain,
  verifySignedA6Authority } from "../../../shared/a6AuthorityRevocation.js";
import { hashCatalogValueSync } from "../../../shared/catalogValueHash.js";
import { a6FinitePilotProgrammeWindows, isC341FinitePilotWindow } from "../../../shared/a6FreshnessCapacity.js";
import { isExactA6PilotScope } from "../../../shared/a6PilotScopes.js";
import { c341A6Trust, c341IsolatedWorkerContext } from "./catalogControlC341PilotContext.js";
import { CURRENT_REWARDS_RECORD_INVENTORY, resolveRewardsInventoryDescriptor } from "../../../shared/rewardsRecordInventoryContracts.js";

// An independently approved final candidate may pin one exact purpose core.
// Runtime bindings can further restrict that build but cannot reopen publication.
export const C341_WORKER_PURPOSE_CORE_ID = null;
export const C341_WORKER_PURPOSE_BINDING = "CATALOG_K1_SUPERVISED_PILOT_PURPOSE_SHA256";
export const C341_PUBLIC_HOLD = "catalog_held_for_supervised_pilot";

export function c341PublicCatalogHeld() {
  return C341_WORKER_PURPOSE_CORE_ID !== null;
}

const HASH = /^[a-f0-9]{64}$/u;
const ID = /^[A-Za-z0-9:_-]{1,160}$/u;
const KEYS = ["purposeCoreId", "descriptorSha256", "assignmentIdentity", "lifecycleId", "mode",
  "bootstrapFrom", "bootstrapUntil", "days", "recoveryUntil", "revokeFrom", "revokeUntil"];
const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const RECOVERY_TICK_OFFSET_MS = 17 * 60_000;
const RECOVERY_DISPATCH_GRACE_MS = 5 * 60_000;
export const C341_RECOVERY_CRON = "17 * * * *";
const eastern = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York",
  year: "numeric", month: "2-digit", day: "2-digit" });
const sqlClock = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";
const exact = (value, keys) => value && Object.getPrototypeOf(value) === Object.prototype
  && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const canonicalTime = (value) => typeof value === "string" && Number.isFinite(Date.parse(value))
  && new Date(value).toISOString() === value;

/** Derived only from the compiled purpose and release-permit-bound plain binding. */
export function c341WorkerPurpose(env) {
  const coreId = c341IsolatedWorkerContext(env)?.target.purposeCoreId ?? C341_WORKER_PURPOSE_CORE_ID;
  return coreId === null ? null : validateC341WorkerBinding(env?.[C341_WORKER_PURPOSE_BINDING], coreId);
}

export function validateC341WorkerBinding(raw, expectedCoreId) {
  try {
    if (typeof raw !== "string" || raw.length > 8192) return false;
    const body = JSON.parse(raw);
    if (!exact(body, KEYS) || !HASH.test(body.purposeCoreId)
      || body.purposeCoreId !== expectedCoreId || !HASH.test(body.descriptorSha256)
      || !HASH.test(body.assignmentIdentity) || !ID.test(body.lifecycleId)
      || !["ACTIVE", "RECOVERY_READ_ONLY"].includes(body.mode)
      || ![body.bootstrapFrom, body.bootstrapUntil, body.recoveryUntil, body.revokeFrom, body.revokeUntil].every(canonicalTime)
      || body.bootstrapFrom >= body.bootstrapUntil || body.revokeFrom >= body.revokeUntil
      || !Array.isArray(body.days) || body.days.length !== 7) return false;
    let previousDate = Date.parse(eastern.format(Date.parse(body.bootstrapFrom)) + "T00:00:00.000Z");
    let previousUntil = body.bootstrapUntil;
    for (const day of body.days) {
      if (!exact(day, ["date", "from", "monitorFrom", "until"])
        || ![day.from, day.monitorFrom, day.until].every(canonicalTime)
        || day.date !== eastern.format(Date.parse(day.from))
        || Date.parse(day.date + "T00:00:00.000Z") !== previousDate + DAY_MS
        || day.from < previousUntil || day.from >= day.monitorFrom || day.monitorFrom >= day.until
        || Date.parse(day.until) - Date.parse(day.from) > DAY_MS
        || !isEasternMonitorTime(day.monitorFrom, day.date)) return false;
      previousDate += DAY_MS;
      previousUntil = day.until;
    }
    if (body.recoveryUntil < previousUntil || Date.parse(body.recoveryUntil) - Date.parse(previousUntil) > DAY_MS) return false;
    return body;
  } catch {
    return false;
  }
}

const GENESIS_INVENTORY_KEYS = ["recordInventory", "manifestDigest", "appSnapshotCommit", "selectionHash",
  "authorityId", "authorityEpoch", "cohortHash", "genesisPolicyHash", "programmeRootSha256"];

export function c341GenesisInventoryBinding(standing, purpose) {
  const binding = standing?.inventoryBinding;
  return Boolean(purpose && exact(binding, GENESIS_INVENTORY_KEYS)
    && standing.denominator === 341 && standing.authorityEpoch === 1 && binding.authorityEpoch === 1
    && binding.authorityId === purpose.lifecycleId + "-e1" && standing.authorityId === binding.authorityId
    && resolveRewardsInventoryDescriptor(binding.recordInventory) === CURRENT_REWARDS_RECORD_INVENTORY
    && [binding.genesisPolicyHash, binding.programmeRootSha256, binding.manifestDigest, binding.selectionHash, binding.cohortHash]
      .every(value => typeof value === "string" && HASH.test(value))
    && typeof binding.appSnapshotCommit === "string" && /^[a-f0-9]{40}$/u.test(binding.appSnapshotCommit)
    && isExactA6PilotScope("EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY", standing.cohort)
    && binding.cohortHash === hashCatalogValueSync([...standing.cohort].sort())
    && standing.cohortHash === binding.cohortHash && standing.selectionHash === binding.selectionHash
    && standing.assignmentIdentity === purpose.assignmentIdentity
    && standing.assignmentIdentity === hashCatalogValueSync([binding.authorityId, 1, binding.selectionHash, binding.cohortHash])
    && standing.windowStart === purpose.days[0].date && standing.windowEnd === purpose.days.at(-1).date);
}

export async function c341GenesisAssignmentMatchesPolicy(standing, purpose, policy) {
  if (!c341GenesisInventoryBinding(standing, purpose) || policy.allocation?.schemaVersion !== 6) return false;
  const window = policy.allocation.acquisitionWindow, binding = standing.inventoryBinding;
  if (!isC341FinitePilotWindow(window) || window.sourceBasis?.purposeCoreId !== purpose.purposeCoreId
    || hashCatalogValueSync(window) !== binding.programmeRootSha256
    || binding.genesisPolicyHash !== await a6IssuancePolicyHash(policy)
    || policy.appSnapshotCommit !== binding.appSnapshotCommit || policy.manifestDigest !== binding.manifestDigest
    || policy.selectionHash !== binding.selectionHash || a6AuthorityLifecycleId(policy) !== purpose.lifecycleId
    || policy.standingPolicy.ownerPrincipalId !== standing.owner) return false;
  const [bootstrap, ...days] = a6FinitePilotProgrammeWindows(window);
  return bootstrap.effectiveFrom === purpose.bootstrapFrom && bootstrap.expiresAt === purpose.bootstrapUntil
    && days.every((record, index) => record.effectiveFrom === purpose.days[index].from
      && record.expiresAt === purpose.days[index].until);
}

export function c341FirstDailyGenesisGuard(purpose, policy, authority, liveness) {
  if (!purpose || purpose.mode !== "ACTIVE" || authority.authorityEpoch !== 1 || authority.supersedes !== null
    || !liveness?.ready || liveness.outcome !== "SUCCEEDED" || liveness.scope !== policy.scope
    || liveness.policyHash !== authority.policyHash || liveness.releaseBindingHash !== policy.releaseBindingHash
    || ![liveness.completedAt, liveness.receivedAt, liveness.freshUntil].every(canonicalTime)
    || liveness.completedAt < purpose.bootstrapFrom || liveness.completedAt > liveness.receivedAt
    || liveness.receivedAt >= purpose.bootstrapUntil) return false;
  const day = purpose.days[0];
  const roles = [authority.roleAuthorizations.reviewer, authority.roleAuthorizations.judge,
    policy.standingPolicy.reviewerAuthorization, policy.standingPolicy.judgeAuthorization];
  const start = [day.from, authority.validFrom, policy.standingPolicy.windowStart, ...roles.map(role => role.issuedAt)].sort().at(-1);
  const end = [day.until, authority.validUntil, policy.standingPolicy.windowEnd, liveness.freshUntil,
    ...roles.map(role => role.expiresAt)].sort()[0];
  const now = new Date().toISOString();
  if (now < start || now >= end) return false;
  // Use the actual mutation clock and exactly the already-verified latest append-only witness.
  return { predicate: sqlClock + " >= ? AND " + sqlClock + " < ?"
    + " AND NOT EXISTS (SELECT 1 FROM a6_authority_issuances WHERE lifecycle_id = ?)"
    + " AND NOT EXISTS (SELECT 1 FROM a6_authority_controls WHERE lifecycle_id = ?)"
    + " AND NOT EXISTS (SELECT 1 FROM a6_active_authorities WHERE authority_id LIKE ?)"
    + " AND EXISTS (SELECT 1 FROM catalog_control_capture_liveness AS l WHERE l.attempt_id = ?"
    + " AND l.scope = ? AND l.policy_hash = ? AND l.release_binding_hash = ? AND l.outcome = 'SUCCEEDED'"
    + " AND l.completed_at = ? AND l.received_at = ? AND l.payload_sha256 = ? AND l.payload_json = ?"
    + " AND NOT EXISTS (SELECT 1 FROM catalog_control_capture_liveness AS newer"
    + " WHERE newer.scope = l.scope AND newer.policy_hash = l.policy_hash AND newer.attempt_id <> l.attempt_id"
    + " AND (newer.completed_at > l.completed_at OR (newer.completed_at = l.completed_at AND newer.received_at >= l.received_at))))",
    args: [start, end, purpose.lifecycleId, purpose.lifecycleId, purpose.lifecycleId + "-e%",
      liveness.attemptId, liveness.scope, liveness.policyHash, liveness.releaseBindingHash,
      liveness.completedAt, liveness.receivedAt, liveness.payloadSha256, liveness.payloadJson] };
}

const AUTHORITY_READBACK = `
SELECT
  (SELECT json_group_array(json_object('id', authority_id, 'hash', unsigned_authority_hash, 'signed', signed_authority_json))
    FROM (SELECT * FROM a6_authority_issuances WHERE lifecycle_id = ? ORDER BY authority_epoch LIMIT 2)) AS issued,
  (SELECT json_group_array(json_object('sequence', sequence, 'hash', unsigned_control_hash, 'signed', signed_control_json,
    'successor', signed_successor_authority_json))
    FROM (SELECT * FROM a6_authority_controls WHERE lifecycle_id = ? ORDER BY sequence LIMIT 9)) AS controls,
  (SELECT json_group_array(json_object('id', authority_id, 'epoch', authority_epoch, 'until', valid_until, 'active', active))
    FROM (SELECT * FROM a6_active_authorities WHERE authority_id LIKE ? ORDER BY authority_epoch LIMIT 9)) AS index_rows
`;

/** Fixed, bounded, read-only replay. The original D1 mutations still own issuance and revocation. */
export async function readC341AuthorityState(env, purpose, standing) {
  try {
    if (!purpose || !env?.DB || standing?.assignmentIdentity !== purpose.assignmentIdentity
      || standing.denominator !== 341 || standing.authorityEpoch !== 1
      || standing.authorityId !== purpose.lifecycleId + "-e1" || !/^a6-[a-f0-9]{64}$/u.test(purpose.lifecycleId)) return null;
    const raw = env.CATALOG_A6_ISSUANCE_POLICY_JSON;
    if (typeof raw !== "string" || raw.length > 64 * 1024) return null;
    const policy = validateA6IssuancePolicy(JSON.parse(raw));
    if (a6AuthorityLifecycleId(policy) !== purpose.lifecycleId || policy.selectionHash !== standing.selectionHash
      || policy.manifestDigest !== standing.inventoryBinding?.manifestDigest
      || policy.appSnapshotCommit !== standing.inventoryBinding?.appSnapshotCommit) return null;
    const committedGenesis = Object.hasOwn(standing.inventoryBinding, "genesisPolicyHash");
    if ((isC341FinitePilotWindow(policy.allocation?.acquisitionWindow) || committedGenesis)
      && !await c341GenesisAssignmentMatchesPolicy(standing, purpose, policy)) return null;
    const now = new Date();
    const snapshot = await env.DB.prepare(AUTHORITY_READBACK).bind(purpose.lifecycleId, purpose.lifecycleId, purpose.lifecycleId + "-e%").first();
    const [issued, controls, index] = ["issued", "controls", "index_rows"].map(key => {
      const text = snapshot?.[key];
      if (typeof text !== "string" || text.length > 1024 * 1024) throw new TypeError("c341_authority_history_unreadable");
      const rows = JSON.parse(text);
      if (!Array.isArray(rows)) throw new TypeError("c341_authority_history_unreadable");
      return rows;
    });
    if (!issued.length && !controls.length && !index.length) {
      return { current: null, historical: new Map(), genesisAbsent: committedGenesis };
    }
    if (issued.length !== 1 || controls.length > purpose.days.length + 1 || index.length !== issued.length + controls.filter(row => row.successor !== null).length)
      return null;
    const historical = new Map();
    const add = async (rawAuthority, approved) => {
      const authority = JSON.parse(rawAuthority);
      await verifySignedA6Authority(authority, policy, { ...c341A6Trust(env), now, restoreOnly: true });
      const authorityHash = await a6UnsignedAuthorityHash(authority);
      const matching = index.filter(row => row.id === authority.authorityId);
      if (authority.authorityId !== approved.authorityId || authority.authorityEpoch !== approved.authorityEpoch
        || authorityHash !== approved.unsignedAuthorityHash || historical.has(authority.authorityEpoch)
        || matching.length !== 1 || matching[0].epoch !== authority.authorityEpoch || matching[0].until !== authority.validUntil) {
        throw new TypeError("c341_authority_identity_changed");
      }
      const { authorityId, authorityEpoch } = authority;
      const assignmentIdentity = hashCatalogValueSync([authorityId, authorityEpoch, standing.selectionHash, standing.cohortHash]);
      historical.set(authorityEpoch, Object.freeze({ authorityId, epoch: authorityEpoch, assignmentIdentity, authorityHash,
        validFrom: authority.validFrom, validUntil: authority.validUntil }));
    };
    const genesis = { authorityId: standing.authorityId, authorityEpoch: 1, unsignedAuthorityHash: issued[0].hash };
    if (issued[0].id !== genesis.authorityId
      || (!committedGenesis && genesis.unsignedAuthorityHash !== standing.inventoryBinding.authorityHash)) return null;
    await add(issued[0].signed, genesis);
    if (historical.get(1)?.assignmentIdentity !== standing.assignmentIdentity) return null;
    const signedControls = controls.map(row => JSON.parse(row.signed));
    if (signedControls.some(control => Date.parse(control.issuedAt) > now.getTime())) return null;
    const floor = await replayA6AuthorityControlChain({ genesis, controls: signedControls, policy, now, ...c341A6Trust(env) });
    for (const [offset, control] of signedControls.entries()) {
      const row = controls[offset];
      if (row.sequence !== control.sequence || row.hash !== await a6AuthorityControlHash(control)) return null;
      if (control.action === "SUPERSEDE") {
        await add(row.successor, control.successor);
      } else if (row.successor !== null) return null;
    }
    if (index.some(row => row.active !== (floor.active?.authorityId === row.id ? 1 : 0))) return null;
    const current = floor.active ? historical.get(floor.active.authorityEpoch) : null;
    if (floor.active && current?.authorityHash !== floor.active.unsignedAuthorityHash) return null;
    return { current, historical };
  } catch { return null; }
}

function isEasternMonitorTime(time, date) {
  const instant = new Date(time);
  return eastern.format(instant) === date && instant.toISOString().endsWith(":30:00.000Z")
    && new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "2-digit",
      minute: "2-digit", hourCycle: "h23" }).format(instant) === "09:30";
}

function c341RecoveryNoticeWindow(purpose, day, scheduledAt) {
  if (!day || !canonicalTime(scheduledAt) || scheduledAt < day.monitorFrom) return null;
  const tick = Date.parse(scheduledAt);
  if (tick % HOUR_MS !== RECOVERY_TICK_OFFSET_MS) return null;
  const finalTick = Math.ceil((Date.parse(day.until) - RECOVERY_TICK_OFFSET_MS) / HOUR_MS) * HOUR_MS
    + RECOVERY_TICK_OFFSET_MS;
  if (tick > finalTick) return null;
  const closes = Math.min(Date.parse(purpose.recoveryUntil), tick + RECOVERY_DISPATCH_GRACE_MS);
  if (closes <= tick || eastern.format(tick) !== day.date || eastern.format(closes - 1) !== day.date) return null;
  return { from: scheduledAt, until: new Date(closes).toISOString() };
}

// null is the original Worker. false is a C341 refusal. A guard is consumed
// at the actual D1 mutation, where SQLite's clock and authority row are current.
export function c341WriteGuard(purpose, effect, subject) {
  if (purpose === null) return null;
  if (!purpose || purpose.mode !== "ACTIVE") return false;
  const { lifecycleId, authorityId, epoch, assignmentIdentity, occurrence, validFrom, scheduledAt, completedAt } = subject;
  if ((lifecycleId != null && lifecycleId !== purpose.lifecycleId)
    || (assignmentIdentity != null && assignmentIdentity !== purpose.assignmentIdentity)) return false;
  const now = new Date().toISOString();
  const date = eastern.format(Date.parse(now));
  const day = purpose.days.find(entry => entry.date === date);
  let from;
  let until;
  let authority = "active";
  switch (effect) {
    case "bootstrap":
    case "liveness":
      if (now >= purpose.bootstrapFrom && now < purpose.bootstrapUntil) {
        from = purpose.bootstrapFrom;
        until = purpose.bootstrapUntil;
        authority = "initial";
      } else if (effect === "liveness") {
        from = day?.from;
        until = day?.until;
      }
      break;
    case "isolated-daily-liveness":
      // The new day attests its FULL renewal before the signed successor exists.
      // This evidence needs the immediate unrevoked predecessor, even after its execution window.
      if (!day || !canonicalTime(completedAt) || completedAt < day.from || completedAt > now
        || authorityId !== purpose.lifecycleId + "-e" + epoch) return false;
      from = day.from;
      until = day.until;
      authority = "unrevoked";
      break;
    case "report":
    case "observe":
    case "notice":
      if (occurrence !== "daily:" + date) return false;
      from = effect === "observe" ? day?.monitorFrom : day?.from;
      until = day?.until;
      // A missing Mac run must not suppress the separately dated monitor or
      // notice. The assigned authority identity must still be unrevoked.
      if (effect !== "report") authority = "unrevoked";
      break;
    case "recovery-notice": {
      if (occurrence !== "daily:" + date) return false;
      const window = c341RecoveryNoticeWindow(purpose, day, scheduledAt);
      if (!window) return false;
      ({ from, until } = window);
      authority = "unrevoked";
      break;
    }
    case "reconcile": {
      const owed = purpose.days.find(entry => occurrence === "daily:" + entry.date);
      from = owed?.monitorFrom;
      until = purpose.recoveryUntil;
      authority = "unrevoked";
      break;
    }
    case "supersede":
      from = day?.from;
      until = day?.until;
      // The old day may have expired. The signed transition can succeed only
      // from the original still-unrevoked predecessor and exact policy.
      authority = "unrevoked";
      break;
    case "revoke":
      from = purpose.revokeFrom;
      until = purpose.revokeUntil;
      authority = "unrevoked";
      break;
    default:
      return false;
  }
  if (authority === "active" && validFrom && validFrom > from) from = validFrom;
  if (!from || !until || now < from || now >= until) return false;
  const clock = sqlClock + " >= ? AND " + sqlClock + " < ?";
  if (authority === "initial") {
    return { predicate: clock + " AND NOT EXISTS (SELECT 1 FROM a6_authority_issuances WHERE lifecycle_id = ?)",
      args: [from, until, purpose.lifecycleId] };
  }
  if (!ID.test(authorityId) || !Number.isSafeInteger(epoch) || epoch < 1) return false;
  return {
    predicate: clock + " AND EXISTS (SELECT 1 FROM a6_active_authorities WHERE authority_id = ?"
      + " AND authority_epoch = ? AND active = 1"
      + (authority === "active" ? " AND valid_until > " + sqlClock : "") + ")",
    args: [from, until, authorityId, epoch],
  };
}

/** The first scheduled occurrence also exists when its epoch-1 issuance has not happened. */
export function c341FirstDayNoticeGuard(purpose, standing, state, { occurrence, scheduledAt, settle = false }) {
  if (purpose?.mode !== "ACTIVE" || !c341GenesisInventoryBinding(standing, purpose)) return false;
  const day = purpose.days[0];
  if (occurrence !== "daily:" + day.date || scheduledAt !== day.monitorFrom
    || (!state?.current && state?.genesisAbsent !== true)) return false;
  if (settle && state.current) return c341WriteGuard(purpose, "reconcile", {
    ...state.current, assignmentIdentity: standing.assignmentIdentity, occurrence,
  });
  const until = settle ? purpose.recoveryUntil
    : new Date(Math.min(Date.parse(day.until), Date.parse(day.monitorFrom) + 60_000)).toISOString();
  const now = new Date().toISOString();
  if (now < day.monitorFrom || now >= until) return false;
  const time = sqlClock + " >= ? AND " + sqlClock + " < ?";
  if (state.current) {
    const current = c341WriteGuard(purpose, "notice", {
      ...state.current, assignmentIdentity: standing.assignmentIdentity, occurrence,
    });
    return current && { predicate: time + " AND (" + current.predicate + ")",
      args: [day.monitorFrom, until, ...current.args] };
  }
  return { predicate: time
    + " AND NOT EXISTS (SELECT 1 FROM a6_authority_issuances WHERE lifecycle_id = ?)"
    + " AND NOT EXISTS (SELECT 1 FROM a6_authority_controls WHERE lifecycle_id = ?)"
    + " AND NOT EXISTS (SELECT 1 FROM a6_active_authorities WHERE authority_id LIKE ?)",
    args: [day.monitorFrom, until, purpose.lifecycleId, purpose.lifecycleId, purpose.lifecycleId + "-e%"] };
}

/** Recheck before external transport. Database effect predicates are checked again on settlement. */
export async function c341CheckEffect(db, guard) {
  if (guard === null) return true;
  if (!guard) return false;
  const row = await db.prepare("SELECT 1 AS allowed WHERE " + guard.predicate).bind(...guard.args).first();
  return row?.allowed === 1;
}
