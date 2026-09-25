#!/usr/bin/env node
// A bounded fresh capture of the pilot's issuer pages: prepared here, never self-authorized.
//
// Purpose (engineering evidence, not an operating capture). Two phases, one approval:
//   * DISCOVERY — each candidate replacement source is fetched once. The retained 2026-09-12 bytes
//     show two approved URLs are the wrong page for their record (BECU's is the Low Rate card's page;
//     FNBO's is a listing), and each links a dedicated page. A candidate is only a candidate: the
//     fetch shows what the page is; a reviewed decision, not this module, adopts it.
//   * MEASUREMENT — the eight approved URLs whose page is the record's own, fetched twice at least
//     five minutes apart, so raw-byte, extract and final-URL-path differences between two responses
//     are measured rather than inferred. (The transport records URLs without query or fragment, so a
//     query-only change in a redirect target is not visible here; the governed SCOPED check compares
//     the full final URL.) The two excluded approved URLs are not spent on known-wrong pages.
// Every fetch goes through the same accounted HTTPS transport the 2026-09-12 release-evidence
// acquisition used (`acquireRewardsSourceGroup`: reviewed host policy, manual redirects, raw bodies
// and content headers retained per hop), and everything else is offline analysis.
//
// Bounds, all fixed here in reviewed code:
//   * 18 nominal fetches (2 discovery + 8 URLs x 2 rounds); at most 27 transport starts for the whole
//     diagnostic, redirect hops included, counted by the cumulative grant ledger at the transport and
//     never reset;
//   * no retries; at most 3 starts per fetch, and never so many that a later nominal fetch could not
//     still have its first start inside 27 — a redirect-heavy page ends the run as an honest partial;
//   * only the manifest's reviewed hosts, request and redirect alike; a discovery candidate must sit
//     on its record's reviewed host set, so discovery adds no host;
//   * a 401/403/429 from a host stops every further fetch to that host; any accounting error stops all;
//   * the prepared manifest expires 24 hours after preparation and binds the ledger baseline.
//
// Authority. The only grant in force (`approved-extension-600-20260910`) is a cumulative count ceiling;
// capacity under it is not permission to acquire. The runner refuses until Michael's explicit approval
// of this exact prepared plan is recorded in `freshness-fresh-capture-diagnostic-authorizations.mjs`,
// in reviewed code — never an argument, environment variable or writable file. None is recorded.
//
// Provenance, stated plainly: these captures are ledger-accounted and hash-retained, with the issuer's
// content headers, but they carry no signed transport receipt; they qualify reading, source choice and
// stability, never an anchor, a registration or Sequence 2 milestone 2. Signed receipts exist only on
// the watcher's governed runs, FULL and bounded SCOPED, under the production transport signer: Sequence 3.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { acquisitionState, installAcquisitionAccounting } from "./acquisition-grant-ledger.mjs";
import { APPROVED_ACQUISITION_LEDGER, APPROVED_EXTENSION_GRANT_ID } from "./acquisition-approved-extension.mjs";
import { buildRewardsEvidenceTargets } from "./catalog-rewards-evidence-audit.mjs";
import { acquireRewardsSourceGroup } from "./source-group-evidence.mjs";
import { readPilotPageFact } from "./freshness-pilot-proof-spec.mjs";
import { replayRewardsSemanticCapture } from "./rewards-native-record-consumer-compiler.mjs";
import { DIAGNOSTIC_AUTHORIZATIONS } from "./freshness-fresh-capture-diagnostic-authorizations.mjs";

export const DIAGNOSTIC_ID = "pilot-fresh-capture-diagnostic-v2";
export const DIAGNOSTIC_CAMPAIGN = "pilot-fresh-capture-diagnostic";
export const DIAGNOSTIC_LIMITS = Object.freeze({
  cohortRecords: 10, discoveryFetches: 2, measurementUrls: 8, rounds: 2, nominalFetches: 18, maximumStarts: 27,
  perFetchMaximumStarts: 3, retries: 0,
  minimumRoundSeparationMs: 5 * 60_000, minimumSpacingMs: 2_000, sameHostSpacingMs: 5_000,
  timeoutMs: 8_000, preparationLifetimeMs: 86_400_000,
});
// Candidate replacement sources, each named by the retained evidence that points at it. None has been
// fetched; fetching one does not adopt it.
export const DISCOVERY_CANDIDATES = Object.freeze([
  Object.freeze({ recordId: "rewards-card:becu-cash-back-credit-card",
    sourceUrl: "https://www.becu.org/everyday-banking/credit-card/cash-back-credit-card",
    basis: "Linked three times from the retained approved page (capture-5, the BECU Low Rate card's page, where Cash Back appears only in navigation and a comparison table); the repository's own BECU Cash Back welcome-bonus source." }),
  Object.freeze({ recordId: "rewards-card:fnbo-evergreen-rewards-visa-card",
    sourceUrl: "https://www.fnbo.com/personal-banking/credit-cards/evergreen",
    basis: "Linked from the retained approved listing (capture-8) as the personal Evergreen card's page; distinct from the Evergreen Business Edition page (/small-business/credit-cards/evergreen), a competing product." }),
]);
// Approved URLs not re-measured, and why. Their 2026-09-12 bytes stay retained.
export const MEASUREMENT_EXCLUSIONS = Object.freeze({
  "rewards-card:becu-cash-back-credit-card": "The approved URL is the BECU Low Rate card's page (retained capture-5): the wrong product. Its candidate is in discovery.",
  "rewards-card:fnbo-evergreen-rewards-visa-card": "The approved URL is a listing that does not print the plan's card name (retained capture-8). Its dedicated candidate is in discovery.",
});
// The ledger the diagnostic must find before its first start: the committed 431/600 state.
export const DIAGNOSTIC_BASELINE = Object.freeze({
  ledgerPath: APPROVED_ACQUISITION_LEDGER, ledgerStarts: 431,
  ledgerSha256: "8e92a932c4e795b78884d17fd7dd6f99404d07cf1f020bc2d9f1ca5ff8794519",
  grantId: APPROVED_EXTENSION_GRANT_ID, grantCeiling: 600,
});

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const HASH = /^[a-f0-9]{64}$/u;
const BLOCKING_STATUSES = new Set([401, 403, 429]);
// An approval is for one bounded occasion, not a standing permission.
const MAXIMUM_APPROVAL_WINDOW_MS = 7 * 86_400_000;
const sha256 = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");
const canonical = (value) => Array.isArray(value) ? "[" + value.map(canonical).join(",") + "]"
  : value && typeof value === "object" ? "{" + Object.keys(value).sort().map((key) => JSON.stringify(key) + ":" + canonical(value[key])).join(",") + "}"
    : JSON.stringify(value);
