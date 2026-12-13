// The executable runtime source map, with a separate isolated production trust input.
import { createHash, createPublicKey } from "node:crypto";
export const EXECUTABLE_INPUTS = Object.freeze({
  "lib/bounded-campaign.mjs": "scripts/runtime-patches/bounded-executable/campaign.mjs",
  "lib/bounded-pilot-authorization.mjs": "scripts/runtime-patches/bounded-executable/authorization.mjs",
  "lib/a6-authority-revocation-floor.mjs": "scripts/runtime-patches/bounded-executable/revocation-floor.mjs",
  "lib/catalog-envelope-signature.mjs": "shared/catalogEnvelopeSignature.js",
  "lib/catalog-signing-keys.mjs": "shared/catalogSigningKeys.js",
  "lib/acquisition-grant-ledger.mjs": "scripts/acquisition-grant-ledger.mjs",
  "lib/acquisition-approved-extension.mjs": "scripts/acquisition-approved-extension.mjs",
  "lib/catalog-refresh-grant-policy.mjs": "scripts/catalog-refresh-grant-policy.mjs",
  "lib/a6-pilot-allocation.mjs": "shared/a6PilotAllocation.js",
  "lib/a6-freshness-capacity.mjs": "shared/a6FreshnessCapacity.js",
  "lib/catalog-value-hash.mjs": "shared/catalogValueHash.js",
  "lib/acquisition-freshness-reservation.mjs": "scripts/acquisition-freshness-reservation.mjs",
  "lib/a6-pilot-scopes.mjs": "shared/a6PilotScopes.js",
  "lib/a6-pilot-inventory.mjs": "shared/a6PilotInventory.js",
  "lib/rewards-record-inventory-contracts.mjs": "shared/rewardsRecordInventoryContracts.js",
  "lib/a6-bounded-watcher-admission.mjs": "scripts/a6-bounded-watcher-admission.mjs",
  "lib/a6-capture-standing-policy.mjs": "shared/a6CaptureStandingPolicy.js",
  "test/fixtures/bounded-offline-network.mjs": "scripts/runtime-patches/bounded-executable/offline-network.mjs",
});

export function executableInputSourceBytes(runtimeFile, sourceBytes) {
  if (!Object.hasOwn(EXECUTABLE_INPUTS, runtimeFile)) fail(`unknown executable runtime input: ${runtimeFile}`);
  if (["lib/acquisition-grant-ledger.mjs", "lib/a6-bounded-watcher-admission.mjs"].includes(runtimeFile)) {
    return Buffer.from(sourceBytes.toString("utf8").replace("../shared/a6PilotAllocation.js", "./a6-pilot-allocation.mjs")
      .replace("../shared/a6PilotScopes.js", "./a6-pilot-scopes.mjs"));
  }
  if (runtimeFile === "lib/acquisition-freshness-reservation.mjs") {
    return Buffer.from(sourceBytes.toString("utf8").replace("../shared/a6FreshnessCapacity.js", "./a6-freshness-capacity.mjs")
      .replace("../shared/a6PilotScopes.js", "./a6-pilot-scopes.mjs"));
  }
  if (runtimeFile === "lib/a6-pilot-allocation.mjs") {
    return Buffer.from(sourceBytes.toString("utf8").replace("./a6PilotScopes.js", "./a6-pilot-scopes.mjs")
      .replace("./a6FreshnessCapacity.js", "./a6-freshness-capacity.mjs"));
  }
  if (runtimeFile === "lib/a6-freshness-capacity.mjs") {
    return Buffer.from(sourceBytes.toString("utf8").replace("./catalogValueHash.js", "./catalog-value-hash.mjs"));
  }
  if (runtimeFile === "lib/catalog-value-hash.mjs") {
    return Buffer.from(sourceBytes.toString("utf8").replace("./catalogEnvelopeSignature.js", "./catalog-envelope-signature.mjs"));
  }
  if (runtimeFile === "lib/a6-pilot-inventory.mjs") {
    return Buffer.from(sourceBytes.toString("utf8").replace("./a6PilotScopes.js", "./a6-pilot-scopes.mjs")
      .replace("./rewardsRecordInventoryContracts.js", "./rewards-record-inventory-contracts.mjs"));
  }
  return sourceBytes;
}

// The sealed native package, admission manifest and selector verify the same
// finite reservation route. The original portable TEST compiler is unchanged.
export const C341_ISOLATED_RUNTIME_SOURCE = "shared/c341IsolatedPilotTarget.js";

