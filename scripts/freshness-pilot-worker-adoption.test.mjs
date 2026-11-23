// Inactive adoption-reader qualification. Software TEST keys prove no human adoption or production authority.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { signCatalogEnvelope } from "../shared/catalogEnvelopeSignature.js";
import { validateCurrent341WindowZeroAdmission } from "./option-b-current-inventory-operational.mjs";
import { collectWindowZeroAnchorPreflight, collectWindowZeroWorkerPreflight,
  inspectPreclaimWorkerAdoptionForTest, inspectWindowZeroWorkerPreflightForTest,
  PINNED_PRECLAIM_WORKER_ADOPTION_KEYS, PRECLAIM_WORKER_ADOPTION_FILE,
  PRECLAIM_WORKER_ADOPTION_KEY_ID as KEY_ID, WINDOW_ZERO_WORKER_ADOPTION_FILE,
  waitForWorkerAdoptionReplacement, workerSuccessorMatches } from "./freshness-pilot-protected-context.mjs";

const EXPECTED_PRODUCTION_PIN = Object.freeze({ [KEY_ID]: "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEfVeytrA3Po39w7TTnCgISclA4AbuiQnDd-i1KPaIgD8PREGgKESdmAabYKyXXRTz2gCYFCc_-KLJKxBSd25E2w" });
const roots = [], scope = "EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY", hash = value => crypto.createHash("sha256").update(value).digest("hex");
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true }); });
async function fixture() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "preclaim-context-TEST-")));
  fs.chmodSync(root, 0o700); roots.push(root);
  const now = Date.now(), iso = offset => new Date(now + offset).toISOString(), lifecycleId = "a6-" + "a".repeat(64);
  const bindings = { renewalRoot: root, stateRoot: path.join(root, "state"), selectionRoot: path.join(root, "selection"),
    ownerPrincipalId: "TEST-owner", ownerEpoch: 1, scope, configSha256: "1".repeat(64), descriptorSha256: "2".repeat(64),
    implementationCommit: "3".repeat(40), implementationInputDigest: "4".repeat(64),
    appSnapshotCommit: "5".repeat(40), applicationInputDigest: "6".repeat(64) };
  const identity = { authorityId: lifecycleId + "-e1", authorityEpoch: 1, unsignedAuthorityHash: "7".repeat(64) };
  const expected = { runtimeVersion: { id: "78cd8c43-c409-4dbf-b443-14c959a652fb", tag: "TEST-only", timestamp: iso(-60000) },
    publicCatalogCanonicalHash: "8".repeat(64), recordControl: { releaseId: "TEST-only-record-release",
      bundleCanonicalHash: "1".repeat(64), manifestBytesHash: "2".repeat(64), planCanonicalHash: "3".repeat(64),
      controlContractHash: "4".repeat(64), enforcementBundleHash: "5".repeat(64) },
    selection: { lifecycleId, scope, appSnapshotCommit: bindings.appSnapshotCommit, manifestDigest: "6".repeat(64),
      runtimeRootHash: "7".repeat(64), selectionHash: "8".repeat(64), sourceGroupsHash: "9".repeat(64), releaseBindingHash: "a".repeat(64) },
    authority: { ...identity, validFrom: iso(-60000), validUntil: iso(600000) },
    floor: { lifecycleId, sequence: 0, controlHash: null, active: identity },
    policyBindings: { issuancePolicyHash: "b".repeat(64), captureStandingPolicyHash: "c".repeat(64),
      recordJudgeDelegation: { status: "NOT_CONFIGURED", hash: null } } };
  const unsigned = { schemaVersion: 1, type: "pilot-worker-expected-adoption", adoptedAt: iso(-60000), expiresAt: iso(600000),
    bindings: structuredClone(bindings), expected, review: { independentReviewSha256: "d".repeat(64), humanDecisionSha256: "e".repeat(64) } };
  const pair = await crypto.webcrypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const privateKeyPkcs8 = Buffer.from(await crypto.webcrypto.subtle.exportKey("pkcs8", pair.privateKey)).toString("base64url");
  const pin = Buffer.from(await crypto.webcrypto.subtle.exportKey("spki", pair.publicKey)).toString("base64url");
  const file = path.join(root, PRECLAIM_WORKER_ADOPTION_FILE), pins = { [KEY_ID]: pin };
  const write = async (value = unsigned, keyId = KEY_ID, target = file) => {
    const signed = await signCatalogEnvelope(value, { privateKeyPkcs8, keyId });
    fs.writeFileSync(target, JSON.stringify(signed), { mode: 0o600 }); return signed;
  };
  const signed = await write();
  return { root, file, pins, unsigned, signed, write, input: { root, bindings }, now };
}
const inspect = (f, pins = f.pins) => inspectPreclaimWorkerAdoptionForTest(f.input, { pinnedKeys: pins });
it("pins only the adopted dedicated public identity while empty TEST pins skip an unsafe packet", async () => {
  const f = await fixture(); fs.unlinkSync(f.file); fs.symlinkSync("missing-target", f.file);
  const network = vi.spyOn(globalThis, "fetch").mockImplementation(() => { throw Error("no network"); });
  expect(PINNED_PRECLAIM_WORKER_ADOPTION_KEYS).toEqual(EXPECTED_PRODUCTION_PIN); expect(Object.isFrozen(PINNED_PRECLAIM_WORKER_ADOPTION_KEYS)).toBe(true);
  expect((await inspect(f, {})).result).toBeNull(); expect(network).not.toHaveBeenCalled();
});
it("validates one immutable TEST packet while keeping every production permission false", async () => {
  const f = await fixture(), before = fs.readFileSync(f.file), stat = fs.statSync(f.file, { bigint: true });
  const result = await inspect(f);
  expect(result.result.expected).toEqual(f.unsigned.expected); expect(result.result.packetSha256).toBe(hash(before));
  expect(result.mode).toBe("TEST_PACKET_INSPECTION_ONLY");
  for (const field of ["productionAdoptionAuthenticated", "executionAuthority", "claimAllowed", "launchAllowed"]) expect(result[field]).toBe(false);
  expect(Object.isFrozen(result.result.expected.authority)).toBe(true); expect(fs.readFileSync(f.file)).toEqual(before);
  expect(fs.statSync(f.file, { bigint: true }).mtimeNs).toBe(stat.mtimeNs);
  expect(PINNED_PRECLAIM_WORKER_ADOPTION_KEYS).toEqual(EXPECTED_PRODUCTION_PIN);
});