const fail = (code, detail) => {
  throw Object.assign(new Error("fresh capture diagnostic: " + code + (detail ? ": " + detail : "")), { code });
};
const hostOf = (url) => new URL(url).hostname.toLowerCase();
const INPUT_FILES = Object.freeze([
  "catalog/option-b-pilot-manifest.json", "catalog/pilot-record-proof-spec.json", "public/data/catalog.json",
  "package-lock.json", "scripts/freshness-fresh-capture-diagnostic.mjs",
]);
// The approvals module is the one import an approval may change; everything else it could reach is pinned.
const AUTHORIZATIONS_MODULE = "scripts/freshness-fresh-capture-diagnostic-authorizations.mjs";
const RELATIVE_IMPORT = /(?:\bfrom\s*|\bimport\s*\(?\s*)["'](\.{1,2}\/[^"']+)["']/gu;

/** Every repository module the diagnostic's code can reach by relative import, the approvals module aside. */
function importClosure(entries) {
  const seen = new Set();
  const pending = [...entries];
  while (pending.length) {
    const relative = pending.pop();
    if (seen.has(relative) || relative === AUTHORIZATIONS_MODULE) continue;
    seen.add(relative);
    // An import of a module that is absent here (a generated disposable) is pinned as absent.
    if (!/\.m?js$/u.test(relative) || !fs.existsSync(path.join(ROOT, relative))) continue;
    for (const match of fs.readFileSync(path.join(ROOT, relative), "utf8").matchAll(RELATIVE_IMPORT)) {
      pending.push(path.relative(ROOT, path.resolve(path.dirname(path.join(ROOT, relative)), match[1])));
    }
  }
  return [...seen].sort();
}

/** The record's own catalog target for a discovery candidate: same reviewed hosts, the candidate URL. */
function discoveryTarget(targets, fetch) {
  const [cardName] = fetch.targetCardNames;
  const target = targets.find((candidate) => candidate.cardName === cardName);
  if (!target || target.urlPolicyStatus !== "ALLOWED"
    || canonical([...target.allowedHosts].sort()) !== canonical(fetch.allowedHosts)) fail("DIAGNOSTIC_HOST_POLICY_MISMATCH", fetch.recordId);
  return { ...target, sourceUrl: fetch.sourceUrl };
}

/**
 * The eighteen fetches, in order: the two discovery candidates once each, then measurement round 1
 * over the eight record-own URLs, interleaving hosts so no host sees two consecutive requests where
 * another is available, then round 2 in round 1's order. Each fetch carries the reviewed host set its
 * record's catalog target and the pilot manifest agree on; a candidate must sit inside that set.
 */
export function diagnosticFetchPlan({ manifest, catalog, candidates = DISCOVERY_CANDIDATES, exclusions = MEASUREMENT_EXCLUSIONS }) {
  const selected = manifest?.selectedRecords;
  if (!Array.isArray(selected) || selected.length !== DIAGNOSTIC_LIMITS.cohortRecords
    || new Set(selected.map((row) => row.sourceUrl)).size !== DIAGNOSTIC_LIMITS.cohortRecords) fail("DIAGNOSTIC_COHORT_INVALID");
  const excluded = Object.keys(exclusions);
  if (excluded.some((recordId) => !selected.some((row) => row.recordId === recordId))
    || selected.length - excluded.length !== DIAGNOSTIC_LIMITS.measurementUrls) fail("DIAGNOSTIC_COHORT_INVALID", "exclusions");
  const targets = buildRewardsEvidenceTargets(catalog);
  const reviewedHosts = (row) => {
    const group = targets.filter((target) => target.sourceUrl === row.sourceUrl);
    const hosts = [...row.allowedHosts].sort();
    if (!group.length || group.some((target) => target.urlPolicyStatus !== "ALLOWED"
      || canonical([...target.allowedHosts].sort()) !== canonical(hosts))) fail("DIAGNOSTIC_HOST_POLICY_MISMATCH", row.recordId);
    if (!hosts.includes(hostOf(row.sourceUrl))) fail("DIAGNOSTIC_HOST_POLICY_MISMATCH", row.sourceUrl);
    return { hosts, group };
  };
  if (candidates.length !== DIAGNOSTIC_LIMITS.discoveryFetches
    || new Set(candidates.map((candidate) => candidate.recordId)).size !== candidates.length) fail("DIAGNOSTIC_DISCOVERY_INVALID");
  const discovery = candidates.map((candidate, position) => {
    const row = selected.find((entry) => entry.recordId === candidate.recordId);
    if (!row || !exclusions[candidate.recordId]) fail("DIAGNOSTIC_DISCOVERY_INVALID", candidate.recordId);
    const { hosts } = reviewedHosts(row);
    let url;
    try { url = new URL(candidate.sourceUrl); } catch { fail("DIAGNOSTIC_DISCOVERY_INVALID", candidate.sourceUrl); }
    if (url.protocol !== "https:" || url.username || url.password || url.port || url.href !== candidate.sourceUrl
      || candidate.sourceUrl === row.sourceUrl || typeof candidate.basis !== "string" || !candidate.basis) fail("DIAGNOSTIC_DISCOVERY_INVALID", candidate.sourceUrl);
    // Discovery adds no host: the candidate must be on the record's own reviewed host set.
    if (!hosts.includes(hostOf(candidate.sourceUrl))) fail("DIAGNOSTIC_HOST_POLICY_MISMATCH", candidate.sourceUrl);
    const fetch = { phase: "DISCOVERY", round: 0, position, key: `discovery-${position}`, recordId: row.recordId,
      sourceUrl: candidate.sourceUrl, allowedHosts: hosts, targetCardNames: [row.cardName], replacesSourceUrl: row.sourceUrl,
      basis: candidate.basis };
    discoveryTarget(targets, fetch);
    return fetch;
  });
  const sources = selected.filter((row) => !exclusions[row.recordId]).map((row) => {
    const { hosts, group } = reviewedHosts(row);
    return { recordId: row.recordId, sourceUrl: row.sourceUrl, allowedHosts: hosts,
      targetCardNames: group.map((target) => target.cardName).sort() };
  });
  // Interleave by host: take from the host with the most sources left, never the host just used
  // while another remains.
  const byHost = new Map();
  for (const source of [...sources].sort((left, right) => (left.sourceUrl < right.sourceUrl ? -1 : 1))) {
    const host = hostOf(source.sourceUrl);
    if (!byHost.has(host)) byHost.set(host, []);
    byHost.get(host).push(source);
  }
  const order = [];
  let last = null;
  while (order.length < sources.length) {
    const hosts = [...byHost.keys()].filter((host) => byHost.get(host).length);
    const host = hosts.filter((candidate) => candidate !== last).sort((a, b) => byHost.get(b).length - byHost.get(a).length || (a < b ? -1 : 1))[0]
      ?? hosts[0];
    order.push(byHost.get(host).shift());
    last = host;
  }
  return [...discovery, ...[1, 2].flatMap((round) => order.map((source, position) =>
    ({ phase: "MEASUREMENT", round, position, key: `round-${round}-${position}`, ...source })))];
}

/** How many starts one fetch may use: never more than 3, and never so many that a later fetch loses its first start. */
export function allowedStartsForFetch({ used, pendingAfter, limits = DIAGNOSTIC_LIMITS }) {
  if (![used, pendingAfter].every((value) => Number.isSafeInteger(value) && value >= 0)) fail("DIAGNOSTIC_ALLOCATION_INVALID");
  return Math.max(0, Math.min(limits.perFetchMaximumStarts, limits.maximumStarts - used - pendingAfter));
}

function ledgerBaseline(ledgerPath) {
  const bytes = fs.readFileSync(ledgerPath);
  const state = acquisitionState(ledgerPath);
  return { bytes, state, sha256: sha256(bytes) };
}

function inputPins() {
  return Object.fromEntries(importClosure(INPUT_FILES).map((name) => [name,
    fs.existsSync(path.join(ROOT, name)) ? sha256(fs.readFileSync(path.join(ROOT, name))) : null]));
}

function writeExclusive(file, value) {
  const descriptor = fs.openSync(file, "wx", 0o600);
  try { fs.writeFileSync(descriptor, JSON.stringify(value, null, 2) + "\n"); fs.fsyncSync(descriptor); }
  finally { fs.closeSync(descriptor); }
}

/**
 * What an approval approves: the pinned inputs, the limits, the ledger baseline, the measurement
 * exclusions and the eighteen fetches (each discovery candidate with its evidence basis). It excludes the preparation instant and the commit, so an approval can be recorded (and
 * committed) before the manifest is prepared, and a different plan is a different hash.
 */
export function diagnosticPlan({ ledgerPath = DIAGNOSTIC_BASELINE.ledgerPath, baseline = DIAGNOSTIC_BASELINE } = {}) {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "catalog/option-b-pilot-manifest.json"), "utf8"));
  const catalog = JSON.parse(fs.readFileSync(path.join(ROOT, "public/data/catalog.json"), "utf8"));
  return {
    diagnosticId: DIAGNOSTIC_ID, campaign: DIAGNOSTIC_CAMPAIGN, inputs: inputPins(), limits: DIAGNOSTIC_LIMITS,
    baseline: { ...baseline, ledgerPath }, measurementExclusions: MEASUREMENT_EXCLUSIONS,
    fetches: diagnosticFetchPlan({ manifest, catalog }),
    stopConditions: [
      "ledger not at baseline plus this diagnostic's own recorded starts", "manifest expired or approval absent/mismatched/outside its window",
      "cumulative diagnostic starts would exceed 27", "a later nominal fetch could no longer get its first start",
      "401/403/429 from a host: no further fetch to that host", "any acquisition accounting error: stop everything",
      "an interrupted fetch (attempt file without capture): never repeated",
    ],
    provenance: "Ledger-accounted HTTPS through the reviewed release-evidence transport; raw bodies and content headers per hop; no signed transport receipt. Engineering evidence only: never an anchor, a source registration or a signed Sequence 2 capture.",
    adoption: "A discovery fetch never adopts a source; a reviewed decision and a new manifest do.",
  };
}

