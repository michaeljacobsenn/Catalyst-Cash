// Signed TEST claim/metering through original journals; no production presence or source authority.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import http from "node:http";
import { DatabaseSync } from "node:sqlite";
import { beforeEach, afterEach, describe, it, expect, vi } from "vitest";
import { canonicalCatalogJson, signCatalogEnvelope } from "../shared/catalogEnvelopeSignature.js";
import { A6_PILOT_SCOPES } from "../shared/a6PilotScopes.js";
import { K1_TOUCHID_KEY_ID } from "./freshness-k1-presence.mjs";
import { PILOT_ANCHOR_CAMPAIGN } from "./freshness-pilot-anchor-build.mjs";
import { installAcquisitionAccounting, readAcquisitionLedger } from "./acquisition-grant-ledger.mjs";
import { ANCHOR_RENEWAL_CONFIG, RENEWAL_JOURNAL_DIRECTORY, civilDateOf, readAnchorRenewalConfiguration, renewConfiguredPilotAnchor } from "./freshness-pilot-anchor-renewal.mjs";
import { preparePilotK1ObservedTestChallenge, preparePilotK1TestChallenge, reservePilotK1TestPresenceAttempt, claimPilotK1TestDay, claimPilotTestDay, readPilotDayState,
  consumePilotTestAnchorOwnership, bindPilotTestAnchorSubclaim, bindPilotTestMeteredAttempt,
  preparePilotTestObservedAnchorDirectory, createPilotTestObservedAnchorSubclaim, assertPilotTestObservedCapturePhase,
  runRecordedPilotDay } from "./freshness-pilot-day-state.mjs";
import { reserveRecordJudgeSigning } from "./freshness-record-signing-reservation.mjs";
let root, config, context, journal, claimFile, secret, pins;
const ids = A6_PILOT_SCOPES.EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY.recordIds;
const sha = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
beforeEach(async () => {
  // TEST civil-day fixture, advancing with real elapsed time. The production
  // 09:00/day/expiry and wall-versus-monotonic guards remain unchanged.
  const RealDate = Date, offset = Date.parse("2026-10-27T15:00:00.000Z") - RealDate.now();
  vi.stubGlobal("Date", class FixtureDate extends RealDate {
    constructor(...args) { if (args.length === 0) super(RealDate.now() + offset); else super(...args); }
    static now() { return RealDate.now() + offset; }
  });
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
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); vi.unstubAllGlobals(); fs.rmSync(root, { recursive: true, force: true }); });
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
    schemaVersion: 2, type: "pilot-anchor-day-claim", mode: "QUALIFICATION", civilDate: civilDateOf(new Date()), pid: process.pid,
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

