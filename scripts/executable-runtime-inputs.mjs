// The existing executable runtime input map and byte transforms. No TEST helper or authority imports.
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
export function productionExecutableInputSourceBytes(runtimeFile, sourceBytes) {
  const executable = executableInputSourceBytes(runtimeFile, sourceBytes);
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
