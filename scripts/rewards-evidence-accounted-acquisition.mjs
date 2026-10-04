// Accounted acquisition for rewards evidence (D-C7-1): the only path by which a freshly fetched v6
// observation can become CURRENT over its v5 parent.
//
// Each card is fetched under its own accounted request scheduler against the approved acquisition
// ledger: every hop's DNS and request run inside an admission whose START was appended and fsynced
// first, inside the shared admitted-transport guard. The observation then carries an `acquisition`
// block naming the exact START records attributed to it.
//
// What this proves, and what it does not. The ledger proves that attributed request starts were
// spent under the grant's lock and ceiling. It proves nothing about response content: content rests
// on the in-process transport during the run, the capture-replay re-proof the validator performs,
// and review of the written artifact. No serialized "verified" flag is ever trusted; ledger
// verification is recomputed by every caller that needs it. In-process code with full authority
// (for example one that replaces `https.request` and fabricates bodies) is outside this boundary.
// One local system clock supplies START times, observation times and the wall clock; a clock set
// back against earlier ledger records is detected, nothing more.

import { currentRewardsAcquisitionGrant, knownRewardsAcquisitionGrant, rewardsAcquisitionGrantErrors } from "./catalog-refresh-grant-policy.mjs";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ACCOUNTED_CONSUMER_CAMPAIGN_PREFIXES, installSharedAdmittedTransportGuard } from "./acquisition-accounted-consumers.mjs";
import { APPROVED_ACQUISITION_LEDGER } from "./acquisition-approved-extension.mjs";
import {
  accountedStartAttribution, acquisitionState, createAccountedRequestScheduler, currentAccountedAdmission, readAcquisitionLedger,
} from "./acquisition-grant-ledger.mjs";
// A deliberate import cycle (the audit imports the construction, which imports this module): the
// promotion authority is minted only around the real fetch and judged only by the real validator,
// never by functions a caller supplies. Nothing here runs at module evaluation.
import { fetchRewardsEvidenceObservation, validateRewardsEvidenceArtifact } from "./catalog-rewards-evidence-audit.mjs";
export const REWARDS_ACQUISITION_CAMPAIGN_PREFIX = ACCOUNTED_CONSUMER_CAMPAIGN_PREFIXES.rewardsEvidence;
export const REWARDS_ACQUISITION_KIND = "ACCOUNTED_ACQUISITION_V1";
// One card's chain: the fetch follows at most four redirects, so five admissions at most.
export const REWARDS_ACQUISITION_STARTS_PER_CARD = 5;
export const REWARDS_ACQUISITION_MIN_TIMEOUT_MS = 1_000;
export const REWARDS_ACQUISITION_MAX_TIMEOUT_MS = 20_000;
export const REWARDS_ACQUISITION_SAME_HOST_DELAY_MS = 5_000;
export const REWARDS_ACQUISITION_ANY_HOST_DELAY_MS = 2_000;
export const REWARDS_ACQUISITION_PRODUCTION_LEDGER_IDENTITY = sha256(APPROVED_ACQUISITION_LEDGER);

const V6 = "rewards-semantic-evidence-v6";
const HEX32 = /^[a-f0-9]{32}$/u;
const HEX64 = /^[a-f0-9]{64}$/u;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u;
const TEST_GRANT = /^TEST:[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/u;
const BLOCK_KEYS = ["attemptId", "baseline", "campaign", "grantId", "kind", "ledgerIdentity", "runNonce", "schemaVersion",
  "starts", "test", "timeoutMs"];
const START_KEYS = ["at", "campaign", "host", "transport", "type"];
const BASELINE_KEYS = ["byteLength", "prefixSha256", "starts"];

// Promotion authorities this module issued; a plain object with the same shape is not one.
const issuedAuthorities = new WeakSet();
// Preflights this module performed; a run starts only from one of them.
const issuedPreflights = new WeakSet();

function sha256(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function compareCodePoints(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value)
      .sort(([left], [right]) => compareCodePoints(left, right))
      .map(([key, nested]) => [key, canonical(nested)]));
  }
  return value;
}

