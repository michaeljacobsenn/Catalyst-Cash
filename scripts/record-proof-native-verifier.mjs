// Package the reviewed record-proof reader beside a qualified scoped selection.
// The installed prior runtime remains the FULL configuration and is never edited.
import fs from "node:fs";
import path from "node:path";
import { applyRecordProofRenderedPatch } from "./runtime-patches/record-proof-rendered.mjs";
import { verifyAcceptedNativeRuntimeRoot } from "./rewards-native-record-consumer-compiler.mjs";
import { PRIOR_ROOT, RUNTIME_MANIFEST, verifyRuntime } from "./option-b-installation-contract.mjs";

// Derived from the pinned v19 package plus record-proof-rendered.patch. The
// resulting package manifest is the patch's pinned after image (98e64c1e...).
export const QUALIFIED_RECORD_PROOF_VERIFIER_ROOT = "ace940ee6922891a3142c453b2799d4c98087c6d65a7fb34ab9b2f658ac1da10";

export async function verifyRecordProofNativeVerifier(root) {
  const verified = await verifyRuntime(root, QUALIFIED_RECORD_PROOF_VERIFIER_ROOT);
  verifyAcceptedNativeRuntimeRoot(verified.root);
  return verified;
}

export async function prepareRecordProofNativeVerifier({ priorRuntime, output }) {
  const prior = await verifyRuntime(priorRuntime, PRIOR_ROOT);
  if (fs.existsSync(output)) throw new Error("NATIVE_VERIFIER_OUTPUT_EXISTS");
  const manifest = JSON.parse(fs.readFileSync(path.join(prior.root, RUNTIME_MANIFEST), "utf8"));
  fs.mkdirSync(output, { mode: 0o700 });
  for (const entry of manifest.files) {
    const target = path.join(output, entry.path);
    fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
    fs.copyFileSync(path.join(prior.root, entry.path), target);
  }
  fs.copyFileSync(path.join(prior.root, RUNTIME_MANIFEST), path.join(output, RUNTIME_MANIFEST));
  applyRecordProofRenderedPatch(output);
  // The runtime verifier requires read-only files. Stage sealing also makes all
  // directories read-only before the selection becomes visible.
  for (const entry of manifest.files) fs.chmodSync(path.join(output, entry.path), 0o400);
  fs.chmodSync(path.join(output, RUNTIME_MANIFEST), 0o400);
  return verifyRecordProofNativeVerifier(output);
}
