// Fixed retained evidence only; these tests never launch a native child or acquire a source.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, it } from "vitest";
import { verifyRetainedC149Witnesses as verify } from "./test-helpers/current884-retained-c149-witnesses.mjs";
const evidenceRoot = process.env.CURRENT884_C149_EVIDENCE_ROOT;
const runtimeRoot = process.env.CURRENT884_C149_RUNTIME_ROOT;
const roots = [];
afterAll(() => { for (const root of roots) fs.rmSync(root, { recursive: true, force: true }); });
it.each([null, {}, { evidenceRoot: "/" }, { runtimeRoot: "/" },
  { evidenceRoot: "/", runtimeRoot: "/", expectedTrust: "caller-pin" },
  { evidenceRoot: "/", runtimeRoot: "/", execute: () => assert.fail("callback ran") }])(
  "refuses incomplete options, caller pins and callbacks: %j", async options => {
    await assert.rejects(verify(options), /C149_RETAINED_WITNESS_REFUSED/);
  });
function copyEvidence() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "C150-public-witness-test-")));
  roots.push(root);
  fs.copyFileSync(path.join(evidenceRoot, "C149-original-full-public-diagnostic-v8.json"), path.join(root, "C149-original-full-public-diagnostic-v8.json"));
  fs.copyFileSync(path.join(evidenceRoot, "C151-public-fixed-provider-proof.json"), path.join(root, "C151-public-fixed-provider-proof.json"));
  fs.cpSync(path.join(evidenceRoot, "C149-public-witnesses-v8"), path.join(root, "C149-public-witnesses-v8"), { recursive: true });
  return root;
}
describe.runIf(Boolean(evidenceRoot && runtimeRoot))("retained actual C149 package without native rerun", () => {
  it("independently verifies both signed captures and observations while preserving every HOLD", async () => {
    const result = await verify({ evidenceRoot, runtimeRoot });
    assert.equal(result.witnessFilesVerified, 45);
    assert.equal(result.observations.length, 2);
    assert.equal(result.attempt.attemptId, "full-dfeb75ed-5cad-439b-ba26-aea4009e82c3");
    assert.equal(result.type, "C149_RETAINED_VERIFIED_WITNESS_INPUTS_TEST_ONLY");
    for (const field of ["completeSqlAndFiles", "artifactCreatedAtQualified",
      "zeroPruningQualified", "executionAuthority", "captureAllowed", "counted"]) assert.equal(result[field], false);
    assert.equal(result.historicalEvidenceOnly, true);
    assert.equal(result.redirectHostSpellingQualified, true);
    assert.equal(result.fixedHistoricalTestProviderOnly, true);
    assert.equal(Object.isFrozen(result), true);
    assert.equal(Object.isFrozen(result.observations[0].observation.evidence.documents[0]), true);
    for (const item of result.observations) {
      assert.equal(item.observation.status, "NEW_BASELINE");
      assert.deepEqual(item.observation.evidence.bindings[0].missingAssertions, ["scopeAnchor"]);
      assert.equal(item.observation.queueItems[0].payload.reasonCode, "SURFACE_PARSER_UNAVAILABLE");
      assert.equal(item.originalUuids.length, 3);
      assert.equal(item.observation.evidence.documents.length, 1);
      assert.equal(item.observation.evidence.passes[0].phase, "FIRST_PASS");
    }
  });
  it.each(["diagnostic", "manifest", "provider-proof", "trust-store", "raw", "extract", "receipt", "metadata", "missing", "symlink", "hardlink"])(
    "refuses altered or unsafe pinned %s bytes before trusting their contents", async fault => {
      const root = copyEvidence(), witness = path.join(root, "C149-public-witnesses-v8");
      const originalManifest = JSON.parse(fs.readFileSync(path.join(witness, "MANIFEST.json"), "utf8"));
      let target;
      if (fault === "diagnostic") target = path.join(root, "C149-original-full-public-diagnostic-v8.json");
      else if (fault === "manifest") target = path.join(witness, "MANIFEST.json");
      else if (fault === "provider-proof") target = path.join(root, "C151-public-fixed-provider-proof.json");
      else if (fault === "trust-store") target = path.join(witness, "public-trust/watcher-transport.json");
      else if (fault === "metadata") target = path.join(witness, originalManifest.entries.find(entry => entry.path.includes("/untrusted/attempts/")).path);
      else {
        const diagnostic = JSON.parse(fs.readFileSync(path.join(root, "C149-original-full-public-diagnostic-v8.json"), "utf8"));
        const document = diagnostic.diagnostic.frame.trace.find(row => row.method === "recordObservation").arguments[1].evidence.documents[0];
        const object = fault === "raw" ? document.rawObjectHash : fault === "receipt" ? document.receiptObjectHash : document.objectHash;
        target = path.join(witness, "state/untrusted/objects/" + object + ".gz");
      }
      if (fault === "missing") fs.rmSync(target);
      else if (fault === "symlink") { fs.rmSync(target); fs.symlinkSync(path.join(evidenceRoot, path.relative(root, target)), target); }
      else if (fault === "hardlink") { const alias = target + ".alias"; fs.linkSync(target, alias); }
      else { const bytes = fs.readFileSync(target); bytes[0] ^= 1; fs.writeFileSync(target, bytes); }
      await assert.rejects(verify({ evidenceRoot: root, runtimeRoot }));
    });
  it("refuses a replaced native verifier before importing it", async () => {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "C150-native-pin-test-"))); roots.push(root);
    fs.mkdirSync(path.join(root, "lib")); fs.writeFileSync(path.join(root, "lib/runtime-package-integrity.mjs"), 'throw new Error("UNTRUSTED_MODULE_EXECUTED");');
    await assert.rejects(verify({ evidenceRoot, runtimeRoot: root }), /C149_RETAINED_WITNESS_REFUSED/);
  });
});