const canonicalJson = (value) => JSON.stringify(canonical(value));
function deepFreeze(value) {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const nested of Object.values(value)) deepFreeze(nested);
  }
  return value;
}
const hasExactKeys = (value, keys) => Boolean(value) && typeof value === "object" && !Array.isArray(value)
  && canonicalJson(Object.keys(value).sort(compareCodePoints)) === canonicalJson([...keys].sort(compareCodePoints));

function fail(code, message) {
  return Object.assign(new Error("rewards evidence acquisition: " + code + (message ? ": " + message : "")), { code });
}

/** The identity the acquired observation must share with its target. */
export function rewardsAcquisitionIdentityHash(observation) {
  return sha256(canonicalJson({
    algorithmVersion: observation?.algorithmVersion, cardName: observation?.cardName, claimSetHash: observation?.claimSetHash,
    rowFactHash: observation?.rowFactHash, sourcePolicyHash: observation?.sourcePolicyHash, sourceUrl: observation?.sourceUrl,
  }));
}

/**
 * Derived, never chosen: a block copied onto another card, source, run or timeout no longer
 * recomputes, and its STARTs no longer carry its attribution.
 */
export function deriveRewardsAcquisitionAttemptId({ runNonce, cardName, sourceUrl, identityHash, timeoutMs }) {
  return sha256(canonicalJson({ runNonce, cardName, sourceUrl, identityHash, timeoutMs })).slice(0, 32);
}

export function rewardsAcquisitionStartsSha256(starts) {
  return sha256(canonicalJson(starts));
}

/**
 * Structural checks of one observation's acquisition block (no ledger). Returns error codes. The
 * block's own timeout is bounded and bound into its attempt id; `expectedTimeoutMs` is given only
 * for blocks the current run produced.
 */