function initialWorkerPacket(f) {
  return { ...f.unsigned, type: "pilot-worker-window-zero-expected-adoption",
    expected: { ...f.unsigned.expected, authority: null, floor: null } };
}

it("holds window-zero anchor preflight before file or Worker access with no recorded source programme", async () => {
  const f = await fixture();
  const network = vi.spyOn(globalThis, "fetch").mockImplementation(() => { throw Error("no network"); });
  const missing = path.join(f.root, "missing");
  await expect(collectWindowZeroAnchorPreflight({ root: missing, stageDirectory: missing }))
    .rejects.toThrow("WINDOW_ZERO_PROGRAMME_NOT_RECORDED");
  expect(network).not.toHaveBeenCalled();
  expect(fs.existsSync(missing)).toBe(false);
});

it("refuses a copied window-zero preflight as a stage reconstruction basis", async () => {
  const f = await fixture();
  const basis = { type: "window-zero-anchor-readonly-preflight", executionAuthority: false, bindings: f.input.bindings };
  await expect(validateCurrent341WindowZeroAdmission({ bytes: Buffer.from("{}"), basis,
    applicationRoot: f.root, runtimeRoot: f.root })).rejects.toThrow("WINDOW_ZERO_STAGE_BASIS_REQUIRED");
});

it("joins one purpose-bound initial adoption and ABSENT read-only observation without creating authority", async () => {
  const f = await fixture(), packet = initialWorkerPacket(f);
  const file = path.join(f.root, WINDOW_ZERO_WORKER_ADOPTION_FILE);
  await f.write(packet, KEY_ID, file);
  const observe = vi.fn(async () => ({ authenticated: true, authorityState: "ABSENT", activeAuthorityCurrent: false }));
  const result = await inspectWindowZeroWorkerPreflightForTest(f.input, { pinnedKeys: f.pins, witness: observe });
  expect(result).toMatchObject({ type: "window-zero-worker-readonly-observation", mode: "TEST_PACKET_INSPECTION_ONLY",
    executionAuthority: false, claimAllowed: false, launchAllowed: false,
    observation: { authorityState: "ABSENT", activeAuthorityCurrent: false },
    adoption: { expected: packet.expected, packetSha256: hash(fs.readFileSync(file)) } });
  expect(observe).toHaveBeenCalledExactlyOnceWith({ root: f.input.bindings.selectionRoot, expected: packet.expected });
  const network = vi.spyOn(globalThis, "fetch").mockImplementation(() => { throw Error("no network"); });
  await expect(collectWindowZeroWorkerPreflight(f.input)).rejects.toThrow("WORKER_ADOPTION_SIGNATURE_INVALID");
  expect(network).not.toHaveBeenCalled();
  await f.write(packet); // An initial packet in the normal daily path must still refuse.
  await expect(inspect(f)).rejects.toThrow("WORKER_ADOPTION_PACKET_INVALID");
});

