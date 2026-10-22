// Confined accounting tests: fake transports and fresh disposable ledgers only.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import https from "node:https";
import { beforeEach, afterEach, it, vi } from "vitest";
import { installAcquisitionAccounting, readAcquisitionLedger, accountedStartAttribution } from "./acquisition-grant-ledger.mjs";
import { installAnchorStartCap } from "./freshness-pilot-anchor-build.mjs";
import { assertK1OriginalFullStartSuffix } from "./freshness-k1-full-starts.mjs";
const fullId = "full-12345678-1234-4123-8123-123456789abc", id = fullId.slice(5).replaceAll("-", "");
let root, ledgerPath, installations, priorFetch, sent;
beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "owned-full-accounting-TEST-"))); fs.chmodSync(root, 0o700);
  ledgerPath = path.join(root, "TEST-ledger.jsonl"); fs.writeFileSync(ledgerPath, "", { flag: "wx", mode: 0o600 });
  installations = []; priorFetch = globalThis.fetch; sent = vi.fn(async () => ({ status: 200 })); globalThis.fetch = sent;
  for (const module of [http, https]) for (const name of ["request", "get"])
    vi.spyOn(module, name).mockImplementation(() => { sent(); return {}; });
});
afterEach(() => {
  for (const installation of installations.reverse()) installation.restore();
  vi.restoreAllMocks(); globalThis.fetch = priorFetch; fs.rmSync(root, { recursive: true, force: true });
});
const install = (options = {}) => {
  const value = installAcquisitionAccounting({ ledgerPath, campaign: "pilot-record-anchor-capture", requireOwnedFullAttempt: true, ...options });
  installations.push(value); return value;
};
const attempt = () => fetch("https://one.example/", { redirect: "manual" });
const read = () => readAcquisitionLedger(ledgerPath).records;
const row = (ordinal, overrides = {}) => ({ type: "START", at: "2026-10-22T13:00:01.000Z",
  campaign: "pilot-record-anchor-capture", host: ordinal === 1 ? "one.example" : "two.example",
  transport: accountedStartAttribution(id, ordinal), ...overrides });
const encoded = rows => Buffer.from(rows.map(value => JSON.stringify(value) + "\n").join(""));

it("refuses an unbound start before transport and consumes the attribution binding", async () => {
  const owner = install();
  await assert.rejects(attempt(), { code: "ACQUISITION_OWNED_FULL_NOT_BOUND" });
  assert.equal(sent.mock.calls.length, 0); assert.equal(read().length, 0);
  assert.throws(() => owner.bindOwnedFullAttempt(fullId), { code: "ACQUISITION_OWNED_FULL_BINDING_REFUSED" });
});
for (const transport of ["fetch", "https.request", "https.get", "http.request", "http.get"]) it("attributes exactly one " + transport + " START", async () => {
  const owner = install(); owner.bindOwnedFullAttempt(fullId);
  if (transport === "fetch") await attempt();
  else { const [scheme, member] = transport.split("."); (scheme === "http" ? http : https)[member](scheme + "://one.example/"); }
  assert.equal(read().length, 1); assert.equal(read()[0].transport, accountedStartAttribution(id, 1));
  assert.equal(sent.mock.calls.length, 1); assert.equal(owner.ownedFullState().executionAuthority, false);
});
it("retains one ordinal sequence across concurrent source, confirmation and redirect calls", async () => {
  const owner = install(); owner.bindOwnedFullAttempt(fullId);
  await Promise.all([attempt(), fetch("https://two.example/", { redirect: "manual" }), attempt(), fetch("https://two.example/redirect", { redirect: "error" })]);
  assert.deepEqual(read().map(value => value.transport), [1, 2, 3, 4].map(n => accountedStartAttribution(id, n)));
  await assert.rejects(attempt(), { code: "ACQUISITION_OWNED_FULL_ALLOWANCE_EXCEEDED" });
  assert.equal(read().length, 4); assert.equal(sent.mock.calls.length, 4); assert.equal(owner.ownedFullState().phase, "REFUSED");
});
it("keeps the existing proof lock and cap in front of the same single accounting append", async () => {
  const owner = install(); owner.bindOwnedFullAttempt(fullId);
  installAnchorStartCap({ installation: owner, maximumStarts: 4, openingStarts: 0, proofPath: path.join(root, "proof.json") });
  for (let n = 0; n < 4; n++) await attempt();
  await assert.rejects(attempt(), { code: "ANCHOR_START_CAP_REACHED" });
  assert.equal(read().length, 4); assert.equal(sent.mock.calls.length, 4);
});
for (const bad of ["scoped-12345678-1234-4123-8123-123456789abc", fullId.toUpperCase(), "full-12345678-1234-1123-8123-123456789abc"])
  it("refuses a non-original FULL ID " + bad, () => { const owner = install(); assert.throws(() => owner.bindOwnedFullAttempt(bad)); assert.equal(read().length, 0); });