export function rewardsAcquisitionBlockErrors(observation, { expectedTimeoutMs = null, acceptTestAcquisition = false } = {}) {
  if (!observation || !Object.hasOwn(observation, "acquisition")) return [];
  const block = observation.acquisition;
  const errors = [];
  if (observation.replayedFromAlgorithmVersion != null || observation.replayedFromObservationHash != null
    || observation.conditionalRevalidation != null) {
    errors.push("ACQUISITION_ON_REPLAYED_OBSERVATION");
  }
  if (!hasExactKeys(block, BLOCK_KEYS) || block.schemaVersion !== 1 || block.kind !== REWARDS_ACQUISITION_KIND
    || !HEX32.test(block.runNonce || "") || !HEX32.test(block.attemptId || "") || typeof block.test !== "boolean"
    || !Array.isArray(block.starts) || !hasExactKeys(block.baseline, BASELINE_KEYS)
    || !Number.isSafeInteger(block.baseline.starts) || block.baseline.starts < 0
    || !Number.isSafeInteger(block.baseline.byteLength) || block.baseline.byteLength < 0
    || !HEX64.test(block.baseline.prefixSha256 || "") || !HEX64.test(block.ledgerIdentity || "")) {
    return [...errors, "ACQUISITION_BLOCK_SHAPE_INVALID"];
  }
  if (block.campaign !== REWARDS_ACQUISITION_CAMPAIGN_PREFIX + block.runNonce) errors.push("ACQUISITION_CAMPAIGN_OUTSIDE_NAMESPACE");
  if (block.attemptId !== deriveRewardsAcquisitionAttemptId({ runNonce: block.runNonce, cardName: observation.cardName,
    sourceUrl: observation.sourceUrl, identityHash: rewardsAcquisitionIdentityHash(observation), timeoutMs: block.timeoutMs })) {
    errors.push("ACQUISITION_ATTEMPT_ID_NOT_DERIVED");
  }
  if (!Number.isSafeInteger(block.timeoutMs) || block.timeoutMs < REWARDS_ACQUISITION_MIN_TIMEOUT_MS
    || block.timeoutMs > REWARDS_ACQUISITION_MAX_TIMEOUT_MS
    || (expectedTimeoutMs !== null && block.timeoutMs !== expectedTimeoutMs)) {
    errors.push("ACQUISITION_TIMEOUT_INVALID");
  }
  if (block.test) {
    if (!TEST_GRANT.test(block.grantId || "")) errors.push("ACQUISITION_GRANT_INVALID");
    if (!acceptTestAcquisition) errors.push("ACQUISITION_TEST_NOT_ACCEPTED");
  } else if (!knownRewardsAcquisitionGrant(block.grantId) || block.ledgerIdentity !== REWARDS_ACQUISITION_PRODUCTION_LEDGER_IDENTITY) {
    errors.push("ACQUISITION_GRANT_INVALID");
  }
  const starts = block.starts;
  if (starts.length < 1 || starts.length > REWARDS_ACQUISITION_STARTS_PER_CARD) errors.push("ACQUISITION_STARTS_COUNT_INVALID");
  let previousAt = -Infinity;
  starts.forEach((start, index) => {
    const at = Date.parse(start?.at);
    if (!hasExactKeys(start, START_KEYS) || start.type !== "START" || start.campaign !== block.campaign
      || start.transport !== accountedStartAttribution(block.attemptId, index + 1) || typeof start.host !== "string"
      || !ISO.test(start.at || "") || !Number.isFinite(at) || new Date(at).toISOString() !== start.at) {
      errors.push("ACQUISITION_START_INVALID");
      return;
    }
    if (at < previousAt) errors.push("ACQUISITION_START_ORDER_INVALID");
    previousAt = at;
  });
  if (observation.fetchStatus === "OK") {
    const hosts = Array.isArray(observation.redirectHosts) ? observation.redirectHosts : [];
    if (starts.length !== Number(observation.redirectCount) + 1 || hosts.length !== starts.length
      || starts.some((start, index) => start?.host !== hosts[index])) {
      errors.push("ACQUISITION_HOPS_MISMATCH");
    }
    const observedAt = Date.parse(observation.observedAt);
    const lastAt = Date.parse(starts.at(-1)?.at);
    if (!Number.isFinite(observedAt) || !Number.isFinite(lastAt) || observedAt < lastAt
      || observedAt > lastAt + Number(block.timeoutMs)) {
      errors.push("ACQUISITION_OBSERVED_OUTSIDE_WINDOW");
    }
  }
  return [...new Set(errors)];
}

/**
 * Every block in one artifact: blocks sharing an attempt id belong to one and the same observation
 * (it may appear as current and later as retained, never as two different observations).
 */
export function rewardsAcquisitionLineageErrors(observations) {
  const byAttempt = new Map();
  const errors = [];
  for (const observation of observations) {
    const attemptId = observation?.acquisition?.attemptId;
    if (typeof attemptId !== "string") continue;
    const hash = sha256(canonicalJson(observation));
    if (byAttempt.has(attemptId) && byAttempt.get(attemptId) !== hash) errors.push("ACQUISITION_ATTEMPT_ID_REUSED");
    byAttempt.set(attemptId, hash);
  }
  return [...new Set(errors)];
}

function realpathOrNull(value) {
  try { return fs.realpathSync(value); } catch { return null; }
}

function ledgerLines(bytes) {
  const lines = [];
  let offset = 0;
  for (const text of bytes.toString("utf8").split("\n")) {
    const length = Buffer.byteLength(text, "utf8") + 1;
    if (text.trim()) {
      let record = null;
      try { record = JSON.parse(text); } catch { record = null; }
      lines.push({ offset, record });
    }
    offset += length;
  }
  return lines;
}

/**
 * Re-verify one block against a ledger file, read now. Returns error codes (empty = verified).
 * Production blocks verify only against the approved ledger; TEST blocks only with `acceptTestAcquisition`.
 */
