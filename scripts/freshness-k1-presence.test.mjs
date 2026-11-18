import crypto from "node:crypto";
import fs from "node:fs";
import { describe, it, expect, vi } from "vitest";
import { canonicalCatalogJson, signCatalogEnvelope } from "../shared/catalogEnvelopeSignature.js";
import { K1_TOUCHID_KEY_ID, validateK1PresenceChallenge, k1PresencePayload,
  inspectK1PresenceSignature, inspectHistoricalK1Presence, inspectProductionK1Route, inspectK1ProviderAdoptionCandidate, inspectProductionK1Provider } from "./freshness-k1-presence.mjs";

const challenge = () => ({ schemaVersion: 1, type: "pilot-k1-presence-challenge",
  purpose: "APPROVE_ONE_TODAY_CYCLE_AND_TWO_ANCHOR_RECORDS", signingPath: "K1_SUPERVISED",
  scope: "EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY", civilDate: "2026-10-14",
  ownerPrincipalId: "TEST-presence-owner", ownerEpoch: 1, configSha256: "a".repeat(64),
  stageDigest: "b".repeat(64), manifestDigest: "c".repeat(64), tupleDigest: "d".repeat(64),
  authorityDigest: "e".repeat(64), floorDigest: "f".repeat(64), sourceWindowDigest: "0".repeat(64),
  nonce: "1".repeat(64), appSnapshotCommit: "2".repeat(40), implementationCommit: "3".repeat(40),
  issuedAt: "2026-10-14T13:00:00.000Z", expiresAt: "2026-10-14T13:20:00.000Z" });