/** The hash an approval names, computed read-only from the current inputs and ledger baseline. */
export function diagnosticPlanHash(options) {
  return sha256(canonical(diagnosticPlan(options)));
}

/**
 * Prepare, without any network access: verify the ledger is exactly at its committed baseline, derive
 * the plan from the pinned inputs, and write the manifest a person approves. Nothing is fetched.
 */
export function prepareFreshCaptureDiagnostic({ outputDirectory, now = new Date(), ledgerPath = DIAGNOSTIC_BASELINE.ledgerPath,
  baseline = DIAGNOSTIC_BASELINE } = {}) {
  if (typeof outputDirectory !== "string" || !path.isAbsolute(outputDirectory)) fail("DIAGNOSTIC_OUTPUT_REQUIRED");
  const ledger = ledgerBaseline(ledgerPath);
  if (!ledger.state.accountingKnown || ledger.state.starts !== baseline.ledgerStarts || ledger.sha256 !== baseline.ledgerSha256) {
    fail("DIAGNOSTIC_LEDGER_BASELINE_DRIFT", `${ledger.state.starts} starts, ${ledger.sha256}`);
  }
  if (ledger.state.remainingStarts < DIAGNOSTIC_LIMITS.maximumStarts) fail("DIAGNOSTIC_GRANT_CAPACITY_INSUFFICIENT");
  const plan = diagnosticPlan({ ledgerPath, baseline });
  const preparedAt = now.toISOString();
  const body = {
    kind: "PILOT_FRESH_CAPTURE_DIAGNOSTIC", schemaVersion: 1, preparedAt,
    expiresAt: new Date(now.getTime() + DIAGNOSTIC_LIMITS.preparationLifetimeMs).toISOString(),
    sourceHead: execFileSync("git", ["rev-parse", "HEAD"], { cwd: ROOT, encoding: "utf8" }).trim(),
    planHash: sha256(canonical(plan)), plan,
    remainingStartsBefore: ledger.state.remainingStarts,
    accountingAfterBound: { maximumStartsAfter: baseline.ledgerStarts + DIAGNOSTIC_LIMITS.maximumStarts,
      remainingUnderGrantAfterBound: baseline.grantCeiling - baseline.ledgerStarts - DIAGNOSTIC_LIMITS.maximumStarts },
    outputs: { directory: outputDirectory, perFetch: "<key>.json (discovery-<p>, round-<r>-<p>)", attempts: "attempt-<key>.json",
      result: "result.json" },
  };
  const prepared = { ...body, manifestHash: sha256(canonical(body)) };
  fs.mkdirSync(outputDirectory, { recursive: true, mode: 0o700 });
  writeExclusive(path.join(outputDirectory, "manifest.json"), prepared);
  return prepared;
}