export function verifyRewardsAcquisitionAgainstLedger(block, { ledgerPath, acceptTestAcquisition = false }) {
  if (!block || typeof block !== "object") return ["ACQUISITION_BLOCK_SHAPE_INVALID"];
  const resolved = typeof ledgerPath === "string" ? realpathOrNull(ledgerPath) : null;
  if (!resolved) return ["ACQUISITION_LEDGER_UNREADABLE"];
  const errors = [];
  if (block.test) {
    if (!acceptTestAcquisition) errors.push("ACQUISITION_TEST_NOT_ACCEPTED");
    if (block.ledgerIdentity !== sha256(resolved)) errors.push("ACQUISITION_LEDGER_IDENTITY_MISMATCH");
  } else {
    if (resolved !== realpathOrNull(APPROVED_ACQUISITION_LEDGER)) errors.push("ACQUISITION_LEDGER_NOT_APPROVED");
    if (block.ledgerIdentity !== REWARDS_ACQUISITION_PRODUCTION_LEDGER_IDENTITY || !knownRewardsAcquisitionGrant(block.grantId)) {
      errors.push("ACQUISITION_GRANT_INVALID");
    }
  }
  let bytes;
  try { bytes = fs.readFileSync(resolved); } catch { return [...errors, "ACQUISITION_LEDGER_UNREADABLE"]; }
  if (readAcquisitionLedger(resolved).malformed > 0) errors.push("ACQUISITION_LEDGER_UNREADABLE");
  const baseline = block.baseline || {};
  const prefix = bytes.subarray(0, Number(baseline.byteLength));
  if (prefix.length !== baseline.byteLength || sha256(prefix) !== baseline.prefixSha256
    || ledgerLines(prefix).filter(({ record }) => record?.type === "START").length !== baseline.starts) {
    errors.push("ACQUISITION_BASELINE_REWRITTEN");
  }
  const attribution = "accounted:" + block.attemptId + ":";
  let latestAt = -Infinity;
  const attributed = [];
  for (const { offset, record } of ledgerLines(bytes)) {
    const at = Date.parse(record?.at);
    if (record?.type === "START" && typeof record.transport === "string" && record.transport.startsWith(attribution)) {
      if (offset < baseline.byteLength) errors.push("ACQUISITION_START_BEFORE_BASELINE");
      if (!(at >= latestAt)) errors.push("ACQUISITION_CLOCK_REGRESSION");
      attributed.push(record);
    }
    if (Number.isFinite(at)) latestAt = Math.max(latestAt, at);
  }
  errors.push(...rewardsAcquisitionGrantErrors(block, bytes));
  if (canonicalJson(attributed) !== canonicalJson(block.starts)) errors.push("ACQUISITION_LEDGER_ATTRIBUTION_MISMATCH");
  return [...new Set(errors)];
}

/** True only for an authority this module issued to one accounted run. */
export function isRewardsPromotionAuthority(value) {
  return issuedAuthorities.has(value);
}

function testLedgerPath(test) {
  if (!test || typeof test !== "object" || typeof test.ledgerPath !== "string" || !TEST_GRANT.test("TEST:" + test.label)) {
    throw fail("ACQUISITION_TEST_CONTEXT_INVALID", "a TEST run names a ledger path and a label");
  }
  const directory = realpathOrNull(path.dirname(path.resolve(test.ledgerPath)));
  const temporary = realpathOrNull(os.tmpdir());
  const resolved = directory ? path.join(directory, path.basename(test.ledgerPath)) : null;
  if (!resolved || !temporary || !resolved.startsWith(temporary + path.sep)) {
    throw fail("ACQUISITION_TEST_LEDGER_REFUSED", "a TEST ledger lives under the system temporary directory");
  }
  const approved = realpathOrNull(APPROVED_ACQUISITION_LEDGER);
  if ((approved && (realpathOrNull(resolved) ?? resolved) === approved) || resolved === path.resolve(APPROVED_ACQUISITION_LEDGER)) {
    throw fail("ACQUISITION_TEST_LEDGER_REFUSED", "a TEST ledger is never the approved ledger");
  }
  return resolved;
}

