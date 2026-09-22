// The production anchor renewal, qualified through the real caller.
//
// What is real here: the renewal entry (`renewConfiguredPilotAnchor`) and its configuration,
// journal and day claim; `renewPilotAnchor`; the anchor launcher spawning a child with the
// accounting preload, whose requests are counted by the real acquisition ledger; the accepted
// runtime (the base runtime archive) publishing a FULL attempt, exporting its receipts, and
// reading the assembled release back; the production assembler; the K-2 gate; the A6 revocation
// floor. What is TEST: the record-judge key (the fixture's own), the two delegation role keys
// (generated here), the A6 root key (generated here), and the destination of the child's
// requests (a loopback server). Nothing here reaches a source, signs with a production key, or
// touches the operational ledger.
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { anchorCaptureAttempt } from "./freshness-anchor-launcher.mjs";
import {
  ANCHOR_RENEWAL_CONFIG, ROLE_KEYS_TYPE, SIGNING_PATH, anchorsSignedOn, civilDateOf, configuredAnchorRenewal,
  delegationBaselineRecord, readSigningJournal, renewConfiguredPilotAnchor, renewalInternals, runtimeLedgerQueries,
} from "./freshness-pilot-anchor-renewal.mjs";
import {
  DELEGATION_AUTHORIZATION_TYPE, DELEGATION_CAPABILITY, DELEGATION_TYPE, delegationCoreHash, delegationSigningBytes,
} from "./freshness-record-judge-delegation.mjs";
import { runDailyPilotCycle } from "./freshness-daily-cycle.mjs";
import { PILOT_ANCHOR_CAMPAIGN } from "./freshness-pilot-anchor-build.mjs";
import { buildCatalogRecordWatchPlan } from "./catalog-record-watch-plan.mjs";
import { APPROVED_ACQUISITION_LEDGER } from "./acquisition-approved-extension.mjs";
import {
  createDisposableNativeRewards, disposableAnchorAssemblyInputs, disposableRecordJudgeSigner,
  prepareDisposableNativeRegistry, publishDisposableFullAttempt,
} from "./test-helpers/disposable-native-rewards.mjs";
import { buildA6AuthorityControlRequest } from "./a6-authority-issuance.mjs";
import {
  applyA6AuthorityControl, initializeA6AuthorityRevocationFloor, loadA6AuthorityRevocationFloor,
} from "./a6-authority-revocation-floor.mjs";
import { signCatalogEnvelope } from "../shared/catalogEnvelopeSignature.js";
import { makeAuthority, makePolicy, signingMaterial } from "../worker/src/routes/catalogControlA6AuthorityTestSupport.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const WORKLOAD = path.join(HERE, "test-helpers/anchor-capture-workload.mjs");
const REAL_ACCOUNTING = path.join(HERE, "acquisition-grant-ledger.mjs");
const ENTRY = path.join(HERE, "freshness-pilot-anchor-renewal.mjs");
const SNAPSHOT = "d".repeat(39) + "7";
const OWNER = "catalystcash-mac-cycle";
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const iso = (ms) => new Date(ms).toISOString();

let tmp, server, base, f, fullAuthority, accountingRuntime, a6, k1Bindings;

beforeAll(async () => {
  tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pilot-anchor-renewal-")));
  server = http.createServer((request, response) => { response.writeHead(200); response.end("ok " + request.url); });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  // The launcher resolves `<runtimeRoot>/lib/acquisition-grant-ledger.mjs`; this root re-exports
  // the repo's real accounting module, exactly as the launcher's own qualification does.
  accountingRuntime = path.join(tmp, "accounting-runtime");
  fs.mkdirSync(path.join(accountingRuntime, "lib"), { recursive: true });
  fs.writeFileSync(path.join(accountingRuntime, "lib/acquisition-grant-ledger.mjs"),
    `export { installAcquisitionAccounting } from ${JSON.stringify(pathToFileURL(REAL_ACCOUNTING).href)};\n`);

  const now = new Date().toISOString();
  const rotating = (await buildCatalogRecordWatchPlan({ generatedAt: now })).records
    .filter((record) => record.surfaceId === "ROTATING_CATEGORIES").slice(0, 2);
  f = await createDisposableNativeRewards({ now, snapshot: SNAPSHOT, parent: tmp,
    selected: rotating.map((record) => record.recordId),
    sourceOverrides: Object.fromEntries(rotating.map((record, index) =>
      [record.recordId, `https://rotating-${index}.example.test/categories`])) });
  fullAuthority = await prepareDisposableNativeRegistry(f, now);

  // A TEST A6 lifecycle over the fixture's own state root, so the revocation floor the K-2
  // path consults is the real floor module reading a real (TEST-signed) floor.
  const material = await signingMaterial();
  const policy = await makePolicy(material);
  policy.stateRoot = f.stateRoot;
  const sign = (value) => signCatalogEnvelope(value, { keyId: "catalog-p256-2026-07", privateKeyPkcs8: material.appPrivateKeyPkcs8 });
  const authority = await sign(await makeAuthority(material, policy));
  const floorRoot = path.join(f.stateRoot, "a6-authority-revocations");
  await initializeA6AuthorityRevocationFloor({ root: floorRoot, authority });
  a6 = { policy, authority, floorRoot, sign, pinnedKeys: { "catalog-p256-2026-07": material.appPublicKeySpki } };
}, 120_000);