function verifyPreparedManifest(prepared, { now }) {
  const { manifestHash, ...body } = prepared;
  if (!HASH.test(manifestHash || "") || sha256(canonical(body)) !== manifestHash) fail("DIAGNOSTIC_MANIFEST_DIGEST_MISMATCH");
  if (sha256(canonical(body.plan)) !== body.planHash) fail("DIAGNOSTIC_MANIFEST_DIGEST_MISMATCH");
  if (canonical(body.plan.inputs) !== canonical(inputPins())) fail("DIAGNOSTIC_INPUT_DRIFT");
  if (canonical(body.plan.limits) !== canonical(DIAGNOSTIC_LIMITS) || body.plan.fetches.length !== DIAGNOSTIC_LIMITS.nominalFetches) {
    fail("DIAGNOSTIC_LIMITS_DRIFT");
  }
  if (!(now.getTime() < Date.parse(body.expiresAt))) fail("DIAGNOSTIC_MANIFEST_EXPIRED");
}

function authorizationFor(planHash, authorizations, now) {
  const matches = authorizations.filter((entry) => entry?.planHash === planHash);
  if (matches.length !== 1) fail("DIAGNOSTIC_NOT_AUTHORIZED", "no recorded approval of plan " + planHash);
  const [entry] = matches;
  if (typeof entry.approvalReference !== "string" || !entry.approvalReference
    || !(Date.parse(entry.approvedAt) <= now.getTime() && now.getTime() < Date.parse(entry.notAfter))
    || Date.parse(entry.notAfter) - Date.parse(entry.approvedAt) > MAXIMUM_APPROVAL_WINDOW_MS) {
    fail("DIAGNOSTIC_NOT_AUTHORIZED", "approval outside its window");
  }
  return entry;
}

/**
 * Run an approved, prepared diagnostic. Resumable: a fetch whose capture exists is not repeated, and
 * one whose attempt exists without a capture is never retried (its consumption is already durable).
 * `acquire`, `sleep` and `clock` are injectable for offline tests; the defaults are the real transport.
 */
/**
 * This diagnostic's own starts on the ledger: the prefix must still hash to the prepared baseline,
 * and every row after it must be a START of this campaign. Anything else is drift, never estimated.
 */
function diagnosticStartsSince(ledgerPath, baseline) {
  const lines = fs.readFileSync(ledgerPath, "utf8").split("\n");
  if (lines.at(-1) !== "" || lines.length - 1 < baseline.ledgerStarts) fail("DIAGNOSTIC_LEDGER_BASELINE_DRIFT", "ledger is torn or shorter than its baseline");
  const prefix = lines.slice(0, baseline.ledgerStarts).join("\n") + (baseline.ledgerStarts ? "\n" : "");
  if (sha256(prefix) !== baseline.ledgerSha256) fail("DIAGNOSTIC_LEDGER_BASELINE_DRIFT", "baseline prefix changed");
  const appended = lines.slice(baseline.ledgerStarts, -1);
  for (const line of appended) {
    let row = null;
    try { row = JSON.parse(line); } catch { /* refused below */ }
    if (row?.type !== "START" || row.campaign !== DIAGNOSTIC_CAMPAIGN) fail("DIAGNOSTIC_LEDGER_FOREIGN_START");
  }
  return appended.length;
}

