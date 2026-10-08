import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { evaluateScopedGitHubJournal } from "./github-evidence-grant-journal.mjs";
import {
  GITHUB_EVIDENCE_GRANT_ID, GITHUB_EVIDENCE_RECEIPT_SHA256, GITHUB_EVIDENCE_PREFIX_SHA256,
  GITHUB_EVIDENCE_LIMITS, GITHUB_EVIDENCE_TARGETS, githubEvidenceHash, githubEvidenceTarget,
  grantedGitHubRedirect,
} from "./github-evidence-grant-scope.mjs";

const baseline = readFileSync(new URL("./test-fixtures/approved-github-evidence-prefix-884.jsonl", import.meta.url));
const encode = rows => Buffer.from(rows.map(row => JSON.stringify(row)).join("\n") + (rows.length ? "\n" : ""));
function fixture() {
  const journal = [{ event: "ISSUED", at: "2026-10-08T20:26:46.000Z", grantId: GITHUB_EVIDENCE_GRANT_ID,
    approvalReceiptSHA256: GITHUB_EVIDENCE_RECEIPT_SHA256, ledgerPrefixSHA256: GITHUB_EVIDENCE_PREFIX_SHA256 }];
  const suffix = [];
  let clock = Date.parse(journal[0].at), ordinal = 0;
  const at = () => new Date(clock += 500).toISOString();
  function capture(targetId, hops = 1, status = 200) {
    const target = githubEvidenceTarget(targetId), attemptId = (++ordinal).toString(16).padStart(32, "0");
    journal.push({ event: "ATTEMPT", at: at(), targetId, attemptId });
    let url = target.url;
    for (let hop = 1; hop <= hops; hop += 1) {
      journal.push({ event: "PENDING", at: at(), attemptId, hop, url });
      const startedAt = at();
      suffix.push({ type: "START", at: startedAt, campaign: GITHUB_EVIDENCE_GRANT_ID + ":" + targetId,
        host: new URL(url).hostname, transport: "github-evidence:" + attemptId + ":" + hop });
      journal.push({ event: "START", at: startedAt, attemptId, hop, ledgerOrdinal: 884 + suffix.length });
      const location = hop < hops ? "/qualification-redirect-" + targetId.replace(":", "-") + "-" + hop : null;
      journal.push({ event: "RESPONSE", at: at(), attemptId, hop, status: location ? 302 : status,
        bodySHA256: "a".repeat(64), location });
      if (location) url = new URL(location, url).href;
    }
    journal.push({ event: "FINISH", at: at(), attemptId });
  }
  const input = () => ({ ledgerBytes: Buffer.concat([baseline, encode(suffix)]), journalBytes: encode(journal),
    now: new Date(clock + 500).toISOString() });
  return { journal, suffix, capture, input };
}

