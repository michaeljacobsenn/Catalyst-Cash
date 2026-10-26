// C208 conditional software branches only. A copied module below substitutes source adoptions,
// public keys, fixed image bytes and native capability transport. Its result cannot authenticate
// in the original module; no human ceremony, helper dispatch, key access or production claim occurs.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { observeProductionK1Provider, inspectProductionK1ProviderObservationOrigin,
  K1_TOUCHID_KEY_ID } from "./freshness-k1-presence.mjs";
import { scanGeneratedContent } from "./scan-generated-content.mjs";
const original = new URL("./freshness-k1-presence.mjs", import.meta.url);
const originalText = fs.readFileSync(original, "utf8");
const roots = [], domain = Symbol.for("CatalystCash.C208.TEST_ONLY_SUBSTITUTED_CAPABILITY");
const sha = value => crypto.createHash("sha256").update(value).digest("hex");
const once = (text, a, b) => {
  if (text.split(a).length !== 2) throw Error("C208_EXACT_TEST_SOURCE_ANCHOR_REQUIRED");
  return text.replace(a, b);
};
afterEach(() => {
  delete globalThis[domain]; vi.restoreAllMocks();
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});
async function fixture({ alter = () => {}, omitPin = false } = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "k1-provider-TEST-C208-"))); roots.push(root);
  const helper = path.join(root, "TEST-adopted-approval-image"), capability = path.join(root, "TEST-capability-image");
  fs.writeFileSync(helper, "INERT TEST APPROVAL IMAGE; NEVER EXECUTED\n", { mode: 0o600 });
  const capabilityBytes = "INERT TEST CAPABILITY IMAGE; TRANSPORT SUBSTITUTED\n";
  fs.writeFileSync(capability, capabilityBytes, { mode: 0o600 });
  const config = { schemaVersion: 1, type: "pilot-anchor-renewal", activation: "INACTIVE", signingPath: "K1_SUPERVISED",
    stateRoot: root, ledgerPath: path.join(root, "ledger-not-opened"), appSnapshotCommit: "a".repeat(40),
    ownerPrincipalId: "C208-TEST-owner", ownerEpoch: 1, expectedHosts: ["onepay.com", "paypal.com"],
    expectedSourceCount: 2, maximumStarts: 4, environmentModule: null, environmentModuleSha256: null,
    delegation: null, revocation: null };
  const configFile = path.join(root, "pilot-anchor-renewal.json");
  fs.writeFileSync(configFile, JSON.stringify(config), { mode: 0o600 });
  const { publicKey } = crypto.generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const der = publicKey.export({ type: "spki", format: "der" }), pin = der.toString("base64url");
  const now = Date.now(), sourceSha = sha("C208_TEST_SUBSTITUTED_SOURCE");
  const build = { canonicalPath: helper, binarySha256: sha(fs.readFileSync(helper)), sourceSha256: sourceSha,
    sourceGitCommit: "b".repeat(40), sourceGitTree: "c".repeat(40), architecture: "arm64",
    buildRecordSha256: "d".repeat(64), buildCommandSha256: "e".repeat(64), compilerVersion: "TEST software",
    sdkVersion: "TEST software", linkedFrameworksSha256: "f".repeat(64), codeSigningIdentitySha256: null };
  const record = { schemaVersion: 1, type: "k1-public-provider-adoption", signingPath: "K1_SUPERVISED", launchProtocol: 2,
    ownerPrincipalId: config.ownerPrincipalId, ownerEpoch: 1, deviceBindingSha256: "1".repeat(64), accountBindingSha256: "2".repeat(64),
    adoptedAt: new Date(now - 60000).toISOString(), expiresAt: new Date(now + 60000).toISOString(),
    key: { keyId: K1_TOUCHID_KEY_ID, algorithm: "ECDSA-P256-SHA256", publicKeySpki: pin, publicKeySpkiSha256: sha(der),
      applicationTag: "com.catalystcash.freshness.k1.touchid.v1", tokenId: "SecureEnclave",
      accessControl: "biometryCurrentSet|privateKeyUsage", accessibility: "WhenUnlockedThisDeviceOnly", touchIDReuseSeconds: 0 },
    ceremony: { requestSha256: "3".repeat(64), publicRecordSha256: "4".repeat(64),
      independentReviewSha256: "5".repeat(64), humanAdoptionSha256: "6".repeat(64) },
    helper: { ...build }, capability: { ...build, canonicalPath: capability, binarySha256: sha(capabilityBytes) } };
  alter({ record, config, root, configFile, helper, capability });
  let text = originalText.replace(/from "(\.\.?\/[^"]+)"/g, (_all, relative) => "from " + JSON.stringify(new URL(relative, original).href));
  text = once(text, 'const PRODUCTION_HUMAN_KEYS = Object.freeze({});',
    "const PRODUCTION_HUMAN_KEYS = Object.freeze(" + JSON.stringify(omitPin ? {} : { [K1_TOUCHID_KEY_ID]: pin }) + ");");
  text = once(text, 'sourceSha256: "a7644aad0f9102502d08e0992c5dd380bd132da41c311634d1b3632f429c2f07"',
    "sourceSha256: " + JSON.stringify(sourceSha));
  text = once(text, 'binarySha256: "7af4942b3bada15fc25f55124a69c576f368e17b84fd9ab81cf8fbe4f72a9eb0"',
    "binarySha256: " + JSON.stringify(sha(capabilityBytes)));
  text = once(text, "const PROVIDER_ADOPTIONS = Object.freeze([]);",
    "const PROVIDER_ADOPTIONS = Object.freeze(" + JSON.stringify([record]) + ");");
  text = once(text, 'const result = await superviseFixedHelper(record.capability.canonicalPath, scriptBytes.toString("utf8"), null);',
    'const result = await globalThis[Symbol.for("CatalystCash.C208.TEST_ONLY_SUBSTITUTED_CAPABILITY")](root);');
  scanGeneratedContent("C208-source-copy-TEST-only.mjs", text);
  const moduleFile = path.join(root, "C208-source-copy-TEST-only.mjs");
  fs.writeFileSync(moduleFile, text, { flag: "wx", mode: 0o600 });
  const nativeDirectory = path.join(root, "native"); fs.mkdirSync(nativeDirectory, { mode: 0o700 });
  const script = fs.readFileSync(new URL("./native/freshness-k1-supervisor.jxa.js", import.meta.url), "utf8");
  scanGeneratedContent("freshness-k1-supervisor.jxa.js", script);
  fs.writeFileSync(path.join(nativeDirectory, "freshness-k1-supervisor.jxa.js"), script, { flag: "wx", mode: 0o600 });
  let calls = 0, after = () => {}, capabilityOverride = {};
  globalThis[domain] = async () => {
    calls++; await Promise.resolve(); after();
    return { reaped: true, nativeStatus: 0, stderr: "", stdout: JSON.stringify({ schemaVersion: 2,
      type: "k1-readonly-device-capability", observedAt: new Date().toISOString(),
      biometricPolicyAvailable: true, touchID: true, secureEnclaveAvailable: true, errorCode: null,
      pinnedHumanKeys: 0, deviceBindingSha256: record.deviceBindingSha256, accountBindingSha256: record.accountBindingSha256,
      identityError: null, providerAdopted: false, authenticationRequested: false, keychainAccessed: false,
      keyCreated: false, signed: false, humanPresenceQualified: false, executionAuthority: false, claimAllowed: false,
      ...capabilityOverride }) };
  };
  const module = await import(pathToFileURL(moduleFile).href);
  return { module, root, record, config, configFile, helper, calls: () => calls,
    after: fn => { after = fn; }, capability: value => { capabilityOverride = value; } };
}
describe("C208 root-only fixed conditional provider observation", () => {
  it("keeps actual empty source adoption zero-I/O and rejects all copied or declared origin objects", async () => {
    const open = vi.spyOn(fs, "openSync"), spawn = vi.spyOn(fs, "writeSync");
    let evaluated = 0;
    const hostile = new Proxy({}, { get() { evaluated++; throw Error("C208 must not evaluate"); } });
    expect(await observeProductionK1Provider(hostile)).toMatchObject({ status: "HOLD", providerAdoptions: 0, nativeHelperInvoked: false });
    expect(open).not.toHaveBeenCalled(); expect(spawn).not.toHaveBeenCalled(); expect(evaluated).toBe(0);
    for (const input of [{}, hostile, null]) expect(() => inspectProductionK1ProviderObservationOrigin(input))
      .toThrow("K1_PROVIDER_ORIGINAL_OBSERVATION_REQUIRED");
  });
  it("exercises the same conditional branch with explicit source/image/transport substitutions but no original production origin", async () => {
    const f = await fixture(), observation = await f.module.observeProductionK1Provider(f.root);
    expect(observation).toMatchObject({ status: "OBSERVED_READONLY_AVAILABILITY", available: true,
      nativeApprovalInvoked: false, authenticationRequested: false, keychainAccessed: false, signed: false, claimAllowed: false });
    expect(f.calls()).toBe(1);
    expect(f.module.inspectProductionK1ProviderObservationOrigin(observation)).toMatchObject({ originAuthenticated: true,
      available: true, approvalLaunchProfileReady: false, approvalLaunchProfileSha256: null, claimAllowed: false, executionAuthority: false });
    expect(() => inspectProductionK1ProviderObservationOrigin(observation)).toThrow("K1_PROVIDER_ORIGINAL_OBSERVATION_REQUIRED");
    expect(() => f.module.inspectProductionK1ProviderObservationOrigin({ ...observation })).toThrow("K1_PROVIDER_ORIGINAL_OBSERVATION_REQUIRED");
  });
  it.each(["owner", "expired", "unqualified-image", "unbound-key"])("refuses %s before capability dispatch", async kind => {
    const f = await fixture({ omitPin: kind === "unbound-key", alter: ({ record }) => {
      if (kind === "owner") record.ownerEpoch = 2;
      if (kind === "expired") record.expiresAt = new Date(Date.now() - 1000).toISOString();
      if (kind === "unqualified-image") record.capability.sourceSha256 = "7".repeat(64);
    } });
    await expect(f.module.observeProductionK1Provider(f.root)).rejects.toThrow(); expect(f.calls()).toBe(0);
  });
  it.each(["config", "helper"])("refuses %s changes during the capability await", async kind => {
    const f = await fixture();
    f.after(() => { if (kind === "config") fs.writeFileSync(f.configFile, JSON.stringify({ ...f.config, ownerEpoch: 2 }));
      else fs.appendFileSync(f.helper, "CHANGED\n"); });
    await expect(f.module.observeProductionK1Provider(f.root)).rejects.toThrow(); expect(f.calls()).toBe(1);
  });
  it.each(["device", "account", "unavailable"])("handles %s capability without approval or an owner", async kind => {
    const f = await fixture(); f.capability(kind === "device" ? { deviceBindingSha256: "7".repeat(64) }
      : kind === "account" ? { accountBindingSha256: "7".repeat(64) } : { touchID: false });
    if (kind === "unavailable") expect(await f.module.observeProductionK1Provider(f.root)).toMatchObject({ status: "HOLD", available: false, claimAllowed: false });
    else await expect(f.module.observeProductionK1Provider(f.root)).rejects.toThrow("K1_PROVIDER_DEVICE_ACCOUNT_CHANGED");
  });
  it("rechecks captured identity and clock at later origin use without reopening a helper", async () => {
    const f = await fixture(), observation = await f.module.observeProductionK1Provider(f.root);
    fs.appendFileSync(f.helper, "CHANGED\n");
    expect(() => f.module.inspectProductionK1ProviderObservationOrigin(observation)).toThrow();
    expect(f.calls()).toBe(1);
    const g = await fixture(), current = await g.module.observeProductionK1Provider(g.root);
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 7000);
    expect(() => g.module.inspectProductionK1ProviderObservationOrigin(current)).toThrow("K1_PROVIDER_OBSERVATION_INTERRUPTED");
  });
});