const STOP_MARKER = "stopped.json";
const HALTING_STOPS = new Set(["ACCOUNTING_BOUND_VIOLATED", "ACQUISITION_ACCOUNTING_ERROR", "LEDGER_FOREIGN_START"]);

/**
 * Run an approved, prepared diagnostic. Resumable: a fetch whose capture exists is not repeated, and
 * one whose attempt exists without a capture is never retried (its consumption is already durable).
 * An accounting violation is durable too: it leaves `stopped.json`, and no later invocation fetches.
 * `acquire`, `sleep` and `clock` are injectable for offline tests; the defaults are the real transport.
 */
export async function runFreshCaptureDiagnostic({ outputDirectory, authorizations = DIAGNOSTIC_AUTHORIZATIONS,
  acquire = acquireRewardsSourceGroup, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  clock = () => new Date(), ledgerPath = DIAGNOSTIC_BASELINE.ledgerPath, installAccounting = installAcquisitionAccounting,
  catalog = JSON.parse(fs.readFileSync(path.join(ROOT, "public/data/catalog.json"), "utf8")) } = {}) {
  const prepared = JSON.parse(fs.readFileSync(path.join(outputDirectory, "manifest.json"), "utf8"));
  verifyPreparedManifest(prepared, { now: clock() });
  const { fetches, baseline } = prepared.plan;
  const authorization = authorizationFor(prepared.planHash, authorizations, clock());
  if (fs.existsSync(path.join(outputDirectory, STOP_MARKER))) fail("DIAGNOSTIC_STOPPED_EARLIER");
  const targets = buildRewardsEvidenceTargets(catalog);
  const file = (kind, fetch) => path.join(outputDirectory, `${kind}${fetch.key}.json`);
  const read = (name) => JSON.parse(fs.readFileSync(name, "utf8"));
  const retained = fetches.map((fetch) => fs.existsSync(file("", fetch)) ? read(file("", fetch)) : null);
  const interrupted = fetches.map((fetch, index) => !retained[index] && fs.existsSync(file("attempt-", fetch)) ? read(file("attempt-", fetch)) : null);
  if (retained.some((record) => record && (record.starts > record.allowance || /^ACQUISITION_/u.test(record.error ?? "")))) {
    fail("DIAGNOSTIC_STOPPED_EARLIER");
  }
  // Every start since the baseline is this diagnostic's, and they add up to what its records say.
  let used = diagnosticStartsSince(ledgerPath, baseline);
  const recorded = retained.reduce((sum, record) => sum + (record?.starts ?? 0), 0);
  const unrecorded = interrupted.reduce((sum, attempt) => sum + (attempt?.allowance ?? 0), 0);
  if (used < recorded || used - recorded > unrecorded || used > DIAGNOSTIC_LIMITS.maximumStarts) {
    fail("DIAGNOSTIC_LEDGER_BASELINE_DRIFT", `${used} diagnostic starts, ${recorded} recorded`);
  }
  const blockingHosts = (record) => BLOCKING_STATUSES.has(record?.captures?.at(-1)?.status)
    ? [hostOf(record.sourceUrl), ...(record.captures.at(-1).sourceUrl ? [hostOf(record.captures.at(-1).sourceUrl)] : [])] : [];
  const blockedHosts = new Set(retained.flatMap(blockingHosts));
  // Pacing survives a resume: earlier requests count from their recorded start.
  const lastRequestAt = new Map();
  for (const [index, fetch] of fetches.entries()) {
    const startedAt = Date.parse(retained[index]?.startedAt ?? interrupted[index]?.startedAt ?? "");
    if (Number.isFinite(startedAt)) lastRequestAt.set(hostOf(fetch.sourceUrl), Math.max(lastRequestAt.get(hostOf(fetch.sourceUrl)) ?? 0, startedAt));
  }
  const outcomes = [];
  let stop = null;
  for (const [index, fetch] of fetches.entries()) {
    if (retained[index]) { outcomes.push({ ...fetch, state: "ALREADY_RETAINED", starts: retained[index].starts }); continue; }
    if (interrupted[index]) { outcomes.push({ ...fetch, state: "INTERRUPTED_NOT_RETRIED" }); continue; }
    if (stop) { outcomes.push({ ...fetch, state: "NOT_ATTEMPTED", reason: stop }); continue; }
    const host = hostOf(fetch.sourceUrl);
    if (blockedHosts.has(host)) { outcomes.push({ ...fetch, state: "NOT_ATTEMPTED", reason: "HOST_BLOCKED" }); continue; }
    const pendingAfter = fetches.slice(index + 1)
      .filter((later, offset) => !retained[index + 1 + offset] && !interrupted[index + 1 + offset]
        && !blockedHosts.has(hostOf(later.sourceUrl))).length;
    const allowance = allowedStartsForFetch({ used, pendingAfter });
    if (allowance < 1) { stop = "START_BUDGET_EXHAUSTED"; outcomes.push({ ...fetch, state: "NOT_ATTEMPTED", reason: stop }); continue; }
    if (fetch.phase === "MEASUREMENT" && fetch.round === 2) {
      const firstIndex = fetches.findIndex((candidate) => candidate.phase === "MEASUREMENT" && candidate.round === 1
        && candidate.sourceUrl === fetch.sourceUrl);
      const firstStartedAt = outcomes[firstIndex]?.startedAt ?? retained[firstIndex]?.startedAt ?? interrupted[firstIndex]?.startedAt;
      if (firstStartedAt) {
        const wait = Date.parse(firstStartedAt) + DIAGNOSTIC_LIMITS.minimumRoundSeparationMs - clock().getTime();
        if (wait > 0) await sleep(wait);
      }
    }
    const spacing = Math.max(...[...lastRequestAt.entries()].map(([seenHost, at]) =>
      at + (seenHost === host ? DIAGNOSTIC_LIMITS.sameHostSpacingMs : DIAGNOSTIC_LIMITS.minimumSpacingMs) - clock().getTime()), 0);
    if (spacing > 0) await sleep(spacing);
    const group = fetch.phase === "DISCOVERY" ? [discoveryTarget(targets, fetch)]
      : targets.filter((target) => target.sourceUrl === fetch.sourceUrl);
    const before = used;
    const startedAt = clock().toISOString();
    writeExclusive(file("attempt-", fetch), { manifestHash: prepared.manifestHash, fetch, before, startedAt, allowance });
    lastRequestAt.set(host, clock().getTime());
    let acquired, error = null;
    const accounting = installAccounting({ ledgerPath, campaign: DIAGNOSTIC_CAMPAIGN });
    try { acquired = await acquire(group, { accounting, timeoutMs: DIAGNOSTIC_LIMITS.timeoutMs, maximumStarts: allowance }); }
    catch (caught) { error = caught; }
    finally { accounting.restore(); }
    try { used = diagnosticStartsSince(ledgerPath, baseline); } catch { stop = "LEDGER_FOREIGN_START"; }
    const starts = used - before;
    if (!stop && (starts < 0 || starts > allowance || used > DIAGNOSTIC_LIMITS.maximumStarts)) stop = "ACCOUNTING_BOUND_VIOLATED";
    if (error && typeof error.code === "string" && error.code.startsWith("ACQUISITION_")) stop = "ACQUISITION_ACCOUNTING_ERROR";
    const record = { manifestHash: prepared.manifestHash, approvalReference: authorization.approvalReference, fetch,
      startedAt, completedAt: clock().toISOString(), allowance, starts, diagnosticStartsBefore: before, diagnosticStartsAfter: used,
      sourceUrl: fetch.sourceUrl, captures: acquired?.captures ?? [], observations: acquired?.observations ?? [],
      bindingFailure: acquired?.bindingFailure ?? null, error: error ? String(error.code || error.message) : null };
    writeExclusive(file("", fetch), record);
    for (const blocked of blockingHosts(record)) blockedHosts.add(blocked);
    if (HALTING_STOPS.has(stop)) writeExclusive(path.join(outputDirectory, STOP_MARKER), { stop, fetch, at: clock().toISOString() });
    outcomes.push({ ...fetch, state: error ? "FAILED" : "RETAINED", starts, status: record.captures.at(-1)?.status ?? null, startedAt });
  }
  const result = { manifestHash: prepared.manifestHash, planHash: prepared.planHash, completedAt: clock().toISOString(),
    startsUsed: used, maximumStarts: DIAGNOSTIC_LIMITS.maximumStarts, stop, blockedHosts: [...blockedHosts].sort(), outcomes,
    ledgerAfter: acquisitionState(ledgerPath).starts,
    complete: outcomes.every((outcome) => outcome.state === "RETAINED" || outcome.state === "ALREADY_RETAINED"),
    // What the run retained, by content hash, so later analysis, fixtures and review cite exact bytes
    // and never need a second fetch for want of packaging.
    retainedFiles: Object.fromEntries(fs.readdirSync(outputDirectory).filter((name) => name.endsWith(".json") && name !== "result.json")
      .sort().map((name) => [name, sha256(fs.readFileSync(path.join(outputDirectory, name)))])) };
  fs.writeFileSync(path.join(outputDirectory, "result.json"), JSON.stringify(result, null, 2) + "\n", { mode: 0o600 });
  return result;
}

