// Continuity-only TEST view, not a grant/admission/transport/native child qualification.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, it } from "vitest";
import { verifyCurrent884TestLedgerContinuity as verify, verifyCurrent884OriginalFullTestLedgerContinuity as fullVerify, verifyCurrent884OriginalFullScopedTestLedgerContinuity as joinedVerify } from "./test-helpers/current884-test-ledger-continuity.mjs";
const bytes = fs.readFileSync(new URL("./test-fixtures/approved-ledger-prefix-884.jsonl", import.meta.url)), roots = [];
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });
function fixture() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "bounded-offline-current884-")));
  roots.push(root); fs.chmodSync(root, 0o700);
  const seed = path.join(root, "full884-seed.jsonl"), ledger = path.join(root, "shared-acquisition-ledger.jsonl");
  fs.writeFileSync(seed, bytes, { mode: 0o400 }); fs.writeFileSync(ledger, bytes, { mode: 0o600 });
  return { root, seed, ledger, fixtureAt: new Date(Date.now() - 60000).toISOString() };
}
function row(f, kind, index = 1, host = "www.onepay.com") {
  const at = new Date(Date.parse(f.fixtureAt) + index * 1000).toISOString(), attempt = "a".repeat(32);
  return { type: "START", at, host,
    campaign: kind === "registration" ? "pilot-real-page-registration-" + attempt : kind === "anchor"
      ? "pilot-record-anchor-capture" : "approved-option-b-two-record-pilot-20260929-group-" + (host === "www.onepay.com" ? "0" : "1"),
    transport: kind === "registration" ? "accounted:" + attempt + ":" + index : kind === "anchor"
      ? "https.request" : "watcher-pinned-https:" + "a".repeat(64) };
}
const options = f => ({ root: f.root, fixtureAt: f.fixtureAt });
const append = (f, rows) => fs.appendFileSync(f.ledger, rows.map(value => JSON.stringify(value) + "\n").join(""));
it("empty suffix remains884, seed readonly and zero-authority; later phases keep one growing ledger without recopy", () => {
  const f = fixture(); assert.equal(verify(options(f)).starts, 884);
  const records = [row(f, "registration", 1), row(f, "registration", 2), row(f, "anchor", 3),
    row(f, "scoped", 4), row(f, "scoped", 5, "www.paypal.com")];
  for (const [index, record] of records.entries()) {
    append(f, [record]); const before = fs.readFileSync(f.ledger), result = verify(options(f));
    assert.equal(result.starts, 885 + index); assert.equal(result.nextStartOrdinal, 886 + index);
    assert.equal(result.authorizedStarts, 0); assert.equal(result.counted, false); assert.equal(result.executionAdmission, "NOT_INSTALLED");
    assert.deepEqual(fs.readFileSync(f.ledger), before); assert.deepEqual(before.subarray(0, bytes.length), bytes);
    assert.deepEqual(fs.readFileSync(f.seed), bytes);
  }
  assert.deepEqual(verify(options(f)).phaseStarts, { registration: 2, anchor: 1, scoped: 2 });
  assert.deepEqual(verify(options(f)).groupStarts, [1, 1]);
});
it.each(["ledgerPath", "grant", "successors", "ceiling", "qualification", "transport"])("refuses caller %s override before path I/O", field => {
  assert.throws(() => verify({ root: "/not-opened", fixtureAt: "", [field]: true }), /EXACT_OPTIONS_REQUIRED/);
});
it.each(["seed-change", "seed-writable", "seed-link", "ledger-change", "ledger-truncation", "ledger-link", "ledger-public", "root-public"])(
  "refuses %s without modifying files or accepting a shorter baseline", fault => {
    const f = fixture();
    if (fault === "seed-change" || fault === "ledger-change") {
      const target = fault === "seed-change" ? f.seed : f.ledger, changed = Buffer.from(bytes); changed[100] ^= 1;
      if (fault === "seed-change") fs.chmodSync(target, 0o600);
      fs.writeFileSync(target, changed);
      if (fault === "seed-change") fs.chmodSync(target, 0o400);
    }
    if (fault === "seed-writable") fs.chmodSync(f.seed, 0o600);
    if (fault === "seed-link") fs.linkSync(f.seed, path.join(f.root, "alias"));
    if (fault === "ledger-link") fs.linkSync(f.ledger, path.join(f.root, "alias"));
    if (fault === "ledger-truncation") fs.writeFileSync(f.ledger, bytes.subarray(0, -1));
    if (fault === "ledger-public") fs.chmodSync(f.ledger, 0o644);
    if (fault === "root-public") fs.chmodSync(f.root, 0o755);
    const seed = fs.readFileSync(f.seed), ledger = fs.readFileSync(f.ledger);
    assert.throws(() => verify(options(f)), /PRIVATE_|FULL884_PREFIX_REQUIRED/);
    assert.deepEqual(fs.readFileSync(f.seed), seed); assert.deepEqual(fs.readFileSync(f.ledger), ledger);
  });