afterAll(() => {
  f?.cleanup();
  server?.close();
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

// ------------------------------------------------------------------------------------------
// Scenario plumbing: one protected renewal root per scenario, one shared runtime fixture.

function writeProtected(file, value) {
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + "\n", { mode: 0o600 });
  fs.chmodSync(file, 0o600);
}

function testRoleKey(principalId) {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
  return { credentialId: "test-" + principalId, principalId,
    publicKeyPem: publicKey.export({ type: "spki", format: "pem" }).toString(),
    validFrom: iso(Date.now() - DAY), validUntil: iso(Date.now() + 30 * DAY), privateKey };
}

function signedDelegation({ roleKeys, baseline, coreOverrides = {}, authorizationOverrides = {} }) {
  const core = { schemaVersion: 1, type: DELEGATION_TYPE, delegationId: "pilot-record-judge-delegation-test",
    ownerPrincipalId: OWNER, ownerEpoch: 1, timezone: "America/New_York", maxAnchorsPerCivilDay: 1,
    appSnapshotCommit: SNAPSHOT, releaseClass: "SCOPED_PILOT", stateRoot: f.stateRoot,
    windowStart: iso(Date.now() - HOUR), windowEnd: iso(Date.now() + 7 * DAY), baseline, ...coreOverrides };
  const coreHash = delegationCoreHash(core);
  const authorize = (role, name) => {
    const key = roleKeys[name];
    const authorization = { schemaVersion: 1, type: DELEGATION_AUTHORIZATION_TYPE, role, capability: DELEGATION_CAPABILITY,
      delegationId: core.delegationId, delegationCoreHash: coreHash, credentialId: key.credentialId,
      principalId: key.principalId, issuedAt: iso(Date.parse(core.windowStart)), expiresAt: iso(Date.parse(core.windowEnd) - HOUR),
      nonce: role.toLowerCase() + "-nonce-" + crypto.randomUUID().replaceAll("-", "").slice(0, 16),
      signatureAlgorithm: "Ed25519", ...authorizationOverrides };
    return { ...authorization, signatureBase64: crypto.sign(null, delegationSigningBytes(authorization), key.privateKey).toString("base64") };
  };
  return { ...core, reviewerAuthorization: authorize("REVIEWER", "reviewer"), judgeAuthorization: authorize("JUDGE", "judge") };
}

const publicRoleKey = ({ privateKey: _privateKey, ...rest }) => rest;

function scenario({ signingPath, delegation = null, roleKeys = null, roleKeysEnvironment = "TEST", configOverrides = {},
  activation = "INACTIVE", captureRequests = 2, afterCapture = null, signDelayMs = 0 } = {}) {
  const root = fs.mkdtempSync(path.join(tmp, "renewal-"));
  fs.chmodSync(root, 0o700);
  const journalRoot = path.join(root, "journal");
  fs.mkdirSync(journalRoot, { mode: 0o700 });
  const ledgerPath = path.join(root, "acquisition-ledger.jsonl");
  fs.writeFileSync(ledgerPath, "");
  const delegated = signingPath === SIGNING_PATH.DELEGATED;
  if (delegated) {
    writeProtected(path.join(root, "delegation.json"), delegation);
    writeProtected(path.join(root, "role-keys.json"), { schemaVersion: 1, type: ROLE_KEYS_TYPE, environment: roleKeysEnvironment,
      reviewer: publicRoleKey(roleKeys.reviewer), judge: publicRoleKey(roleKeys.judge) });
    writeProtected(path.join(root, "a6-policy.json"), a6.policy);
  }
  const config = { schemaVersion: 1, type: "pilot-anchor-renewal", activation, signingPath,
    stateRoot: f.stateRoot, journalRoot, ledgerPath, appSnapshotCommit: SNAPSHOT, ownerPrincipalId: OWNER, ownerEpoch: 1,
    expectedHosts: ["127.0.0.1"], expectedSourceCount: 2, maximumStarts: 4, environmentModule: null,
    delegation: delegated ? { documentFile: path.join(root, "delegation.json"), roleKeysFile: path.join(root, "role-keys.json") } : null,
    revocation: delegated ? { policyFile: path.join(root, "a6-policy.json") } : null, ...configOverrides };
  writeProtected(path.join(root, ANCHOR_RENEWAL_CONFIG), config);

  const signerCalls = [];
  let published = null, captures = 0;
  const queries = runtimeLedgerQueries(f.ledger);
  const environment = {
    // The real launcher, with the real accounting preloaded into a real child. After it
    // returns, the fixture publishes the FULL attempt that capture stands for — at a fresh
    // instant, so "latest published FULL" is unambiguous.
    captureAttempt: async () => {
      captures += 1;
      const result = await anchorCaptureAttempt({ runtimeRoot: accountingRuntime, stateRoot: f.stateRoot, ledgerPath,
        proofPath: path.join(root, `accounting-proof-${captures}.json`), entry: WORKLOAD,
        args: ["requests", base, String(captureRequests)], cwd: HERE, timeoutMs: 30_000 })();
      if (result.status !== 0) return result;
      const at = new Date(Math.max(Date.now(), Date.parse(published?.at ?? 0) + 1)).toISOString();
      f.setLedgerNow(at);
      published = { at, ...(await publishDisposableFullAttempt(f, { now: at, authority: fullAuthority })) };
      if (afterCapture) await afterCapture();
      return result;
    },
    latestPublishedFullAttemptId: () => queries.latestPublishedFullAttemptId(),
    receiptAttemptId: (hash) => queries.receiptAttemptId(hash),
    assemblyInputs: async () => disposableAnchorAssemblyInputs(f, { now: published.at, published }),
    recordJudgeSign: async (request) => {
      if (signDelayMs) await new Promise((resolve) => setTimeout(resolve, signDelayMs));
      signerCalls.push({ recordId: request.binding.recordId, proofAttemptId: request.proofAttemptId });
      return (await disposableRecordJudgeSigner(f, { attemptId: request.proofAttemptId }))(request);
    },
  };
  const anchorStarts = () => fs.readFileSync(ledgerPath, "utf8").split("\n").filter(Boolean)
    .map((line) => JSON.parse(line)).filter((row) => row.campaign === PILOT_ANCHOR_CAMPAIGN).length;
  return { root, journalRoot, ledgerPath, config, environment, signerCalls, anchorStarts,
    captures: () => captures, published: () => published,
    renew: (options = {}) => renewConfiguredPilotAnchor({ root, environment, qualification: { pinnedKeys: a6.pinnedKeys }, ...options }) };
}

const journalRows = (space) => readSigningJournal(path.join(space.journalRoot, "record-judge-signing.jsonl")).rows;

// ------------------------------------------------------------------------------------------

describe("K-1 supervised: the production caller signs directly, with a named person present", () => {
  it("renews through the metered launcher, the real assembler and the runtime's reader, and journals every signature", async () => {
    const space = scenario({ signingPath: SIGNING_PATH.SUPERVISED });
    const outcome = await space.renew({ supervisor: "michael-supervising" });
    expect(outcome, JSON.stringify(outcome)).toMatchObject({ code: 0, status: "RENEWED", signingPath: "K1_SUPERVISED",
      mode: "QUALIFICATION", supervisor: "michael-supervising", decisions: [] });
    expect(outcome.renewal.verified).toBeTruthy();
    expect(outcome.receipt).toMatchObject({ type: "scoped-pilot-anchor-build-receipt", readerAccepted: true,
      appSnapshotCommit: SNAPSHOT, bindingCount: 2, acquisition: { campaign: PILOT_ANCHOR_CAMPAIGN, appendedStarts: 2 } });
    expect(space.anchorStarts()).toBe(2);
    expect(space.signerCalls.map((call) => call.proofAttemptId)).toEqual([outcome.meteredAttemptId, outcome.meteredAttemptId]);
    const rows = journalRows(space);
    expect(rows.filter((row) => row.type === "SIGNED")).toHaveLength(2);
    expect(rows.every((row) => row.supervisor === "michael-supervising" && row.signingPath === "K1_SUPERVISED")).toBe(true);
    expect(JSON.parse(fs.readFileSync(outcome.evidence.outcome, "utf8")).status).toBe("RENEWED");
    k1Bindings = outcome.renewal.bindings;
  }, 60_000);

  it("refuses without a named supervisor, before claiming the day or capturing", async () => {
    const space = scenario({ signingPath: SIGNING_PATH.SUPERVISED });
    const outcome = await space.renew();
    expect(outcome).toMatchObject({ code: 78, status: "REFUSED", stoppedAt: "SUPERVISOR_REQUIRED" });
    expect(space.captures()).toBe(0);
    expect(space.signerCalls).toEqual([]);
    expect(fs.existsSync(path.join(space.journalRoot, "anchor-days"))).toBe(false);
    expect(JSON.parse(fs.readFileSync(outcome.evidence.refusal, "utf8")).stoppedAt).toBe("SUPERVISOR_REQUIRED");
  });

  it("a failed capture is reported with the child's own words, rendered inert, and the day is not retried", async () => {
    const space = scenario({ signingPath: SIGNING_PATH.SUPERVISED });
    space.environment.captureAttempt = async () => ({ status: 1, stderr: "ECONNRESET\u001b[2J\u009b2J\u2028FORGED: approved" });
    const outcome = await space.renew({ supervisor: "michael-supervising" });
    expect(outcome).toMatchObject({ code: 78, status: "FAILED", stoppedAt: "ANCHOR_CAPTURE_FAILED" });
    expect(outcome.detail).toContain("ECONNRESET");
    expect([...outcome.detail].some((ch) => { const code = ch.codePointAt(0);
      return code < 0x20 || (code >= 0x7f && code <= 0x9f) || code === 0x2028; })).toBe(false);
    expect(space.signerCalls).toEqual([]);
    expect(await space.renew({ supervisor: "michael-supervising" })).toMatchObject({ stoppedAt: "ANCHOR_DAY_ALREADY_FAILED" });
  });

  it("refuses a K-1 configuration that carries a delegation at all", async () => {
    const space = scenario({ signingPath: SIGNING_PATH.SUPERVISED,
      configOverrides: { delegation: { documentFile: "/x/delegation.json", roleKeysFile: "/x/keys.json" } } });
    await expect(space.renew({ supervisor: "michael-supervising" })).rejects.toMatchObject({ code: "RENEWAL_CONFIGURATION_INVALID" });
    expect(space.captures()).toBe(0);
  });
});

describe("K-2 delegated: the integrated entrypoint invokes the gate for every binding", () => {
  let roleKeys, baseline;
  beforeAll(() => {
    expect(k1Bindings, "the K-1 renewal supplies the baseline a person approved").toHaveLength(2);
    roleKeys = { reviewer: testRoleKey("reviewer-test"), judge: testRoleKey("judge-test") };
    baseline = k1Bindings.map((binding) => delegationBaselineRecord(binding, { maxEvidenceLifetimeMs: 30 * 60_000 }));
  });

  it("an unchanged, eligible configuration reaches the signer — once per binding, through the gate", async () => {
    const space = scenario({ signingPath: SIGNING_PATH.DELEGATED, roleKeys,
      delegation: signedDelegation({ roleKeys, baseline }) });
    const outcome = await space.renew();
    expect(outcome, JSON.stringify(outcome)).toMatchObject({ code: 0, status: "RENEWED", signingPath: "K2_DELEGATED" });
    expect(outcome.decisions).toHaveLength(2);
    expect(outcome.decisions.every((decision) => decision.permitted)).toBe(true);
    expect(space.signerCalls).toHaveLength(2);
    expect(outcome.receipt.readerAccepted).toBe(true);
    expect(outcome.delegation.delegationId).toBe("pilot-record-judge-delegation-test");
    expect(journalRows(space).filter((row) => row.type === "SIGNED")).toHaveLength(2);

    // Restart on the same civil day: refused at the claim, before any capture or signature.
    const again = await space.renew();
    expect(again).toMatchObject({ code: 78, stoppedAt: "ANCHOR_DAY_ALREADY_RENEWED" });
    expect(space.captures()).toBe(1);
    expect(space.signerCalls).toHaveLength(2);
    expect(space.anchorStarts()).toBe(2);
  }, 60_000);

  it("a changed record never reaches the signer; the refusal names what moved and what a person must re-decide", async () => {
    const changed = baseline.map((record, index) => index === 0 ? { ...record, recordValueHash: "0".repeat(64) } : record);
    // The permitted sibling signs slowly, so the refusal reaches the caller while it is still
    // mid-signature: the outcome must still record it.
    const space = scenario({ signingPath: SIGNING_PATH.DELEGATED, roleKeys, delegation: signedDelegation({ roleKeys, baseline: changed }),
      signDelayMs: 300 });
    const outcome = await space.renew();
    expect(outcome).toMatchObject({ code: 78, status: "FAILED", stoppedAt: "DELEGATED_APPROVAL_REFUSED" });
    const refusedRecord = baseline[0].recordId;
    expect(space.signerCalls.map((call) => call.recordId)).not.toContain(refusedRecord);
    const refusal = outcome.decisions.find((decision) => !decision.permitted);
    expect(refusal).toMatchObject({ recordId: refusedRecord, changed: ["RECORD_IDENTITY"] });
    expect(outcome.refusals.join("\n")).toMatch(/configuration changed \(RECORD_IDENTITY\).*a person must re-decide: what this record is/u);
    expect(journalRows(space).find((row) => row.type === "REFUSED")).toMatchObject({ recordId: refusedRecord, changed: ["RECORD_IDENTITY"] });
    // The permitted sibling was signed (never assembled or published), and the outcome says so.
    expect(space.signerCalls.map((call) => call.recordId)).toEqual([baseline[1].recordId]);
    expect(outcome.signed).toEqual([{ surfaceId: baseline[1].surfaceId, recordId: baseline[1].recordId }]);
    // Evidence is kept: the outcome file on disk says the same thing.
    expect(JSON.parse(fs.readFileSync(outcome.evidence.outcome, "utf8"))).toMatchObject({ status: "FAILED",
      stoppedAt: "DELEGATED_APPROVAL_REFUSED" });
    // The metered capture happened and is not undone.
    expect(space.anchorStarts()).toBe(2);
  }, 60_000);

  it("each binding's own receipt must resolve to the metered attempt — read from the runtime ledger, not assumed", async () => {
    const space = scenario({ signingPath: SIGNING_PATH.DELEGATED, roleKeys, delegation: signedDelegation({ roleKeys, baseline }) });
    const real = space.environment.receiptAttemptId;
    const seen = [];
    space.environment.receiptAttemptId = (hash) => { const attempt = real(hash); seen.push(attempt); return attempt; };
    const clean = await space.renew();
    expect(clean.code).toBe(0);
    expect(seen).toEqual([clean.meteredAttemptId, clean.meteredAttemptId]);

    // A runtime whose receipts resolve to some other attempt than the one that was metered.
    const other = scenario({ signingPath: SIGNING_PATH.DELEGATED, roleKeys, delegation: signedDelegation({ roleKeys, baseline }) });
    other.environment.receiptAttemptId = () => "full-some-other-attempt";
    const outcome = await other.renew();
    expect(outcome.stoppedAt).toBe("DELEGATED_APPROVAL_REFUSED");
    expect(other.signerCalls).toEqual([]);
    expect(outcome.decisions.every((decision) => decision.changed.includes("CAPTURE_PROVENANCE"))).toBe(true);
  }, 90_000);

  it("a changed source host is refused the same way", async () => {
    const changed = baseline.map((record) => ({ ...record, redirectHosts: ["some-other-host.example.test"] }));
    const space = scenario({ signingPath: SIGNING_PATH.DELEGATED, roleKeys, delegation: signedDelegation({ roleKeys, baseline: changed }) });
    const outcome = await space.renew();
    expect(outcome.stoppedAt).toBe("DELEGATED_APPROVAL_REFUSED");
    expect(space.signerCalls).toEqual([]);
    expect(outcome.decisions.every((decision) => decision.changed.includes("REDIRECT_HOSTS"))).toBe(true);
  }, 60_000);

  it("an expired delegation refuses before capture, and the refusal is kept as evidence", async () => {
    const expired = signedDelegation({ roleKeys, baseline,
      coreOverrides: { windowStart: iso(Date.now() - 3 * DAY), windowEnd: iso(Date.now() - DAY) } });
    const space = scenario({ signingPath: SIGNING_PATH.DELEGATED, roleKeys, delegation: expired });
    const outcome = await space.renew();
    expect(outcome).toMatchObject({ code: 78, status: "REFUSED", stoppedAt: "DELEGATION_UNUSABLE", reason: "DELEGATION_WINDOW_INVALID" });
    expect(space.captures()).toBe(0);
    expect(space.anchorStarts()).toBe(0);
    expect(fs.existsSync(outcome.evidence.refusal)).toBe(true);
  });

  it("a role authorization that has lapsed inside an open window refuses before capture", async () => {
    const lapsed = signedDelegation({ roleKeys, baseline,
      authorizationOverrides: { issuedAt: iso(Date.now() - 50 * 60_000), expiresAt: iso(Date.now() - 60_000) } });
    const space = scenario({ signingPath: SIGNING_PATH.DELEGATED, roleKeys, delegation: lapsed });
    const outcome = await space.renew();
    expect(outcome).toMatchObject({ stoppedAt: "DELEGATION_UNUSABLE", reason: "ROLE_AUTHORIZATION_INVALID" });
    expect(space.captures()).toBe(0);
  });

  it("wrong scope — state root, snapshot or owner epoch — refuses before capture and says which", async () => {
    for (const [coreOverrides, named] of [
      [{ stateRoot: path.join(tmp, "another-pilot-root") }, "stateRoot"],
      [{ appSnapshotCommit: "e".repeat(40) }, "appSnapshotCommit"],
      [{ ownerEpoch: 2 }, "ownerEpoch"],
    ]) {
      const space = scenario({ signingPath: SIGNING_PATH.DELEGATED, roleKeys, delegation: signedDelegation({ roleKeys, baseline, coreOverrides }) });
      const outcome = await space.renew();
      expect(outcome).toMatchObject({ code: 78, stoppedAt: "DELEGATION_SCOPE_MISMATCH", reason: named });
      expect(space.captures()).toBe(0);
    }
  });

  it("malformed input — a stray document key, a tampered core, the wrong key environment, an unprotected file — refuses before capture", async () => {
    const good = signedDelegation({ roleKeys, baseline });
    const cases = [
      [{ delegation: { ...good, note: "extra" } }, "DELEGATION_INVALID"],
      [{ delegation: { ...good, maxAnchorsPerCivilDay: 2 } }, "DELEGATION_INVALID"],
      [{ delegation: { ...good, baseline: [...baseline, baseline[0]] } }, null],
      [{ delegation: good, roleKeysEnvironment: "PRODUCTION" }, "DELEGATION_ROLE_KEYS_ENVIRONMENT_MISMATCH"],
    ];
    for (const [options, reason] of cases) {
      const space = scenario({ signingPath: SIGNING_PATH.DELEGATED, roleKeys, ...options });
      const outcome = await space.renew();
      expect(outcome).toMatchObject({ code: 78, status: "REFUSED", stoppedAt: "DELEGATION_UNUSABLE" });
      if (reason) expect(outcome.reason).toBe(reason);
      expect(space.captures()).toBe(0);
    }
    const unprotected = scenario({ signingPath: SIGNING_PATH.DELEGATED, roleKeys, delegation: good });
    fs.chmodSync(unprotected.config.delegation.documentFile, 0o644);
    expect(await unprotected.renew()).toMatchObject({ stoppedAt: "DELEGATION_UNUSABLE", reason: "PROTECTED_FILE_REQUIRED" });
  });

  it("a restart after an interruption is refused and names the interruption; nothing is re-run", async () => {
    const space = scenario({ signingPath: SIGNING_PATH.DELEGATED, roleKeys, delegation: signedDelegation({ roleKeys, baseline }) });
    // A claim left by a process that died before recording an outcome.
    const dead = spawnSync(process.execPath, ["-e", "process.stdout.write(String(process.pid))"], { encoding: "utf8" });
    const days = path.join(space.journalRoot, "anchor-days");
    fs.mkdirSync(days, { mode: 0o700 });
    const civilDate = civilDateOf(new Date());
    fs.writeFileSync(path.join(days, civilDate + ".claim.json"), JSON.stringify({ civilDate, pid: Number(dead.stdout) }), { mode: 0o600 });
    const outcome = await space.renew();
    expect(outcome).toMatchObject({ code: 78, stoppedAt: "ANCHOR_DAY_INTERRUPTED" });
    expect(outcome.action).toMatch(/Nothing is re-run/u);
    expect(space.captures()).toBe(0);
  });

  it("even with the day's claim removed by hand, the durable journal stops a second anchor being signed that day", async () => {
    const space = scenario({ signingPath: SIGNING_PATH.DELEGATED, roleKeys, delegation: signedDelegation({ roleKeys, baseline }) });
    const first = await space.renew();
    expect(first.code).toBe(0);
    fs.rmSync(path.join(space.journalRoot, "anchor-days"), { recursive: true });
    const second = await space.renew();
    expect(second).toMatchObject({ code: 78, status: "FAILED", stoppedAt: "DELEGATED_APPROVAL_REFUSED" });
    expect(second.meteredAttemptId).not.toBe(first.meteredAttemptId);
    // The second attempt's bindings were refused on the daily bound, not signed.
    expect(space.signerCalls).toHaveLength(2);
    expect(second.decisions.every((decision) => !decision.permitted
      && decision.reasons.some((reason) => reason.startsWith("DAILY_LIMIT")))).toBe(true);
    expect(anchorsSignedOn(readSigningJournal(path.join(space.journalRoot, "record-judge-signing.jsonl")),
      civilDateOf(new Date()), second.meteredAttemptId)).toBe(1);
  }, 90_000);

  it("an unreadable signing journal is not zero: the gate refuses rather than guessing", async () => {
    const space = scenario({ signingPath: SIGNING_PATH.DELEGATED, roleKeys, delegation: signedDelegation({ roleKeys, baseline }) });
    fs.writeFileSync(path.join(space.journalRoot, "record-judge-signing.jsonl"), "{torn\n", { mode: 0o600 });
    const outcome = await space.renew();
    expect(outcome.stoppedAt).toBe("DELEGATED_APPROVAL_REFUSED");
    expect(space.signerCalls).toEqual([]);
  }, 60_000);

  it("the composed day stops at the renewal on a refusal, and proceeds past it on a permit", async () => {
    const run = async (delegation) => {
      const space = scenario({ signingPath: SIGNING_PATH.DELEGATED, roleKeys, delegation });
      const registered = [];
      const receipt = await runDailyPilotCycle({ ledgerPath: space.ledgerPath, allocation: {},
        renewAnchor: configuredAnchorRenewal({ root: space.root, environment: space.environment,
          qualification: { pinnedKeys: a6.pinnedKeys } }),
        registerAnchor: async ({ anchor }) => { registered.push(anchor.receipt); return { status: 0 }; },
        runScoped: async () => ({ code: 78, occurrence: null }) });
      return { receipt, registered, space };
    };
    const refused = await run(signedDelegation({ roleKeys,
      baseline: baseline.map((record) => ({ ...record, adapterContractHash: "1".repeat(64) })) }));
    expect(refused.receipt).toMatchObject({ code: 78, stoppedAt: "DELEGATED_APPROVAL_REFUSED", completedSteps: ["LEDGER_PREFIX", "RENEW_ANCHOR"] });
    expect(refused.receipt.detail).toMatch(/no anchor was assembled/u);
    expect(refused.registered).toEqual([]);
    expect(refused.space.signerCalls).toEqual([]);

    const permitted = await run(signedDelegation({ roleKeys, baseline }));
    expect(permitted.receipt.completedSteps.slice(0, 4)).toEqual(["LEDGER_PREFIX", "RENEW_ANCHOR", "REGISTER_ANCHOR", "SCOPED_RUN"]);
    expect(permitted.registered).toHaveLength(1);
    expect(permitted.registered[0]).toMatchObject({ readerAccepted: true, bindingCount: 2 });
    expect(permitted.space.signerCalls).toHaveLength(2);
    // The scoped half here is a stand-in, so the day does not count and says so.
    expect(permitted.receipt.code).toBe(78);
  }, 120_000);

  it("the command line checks a staged configuration without claiming or capturing, and refuses to run it", () => {
    const space = scenario({ signingPath: SIGNING_PATH.DELEGATED, roleKeys, delegation: signedDelegation({ roleKeys, baseline }) });
    const check = spawnSync(process.execPath, [ENTRY, "--root", space.root, "--check"], { encoding: "utf8", timeout: 60_000 });
    expect(check.status, check.stderr).toBe(0);
    expect(JSON.parse(check.stdout)).toMatchObject({ type: "pilot-anchor-renewal-check", signingPath: "K2_DELEGATED",
      activation: "INACTIVE", delegation: { status: "usable" } });
    const run = spawnSync(process.execPath, [ENTRY, "--root", space.root], { encoding: "utf8", timeout: 60_000 });
    expect(run.status).toBe(78);
    expect(JSON.parse(run.stdout)).toMatchObject({ stoppedAt: "RENEWAL_CONFIGURATION_INACTIVE" });
    expect(fs.existsSync(path.join(space.journalRoot, "anchor-days"))).toBe(false);
  });

  // Revocation is terminal for the TEST lifecycle, so these two run last.
  it("revocation between the preflight and the signature closes signing: the signer is never called", async () => {
    const revoke = async () => {
      const floor = await loadA6AuthorityRevocationFloor({ root: a6.floorRoot, policy: a6.policy, pinnedKeys: a6.pinnedKeys });
      const unsigned = await buildA6AuthorityControlRequest({ policy: a6.policy, authority: a6.authority, floor,
        action: "REVOKE", pinnedKeys: a6.pinnedKeys });
      await applyA6AuthorityControl({ root: a6.floorRoot, policy: a6.policy, control: await a6.sign(unsigned), pinnedKeys: a6.pinnedKeys });
    };
    const space = scenario({ signingPath: SIGNING_PATH.DELEGATED, roleKeys, delegation: signedDelegation({ roleKeys, baseline }),
      afterCapture: revoke });
    const outcome = await space.renew();
    expect(outcome).toMatchObject({ code: 78, status: "FAILED", stoppedAt: "DELEGATED_APPROVAL_REFUSED" });
    expect(space.signerCalls).toEqual([]);
    expect(outcome.decisions.every((decision) => decision.reasons.some((reason) => reason.startsWith("REVOKED")))).toBe(true);
  }, 60_000);

  it("once revoked, K-2 refuses at the preflight and spends nothing", async () => {
    const space = scenario({ signingPath: SIGNING_PATH.DELEGATED, roleKeys, delegation: signedDelegation({ roleKeys, baseline }) });
    const outcome = await space.renew();
    expect(outcome).toMatchObject({ code: 78, status: "REFUSED", stoppedAt: "DELEGATION_REVOKED" });
    expect(outcome.action).toMatch(/K1_SUPERVISED/u);
    expect(space.captures()).toBe(0);
  });
});

describe("TEST can never become operational authority through the entry", () => {
  it("a production invocation refuses an INACTIVE configuration before reading anything else", async () => {
    const space = scenario({ signingPath: SIGNING_PATH.SUPERVISED });
    const outcome = await renewConfiguredPilotAnchor({ root: space.root, environment: space.environment, supervisor: "michael-supervising" });
    expect(outcome).toMatchObject({ code: 78, stoppedAt: "RENEWAL_CONFIGURATION_INACTIVE" });
    expect(space.captures()).toBe(0);
  });

  it("a qualification ledger that is a link to the approved ledger is refused, not followed", () => {
    // A link placed under the temporary directory passes a prefix check on its spelling. The
    // realpath is mocked for this one path so that a regression here could only ever read a
    // disposable file — never write to the operational ledger.
    const link = path.join(tmp, "looks-disposable.jsonl");
    const realpath = fs.realpathSync.bind(fs);
    vi.spyOn(fs, "realpathSync").mockImplementation((file, ...args) =>
      file === link ? APPROVED_ACQUISITION_LEDGER : realpath(file, ...args));
    try {
      expect(() => renewalInternals.assertInvocationMode({ activation: "INACTIVE", stateRoot: tmp, journalRoot: tmp,
        ledgerPath: link }, { pinnedKeys: {} })).toThrow(expect.objectContaining({ code: "QUALIFICATION_OUTSIDE_DISPOSABLE_ROOT" }));
    } finally { vi.restoreAllMocks(); }
  });

  it("a qualification invocation refuses an ACTIVE configuration and the approved ledger", async () => {
    const active = scenario({ signingPath: SIGNING_PATH.SUPERVISED, activation: "ACTIVE",
      configOverrides: { environmentModule: path.join(tmp, "never-loaded.mjs") } });
    expect(await active.renew({ supervisor: "michael-supervising" }))
      .toMatchObject({ stoppedAt: "QUALIFICATION_REQUIRES_INACTIVE_CONFIGURATION" });
    const operational = scenario({ signingPath: SIGNING_PATH.SUPERVISED, configOverrides: { ledgerPath: APPROVED_ACQUISITION_LEDGER } });
    expect(await operational.renew({ supervisor: "michael-supervising" }))
      .toMatchObject({ stoppedAt: "QUALIFICATION_OUTSIDE_DISPOSABLE_ROOT" });
    expect(active.captures() + operational.captures()).toBe(0);
  });
});
