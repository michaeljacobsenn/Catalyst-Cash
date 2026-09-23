import { afterAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { pathToFileURL } from "node:url";
import { prepareRecordProofNativeVerifier, verifyRecordProofNativeVerifier,
  QUALIFIED_RECORD_PROOF_VERIFIER_ROOT } from "./record-proof-native-verifier.mjs";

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
    expect(reader.CATALOG_RECORD_HTML_PROOF_RENDERED_LOCATOR_VERSION).toBe(4);
    await expect(prepareRecordProofNativeVerifier({ priorRuntime, output: root })).rejects.toThrow("NATIVE_VERIFIER_OUTPUT_EXISTS");
    const file = path.join(root, "lib/record-control.mjs");
    fs.chmodSync(file, 0o600);
    fs.appendFileSync(file, "\n");
    await expect(verifyRecordProofNativeVerifier(root)).rejects.toThrow();
    await expect(prepareRecordProofNativeVerifier({ priorRuntime: root, output: path.join(temporary, "bad") }))
      .rejects.toThrow();
  });
});