it.each(["torn", "bad-json", "empty", "unknown-field", "browser", "foreign-host", "fake-phase", "wrong-group-host",
  "wrong-transport", "backdated", "future", "duplicate-registration", "oversized-registration"])(
  "refuses %s suffix; no caller row can become consumption proof", fault => {
    const f = fixture(), record = row(f, "registration"), before = fs.readFileSync(f.ledger);
    if (fault === "torn") fs.appendFileSync(f.ledger, "{");
    else if (fault === "bad-json") fs.appendFileSync(f.ledger, "{\n");
    else if (fault === "empty") fs.appendFileSync(f.ledger, "\n");
    else {
      if (fault === "unknown-field") record.authorized = true;
      if (fault === "browser") record.type = "BROWSER";
      if (fault === "foreign-host") record.host = "evil.example";
      if (fault === "fake-phase") record.campaign = "TEST-invented";
      if (fault === "wrong-group-host") {
        Object.assign(record, row(f, "scoped")); record.host = "www.paypal.com";
      }
      if (fault === "wrong-transport") record.transport = "unaccounted";
      if (fault === "backdated") record.at = new Date(Date.parse(f.fixtureAt) - 1).toISOString();
      if (fault === "future") record.at = "2099-01-01T00:00:00.000Z";
      if (fault === "oversized-registration") record.transport = record.transport.replace(":1", ":7");
      append(f, fault === "duplicate-registration" ? [record, record] : [record]);
    }
    const failed = fs.readFileSync(f.ledger); assert.throws(() => verify(options(f)));
    assert.deepEqual(fs.readFileSync(f.ledger), failed); assert.deepEqual(failed.subarray(0, before.length), before);
  });
it("913 operating cap is unchanged and counters cannot treat an overrun as a new884 baseline", () => {
  const f = fixture(); append(f, Array.from({ length: 29 }, (_, i) => row(f, "anchor", i + 1)));
  const allowed = verify(options(f)); assert.equal(allowed.starts, 913); assert.equal(allowed.globalCeiling, 1250);
  assert.equal(allowed.reservationStarts, 103); assert.equal(allowed.authorizedStarts, 0);
  append(f, [row(f, "anchor", 30)]); const before = fs.readFileSync(f.ledger);
  assert.throws(() => verify(options(f)), /OPERATING_CEILING_EXCEEDED/); assert.deepEqual(fs.readFileSync(f.ledger), before);
});
it("exact-two10-per-group20-pilot bounds remain subordinate to913", () => {
  const f = fixture(); append(f, Array.from({ length: 10 }, (_, i) => row(f, "scoped", i + 1)));
  assert.equal(verify(options(f)).groupStarts[0], 10);
  append(f, [row(f, "scoped", 11)]); assert.throws(() => verify(options(f)), /PILOT_LIMIT_EXCEEDED/);
});
it.each(["invalid", "2099-01-01T00:00:00.000Z", new Date(Date.now() - 3_600_001).toISOString()])(
  "invalid/expired/future fixture time %s refuses without grant resolution or write", fixtureAt => {
    const f = fixture(); assert.throws(() => verify({ root: f.root, fixtureAt }), /TEST_WINDOW_INVALID/);
    assert.deepEqual(fs.readFileSync(f.ledger), bytes); assert.equal(fs.existsSync(f.ledger + ".grant-lapses.jsonl"), false);
  });