it.each(["daily packet", "initial packet with authority", "active observation", "unconfigured observation", "changed packet"])(
  "holds the first Worker proof for %s", async condition => {
    const f = await fixture(), file = path.join(f.root, WINDOW_ZERO_WORKER_ADOPTION_FILE);
    const packet = initialWorkerPacket(f);
    if (condition === "initial packet with authority") packet.expected.authority = f.unsigned.expected.authority;
    await f.write(condition === "daily packet" ? f.unsigned : packet, KEY_ID, file);
    const observe = vi.fn(async () => {
      if (condition === "changed packet") fs.appendFileSync(file, " ");
      return { authenticated: true, authorityState: condition === "active observation" ? "ACTIVE"
        : condition === "unconfigured observation" ? "UNCONFIGURED" : "ABSENT", activeAuthorityCurrent: false };
    });
    await expect(inspectWindowZeroWorkerPreflightForTest(f.input, { pinnedKeys: f.pins, witness: observe })).rejects.toThrow();
    expect(observe).toHaveBeenCalledTimes(["daily packet", "initial packet with authority"].includes(condition) ? 0 : 1);
  },
);
it.each(["type", "signature-key", "signature-value", "local-binding", "scope", "worker-epoch", "catalog-hash", "review"])(
  "rejects altered or mismatched packet %s", async field => {
    const f = await fixture(), value = structuredClone(f.signed);
    if (field === "type") value.type = "catalog-control-a6-authority-witness";
    if (field === "signature-key") value.signature.keyId = "catalog-key-is-not-adoption-key";
    if (field === "signature-value") value.signature.value = "A".repeat(86);
    if (field === "local-binding") value.bindings.implementationInputDigest = "f".repeat(64);
    if (field === "scope") value.expected.selection.scope = "OTHER";
    if (field === "worker-epoch") value.expected.floor.active.authorityEpoch = 2;
    if (field === "catalog-hash") value.expected.publicCatalogCanonicalHash = "invalid";
    if (field === "review") value.review.humanDecisionSha256 = null;
    fs.writeFileSync(f.file, JSON.stringify(value)); await expect(inspect(f)).rejects.toThrow();
  });
