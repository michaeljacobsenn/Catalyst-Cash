// New fixed scratch operations over retained C175 data only; no owner, FULL, acquisition or signing is reopened.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import { beforeAll, describe, it } from "vitest";
import { assertOriginalFullPredictionConnection, readOriginalFullComparedModel } from "./freshness-k1-full-prediction-connection.mjs";
import { normalizeOriginalFullComparedCapture as normalize, runOriginalFullComparedRenewalAssembly as run, assertOriginalFullNormalRenewalResult } from "./freshness-k1-full-native-views.mjs";
import { readActiveOriginalFullRenewalTicket, consumeOriginalFullRenewalTicket } from "./freshness-pilot-anchor-renewal.mjs";
import { bindOriginalPilotTestFullRenewalTicket, clearOriginalPilotTestFullRenewalTicket } from "./freshness-pilot-environment.mjs";
const fixtureRoot = process.env.CURRENT884_C175_PRIVATE_COMPARISON_ROOT;
const hash = value => crypto.createHash("sha256").update(value).digest("hex");
const scratch = () => fs.readdirSync(fs.realpathSync(os.tmpdir())).filter(name => name.startsWith("original-full-predicted-sql-")).sort();
function inventory(root) {
  return fs.readdirSync(root, { recursive: true }).sort().map(name => {
    const file = path.join(root, name), stat = fs.lstatSync(file);
    return [name, stat.mode, stat.ino, stat.nlink, stat.isFile() ? hash(fs.readFileSync(file)) : null];
  });
}
it("rejects forged private tickets without binding a ledger or accepting a callback", async () => {
  const ticket = Object.freeze({});
  assert.throws(() => readActiveOriginalFullRenewalTicket(ticket), /TICKET_REQUIRED/);
  await assert.rejects(consumeOriginalFullRenewalTicket({ ticket, comparison: {}, ledger: {} }), /TICKET_REQUIRED/);
  await assert.rejects(bindOriginalPilotTestFullRenewalTicket(ticket), /TICKET_REQUIRED/);
  await assert.rejects(clearOriginalPilotTestFullRenewalTicket(ticket), /TICKET_REQUIRED/);
});
it("caller-shaped or cloned normal results never qualify as fixed operation completion", () => {
  const result = { type: "ORIGINAL_FULL_NORMAL_RENEWAL_UNSIGNED_HELD_TEST_ONLY", unsignedBindings: 2,
    predictedSqlOnly: true, executionAuthority: false };
  assert.throws(() => assertOriginalFullNormalRenewalResult(result, {}));
  assert.throws(() => assertOriginalFullNormalRenewalResult(structuredClone(result), {}));
});
it("rejects proxy/getter/native operation substitutions without invoking them", async () => {
  let calls = 0;
  await assert.rejects(run(new Proxy({}, { getPrototypeOf() { calls++; return Object.prototype; } })));
  await assert.rejects(run({ get comparison() { calls++; return {}; } }));
  await assert.rejects(normalize({ get comparison() { calls++; return {}; } }));
  assert.equal(calls, 0);
});
describe.runIf(Boolean(fixtureRoot))("compared predicted-state normalization and normal-renewal refusal", () => {
  let comparison, root, original, ledgerFile, ledgerBefore, scratchBefore, generatedAt;
  beforeAll(async () => {
    const bytes = fs.readFileSync(path.join(fixtureRoot, "original-full-TEST-comparison-inputs.json"));
    assert.equal(hash(bytes), "b56e516134e0b60be9db314a4037e953bb70f240bfe031831bab2131e11d57ad");
    const retained = JSON.parse(bytes);
    assert.equal(retained.qualification, "UNQUALIFIED_OWNER_OBSERVATIONS_NOT_EXECUTION_PROOF");
    comparison = await assertOriginalFullPredictionConnection(retained.comparisonInput);
    const context = JSON.parse(fs.readFileSync(path.join(fixtureRoot, "runtime-context.json")));
    root = context.anchor.stateRoot; ledgerFile = context.anchor.ledgerPath;
    original = inventory(root); ledgerBefore = fs.readFileSync(ledgerFile); scratchBefore = scratch();
    generatedAt = new Date(Date.parse(readOriginalFullComparedModel(comparison).completedAt) + 1).toISOString();
  }, 15000);
  const unchanged = () => { assert.deepEqual(inventory(root), original); assert.deepEqual(fs.readFileSync(ledgerFile), ledgerBefore); assert.deepEqual(scratch(), scratchBefore); };
  it("uses the original normalizer on predicted SQL without consuming evaluation clocks or retaining scratch", async () => {
    const result = await normalize({ comparison, latestBefore: null, result: { status: 4, proof: {}, proofError: null, timedOut: false } });
    assert.equal(result.captureResult.status, 0); assert.equal(result.captureResult.runtimeExitCode, 4);
    assert.equal(result.predictedSqlOnly, true); assert.equal(result.executionAuthority, false); unchanged();
  });
  it.each(["old-full", "wrong-exit", "missing-proof", "proof-error", "timeout", "cloned-comparison", "caller-sql"])("refuses normalization %s and cleans scratch", async fault => {
    const input = { comparison, latestBefore: null, result: { status: 4, proof: {}, proofError: null, timedOut: false } };
    if (fault === "old-full") input.latestBefore = readOriginalFullComparedModel(comparison).attemptId;
    if (fault === "wrong-exit") input.result.status = 0;
    if (fault === "missing-proof") input.result.proof = null;
    if (fault === "proof-error") input.result.proofError = "TEST_REFUSAL";
    if (fault === "timeout") input.result.timedOut = true;
    if (fault === "cloned-comparison") input.comparison = structuredClone(comparison);
    if (fault === "caller-sql") input.sql = {};
    await assert.rejects(normalize(input)); unchanged();
  });
  it.each(["forged-ticket", "repeated-forgery", "cloned-comparison", "caller-sql", "callback", "missing-clock", "extra-clock", "stale-clock"])("refuses normal operation %s without authority or scratch retention", async fault => {
    const input = { comparison, ticket: Object.freeze({}), generatedAt, evaluationClocks: Array(12).fill(generatedAt) };
    if (fault === "repeated-forgery") await assert.rejects(run(input), /TICKET_REQUIRED/);
    if (fault === "cloned-comparison") input.comparison = structuredClone(comparison);
    if (fault === "caller-sql") input.sql = readOriginalFullComparedModel(comparison).sqlModel.expected;
    if (fault === "callback") input.operation = () => { throw Error("MUST_NOT_RUN"); };
    if (fault === "missing-clock") input.evaluationClocks.pop();
    if (fault === "extra-clock") input.evaluationClocks.push(generatedAt);
    if (fault === "stale-clock") input.generatedAt = new Date(Date.parse(generatedAt) + 60001).toISOString();
    await assert.rejects(run(input)); unchanged();
  });
});