const fullOptions = f => ({ ...options(f), openingStarts: 884 });
const fullRow = (f, i, id = "b".repeat(32)) => ({ ...row(f, "anchor", i), transport: "accounted:" + id + ":" + i });
it("FULL diagnostic tails0..4 preserve seed/counters and confer no grant; default reader still refuses", () => {
  const f = fixture();
  for (let n = 0; n <= 4; n++) {
    if (n) append(f, [fullRow(f, n)]);
    const before = fs.readFileSync(f.ledger), result = fullVerify(fullOptions(f));
    assert.equal(result.starts, 884 + n); assert.equal(result.phaseStarts.anchor, n);
    assert.equal(result.authorizedStarts, 0); assert.equal(result.executionAdmission, "NOT_INSTALLED");
    assert.deepEqual(fs.readFileSync(f.ledger), before); assert.deepEqual(fs.readFileSync(f.seed), bytes);
    if (n) assert.throws(() => verify(options(f)), /UNREPRESENTED_TEST_PHASE/);
  }
});
it("FULL view validates all ordinary prefix before its fixed opening and only attributed rows after it", () => {
  const f = fixture(); append(f, [row(f, "registration", 1), row(f, "registration", 2)]);
  const r = fullRow(f, 1); r.at = new Date(Date.parse(f.fixtureAt) + 3000).toISOString(); append(f, [r]);
  assert.deepEqual(fullVerify({ ...options(f), openingStarts: 886 }).phaseStarts, { registration: 2, anchor: 1, scoped: 0 });
  assert.throws(() => fullVerify(fullOptions(f)), /FULL_ATTRIBUTION_TAIL_INVALID/);
});
it.each(["id", "gap", "duplicate", "zero", "five", "malformed", "legacy", "registration", "scoped"])(
  "FULL diagnostic refuses%s without changing ledger", fault => {
    const f = fixture(), first = fullRow(f, 1), next = fullRow(f, 2);
    if (fault === "id") next.transport = "accounted:" + "c".repeat(32) + ":2";
    if (fault === "gap") next.transport = next.transport.replace(":2", ":3");
    if (fault === "duplicate") next.transport = next.transport.replace(":2", ":1");
    if (fault === "zero") next.transport = next.transport.replace(":2", ":0");
    if (fault === "five") next.transport = next.transport.replace(":2", ":5");
    if (fault === "malformed") next.transport = "accounted:bad:2";
    if (["legacy", "registration", "scoped"].includes(fault)) Object.assign(next, row(f, fault === "legacy" ? "anchor" : fault, 2));
    append(f, [first, next]); const before = fs.readFileSync(f.ledger);
    assert.throws(() => fullVerify(fullOptions(f)), /FULL_ATTRIBUTION_TAIL_INVALID/);
    assert.deepEqual(fs.readFileSync(f.ledger), before);
  });
it.each([883, 885, 910, NaN, "884"])("FULL diagnostic refuses invalid or unreached opening%s", openingStarts => {
  const f = fixture(); assert.throws(() => fullVerify({ ...options(f), openingStarts }));
});
it("FULL diagnostic exact options refuse extra authority keys before any path I/O", () => {
  assert.throws(() => fullVerify({ root: "/never-open", fixtureAt: "", openingStarts: 884, grant: true }), /FULL_EXACT_OPTIONS_REQUIRED/);
});