/**
 * The run-level pacer: shared by every card, it spaces admissions (5 s since the last start to the
 * same host, whenever that was; 2 s since the last start to any host), never a hop's timeout.
 */
function createRunPacer() {
  const lastByHost = new Map();
  let lastAny = null;
  return {
    async before(host) {
      for (;;) {
        const now = Date.now();
        const gap = Math.max(
          lastByHost.has(host) ? REWARDS_ACQUISITION_SAME_HOST_DELAY_MS - (now - lastByHost.get(host)) : 0,
          lastAny === null ? 0 : REWARDS_ACQUISITION_ANY_HOST_DELAY_MS - (now - lastAny),
        );
        if (gap <= 0) return;
        await new Promise((resolve) => setTimeout(resolve, gap));
      }
    },
    admitted(host) {
      lastAny = Date.now();
      lastByHost.set(host, lastAny);
    },
  };
}

/**
 * An accounted run is judged by the real fetch and the real validator only. A construction that
 * was handed substitutes is refused before anything is spent.
 */
export function assertRealAuditOperationsForAccountedRun(operations) {
  if (operations?.fetchObservation !== fetchRewardsEvidenceObservation || operations?.validateArtifact !== validateRewardsEvidenceArtifact) {
    throw fail("ACQUISITION_OPERATIONS_SUBSTITUTED", "an accounted run uses the audit's own fetch and validator");
  }
}

/**
 * Check, before any START, that the selected cards can be acquired and reconciled. Returns the
 * ledger path, remaining allowance and campaign. Refuses with nothing spent.
 */
export function preflightAccountedRewardsAcquisition({ selected, eligibility, maxStarts, timeoutMs, test = null }) {
  const ledgerPath = test ? testLedgerPath(test) : APPROVED_ACQUISITION_LEDGER;
  if (!test && process.env.VITEST) {
    throw fail("ACQUISITION_PRODUCTION_UNDER_TEST_RUNNER", "production accounted acquisition never runs under a test runner");
  }
  if (!Array.isArray(selected) || selected.length === 0) throw fail("ACQUISITION_SELECTION_INVALID", "no cards were selected");
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < REWARDS_ACQUISITION_MIN_TIMEOUT_MS || timeoutMs > REWARDS_ACQUISITION_MAX_TIMEOUT_MS) {
    throw fail("ACQUISITION_TIMEOUT_INVALID");
  }
  // Each card's lifecycle kind (promote over v5, refresh, retry from retained history) was decided
  // from the parent before this point; an ineligible card refuses the whole run.
  for (const target of selected) {
    const decision = eligibility?.get(target.cardName);
    if (!decision || decision.kind === "INELIGIBLE") {
      throw fail("ACQUISITION_CARD_INELIGIBLE", target.cardName + ": " + (decision?.reason ?? "UNCLASSIFIED"));
    }
  }
  const state = acquisitionState(realpathOrNull(ledgerPath) ?? ledgerPath);
  if (!state.accountingKnown) throw fail("ACQUISITION_ACCOUNTING_UNREADABLE");
  if (!Number.isSafeInteger(maxStarts) || maxStarts < REWARDS_ACQUISITION_STARTS_PER_CARD || maxStarts > state.remainingStarts) {
    throw fail("ACQUISITION_RUN_BUDGET_INVALID",
      `the run budget must be from ${REWARDS_ACQUISITION_STARTS_PER_CARD} to the ${state.remainingStarts} remaining starts`);
  }
  const runNonce = crypto.randomBytes(16).toString("hex");
  const campaign = REWARDS_ACQUISITION_CAMPAIGN_PREFIX + runNonce;
  if (readAcquisitionLedger(realpathOrNull(ledgerPath) ?? ledgerPath).records.some((record) => record.campaign === campaign)) {
    throw fail("ACQUISITION_RUN_NONCE_REUSED");
  }
  const preflight = Object.freeze({ ledgerPath, runNonce, campaign, remainingStarts: state.remainingStarts,
    test: test ? Object.freeze({ ledgerPath: test.ledgerPath, label: test.label }) : null });
  issuedPreflights.add(preflight);
  return preflight;
}