it("refuses rebinding permanently and refuses starts after close", async () => {
  const first = install(); first.bindOwnedFullAttempt(fullId);
  assert.throws(() => first.bindOwnedFullAttempt(fullId)); await assert.rejects(attempt()); assert.equal(read().length, 0);
  first.restore(); const second = install(); second.bindOwnedFullAttempt(fullId); second.closeOwnedFullAttempt();
  await assert.rejects(attempt()); assert.equal(read().length, 0); assert.equal(sent.mock.calls.length, 0);
});
for (const fault of ["ordinary", "foreign", "duplicate", "ordinal-gap", "browser"]) it("refuses " + fault + " suffix contamination without erasing it", async () => {
  const owner = install(); owner.bindOwnedFullAttempt(fullId); await attempt();
  const foreign = fault === "browser" ? { type: "BROWSER", at: "2026-10-22T13:00:01.000Z", campaign: "pilot-record-anchor-capture", seconds: 1 }
    : row(2, { transport: fault === "ordinary" ? "fetch" : fault === "foreign" ? accountedStartAttribution("f".repeat(32), 2)
      : accountedStartAttribution(id, fault === "duplicate" ? 1 : 3) });
  fs.appendFileSync(ledgerPath, encoded([foreign])); const retained = fs.readFileSync(ledgerPath);
  await assert.rejects(attempt()); assert.deepEqual(fs.readFileSync(ledgerPath), retained); assert.equal(sent.mock.calls.length, 1);
});
for (const fault of ["truncate", "host", "time", "forged-next"]) it("retains consumed STARTs after " + fault + " mutation", async () => {
  const owner = install(); owner.bindOwnedFullAttempt(fullId); await attempt();
  const admitted = read()[0];
  if (fault === "truncate") fs.truncateSync(ledgerPath, 0);
  else if (fault === "forged-next") fs.appendFileSync(ledgerPath, encoded([row(2)]));
  else fs.writeFileSync(ledgerPath, encoded([{ ...admitted, ...(fault === "host" ? { host: "two.example" } : { at: row(1).at }) }]));
  const mutated = fs.readFileSync(ledgerPath);
  await assert.rejects(attempt(), { code: "ACQUISITION_OWNED_FULL_LEDGER_CHANGED" });
  assert.deepEqual(fs.readFileSync(ledgerPath), mutated); assert.equal(sent.mock.calls.length, 1);
  assert.equal(owner.ownedFullState().phase, "REFUSED");
});
it("terminal close verifies every committed byte after the last admitted START", async () => {
  const owner = install(); owner.bindOwnedFullAttempt(fullId); await attempt();
  fs.truncateSync(ledgerPath, 0);
  assert.throws(() => owner.closeOwnedFullAttempt(), { code: "ACQUISITION_OWNED_FULL_LEDGER_CHANGED" });
  assert.equal(owner.ownedFullState().phase, "CLOSED"); await assert.rejects(attempt()); assert.equal(sent.mock.calls.length, 1);
});
it("unchanged terminal close cannot admit another START", async () => {
  const owner = install(); owner.bindOwnedFullAttempt(fullId); await attempt(); owner.closeOwnedFullAttempt();
  assert.equal(owner.ownedFullState().phase, "CLOSED"); await assert.rejects(attempt()); assert.equal(read().length, 1);
});
it("refuses a same-content replacement inode before another START", async () => {
  const owner = install(); owner.bindOwnedFullAttempt(fullId); const retained = fs.readFileSync(ledgerPath);
  fs.renameSync(ledgerPath, path.join(root, "retained.jsonl")); fs.writeFileSync(ledgerPath, retained, { flag: "wx", mode: 0o600 });
  await assert.rejects(attempt(), { code: "ACQUISITION_OWNED_FULL_LEDGER_CHANGED" }); assert.equal(read().length, 0); assert.equal(sent.mock.calls.length, 0);
});
it("refuses a rewritten prefix and a ledger changed before binding", async () => {
  fs.writeFileSync(ledgerPath, encoded([row(1, { campaign: "historical", transport: "fetch" })]));
  const owner = install(); owner.bindOwnedFullAttempt(fullId);
  fs.writeFileSync(ledgerPath, encoded([row(1, { campaign: "rewritten", transport: "fetch" })]));
  await assert.rejects(attempt()); assert.equal(sent.mock.calls.length, 0);
  owner.restore(); const second = install(); fs.appendFileSync(ledgerPath, encoded([row(2, { transport: "fetch" })]));
  assert.throws(() => second.bindOwnedFullAttempt(fullId)); assert.equal(sent.mock.calls.length, 0);
});
it("does not raise an existing grant to fit the four-start FULL", () => {
  fs.writeFileSync(ledgerPath, encoded(Array.from({ length: 299 }, () => row(1, { transport: "fetch" }))));
  const owner = install(); assert.throws(() => owner.bindOwnedFullAttempt(fullId), { code: "ACQUISITION_ALLOWANCE_UNAVAILABLE" });
  assert.equal(read().length, 299); assert.equal(sent.mock.calls.length, 0);
});
it("stale restore cannot detach a subsequent installation; legacy annotation stays unchanged", async () => {
  const first = install({ requireOwnedFullAttempt: false }); assert.equal(first.bindOwnedFullAttempt, undefined); await attempt();
  assert.equal(read()[0].transport, "fetch"); first.restore();
  const second = install(); second.bindOwnedFullAttempt(fullId); first.restore(); await attempt();
  assert.equal(read().length, 2); assert.equal(read()[1].transport, accountedStartAttribution(id, 1));
});
it("refuses an ambiguous owned mode before installation", () => { assert.throws(() => install({ requireOwnedFullAttempt: "true" })); });