// Read-only continuity only; no execution/owner/grant authority follows from these witnesses.
const sha = value => crypto.createHash("sha256").update(value).digest("hex");
function joinedFixture() {
  const f = fixture();
  append(f, [row(f, "registration", 1), row(f, "registration", 2)]);
  const full = [fullRow(f, 1), fullRow(f, 2)];
  full.forEach((value,index) => { value.at = new Date(Date.parse(f.fixtureAt) + (index + 3) * 1000).toISOString(); });
  append(f, full);
  return { ...f, joined: { ...options(f), openingStarts: 886, fullClosingStarts: 888,
    fullAttemptMarker: "b".repeat(32), fullPrefixSha256: sha(fs.readFileSync(f.ledger)) } };
}
it("C187 joins actual888 FULL prefix to native SCOPED890 without padding or default-reader relaxation", () => {
  const f = joinedFixture(), prefix = fs.readFileSync(f.ledger);
  assert.equal(joinedVerify(f.joined).starts, 888);
  append(f, [row(f, "scoped", 5), row(f, "scoped", 6, "www.paypal.com")]);
  const before = fs.readFileSync(f.ledger), result = joinedVerify(f.joined);
  assert.equal(result.starts, 890); assert.deepEqual(result.phaseStarts, { registration: 2, anchor: 2, scoped: 2 });
  assert.deepEqual(result.groupStarts, [1, 1]); assert.deepEqual(before.subarray(0, prefix.length), prefix);
  assert.equal(result.authorizedStarts, 0); assert.equal(result.executionAdmission, "NOT_INSTALLED"); assert.equal(result.counted, false);
  assert.deepEqual(fs.readFileSync(f.ledger), before);
  assert.throws(() => verify(options(f)), /UNREPRESENTED_TEST_PHASE/);
  assert.throws(() => fullVerify({ ...options(f), openingStarts: 886 }), /FULL_ATTRIBUTION_TAIL_INVALID/);
});
it.each(["hash", "marker", "closing-low", "closing-high", "opening", "override", "short-prefix", "prefix-rewrite"])(
  "C187 refuses mismatched %s retained FULL boundary before admitting a scoped suffix", fault => {
    const f = joinedFixture(), input = { ...f.joined };
    if (fault === "hash") input.fullPrefixSha256 = "f".repeat(64);
    if (fault === "marker") input.fullAttemptMarker = "c".repeat(32);
    if (fault === "closing-low") input.fullClosingStarts = 887;
    if (fault === "closing-high") input.fullClosingStarts = 891;
    if (fault === "opening") input.openingStarts = 885;
    if (fault === "override") input.grant = true;
    if (fault === "short-prefix") fs.writeFileSync(f.ledger, fs.readFileSync(f.ledger).subarray(0, bytes.length));
    if (fault === "prefix-rewrite") {
      const text = fs.readFileSync(f.ledger, "utf8"); fs.writeFileSync(f.ledger, text.replace("accounted:" + "b".repeat(32) + ":1", "accounted:" + "c".repeat(32) + ":1"));
    }
    const before = fs.readFileSync(f.ledger); assert.throws(() => joinedVerify(input)); assert.deepEqual(fs.readFileSync(f.ledger), before);
  });
it.each(["registration", "anchor", "full-after-boundary", "wrong-group", "third-in-group"])("C187 refuses %s after retained FULL close", fault => {
  const f = joinedFixture();
  if (fault === "full-after-boundary") { const extra = fullRow(f, 3); extra.at = row(f, "scoped", 5).at; append(f, [extra]); }
  else if (fault === "wrong-group") { const extra = row(f, "scoped", 5); extra.host = "www.paypal.com"; append(f, [extra]); }
  else if (fault === "third-in-group") append(f, [row(f, "scoped", 5), row(f, "scoped", 6), row(f, "scoped", 7)]);
  else append(f, [row(f, fault, 5)]);
  const before = fs.readFileSync(f.ledger); assert.throws(() => joinedVerify(f.joined)); assert.deepEqual(fs.readFileSync(f.ledger), before);
});
