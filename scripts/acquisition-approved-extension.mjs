// Scope of Michael's explicit approval in the bundled source-evidence assignment.
// The hash establishes historical continuity, not authority: authority is the
// user's "Approved" reply to the exact +300 / cumulative 600 request, recorded
// in the authoritative continuation. Other ledgers retain the original ceiling.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

export const ORIGINAL_ACQUISITION_CEILINGS = Object.freeze({ requestStarts: 300, browserSeconds: 1800 });
export const APPROVED_ACQUISITION_LEDGER = "/Users/michaeljacobsen/Desktop/CatalystCash Docs/Testing and QA/real-source-evidence-20260910/acquisition-ledger.jsonl";
export const APPROVED_HISTORICAL_SHA256 = "8747e1a146fc8bffe753ade0e214166cb54db4f326f63d801735c57dfe5929f8";
export const APPROVED_LEDGER_PREFIX_SHA256 = "6c87baf775fb62cefdc884da5c6832c10ef775dc5e06aeb2902811f83b7b2e59";
export const APPROVED_LEDGER_PREFIX_STARTS = 374;
const EXTENDED = Object.freeze({ requestStarts: 600, browserSeconds: 1800 });

/**
 * The grants this file can name, and the rule for which one is in force.
 *
 * `APPROVED_EXTENSION_GRANT_ID` is the +300 / cumulative-600 approval above. It has no expiry
 * and it is valid exactly while the approved ledger's historical prefix and retained baseline
 * still hash-match; when they do not, nothing is granted — admission is refused, it does not
 * drop to 300.
 *
 * A **successor** grant raises that ceiling for a bounded window and then lapses. It must name
 * its predecessor explicitly, and when it lapses the grant in force is **that named
 * predecessor**, re-validated on its own terms — never an assumed fallback. For the first
 * successor the predecessor is the approved 600 extension, so a lapse returns the canonical
 * ledger to 600, not to 300. If cumulative usage has already passed 600 by then, the ledger is
 * simply closed: `starts >= ceiling` refuses every further start and `remainingStarts` reports
 * 0. History is never trimmed, rewritten or rebased to make an old ceiling look unspent.
 *
 * Successor grants are recorded here, in reviewed code, and nowhere else — not in an argument,
 * an environment variable or a file a caller can write — so no caller can raise a ceiling by
 * configuration. **None is recorded**: the live allowance is exactly the approved 600.
 */
export const ORIGINAL_GRANT_ID = "original-300";
export const APPROVED_EXTENSION_GRANT_ID = "approved-extension-600-20260910";
export const SUCCESSOR_GRANT_TYPE = "acquisition-successor-grant";
export const MAX_SUCCESSOR_WINDOW_MS = 45 * 86_400_000;
export const RECORDED_SUCCESSOR_GRANTS = Object.freeze([]);

const SUCCESSOR_KEYS = [
  "approvalReference", "approvedAt", "baselineLines", "baselineSha256", "browserSeconds",
  "effectiveFrom", "expiresAt", "grantId", "predecessorGrantId", "requestStarts", "schemaVersion", "type",
];
const GRANT_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u;
const HASH = /^[a-f0-9]{64}$/u;

function refuse(message, code = "ACQUISITION_GRANT_CONTINUITY_FAILED") {
  const error = new Error(message);
  error.code = code;
  throw error;
}

export function validateApprovedHistoricalPrefix(bytes) {
  const end = prefixThroughLines(bytes, 291);
  const prefix = bytes.subarray(0, end);
  if (crypto.createHash("sha256").update(prefix).digest("hex") !== APPROVED_HISTORICAL_SHA256) {
    refuse("approved ledger historical bytes differ; allowance is unknown");
  }
  return end;
}

function prefixThroughLines(bytes, lineCount) {
  if (!Buffer.isBuffer(bytes)) refuse("historical ledger bytes are required");
  let end = 0;
  for (let line = 0; line < lineCount; line += 1) {
    const newline = bytes.indexOf(10, end);
    if (newline < 0) refuse("approved ledger is missing historical consumption");
    end = newline + 1;
  }
  return end;
}

