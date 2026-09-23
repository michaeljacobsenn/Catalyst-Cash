// TEST-only verifier variant. It accepts labelled local replay receipts after checking
// the complete retained package; the production verifier never includes this adapter.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { REVIEWED_CANDIDATE_SHA256 } from "./pilot-real-page-registration-package.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const TEST_CANDIDATE_SHA256 = "0767d2f903196a4cbf8e3e49cf4e59efb1699a7ce79d6ea809df4c961772414e";
const RETAINED_PACKAGE_SHA256 = "acef0256b094e7ea3c6842ca8c2794dd869514d1e83ed1e06abf90d486599e4b";
const sha256 = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");

export async function applyPilotRealPageTestReplayPatch(runtimeRoot) {
  const candidate = path.join(runtimeRoot, "lib/candidate-capture.mjs");
  if (sha256(fs.readFileSync(candidate)) !== REVIEWED_CANDIDATE_SHA256) throw new Error("TEST_REPLAY_BEFORE_MISMATCH");
  const candidateBytes = fs.readFileSync(path.join(ROOT, "scripts/runtime-patches/pilot-real-page-test-candidate-capture.mjs"));
  const packageBytes = fs.readFileSync(path.join(ROOT, "scripts/test-fixtures/retained-evidence/paypal-cashback-capture-11.json"));
  if (sha256(candidateBytes) !== TEST_CANDIDATE_SHA256 || sha256(packageBytes) !== RETAINED_PACKAGE_SHA256) {
    throw new Error("TEST_REPLAY_INPUT_CHANGED");
  }
  fs.chmodSync(candidate, 0o600);
  fs.writeFileSync(candidate, candidateBytes);
  fs.writeFileSync(path.join(runtimeRoot, "test/paypal-cashback-capture-11.json"), packageBytes, { flag: "wx", mode: 0o600 });
  const verifierBytes = fs.readFileSync(path.join(runtimeRoot, "lib/runtime-package-integrity.mjs"));
  const verifier = await import("data:text/javascript;base64," + verifierBytes.toString("base64"));
  const manifestPath = path.join(runtimeRoot, "runtime-package-manifest-v19.1.json");
  fs.chmodSync(manifestPath, 0o600);
  fs.writeFileSync(manifestPath, JSON.stringify(verifier.buildRuntimePackageManifest(runtimeRoot), null, 2) + "\n");
}
