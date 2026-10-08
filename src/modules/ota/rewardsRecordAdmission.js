import { deriveRewardsAvailabilityRecords } from "../../../shared/rewardsRecordIdentity.js";
import { legacyRewardsRecordSubset, resolveRewardsRecordInventory } from "../../../shared/rewardsRecordInventory.js";
import { getBuiltInRewardsCatalog } from "../rewardsCatalog.js";
import { resolveTrustedRewardsBaseline, rewardsBaselineReleaseDigest } from "../../../shared/recordAvailability.js";
import { validateRecordCurrentnessEnvelopeBinding } from "../../../shared/recordCurrentness.js";
import { createRewardsRecordCapability, isRewardsRecordCapabilityCurrent,
  revokeRewardsRecordCapability } from "../../../shared/rewardsRecordCapability.js";
import { hashCatalogValueSync } from "../../../shared/catalogValueHash.js";
import { emitRewardsRuntimeUpdated } from "../rewardsRuntime.js";

const preparations = new WeakSet();
let committed = null;
let active = null;
let timer = null;
let bundledInventory = null;

export async function resolveRewardsRecordAdmissionBaseline(envelope) {
  const requested = envelope.RECORD_CURRENTNESS.sections.find((section) => section.payloadKey === "REWARDS_CATALOG").recordAvailability.baseline;
  const predecessor = requested.kind === "PREDECESSOR";
  if (predecessor && !committed) throw new TypeError("complete admitted predecessor required");
  const baselineCatalog = predecessor
    ? committed.envelope.REWARDS_CATALOG
    : getBuiltInRewardsCatalog();
  if (!baselineCatalog) throw new TypeError("built-in rewards baseline required");
  const completeRecords = deriveRewardsAvailabilityRecords(baselineCatalog);
  const kind = predecessor ? "PREDECESSOR" : "BUILT_IN";
  const candidates = predecessor ? [completeRecords] : [completeRecords, legacyRewardsRecordSubset(completeRecords)];
  for (const records of candidates) {
    const releaseDigest = rewardsBaselineReleaseDigest({ kind, records });
    const baseline = resolveTrustedRewardsBaseline({ kind, records, releaseDigest });
    if (baseline.releaseDigest === requested.releaseDigest && baseline.recordSetHash === requested.recordSetHash) return baseline;
  }
  throw new TypeError("requested rewards baseline does not match authoritative inventory");
}

export async function prepareRewardsRecordAdmission(envelope) {
  const section = envelope.RECORD_CURRENTNESS?.sections?.find((entry) => entry.payloadKey === "REWARDS_CATALOG");
  if (section?.authorizationMode !== "PER_RECORD") return null;
  const trustedBaseline = await resolveRewardsRecordAdmissionBaseline(envelope);
  const errors = await validateRecordCurrentnessEnvelopeBinding(envelope, { now: new Date(), trustedRewardsBaseline: trustedBaseline });
  if (errors.length) throw new TypeError(errors.join("; "));
  const capability = createRewardsRecordCapability({ envelope, trustedBaseline, now: new Date() });
  const inventory = resolveRewardsRecordInventory(deriveRewardsAvailabilityRecords(envelope.REWARDS_CATALOG));
  const prepared = Object.freeze({ envelope, capability, inventory });
  preparations.add(prepared);
  return prepared;
}

function armExpiry() {
  clearTimeout(timer);
  timer = null;
  if (!active) return;
  const scheduled = active;
  const section = active.envelope.RECORD_CURRENTNESS.sections
    .find((entry) => entry.payloadKey === "REWARDS_CATALOG");
  const now = Date.now();
  const envelopeDeadline = Date.parse(active.capability.expiresAt);
  if (!Number.isFinite(envelopeDeadline) || envelopeDeadline <= now) {
    revokeRewardsRecordCapability(active.capability);
    active = null;
    emitRewardsRuntimeUpdated({ source: "record-expiry", catalogHotApplied: true });
    return;
  }
  const deadlines = [active.capability.expiresAt, ...section.recordAvailability.recordStates
    .filter((state) => state.status === "ELIGIBLE")
    .map((state) => state.expiresAt)]
    .map(Date.parse)
    .filter((deadline) => Number.isFinite(deadline) && deadline > now);
  const delay = Math.max(0, Math.min(...deadlines) - now);
  timer = setTimeout(() => {
    timer = null;
    if (active !== scheduled) return;
    if (!isRewardsRecordCapabilityCurrent(active.capability)) {
      revokeRewardsRecordCapability(active.capability);
      active = null;
    }
    emitRewardsRuntimeUpdated({ source: "record-expiry", catalogHotApplied: true });
    armExpiry();
  }, delay);
  timer?.unref?.();
}

export function suspendRewardsRecords() {
  const previous = active;
  active = null;
  clearTimeout(timer);
  timer = null;
  return previous;
}

export function restoreRewardsRecords(previous) {
  active = previous === committed && previous && isRewardsRecordCapabilityCurrent(previous.capability) ? previous : null;
  armExpiry();
}

export function commitRewardsRecords(prepared) {
  if (prepared !== null && !preparations.has(prepared)) throw new TypeError("admitted rewards preparation required");
  if (committed && committed !== prepared) revokeRewardsRecordCapability(committed.capability);
  committed = prepared;
  active = prepared;
  armExpiry();
}

export function resetRewardsRecords() {
  suspendRewardsRecords();
  if (committed) revokeRewardsRecordCapability(committed.capability);
  committed = null;
}

export function hasRewardsRecordSnapshot() { return Boolean(committed); }

function coversTransaction(state, transactionDate) {
  if (!transactionDate) return true;
  const at = Date.parse(transactionDate);
  return Number.isFinite(at) && Boolean(state?.effectiveFrom) && Boolean(state?.effectiveThrough)
    && at >= Date.parse(state.effectiveFrom) && at < Date.parse(state.effectiveThrough);
}

export function getRewardsRecordAccess(cardKey, catalog, receipt, { quarter = null, transactionDate = null } = {}) {
  if (!active || !isRewardsRecordCapabilityCurrent(active.capability)
    || hashCatalogValueSync(catalog) !== active.capability.sectionPayloadValueHash
    || hashCatalogValueSync(receipt) !== hashCatalogValueSync(active.envelope.REWARDS_EVIDENCE)) return null;
  const identity = deriveRewardsAvailabilityRecords(active.envelope.REWARDS_CATALOG)
    .find((record) => record.cardKey === cardKey && record.surfaceId === (quarter ? "ROTATING_CATEGORIES" : "REWARDS_CATALOG")
      && (!quarter || record.recordId.endsWith(":" + quarter)));
  const state = identity && active.capability.getRecord(identity.recordId);
  if (!state) return null;
  const parent = quarter ? active.capability.getRecord(state.parentRecordId) : null;
  if (quarter && (!parent || !coversTransaction(parent, transactionDate))) return null;
  if (!coversTransaction(state, transactionDate)) return null;
  return state;
}

export function getRewardsRecordCoverage() {
  const eligible = active ? active.envelope.RECORD_CURRENTNESS.sections
    .find((section) => section.payloadKey === "REWARDS_CATALOG").recordAvailability.recordStates
    .filter((state) => active.capability.getRecord(state.recordId)).length : 0;
  const inventory = committed?.inventory
    || (bundledInventory ||= resolveRewardsRecordInventory(deriveRewardsAvailabilityRecords(getBuiltInRewardsCatalog())));
  const denominator = inventory.recordDenominator;
  return { eligible, unavailable: denominator - eligible, denominator };
}