export function c341IsolatedRuntimeTrust(sourceBytes, catalogKeySource) {
  const text = sourceBytes.toString("utf8");
  const declarations = [...text.matchAll(/^export const C341_ISOLATED_TARGET = (null|Object\.freeze\((\{.*\})\));$/gmu)];
  if (declarations.length !== 1) fail("isolated target declaration is not exact");
  const [, entry, body] = declarations[0];
  if (entry === "null") return null;
  const value = JSON.parse(body);
  if (!/^[a-f0-9]{64}$/u.test(value?.purposeCoreId ?? "") || !value.identity
    || !/^[A-Za-z0-9_-]{121}[AQgw]$/u.test(value.publicKeySpki ?? "")
    || !Buffer.isBuffer(catalogKeySource) || catalogKeySource.includes(value.publicKeySpki)) fail("isolated runtime trust is invalid");
  const bytes = Buffer.from(value.publicKeySpki, "base64url");
  const key = createPublicKey({ key: bytes, format: "der", type: "spki" });
  if (key.asymmetricKeyType !== "ec" || key.asymmetricKeyDetails?.namedCurve !== "prime256v1"
    || createHash("sha256").update(bytes).digest("hex") !== value.identity.signingPublicSpkiSha256) {
    fail("isolated runtime trust is invalid");
  }
  const sourceKey = /^export const C341_ISOLATED_WORKER_SIGNING_KEY_ID = "([^"]+)";$/gmu;
  const keys = [...text.matchAll(sourceKey)];
  if (keys.length !== 1 || keys[0][1] !== "catalystcash-c341-isolated-worker-v1") fail("isolated runtime key ID changed");
  return Object.freeze({ purposeCoreId: value.purposeCoreId, keyId: keys[0][1], publicKeySpki: value.publicKeySpki });
}

function isolatedTrustInput(runtimeFile, executable, trust) {
  let source = executable.toString("utf8");
  const replace = (before, after) => {
    if (source.split(before).length !== 2) fail("isolated operational trust source changed");
    source = source.replace(before, after);
  };
  const stock = "import { ACTIVE_CATALOG_SIGNING_KEY_ID, PINNED_CATALOG_PUBLIC_KEYS } from './catalog-signing-keys.mjs';";
  const binding = "const isolatedAuthorityTrust = Object.freeze(" + JSON.stringify(trust) + ");\n"
    + "const isolatedAuthorityMatches = authority => authority.allocation?.schemaVersion === 6\n"
    + "  && authority.allocation.acquisitionWindow?.sourceBasis?.purposeCoreId === isolatedAuthorityTrust.purposeCoreId\n"
    + "  && authority.scope === 'EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY'\n"
    + "  && authority.roles?.appSignerKeyId === isolatedAuthorityTrust.keyId;\n";
  replace(stock, binding);
  if (runtimeFile === "lib/bounded-pilot-authorization.mjs") {
    replace("  if (offline) {", "  if (offline) {\n    fail('isolated live-native trust refuses test authorization');");
    replace("authority.signature.keyId !== ACTIVE_CATALOG_SIGNING_KEY_ID",
      "!isolatedAuthorityMatches(authority) || authority.signature.keyId !== isolatedAuthorityTrust.keyId");
    replace("pinnedKeys = PINNED_CATALOG_PUBLIC_KEYS;", "pinnedKeys = { [isolatedAuthorityTrust.keyId]: isolatedAuthorityTrust.publicKeySpki };");
  } else {
    replace("function verifyControlSignature(control) {", "function verifyControlSignature(control, authority) {");
    replace("signature.keyId !== ACTIVE_CATALOG_SIGNING_KEY_ID",
      "!isolatedAuthorityMatches(authority) || signature.keyId !== isolatedAuthorityTrust.keyId");
    replace("const pinned = PINNED_CATALOG_PUBLIC_KEYS[signature.keyId];",
      "const pinned = isolatedAuthorityTrust.publicKeySpki;");
    replace("verifyControlSignature(control);", "verifyControlSignature(control, authority);");
  }
  return Buffer.from(source);
}

export function productionExecutableInputSourceBytes(runtimeFile, sourceBytes, isolated = null) {
  const executable = executableInputSourceBytes(runtimeFile, sourceBytes);
  if (isolated && ["lib/bounded-pilot-authorization.mjs", "lib/a6-authority-revocation-floor.mjs"].includes(runtimeFile))
    return isolatedTrustInput(runtimeFile, executable, isolated);
  if (runtimeFile !== "lib/bounded-campaign.mjs") return executable;
  let text = executable.toString("utf8");
  const replace = (before, after) => {
    if (text.split(before).length !== 2) fail("production native campaign source changed");
    text = text.replace(before, after);
  };
  replace("import { admitBoundedWatcherStart } from './acquisition-grant-ledger.mjs';",
    "import { admitBoundedWatcherStart } from './acquisition-grant-ledger.mjs';\n"
    + "import { reserveScopedWindowStart } from './full-window-context.mjs';");
  replace("    prospectiveWindowContext() {",
    "    get finiteWindow() { return authority.allocation?.schemaVersion === 6; },\n    prospectiveWindowContext() {");
  replace("        admitBoundedWatcherStart({ ledgerPath:",
    "        (campaign.finiteWindow ? reserveScopedWindowStart.bind(null, campaign) : admitBoundedWatcherStart)({ ledgerPath:");
  return Buffer.from(text);
}

function fail(message) { throw new Error(`disposable governed tuple: ${message}`); }
