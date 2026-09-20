// Untrusted child output selects an exact attempt; published signed artifacts verify it.
import path from "node:path";
import { pathToFileURL } from "node:url";
import { selectVerifiedScopedProvenance } from "./bounded-scoped-provenance.mjs";
export function exactScopedAttemptFromOutput(stdout) {
  const matches = [...stdout.matchAll(/^Attempt: ([A-Za-z0-9][A-Za-z0-9._:-]{0,159}) \(SCOPED\)$/gm)];
  if (matches.length !== 1) throw new Error("SCOPED_EXACT_ATTEMPT_REQUIRED");
  return matches[0][1];
}
export async function verifyScopedSelectorResult({ stdout, runtimeRoot, stateRoot, runtimeRootHash, watcherEnvironment, expected }) {
  const attemptId = exactScopedAttemptFromOutput(stdout);
  const { CatalogLedger } = await import(pathToFileURL(path.join(runtimeRoot, "lib/control-plane.mjs")).href);
  const { watcherTransportPublicTrustPolicyFromEnvironment } = await import(pathToFileURL(path.join(runtimeRoot, "lib/watcher-transport-provenance.mjs")).href);
  const { officialHostTrustPolicyFromEnvironment } = await import(pathToFileURL(path.join(runtimeRoot, "lib/official-host-role-auth.mjs")).href);
  const ledger = new CatalogLedger(path.join(stateRoot, "catalog-control.sqlite"), {
    watcherTransportRuntimePackageRootHash: runtimeRootHash,
    watcherTransportTrustPolicy: watcherTransportPublicTrustPolicyFromEnvironment(watcherEnvironment),
    officialHostTrustPolicy: officialHostTrustPolicyFromEnvironment(watcherEnvironment),
  });
  try { return selectVerifiedScopedProvenance({ catalogLedger: ledger, attemptId, expected }); }
  finally { ledger.close(); }
}
