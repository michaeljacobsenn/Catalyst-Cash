// C212 conditional production-writer software only. This TEST copy replaces the fixed
// root collector/native dispatcher/logical-reader boundaries. Real files, original durable
// intent/nonce/claim mechanics, immutable baseline checks and P256 verification execute.
// No copied object can enter the original module's private production maps.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readAnchorRenewalConfiguration } from "./freshness-pilot-anchor-renewal.mjs";
import { canonicalCatalogJson, signCatalogEnvelope } from "../shared/catalogEnvelopeSignature.js";
import { inspectK1PresenceSignature, K1_TOUCHID_KEY_ID, dispatchProductionK1Presence } from "./freshness-k1-presence.mjs";
import { runProductionK1CanonicalClaimBoundary, readProductionK1PresenceDispatch } from "./freshness-pilot-day-state.mjs";
import { inspectProtectedPreclaimObservationOrigin } from "./freshness-pilot-protected-context.mjs";
import { scanGeneratedContent } from "./scan-generated-content.mjs";
const roots = [], symbol = Symbol.for("CatalystCash.C212.EXPLICIT_SOFTWARE_TEST_BOUNDARIES");
const sha = value => crypto.createHash("sha256").update(value).digest("hex");
const sourceURL = new URL("./freshness-pilot-day-state.mjs", import.meta.url);
const source = fs.readFileSync(sourceURL, "utf8").replace(/from "(\.\.?\/[^"]+)"/g,
  (_all, relative) => "from " + JSON.stringify(new URL(relative, sourceURL).href));
const prefix = 'globalThis[Symbol.for("CatalystCash.C212.EXPLICIT_SOFTWARE_TEST_BOUNDARIES")]';
const copied = source.replaceAll("await collectProductionK1DayPreparation(", "await " + prefix + ".collect(")
  .replaceAll("inspectProtectedPreclaimObservationOrigin(", prefix + ".origin(")
  .replaceAll("await inspectPilotReadonlyLogicalState(", "await " + prefix + ".logical(")
  .replaceAll("await dispatchProductionK1Presence(", "await " + prefix + ".dispatch(")
  .replaceAll("await inspectK1PresenceSignature(", "await " + prefix + ".verify(");