test("immutable884 prefix and19 targets preserve28/912/913/1250/103 arithmetic", () => {
  assert.equal(githubEvidenceHash(baseline), GITHUB_EVIDENCE_PREFIX_SHA256);
  assert.equal(GITHUB_EVIDENCE_TARGETS.length, 19);
  assert.equal(GITHUB_EVIDENCE_TARGETS.filter(target => target.group === "policy").length, 4);
  assert.equal(GITHUB_EVIDENCE_TARGETS.filter(target => target.group === "issuer").length, 15);
  assert.equal(GITHUB_EVIDENCE_LIMITS.baseline + GITHUB_EVIDENCE_LIMITS.aggregate, 912);
  assert.ok(GITHUB_EVIDENCE_LIMITS.maximumResulting <= GITHUB_EVIDENCE_LIMITS.operating);
  assert.ok(GITHUB_EVIDENCE_LIMITS.maximumResulting <= GITHUB_EVIDENCE_LIMITS.overall - GITHUB_EVIDENCE_LIMITS.freshnessReservation);
  assert.equal(Object.isFrozen(GITHUB_EVIDENCE_TARGETS[0].allowedHosts), true);
});
test("empty retained journal stays unissued and grants no operational authority", () => {
  assert.deepEqual(evaluateScopedGitHubJournal({ ledgerBytes: baseline, journalBytes: Buffer.alloc(0),
    now: "2026-10-08T21:00:00.000Z" }), { status: "UNISSUED", totalStarts: 884, newStarts: 0, operationalAuthorization: false });
});
test("primary and actual Location-derived same-host redirect reconcile exact ledger attribution", () => {
  const f = fixture(); f.capture("policy:1", 2);
  const state = evaluateScopedGitHubJournal(f.input());
  assert.equal(state.status, "RECONCILED"); assert.equal(state.newStarts, 2);
  assert.deepEqual(state.groupStarts, { policy: 2, issuer: 0 });
  assert.equal(state.operationalAuthorization, false);
});
test("eight policy and twenty issuer hops reach912 and close further allowance", () => {
  const f = fixture();
  for (let index = 0; index < 4; index += 1) f.capture("policy:" + index, 2);
  for (let index = 0; index < 4; index += 1) f.capture("issuer:" + index, 5);
  const state = evaluateScopedGitHubJournal(f.input());
  assert.equal(state.status, "EXHAUSTED"); assert.equal(state.totalStarts, 912);
  assert.deepEqual(state.groupStarts, { policy: 8, issuer: 20 });
});
for (const [label, captures] of [
  ["policy third hop", [["policy:0", 3]]],
  ["issuer sixth hop", [["issuer:0", 6]]],
  ["issuer21st start", [["issuer:0", 5], ["issuer:1", 5], ["issuer:2", 5], ["issuer:3", 5], ["issuer:4", 1]]],
]) test(label + " refuses without raising either grant", () => {
  const f = fixture(); for (const [id, hops] of captures) f.capture(id, hops);
  assert.throws(() => evaluateScopedGitHubJournal(f.input()), /EXHAUSTED/);
});
test("one target cannot be retried under a new attempt identity", () => {
  const f = fixture(); f.capture("issuer:0"); f.capture("issuer:0");
  assert.throws(() => evaluateScopedGitHubJournal(f.input()), /REPEAT_ATTEMPT/);
});
for (const status of [403, 429]) test(status + " permanently closes both groups", () => {
  const f = fixture(); f.capture("issuer:0", 1, status);
  assert.equal(evaluateScopedGitHubJournal(f.input()).status, "HALTED");
  f.capture("policy:0");
  assert.throws(() => evaluateScopedGitHubJournal(f.input()), /CONCURRENT_OR_HALTED/);
});
test("policy cross-host redirects refuse; issuer permits only reviewed hosts", () => {
  assert.throws(() => grantedGitHubRedirect(githubEvidenceTarget("policy:0"),
    githubEvidenceTarget("policy:0").url, "https://developers.openai.com/docs/"), /OUTSIDE_SCOPE/);
  assert.equal(grantedGitHubRedirect(githubEvidenceTarget("issuer:1"), githubEvidenceTarget("issuer:1").url,
    "https://www.cardbenefits.citi.com/"), "https://www.cardbenefits.citi.com/");
  assert.throws(() => grantedGitHubRedirect(githubEvidenceTarget("issuer:2"), githubEvidenceTarget("issuer:2").url,
    "https://www.citi.com/"), /OUTSIDE_SCOPE/);
  for (const location of ["http://www.citi.com/", "https://attacker.example/", "https://u:p@www.citi.com/",
    "https://www.citi.com:444/", "/checkout/", "/credit-cards/#fragment"]) {
    assert.throws(() => grantedGitHubRedirect(githubEvidenceTarget("issuer:1"),
      githubEvidenceTarget("issuer:1").url, location), /OUTSIDE_SCOPE/);
  }
});
test("same-host path substitution without the preceding Location refuses", () => {
  const f = fixture(); f.capture("policy:1", 2);
  f.journal.find(row => row.event === "PENDING" && row.hop === 2).url = "https://plaid.com/unapproved-path";
  assert.throws(() => evaluateScopedGitHubJournal(f.input()), /HOP_BINDING/);
});
test("redirect loops refuse instead of spending a repeated hop", () => {
  const f = fixture(); f.capture("policy:1", 2);
  f.journal.find(row => row.event === "RESPONSE").location = githubEvidenceTarget("policy:1").url;
  f.journal.find(row => row.event === "PENDING" && row.hop === 2).url = githubEvidenceTarget("policy:1").url;
  assert.throws(() => evaluateScopedGitHubJournal(f.input()), /HOP_BINDING/);
});
test("prefix drift, suffix substitution and unknown STARTs refuse", () => {
  const f = fixture(); f.capture("issuer:0");
  const changed = Buffer.from(f.input().ledgerBytes); changed[10] ^= 1;
  assert.throws(() => evaluateScopedGitHubJournal({ ...f.input(), ledgerBytes: changed }));
  f.suffix[0].host = "www.unapproved.example";
  assert.throws(() => evaluateScopedGitHubJournal(f.input()), /START_ATTRIBUTION/);
  f.suffix[0].host = new URL(githubEvidenceTarget("issuer:0").url).hostname;
  f.suffix.push({ ...f.suffix[0], transport: "unattributed" });
  assert.throws(() => evaluateScopedGitHubJournal(f.input()), /UNATTRIBUTED_START/);
});
test("missing attempt history or changed receipt cannot recreate allowance", () => {
  const f = fixture(); f.capture("issuer:0");
  f.journal[0].approvalReceiptSHA256 = "0".repeat(64);
  assert.throws(() => evaluateScopedGitHubJournal(f.input()), /APPROVAL_BINDING/);
  f.journal[0].approvalReceiptSHA256 = GITHUB_EVIDENCE_RECEIPT_SHA256;
  f.journal.splice(1, 1);
  assert.throws(() => evaluateScopedGitHubJournal(f.input()), /ATTEMPT_UNAVAILABLE/);
});
test("PENDING and committed-unanswered states remain uncertain, never operational", () => {
  const f = fixture(); f.capture("issuer:0");
  f.journal.splice(3); f.suffix.length = 0;
  assert.equal(evaluateScopedGitHubJournal(f.input()).status, "UNCERTAIN");
  const g = fixture(); g.capture("issuer:0"); g.journal.splice(4);
  assert.equal(evaluateScopedGitHubJournal(g.input()).status, "UNCERTAIN");
  g.journal.push({ event: "FINISH", at: g.input().now, attemptId: g.journal[1].attemptId });
  assert.throws(() => evaluateScopedGitHubJournal(g.input()), /UNRESOLVED_PHYSICAL_REQUEST/);
});
test("START without its durable ledger append refuses", () => {
  const f = fixture(); f.capture("issuer:0"); f.suffix.length = 0;
  assert.throws(() => evaluateScopedGitHubJournal(f.input()), /START_ATTRIBUTION/);
});
test("concurrent target attempts refuse while the physical request is unresolved", () => {
  const f = fixture(); f.capture("issuer:0"); f.journal.splice(3); f.suffix.length = 0;
  f.journal.push({ event: "ATTEMPT", at: f.input().now, targetId: "issuer:1", attemptId: "b".repeat(32) });
  assert.throws(() => evaluateScopedGitHubJournal(f.input()), /CONCURRENT_OR_HALTED/);
});
test("torn and blank accounting or journal lines refuse", () => {
  const f = fixture(); f.capture("issuer:0");
  for (const field of ["ledgerBytes", "journalBytes"]) {
    const input = f.input();
    assert.throws(() => evaluateScopedGitHubJournal({ ...input, [field]: input[field].subarray(0, -1) }), /TORN/);
    assert.throws(() => evaluateScopedGitHubJournal({ ...input, [field]: Buffer.concat([input[field], Buffer.from("\n")]) }), /MALFORMED/);
  }
});
test("rollback, expired starts and changed event fields refuse", () => {
  const f = fixture(); f.capture("issuer:0");
  assert.throws(() => evaluateScopedGitHubJournal({ ...f.input(), now: "2026-10-08T20:26:46.000Z" }), /CLOCK_ROLLBACK/);
  f.journal.find(row => row.event === "START").at = "2026-10-09T20:26:46.000Z";
  assert.throws(() => evaluateScopedGitHubJournal(f.input()), /CLOCK_OUTSIDE_WINDOW/);
  const g = fixture(); g.capture("issuer:0"); g.journal[1].overrideBudget = 100;
  assert.throws(() => evaluateScopedGitHubJournal(g.input()), /JOURNAL_SHAPE/);
});
test("pacing under500ms refuses before accepting a second start", () => {
  const f = fixture(); f.capture("policy:1", 2);
  const first = f.journal.find(row => row.event === "START").at;
  for (const row of f.journal.slice(4)) row.at = first;
  f.suffix[1].at = first;
  assert.throws(() => evaluateScopedGitHubJournal(f.input()), /PACING/);
});
