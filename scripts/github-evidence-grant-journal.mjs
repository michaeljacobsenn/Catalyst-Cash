import {
  GITHUB_EVIDENCE_GRANT_ID, GITHUB_EVIDENCE_RECEIPT_SHA256, GITHUB_EVIDENCE_PREFIX_SHA256,
  GITHUB_EVIDENCE_WINDOW, GITHUB_EVIDENCE_LIMITS, githubEvidenceHash, githubEvidenceTarget,
  grantedGitHubRedirect,
} from "./github-evidence-grant-scope.mjs";

// A pure reconciler, never an admission capability. A locked, reviewed writer and
// owned transport must still persist the journal/START boundary before acquisition.
const reject = reason => { throw new TypeError("GITHUB_EVIDENCE_" + reason); };
const fields = (value, names) => {
  if (!value || typeof value !== "object" || Array.isArray(value)
    || Object.keys(value).sort().join("|") !== [...names].sort().join("|")) reject("JOURNAL_SHAPE");
};
const parseLines = (bytes, label) => {
  if (!Buffer.isBuffer(bytes) || (bytes.length && bytes.at(-1) !== 10)) reject(label + "_TORN");
  const lines = bytes.length ? bytes.toString("utf8").split("\n").slice(0, -1) : [];
  if (lines.some(line => !line)) reject(label + "_MALFORMED");
  return lines.map(line => {
    try { return JSON.parse(line); } catch { return reject(label + "_MALFORMED"); }
  });
};
const instant = at => {
  if (typeof at !== "string" || !Number.isFinite(Date.parse(at))
    || new Date(at).toISOString() !== at) reject("CLOCK_INVALID");
  return Date.parse(at);
};