scanGeneratedContent("C212-original-day-writer-TEST-copy.mjs", copied);
const module = await import("data:text/javascript;base64," + Buffer.from(copied).toString("base64"));
afterEach(() => {
  vi.restoreAllMocks(); vi.useRealTimers(); delete globalThis[symbol];
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});
async function fixture() {
  // Explicit software TEST clock only: these conditional cases must also run before 09:00 and on future CI dates.
  if (!vi.isFakeTimers()) vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-26T15:00:00.000Z"));
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "C212-production-writer-TEST-"))); roots.push(root);
  fs.chmodSync(root, 0o700);
  const stateRoot = path.join(root, "state"); fs.mkdirSync(stateRoot, { mode: 0o700 });
  const ledgerPath = path.join(root, "TEST-ledger884.jsonl");
  fs.copyFileSync(new URL("./test-fixtures/approved-ledger-prefix-884.jsonl", import.meta.url), ledgerPath); fs.chmodSync(ledgerPath, 0o600);
  const configFile = path.join(root, "pilot-anchor-renewal.json");
  const raw = { schemaVersion: 1, type: "pilot-anchor-renewal", activation: "ACTIVE", signingPath: "K1_SUPERVISED",
    stateRoot, ledgerPath, appSnapshotCommit: "a".repeat(40), ownerPrincipalId: "C212-TEST-owner", ownerEpoch: 1,
    expectedHosts: ["onepay.com", "paypal.com"], expectedSourceCount: 2, maximumStarts: 4,
    environmentModule: path.join(root, "TEST-never-imported-environment.mjs"), environmentModuleSha256: "6".repeat(64),
    delegation: null, revocation: null };
  fs.writeFileSync(configFile, JSON.stringify(raw), { mode: 0o600 });
  const config = readAnchorRenewalConfiguration(root), ledger = fs.readFileSync(ledgerPath);
  const keys = await crypto.webcrypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const pin = Buffer.from(await crypto.webcrypto.subtle.exportKey("spki", keys.publicKey)).toString("base64url");
  const privateKeyPkcs8 = Buffer.from(await crypto.webcrypto.subtle.exportKey("pkcs8", keys.privateKey)).toString("base64url");
  const logicalState = { TEST: "explicit native logical boundary substitution, not actual SQLite proof" };
  const logicalStateSha256 = sha(canonicalCatalogJson(logicalState)), seen = new WeakSet();
  const flags = { collects: 0, dispatches: 0, verifies: 0, token: null, observation: null, collectHook: () => {},
    dispatchHook: async () => {}, verificationHook: () => {}, missing: [], factsOverride: {}, invalidSignature: false };
  globalThis[symbol] = {
    async collect() {
      await Promise.resolve(); flags.collects++; flags.collectHook(flags.collects);
      const current = readAnchorRenewalConfiguration(root), dayState = module.readPilotDayState(current);
      const observation = Object.freeze({ TEST: "substituted collector object" }); seen.add(observation); flags.observation = observation;
      const missing = [...flags.missing, ...(!dayState.newDayAllowed ? ["PILOT_DAY_ALREADY_OWNED"] : [])];
      return Object.freeze({ config: current, dayState, missing, observation,
        context: { stageDigest: "b".repeat(64), manifestDigest: "c".repeat(64), tupleDigest: "d".repeat(64),
          authorityDigest: "e".repeat(64), floorDigest: "f".repeat(64), sourceWindowDigest: "0".repeat(64),
          implementationCommit: "1".repeat(40), protectedContextDigest: "2".repeat(64) },
        externalFactsSha256: "3".repeat(64), externalIdentitySha256: "4".repeat(64), nativeLogicalStateSha256: logicalStateSha256,
        providerRecordSha256: "5".repeat(64), publicKeySpkiSha256: sha(Buffer.from(pin, "base64url")),
        minimumExpiresAt: new Date(Date.now() + 120000).toISOString(), ...flags.factsOverride });
    },
    origin(observation) { if (!seen.has(observation)) throw Error("TEST_ORIGINAL_COLLECTOR_REQUIRED"); },
    async logical() { await Promise.resolve(); return { logicalState, logicalStateSha256 }; },
    async dispatch(token) {
      flags.dispatches++; flags.token = token;
      const context = module.readProductionK1PresenceDispatch(token);
      expect(() => readProductionK1PresenceDispatch(token)).toThrow("DAY_K1_ORIGINAL_PRODUCTION_DISPATCH_REQUIRED");
      await flags.dispatchHook(token);
      const challenge = JSON.parse(context.canonicalChallengeBytes);
      const receipt = await signCatalogEnvelope(challenge, { keyId: K1_TOUCHID_KEY_ID, privateKeyPkcs8 });
      if (flags.invalidSignature) receipt.signature.value = receipt.signature.value.replace(/^./, receipt.signature.value[0] === "A" ? "B" : "A");
      return { receiptBytes: canonicalCatalogJson(receipt), publicKeySpki: pin,
        providerRecordSha256: context.providerRecordSha256, nativeReaped: true };
    },
    async verify(input) { flags.verifies++; const checked = await inspectK1PresenceSignature(input); flags.verificationHook(); return checked; },
  };
  return { root, stateRoot, configFile, config, raw, ledgerPath, ledger, flags,
    run: () => module.runProductionK1CanonicalClaimBoundary(root), state: () => module.readPilotDayState(config) };
}
describe("C212 original production-domain claim stop software", () => {
  it("original root/token APIs refuse TEST objects without creating a production intent or invoking approval", async () => {
    const f = await fixture();
    expect(readProductionK1PresenceDispatch.length).toBe(1);
    expect(() => readProductionK1PresenceDispatch({})).toThrow("DAY_K1_ORIGINAL_PRODUCTION_DISPATCH_REQUIRED");
    await expect(dispatchProductionK1Presence({})).rejects.toThrow("DAY_K1_ORIGINAL_PRODUCTION_DISPATCH_REQUIRED");
    const result = await runProductionK1CanonicalClaimBoundary(f.root);
    expect(result).toMatchObject({ status: "HOLD", canonicalClaimCreated: false, nativeApprovalInvoked: false });
    expect(f.state().state).toBe("NEW"); expect(f.flags.dispatches).toBe(0);
  });
  it("persists the original exclusive intent/nonce/verified canonical claim, then closes at the held phase with no owner returned", async () => {
    const f = await fixture(), result = await f.run();
    expect(result).toMatchObject({ stoppedAt: "K1_PRODUCTION_CANONICAL_CLAIM_PHASE_HELD", canonicalClaimCreated: true,
      presenceAttemptCreated: true, presenceAttemptDurabilityConfirmed: true, nativeApprovalInvoked: true,
      nativeApprovalAttempted: true, claimWriteAttempted: true, claimDurabilityConfirmed: true, privateOwnerClosed: true,
      executionAuthority: false, anchorContinuationAllowed: false, counted: false });
    expect(result).not.toHaveProperty("owner"); expect(result).not.toHaveProperty("challengeHandle");
    expect(f.flags.dispatches).toBe(1); expect(f.flags.verifies).toBe(1); expect(f.flags.collects).toBe(5);
    const state = f.state(); expect(state.state).toBe("IN_PROGRESS"); // Recovery metadata; it recreates no live owner.
    const day = state.civilDate, journal = path.join(f.stateRoot, "pilot-anchor-renewal"), files = path.join(journal, "cycle-days");
    const claim = JSON.parse(fs.readFileSync(path.join(files, day + ".claim.json")));
    expect(claim).toMatchObject({ schemaVersion: 3, scope: "K1_SUPERVISED_PRODUCTION_OWNERSHIP_ONLY",
      humanPresenceQualified: true, executionAuthority: false, claimAllowed: false,
      k1: { type: "pilot-K1-PRODUCTION-claim-evidence", ownedContext: { domain: "K1_CANONICAL_DAY_PRODUCTION" } } });
    expect(fs.readdirSync(files).sort()).toEqual([day + ".claim.json", day + ".k1-attempt.json"]);
    expect(fs.readdirSync(path.join(journal, "k1-nonces"))).toEqual([claim.k1.challenge.nonce + ".json"]);
    expect(fs.readFileSync(f.ledgerPath)).toEqual(f.ledger);
    expect(() => module.readProductionK1PresenceDispatch(f.flags.token)).toThrow("DAY_K1_ORIGINAL_PRODUCTION_DISPATCH_REQUIRED");
    expect(() => inspectProtectedPreclaimObservationOrigin(f.flags.observation)).toThrow("ORIGINAL_OBSERVATION_REQUIRED");
    expect((await f.run()).canonicalClaimCreated).toBe(false); expect(f.flags.dispatches).toBe(1);
  });
  it.each(["PRODUCTION_CONFIGURATION_INACTIVE", "PRODUCTION_WINDOW_NOT_CURRENT", "PRODUCTION_PROVIDER_INCOMPLETE"])(
    "holds %s before any durable attempt or helper", async missing => {
      const f = await fixture(); f.flags.missing = [missing];
      expect(await f.run()).toMatchObject({ canonicalClaimCreated: false, presenceAttemptCreated: false, nativeApprovalInvoked: false });
      expect(f.state().state).toBe("NEW"); expect(f.flags.dispatches).toBe(0);
    });
  it("consumes cancellation and refuses a concurrent or later second prompt from the same original intent", async () => {
    const f = await fixture(); let concurrent;
    f.flags.dispatchHook = async () => { concurrent = await f.run(); throw Error("K1_TEST_CANCELLED"); };
    expect(await f.run()).toMatchObject({ stoppedAt: "K1_TEST_CANCELLED", presenceAttemptCreated: true,
      nativeApprovalAttempted: true, nativeApprovalInvoked: null, canonicalClaimCreated: false });
    expect(concurrent.nativeApprovalInvoked).toBe(false); expect(f.flags.dispatches).toBe(1);
    expect(f.state().state).toBe("K1_PRESENCE_RESERVED");
    await f.run(); expect(f.flags.dispatches).toBe(1);
  });
  it.each(["after-helper", "after-crypto"])("refuses an extra managed file %s without adopting a new baseline", async where => {
    const f = await fixture(), write = () => fs.writeFileSync(path.join(f.stateRoot, "UNMODELED"), "TEST extra", { mode: 0o600 });
    if (where === "after-helper") f.flags.dispatchHook = async () => write(); else f.flags.verificationHook = write;
    expect(await f.run()).toMatchObject({ stoppedAt: "DAY_K1_MANAGED_STATE_CHANGED", canonicalClaimCreated: false });
    expect(f.state().state).toBe("K1_PRESENCE_RESERVED"); expect(f.flags.dispatches).toBe(1);
  });
  it("refuses a changed config and an invalid signature after the attempt is burned", async () => {
    const f = await fixture(); f.flags.dispatchHook = async () => fs.writeFileSync(f.configFile, JSON.stringify({ ...f.raw, ownerEpoch: 2 }));
    expect(await f.run()).toMatchObject({ stoppedAt: "DAY_K1_PRODUCTION_CONFIGURATION_CHANGED", canonicalClaimCreated: false });
    const g = await fixture(); g.flags.invalidSignature = true;
    expect(await g.run()).toMatchObject({ stoppedAt: "DAY_K1_SIGNATURE_REFUSED", canonicalClaimCreated: false });
    expect(g.state().state).toBe("K1_PRESENCE_RESERVED");
  });
  it("refuses newly expired or changed external facts at the fresh post-helper collection", async () => {
    const f = await fixture(); f.flags.collectHook = n => { if (n === 4) f.flags.missing = ["PRODUCTION_CONTEXT_EXPIRED"]; };
    expect(await f.run()).toMatchObject({ stoppedAt: "DAY_K1_PRODUCTION_CONTEXT_CHANGED", canonicalClaimCreated: false });
    expect(f.flags.verifies).toBe(0); expect(f.state().state).toBe("K1_PRESENCE_RESERVED");
  });

  it.each(["externalFactsSha256", "externalIdentitySha256", "nativeLogicalStateSha256"])(
    "refuses changed %s at the fresh post-helper boundary", async field => {
      const f = await fixture();
      f.flags.dispatchHook = async () => { f.flags.factsOverride = { [field]: "9".repeat(64) }; };
      expect(await f.run()).toMatchObject({ stoppedAt: "DAY_K1_PRODUCTION_CONTEXT_CHANGED", canonicalClaimCreated: false });
      expect(f.flags.verifies).toBe(0); expect(f.state().state).toBe("K1_PRESENCE_RESERVED");
    });


  it("burns the original intent but refuses changed Worker/grant facts before any native dispatch", async () => {
    const f = await fixture();
    f.flags.collectHook = n => { if (n === 3) f.flags.missing = ["PRODUCTION_CONTEXT_INCOMPLETE"]; };
    expect(await f.run()).toMatchObject({ stoppedAt: "DAY_K1_PRODUCTION_CONTEXT_CHANGED",
      presenceAttemptCreated: true, nativeApprovalInvoked: false, canonicalClaimCreated: false });
    expect(f.flags.dispatches).toBe(0); expect(f.state().state).toBe("K1_PRESENCE_RESERVED");
  });

  it.each(["intent", "claim"])("retains ambiguous %s fsync evidence and never issues a new owner or retry", async phase => {
    const f = await fixture(), real = fs.fsyncSync.bind(fs); let refused = false;
    const spy = vi.spyOn(fs, "fsyncSync").mockImplementation(fd => {
      const state = f.state(), base = path.join(f.stateRoot, "pilot-anchor-renewal", "cycle-days", state.civilDate);
      if (!refused && fs.fstatSync(fd).isFile() && fs.existsSync(base + (phase === "intent" ? ".k1-attempt.json" : ".claim.json"))) {
        refused = true; throw Object.assign(Error("TEST fsync failure"), { code: "EIO" });
      }
      return real(fd);
    });
    const result = await f.run(); spy.mockRestore();
    expect(refused).toBe(true);
    expect(result.canonicalClaimCreated).toBe(phase === "claim" ? null : false);
    expect(result.claimWriteAttempted).toBe(phase === "claim");
    expect(result.claimDurabilityConfirmed).toBe(false);
    expect(result.presenceAttemptCreated).toBe(phase === "intent" ? null : true);
    expect(result.presenceAttemptWriteAttempted).toBe(true);
    expect(result.presenceAttemptDurabilityConfirmed).toBe(phase === "claim");
    const count = f.flags.dispatches; await f.run(); expect(f.flags.dispatches).toBe(count);
    expect(f.state().newDayAllowed).toBe(false);
  });
});