const now = new Date("2026-10-14T13:01:00.000Z");
async function signed(overrides = {}) {
  const pair = await crypto.webcrypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const privateKeyPkcs8 = Buffer.from(await crypto.webcrypto.subtle.exportKey("pkcs8", pair.privateKey)).toString("base64url");
  const pin = Buffer.from(await crypto.webcrypto.subtle.exportKey("spki", pair.publicKey)).toString("base64url");
  const expectedChallenge = { ...challenge(), ...overrides };
  const receipt = await signCatalogEnvelope(expectedChallenge, { privateKeyPkcs8, keyId: K1_TOUCHID_KEY_ID });
  return { expectedChallenge, receipt, pinnedKeys: { [K1_TOUCHID_KEY_ID]: pin }, now };
}
describe("inactive K1 Touch ID challenge foundation", () => {
  it("preserves exact immutable flat binding and fixed human-specific signature domain", () => {
    const value = challenge(), validated = validateK1PresenceChallenge(value, now);
    expect(validated).toEqual(value); expect(Object.isFrozen(validated)).toBe(true);
    value.tupleDigest = "9".repeat(64); expect(validated.tupleDigest).toBe("d".repeat(64));
    expect(k1PresencePayload(validated)).toMatch(/^CatalystCash\/catalog-envelope\/v1\nECDSA-P256-SHA256\ncatalystcash-k1-touchid-v1\n\{/);
  });
  it.each(["purpose", "type", "signingPath", "scope"])("refuses wrong domain field %s", field => {
    expect(() => validateK1PresenceChallenge({ ...challenge(), [field]: "OTHER" }, now)).toThrow("K1_DOMAIN");
  });
  it("refuses extra/missing/symbol/accessor/nonplain fields without invoking getters", () => {
    const extra = { ...challenge(), approved: true }, missing = challenge(); delete missing.nonce;
    const symbol = { ...challenge(), [Symbol("authority")]: true };
    let calls = 0; const getter = challenge();
    Object.defineProperty(getter, "tupleDigest", { enumerable: true, get() { calls += 1; return "a".repeat(64); } });
    for (const input of [extra, missing, symbol, getter, Object.assign(Object.create(null), challenge())])
      expect(() => validateK1PresenceChallenge(input, now)).toThrow("K1_CHALLENGE_SHAPE");
    expect(calls).toBe(0);
  });
  it.each([
    ["nonce", "a".repeat(63)], ["authorityDigest", "A".repeat(64)], ["appSnapshotCommit", "a".repeat(39)],
    ["ownerPrincipalId", "owner\\newline"], ["ownerEpoch", true], ["ownerEpoch", 2147483648],
  ])("refuses invalid exact binding %s=%s", (field, value) => {
    expect(() => validateK1PresenceChallenge({ ...challenge(), [field]: value }, now)).toThrow();
  });
  it.each([
    ["2026-10-14T13:00:00.000Z", "2026-10-14T13:00:00.000Z"],
    ["2026-10-14T13:00:00.000Z", "2026-10-14T13:30:00.001Z"],
    ["2026-10-14T12:59:59.999Z", "2026-10-14T13:20:00.000Z"],
    ["2026-10-15T03:50:00.000Z", "2026-10-15T04:10:00.000Z"],
    ["2026-10-14T13:00:00Z", "2026-10-14T13:20:00.000Z"],
  ])("refuses non-today/same-day or overlong interval %s/%s", (issuedAt, expiresAt) => {
    expect(() => validateK1PresenceChallenge({ ...challenge(), issuedAt, expiresAt }, now)).toThrow();
  });
  it.each(["2026-10-14T12:59:59.999Z", "2026-10-14T13:20:00.000Z", "2026-10-15T13:01:00.000Z"])(
    "refuses not-current clock %s", clock => {
      expect(() => validateK1PresenceChallenge(challenge(), new Date(clock))).toThrow("K1_NOT_CURRENT_TODAY");
    });
  it("validates EST/EDT today boundaries without historical catch-up", () => {
    for (const [civilDate, issuedAt] of [["2026-01-14", "2026-01-14T14:00:00.000Z"],
      ["2026-07-14", "2026-07-14T13:00:00.000Z"]]) {
      const expiresAt = new Date(Date.parse(issuedAt) + 1200000).toISOString();
      expect(validateK1PresenceChallenge({ ...challenge(), civilDate, issuedAt, expiresAt }, new Date(issuedAt)).civilDate).toBe(civilDate);
    }
    expect(() => validateK1PresenceChallenge(challenge(), new Date(NaN))).toThrow("K1_CLOCK");
  });
  it("inspects TEST-key cryptographic match while refusing all presence/claim authority", async () => {
    const input = await signed(), result = await inspectK1PresenceSignature(input);
    expect(result.valid).toBe(true); expect(result.executionAuthority).toBe(false);
    expect(result.humanPresenceQualified).toBe(false); expect(result.claimAllowed).toBe(false);
    const copy = await inspectK1PresenceSignature({ ...input, receipt: JSON.parse(JSON.stringify(input.receipt)) });
    expect(copy.valid).toBe(true); expect(copy.claimAllowed).toBe(false);
  });
  it("historical inspection cannot adopt a supplied TEST key or turn an old signature into current presence",async()=>{
    const input=await signed();
    await expect(inspectHistoricalK1Presence({challenge:input.expectedChallenge,receipt:input.receipt,
      publicKeySpki:input.pinnedKeys[K1_TOUCHID_KEY_ID]})).rejects.toThrow("K1_HISTORICAL_PIN");
    const actualPin="MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEbRsHPlGNCR_C-Tzbpcom8liP_C1aJiW8LtO8zeG_XvFCt1K_W1NRkiwLkqy1MXh3SWbqMIsnxbg6f8DVEmvr2Q";
    const result=await inspectHistoricalK1Presence({challenge:input.expectedChallenge,receipt:input.receipt,publicKeySpki:actualPin});
    expect(result.valid).toBe(false);expect(result.historicalOnly).toBe(true);
    expect(result.currentPresenceQualified).toBe(false);expect(result.executionAuthority).toBe(false);
  });
  it("refuses changed tuple/nonce/key/domain and missing actual inspection clock", async () => {
    const input = await signed();
    for (const field of ["tupleDigest", "nonce", "sourceWindowDigest", "floorDigest"])
      await expect(inspectK1PresenceSignature({ ...input, receipt: { ...input.receipt, [field]: "9".repeat(64) } })).rejects.toThrow("K1_RECEIPT_BINDING");
    await expect(inspectK1PresenceSignature({ ...input, receipt: { ...input.receipt,
      signature: { ...input.receipt.signature, keyId: "other-key" } } })).rejects.toThrow("K1_RECEIPT_BINDING");
    await expect(inspectK1PresenceSignature({ ...input, now: null })).rejects.toThrow("K1_CLOCK");
    await expect(inspectK1PresenceSignature({ ...input, receipt: { ...input.receipt, approved: true } })).rejects.toThrow("K1_CHALLENGE_SHAPE");
  });
  it("refuses invalid or unpinned signature without granting even a claim", async () => {
    const input = await signed();
    const missing = await inspectK1PresenceSignature({ ...input, pinnedKeys: {} });
    const broken = await inspectK1PresenceSignature({ ...input, receipt: { ...input.receipt,
      signature: { ...input.receipt.signature, value: "A".repeat(86) } } });
    expect(missing.valid).toBe(false); expect(broken.valid).toBe(false);
    expect(missing.claimAllowed).toBe(false); expect(broken.executionAuthority).toBe(false);
  });
  it("genuine A/B receipt substitution during key import cannot validate the wrong challenge", async () => {
    const inputA = await signed(), inputB = await signed({ floorDigest: "4".repeat(64) });
    const mutable = { ...inputA.receipt, signature: { ...inputB.receipt.signature } };
    const subtle = globalThis.crypto.subtle, originalImport = subtle.importKey.bind(subtle);
    let imports = 0;
    const spy = vi.spyOn(subtle, "importKey").mockImplementation((...args) => {
      imports++; Object.assign(mutable, inputB.receipt); return originalImport(...args);
    });
    let result;
    try { result = await inspectK1PresenceSignature({ ...inputA, receipt: mutable, pinnedKeys: inputB.pinnedKeys }); }
    finally { spy.mockRestore(); }
    expect(imports).toBe(1); expect(mutable.floorDigest).toBe(inputB.expectedChallenge.floorDigest);
    expect(result).toMatchObject({ valid: false, executionAuthority: false, humanPresenceQualified: false, claimAllowed: false });
    expect(await inspectK1PresenceSignature(inputB)).toMatchObject({ valid: true, claimAllowed: false });
  });
  it("flat challenge and receipt snapshots read data descriptors rather than Proxy get traps", async () => {
    const input = await signed(); let reads = 0;
    const trap = value => new Proxy(value, { get() { reads++; throw new Error("get trap must not execute"); } });
    expect(validateK1PresenceChallenge(trap(input.expectedChallenge), now)).toEqual(input.expectedChallenge);
    const receipt = trap({ ...input.receipt, signature: trap(input.receipt.signature) });
    expect(await inspectK1PresenceSignature({ ...input, receipt, expectedChallenge: trap(input.expectedChallenge) }))
      .toMatchObject({ valid: true, claimAllowed: false, humanPresenceQualified: false });
    expect(reads).toBe(0);
  });
  it("the supervised pin alone leaves inspection on HOLD without invoking a helper", () => {
    expect(inspectProductionK1Route()).toMatchObject({ status: "HOLD", code: 78, pinnedHumanKeys: 1,
      executionAuthority: false, claimAllowed: false, nativeHelperInvoked: false });
  });

  it("schema2 includes the complete-context digest in the immutable signed challenge", async () => {
    const input = await signed({ schemaVersion: 2, contextDigest: "4".repeat(64) });
    const validated = validateK1PresenceChallenge(input.expectedChallenge, now);
    expect(validated.contextDigest).toBe("4".repeat(64));
    expect(k1PresencePayload(validated)).toContain('"contextDigest":"' + "4".repeat(64) + '"');
    expect(await inspectK1PresenceSignature(input)).toMatchObject({ valid: true, executionAuthority: false,
      humanPresenceQualified: false, claimAllowed: false });
  });
  it.each(["missing", "short", "uppercase", "extra-legacy", "wrong-version"])("refuses schema2 context %s", kind => {
    const input = { ...challenge(), schemaVersion: 2, contextDigest: "4".repeat(64) };
    if (kind === "missing") delete input.contextDigest;
    if (kind === "short") input.contextDigest = "4".repeat(63);
    if (kind === "uppercase") input.contextDigest = "A".repeat(64);
    if (kind === "extra-legacy") input.schemaVersion = 1;
    if (kind === "wrong-version") input.schemaVersion = 3;
    expect(() => validateK1PresenceChallenge(input, now)).toThrow();
  });
  it("context and version changes cannot reuse a valid signed receipt", async () => {
    const input = await signed({ schemaVersion: 2, contextDigest: "4".repeat(64) });
    await expect(inspectK1PresenceSignature({ ...input,
      expectedChallenge: { ...input.expectedChallenge, contextDigest: "5".repeat(64) } })).rejects.toThrow("K1_RECEIPT_BINDING");
    const legacy = await signed();
    await expect(inspectK1PresenceSignature({ ...input, receipt: legacy.receipt })).rejects.toThrow("K1_RECEIPT_BINDING");
    const changedReceipt = { ...input.receipt, contextDigest: "5".repeat(64) };
    expect(await inspectK1PresenceSignature({ ...input, expectedChallenge: { ...input.expectedChallenge, contextDigest: "5".repeat(64) },
      receipt: changedReceipt })).toMatchObject({ valid: false, claimAllowed: false });
  });
});

// Software-generated public keys below are format fixtures, never enrollment or presence proof.
function providerCandidate() {
  const { publicKey } = crypto.generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const der = publicKey.export({ type: "spki", format: "der" });
  const build = { canonicalPath: "/TEST/k1-touchid-helper", binarySha256: "a".repeat(64), sourceSha256: "b".repeat(64),
    sourceGitCommit: "c".repeat(40), sourceGitTree: "d".repeat(40), architecture: "arm64",
    buildRecordSha256: "e".repeat(64), buildCommandSha256: "f".repeat(64), compilerVersion: "TEST Swift",
    sdkVersion: "TEST SDK", linkedFrameworksSha256: "1".repeat(64), codeSigningIdentitySha256: null };
  return { schemaVersion: 1, type: "k1-public-provider-adoption", signingPath: "K1_SUPERVISED", launchProtocol: 2,
    ownerPrincipalId: "TEST-owner", ownerEpoch: 1, deviceBindingSha256: "2".repeat(64), accountBindingSha256: "3".repeat(64),
    adoptedAt: "2026-10-19T13:00:00.000Z", expiresAt: "2026-10-20T13:00:00.000Z",
    key: { keyId: K1_TOUCHID_KEY_ID, algorithm: "ECDSA-P256-SHA256", publicKeySpki: der.toString("base64url"),
      publicKeySpkiSha256: crypto.createHash("sha256").update(der).digest("hex"),
      applicationTag: "com.catalystcash.freshness.k1.touchid.v1", tokenId: "SecureEnclave",
      accessControl: "biometryCurrentSet|privateKeyUsage", accessibility: "WhenUnlockedThisDeviceOnly", touchIDReuseSeconds: 0 },
    ceremony: { requestSha256: "4".repeat(64), publicRecordSha256: "5".repeat(64),
      independentReviewSha256: "6".repeat(64), humanAdoptionSha256: "7".repeat(64) },
    helper: { ...build }, capability: { ...build } };
}
describe("untrusted K1 public adoption record contract", () => {
  it("snapshots the exact complete public format without authenticating any declared ceremony or custody", () => {
    const candidate = providerCandidate(), result = inspectK1ProviderAdoptionCandidate(candidate);
    expect(result).toMatchObject({ formatValid: true, providerAdopted: false, custodyAuthenticated: false,
      humanPresenceQualified: false, executionAuthority: false, claimAllowed: false, nativeHelperInvoked: false,
      productionDispatchQualified: false });
    for (const part of [result, result.record, result.record.key, result.record.ceremony, result.record.helper, result.record.capability])
      expect(Object.isFrozen(part)).toBe(true);
    expect(result.recordSha256).toBe(crypto.createHash("sha256").update(canonicalCatalogJson(candidate)).digest("hex"));
    candidate.ownerEpoch = 2; candidate.key.applicationTag = "OTHER"; candidate.helper.binarySha256 = "8".repeat(64);
    expect(result.record.ownerEpoch).toBe(1); expect(result.record.key.applicationTag).toBe("com.catalystcash.freshness.k1.touchid.v1");
    expect(result.record.helper.binarySha256).toBe("a".repeat(64));
  });
  it("refuses unknown/private/accessor/symbol and missing nested fields without invoking getters", () => {
    const invalid = [], extra = providerCandidate(), missing = providerCandidate(), accessor = providerCandidate();
    extra.key.privateKeyPkcs8 = "FORBIDDEN"; delete missing.ceremony.humanAdoptionSha256;
    let calls = 0; Object.defineProperty(accessor.helper, "canonicalPath", { enumerable: true, get() { calls++; return "/TEST/helper"; } });
    invalid.push(extra, missing, accessor, { ...providerCandidate(), [Symbol("permit")]: true },
      { ...providerCandidate(), helper: Object.assign(Object.create(null), providerCandidate().helper) });
    for (const candidate of invalid) expect(() => inspectK1ProviderAdoptionCandidate(candidate)).toThrow("K1_PROVIDER_ADOPTION_SHAPE");
    expect(calls).toBe(0);
  });
  it.each(["schemaVersion", "type", "signingPath", "launchProtocol", "ownerPrincipalId", "ownerEpoch"])(
    "refuses invalid domain/owner %s", field => {
      const candidate = providerCandidate(); candidate[field] = field === "ownerEpoch" ? true : field === "ownerPrincipalId" ? "INVALID OWNER" : "OTHER";
      expect(() => inspectK1ProviderAdoptionCandidate(candidate)).toThrow("K1_PROVIDER_ADOPTION_DOMAIN");
    });
  it.each(["keyId", "algorithm", "applicationTag", "tokenId", "accessControl", "accessibility", "touchIDReuseSeconds"])(
    "refuses weaker or different declared custody %s", field => {
      const candidate = providerCandidate(); candidate.key[field] = field === "touchIDReuseSeconds" ? 1 : "OTHER";
      expect(() => inspectK1ProviderAdoptionCandidate(candidate)).toThrow("K1_PROVIDER_ADOPTION_CUSTODY");
    });
  it("refuses public key/hash substitution, noncanonical DER/base64url and other curves", () => {
    const changed = providerCandidate(); changed.key.publicKeySpki = providerCandidate().key.publicKeySpki;
    const padded = providerCandidate(); padded.key.publicKeySpki += "=";
    const trailing = providerCandidate(), bytes = Buffer.concat([Buffer.from(trailing.key.publicKeySpki, "base64url"), Buffer.from([0])]);
    trailing.key.publicKeySpki = bytes.toString("base64url"); trailing.key.publicKeySpkiSha256 = crypto.createHash("sha256").update(bytes).digest("hex");
    const otherCurve = providerCandidate(), { publicKey } = crypto.generateKeyPairSync("ec", { namedCurve: "secp256k1" });
    const otherDer = publicKey.export({ type: "spki", format: "der" }); otherCurve.key.publicKeySpki = otherDer.toString("base64url");
    otherCurve.key.publicKeySpkiSha256 = crypto.createHash("sha256").update(otherDer).digest("hex");
    for (const candidate of [changed, padded, trailing, otherCurve])
      expect(() => inspectK1ProviderAdoptionCandidate(candidate)).toThrow("K1_PROVIDER_ADOPTION_KEY");
  });
  it("refuses missing digest/provenance, ambiguous paths, unknown architecture and inconsistent declared windows", () => {
    for (const edit of [c => c.deviceBindingSha256 = "A".repeat(64), c => c.accountBindingSha256 = "0",
      c => c.ceremony.independentReviewSha256 = null, c => c.helper.buildCommandSha256 = "0",
      c => c.capability.linkedFrameworksSha256 = "0", c => c.helper.sourceGitTree = "0",
      c => c.capability.canonicalPath = "/TEST/../helper", c => c.helper.canonicalPath = "relative",
      c => c.helper.canonicalPath = "/TEST/helper\n", c => c.helper.architecture = "universal",
      c => c.capability.compilerVersion = "", c => c.capability.codeSigningIdentitySha256 = "0",
      c => c.expiresAt = c.adoptedAt, c => c.expiresAt = "2026-10-18T13:00:00.000Z"]) {
      const candidate = providerCandidate(); edit(candidate);
      expect(() => inspectK1ProviderAdoptionCandidate(candidate)).toThrow();
    }
    const candidate = providerCandidate(); candidate.helper.codeSigningIdentitySha256 = "8".repeat(64);
    expect(inspectK1ProviderAdoptionCandidate(candidate).record.helper.codeSigningIdentitySha256).toBe("8".repeat(64));
  });
  it("cannot self-adopt by valid candidate, claimed hash, capability data, env or production arguments", () => {
    const candidate = inspectK1ProviderAdoptionCandidate(providerCandidate()); let reads = 0;
    const supplied = new Proxy(candidate, { get() { reads++; throw new Error("production must ignore caller claims"); } });
    const before = process.env.CATALYST_K1_PROVIDER_ADOPTION; process.env.CATALYST_K1_PROVIDER_ADOPTION = candidate.recordSha256;
    try {
      for (const argument of [candidate, candidate.record, candidate.recordSha256, supplied])
        expect(inspectProductionK1Provider(argument)).toMatchObject({ status: "HOLD", providerAdoptions: 1,
          nativeHelperInvoked: false, providerAdopted: false, executionAuthority: false, claimAllowed: false });
    } finally { if (before === undefined) delete process.env.CATALYST_K1_PROVIDER_ADOPTION; else process.env.CATALYST_K1_PROVIDER_ADOPTION = before; }
    expect(reads).toBe(0);
    expect(() => inspectK1ProviderAdoptionCandidate({ schemaVersion: 2, type: "k1-readonly-device-capability" }))
      .toThrow("K1_PROVIDER_ADOPTION_SHAPE");
    expect(inspectProductionK1Route()).toMatchObject({ status: "HOLD", pinnedHumanKeys: 1, claimAllowed: false });
  });
});

function approvalProfileCandidate() {
  const value = providerCandidate(); value.schemaVersion = 2;
  const requirement = "cFACAQGwSzAJDARjY2F0AgEAMAkMBGNvbXACAQEwKAwEcmVxc7AgMB4MBmNkaGFzaAQUaZ0J7d1dNWVeSrGIfiaO42BZLhAwCQwEdmVycwIBAQ==";
  value.approvalLaunch = { profile: "K1_SOURCE_ADOPTED_APPROVAL_V1", codeDirectoryHash: "699d09eddd5d35655e4ab1887e268ee360592e10",
    codeDirectoryHashKind: "APPLE_CDHASH_SHA256_TRUNCATED_20_BYTES", launchRequirementBase64: requirement,
    launchRequirementSha256: crypto.createHash("sha256").update(Buffer.from(requirement, "base64")).digest("hex"),
    supervisorSourceSha256: crypto.createHash("sha256").update(fs.readFileSync(new URL("./native/freshness-k1-production-approval-supervisor.jxa.js", import.meta.url))).digest("hex") };
  return value;
}
describe("C210 untrusted schema2 approval launch profile", () => {
  it("preserves schema1 and snapshots a complete closed public profile without authenticating image or adoption", () => {
    expect(inspectK1ProviderAdoptionCandidate(providerCandidate())).toMatchObject({ approvalProfileFormatValid: false });
    const input = approvalProfileCandidate(), checked = inspectK1ProviderAdoptionCandidate(input);
    expect(checked).toMatchObject({ approvalProfileFormatValid: true, formatValid: true, providerAdopted: false,
      productionDispatchQualified: false, nativeHelperInvoked: false, claimAllowed: false });
    expect(Object.isFrozen(checked.record.approvalLaunch)).toBe(true);
    input.approvalLaunch.codeDirectoryHash = "1".repeat(40);
    expect(checked.record.approvalLaunch.codeDirectoryHash).toBe("699d09eddd5d35655e4ab1887e268ee360592e10");
  });
  it.each(["version1-extra", "missing", "extra", "accessor"])("refuses %s profile shape without evaluating accessors", kind => {
    const input = approvalProfileCandidate(); let calls = 0;
    if (kind === "version1-extra") input.schemaVersion = 1;
    if (kind === "missing") delete input.approvalLaunch;
    if (kind === "extra") input.approvalLaunch.nativeArgs = ["--capabilities"];
    if (kind === "accessor") Object.defineProperty(input.approvalLaunch, "launchRequirementBase64",
      { enumerable: true, get() { calls++; return ""; } });
    expect(() => inspectK1ProviderAdoptionCandidate(input)).toThrow("K1_PROVIDER_ADOPTION_SHAPE"); expect(calls).toBe(0);
  });
  it.each(["profile", "cdHash", "kind", "base64", "empty", "noncanonical", "oversize", "hash", "script"])(
    "refuses invalid %s public launch data", kind => {
      const input = approvalProfileCandidate(), p = input.approvalLaunch;
      if (kind === "profile") p.profile = "CALLER_DYNAMIC";
      if (kind === "cdHash") p.codeDirectoryHash = "A".repeat(40);
      if (kind === "kind") p.codeDirectoryHashKind = "WHOLE_FILE_SHA256";
      if (kind === "base64") p.launchRequirementBase64 += "\n";
      if (kind === "empty") p.launchRequirementBase64 = "";
      if (kind === "noncanonical") p.launchRequirementBase64 = "Zh==";
      if (kind === "oversize") p.launchRequirementBase64 = Buffer.alloc(4097).toString("base64");
      if (kind === "hash") p.launchRequirementSha256 = "a".repeat(64);
      if (kind === "script") p.supervisorSourceSha256 = "b".repeat(64);
      expect(() => inspectK1ProviderAdoptionCandidate(input)).toThrow("K1_PROVIDER_APPROVAL_PROFILE_INVALID");
    });
});
