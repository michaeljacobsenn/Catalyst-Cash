// Read-only successor preparation for the exact accepted C265 source union.
// The output is a proposed scope. It cannot install a grant or issue a START.
import { createHash } from "node:crypto";
import { A6_C265_FINITE_CAPACITY, A6_C265_FINITE_SOURCE, A6_FINITE_PILOT_DESIGN } from "../shared/a6FreshnessCapacity.js";
import { hashCatalogValueSync } from "../shared/catalogValueHash.js";
import { groupCancellationLinks, validateObservationArtifact } from "./catalog-cancellation-link-audit.mjs";

const signature = bytes => createHash("sha256").update(bytes).digest("hex");
const source = A6_C265_FINITE_SOURCE;
const capacity = A6_C265_FINITE_CAPACITY;
const pilot = A6_FINITE_PILOT_DESIGN;
const dayMs = 86_400_000;
const type = "c265-cancellation-scoped-renewal-proposal";
const refuse = code => { throw new Error("CANCELLATION_RENEWAL_" + code); };

function instant(value) {
  const ms = typeof value === "string" ? Date.parse(value) : NaN;
  if (!Number.isFinite(ms) || new Date(ms).toISOString() !== value) refuse("CLOCK_INVALID");
  return ms;
}

function observationDays(contractBytes) {
  const { surfaces } = JSON.parse(contractBytes);
  const days = surfaces?.find(surface => surface.id === "CANCELLATION_LINKS")?.freshness?.tightDays;
  if (days !== 7) refuse("FRESHNESS_CONTRACT_CHANGED");
  return days;
}

function sourceInputs({ catalogBytes, contractBytes, artifactBytes }) {
  if (signature(artifactBytes) !== source.artifactSha256) refuse("ACCEPTED_ARTIFACT_CHANGED");
  const artifact = JSON.parse(artifactBytes);
  const links = JSON.parse(catalogBytes).CANCELLATION_LINKS;
  const groups = groupCancellationLinks(links);
  const days = observationDays(contractBytes);
  const verdict = validateObservationArtifact(artifact, links, groups, { requireComplete: true, enforceHealth: true, freshnessSlaDays: days });
  if (verdict.errors.length || groups.length !== 137 || artifact.observations.length !== 137
    || artifact.policy.freshnessSlaDays !== days) refuse("CURRENT_INVENTORY_CHANGED");
  return { artifact, links, groups, days };
}

function buildSourceProjection(inputs, requiredThrough, { artifact, days } = sourceInputs(inputs)) {
  const horizon = instant(requiredThrough);
  const targets = [];
  const retained = [];
  for (const row of artifact.observations) {
    const expires = instant(row.observedAt) + days * dayMs;
    const oldRowSha256 = hashCatalogValueSync(row);
    const maximumStarts = row.redirectCount + 1;
    const initialHost = new URL(row.url).hostname;
    const hosts = [...new Set(row.redirectHosts)].sort();
    if (!["HEAD", "GET"].includes(row.method) || !Number.isSafeInteger(maximumStarts)
      || maximumStarts < 1 || maximumStarts > 6 || row.redirectHosts.length !== maximumStarts
      || row.redirectHosts[0] !== initialHost || hosts.some(host => typeof host !== "string" || !/^[a-z0-9.-]+$/.test(host))) {
      refuse("EXACT_PREVIOUS_TRANSPORT_REQUIRED");
    }
    const entry = { initialUrl: row.url, previousObservedAt: row.observedAt,
      expiresAt: new Date(expires).toISOString(), previousObservationSha256: oldRowSha256 };
    if (expires <= horizon) targets.push({ ...entry, method: row.method, maximumStarts, allowedRedirectHosts: hosts });
    else retained.push(entry);
  }
  targets.sort((a, b) => a.expiresAt.localeCompare(b.expiresAt) || a.initialUrl.localeCompare(b.initialUrl));
  retained.sort((a, b) => a.expiresAt.localeCompare(b.expiresAt) || a.initialUrl.localeCompare(b.initialUrl));
  const maximumStarts = targets.reduce((sum, item) => sum + item.maximumStarts, 0);
  // All refresh STARTs are GENERAL. The 103-reservation floor is subtracted
  // from overall for GENERAL admission; only the 20 approved SCOPED slots are
  // available to this pilot. No reserved slots are borrowed by the refresh.
  const projectedTotal = source.starts + maximumStarts + pilot.maximumNewStarts;
  const projectedGeneral = source.starts + maximumStarts + pilot.generalMaximum;
  const minimumOperating = Math.max(capacity.operatingCeiling, projectedTotal);
  const minimumOverall = Math.max(capacity.globalCeiling, projectedGeneral + capacity.reservationStarts,
    projectedTotal + capacity.reserveStarts);
  return {
    type, schemaVersion: 1, requiredThrough, approvalClock: null, executionAuthority: false, grantAvailable: false,
    baseline: {
      artifactSha256: source.artifactSha256, sourceRecordSha256: source.recordSha256,
      ledgerSha256: source.ledgerSha256, journalSha256: source.journalSha256, starts: source.starts, programmeUsed: 0,
      catalogSha256: signature(inputs.catalogBytes), contractSha256: signature(inputs.contractBytes),
    },
    accounting: { maximumStarts, projectedRefreshClose: source.starts + maximumStarts, projectedTotal, projectedGeneral,
      minimumOperating, minimumOverall, reservation: capacity.reservationStarts, remainingPilot: pilot.maximumNewStarts },
    policy: { oneAttemptPerTarget: true, redirectsCounted: true, authentication: false, retries: false, fallback: false,
      http403: "TARGET_STOP", http429: "WINDOW_STOP", onUnsafeOrUnresolved: "HOLD" },
    targets, retained,
  };
}

