// Signed TEST claim/metering through original journals; no production presence or source authority.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import http from "node:http";
import { beforeEach, afterEach, describe, it, expect, vi } from "vitest";
import { canonicalCatalogJson, signCatalogEnvelope } from "../shared/catalogEnvelopeSignature.js";
import { A6_PILOT_SCOPES } from "../shared/a6PilotScopes.js";
import { K1_TOUCHID_KEY_ID } from "./freshness-k1-presence.mjs";
import { PILOT_ANCHOR_CAMPAIGN } from "./freshness-pilot-anchor-build.mjs";
import { installAcquisitionAccounting, readAcquisitionLedger } from "./acquisition-grant-ledger.mjs";
import { RENEWAL_JOURNAL_DIRECTORY, civilDateOf } from "./freshness-pilot-anchor-renewal.mjs";
import { preparePilotK1TestChallenge, claimPilotK1TestDay, claimPilotTestDay, readPilotDayState,
  consumePilotTestAnchorOwnership, bindPilotTestAnchorSubclaim, bindPilotTestMeteredAttempt,
  runRecordedPilotDay } from "./freshness-pilot-day-state.mjs";
import { reserveRecordJudgeSigning } from "./freshness-record-signing-reservation.mjs";
let root, config, context, journal, claimFile, secret, pins;
const ids = A6_PILOT_SCOPES.EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY.recordIds;
const sha = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
beforeEach(async () => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "k1-firstclaim-TEST-"))); fs.chmodSync(root, 0o700);
  config = { activation: "INACTIVE", stateRoot: root, ledgerPath: path.join(root, "TEST-ledger.jsonl"),
    configSha256: "a".repeat(64), appSnapshotCommit: "b".repeat(40), ownerPrincipalId: "TEST-owner", ownerEpoch: 1,
    signingPath: "K1_SUPERVISED", expectedSourceCount: 2, expectedHosts: ["127.0.0.1", "127.0.0.1"], maximumStarts: 4 };
  fs.writeFileSync(config.ledgerPath, "", { flag: "wx", mode: 0o600 });
  context = Object.fromEntries(["stageDigest", "manifestDigest", "tupleDigest", "authorityDigest", "floorDigest",
    "sourceWindowDigest", "protectedContextDigest"].map(key => [key, "c".repeat(64)]));
  context.implementationCommit = "d".repeat(40);
  journal = path.join(root, RENEWAL_JOURNAL_DIRECTORY);
  claimFile = path.join(journal, "cycle-days", civilDateOf(new Date()) + ".claim.json");
  const pair = await crypto.webcrypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  secret = Buffer.from(await crypto.webcrypto.subtle.exportKey("pkcs8", pair.privateKey)).toString("base64url");
  pins = { [K1_TOUCHID_KEY_ID]: Buffer.from(await crypto.webcrypto.subtle.exportKey("spki", pair.publicKey)).toString("base64url") };
});
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); fs.rmSync(root, { recursive: true, force: true }); });
const prepare = (route = "DAILY") => preparePilotK1TestChallenge({ config, qualification: {}, context, route });
async function signed(prepared, patch = {}) {
  const receipt = await signCatalogEnvelope({ ...prepared.challenge, ...patch }, { keyId: K1_TOUCHID_KEY_ID, privateKeyPkcs8: secret });
  return { challengeHandle: prepared.challengeHandle, receiptBytes: canonicalCatalogJson(receipt), pinnedKeys: pins };
}
async function owned(route) { const p = prepare(route); return { p, input: await signed(p) }; }
function subclaim(handle) {
  const dayOwnership = consumePilotTestAnchorOwnership({ handle, config, qualification: {} });
  const dir = path.join(journal, "anchor-days"); fs.mkdirSync(dir, { mode: 0o700 });
  fs.writeFileSync(path.join(dir, civilDateOf(new Date()) + ".claim.json"), JSON.stringify({
    schemaVersion: 2, type: "pilot-anchor-day-claim", civilDate: civilDateOf(new Date()), pid: process.pid,
    configSha256: config.configSha256, signingPath: config.signingPath, dayOwnership }), { flag: "wx", mode: 0o600 });
  return bindPilotTestAnchorSubclaim(handle);
}
function reserve(handle, recordId = ids[0], attemptId = "TEST-full-1") {
  return reserveRecordJudgeSigning({ journalRoot: journal, configSha256: config.configSha256, dayOwnership: handle,
    row: { civilDate: civilDateOf(new Date()), attemptId, surfaceId: "REWARDS_CATALOG", recordId,
      signingPath: config.signingPath, supervisor: "TEST-software-key" },
    binding: { surfaceId: "REWARDS_CATALOG", recordId, sources: [], claims: [] } });
}
// Real original accounting around actual loopback HTTP. External issuer/native proof is a later connected boundary.
async function countedCapture(campaign = PILOT_ANCHOR_CAMPAIGN) {
  const server = http.createServer((_request, response) => response.end("TEST loopback"));
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  let accounting;
  try {
    accounting = installAcquisitionAccounting({ ledgerPath: config.ledgerPath, campaign });
    for (let i = 0; i < 2; i++) await new Promise((resolve, reject) => {
      const request = http.get("http://127.0.0.1:" + server.address().port + "/source-" + i, response => {
        response.resume(); response.on("end", resolve);
      });
      request.on("error", reject);
    });
  } finally { accounting?.restore(); await new Promise(resolve => server.close(resolve)); }
}
describe("C122 signed FIRSTclaim in the existing day journal, TEST only", () => {
  it("persists the exact genuine signed envelope before returning the original opaque owner", async () => {
    const { p, input } = await owned(), handle = await claimPilotK1TestDay(input);
    const value = JSON.parse(fs.readFileSync(claimFile));
    expect(value).toMatchObject({ schemaVersion: 3, scope: "TEST_OWNERSHIP_ONLY", route: "DAILY",
      executionAuthority: false, humanPresenceQualified: false, claimAllowed: false,
      k1: { receiptSha256: sha(input.receiptBytes), challenge: p.challenge, receipt: JSON.parse(input.receiptBytes) } });
    expect(fs.statSync(claimFile).mode & 0o777).toBe(0o600);
    expect(Object.keys(handle)).toEqual([]);
    expect(readPilotDayState(config)).toMatchObject({ newDayAllowed: false, state: "IN_PROGRESS" });
    await expect(claimPilotK1TestDay(input)).rejects.toThrow(/CHALLENGE_REQUIRED/);
    expect(() => claimPilotTestDay({ config, qualification: {}, route: "STANDALONE_ANCHOR" })).toThrow();
  });
  it("two independently signed concurrent challenges have one canonical winner", async () => {
    const a = await owned(), b = await owned();
    const results = await Promise.allSettled([claimPilotK1TestDay(a.input), claimPilotK1TestDay(b.input)]);
    expect(results.filter(row => row.status === "fulfilled")).toHaveLength(1);
    expect(fs.readdirSync(path.dirname(claimFile))).toHaveLength(1);
    expect(readPilotDayState(config).newDayAllowed).toBe(false);
  });
  it.each(["copy", "serialized", "proxy"])("a %s challenge handle cannot adopt a receipt", async kind => {
    const { p, input } = await owned();
    input.challengeHandle = kind === "proxy" ? new Proxy(p.challengeHandle, {}) : kind === "copy"
      ? { ...p.challengeHandle } : JSON.parse(JSON.stringify(p.challengeHandle));
    await expect(claimPilotK1TestDay(input)).rejects.toThrow(/CHALLENGE_REQUIRED/);
    expect(fs.existsSync(journal)).toBe(false);
  });
  it.each(["nonce", "contextDigest", "ownerPrincipalId"])("a genuine signature for foreign %s cannot claim", async field => {
    const p = prepare(), input = await signed(p, { [field]: field === "ownerPrincipalId" ? "TEST-foreign" : "f".repeat(64) });
    await expect(claimPilotK1TestDay(input)).rejects.toThrow(/RECEIPT_BINDING/);
    expect(fs.existsSync(journal)).toBe(false);
  });
  it("an invalid signature or noncanonical envelope never creates the journal", async () => {
    const { input } = await owned(), value = JSON.parse(input.receiptBytes);
    await expect(claimPilotK1TestDay({ ...input, receiptBytes: input.receiptBytes + "\n" })).rejects.toThrow(/CANONICAL/);
    value.signature.value = "A".repeat(86);
    await expect(claimPilotK1TestDay({ ...input, receiptBytes: canonicalCatalogJson(value) })).rejects.toThrow(/SIGNATURE_REFUSED/);
    expect(fs.existsSync(journal)).toBe(false);
  });
  it("ledger drift across the real key-import await refuses before claiming", async () => {
    const { input } = await owned(), original = crypto.webcrypto.subtle.importKey.bind(crypto.webcrypto.subtle);
    vi.spyOn(crypto.webcrypto.subtle, "importKey").mockImplementation((...args) => {
      fs.appendFileSync(config.ledgerPath, "changed\n"); return original(...args);
    });
    await expect(claimPilotK1TestDay(input)).rejects.toThrow(/CONTEXT_CHANGED/);
    expect(fs.existsSync(journal)).toBe(false);
  });
  it("caller context mutation and copied roots cannot transfer an already prepared challenge", async () => {
    const { input } = await owned(); context.floorDigest = "f".repeat(64);
    const handle = await claimPilotK1TestDay(input); expect(Object.isFrozen(handle)).toBe(true);
    const copy = root + "-copy"; fs.cpSync(root, copy, { recursive: true }); fs.chmodSync(copy, 0o700);
    fs.chmodSync(path.join(copy, path.basename(config.ledgerPath)), 0o600);
    try {
      const saved = { ...config, stateRoot: copy, ledgerPath: path.join(copy, path.basename(config.ledgerPath)) };
      const p = preparePilotK1TestChallenge({ config: saved, qualification: {}, context, route: "DAILY" });
      await expect(claimPilotK1TestDay({ ...input, challengeHandle: p.challengeHandle })).rejects.toThrow(/RECEIPT_BINDING/);
    } finally { fs.rmSync(copy, { recursive: true }); }
  });
  it("fsync failure retains the consumed canonical claim and cannot retry the signed challenge", async () => {
    const { input } = await owned(), original = fs.fsyncSync;
    vi.spyOn(fs, "fsyncSync").mockImplementation(fd => {
      if (fs.fstatSync(fd).isFile()) throw Error("TEST fsync failure"); return original(fd);
    });
    await expect(claimPilotK1TestDay(input)).rejects.toThrow(/fsync failure/); vi.restoreAllMocks();
    expect(fs.existsSync(claimFile)).toBe(true);
    await expect(claimPilotK1TestDay(input)).rejects.toThrow(/CHALLENGE_REQUIRED/);
    expect(() => claimPilotTestDay({ config, qualification: {}, route: "DAILY" })).toThrow();
  });
  it("hands the same owner to the original daily executor once and keeps its terminal recovery evidence", async () => {
    const { input } = await owned(), handle = await claimPilotK1TestDay(input);
    let calls = 0;
    const execute = async ({ dayOwnership }) => {
      calls++; expect(dayOwnership).toBe(handle);
      await expect(runRecordedPilotDay({ config, qualification: {}, dayOwnership: handle, execute })).rejects.toThrow(/EXECUTION_ALREADY_CONSUMED/);
      return { schemaVersion: 1, type: "scoped-pilot-daily-cycle-receipt", code: 78, counted: false,
        completedSteps: [], stoppedAt: "TEST_BOUNDARY_STOP" };
    };
    expect((await runRecordedPilotDay({ config, qualification: {}, dayOwnership: handle, execute })).code).toBe(78);
    expect(calls).toBe(1); expect(readPilotDayState(config).state).toBe("REVIEW_REQUIRED");
    expect((await runRecordedPilotDay({ config, qualification: {}, execute })).code).toBe(78);
    expect(calls).toBe(1);
  });
  it("standalone signed ownership cannot be used as a daily executor permit", async () => {
    const { input } = await owned("STANDALONE_ANCHOR"), handle = await claimPilotK1TestDay(input);
    await expect(runRecordedPilotDay({ config, qualification: {}, dayOwnership: handle,
      execute() { throw Error("must not execute"); } })).rejects.toThrow(/OWNERSHIP_FOREIGN/);
  });
  it("two original accounted loopback STARTs bind once and permit exactly the two original record burns", async () => {
    const { input } = await owned(), handle = await claimPilotK1TestDay(input), association = subclaim(handle);
    await countedCapture();
    expect(readAcquisitionLedger(config.ledgerPath).starts).toBe(2);
    bindPilotTestMeteredAttempt({ handle, attemptId: "TEST-full-1" });
    expect(() => bindPilotTestMeteredAttempt({ handle, attemptId: "TEST-full-2" })).toThrow(/METERED_ATTEMPT/);
    const one = reserve(handle), two = reserve(handle, ids[1]);
    expect(one.dayOwnership.k1ReceiptSha256).toBe(sha(input.receiptBytes));
    expect(two.dayOwnership.k1Nonce).toBe(association.k1Nonce);
    expect(() => reserve(handle)).toThrow(/already reserved/);
    expect(() => reserve(handle, "foreign-record")).toThrow(/SIGNING_CONTEXT/);
    expect(fs.readdirSync(path.join(journal, "record-signing-reservations"))).toHaveLength(2);
  });
  it("foreign attempt and a later real counted append refuse the next record without clearing an earlier burn", async () => {
    const { input } = await owned(), handle = await claimPilotK1TestDay(input); subclaim(handle);
    await countedCapture(); bindPilotTestMeteredAttempt({ handle, attemptId: "TEST-full-1" });
    expect(() => reserve(handle, ids[0], "TEST-foreign-full")).toThrow(/SIGNING_CONTEXT/);
    reserve(handle); await countedCapture();
    expect(() => reserve(handle, ids[1])).toThrow(/SIGNING_CONTEXT/);
    expect(fs.readdirSync(path.join(journal, "record-signing-reservations"))).toHaveLength(1);
  });
  it("unrelated accounting campaign cannot bind a signed day claim", async () => {
    const { input } = await owned(), handle = await claimPilotK1TestDay(input); subclaim(handle);
    await countedCapture("TEST-unrelated");
    expect(() => bindPilotTestMeteredAttempt({ handle, attemptId: "TEST-full-1" })).toThrow(/CAMPAIGN_MISMATCH/);
    expect(fs.existsSync(path.join(journal, "record-signing-reservations"))).toBe(false);
  });
  it("the ordinary TEST claim API cannot inject raw K1 evidence", () => {
    claimPilotTestDay({ config, qualification: {}, route: "DAILY", k1: { approved: true } });
    const value = JSON.parse(fs.readFileSync(claimFile)); expect(value.schemaVersion).toBe(2); expect(value.k1).toBeUndefined();
  });
});
