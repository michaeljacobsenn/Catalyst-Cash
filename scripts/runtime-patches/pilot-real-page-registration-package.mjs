// Applies the reviewed schema-2 registration route only to a disposable native verifier copy.
// The installed FULL runtime and its original gateway remain untouched.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const PATCH = "scripts/runtime-patches/pilot-real-page-registration.patch";
const BEFORE = "07ea47202d1290b5c7d38297e02f8c41799b00194e6befc4c11c8c8bdfc11e9a";
const CANDIDATE_BEFORE = "9da9c74feee5086c21f84936e20a22a48f816560e2563edb33d72ab5ffc53587";
export const REVIEWED_CANDIDATE_SHA256 = "c1bd731388f968f6a83ba39dececdec6a889b5c2e30c72e03e7d46a2be2997bb";
export const REVIEWED_GATEWAY_SHA256 = "28a304421cb6eeb5a6350c961e206490e9e1d5b07df69c291ca850c142159ec8";
const INPUTS = Object.freeze([
  ["scripts/runtime-patches/pilot-real-page-registration.mjs", "lib/pilot-real-page-registration.mjs",
    "7607b380b601d98cb7fab76915366106fca4cc55eedd7c1bdc39c8b68372c22b"],
  ["scripts/freshness-pilot-proof-spec.mjs", "lib/pilot-proof-spec.mjs",
    "1b5bf3ca5032eb04376000d11b32b0ab89adf68d90bb63d3ba64e88bdc89ecf3"],
  ["catalog/pilot-real-page-registration.json", "lib/pilot-registration-policy.json",
    "13ba79e9fb8a024b34c1fab8b3d5f81f8211f901ad5c9ea7ada09ec4eae5657c"],
  ["catalog/pilot-record-proof-spec.json", "lib/pilot-record-proof-spec.json",
    "280e1d702660b89a80f2d0352eb8ee3e8cdea20fbd53d898ed54ceb020697f5f"],
  ["catalog/option-b-pilot-manifest.json", "lib/pilot-manifest.json",
    "5d30e45cf448ab8bf514e9e5e603f79c0fb821b13ca86581effcd07fdbfda69a"],
]);
const sha256 = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");

export async function applyPilotRealPageRegistrationPatch(runtimeRoot) {
  const gateway = path.join(runtimeRoot, "lib/proposal-gateway.mjs");
  if (sha256(fs.readFileSync(gateway)) !== BEFORE) throw new Error("REGISTRATION_GATEWAY_BEFORE_MISMATCH");
  const patch = fs.readFileSync(path.join(ROOT, PATCH));
  if (sha256(patch) !== "a98cc14b63d79c11bc9c5999f233f7b50ec84c5ab4ad63b101c6085a8fa96c3e") {
    throw new Error("REGISTRATION_PATCH_CHANGED");
  }
  fs.chmodSync(gateway, 0o600);
  execFileSync("git", ["apply", "-p1", "-"], { cwd: runtimeRoot, input: patch, stdio: ["pipe", "pipe", "pipe"] });
  if (sha256(fs.readFileSync(gateway)) !== REVIEWED_GATEWAY_SHA256) throw new Error("REGISTRATION_GATEWAY_AFTER_MISMATCH");
  const candidate = path.join(runtimeRoot, "lib/candidate-capture.mjs");
  if (sha256(fs.readFileSync(candidate)) !== CANDIDATE_BEFORE) throw new Error("REGISTRATION_CANDIDATE_BEFORE_MISMATCH");
  const candidateBytes = fs.readFileSync(path.join(ROOT, "scripts/runtime-patches/pilot-real-page-candidate-capture.mjs"));
  if (sha256(candidateBytes) !== REVIEWED_CANDIDATE_SHA256) throw new Error("REGISTRATION_CANDIDATE_INPUT_CHANGED");
  fs.chmodSync(candidate, 0o600);
  fs.writeFileSync(candidate, candidateBytes);
  for (const [source, destination, expected] of INPUTS) {
    const bytes = fs.readFileSync(path.join(ROOT, source));
    if (sha256(bytes) !== expected) throw new Error("REGISTRATION_INPUT_CHANGED:" + source);
    fs.writeFileSync(path.join(runtimeRoot, destination), bytes, { flag: "wx", mode: 0o600 });
  }
  const verifierBytes = fs.readFileSync(path.join(runtimeRoot, "lib/runtime-package-integrity.mjs"));
  const verifier = await import("data:text/javascript;base64," + verifierBytes.toString("base64"));
  const manifestPath = path.join(runtimeRoot, "runtime-package-manifest-v19.1.json");
  fs.chmodSync(manifestPath, 0o600);
  fs.writeFileSync(manifestPath, JSON.stringify(verifier.buildRuntimePackageManifest(runtimeRoot), null, 2) + "\n");
  return Object.freeze({ gatewaySha256: REVIEWED_GATEWAY_SHA256,
    policySha256: INPUTS.find(([, destination]) => destination === "lib/pilot-registration-policy.json")[2] });
}