/** The final 200 body of one retained fetch, or null. */
export function finalBody(capture) {
  const final = capture?.captures?.at(-1);
  return final?.status === 200 && final.complete !== false && typeof final.bodyBase64 === "string"
    ? Buffer.from(final.bodyBase64, "base64") : null;
}

/** The final URL of one retained fetch (the last hop's URL), or null. */
export function finalUrlOf(capture) {
  const final = capture?.captures?.at(-1);
  return typeof final?.sourceUrl === "string" ? final.sourceUrl : null;
}

// The compiler's Costco policy debt (`UNRESOLVED_POLICY_DEBT_RECORD_IDS`) and the reconciliation's
// `DERIVATIVE_PARSER_BINDING_ONLY` profile hold exactly these two records. Reported, never lifted here.
const COSTCO_HELD_RECORD_IDS = new Set([
  "rewards-card:costco-anywhere-visa-business-card-by-citi",
  "rewards-card:costco-anywhere-visa-card-by-citi",
]);
const COSTCO_HOLDS = Object.freeze(["POLICY_DEBT_COSTCO_PARSER_BINDING_UNRESOLVED", "DERIVATIVE_PARSER_BINDING_ONLY"]);
const COSTCO_CLOSURE_REQUIREMENTS = Object.freeze([
  "a governed FULL capture with a signed transport receipt (Sequence 3), not this unsigned diagnostic",
  "on those bytes: the complete reviewed spec binds every field, and the current-claim-set semantic replay is VERIFIED",
  "Michael's adoption of that record-bound current-claim-set observation as the Costco successor, replacing the v5-to-v6 derivative classification",
  "a reviewed code change removing the record from the compiler's policy-debt set, tested to withhold without and release with that evidence",
]);

