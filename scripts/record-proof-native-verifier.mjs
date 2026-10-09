// Package the reviewed record-proof reader beside a qualified scoped selection.
// The installed prior runtime remains the FULL configuration and is never edited.
import fs from "node:fs";
import path from "node:path";
import { applyRecordProofRenderedPatch } from "./runtime-patches/record-proof-rendered.mjs";
import { applySourceVisibleHtmlLayer } from "./runtime-patches/source-visible-html-layer.mjs";
import { applyPilotRealPageRegistrationPatch } from "./runtime-patches/pilot-real-page-registration-package.mjs";
import { verifyAcceptedNativeRuntimeRoot } from "./rewards-native-record-consumer-compiler.mjs";
import { PRIOR_ROOT, RUNTIME_MANIFEST, verifyRuntime } from "./option-b-installation-contract.mjs";

// Derived from the pinned v19 package plus record-proof-rendered.patch, the shared HTML5
// interpretation layer (source-visible-html.patch) and the reviewed real-page registration
// package (registration byte policy v3, S3b).
export const QUALIFIED_RECORD_PROOF_VERIFIER_ROOT = "d8bde86b9f27dbfdbb15ebb1f057852f9225aeaf5be8ed1257bfad11fb30cf13";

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
  await applySourceVisibleHtmlLayer(output);
  await applyPilotRealPageRegistrationPatch(output);
  // The runtime verifier requires read-only files. Stage sealing also makes all
  // directories read-only before the selection becomes visible.
  const finalManifest = JSON.parse(fs.readFileSync(path.join(output, RUNTIME_MANIFEST), "utf8"));
  for (const entry of finalManifest.files) fs.chmodSync(path.join(output, entry.path), 0o400);
  fs.chmodSync(path.join(output, RUNTIME_MANIFEST), 0o400);
  return verifyRecordProofNativeVerifier(output);
}
