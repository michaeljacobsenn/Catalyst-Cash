// Unsigned preparation authority is issued only by the fixed native verifier.
const authorities = new WeakMap();

export async function authenticateNativeRewardsAuthority(options = {}) {
  if (!globalThis.process?.versions?.node) throw new TypeError("native verifier host unavailable");
  const compilerUrl = new globalThis.URL("../scripts/rewards-native-record-consumer-compiler.mjs", import.meta.url);
  const compiler = await import(/* @vite-ignore */ compilerUrl.href);
  const capability = await compiler.intakeAuthenticatedNativeRewardsRelease(options);
  if (options.ledger.getMeta("governed_release_id") !== capability.nativeReleaseId) {
    throw new TypeError("exact governed native release required");
  }
  const compiled = await compiler.compileAuthenticatedNativeRewardsConsumerReceipt({ capability, asOf: options.asOf });
  const authority = Object.freeze({ type: "compiled-native-rewards-authority" });
  authorities.set(authority, { capability, compiler, ledger: options.ledger,
    releaseId: capability.nativeReleaseId, snapshot: options.appSnapshotCommit,
    bridgeHash: compiled.nativeBridgeHash });
  return { authority, capability, ...compiled };
}

export function acceptsNativeRewardsBridge(authority, bridgeHash, snapshot, now = new Date()) {
  const internal = authorities.get(authority);
  if (!internal || internal.snapshot !== snapshot || internal.bridgeHash !== bridgeHash) return false;
  try {
    if (internal.ledger.getMeta("governed_release_id") !== internal.releaseId) return false;
    const at = now instanceof Date ? now : new Date(now);
    return internal.compiler.resolveCompiledNativeRecordBindings(internal.capability, at.toISOString()).bridgeHash === bridgeHash;
  } catch { return false; }
}

export function isCompilerNativeRewardsAuthority(authority) {
  return Boolean(authorities.get(authority)?.compiler);
}