export function validateApprovedLedgerBaseline(bytes) {
  const historicalEnd = validateApprovedHistoricalPrefix(bytes);
  const baselineEnd = prefixThroughLines(bytes, APPROVED_LEDGER_PREFIX_STARTS);
  const baseline = bytes.subarray(0, baselineEnd);
  if (baselineEnd < historicalEnd || crypto.createHash("sha256").update(baseline).digest("hex") !== APPROVED_LEDGER_PREFIX_SHA256) {
    refuse("approved ledger retained state differs; allowance is unknown");
  }
  return baselineEnd;
}

const canonicalInstant = (value) => {
  if (typeof value !== "string") return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) && new Date(parsed).toISOString() === value ? parsed : null;
};

/**
 * Validate a recorded successor chain.
 *
 * A malformed grant does not get ignored: ignoring it would silently choose some other grant,
 * which is the assumed fallback this file refuses. It refuses admission instead, with a code
 * that says the grant record — not the ledger — is the problem.
 */
export function validateSuccessorGrants(grants) {
  const invalid = (detail) => refuse("recorded successor grant is invalid: " + detail, "ACQUISITION_GRANT_INVALID");
  if (!Array.isArray(grants)) invalid("the grant list is not a list");
  const seen = new Set([ORIGINAL_GRANT_ID, APPROVED_EXTENSION_GRANT_ID]);
  let predecessor = { grantId: APPROVED_EXTENSION_GRANT_ID, requestStarts: EXTENDED.requestStarts,
    browserSeconds: EXTENDED.browserSeconds, expiresAt: null, baselineLines: APPROVED_LEDGER_PREFIX_STARTS };
  return Object.freeze(grants.map((grant, index) => {
    const label = `grant[${index}]`;
    if (!grant || typeof grant !== "object" || Array.isArray(grant)
      || Object.getPrototypeOf(grant) !== Object.prototype
      || JSON.stringify(Object.keys(grant).sort()) !== JSON.stringify(SUCCESSOR_KEYS)) invalid(label + " shape");
    if (grant.schemaVersion !== 1 || grant.type !== SUCCESSOR_GRANT_TYPE) invalid(label + " type");
    if (typeof grant.grantId !== "string" || !GRANT_ID.test(grant.grantId) || seen.has(grant.grantId)) invalid(label + " grantId");
    seen.add(grant.grantId);
    // Explicit, and exactly the previous link: a successor that names some other grant, or none,
    // would make "what applies after it lapses" a guess.
    if (grant.predecessorGrantId !== predecessor.grantId) invalid(label + " predecessor is not the previous grant");
    if (!Number.isSafeInteger(grant.requestStarts) || grant.requestStarts <= predecessor.requestStarts) {
      invalid(label + " must raise its predecessor's request ceiling");
    }
    // Browser time is not part of any proposal; a grant that moved it is a different decision.
    if (grant.browserSeconds !== predecessor.browserSeconds) invalid(label + " browserSeconds changed");
    const approvedAt = canonicalInstant(grant.approvedAt);
    const effectiveFrom = canonicalInstant(grant.effectiveFrom);
    const expiresAt = canonicalInstant(grant.expiresAt);
    if (approvedAt === null || effectiveFrom === null || expiresAt === null) invalid(label + " instants");
    if (approvedAt > effectiveFrom || expiresAt <= effectiveFrom || expiresAt - effectiveFrom > MAX_SUCCESSOR_WINDOW_MS) {
      invalid(label + " window must start at or after approval and end within 45 days");
    }
    if (predecessor.expiresAt !== null && effectiveFrom < predecessor.expiresAt) invalid(label + " overlaps its predecessor");
    if (!Number.isSafeInteger(grant.baselineLines) || grant.baselineLines < predecessor.baselineLines
      || !HASH.test(grant.baselineSha256 || "")) invalid(label + " baseline");
    if (typeof grant.approvalReference !== "string" || !grant.approvalReference.trim()
      || grant.approvalReference.length > 400) invalid(label + " approvalReference");
    const validated = Object.freeze({ ...grant, effectiveFromMs: effectiveFrom, expiresAtMs: expiresAt });
    predecessor = { grantId: grant.grantId, requestStarts: grant.requestStarts, browserSeconds: grant.browserSeconds,
      expiresAt, baselineLines: grant.baselineLines };
    return validated;
  }));
}