describe("C127 durable presence attempt before approval, confined TEST only", () => {
  const reservePresence = p => reservePilotK1TestPresenceAttempt({ challengeHandle: p.challengeHandle });
  const intentFile = () => claimFile.replace(".claim.json", ".k1-attempt.json");
  it("durably consumes day and nonce without a helper, source call or canonical owner", () => {
    const p = prepare(), result = reservePresence(p);
    expect(result).toMatchObject({ dayConsumed: true, nonceConsumed: true, helperInvoked: false, executionAuthority: false });
    expect(fs.statSync(intentFile()).mode & 0o777).toBe(0o600);
    expect(fs.existsSync(claimFile)).toBe(false); expect(fs.readFileSync(config.ledgerPath, "utf8")).toBe("");
    expect(readPilotDayState(config)).toMatchObject({ state: "K1_PRESENCE_RESERVED", newDayAllowed: false, counted: false });
    expect(() => reservePresence(p)).toThrow(/PRESENCE_CHALLENGE_REQUIRED/);
    expect(() => reservePresence(prepare())).toThrow(/DAY_ALREADY_OWNED/);
    expect(() => claimPilotTestDay({ config, qualification: {}, route: "DAILY" })).toThrow(/DAY_ALREADY_OWNED/);
  });
  it.each(["copy", "proxy", "standalone"])("rejects %s reservation before journal writes", kind => {
    const p = prepare(kind === "standalone" ? "STANDALONE_ANCHOR" : "DAILY");
    const challengeHandle = kind === "copy" ? { ...p.challengeHandle } : kind === "proxy" ? new Proxy(p.challengeHandle, {}) : p.challengeHandle;
    expect(() => reservePilotK1TestPresenceAttempt({ challengeHandle })).toThrow(/PRESENCE_CHALLENGE_REQUIRED/);
    expect(fs.existsSync(journal)).toBe(false);
  });
  it("returns the original owner only for its one signed result bound to both immutable burns", async () => {
    const p = prepare(), result = reservePresence(p), input = await signed(p);
    const owner = await claimPilotK1TestDay(input), claim = JSON.parse(fs.readFileSync(claimFile));
    expect(claim.k1.presenceAttemptSha256).toBe(result.intentSha256);
    expect(claim.k1.receiptSha256).toBe(sha(input.receiptBytes));
    expect(Object.keys(owner)).toEqual([]); expect(readPilotDayState(config).state).toBe("IN_PROGRESS");
    await expect(claimPilotK1TestDay(input)).rejects.toThrow(/CHALLENGE_REQUIRED/);
    fs.appendFileSync(intentFile(), "\n");
    expect(() => consumePilotTestAnchorOwnership({ handle: owner, config, qualification: {} })).toThrow(/PRESENCE_CHANGED/);
  });
  it("two live challenge reservations have one durable winner without a second prompt path", () => {
    const a = prepare(), b = prepare(); reservePresence(a);
    expect(() => reservePresence(b)).toThrow(/DAY_ALREADY_OWNED/);
    expect(fs.readdirSync(path.join(journal, "cycle-days"))).toHaveLength(1);
    expect(fs.readdirSync(path.join(journal, "k1-nonces"))).toHaveLength(1);
  });
  it.each(["partial-write", "file-fsync", "directory-fsync"])("retains a %s attempt and refuses a new attempt or receipt", async fault => {
    const p = prepare(), originalWrite = fs.writeSync, originalSync = fs.fsyncSync;
    if (fault === "partial-write") vi.spyOn(fs, "writeSync").mockImplementation((fd, buffer, ...args) => {
      if (fs.fstatSync(fd).isFile()) { originalWrite(fd, buffer.subarray(0, 7)); throw Error("TEST partial intent"); }
      return originalWrite(fd, buffer, ...args);
    });
    else vi.spyOn(fs, "fsyncSync").mockImplementation(fd => {
      const isFile = fs.fstatSync(fd).isFile();
      if (isFile && fault === "file-fsync" || !isFile && fault === "directory-fsync" && fs.existsSync(intentFile()))
        throw Error("TEST intent sync");
      return originalSync(fd);
    });
    expect(() => reservePresence(p)).toThrow(/TEST/); vi.restoreAllMocks();
    expect(fs.existsSync(intentFile())).toBe(true);
    expect(readPilotDayState(config)).toMatchObject({ state: "REVIEW_REQUIRED", newDayAllowed: false });
    expect(() => reservePresence(prepare())).toThrow(/DAY_ALREADY_OWNED/);
    await expect(claimPilotK1TestDay(await signed(p))).rejects.toThrow(/PRESENCE_INCOMPLETE/);
    expect(fs.existsSync(claimFile)).toBe(false);
  });
  it("an already consumed nonce burns this day without replacing its old nonce evidence", () => {
    const p = prepare(), folder = path.join(journal, "k1-nonces");
    fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
    const file = path.join(folder, p.challenge.nonce + ".json"), bytes = '{"alreadyConsumed":true}';
    fs.writeFileSync(file, bytes, { flag: "wx", mode: 0o600 });
    expect(() => reservePresence(p)).toThrow(/EEXIST/);
    expect(fs.readFileSync(file, "utf8")).toBe(bytes);
    expect(fs.existsSync(intentFile())).toBe(true);
    expect(readPilotDayState(config).newDayAllowed).toBe(false);
  });
  it("a bad native result cannot be replaced by a later valid result for the same attempt", async () => {
    const p = prepare(); reservePresence(p); const input = await signed(p);
    await expect(claimPilotK1TestDay({ ...input, receiptBytes: "{}" })).rejects.toThrow();
    await expect(claimPilotK1TestDay(input)).rejects.toThrow(/CHALLENGE_REQUIRED/);
    expect(fs.existsSync(claimFile)).toBe(false);
    expect(readPilotDayState(config).newDayAllowed).toBe(false);
  });
  it("replacement of identical intent bytes across the key import await refuses and consumes the attempt", async () => {
    const p = prepare(); reservePresence(p); const input = await signed(p);
    const original = crypto.webcrypto.subtle.importKey.bind(crypto.webcrypto.subtle);
    vi.spyOn(crypto.webcrypto.subtle, "importKey").mockImplementation((...args) => {
      const bytes = fs.readFileSync(intentFile()); fs.unlinkSync(intentFile()); fs.writeFileSync(intentFile(), bytes, { mode: 0o600, flag: "wx" });
      return original(...args);
    });
    await expect(claimPilotK1TestDay(input)).rejects.toThrow(/PRESENCE_CHANGED/); vi.restoreAllMocks();
    await expect(claimPilotK1TestDay(input)).rejects.toThrow(/CHALLENGE_REQUIRED/);
    expect(fs.existsSync(claimFile)).toBe(false);
  });
  it("module reload cannot recover a private attempt or create a canonical owner", async () => {
    const p = prepare(); reservePresence(p); const input = await signed(p);
    const fresh = await import("./freshness-pilot-day-state.mjs?test-private-recovery-reload");
    await expect(fresh.claimPilotK1TestDay(input)).rejects.toThrow(/CHALLENGE_REQUIRED/);
    expect(fresh.readPilotDayState(config).newDayAllowed).toBe(false);
    expect(() => fresh.claimPilotTestDay({ config, qualification: {}, route: "DAILY" })).toThrow();
    expect(fs.existsSync(claimFile)).toBe(false);
  });
  it("ordinary claim fsync failure leaves the attempt and claim consumed without ownership", async () => {
    const p = prepare(); reservePresence(p); const input = await signed(p), original = fs.fsyncSync;
    vi.spyOn(fs, "fsyncSync").mockImplementation(fd => {
      if (fs.fstatSync(fd).isFile()) throw Error("TEST claim sync"); return original(fd);
    });
    await expect(claimPilotK1TestDay(input)).rejects.toThrow(/TEST claim sync/); vi.restoreAllMocks();
    expect(fs.existsSync(intentFile())).toBe(true); expect(fs.existsSync(claimFile)).toBe(true);
    expect(readPilotDayState(config).newDayAllowed).toBe(false);
    await expect(claimPilotK1TestDay(input)).rejects.toThrow(/CHALLENGE_REQUIRED/);
  });
});