/**
 * Run the accounted acquisition of `selected` (in order) with the real fetch. Returns the fetched
 * observations and the promotion authority for this run only. A guard violation or any accounting
 * error aborts the whole run; nothing is returned and the spent STARTs stay on the ledger.
 */
export async function runAccountedRewardsAcquisition({ preflight, selected, maxStarts, timeoutMs, freshnessSlaDays }) {
  // A run starts only from this module's own preflight: its ledger, TEST context and nonce are
  // never a caller's choice, and production is the approved ledger, never under a test runner.
  if (!issuedPreflights.has(preflight)) throw fail("ACQUISITION_PREFLIGHT_REQUIRED", "a run starts from its own, unused preflight");
  // Single use: a second run from the same preflight would reuse its nonce and attempt ids.
  issuedPreflights.delete(preflight);
  const { ledgerPath, runNonce, campaign, test } = preflight;
  if (!test && (process.env.VITEST || realpathOrNull(ledgerPath) !== realpathOrNull(APPROVED_ACQUISITION_LEDGER))) {
    throw fail("ACQUISITION_PRODUCTION_LEDGER_REFUSED", "production runs only against the approved ledger, never under a test runner");
  }
  const testMode = test !== null;
  const grantId = testMode ? "TEST:" + test.label : currentRewardsAcquisitionGrant(ledgerPath);
  const pacer = createRunPacer();
  const attempts = new WeakMap();
  const fetched = [];
  const notAttempted = [];
  let spent = 0;
  for (const target of selected) {
    if (maxStarts - spent < REWARDS_ACQUISITION_STARTS_PER_CARD) {
      notAttempted.push(target.cardName);
      continue;
    }
    const identityHash = rewardsAcquisitionIdentityHash({ ...target, algorithmVersion: V6 });
    const attemptId = deriveRewardsAcquisitionAttemptId({ runNonce, cardName: target.cardName, sourceUrl: target.sourceUrl,
      identityHash, timeoutMs });
    let scheduler;
    try {
      scheduler = createAccountedRequestScheduler({ ledgerPath, campaign, attemptId,
        maximumStarts: REWARDS_ACQUISITION_STARTS_PER_CARD, sameHostDelayMs: 0, anyHostDelayMs: 0 });
    } catch (error) {
      // The ledger no longer holds this card's whole allowance (another consumer spent it): the
      // card is not attempted, nothing was spent on it, and the cards already fetched are kept.
      if (error?.code !== "ACQUISITION_ALLOWANCE_UNAVAILABLE") throw error;
      notAttempted.push(target.cardName);
      continue;
    }
    const admissions = [];
    const violations = [];
    const hop = async (hostname, run) => {
      const host = String(hostname).trim().toLowerCase().replace(/\.$/u, "");
      await pacer.before(host);
      // Taken before admission, so the START (appended inside) is at or after it: the hop's
      // deadline never exceeds its START plus the timeout, and no pacing wait is inside it.
      const deadline = Date.now() + timeoutMs;
      return scheduler(host, async () => {
        const slot = currentAccountedAdmission();
        pacer.admitted(host);
        admissions.push({ index: slot?.index, host: slot?.hostname, slot });
        return run(deadline);
      });
    };
    const transportScope = async (transport) => {
      const guard = installSharedAdmittedTransportGuard({ label: "rewards evidence acquisition", inProcessOnly: testMode,
        codes: { unadmitted: "ACQUISITION_TRANSPORT_UNADMITTED", concurrent: "ACQUISITION_TRANSPORT_GUARD_CONCURRENT" } });
      try {
        return await transport();
      } finally {
        violations.push(...guard.violations());
        guard.restore();
      }
    };
    let result;
    try {
      result = await fetchRewardsEvidenceObservation(target, timeoutMs, { accounted: { hop, transportScope } });
    } finally {
      scheduler.close();
      spent += scheduler.startsAdmitted();
    }
    if (violations.length > 0) throw fail("ACQUISITION_TRANSPORT_UNADMITTED", violations.join("; "));
    if (scheduler.refusal() !== null) throw fail("ACQUISITION_SCHEDULER_REFUSED", scheduler.refusal());
    const starts = readAcquisitionLedger(scheduler.ledgerPath).records.filter((record) => record.type === "START"
      && typeof record.transport === "string" && record.transport.startsWith("accounted:" + attemptId + ":"));
    if (starts.length !== scheduler.startsAdmitted() || starts.length !== admissions.length
      || starts.some((start, index) => start.campaign !== campaign || start.host !== admissions[index].host
        || start.transport !== accountedStartAttribution(attemptId, index + 1) || admissions[index].index !== index + 1)) {
      throw fail("ACQUISITION_ATTRIBUTION_MISMATCH", target.cardName);
    }
    if (starts.length === 0) {
      fetched.push(result);
      continue;
    }
    const observation = { ...result, acquisition: {
      schemaVersion: 1, kind: REWARDS_ACQUISITION_KIND, grantId,
      ledgerIdentity: testMode ? sha256(realpathOrNull(scheduler.ledgerPath)) : REWARDS_ACQUISITION_PRODUCTION_LEDGER_IDENTITY,
      test: testMode, campaign, runNonce, attemptId, timeoutMs,
      starts: starts.map((start) => ({ ...start })), baseline: { ...scheduler.baseline() },
    } };
    attempts.set(observation, { cardName: target.cardName, attemptId,
      slotsConsumed: admissions.every(({ slot }) => slot?.consumed === true) });
    fetched.push(observation);
  }
  const authority = Object.freeze({
    /** The promotion decision for this run's own observation object; the reconciliation checks the rest. */
    decide(replacement) {
      const attempt = attempts.get(replacement);
      if (!attempt || attempt.cardName !== replacement.cardName) return { promote: false, reason: "PROMOTION_NOT_THIS_RUN" };
      if (!attempt.slotsConsumed) return { promote: false, reason: "PROMOTION_SLOT_NOT_CONSUMED" };
      const structural = rewardsAcquisitionBlockErrors(replacement, { expectedTimeoutMs: timeoutMs, acceptTestAcquisition: testMode });
      if (structural.length > 0) return { promote: false, reason: "PROMOTION_BLOCK_INVALID:" + structural.join(",") };
      const ledger = verifyRewardsAcquisitionAgainstLedger(replacement.acquisition, { ledgerPath, acceptTestAcquisition: testMode });
      if (ledger.length > 0) return { promote: false, reason: "PROMOTION_LEDGER_MISMATCH:" + ledger.join(",") };
      const now = Date.now();
      const observedAt = Date.parse(replacement.observedAt);
      if (!(observedAt <= now)) return { promote: false, reason: "PROMOTION_FUTURE_OBSERVATION" };
      if (now - observedAt > Number(freshnessSlaDays) * 86_400_000) return { promote: false, reason: "PROMOTION_STALE" };
      return { promote: true, promotion: { attemptId: attempt.attemptId,
        startsSha256: rewardsAcquisitionStartsSha256(replacement.acquisition.starts) } };
    },
  });
  issuedAuthorities.add(authority);
  return { authority, fetched, notAttempted, spent, runNonce, campaign, ledgerPath };
}