/**
 * Offline analysis of one record across the retained 2026-09-12 page and the diagnostic's rounds.
 * Pure: the accepted reader (`html`), the projected plan and the reviewed spec are supplied.
 * `roundFinalUrls` (each round's last-hop URL) makes the final-URL comparison, and so the SCOPED
 * consequence, determinate; without it the SCOPED consequence is UNDETERMINED.
 */
export function analyzeDiagnosticRecord({ html, plan, spec, recordId, cardName, sourceUrl, retainedBytes, rounds, registrationPin = null,
  mediaType = "text/html", roundFinalUrls = null, retainedFinalUrl = null }) {
  const record = plan.records.find((candidate) => candidate.recordId === recordId);
  if (!record) fail("DIAGNOSTIC_RECORD_OUTSIDE_PLAN", recordId);
  const identities = plan.records.map((candidate) => candidate.recordIdentity);
  const roster = record.sourceSiblingRosters.find((candidate) => candidate.url === sourceUrl);
  const siblings = (roster?.siblings ?? []).map((sibling) => plan.records.find((candidate) => candidate.recordId === sibling.recordId).recordIdentity);
  const entry = spec.records.find((candidate) => candidate.recordId === recordId) ?? null;
  const read = (bytes) => {
    if (!bytes) return { available: false };
    const extract = html.deriveCatalogRecordHtmlProofExtract({ captureBytes: bytes });
    const text = extract.toString("utf8");
    const scoped = html.renderedCatalogRecordHtmlProofScope({ extractText: text, captureBytes: bytes, recordIdentity: record.recordIdentity,
      siblingRecordIdentities: siblings, competingRecordIdentities: html.catalogRecordHtmlProofCompetingIdentities(identities, record.recordIdentity.canonicalEntityId) });
    // Facts are read from the reader's own scope; where the page does not resolve the record's identity,
    // they are still read from the whole page for the report and labelled as unscoped.
    const factsScope = scoped.errors.length ? "WHOLE_PAGE_UNSCOPED" : "RENDERED_SCOPE";
    const facts = {};
    for (const assertion of entry ? entry.assertions : []) {
      if (assertion.basis !== "ISSUER_STATED" && assertion.basis !== "DERIVED_FROM_ISSUER_TEXT") continue;
      const required = record.requiredAssertions.find((candidate) => candidate.fieldPath === assertion.fieldPath);
      try {
        const fact = readPilotPageFact({ entry: assertion, assertion: required, scopeText: scoped.errors.length ? html.presentationNormalizedCatalogRecordHtmlProofText(text) : scoped.scope, recordId });
        facts[assertion.fieldPath] = { outcome: "READ", valueText: fact.locatorInputs.valueText, context: fact.evidence.context };
      } catch (error) {
        facts[assertion.fieldPath] = { outcome: error.code || "ERROR", observed: error.observed ?? null };
      }
    }
    const v5 = replayRewardsSemanticCapture({ cardName, captureBytes: Buffer.from(bytes), mediaType });
    return { available: true, rawSha256: sha256(bytes), extractSha256: sha256(extract), v5,
      nonceAttributes: (bytes.toString("utf8").match(/\bnonce="/gu) ?? []).length, scopeErrors: scoped.errors, factsScope, facts };
  };
  const baseline = read(retainedBytes);
  const observed = rounds.map(read);
  const [first, second] = observed;
  const bothRounds = first.available && second?.available;
  const specified = new Set(entry ? entry.assertions.map((assertion) => assertion.fieldPath) : []);
  const unspecified = record.requiredAssertions.map((assertion) => assertion.fieldPath).filter((field) => !specified.has(field));
  const finalUrls = Array.isArray(roundFinalUrls) ? roundFinalUrls.map((url) => (typeof url === "string" ? url : null)) : [null, null];
  const finalUrlsKnown = bothRounds && finalUrls[0] !== null && finalUrls[1] !== null;
  const specFactsRead = (round) => round.available && entry !== null && unspecified.length === 0
    && Object.values(round.facts).every((fact) => fact.outcome === "READ");
  const semanticChanges = (from, to) => from.available && to.available
    ? Object.keys({ ...from.facts, ...to.facts }).filter((field) => canonical(from.facts[field]) !== canonical(to.facts[field])) : null;
  return {
    recordId, sourceUrl,
    rounds: observed.map((round) => round.available
      ? { rawSha256: round.rawSha256, extractSha256: round.extractSha256, v5: round.v5, nonceAttributes: round.nonceAttributes, scopeErrors: round.scopeErrors,
        factsScope: round.factsScope, facts: round.facts } : { available: false }),
    rawEqualBetweenRounds: bothRounds ? first.rawSha256 === second.rawSha256 : null,
    v5EqualBetweenRounds: bothRounds ? canonical(first.v5) === canonical(second.v5) : null,
    extractEqualBetweenRounds: bothRounds ? first.extractSha256 === second.extractSha256 : null,
    extractEqualToRetained: first.available ? first.extractSha256 === baseline.extractSha256 : null,
    finalUrls,
    // The release-evidence transport redacts query and fragment from every recorded URL, so this is a
    // path-level comparison; the governed SCOPED check compares the full final URL (review B-1).
    finalUrlComparison: "PATH_ONLY_QUERY_AND_FRAGMENT_REDACTED",
    finalUrlEqualBetweenRounds: finalUrlsKnown ? finalUrls[0] === finalUrls[1] : null,
    finalUrlEqualToRetained: finalUrls[0] !== null && typeof retainedFinalUrl === "string" ? finalUrls[0] === retainedFinalUrl : null,
    semanticChangesBetweenRounds: bothRounds ? semanticChanges(first, second) : null,
    semanticChangesSinceRetained: first.available ? semanticChanges(baseline, first) : null,
    specCoverage: entry ? (unspecified.length ? { state: "PARTIAL", unspecified } : { state: "COMPLETE" }) : { state: "NONE" },
    consequences: {
      // A SCOPED day is unchanged exactly when both views are (bounded-scoped-compiler): the record
      // extract, and a VERIFIED V5 replay with equal content and capture hashes; and it reached the
      // same final URL.
      scopedComparison: !finalUrlsKnown ? "UNDETERMINED"
        : finalUrls[0] === finalUrls[1] && first.extractSha256 === second.extractSha256 && first.v5?.semanticStatus === "VERIFIED"
          && second.v5?.semanticStatus === "VERIFIED" && first.v5.contentHash === second.v5.contentHash
          && first.v5.evidenceCaptureHash === second.v5.evidenceCaptureHash ? "UNCHANGED" : "SCOPED_FULL_EVIDENCE_CHANGED",
      // The reviewed registration policy pins exact historical page bytes; any other bytes need review.
      registration: registrationPin === null ? "NO_REVIEWED_REGISTRATION"
        : first.available && first.rawSha256 === registrationPin ? "PINNED_BYTES_MATCH" : "REVIEW_REQUIRED_CHANGED_BYTES",
      // What these bytes show toward the Costco holds. Exploratory only: it never closes a hold.
      costcoHolds: !COSTCO_HELD_RECORD_IDS.has(recordId) ? null : {
        holds: [...COSTCO_HOLDS],
        exploratoryEvidence: {
          specComplete: entry !== null && unspecified.length === 0,
          everySpecFactRead: observed.map((round) => (round.available ? specFactsRead(round) : null)),
          currentClaimSetVerified: observed.map((round) => (round.available ? round.v5?.semanticStatus === "VERIFIED" : null)),
        },
        closes: false,
        stillRequired: [...COSTCO_CLOSURE_REQUIREMENTS],
      },
    },
  };
}

/**
 * Offline report on one discovery fetch: what the candidate page is, measured against the record it
 * might replace a source for. It never verifies a candidate — `verified` is always false and the
 * verdict is REVIEW_REQUIRED unless the fetch produced no usable page. A reviewed decision adopts a
 * source, and a new manifest carries it.
 */
export function analyzeDiscoveryCandidate({ html, plan, recordId, cardName, fetchRecord, mediaType = "text/html" }) {
  const record = plan.records.find((candidate) => candidate.recordId === recordId);
  if (!record) fail("DIAGNOSTIC_RECORD_OUTSIDE_PLAN", recordId);
  const fetch = fetchRecord?.fetch;
  if (fetch?.phase !== "DISCOVERY" || fetch.recordId !== recordId) fail("DIAGNOSTIC_DISCOVERY_RECORD_MISMATCH", recordId);
  const finalUrl = finalUrlOf(fetchRecord);
  const base = { recordId, candidateUrl: fetch.sourceUrl, replacesSourceUrl: fetch.replacesSourceUrl, basis: fetch.basis,
    statusChain: (fetchRecord.captures ?? []).map((capture) => ({ status: capture.status ?? null, url: capture.sourceUrl ?? null })),
    finalUrl, finalHostReviewed: finalUrl !== null && fetch.allowedHosts.includes(hostOf(finalUrl)), verified: false };
  const bytes = finalBody(fetchRecord);
  if (!bytes) return { ...base, available: false, verdict: "NO_USABLE_PAGE" };
  const extract = html.deriveCatalogRecordHtmlProofExtract({ captureBytes: bytes });
  const text = extract.toString("utf8");
  const normalized = html.presentationNormalizedCatalogRecordHtmlProofText(text);
  const identities = plan.records.map((candidate) => candidate.recordIdentity);
  const scoped = html.renderedCatalogRecordHtmlProofScope({ extractText: text, captureBytes: bytes, recordIdentity: record.recordIdentity, siblingRecordIdentities: [],
    competingRecordIdentities: html.catalogRecordHtmlProofCompetingIdentities(identities, record.recordIdentity.canonicalEntityId) });
  const title = (bytes.toString("utf8").match(/<title[^>]*>([^<]*)<\/title>/iu)?.[1] ?? "").replace(/\s+/gu, " ").trim();
  return { ...base, available: true, rawSha256: sha256(bytes), extractSha256: sha256(extract), title,
    catalogNameOccurrences: normalized.split(cardName).length - 1, scopeErrors: scoped.errors,
    v5: replayRewardsSemanticCapture({ cardName, captureBytes: Buffer.from(bytes), mediaType }),
    nonceAttributes: (bytes.toString("utf8").match(/\bnonce="/gu) ?? []).length, verdict: "REVIEW_REQUIRED" };
}

async function main(args) {
  const option = (name) => args.find((argument) => argument.startsWith(`--${name}=`))?.slice(name.length + 3);
  const outputDirectory = option("output");
  if (args.includes("--plan-hash")) {
    console.log(diagnosticPlanHash());
  } else if (args.includes("--prepare")) {
    console.log(JSON.stringify(prepareFreshCaptureDiagnostic({ outputDirectory }), null, 2));
  } else if (args.includes("--run")) {
    console.log(JSON.stringify(await runFreshCaptureDiagnostic({ outputDirectory }), null, 2));
  } else {
    fail("DIAGNOSTIC_MODE_REQUIRED", "--plan-hash | --prepare --output=<absolute dir> | --run --output=<absolute dir>");
  }
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  main(process.argv.slice(2)).catch((error) => { console.error(error.message); process.exitCode = 1; });
}
