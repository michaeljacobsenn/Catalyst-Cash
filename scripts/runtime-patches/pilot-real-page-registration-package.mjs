// Applies the reviewed schema-2 registration route only to a disposable native verifier copy.
// The installed FULL runtime and its original gateway remain untouched.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { registrationWindowTransport } from "./registration-window-transport.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const PATCH = "scripts/runtime-patches/pilot-real-page-registration.patch";
const BEFORE = "07ea47202d1290b5c7d38297e02f8c41799b00194e6befc4c11c8c8bdfc11e9a";
const CANDIDATE_BEFORE = "9da9c74feee5086c21f84936e20a22a48f816560e2563edb33d72ab5ffc53587";
export const REVIEWED_CANDIDATE_SHA256 = "7949f6b3524112ff0fbdebeae027fb4290b3310d7134cf028f327e1ac6abb9a8";
export const REVIEWED_GATEWAY_SHA256 = "97122b0450d783307d67f5a72e9c84d4590b06cda86b39cfc531df2db5b40050";
const INPUTS = Object.freeze([
  ["scripts/runtime-patches/pilot-real-page-registration.mjs", "lib/pilot-real-page-registration.mjs",
    "b8f1e792c275322e2cd347c965de85f40c1cf9e59dcfbdbeaf277536a3db172a"],
  ["scripts/freshness-pilot-proof-spec.mjs", "lib/pilot-proof-spec.mjs",
    "f1110e1a2c2df016a2612925eddd06249cebd2855e607288d8442998b55c9f86"],
  ["catalog/pilot-real-page-registration.json", "lib/pilot-registration-policy.json",
    "6b3d95ce0986bf74ccaf742a8d2518de43ecfa0342b77faabd40d2ce02c22ebf"],
  ["catalog/pilot-record-proof-spec.json", "lib/pilot-record-proof-spec.json",
    "95fb85bc4253ddd1b037111341e138cbf9a7279f751a89c2068d3d0b9d6bf5e2"],
  ["catalog/option-b-pilot-manifest.json", "lib/pilot-manifest.json",
    "5d30e45cf448ab8bf514e9e5e603f79c0fb821b13ca86581effcd07fdbfda69a"],
]);
const sha256 = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");

export async function applyPilotRealPageRegistrationPatch(runtimeRoot, { registrationWindow = false } = {}) {
  // Pin before the first mutation, including gateway chmod/apply.
  const transportFile = path.join(runtimeRoot, "lib/secure-transport.mjs");
  const transport = registrationWindow ? registrationWindowTransport(fs.readFileSync(transportFile)) : null;
  const gateway = path.join(runtimeRoot, "lib/proposal-gateway.mjs");
  if (sha256(fs.readFileSync(gateway)) !== BEFORE) throw new Error("REGISTRATION_GATEWAY_BEFORE_MISMATCH");
  const patch = fs.readFileSync(path.join(ROOT, PATCH));
  if (sha256(patch) !== "a48174bd5dbf736048ad0f7fca34caff31a343d4b20b2b059fa2972c2360e4b4") {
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
  if (registrationWindow) {
    fs.chmodSync(transportFile, 0o600);
    fs.writeFileSync(transportFile, transport);
    fs.writeFileSync(path.join(runtimeRoot, "lib/registration-window-context.mjs"),
      fs.readFileSync(path.join(ROOT, "scripts/runtime-patches/registration-window-context.mjs")), { flag: "wx", mode: 0o600 });
  }
  const verifierBytes = fs.readFileSync(path.join(runtimeRoot, "lib/runtime-package-integrity.mjs"));
  const verifier = await import("data:text/javascript;base64," + verifierBytes.toString("base64"));
  const manifestPath = path.join(runtimeRoot, "runtime-package-manifest-v19.1.json");
  fs.chmodSync(manifestPath, 0o600);
  fs.writeFileSync(manifestPath, JSON.stringify(verifier.buildRuntimePackageManifest(runtimeRoot), null, 2) + "\n");
  return Object.freeze({ gatewaySha256: REVIEWED_GATEWAY_SHA256,
    policySha256: INPUTS.find(([, destination]) => destination === "lib/pilot-registration-policy.json")[2] });
}