const DRY_RUN_GRANT = "TEST:dry-run";

/**
 * The preflight's dry-run authority. It is inert for evidence: it promotes only the synthetic
 * observations it was built with, each of which carries a TEST block (grant `TEST:dry-run`, a zero
 * ledger identity) that production validation refuses and no ledger verifies. The reconciliation
 * still applies every pair predicate to them.
 */
function createDryRunPromotionAuthority(syntheticObservations) {
  const synthetic = new WeakSet(syntheticObservations.filter((observation) => observation?.acquisition?.grantId === DRY_RUN_GRANT
    && observation.acquisition.test === true));
  const authority = Object.freeze({
    decide(replacement) {
      return synthetic.has(replacement)
        ? { promote: true, promotion: { attemptId: replacement.acquisition.attemptId,
          startsSha256: rewardsAcquisitionStartsSha256(replacement.acquisition.starts) } }
        : { promote: false, reason: "PROMOTION_NOT_THIS_RUN" };
    },
  });
  issuedAuthorities.add(authority);
  return authority;
}

/**
 * Synthetic replacements for the dry run, built from each target: every card failed (a transport
 * error, no block) or every card promoted (fetched, 200, VERIFIED, v6, one START to the source host,
 * observed at that START, and a TEST dry-run block that passes the structural checks).
 */