/**
 * The latest instant the ledger itself has recorded.
 *
 * Used only to decide whether a grant has lapsed: a machine clock set back must not re-open a
 * grant the ledger has already written rows beyond. Unparseable lines are skipped here because
 * accounting refuses them separately; they never make a grant look younger.
 */
function ledgerWitnessMs(bytes) {
  let latest = -Infinity;
  for (const line of bytes.toString("utf8").split("\n")) {
    if (!line) continue;
    let at = null;
    try { at = JSON.parse(line)?.at; } catch { continue; }
    const parsed = canonicalInstant(at);
    if (parsed !== null && parsed > latest) latest = parsed;
  }
  return latest;
}

/**
 * The grant in force for the approved ledger's bytes, at `now`.
 *
 * Callers pass bytes they have already established are the approved ledger (the canonical path,
 * or the bounded-pilot qualification copy the scoped path admits as its stand-in). `successors`
 * defaults to the recorded chain and exists so qualification can exercise the same resolver.
 */
export function resolveApprovedLedgerGrant(bytes, { now = new Date(), successors = RECORDED_SUCCESSOR_GRANTS } = {}) {
  // The approved extension's own continuity first: every successor stands on it.
  validateApprovedLedgerBaseline(bytes);
  const chain = validateSuccessorGrants(successors);
  const nowMs = now instanceof Date ? now.getTime() : NaN;
  if (!Number.isFinite(nowMs)) refuse("the grant clock is unreadable", "ACQUISITION_GRANT_INVALID");
  const expiryClock = Math.max(nowMs, ledgerWitnessMs(bytes));
  let inForce = { grantId: APPROVED_EXTENSION_GRANT_ID, predecessorGrantId: ORIGINAL_GRANT_ID,
    ceilings: EXTENDED, expiresAt: null };
  const lapsed = [];
  for (const grant of chain) {
    if (nowMs < grant.effectiveFromMs) break;
    if (expiryClock >= grant.expiresAtMs) {
      // Lapsed: the grant in force stays whatever this one's named predecessor resolved to.
      lapsed.push(Object.freeze({ grantId: grant.grantId, expiresAt: grant.expiresAt }));
      continue;
    }
    // In force, so its own recorded baseline must still be the ledger's prefix.
    const end = prefixThroughLines(bytes, grant.baselineLines);
    if (crypto.createHash("sha256").update(bytes.subarray(0, end)).digest("hex") !== grant.baselineSha256) {
      refuse(`successor grant ${grant.grantId} baseline differs; allowance is unknown`);
    }
    inForce = { grantId: grant.grantId, predecessorGrantId: grant.predecessorGrantId,
      ceilings: Object.freeze({ requestStarts: grant.requestStarts, browserSeconds: grant.browserSeconds }),
      expiresAt: grant.expiresAt };
  }
  return Object.freeze({ ...inForce, lapsed: Object.freeze(lapsed) });
}

/**
 * The ceilings for a ledger path, resolved under one recorded successor chain.
 *
 * `acquisitionCeilingsForLedger` below is this, bound to the chain recorded in this file — the
 * only binding admission uses. The factory is exported so qualification can drive the real
 * admission paths under a disposable chain without a production seam that could raise a
 * ceiling: a caller holding a different chain can compute a different number, but no admission
 * path ever asks it.
 */
export function ceilingsForLedgerUnder(successors) {
  return function ceilings(ledgerPath, { now = new Date() } = {}) {
    let canonical;
    try {
      canonical = fs.realpathSync(ledgerPath);
    } catch (error) {
      if (path.resolve(ledgerPath) !== APPROVED_ACQUISITION_LEDGER && error.code === "ENOENT") {
        return ORIGINAL_ACQUISITION_CEILINGS;
      }
      throw error;
    }
    // The approval is pinned to the literal canonical file, not whichever file a
    // replacement symlink at that pathname might select.
    if (canonical !== APPROVED_ACQUISITION_LEDGER) return ORIGINAL_ACQUISITION_CEILINGS;
    return resolveApprovedLedgerGrant(fs.readFileSync(canonical), { now, successors }).ceilings;
  };
}

export const acquisitionCeilingsForLedger = ceilingsForLedgerUnder(RECORDED_SUCCESSOR_GRANTS);