/** Deterministic forecast from immutable catalog bytes. This performs no ledger I/O. */
export function previewCancellationSourceRenewal(inputs, requiredThrough) {
  return buildSourceProjection(inputs, requiredThrough);
}

/** Bind the forecast to the exact settled historical sources before requesting approval. */
export function prepareCancellationSourceRenewal({ ledgerBytes, journalBytes, closeoutBytes, adoptionBytes, ...inputs },
  requiredThrough, now = Date.now()) {
  if (!Number.isSafeInteger(now) || instant(requiredThrough) <= now) refuse("FUTURE_CUTOVER_REQUIRED");
  if (ledgerBytes.length !== source.ledgerBytes || signature(ledgerBytes) !== source.ledgerSha256
    || journalBytes.length !== source.journalBytes || signature(journalBytes) !== source.journalSha256
    || signature(closeoutBytes) !== source.closeoutSha256 || signature(adoptionBytes) !== source.adoptionSha256)
    refuse("RECORDED_HISTORY_CHANGED");
  const closeout = JSON.parse(closeoutBytes);
  if (instant(closeout.reconciledAtUTC) > now || closeout.state !== "STRICT_137_CURRENT_HEALTHY_LEDGER_BOUND_UNION_PASS"
    || closeout.ledgerSTARTs !== source.starts || closeout.programmeUsed !== 0 || closeout.oneCommandConsumed !== true
    || closeout.currentAdmissibleStarts !== 0 || closeout.unresolvedClaims !== 0 || closeout.sourceGlobalSTOP !== false) {
    refuse("RECORDED_CLOSEOUT_UNRESOLVED");
  }
  const plan = buildSourceProjection(inputs, requiredThrough);
  return Object.freeze({ ...plan, planSha256: hashCatalogValueSync(plan), openingHistoryVerified: true });
}

export function assertCancellationSourceRenewalMatches(proposed, evidence, now = Date.now()) {
  const current = prepareCancellationSourceRenewal(evidence, proposed?.requiredThrough, now);
  if (hashCatalogValueSync(current) !== hashCatalogValueSync(proposed)) refuse("EXACT_SCOPE_CHANGED");
  return current;
}

/**
 * Validate the proposed replacement artifact without authorizing its use. The
 * eventual recorded-issuer closeout must separately authenticate every new row
 * against its matching START, headers and settlement in the append-only journal.
 */
export function inspectCancellationRenewalArtifact(inputs, requiredThrough, replacementBytes) {
  const { artifact, links, groups, days } = sourceInputs(inputs);
  const plan = buildSourceProjection(inputs, requiredThrough, { artifact, days });
  const next = JSON.parse(replacementBytes);
  const verdict = validateObservationArtifact(next, links, groups, { requireComplete: true, enforceFreshness: true,
    enforceHealth: true, freshnessSlaDays: days, now: new Date(requiredThrough) });
  if (verdict.errors.length || next.observations.length !== artifact.observations.length) {
    refuse("REPLACEMENT_NOT_CURRENT_HEALTHY_COMPLETE");
  }
  const originalRows = new Map(artifact.observations.map(row => [row.url, row]));
  const approved = new Map(plan.targets.map(row => [row.initialUrl, row]));
  for (const row of next.observations) {
    const prior = originalRows.get(row.url), target = approved.get(row.url);
    if (!target && hashCatalogValueSync(row) !== hashCatalogValueSync(prior)) refuse("RETAINED_OBSERVATION_CHANGED");
    if (target && (row.method !== target.method || instant(row.observedAt) <= instant(prior.observedAt)
      || instant(row.observedAt) > instant(requiredThrough)
      || row.redirectCount + 1 > target.maximumStarts || row.redirectHosts.some(host => !target.allowedRedirectHosts.includes(host)))) {
      refuse("REPLACEMENT_SCOPE_CHANGED");
    }
  }
  return Object.freeze({ type: "cancellation-renewal-structural-inspection", replacementSha256: signature(replacementBytes),
    refreshedCount: approved.size, retainedCount: plan.retained.length,
    authority: "HELD_RECORDED_ISSUER_SETTLEMENT_REQUIRED", executionAuthority: false });
}