function syntheticDryRunObservations(selected, { outcome, timeoutMs }) {
  const runNonce = "0".repeat(32);
  const now = new Date();
  return selected.map((target) => {
    const host = new URL(target.sourceUrl).hostname;
    const identity = { cardName: target.cardName, cohort: target.cohort, sourceOrigin: target.sourceOrigin, sourceUrl: target.sourceUrl,
      claimSetHash: target.claimSetHash, rowFactHash: target.rowFactHash, sourcePolicyHash: target.sourcePolicyHash, algorithmVersion: V6 };
    if (outcome === "FAILED") {
      return { ...identity, observedAt: now.toISOString(), fetchStatus: "NETWORK_ERROR", semanticStatus: "EVIDENCE_DEBT",
        semanticReason: "NETWORK_ERROR", httpStatus: null, finalUrl: null, contentType: null, contentHash: null, errorClass: "Error",
        identityProof: { status: "MISSING" }, claimResults: target.claims.map((claim) => ({ claimId: claim.id, status: "MISSING", reason: "NETWORK_ERROR" })) };
    }
    const attemptId = deriveRewardsAcquisitionAttemptId({ runNonce, cardName: target.cardName, sourceUrl: target.sourceUrl,
      identityHash: rewardsAcquisitionIdentityHash(identity), timeoutMs });
    const at = now.toISOString();
    return { ...identity, observedAt: at, fetchStatus: "OK", httpStatus: 200, semanticStatus: "VERIFIED",
      finalUrl: target.sourceUrl.split(/[?#]/u)[0], finalHost: host, redirectCount: 0, redirectHosts: [host], contentHash: null,
      acquisition: { schemaVersion: 1, kind: REWARDS_ACQUISITION_KIND, grantId: DRY_RUN_GRANT, ledgerIdentity: "0".repeat(64), test: true,
        campaign: REWARDS_ACQUISITION_CAMPAIGN_PREFIX + runNonce, runNonce, attemptId, timeoutMs,
        starts: [{ type: "START", at, campaign: REWARDS_ACQUISITION_CAMPAIGN_PREFIX + runNonce, host,
          transport: accountedStartAttribution(attemptId, 1) }],
        baseline: { starts: 0, byteLength: 0, prefixSha256: sha256("") } } };
  });
}

/**
 * The preflight's two dry runs, built here from the selected targets only: every card failed (no
 * authority) and every card promoted (the inert dry-run authority over its own synthetics).
 */
export function accountedDryRuns(selected, { timeoutMs }) {
  const failed = syntheticDryRunObservations(selected, { outcome: "FAILED", timeoutMs }).map(deepFreeze);
  const promoted = syntheticDryRunObservations(selected, { outcome: "PROMOTED", timeoutMs }).map(deepFreeze);
  return [
    // The failed outcome runs under an authority too (one that promotes nothing), so the dry run
    // takes the accounted refusal path: attempts, never debt.
    Object.freeze({ outcome: "FAILED", observations: failed, authority: createDryRunPromotionAuthority([]) }),
    Object.freeze({ outcome: "PROMOTED", observations: promoted, authority: createDryRunPromotionAuthority(promoted) }),
  ];
}
