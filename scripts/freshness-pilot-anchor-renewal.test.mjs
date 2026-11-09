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
  ANCHOR_RENEWAL_CONFIG, RENEWAL_JOURNAL_DIRECTORY, ROLE_KEYS_TYPE, SIGNING_PATH, anchorsSignedOn, civilDateOf, configuredAnchorRenewal,
  readOriginalSigningJournalWriterReceipt, PINNED_PRODUCTION_DELEGATION_ROLE_KEYS, delegationBaselineRecord, readAnchorRenewalConfiguration, readSigningJournal, renewConfiguredPilotAnchor, renewalInternals, runtimeLedgerQueries,
} from "./freshness-pilot-anchor-renewal.mjs";
import {
  DELEGATION_AUTHORIZATION_TYPE, DELEGATION_CAPABILITY, DELEGATION_TYPE, delegationCoreHash, delegationSigningBytes,
} from "./freshness-record-judge-delegation.mjs";
import { runDailyPilotCycle } from "./freshness-daily-cycle.mjs";
import { runRecordedPilotDay } from "./freshness-pilot-day-state.mjs";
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

let tmp, server, base, f, fullAuthority, accountingRuntime, material, k1Bindings;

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
  material = await signingMaterial();
}, 120_000);

afterAll(() => {
  f?.cleanup();
  server?.close();
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

// ------------------------------------------------------------------------------------------
// Scenario plumbing. One runtime fixture is shared (it is the expensive part); every scenario
// has its OWN pilot state root — its own renewal journal and its own TEST A6 floor — so a
// revocation or a claim in one scenario cannot leak into another.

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

function signedDelegation({ roleKeys, baseline, stateRoot, coreOverrides = {}, authorizationOverrides = {} }) {
  const core = { schemaVersion: 1, type: DELEGATION_TYPE, delegationId: "pilot-record-judge-delegation-test",
    ownerPrincipalId: OWNER, ownerEpoch: 1, timezone: "America/New_York", maxAnchorsPerCivilDay: 1,
    appSnapshotCommit: SNAPSHOT, releaseClass: "SCOPED_PILOT", stateRoot,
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

/** A pilot state root with its own TEST A6 lifecycle, as the K-2 revocation source reads it. */
async function pilotStateRoot() {
  const stateRoot = fs.mkdtempSync(path.join(tmp, "pilot-state-"));
  fs.chmodSync(stateRoot, 0o700);
  const policy = await makePolicy(material);
  policy.stateRoot = stateRoot;
  const sign = (value) => signCatalogEnvelope(value, { keyId: "catalog-p256-2026-07-30", privateKeyPkcs8: material.appPrivateKeyPkcs8 });
  const authority = await sign(await makeAuthority(material, policy));
  const floorRoot = path.join(stateRoot, "a6-authority-revocations");
  await initializeA6AuthorityRevocationFloor({ root: floorRoot, authority });
  const pinnedKeys = { "catalog-p256-2026-07-30": material.appPublicKeySpki };
  const revoke = async () => {
    const floor = await loadA6AuthorityRevocationFloor({ root: floorRoot, policy, pinnedKeys });
    const unsigned = await buildA6AuthorityControlRequest({ policy, authority, floor, action: "REVOKE", pinnedKeys });
    await applyA6AuthorityControl({ root: floorRoot, policy, control: await sign(unsigned), pinnedKeys });
  };
  return { stateRoot, policy, pinnedKeys, revoke };
}

/**
 * `delegation` is a document or a function of the scenario's state root. `pilot` shares another
 * scenario's state root (two configurations over one pilot, the review's M2 shape).
 */
async function scenario({ signingPath, delegation = null, roleKeys = null, roleKeysEnvironment = "TEST", configOverrides = {},
  activation = "INACTIVE", captureRequests = 2, afterCapture = null, signDelayMs = 0, pilot = null, publishes = 1 } = {}) {
  const state = pilot ?? await pilotStateRoot();
  const root = fs.mkdtempSync(path.join(tmp, "renewal-"));
  fs.chmodSync(root, 0o700);
  const ledgerPath = path.join(root, "acquisition-ledger.jsonl");
  fs.writeFileSync(ledgerPath, "", { mode: 0o600 });
  const delegated = signingPath === SIGNING_PATH.DELEGATED;
  if (delegated) {
    writeProtected(path.join(root, "delegation.json"), typeof delegation === "function" ? delegation(state.stateRoot) : delegation);
    writeProtected(path.join(root, "role-keys.json"), { schemaVersion: 1, type: ROLE_KEYS_TYPE, environment: roleKeysEnvironment,
      reviewer: publicRoleKey(roleKeys.reviewer), judge: publicRoleKey(roleKeys.judge) });
    writeProtected(path.join(root, "a6-policy.json"), state.policy);
  }
  const config = { schemaVersion: 1, type: "pilot-anchor-renewal", activation, signingPath,
    stateRoot: state.stateRoot, ledgerPath, appSnapshotCommit: SNAPSHOT, ownerPrincipalId: OWNER, ownerEpoch: 1,
    expectedHosts: ["127.0.0.1"], expectedSourceCount: 2, maximumStarts: 4, environmentModule: null, environmentModuleSha256: null,
    delegation: delegated ? { documentFile: path.join(root, "delegation.json"), roleKeysFile: path.join(root, "role-keys.json") } : null,
    revocation: delegated ? { policyFile: path.join(root, "a6-policy.json") } : null, ...configOverrides };
  writeProtected(path.join(root, ANCHOR_RENEWAL_CONFIG), config);

  const signerCalls = [];
  let published = null, captures = 0;
  const queries = runtimeLedgerQueries(f.ledger);
  const environment = {
    // The real launcher, with the real accounting preloaded into a real child. After it
    // returns, the fixture publishes the FULL attempt(s) that capture stands for — at fresh
    // instants, so "latest published FULL" is unambiguous. The fixture's runtime state root is
    // shared infrastructure; the pilot state root the renewal governs is the scenario's own.
    captureAttempt: async () => {
      captures += 1;
      const result = await anchorCaptureAttempt({ runtimeRoot: accountingRuntime, stateRoot: f.stateRoot, ledgerPath,
        proofPath: path.join(root, `accounting-proof-${captures}.json`), entry: WORKLOAD,
        args: ["requests", base, String(captureRequests)], cwd: HERE, timeoutMs: 30_000, maximumStarts: config.maximumStarts })();
      if (result.status !== 0) return result;
      for (let index = 0; index < publishes; index += 1) {
        const at = new Date(Math.max(Date.now(), Date.parse(published?.at ?? 0) + 1)).toISOString();
        f.setLedgerNow(at);
        published = { at, ...(await publishDisposableFullAttempt(f, { now: at, authority: fullAuthority, retrievalStaggerMs: 7 })) };
      }
      if (afterCapture) await afterCapture(state);
      return result;
    },
    latestPublishedFullAttemptId: () => queries.latestPublishedFullAttemptId(),
    publishedFullAttemptsSince: (instant) => queries.publishedFullAttemptsSince(instant),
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
  const journal = path.join(state.stateRoot, RENEWAL_JOURNAL_DIRECTORY);
  return { root, state, journal, ledgerPath, config, environment, signerCalls, anchorStarts,
    captures: () => captures, published: () => published,
    renew: (options = {}) => renewConfiguredPilotAnchor({ root, environment, qualification: { pinnedKeys: state.pinnedKeys }, ...options }) };
}

const journalRows = (space) => readSigningJournal(path.join(space.journal, "record-judge-signing.jsonl")).rows;

// ------------------------------------------------------------------------------------------

describe("K-1 supervised: the production caller signs directly, with a named person present", () => {
  it("renews through the metered launcher, the real assembler and the runtime's reader, and journals every signature", async () => {
    const space = await scenario({ signingPath: SIGNING_PATH.SUPERVISED });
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
    // Each binding carries its own receipt's retrieval instant — the fixture staggers them, as a
    // real FULL attempt does — which is the only observation time the reader accepts.
    expect(new Set(outcome.renewal.bindings.map((binding) => binding.observedAt)).size).toBe(2);
    k1Bindings = outcome.renewal.bindings;
  }, 60_000);

  it("retains a caller-owned unobserved day after real renewal so daily progress can continue", async () => {
    const space = await scenario({ signingPath: SIGNING_PATH.SUPERVISED });
    const config = readAnchorRenewalConfiguration(space.root);
    let progressed = false;
    const result = await runRecordedPilotDay({ config, qualification: { pinnedKeys: space.state.pinnedKeys },
      execute: async ({ dayOwnership, recordProgress }) => {
        await recordProgress({ step: "LEDGER_PREFIX", evidence: {
          ledgerPrefixSha256: crypto.createHash("sha256").update(fs.readFileSync(space.ledgerPath)).digest("hex") } });
        const renewal = await space.renew({ supervisor: "TEST-daily-owner", dayOwnership });
        expect(renewal.code, JSON.stringify(renewal)).toBe(0);
        await recordProgress({ step: "RENEW_ANCHOR", evidence: { anchorReceipt: renewal.receipt } });
        progressed = true;
        return { schemaVersion: 1, type: "scoped-pilot-daily-cycle-receipt", code: 78, counted: false,
          completedSteps: ["LEDGER_PREFIX", "RENEW_ANCHOR"], stoppedAt: "TEST_AFTER_RENEWAL_PROGRESS" };
      } });
    expect(progressed).toBe(true);
    expect(result).toMatchObject({ code: 78, counted: false, stoppedAt: "TEST_AFTER_RENEWAL_PROGRESS",
      completedSteps: ["LEDGER_PREFIX", "RENEW_ANCHOR"] });
    expect(space.signerCalls).toHaveLength(2);
  }, 60_000);

  it("refuses without a named supervisor, before claiming the day or capturing", async () => {
    const space = await scenario({ signingPath: SIGNING_PATH.SUPERVISED });
    const outcome = await space.renew();
    expect(outcome).toMatchObject({ code: 78, status: "REFUSED", stoppedAt: "SUPERVISOR_REQUIRED" });
    expect(space.captures()).toBe(0);
    expect(space.signerCalls).toEqual([]);
    expect(fs.existsSync(path.join(space.journal, "anchor-days"))).toBe(false);
    expect(JSON.parse(fs.readFileSync(outcome.evidence.refusal, "utf8")).stoppedAt).toBe("SUPERVISOR_REQUIRED");
  });

  it("a failed capture is reported with the child's own words, rendered inert, and the day is not retried", async () => {
    const space = await scenario({ signingPath: SIGNING_PATH.SUPERVISED });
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
    const space = await scenario({ signingPath: SIGNING_PATH.SUPERVISED,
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
  // A delegation document for whichever pilot state root the scenario creates.
  const delegate = (options = {}) => (stateRoot) => signedDelegation({ roleKeys, baseline, stateRoot, ...options });

  it("an unchanged, eligible configuration reaches the signer — once per binding, through the gate", async () => {
    const space = await scenario({ signingPath: SIGNING_PATH.DELEGATED, roleKeys,
      delegation: delegate() });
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
    const space = await scenario({ signingPath: SIGNING_PATH.DELEGATED, roleKeys, delegation: delegate({ baseline: changed }),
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
    const space = await scenario({ signingPath: SIGNING_PATH.DELEGATED, roleKeys, delegation: delegate() });
    const real = space.environment.receiptAttemptId;
    const seen = [];
    space.environment.receiptAttemptId = (hash) => { const attempt = real(hash); seen.push(attempt); return attempt; };
    const clean = await space.renew();
    expect(clean.code).toBe(0);
    expect(seen).toEqual([clean.meteredAttemptId, clean.meteredAttemptId]);

    // A runtime whose receipts resolve to some other attempt than the one that was metered.
    const other = await scenario({ signingPath: SIGNING_PATH.DELEGATED, roleKeys, delegation: delegate() });
    other.environment.receiptAttemptId = () => "full-some-other-attempt";
    const outcome = await other.renew();
    expect(outcome.stoppedAt).toBe("DELEGATED_APPROVAL_REFUSED");
    expect(other.signerCalls).toEqual([]);
    expect(outcome.decisions).toHaveLength(2);
    expect(outcome.decisions.every((decision) => decision.changed.includes("CAPTURE_PROVENANCE"))).toBe(true);
  }, 90_000);

  it("a changed source host is refused the same way", async () => {
    const changed = baseline.map((record) => ({ ...record, redirectHosts: ["some-other-host.example.test"] }));
    const space = await scenario({ signingPath: SIGNING_PATH.DELEGATED, roleKeys, delegation: delegate({ baseline: changed }) });
    const outcome = await space.renew();
    expect(outcome.stoppedAt).toBe("DELEGATED_APPROVAL_REFUSED");
    expect(space.signerCalls).toEqual([]);
    expect(outcome.decisions).toHaveLength(2);
    expect(outcome.decisions.every((decision) => decision.changed.includes("REDIRECT_HOSTS"))).toBe(true);
  }, 60_000);

  it("an expired delegation refuses before capture, and the refusal is kept as evidence", async () => {
    const expired = delegate({
      coreOverrides: { windowStart: iso(Date.now() - 3 * DAY), windowEnd: iso(Date.now() - DAY) } });
    const space = await scenario({ signingPath: SIGNING_PATH.DELEGATED, roleKeys, delegation: expired });
    const outcome = await space.renew();
    expect(outcome).toMatchObject({ code: 78, status: "REFUSED", stoppedAt: "DELEGATION_UNUSABLE", reason: "DELEGATION_WINDOW_INVALID" });
    expect(space.captures()).toBe(0);
    expect(space.anchorStarts()).toBe(0);
    expect(fs.existsSync(outcome.evidence.refusal)).toBe(true);
  });

  it("a role authorization that has lapsed inside an open window refuses before capture", async () => {
    const lapsed = delegate({
      authorizationOverrides: { issuedAt: iso(Date.now() - 50 * 60_000), expiresAt: iso(Date.now() - 60_000) } });
    const space = await scenario({ signingPath: SIGNING_PATH.DELEGATED, roleKeys, delegation: lapsed });
    const outcome = await space.renew();
    expect(outcome).toMatchObject({ stoppedAt: "DELEGATION_UNUSABLE", reason: "ROLE_AUTHORIZATION_INVALID" });
    expect(space.captures()).toBe(0);
  });

  it("wrong scope — state root, snapshot or owner epoch — refuses before capture and says which", async () => {
    for (const [coreOverrides, named] of [
      [{ stateRoot: path.join(tmp, "another-pilot-root") }, "stateRoot"],
      [{ appSnapshotCommit: "e".repeat(40) }, "appSnapshotCommit"],
      [{ ownerEpoch: 2 }, "ownerEpoch"],
      [{ ownerPrincipalId: "someone-else" }, "ownerPrincipalId"],
    ]) {
      const space = await scenario({ signingPath: SIGNING_PATH.DELEGATED, roleKeys, delegation: delegate({ coreOverrides }) });
      const outcome = await space.renew();
      expect(outcome).toMatchObject({ code: 78, stoppedAt: "DELEGATION_SCOPE_MISMATCH", reason: named });
      expect(space.captures()).toBe(0);
    }
  });

  it("malformed input — a stray document key, a tampered core, the wrong key environment, an unprotected file — refuses before capture", async () => {
    const good = delegate();
    const cases = [
      [{ delegation: (root) => ({ ...good(root), note: "extra" }) }, "DELEGATION_INVALID"],
      [{ delegation: (root) => ({ ...good(root), maxAnchorsPerCivilDay: 2 }) }, "DELEGATION_INVALID"],
      [{ delegation: (root) => ({ ...good(root), baseline: [...baseline, baseline[0]] }) }, null],
      [{ delegation: good, roleKeysEnvironment: "PRODUCTION" }, "DELEGATION_ROLE_KEYS_ENVIRONMENT_MISMATCH"],
    ];
    for (const [options, reason] of cases) {
      const space = await scenario({ signingPath: SIGNING_PATH.DELEGATED, roleKeys, ...options });
      const outcome = await space.renew();
      expect(outcome).toMatchObject({ code: 78, status: "REFUSED", stoppedAt: "DELEGATION_UNUSABLE" });
      if (reason) expect(outcome.reason).toBe(reason);
      expect(space.captures()).toBe(0);
    }
    const unprotected = await scenario({ signingPath: SIGNING_PATH.DELEGATED, roleKeys, delegation: good });
    fs.chmodSync(unprotected.config.delegation.documentFile, 0o644);
    expect(await unprotected.renew()).toMatchObject({ stoppedAt: "DELEGATION_UNUSABLE", reason: "PROTECTED_FILE_REQUIRED" });
  });

  it("a restart after an interruption is refused and names the interruption; nothing is re-run", async () => {
    const space = await scenario({ signingPath: SIGNING_PATH.DELEGATED, roleKeys, delegation: delegate() });
    // A claim left by a process that died before recording an outcome.
    const dead = spawnSync(process.execPath, ["-e", "process.stdout.write(String(process.pid))"], { encoding: "utf8" });
    const days = path.join(space.journal, "anchor-days");
    fs.mkdirSync(days, { recursive: true, mode: 0o700 });
    const civilDate = civilDateOf(new Date());
    fs.writeFileSync(path.join(days, civilDate + ".claim.json"), JSON.stringify({ civilDate, pid: Number(dead.stdout) }), { mode: 0o600 });
    const outcome = await space.renew();
    expect(outcome).toMatchObject({ code: 78, stoppedAt: "ANCHOR_DAY_INTERRUPTED" });
    expect(outcome.action).toMatch(/Nothing is re-run/u);
    expect(space.captures()).toBe(0);
  });

  it("canonical ownership stops a second capture even if the anchor subclaim is removed by hand", async () => {
    const space = await scenario({ signingPath: SIGNING_PATH.DELEGATED, roleKeys, delegation: delegate() });
    const first = await space.renew();
    expect(first.code).toBe(0);
    fs.rmSync(path.join(space.journal, "anchor-days"), { recursive: true });
    const second = await space.renew();
    expect(second).toMatchObject({ code: 78, status: "REFUSED", stoppedAt: "ANCHOR_DAY_CLAIM_FAILED", reason: "DAY_ALREADY_OWNED" });
    expect(space.captures()).toBe(1);
    expect(space.signerCalls).toHaveLength(2);
    expect(new Set(journalRows(space).filter(row => row.type === "SIGNING_REQUESTED").map(row => row.attemptId)).size).toBe(1);
  }, 90_000);

  it("an unreadable signing journal is not zero: the gate refuses rather than guessing", async () => {
    const space = await scenario({ signingPath: SIGNING_PATH.DELEGATED, roleKeys, delegation: delegate() });
    fs.mkdirSync(space.journal, { mode: 0o700 });
    fs.writeFileSync(path.join(space.journal, "record-judge-signing.jsonl"), "{torn\n", { mode: 0o600 });
    const outcome = await space.renew();
    expect(outcome.stoppedAt).toBe("DELEGATED_APPROVAL_REFUSED");
    expect(space.signerCalls).toEqual([]);
  }, 60_000);

  it("the composed day stops at the renewal on a refusal, and proceeds past it on a permit", async () => {
    const run = async (delegation) => {
      const space = await scenario({ signingPath: SIGNING_PATH.DELEGATED, roleKeys, delegation });
      const registered = [];
      const receipt = await runDailyPilotCycle({ ledgerPath: space.ledgerPath, allocation: {},
        renewAnchor: configuredAnchorRenewal({ root: space.root, environment: space.environment,
          qualification: { pinnedKeys: space.state.pinnedKeys } }),
        registerAnchor: async ({ anchor }) => { registered.push(anchor.receipt); return { status: 0 }; },
        runScoped: async () => ({ code: 78, occurrence: null }) });
      return { receipt, registered, space };
    };
    const refused = await run(delegate({
      baseline: baseline.map((record) => ({ ...record, adapterContractHash: "1".repeat(64) })) }));
    expect(refused.receipt).toMatchObject({ code: 78, stoppedAt: "DELEGATED_APPROVAL_REFUSED", completedSteps: ["LEDGER_PREFIX", "RENEW_ANCHOR"] });
    expect(refused.receipt.detail).toMatch(/no anchor was assembled/u);
    expect(refused.registered).toEqual([]);
    expect(refused.space.signerCalls).toEqual([]);

    const permitted = await run(delegate());
    expect(permitted.receipt.completedSteps.slice(0, 4)).toEqual(["LEDGER_PREFIX", "RENEW_ANCHOR", "REGISTER_ANCHOR", "SCOPED_RUN"]);
    expect(permitted.registered).toHaveLength(1);
    expect(permitted.registered[0]).toMatchObject({ readerAccepted: true, bindingCount: 2 });
    expect(permitted.space.signerCalls).toHaveLength(2);
    // The scoped half here is a stand-in, so the day does not count and says so.
    expect(permitted.receipt.code).toBe(78);
  }, 120_000);

  it("the command line checks a staged configuration without claiming or capturing, and refuses to run it", async () => {
    const space = await scenario({ signingPath: SIGNING_PATH.DELEGATED, roleKeys, delegation: delegate() });
    const check = spawnSync(process.execPath, [ENTRY, "--root", space.root, "--check"], { encoding: "utf8", timeout: 60_000 });
    expect(check.status, check.stderr).toBe(0);
    expect(JSON.parse(check.stdout)).toMatchObject({ type: "pilot-anchor-renewal-check", signingPath: "K2_DELEGATED",
      activation: "INACTIVE", delegation: { status: "usable" } });
    const run = spawnSync(process.execPath, [ENTRY, "--root", space.root], { encoding: "utf8", timeout: 60_000 });
    expect(run.status).toBe(78);
    expect(JSON.parse(run.stdout)).toMatchObject({ stoppedAt: "RENEWAL_CONFIGURATION_INACTIVE" });
    expect(fs.existsSync(path.join(space.journal, "anchor-days"))).toBe(false);
  });

  it("revocation between the preflight and the signature closes signing: the signer is never called", async () => {
    const space = await scenario({ signingPath: SIGNING_PATH.DELEGATED, roleKeys, delegation: delegate(),
      afterCapture: (state) => state.revoke() });
    const outcome = await space.renew();
    expect(outcome).toMatchObject({ code: 78, status: "FAILED", stoppedAt: "DELEGATED_APPROVAL_REFUSED" });
    expect(space.signerCalls).toEqual([]);
    expect(outcome.decisions).toHaveLength(2);
    expect(outcome.decisions.every((decision) => decision.reasons.some((reason) => reason.startsWith("REVOKED")))).toBe(true);
  }, 60_000);

  it("a revocation landing between a binding's decision and its signature is caught at the signing instant and journaled", async () => {
    // Open for the preflight and both per-binding decisions; closed from the first signing-instant
    // read on. The floor itself is not revoked, so only the signing-instant check can refuse.
    const space = await scenario({ signingPath: SIGNING_PATH.DELEGATED, roleKeys, delegation: delegate() });
    let reads = 0;
    const revocationSource = async () => {
      reads += 1;
      return reads <= 3 ? { revoked: false, detail: "open" } : { revoked: true, detail: "revoked mid-anchor" };
    };
    const outcome = await space.renew({ qualification: { pinnedKeys: space.state.pinnedKeys, revocationSource } });
    expect(outcome).toMatchObject({ code: 78, status: "FAILED", stoppedAt: "DELEGATION_REVOKED_AT_SIGNING" });
    expect(space.signerCalls).toEqual([]);
    expect(outcome.decisions.filter((decision) => decision.permitted)).toHaveLength(2);
    expect(outcome.revokedAtSigning).toHaveLength(2);
    const refusedRows = journalRows(space).filter((row) => row.type === "REFUSED");
    expect(refusedRows).toHaveLength(2);
    expect(refusedRows.every((row) => row.reasons[0].startsWith("REVOKED_AT_SIGNING"))).toBe(true);
  }, 60_000);

  it("once revoked, K-2 refuses at the preflight and spends nothing", async () => {
    const space = await scenario({ signingPath: SIGNING_PATH.DELEGATED, roleKeys, delegation: delegate() });
    await space.state.revoke();
    const outcome = await space.renew();
    expect(outcome).toMatchObject({ code: 78, status: "REFUSED", stoppedAt: "DELEGATION_REVOKED" });
    expect(outcome.action).toMatch(/K1_SUPERVISED/u);
    expect(space.captures()).toBe(0);
  });

  it("two configurations over one pilot state root share one day and one journal (review M2)", async () => {
    const first = await scenario({ signingPath: SIGNING_PATH.DELEGATED, roleKeys, delegation: delegate() });
    expect((await first.renew()).code).toBe(0);
    const second = await scenario({ signingPath: SIGNING_PATH.DELEGATED, roleKeys, delegation: delegate(), pilot: first.state });
    expect(second.root).not.toBe(first.root);
    const outcome = await second.renew();
    expect(outcome).toMatchObject({ code: 78, stoppedAt: "ANCHOR_DAY_ALREADY_RENEWED" });
    expect(second.captures()).toBe(0);
    expect(first.signerCalls.length + second.signerCalls.length).toBe(2);
  }, 90_000);

  it("the metered attempt must be the only FULL attempt published during the capture (review L3)", async () => {
    const none = await scenario({ signingPath: SIGNING_PATH.DELEGATED, roleKeys, delegation: delegate(), publishes: 0 });
    expect(await none.renew()).toMatchObject({ code: 78, stoppedAt: "METERED_ATTEMPT_NOT_PUBLISHED" });
    const two = await scenario({ signingPath: SIGNING_PATH.DELEGATED, roleKeys, delegation: delegate(), publishes: 2 });
    expect(await two.renew()).toMatchObject({ code: 78, stoppedAt: "METERED_ATTEMPT_AMBIGUOUS" });
    expect(none.signerCalls.length + two.signerCalls.length).toBe(0);
  }, 90_000);

  it("the environment cannot supply the signer, the snapshot or the release instant", async () => {
    const space = await scenario({ signingPath: SIGNING_PATH.DELEGATED, roleKeys,
      delegation: delegate({ baseline: baseline.map((record) => ({ ...record, adapterContractHash: "2".repeat(64) })) }) });
    const rogue = [];
    const real = space.environment.assemblyInputs;
    space.environment.assemblyInputs = async (argument) => ({ ...(await real(argument)),
      signRecordJudge: async (request) => { rogue.push(request); return {}; },
      appSnapshotCommit: "e".repeat(40), generatedAt: "2020-01-01T00:00:00.000Z" });
    const refused = await space.renew();
    expect(refused.stoppedAt).toBe("DELEGATED_APPROVAL_REFUSED");
    expect(rogue).toEqual([]);
    expect(space.signerCalls).toEqual([]);

    const clean = await scenario({ signingPath: SIGNING_PATH.DELEGATED, roleKeys, delegation: delegate() });
    const cleanReal = clean.environment.assemblyInputs;
    clean.environment.assemblyInputs = async (argument) => ({ ...(await cleanReal(argument)),
      signRecordJudge: async (request) => { rogue.push(request); return {}; },
      appSnapshotCommit: "e".repeat(40), generatedAt: "2020-01-01T00:00:00.000Z" });
    const outcome = await clean.renew();
    expect(outcome.code, JSON.stringify(outcome)).toBe(0);
    expect(rogue).toEqual([]);
    expect(outcome.receipt.appSnapshotCommit).toBe(SNAPSHOT);
    // The release instant is taken after the capture published, never before it.
    expect(Date.parse(outcome.receipt.generatedAt)).toBeGreaterThanOrEqual(Date.parse(clean.published().at));
  }, 90_000);

  it("an outcome that cannot be written is said to be exactly that, and the day is not re-run (review L5)", async () => {
    const space = await scenario({ signingPath: SIGNING_PATH.DELEGATED, roleKeys, delegation: delegate() });
    const days = path.join(space.journal, "anchor-days");
    fs.mkdirSync(days, { recursive: true, mode: 0o700 });
    const outcomeFile = path.join(days, civilDateOf(new Date()) + ".outcome.json");
    const originalOpen = fs.openSync;
    const refusal = vi.spyOn(fs, "openSync").mockImplementation((file, flags, ...args) => {
      if (file === outcomeFile && (typeof flags === "number" && (flags & fs.constants.O_WRONLY)
        || typeof flags === "string" && /[wa]/.test(flags)))
        throw Object.assign(new Error("TEST outcome persistence refused"), { code: "EACCES" });
      return originalOpen(file, flags, ...args);
    });
    try {
    const outcome = await space.renew();
    expect(outcome).toMatchObject({ code: 78, stoppedAt: "OUTCOME_WRITE_FAILED", outcomeStatus: "RENEWED" });
    expect(outcome.action).toMatch(/inspect the signing journal/u);
    expect((await space.renew()).code).toBe(78);
    expect(space.captures()).toBe(1);
    } finally { refusal.mockRestore(); }
  }, 60_000);

  it("production preclaim holds before capture and unpinned K-2 role keys refuse independently (review M1)", async () => {
    const space = await scenario({ signingPath: SIGNING_PATH.DELEGATED, roleKeys, delegation: delegate(),
      roleKeysEnvironment: "PRODUCTION", activation: "ACTIVE",
      configOverrides: { environmentModule: path.join(tmp, "never-loaded.mjs"), environmentModuleSha256: "0".repeat(64) } });
    expect(PINNED_PRODUCTION_DELEGATION_ROLE_KEYS).toEqual([]);
    const outcome = await renewConfiguredPilotAnchor({ root: space.root, environment: space.environment });
    expect(outcome).toMatchObject({ code: 78, status: "REFUSED",
      preclaim: { status: "HOLD", launchAllowed: false, claimCreated: false, counted: false } });
    expect(outcome.stoppedAt).toBe(outcome.preclaim.stoppedAt);
    expect(space.captures()).toBe(0);
    expect(space.signerCalls).toEqual([]);
    expect(fs.existsSync(path.join(space.journal, "cycle-days", civilDateOf(new Date()) + ".claim.json"))).toBe(false);
    expect(() => renewalInternals.readRoleKeys(space.config.delegation.roleKeysFile, "PRODUCTION"))
      .toThrow(expect.objectContaining({ code: "DELEGATION_ROLE_KEYS_NOT_PINNED" }));

    // Both directions of the pin, against a pinned set built from these very keys.
    const spki = (key) => crypto.createHash("sha256").update(crypto.createPublicKey(key.publicKeyPem)
      .export({ type: "spki", format: "der" })).digest("hex");
    const pinned = ["reviewer", "judge"].map((role) => ({ role, credentialId: roleKeys[role].credentialId,
      principalId: roleKeys[role].principalId, publicKeySpkiSha256: spki(roleKeys[role]) }));
    const file = space.config.delegation.roleKeysFile;
    expect(renewalInternals.readRoleKeys(file, "PRODUCTION", pinned).judge.credentialId).toBe(roleKeys.judge.credentialId);
    const swapped = pinned.map((entry) => ({ ...entry, role: entry.role === "judge" ? "reviewer" : "judge" }));
    expect(() => renewalInternals.readRoleKeys(file, "PRODUCTION", swapped))
      .toThrow(expect.objectContaining({ code: "DELEGATION_ROLE_KEYS_NOT_PINNED" }));
    writeProtected(file, { ...JSON.parse(fs.readFileSync(file, "utf8")), environment: "TEST" });
    expect(() => renewalInternals.readRoleKeys(file, "TEST", pinned))
      .toThrow(expect.objectContaining({ code: "DELEGATION_ROLE_KEYS_ENVIRONMENT_MISMATCH" }));
  });
});

describe("TEST can never become operational authority through the entry", () => {
  it("a production invocation refuses an INACTIVE configuration before reading anything else", async () => {
    const space = await scenario({ signingPath: SIGNING_PATH.SUPERVISED });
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
      expect(() => renewalInternals.assertInvocationMode({ activation: "INACTIVE", stateRoot: tmp,
        ledgerPath: link }, { pinnedKeys: {} })).toThrow(expect.objectContaining({ code: "QUALIFICATION_OUTSIDE_DISPOSABLE_ROOT" }));
    } finally { vi.restoreAllMocks(); }
  });

  it("…and so is a hard link, compared by inode (review L2) — the approved ledger is only ever stat-ed, never opened", () => {
    const hard = path.join(tmp, "hard-linked.jsonl");
    fs.writeFileSync(hard, "");
    const stat = fs.statSync.bind(fs);
    vi.spyOn(fs, "statSync").mockImplementation((file, ...args) =>
      file === APPROVED_ACQUISITION_LEDGER || file === hard ? { dev: 1, ino: 2 } : stat(file, ...args));
    try {
      expect(() => renewalInternals.assertInvocationMode({ activation: "INACTIVE", stateRoot: tmp, ledgerPath: hard }, {}))
        .toThrow(expect.objectContaining({ code: "QUALIFICATION_OUTSIDE_DISPOSABLE_ROOT" }));
    } finally { vi.restoreAllMocks(); }
    expect(renewalInternals.assertInvocationMode({ activation: "INACTIVE", stateRoot: tmp, ledgerPath: hard }, {})).toBe("QUALIFICATION");
  });

  it("a qualification state root outside the temporary directory is refused", () => {
    expect(() => renewalInternals.assertInvocationMode({ activation: "INACTIVE", stateRoot: "/Users/nobody/pilot",
      ledgerPath: path.join(tmp, "x.jsonl") }, {})).toThrow(expect.objectContaining({ code: "QUALIFICATION_OUTSIDE_DISPOSABLE_ROOT" }));
  });

  it("a configuration that changed between two reads refuses before anything runs", async () => {
    const space = await scenario({ signingPath: SIGNING_PATH.SUPERVISED });
    await expect(space.renew({ supervisor: "michael-supervising", expectedConfigSha256: "0".repeat(64) }))
      .rejects.toMatchObject({ code: "RENEWAL_CONFIGURATION_CHANGED" });
    expect(space.captures()).toBe(0);
  });

  it("standalone production CLI holds before importing an environment or claiming a day", async () => {
    const space = await scenario({ signingPath: SIGNING_PATH.SUPERVISED, activation: "ACTIVE",
      configOverrides: { environmentModule: null, environmentModuleSha256: null } });
    // Production preclaim remains held before environment import, even with a correct module pin.
    // The loader's independent checkout/pin proofs remain in freshness-pilot-environment.test.mjs.
    const module = path.join(space.root, "environment.mjs");
    fs.writeFileSync(module, "export function bindAnchorRenewalEnvironment() { throw new Error('IMPORTED'); }\n", { mode: 0o600 });
    const pin = (sha) => writeProtected(path.join(space.root, ANCHOR_RENEWAL_CONFIG),
      { ...space.config, environmentModule: module, environmentModuleSha256: sha });
    const run = () => spawnSync(process.execPath, [ENTRY, "--root", space.root], { encoding: "utf8", timeout: 60_000 });
    for (const sha of ["0".repeat(64), crypto.createHash("sha256").update(fs.readFileSync(module)).digest("hex")]) {
      pin(sha);
      const refused = run();
      expect(refused.status).toBe(78);
      const receipt = JSON.parse(refused.stdout);
      expect(receipt).toMatchObject({ code: 78, status: "REFUSED",
        preclaim: { status: "HOLD", launchAllowed: false, claimCreated: false } });
      expect(refused.stderr).not.toContain("IMPORTED");
    }
    expect(fs.existsSync(path.join(space.journal, "anchor-days"))).toBe(false);
  });

  it("a configuration with a second hard link is not a protected file", async () => {
    const space = await scenario({ signingPath: SIGNING_PATH.SUPERVISED });
    fs.linkSync(path.join(space.root, ANCHOR_RENEWAL_CONFIG), path.join(space.root, "second-name.json"));
    await expect(space.renew({ supervisor: "michael-supervising" })).rejects.toMatchObject({ code: "PROTECTED_FILE_REQUIRED" });
  });

  it("the daily count excludes the anchor in hand and counts every other one", () => {
    const rows = [{ civilDate: "2026-09-22", type: "SIGNING_REQUESTED", attemptId: "a" },
      { civilDate: "2026-09-22", type: "SIGNING_REQUESTED", attemptId: "b" },
      { civilDate: "2026-09-21", type: "SIGNING_REQUESTED", attemptId: "c" },
      { civilDate: "2026-09-22", type: "REFUSED", attemptId: "d" }];
    expect(anchorsSignedOn({ rows, malformed: 0 }, "2026-09-22", "a")).toBe(1);
    expect(anchorsSignedOn({ rows, malformed: 0 }, "2026-09-22", "z")).toBe(2);
    expect(anchorsSignedOn({ rows, malformed: 1 }, "2026-09-22", "a")).toBeNaN();
  });

  it("a qualification invocation refuses an ACTIVE configuration and the approved ledger", async () => {
    const active = await scenario({ signingPath: SIGNING_PATH.SUPERVISED, activation: "ACTIVE",
      configOverrides: { environmentModule: path.join(tmp, "never-loaded.mjs"), environmentModuleSha256: "0".repeat(64) } });
    expect(await active.renew({ supervisor: "michael-supervising" }))
      .toMatchObject({ stoppedAt: "QUALIFICATION_REQUIRES_INACTIVE_CONFIGURATION" });
    const operational = await scenario({ signingPath: SIGNING_PATH.SUPERVISED, configOverrides: { ledgerPath: APPROVED_ACQUISITION_LEDGER } });
    expect(await operational.renew({ supervisor: "michael-supervising" }))
      .toMatchObject({ stoppedAt: "QUALIFICATION_OUTSIDE_DISPOSABLE_ROOT" });
    expect(active.captures() + operational.captures()).toBe(0);
  });
});


describe("C183 original journal FD provenance, default owner boundaries retained", () => {
  it("uses exclusive no-follow creation, no-create append and complete short writes", async () => {
    const space = await scenario({ signingPath: SIGNING_PATH.SUPERVISED });
    const target = path.join(space.journal, "record-judge-signing.jsonl"), flags = [];
    const open = fs.openSync, write = fs.writeSync;
    vi.spyOn(fs, "openSync").mockImplementation((file, flag, ...rest) => {
      if (file === target && typeof flag === "number" && flag & fs.constants.O_APPEND) flags.push(flag);
      return open(file, flag, ...rest);
    });
    vi.spyOn(fs, "writeSync").mockImplementation((fd, bytes, offset, length) => write(fd, bytes, offset, Math.min(length, 7)));
    let result;
    try { result = await space.renew({ supervisor: "TEST-writer-provenance" }); } finally { vi.restoreAllMocks(); }
    expect(result.code, JSON.stringify(result)).toBe(0); expect(space.signerCalls).toHaveLength(2);
    expect(flags).toHaveLength(4); expect(flags.every(flag => flag & fs.constants.O_NOFOLLOW)).toBe(true);
    expect(flags[0] & fs.constants.O_EXCL).not.toBe(0); expect(flags[0] & fs.constants.O_CREAT).not.toBe(0);
    expect(flags.slice(1).every(flag => !(flag & fs.constants.O_CREAT))).toBe(true);
    expect(journalRows(space).filter(row => row.type === "SIGNED")).toHaveLength(2);
    expect(readSigningJournal(target).malformed).toBe(0);
    expect(() => readOriginalSigningJournalWriterReceipt({}, target, "a".repeat(64))).toThrow(/ORIGINAL_SIGNING_JOURNAL_WRITER_REQUIRED/);
  }, 60_000);
  it("a post-append FD substitution refuses that record and preserves sibling completion", async () => {
    const space = await scenario({ signingPath: SIGNING_PATH.SUPERVISED });
    const target = path.join(space.journal, "record-judge-signing.jsonl"), original = fs.fsyncSync;
    let switched = false;
    vi.spyOn(fs, "fsyncSync").mockImplementation(fd => {
      original(fd);
      if (!switched && fs.fstatSync(fd).isFile() && fs.existsSync(target)
        && fs.fstatSync(fd).ino === fs.statSync(target).ino) {
        switched = true; const bytes = fs.readFileSync(target);
        fs.renameSync(target, target + ".retained"); fs.writeFileSync(target, bytes, { mode: 0o600 });
      }
    });
    let outcome;
    try { outcome = await space.renew({ supervisor: "TEST-writer-substitution" }); } finally { vi.restoreAllMocks(); }
    expect(switched).toBe(true); expect(outcome.stoppedAt).toBe("SIGNING_JOURNAL_CHANGED");
    const compromised = JSON.parse(fs.readFileSync(target + ".retained", "utf8").trim()).recordId;
    expect(space.signerCalls.some(call => call.recordId === compromised)).toBe(false);
    expect(space.signerCalls).toHaveLength(1); expect(outcome.signed).toHaveLength(1);
    expect(fs.existsSync(target + ".retained")).toBe(true);
    expect((await space.renew({ supervisor: "TEST-writer-substitution" })).stoppedAt).toBe("ANCHOR_DAY_ALREADY_FAILED");
  }, 60_000);
  it("a partial append durability failure never signs or reopens the day", async () => {
    const space = await scenario({ signingPath: SIGNING_PATH.SUPERVISED });
    const target = path.join(space.journal, "record-judge-signing.jsonl"), original = fs.fsyncSync;
    vi.spyOn(fs, "fsyncSync").mockImplementation(fd => {
      if (fs.fstatSync(fd).isFile() && fs.existsSync(target) && fs.fstatSync(fd).ino === fs.statSync(target).ino)
        throw Object.assign(new Error("TEST journal fsync failure"), { code: "EIO" });
      return original(fd);
    });
    let outcome;
    try { outcome = await space.renew({ supervisor: "TEST-writer-durability" }); } finally { vi.restoreAllMocks(); }
    expect(outcome.code).toBe(78); expect(outcome.stoppedAt).toBe("EIO"); expect(space.signerCalls).toHaveLength(0);
    expect(journalRows(space).some(row => row.type === "SIGNING_REQUESTED")).toBe(true);
    expect((await space.renew({ supervisor: "TEST-writer-durability" })).stoppedAt).toBe("ANCHOR_DAY_ALREADY_FAILED");
  }, 60_000);
});


// Injected compared-handoff only: these cases exercise the compiled caller's failure boundary,
// not genuine observed-owner/native-view qualification. No phase registrar is exposed.
describe("C185 observed signing request failure closure component", () => {
  it.each(["bind-before-await", "pre-custody-rejection", "late-admitted-ACK"])("closes new admission for %s and retains already admitted completion", async kind => {
    const space = await scenario({ signingPath: SIGNING_PATH.SUPERVISED });
    const comparison = Object.freeze({}), state = { failed: false, firstRecord: null, admitted: [], closedAtAck: null };
    let both, first;
    const ready = new Promise(resolve => { both = resolve; });
    const originalSign = space.environment.recordJudgeSign;
    if (kind === "late-admitted-ACK") space.environment.recordJudgeSign = async request => {
      state.admitted.push(request.binding.recordId);
      if (!first) { first = request.binding.recordId; await ready; throw Object.assign(new Error("TEST first custody rejection"), { code: "TEST_CUSTODY_REJECTED" }); }
      both(); await new Promise(resolve => setTimeout(resolve, 20));
      const ack = await originalSign(request); state.closedAtAck = state.failed; return ack;
    };
    vi.doMock("./freshness-pilot-environment.mjs", async () => ({ ...await vi.importActual("./freshness-pilot-environment.mjs"),
      readOriginalPilotTestFullRenewalHandoff: async () => ({ comparison, signingTest: true }),
      bindOriginalPilotTestFullRenewalTicket: async () => {}, clearOriginalPilotTestFullRenewalTicket: async () => {},
      readOriginalPilotTestCompletedSignatures: () => [] }));
    vi.doMock("./freshness-k1-full-native-views.mjs", async () => ({ ...await vi.importActual("./freshness-k1-full-native-views.mjs"),
      runOriginalFullComparedRenewalAssembly: async ({ ticket, comparison }) => {
        const { consumeOriginalFullRenewalTicket } = await import("./freshness-pilot-anchor-renewal.mjs");
        return consumeOriginalFullRenewalTicket({ ticket, comparison, ledger: f.ledger });
      } }));
    vi.doMock("./freshness-pilot-day-state.mjs", async () => {
      const actual = await vi.importActual("./freshness-pilot-day-state.mjs");
      return { ...actual, armPilotTestObservedSigning: async () => {},
        bindPilotTestObservedSigningRequest: (handle, ticket, request) => {
          if (state.failed) throw Object.assign(new Error("TEST admission closed"), { code: "TEST_ADMISSION_CLOSED" });
          state.firstRecord ??= request.binding.recordId;
          if (kind === "bind-before-await" && request.index === 0) throw Object.assign(new Error("TEST binding rejected"), { code: "TEST_BIND_REJECTED" });
        },
        inspectPilotTestSigningOwnership: input => {
          if (kind === "pre-custody-rejection" && input.binding?.recordId === state.firstRecord)
            throw Object.assign(new Error("TEST pre-custody rejected"), { code: "TEST_PRE_CUSTODY_REJECTED" });
          return actual.inspectPilotTestSigningOwnership(input);
        },
        preparePilotTestObservedSigningJournal: (handle, row) => {
          if (state.failed) throw Object.assign(new Error("TEST admission closed"), { code: "TEST_ADMISSION_CLOSED" });
          return actual.preparePilotTestObservedSigningJournal(handle, row);
        },
        failPilotTestObservedSigning: handle => { state.failed = true; actual.closePilotTestDayOwnership(handle); },
      };
    });
    try {
      const outcome = await space.renew({ supervisor: "TEST-failure-component" });
      expect(outcome.code).toBe(78); expect(state.failed).toBe(true);
      if (kind === "late-admitted-ACK") {
        expect(state.admitted).toHaveLength(2); expect(state.closedAtAck).toBe(true);
        expect(space.signerCalls).toHaveLength(1); expect(outcome.signed).toHaveLength(1);
      } else { expect(space.signerCalls).toHaveLength(0); expect(outcome.signed).toHaveLength(0); }
    } finally {
      vi.doUnmock("./freshness-pilot-day-state.mjs"); vi.doUnmock("./freshness-pilot-environment.mjs"); vi.doUnmock("./freshness-k1-full-native-views.mjs");
    }
  }, 60_000);
});