it("requires the separately pinned signer rather than any cryptographic signature", async () => {
  const f = await fixture(), other = await fixture();
  await expect(inspect(f, other.pins)).rejects.toThrow("WORKER_ADOPTION_SIGNATURE_INVALID");
  await expect(inspect(f, PINNED_PRECLAIM_WORKER_ADOPTION_KEYS)).rejects.toThrow("WORKER_ADOPTION_SIGNATURE_INVALID");
});
it.each(["future", "expired"])("rejects a newly signed %s adoption", async condition => {
  const f = await fixture(), value = structuredClone(f.unsigned);
  if (condition === "future") value.adoptedAt = new Date(f.now + 300000).toISOString();
  else value.expiresAt = new Date(f.now - 1).toISOString();
  await f.write(value); await expect(inspect(f)).rejects.toThrow("WORKER_ADOPTION_NOT_CURRENT");
});
it.each(["symlink", "hardlink", "public-mode"])("rejects unsafe packet custody %s", async kind => {
  const f = await fixture();
  if (kind === "symlink") { const target = path.join(f.root, "other.json"); fs.renameSync(f.file, target); fs.symlinkSync(target, f.file); }
  if (kind === "hardlink") fs.linkSync(f.file, path.join(f.root, "alias.json"));
  if (kind === "public-mode") fs.chmodSync(f.file, 0o644);
  await expect(inspect(f)).rejects.toThrow("PROTECTED_FILE_REQUIRED");
});
it.each(["replace-file", "wall-drift", "expiry"])("rechecks custody and clock after crypto await: %s", async kind => {
  const f = await fixture(), subtle = crypto.webcrypto.subtle, original = subtle.verify.bind(subtle);
  if (kind !== "replace-file") vi.useFakeTimers({ toFake: ["Date"] });
  vi.spyOn(subtle, "verify").mockImplementation(async (...args) => {
    const checked = await original(...args);
    if (kind === "replace-file") { fs.renameSync(f.file, path.join(f.root, "retained-original.json")); fs.writeFileSync(f.file, JSON.stringify(f.signed), { mode: 0o600 }); }
    else vi.setSystemTime(f.now + (kind === "expiry" ? 600001 : 10000));
    return checked;
  });
  await expect(inspect(f)).rejects.toThrow(kind === "replace-file" ? "PROTECTED_INPUT_CHANGED" : "WORKER_ADOPTION_OBSERVATION_INTERRUPTED");
});
it("rejects getters/proxies, extra caller paths and copied public inspection as a new authority input", async () => {
  const f = await fixture(); let calls = 0;
  const getter = { ...f.input }; Object.defineProperty(getter, "bindings", { enumerable: true, get() { calls++; return f.input.bindings; } });
  const proxy = new Proxy({}, { ownKeys() { calls++; return []; } });
  for (const input of [getter, proxy, { ...f.input, packetFile: f.file }, JSON.parse(JSON.stringify(await inspect(f)))])
    await expect(inspectPreclaimWorkerAdoptionForTest(input, { pinnedKeys: f.pins })).rejects.toThrow();
  expect(calls).toBe(0);
  await expect(inspectPreclaimWorkerAdoptionForTest({ ...f.input, root: path.resolve(".") }, { pinnedKeys: f.pins })).rejects.toThrow();
});
it.each(["expiry", "wall-drift", "packet-change"])("keeps adoption current across the shared witness composition: %s", async kind => {
  const f = await fixture(); let calls = 0;
  if (kind === "expiry") await f.write({ ...f.unsigned, expiresAt: new Date(Date.now() + 300).toISOString() });
  if (kind === "wall-drift") vi.useFakeTimers({ toFake: ["Date"] });
  const witness = async () => {
    calls++;
    if (kind === "expiry") await new Promise(resolve => setTimeout(resolve, 400));
    else if (kind === "wall-drift") vi.setSystemTime(f.now + 10000);
    else fs.appendFileSync(f.file, " ");
    return { authenticated: true }; // A TEST assertion cannot confer authority.
  };
  await expect(inspectPreclaimWorkerAdoptionForTest(f.input, { pinnedKeys: f.pins, witness })).rejects.toThrow(
    kind === "expiry" ? "WORKER_ADOPTION_NOT_CURRENT" : kind === "wall-drift" ? "WORKER_ADOPTION_OBSERVATION_INTERRUPTED" : "PROTECTED_INPUT_CHANGED");
  expect(calls).toBe(1); expect(PINNED_PRECLAIM_WORKER_ADOPTION_KEYS).toEqual(EXPECTED_PRODUCTION_PIN);
});

