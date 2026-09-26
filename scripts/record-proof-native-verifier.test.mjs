import { afterAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { pathToFileURL } from "node:url";
import { prepareRecordProofNativeVerifier, verifyRecordProofNativeVerifier,
  QUALIFIED_RECORD_PROOF_VERIFIER_ROOT } from "./record-proof-native-verifier.mjs";
import { verifyAcceptedNativeRuntimeRoot } from "./rewards-native-record-consumer-compiler.mjs";
import { applyPilotRealPageTestReplayPatch } from "./runtime-patches/pilot-real-page-test-replay-package.mjs";

const temporary = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "record-proof-native-verifier-test-")));
const priorRuntime = path.join(temporary, "prior");
fs.mkdirSync(priorRuntime, { mode: 0o700 });
for (const [relative, encoded] of JSON.parse(zlib.gunzipSync(fs.readFileSync(
  new URL("./runtime-patches/base-runtime.json.gz", import.meta.url))))) {
  const file = path.join(priorRuntime, relative);
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.writeFileSync(file, Buffer.from(encoded, "base64"), { mode: 0o400 });
}
afterAll(() => fs.rmSync(temporary, { recursive: true, force: true }));

describe("qualified native record-proof verifier", () => {
  it("packages the reviewed reader and refuses both byte drift and replacement of its source", async () => {
    const root = path.join(temporary, "verifier");
    const prepared = await prepareRecordProofNativeVerifier({ priorRuntime, output: root });
    expect(prepared.rootHash).toBe(QUALIFIED_RECORD_PROOF_VERIFIER_ROOT);
    const reader = await import(pathToFileURL(path.join(root, "lib/catalog-record-html-proof.mjs")).href);
    expect(reader.CATALOG_RECORD_HTML_PROOF_RENDERED_LOCATOR_VERSION).toBe(5);
    expect(verifyAcceptedNativeRuntimeRoot(root)).toBe(root);
    const registration = path.join(root, "lib/pilot-real-page-registration.mjs");
    const reviewedBytes = fs.readFileSync(registration);
    fs.chmodSync(registration, 0o600);
    fs.appendFileSync(registration, "\n");
    expect(() => verifyAcceptedNativeRuntimeRoot(root)).toThrow("complete inventory");
    fs.writeFileSync(registration, reviewedBytes);
    fs.chmodSync(registration, 0o400);
    const candidate = path.join(root, "lib/candidate-capture.mjs");
    const candidateBytes = fs.readFileSync(candidate);
    fs.chmodSync(candidate, 0o600);
    fs.copyFileSync(path.join(priorRuntime, "lib/candidate-capture.mjs"), candidate);
    expect(() => verifyAcceptedNativeRuntimeRoot(root)).toThrow();
    fs.chmodSync(candidate, 0o600);
    fs.writeFileSync(candidate, candidateBytes);
    fs.chmodSync(candidate, 0o400);
    const testReplayRoot = path.join(temporary, "test-replay-verifier");
    fs.cpSync(root, testReplayRoot, { recursive: true });
    await applyPilotRealPageTestReplayPatch(testReplayRoot);
    const testManifestPath = path.join(testReplayRoot, "runtime-package-manifest-v19.1.json");
    const testManifest = JSON.parse(fs.readFileSync(testManifestPath, "utf8"));
    for (const entry of testManifest.files) fs.chmodSync(path.join(testReplayRoot, entry.path), 0o400);
    fs.chmodSync(testManifestPath, 0o400);
    expect(verifyAcceptedNativeRuntimeRoot(testReplayRoot)).toBe(testReplayRoot);
    await expect(verifyRecordProofNativeVerifier(testReplayRoot)).rejects.toThrow("runtime root mismatch");
    await expect(prepareRecordProofNativeVerifier({ priorRuntime, output: root })).rejects.toThrow("NATIVE_VERIFIER_OUTPUT_EXISTS");
    const file = path.join(root, "lib/record-control.mjs");
    fs.chmodSync(file, 0o600);
    fs.appendFileSync(file, "\n");
    await expect(verifyRecordProofNativeVerifier(root)).rejects.toThrow();
    await expect(prepareRecordProofNativeVerifier({ priorRuntime: root, output: path.join(temporary, "bad") }))
      .rejects.toThrow();
  });
});