// Full baseline on the original TEST journal/nonce/claim. No independently authenticated production context.
describe("observed SQL and managed-file preclaim to original canonical TEST claim", () => {
  function database() {
    const file = path.join(root, "catalog-control.sqlite"), db = new DatabaseSync(file);
    fs.chmodSync(file, 0o600); db.exec("CREATE TABLE marker(value TEXT); INSERT INTO marker VALUES('original')"); db.close();
    return file;
  }
  const observed = () => preparePilotK1ObservedTestChallenge({ config, qualification: {}, context, route: "DAILY" });
  it("binds complete observed SQL/files into the signed original schema3 claim and permits only original intent/nonce/claim additions", async () => {
    database(); const bytes = fs.readFileSync(config.ledgerPath), p = await observed();
    const reservation = reservePilotK1TestPresenceAttempt({ challengeHandle: p.challengeHandle }), handle = await claimPilotK1TestDay(await signed(p));
    const claim = JSON.parse(fs.readFileSync(claimFile));
    expect(claim.schemaVersion).toBe(3); expect(claim.k1.challenge).toEqual(p.challenge);
    expect(claim.k1.ownedContext.nativeLogicalStateSha256).toMatch(/^[a-f0-9]{64}$/);
    expect(claim.k1.ownedContext.managedFileInventorySha256).toMatch(/^[a-f0-9]{64}$/);
    expect(claim.k1.challenge.contextDigest).toBe(sha(canonicalCatalogJson(claim.k1.ownedContext)));
    expect(reservation).toMatchObject({ dayConsumed: true, nonceConsumed: true, executionAuthority: false, helperInvoked: false });
    expect(Object.keys(handle)).toEqual([]); expect(fs.readFileSync(config.ledgerPath)).toEqual(bytes);
    expect(readPilotDayState(config)).toMatchObject({ newDayAllowed: false, state: "IN_PROGRESS" });
  });
  it.each(["row", "schema", "file", "mode", "root", "injected-intent-write"])(
    "refuses unrelated %s changes without learning the new baseline", async variant => {
      const file = database(), p = await observed();
      if (variant === "injected-intent-write") {
        const original = fs.fsyncSync;
        vi.spyOn(fs, "fsyncSync").mockImplementation(fd => {
          if (fs.fstatSync(fd).isFile()) fs.writeFileSync(path.join(root, "foreign-write.txt"), "foreign", { mode: 0o600 });
          return original(fd);
        });
        expect(() => reservePilotK1TestPresenceAttempt({ challengeHandle: p.challengeHandle })).toThrow(/MANAGED_STATE_CHANGED/);
        vi.restoreAllMocks(); expect(readPilotDayState(config).newDayAllowed).toBe(false);
      } else {
        if (variant === "row" || variant === "schema") {
          const db = new DatabaseSync(file); db.exec(variant === "row" ? "UPDATE marker SET value='changed'" : "CREATE TABLE unrelated(value TEXT)"); db.close();
        } else if (variant === "file") fs.writeFileSync(path.join(root, "foreign.txt"), "unrelated", { mode: 0o600 });
        else if (variant === "mode") fs.chmodSync(file, 0o400);
        else { fs.renameSync(file, file + ".old"); fs.copyFileSync(file + ".old", file); fs.chmodSync(file, 0o600); }
        expect(() => reservePilotK1TestPresenceAttempt({ challengeHandle: p.challengeHandle })).toThrow(/MANAGED_STATE_CHANGED/);
        expect(fs.existsSync(journal)).toBe(false);
      }
      expect(fs.existsSync(claimFile)).toBe(false);
    });
  it.each(["row", "extra-file", "intent", "claim-write"])("burns the day and refuses %s drift at the claim boundary", async variant => {
    const file = database(), p = await observed(); reservePilotK1TestPresenceAttempt({ challengeHandle: p.challengeHandle });
    const input = await signed(p), originalImport = crypto.webcrypto.subtle.importKey.bind(crypto.webcrypto.subtle);
    if (variant === "claim-write") {
      const originalSync = fs.fsyncSync;
      vi.spyOn(fs, "fsyncSync").mockImplementation(fd => {
        if (fs.fstatSync(fd).isFile()) fs.writeFileSync(path.join(root, "foreign-after-claim.txt"), "unrelated", { mode: 0o600 });
        return originalSync(fd);
      });
    } else vi.spyOn(crypto.webcrypto.subtle, "importKey").mockImplementation((...args) => {
      if (variant === "row") { const db = new DatabaseSync(file); db.exec("UPDATE marker SET value='changed'"); db.close(); }
      else if (variant === "intent") fs.appendFileSync(path.join(journal, "cycle-days", p.challenge.civilDate + ".k1-attempt.json"), " ");
      else fs.writeFileSync(path.join(root, "foreign-during-import.txt"), "unrelated", { mode: 0o600 });
      return originalImport(...args);
    });
    await expect(claimPilotK1TestDay(input)).rejects.toThrow(/MANAGED_STATE_CHANGED|PRESENCE_CHANGED/);
    vi.restoreAllMocks(); expect(readPilotDayState(config).newDayAllowed).toBe(false);
    expect(fs.existsSync(claimFile)).toBe(variant === "claim-write");
    await expect(claimPilotK1TestDay(input)).rejects.toThrow(/CHALLENGE_REQUIRED/);
  });
  it.each(["before-reservation", "during-key-import"])("refuses wall/monotonic discontinuity %s", async phase => {
    database(); const p = await observed(), originalNow = Date.now.bind(Date);
    if (phase === "before-reservation") {
      vi.spyOn(Date, "now").mockImplementation(() => originalNow() + 2000);
      expect(() => reservePilotK1TestPresenceAttempt({ challengeHandle: p.challengeHandle })).toThrow(/LOGICAL_CONTEXT_CHANGED/);
      expect(fs.existsSync(journal)).toBe(false);
    } else {
      reservePilotK1TestPresenceAttempt({ challengeHandle: p.challengeHandle });
      const input = await signed(p), originalImport = crypto.webcrypto.subtle.importKey.bind(crypto.webcrypto.subtle);
      vi.spyOn(crypto.webcrypto.subtle, "importKey").mockImplementation((...args) => {
        vi.spyOn(Date, "now").mockImplementation(() => originalNow() + 2000); return originalImport(...args);
      });
      await expect(claimPilotK1TestDay(input)).rejects.toThrow(/LOGICAL_CONTEXT_CHANGED/);
      expect(readPilotDayState(config).newDayAllowed).toBe(false);
      await expect(claimPilotK1TestDay(input)).rejects.toThrow(/CHALLENGE_REQUIRED/);
    }
    expect(fs.existsSync(claimFile)).toBe(false);
  });
  it("rejects a missing native DB, ACTIVE mode and caller baseline fields before any journal or helper", async () => {
    await expect(observed()).rejects.toThrow(); expect(fs.existsSync(journal)).toBe(false);
    database(); await expect(preparePilotK1ObservedTestChallenge({ config: { ...config, activation: "ACTIVE" }, qualification: {}, context, route: "DAILY" }))
      .rejects.toThrow(/TEST_OWNERSHIP_REQUIRED/);
    await expect(preparePilotK1ObservedTestChallenge({ config, qualification: {}, context, route: "DAILY", baseline: {} }))
      .rejects.toThrow(/DATA_REQUIRED/);
    expect(fs.existsSync(journal)).toBe(false);
  });

  describe("original observed canonical-to-anchor phase", () => {
    async function owner() {
      database(); const p = await observed(); reservePilotK1TestPresenceAttempt({ challengeHandle: p.challengeHandle });
      return claimPilotK1TestDay(await signed(p));
    }
    const prefix = recordProgress => recordProgress({ step: "LEDGER_PREFIX", evidence: { ledgerPrefixSha256: sha(fs.readFileSync(config.ledgerPath)) } });
    async function cycle(handle, action) {
      let failure = null;
      const result = await runRecordedPilotDay({ config, qualification: {}, dayOwnership: handle,
        execute: async state => {
          try { await action(state); } catch (error) { failure = error; }
          return { schemaVersion: 1, type: "scoped-pilot-daily-cycle-receipt", code: 78, counted: false,
            completedSteps: [], stoppedAt: "TEST_OBSERVED_ANCHOR_BOUNDARY" };
        } });
      if (failure) throw failure;
      expect(result.code).toBe(78); expect(result.counted).toBe(false);
      return result;
    }
    function proposed(handle) {
      const dayOwnership = consumePilotTestAnchorOwnership({ handle, config, qualification: {} });
      return { schemaVersion: 2, type: "pilot-anchor-day-claim", civilDate: civilDateOf(new Date()),
        claimedAt: new Date().toISOString(), pid: process.pid, mode: "QUALIFICATION", signingPath: config.signingPath,
        configSha256: config.configSha256, delegationSha256: null, supervisor: null, dayOwnership };
    }
    it("settles both observed-owner signing refusals without creating reservations or changing retained state", async () => {
      const handle = await owner();
      await cycle(handle, async ({ recordProgress }) => {
        await prefix(recordProgress); preparePilotTestObservedAnchorDirectory(handle);
        createPilotTestObservedAnchorSubclaim(handle, proposed(handle));
        const inventory = () => fs.readdirSync(root, { recursive: true }).sort().map(name => {
          const file = path.join(root, name), stat = fs.lstatSync(file);
          return [name, stat.mode, stat.ino, stat.isFile() ? sha(fs.readFileSync(file)) : null];
        });
        const before = inventory();
        const settled = await Promise.allSettled(ids.map(async recordId => reserve(handle, recordId)));
        expect(settled).toHaveLength(2);
        for (const result of settled) expect(result).toMatchObject({ status: "rejected", reason: { code: "DAY_K1_SIGNING_NOT_QUALIFIED" } });
        expect(inventory()).toEqual(before);
        expect(fs.existsSync(path.join(journal, "record-signing-reservations"))).toBe(false);
        expect(fs.existsSync(path.join(journal, "record-judge-signing.jsonl"))).toBe(false);
        expect(() => assertPilotTestObservedCapturePhase(handle)).toThrow(/NEXT_PHASE_NOT_QUALIFIED/);
      });
    });
    it("the actual configured renewal persists the original subclaim and holds before its capture callback", async () => {
      const document = { schemaVersion: 1, type: "pilot-anchor-renewal", activation: "INACTIVE", signingPath: config.signingPath,
        stateRoot: root, ledgerPath: config.ledgerPath, appSnapshotCommit: config.appSnapshotCommit,
        ownerPrincipalId: config.ownerPrincipalId, ownerEpoch: config.ownerEpoch, expectedHosts: config.expectedHosts,
        expectedSourceCount: 2, maximumStarts: 4, environmentModule: null, environmentModuleSha256: null,
        delegation: null, revocation: null };
      fs.writeFileSync(path.join(root, ANCHOR_RENEWAL_CONFIG), JSON.stringify(document, null, 2) + "\n", { mode: 0o600, flag: "wx" });
      config = readAnchorRenewalConfiguration(root);
      const handle = await owner(), capture = vi.fn(() => { throw Error("must not capture"); });
      const environment = { captureAttempt: capture, latestPublishedFullAttemptId: () => null,
        publishedFullAttemptsSince: () => [], receiptAttemptId: () => null,
        assemblyInputs: vi.fn(() => { throw Error("must not assemble"); }),
        recordJudgeSign: vi.fn(() => { throw Error("must not sign"); }) };
      await cycle(handle, async ({ recordProgress }) => {
        await prefix(recordProgress);
        const outcome = await renewConfiguredPilotAnchor({ root, environment, supervisor: "TEST-original-phase",
          qualification: {}, dayOwnership: handle, expectedConfigSha256: config.configSha256 });
        expect(outcome).toMatchObject({ code: 78, status: "FAILED", stoppedAt: "DAY_K1_NEXT_PHASE_NOT_QUALIFIED" });
        expect(outcome.action).toMatch(/Retain.*do not retry/);
        expect(capture).not.toHaveBeenCalled(); expect(environment.assemblyInputs).not.toHaveBeenCalled();
        expect(environment.recordJudgeSign).not.toHaveBeenCalled();
        expect(fs.existsSync(path.join(journal, "anchor-days", civilDateOf(new Date()) + ".claim.json"))).toBe(true);
        expect(fs.readFileSync(config.ledgerPath, "utf8")).toBe("");
      });
    });
    it("the unchanged unobserved TEST route uses the original subclaim and reaches its capture callback once", async () => {
      const document = { schemaVersion: 1, type: "pilot-anchor-renewal", activation: "INACTIVE", signingPath: config.signingPath,
        stateRoot: root, ledgerPath: config.ledgerPath, appSnapshotCommit: config.appSnapshotCommit,
        ownerPrincipalId: config.ownerPrincipalId, ownerEpoch: config.ownerEpoch, expectedHosts: config.expectedHosts,
        expectedSourceCount: 2, maximumStarts: 4, environmentModule: null, environmentModuleSha256: null,
        delegation: null, revocation: null };
      fs.writeFileSync(path.join(root, ANCHOR_RENEWAL_CONFIG), JSON.stringify(document, null, 2) + "\n", { mode: 0o600, flag: "wx" });
      config = readAnchorRenewalConfiguration(root);
      const p = prepare(), handle = await claimPilotK1TestDay(await signed(p));
      const capture = vi.fn(() => { throw Object.assign(Error("TEST capture boundary"), { code: "TEST_CAPTURE_BOUNDARY" }); });
      const environment = { captureAttempt: capture, latestPublishedFullAttemptId: () => null,
        publishedFullAttemptsSince: () => [], receiptAttemptId: () => null,
        assemblyInputs: vi.fn(), recordJudgeSign: vi.fn() };
      await cycle(handle, async ({ recordProgress }) => {
        await prefix(recordProgress);
        const outcome = await renewConfiguredPilotAnchor({ root, environment, supervisor: "TEST-original-route",
          qualification: {}, dayOwnership: handle, expectedConfigSha256: config.configSha256 });
        expect(outcome).toMatchObject({ code: 78, status: "FAILED", stoppedAt: "TEST_CAPTURE_BOUNDARY" });
        expect(capture).toHaveBeenCalledTimes(1); expect(environment.recordJudgeSign).not.toHaveBeenCalled();
        const subclaim = JSON.parse(fs.readFileSync(path.join(journal, "anchor-days", civilDateOf(new Date()) + ".claim.json")));
        expect(subclaim).toMatchObject({ type: "pilot-anchor-day-claim", schemaVersion: 2,
          dayOwnership: { canonicalClaimSha256: sha(fs.readFileSync(claimFile)), executionAuthority: false } });
        expect(fs.readFileSync(config.ledgerPath, "utf8")).toBe("");
      });
    });
    it("preserves only original prefix/directory/subclaim bytes, then holds before FULL", async () => {
      const handle = await owner(), dbBefore = fs.readFileSync(path.join(root, "catalog-control.sqlite"));
      await cycle(handle, async ({ recordProgress }) => {
        await prefix(recordProgress); expect(preparePilotTestObservedAnchorDirectory(handle)).toBe(true);
        const value = proposed(handle), bound = createPilotTestObservedAnchorSubclaim(handle, value);
        const file = path.join(journal, "anchor-days", value.civilDate + ".claim.json");
        expect(fs.readFileSync(file, "utf8")).toBe(JSON.stringify(value, null, 2) + "\n");
        expect(bound).toMatchObject({ executionAuthority: false, canonicalClaimSha256: sha(fs.readFileSync(claimFile)),
          anchorClaimSha256: sha(fs.readFileSync(file)) });
        expect(fs.readFileSync(path.join(root, "catalog-control.sqlite"))).toEqual(dbBefore);
        expect(() => assertPilotTestObservedCapturePhase(handle)).toThrow(/NEXT_PHASE_NOT_QUALIFIED/);
        expect(() => bindPilotTestMeteredAttempt({ handle, attemptId: "TEST-no-capture" })).toThrow(/NEXT_PHASE_NOT_QUALIFIED/);
      });
      expect(readPilotDayState(config).newDayAllowed).toBe(false);
    });
    it.each(["row", "file", "ledger"])("refuses %s drift before original prefix without learning", async kind => {
      const handle = await owner();
      await cycle(handle, async ({ recordProgress }) => {
        if (kind === "row") { const db = new DatabaseSync(path.join(root, "catalog-control.sqlite")); db.exec("UPDATE marker SET value='foreign'"); db.close(); }
        else if (kind === "file") fs.writeFileSync(path.join(root, "foreign"), "foreign", { mode: 0o600 });
        else fs.appendFileSync(config.ledgerPath, "foreign\n");
        await expect(prefix(recordProgress)).rejects.toThrow(/MANAGED_STATE_CHANGED/);
        expect(fs.existsSync(path.join(journal, "anchor-days"))).toBe(false);
      });
    });
    it.each(["file", "schema", "progress-inode"])("refuses %s drift after prefix before anchor directory", async kind => {
      const handle = await owner();
      await cycle(handle, async ({ recordProgress }) => {
        await prefix(recordProgress);
        if (kind === "file") fs.writeFileSync(path.join(root, "foreign"), "foreign", { mode: 0o600 });
        else if (kind === "schema") { const db = new DatabaseSync(path.join(root, "catalog-control.sqlite")); db.exec("CREATE TABLE foreign_row(value TEXT)"); db.close(); }
        else {
          const file = path.join(journal, "cycle-days", civilDateOf(new Date()) + ".step-1-LEDGER_PREFIX.json"), bytes = fs.readFileSync(file);
          fs.renameSync(file, file + ".original"); fs.writeFileSync(file, bytes, { flag: "wx", mode: 0o600 });
        }
        expect(() => preparePilotTestObservedAnchorDirectory(handle)).toThrow(/MANAGED_STATE_CHANGED/);
        expect(fs.existsSync(path.join(journal, "anchor-days"))).toBe(false);
      });
    });
    it("cannot skip or repeat original phases or learn a caller-written subclaim", async () => {
      const handle = await owner();
      await cycle(handle, async ({ recordProgress }) => {
        expect(() => preparePilotTestObservedAnchorDirectory(handle)).toThrow(/PHASE_INVALID/);
        await prefix(recordProgress); preparePilotTestObservedAnchorDirectory(handle);
        expect(() => preparePilotTestObservedAnchorDirectory(handle)).toThrow(/PHASE_INVALID/);
        const value = proposed(handle);
        fs.writeFileSync(path.join(journal, "anchor-days", value.civilDate + ".claim.json"), JSON.stringify(value), { flag: "wx", mode: 0o600 });
        expect(() => bindPilotTestAnchorSubclaim(handle)).toThrow(/PHASE_INVALID|MANAGED_STATE_CHANGED/);
      });
    });
    it.each(["extra", "mode", "association"])("rejects %s subclaim input before writing", async kind => {
      const handle = await owner();
      await cycle(handle, async ({ recordProgress }) => {
        await prefix(recordProgress); preparePilotTestObservedAnchorDirectory(handle); const value = proposed(handle);
        if (kind === "extra") value.foreign = true;
        else if (kind === "mode") value.mode = "PRODUCTION";
        else value.dayOwnership = { ...value.dayOwnership, canonicalClaimSha256: "0".repeat(64) };
        expect(() => createPilotTestObservedAnchorSubclaim(handle, value)).toThrow(/DATA_REQUIRED|ANCHOR_OPERATION_INVALID/);
        expect(fs.existsSync(path.join(journal, "anchor-days", value.civilDate + ".claim.json"))).toBe(false);
      });
    });
    it.each(["foreign-write", "fsync"])("burns the original day on %s during exact subclaim persistence", async kind => {
      const handle = await owner();
      await cycle(handle, async ({ recordProgress }) => {
        await prefix(recordProgress); preparePilotTestObservedAnchorDirectory(handle); const value = proposed(handle), original = fs.fsyncSync;
        vi.spyOn(fs, "fsyncSync").mockImplementation(fd => {
          if (fs.fstatSync(fd).isFile()) {
            if (kind === "fsync") throw Error("TEST anchor subclaim fsync");
            fs.writeFileSync(path.join(root, "foreign-during-anchor"), "foreign", { mode: 0o600 });
          }
          return original(fd);
        });
        expect(() => createPilotTestObservedAnchorSubclaim(handle, value)).toThrow(/MANAGED_STATE_CHANGED|TEST anchor subclaim fsync/);
        vi.restoreAllMocks();
        expect(fs.existsSync(path.join(journal, "anchor-days", value.civilDate + ".claim.json"))).toBe(true);
        expect(() => createPilotTestObservedAnchorSubclaim(handle, value)).toThrow(/LIVE_OWNERSHIP_REQUIRED/);
        expect(() => claimPilotTestDay({ config, qualification: {}, route: "DAILY" })).toThrow();
      });
      expect(readPilotDayState(config).newDayAllowed).toBe(false);
    });
  });
});