export function evaluateScopedGitHubJournal({ ledgerBytes, journalBytes, now } = {}) {
  const ledger = parseLines(ledgerBytes, "LEDGER");
  const journal = parseLines(journalBytes, "JOURNAL");
  const limits = GITHUB_EVIDENCE_LIMITS;
  const startMs = instant(GITHUB_EVIDENCE_WINDOW.effectiveFrom);
  const endMs = instant(GITHUB_EVIDENCE_WINDOW.expiresAt);
  const nowMs = instant(now);
  const prefix = Buffer.from(ledgerBytes.toString("utf8").split("\n").slice(0, limits.baseline).join("\n") + "\n");
  if (ledger.length < limits.baseline || githubEvidenceHash(prefix) !== GITHUB_EVIDENCE_PREFIX_SHA256) reject("PREFIX_DRIFT");
  for (const row of ledger) {
    fields(row, ["type", "at", "campaign", "host", "transport"]);
    if (row.type !== "START" || ![row.campaign, row.host, row.transport].every(value => typeof value === "string" && value)) reject("LEDGER_SHAPE");
    instant(row.at);
  }
  if (!journal.length) {
    if (ledger.length !== limits.baseline) reject("UNATTRIBUTED_START");
    return Object.freeze({ status: "UNISSUED", totalStarts: limits.baseline, newStarts: 0, operationalAuthorization: false });
  }
  fields(journal[0], ["event", "at", "grantId", "approvalReceiptSHA256", "ledgerPrefixSHA256"]);
  if (journal[0].event !== "ISSUED" || journal[0].grantId !== GITHUB_EVIDENCE_GRANT_ID
    || journal[0].approvalReceiptSHA256 !== GITHUB_EVIDENCE_RECEIPT_SHA256
    || journal[0].ledgerPrefixSHA256 !== GITHUB_EVIDENCE_PREFIX_SHA256) reject("APPROVAL_BINDING");
  let lastMs = startMs, lastStartMs = null, newStarts = 0, halted = false;
  const groupStarts = { policy: 0, issuer: 0 };
  const attempts = new Map(), seenTargets = new Set();
  const attemptFor = row => {
    const attempt = attempts.get(row.attemptId);
    if (!attempt || attempt.finished) reject("ATTEMPT_UNAVAILABLE");
    return attempt;
  };
  for (const [index, row] of journal.entries()) {
    const atMs = instant(row.at);
    if (atMs < lastMs || atMs < startMs
      || (atMs >= endMs && ["ISSUED", "ATTEMPT", "PENDING", "START"].includes(row.event))) reject("CLOCK_OUTSIDE_WINDOW");
    lastMs = atMs;
    if (index === 0) continue;
    if (row.event === "ATTEMPT") {
      fields(row, ["event", "at", "targetId", "attemptId"]);
      if (halted || [...attempts.values()].some(attempt => !attempt.finished)) reject("CONCURRENT_OR_HALTED");
      if (!/^[a-f0-9]{32}$/.test(row.attemptId) || attempts.has(row.attemptId) || seenTargets.has(row.targetId)) reject("REPEAT_ATTEMPT");
      const target = githubEvidenceTarget(row.targetId);
      if (newStarts >= limits.aggregate || groupStarts[target.group] >= limits[target.group]) reject("EXHAUSTED");
      attempts.set(row.attemptId, { target, stage: "OPEN", nextUrl: target.url, urls: [], hops: 0, finished: false });
      seenTargets.add(row.targetId);
    } else if (row.event === "PENDING") {
      fields(row, ["event", "at", "attemptId", "hop", "url"]);
      const attempt = attemptFor(row);
      if (halted || !["OPEN", "RESPONSE"].includes(attempt.stage)
        || row.hop !== attempt.hops + 1 || row.url !== attempt.nextUrl || attempt.urls.includes(row.url)) reject("HOP_BINDING");
      if (attempt.hops >= attempt.target.maximumStarts || newStarts >= limits.aggregate
        || groupStarts[attempt.target.group] >= limits[attempt.target.group]) reject("EXHAUSTED");
      attempt.stage = "PENDING"; attempt.pendingUrl = row.url;
    } else if (row.event === "START") {
      fields(row, ["event", "at", "attemptId", "hop", "ledgerOrdinal"]);
      const attempt = attemptFor(row);
      if (halted || attempt.stage !== "PENDING" || row.hop !== attempt.hops + 1
        || row.ledgerOrdinal !== limits.baseline + newStarts + 1) reject("START_BINDING");
      if (lastStartMs !== null && atMs - lastStartMs < 500) reject("PACING");
      const actual = ledger[limits.baseline + newStarts];
      const expected = { type: "START", at: row.at, campaign: GITHUB_EVIDENCE_GRANT_ID + ":" + attempt.target.id,
        host: new URL(attempt.pendingUrl).hostname, transport: "github-evidence:" + row.attemptId + ":" + row.hop };
      if (!actual || Object.keys(expected).some(name => actual[name] !== expected[name])) reject("START_ATTRIBUTION");
      newStarts += 1; groupStarts[attempt.target.group] += 1; lastStartMs = atMs;
      attempt.hops += 1; attempt.urls.push(attempt.pendingUrl); attempt.stage = "COMMITTED";
      if (newStarts > limits.aggregate || groupStarts[attempt.target.group] > limits[attempt.target.group]
        || ledger.length > limits.maximumResulting || ledger.length > limits.operating
        || ledger.length > limits.overall - limits.freshnessReservation) reject("EXHAUSTED");
    } else if (row.event === "RESPONSE") {
      fields(row, ["event", "at", "attemptId", "hop", "status", "bodySHA256", "location"]);
      const attempt = attemptFor(row);
      if (attempt.stage !== "COMMITTED" || row.hop !== attempt.hops
        || !Number.isInteger(row.status) || row.status < 100 || row.status > 599
        || !/^[a-f0-9]{64}$/.test(row.bodySHA256)) reject("RESPONSE_BINDING");
      const redirect = [301, 302, 303, 307, 308].includes(row.status);
      if (!redirect && row.location !== null) reject("LOCATION_INVALID");
      attempt.nextUrl = redirect ? grantedGitHubRedirect(attempt.target, attempt.pendingUrl, row.location) : null;
      attempt.stage = "RESPONSE";
      if (row.status === 403 || row.status === 429) halted = true;
    } else if (row.event === "FINISH") {
      fields(row, ["event", "at", "attemptId"]);
      const attempt = attemptFor(row);
      if (attempt.stage !== "RESPONSE" || attempt.nextUrl !== null) reject("UNRESOLVED_PHYSICAL_REQUEST");
      attempt.finished = true;
    } else reject("JOURNAL_EVENT");
  }
  if (ledger.length !== limits.baseline + newStarts) reject("UNATTRIBUTED_START");
  if (nowMs < lastMs) reject("CLOCK_ROLLBACK");
  const uncertain = [...attempts.values()].some(attempt => !attempt.finished);
  return Object.freeze({ status: halted ? "HALTED" : uncertain ? "UNCERTAIN" : nowMs >= endMs ? "EXPIRED" : newStarts >= limits.aggregate ? "EXHAUSTED" : "RECONCILED",
    totalStarts: ledger.length, newStarts, groupStarts: Object.freeze(groupStarts),
    attemptedTargets: seenTargets.size, uncertain, halted, lastObservedAt: new Date(lastMs).toISOString(),
    operationalAuthorization: false });
}