const check = (suffix, changes = {}) => assertK1OriginalFullStartSuffix({ beforeBytes: encoded([row(1, { campaign: "historical", transport: "fetch" })]),
  afterBytes: encoded([row(1, { campaign: "historical", transport: "fetch" }), ...suffix]), attemptId: fullId,
  startedAt: "2026-10-22T13:00:00.000Z", completedAt: "2026-10-22T13:00:02.000Z", expectedHosts: ["one.example", "two.example"], ...changes });
it("compares every new START in order against the owned original FULL and exact prefix", () => { check([row(1), row(2)]); check([row(1), row(2), row(3), row(4)]); });
for (const fault of ["ordinary", "foreign", "duplicate", "gap", "campaign", "host", "missing-host", "before-clock", "after-clock", "extra-key"])
  it("the parent suffix comparison refuses " + fault, () => {
    const second = row(2);
    if (fault === "ordinary") second.transport = "fetch";
    if (fault === "foreign") second.transport = accountedStartAttribution("f".repeat(32), 2);
    if (fault === "duplicate") second.transport = accountedStartAttribution(id, 1);
    if (fault === "gap") second.transport = accountedStartAttribution(id, 3);
    if (fault === "campaign") second.campaign = "foreign";
    if (fault === "host") second.host = "foreign.example";
    if (fault === "missing-host") second.host = "one.example";
    if (fault === "before-clock") second.at = "2026-10-22T12:59:59.999Z";
    if (fault === "after-clock") second.at = "2026-10-22T13:00:02.001Z";
    if (fault === "extra-key") second.extra = true;
    assert.throws(() => check([row(1), second]), { code: "K1_FULL_START_SUFFIX_REFUSED" });
  });
it("refuses missing, extra, torn and non-START suffixes and a changed prefix", () => {
  assert.throws(() => check([row(1)])); assert.throws(() => check([row(1), row(2), row(3), row(4), row(5)]));
  assert.throws(() => check([row(1), { type: "BROWSER", at: row(1).at, campaign: row(1).campaign, seconds: 1 }]));
  assert.throws(() => check([row(1), row(2)], { afterBytes: encoded([row(1), row(2)]).subarray(0, -1) }));
  assert.throws(() => check([row(1), row(2)], { beforeBytes: encoded([row(1, { campaign: "changed", transport: "fetch" })]) }));
});
it("preserves adopted www host normalization and refuses an invalid FULL or clock", () => {
  check([row(1, { host: "www.ONE.example" }), row(2)], { expectedHosts: ["one.example", "www.two.example"] });
  assert.throws(() => check([row(1), row(1, { transport: accountedStartAttribution(id, 2) })], { expectedHosts: ["one.example", "www.one.example"] }));
  assert.throws(() => check([row(1), row(2)], { attemptId: "FOREIGN" }));
  assert.throws(() => check([row(1), row(2)], { completedAt: "2026-10-22T12:00:00.000Z" }));
});