it("joins one atomic replacement signed by the disposable adoption identity to the exact prior packet and presence attempt", async () => {
  const f = await fixture(), prior = (await inspect(f)).result;
  const request = { predecessorPacketSha256: prior.packetSha256, predecessorVersion: prior.expected.runtimeVersion,
    presenceAttemptSha256: "a".repeat(64), requestedAt: new Date(f.now - 100).toISOString(),
    expiresAt: new Date(Date.now() + 4000).toISOString() };
  const successor = structuredClone(f.unsigned);
  successor.schemaVersion = 2;
  successor.successorOf = { predecessorPacketSha256: prior.packetSha256, presenceAttemptSha256: request.presenceAttemptSha256 };
  successor.adoptedAt = new Date(f.now).toISOString();
  successor.expected.runtimeVersion = { id: "5d65eef9-c088-4976-87b3-0de4d679200d", tag: "TEST-successor", timestamp: successor.adoptedAt };
  successor.expected.recordControl.manifestBytesHash = "f".repeat(64);
  request.recordControl = structuredClone(successor.expected.recordControl);
  await f.write(successor, KEY_ID, path.join(f.root, "replacement.json"));
  // Prepare the signed bytes before opening the bounded filesystem-notification wait.
  const waiting = waitForWorkerAdoptionReplacement(f.root, prior.packetSha256, request.expiresAt);
  fs.renameSync(path.join(f.root, "replacement.json"), f.file);
  const replacement = await waiting, adopted = (await inspect(f)).result;
  const continuity = "3".repeat(64);
  const next = { associationSuccessorContinuitySha256: continuity, workerAdoption: adopted };
  expect(workerSuccessorMatches(request, continuity, next, replacement)).toBe(true);
  const wrong = "0".repeat(64);
  expect(workerSuccessorMatches(request, wrong, next, replacement)).toBe(false);
  expect(workerSuccessorMatches(request, continuity, next, wrong)).toBe(false);
  expect(workerSuccessorMatches({ ...request, recordControl: prior.expected.recordControl }, continuity, next, replacement)).toBe(false);
  expect(workerSuccessorMatches({ ...request, predecessorPacketSha256: wrong }, continuity, next, replacement)).toBe(false);
  expect(workerSuccessorMatches({ ...request, presenceAttemptSha256: wrong }, continuity, next, replacement)).toBe(false);
  expect(workerSuccessorMatches({ ...request, requestedAt: new Date(f.now + 1).toISOString() }, continuity, next, replacement)).toBe(false);
  expect(workerSuccessorMatches({ ...request, predecessorVersion: adopted.expected.runtimeVersion }, continuity, next, replacement)).toBe(false);
  expect(PINNED_PRECLAIM_WORKER_ADOPTION_KEYS).toEqual(EXPECTED_PRODUCTION_PIN);
});

it("rejects a signed successor with an incomplete predecessor link", async () => {
  const f = await fixture();
  await f.write({ ...f.unsigned, schemaVersion: 2, successorOf: { predecessorPacketSha256: "a".repeat(64) } });
  await expect(inspect(f)).rejects.toThrow("WORKER_ADOPTION_SUCCESSOR_INVALID");
});

it("holds an unchanged packet until the bounded deadline", async () => {
  const f = await fixture(), prior = (await inspect(f)).result;
  await expect(waitForWorkerAdoptionReplacement(f.root, prior.packetSha256,
    new Date(Date.now() + 50).toISOString())).rejects.toMatchObject({ code: "WORKER_ADOPTION_HANDOFF_TIMEOUT" });
});
