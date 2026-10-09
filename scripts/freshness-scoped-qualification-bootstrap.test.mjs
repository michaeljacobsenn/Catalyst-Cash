// Early bootstrap boundary regressions, not qualified-child or connected-flow proof.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, expect, it } from "vitest";
import { bootstrapScopedQualification, stageScopedQualification, verifiedScopedQualification } from "./test-helpers/scoped-qualification-bootstrap.mjs";

const roots = [];
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });
function fixture() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "bounded-offline-bootstrap-")));
  roots.push(root);
  fs.mkdirSync(path.join(root, "scripts"));
  for (const name of ["disposable-governed-tuple.mjs", "freshness-exact-tuple.mjs", "catalog-maintenance-adapter-contracts.mjs"]) {
    fs.copyFileSync(new URL(`./${name}`, import.meta.url), path.join(root, "scripts", name));
  }
  return { implementationRoot: root, applicationRoot: root, candidateRoot: root,
    exactTuple: { digest: "a".repeat(64) }, runtimeRootHash: "b".repeat(64), manifestDigest: "c".repeat(64) };
}
it("requires independent exact tuple pins even when a module URL is supplied", async () => {
  await expect(bootstrapScopedQualification({}, { moduleURL: "data:text/javascript,throw new Error('IMPORTED')" }))
    .rejects.toThrow("SCOPED_QUALIFICATION_INDEPENDENT_PINS_REQUIRED");
});
it("rejects substituted, escaping and cache-busting URLs before importing them", async () => {
  const pins = fixture(), fixed = pathToFileURL(path.join(pins.implementationRoot, "scripts/disposable-option-b-protected-selection.mjs")).href;
  for (const moduleURL of ["data:text/javascript,throw new Error('IMPORTED')", fixed + "?replacement", fixed + "#replacement",
    pathToFileURL(path.join(pins.implementationRoot, "selector.mjs")).href]) {
    await expect(bootstrapScopedQualification(pins, { moduleURL })).rejects.toThrow("SCOPED_QUALIFICATION_MODULE_SUBSTITUTED");
  }
});
it("rejects a symlinked qualification root rather than following its modules", async () => {
  const pins = fixture(), link = path.join(pins.implementationRoot, "alias");
  fs.symlinkSync(pins.implementationRoot, link, "dir");
  await expect(bootstrapScopedQualification({ ...pins, implementationRoot: link })).rejects.toThrow("SCOPED_QUALIFICATION_PATH_ESCAPE");
});
it("rejects drifted reconstruction dependencies before executing qualification code", async () => {
  const pins = fixture();
  fs.appendFileSync(path.join(pins.implementationRoot, "scripts/disposable-governed-tuple.mjs"), "\n// fixture drift\n");
  await expect(bootstrapScopedQualification(pins)).rejects.toThrow("SCOPED_QUALIFICATION_BOOTSTRAP_SOURCE_CHANGED");
});
it("reaches and rejects the actual invalid exact-tuple boundary with otherwise matching bootstrap dependencies", async () => {
  const pins = fixture();
  await expect(bootstrapScopedQualification(pins)).rejects.toThrow("exact tuple: INVALID_PREP_CONTRACT");
});
it("cannot forge a verified export capability or stage with an adjacent self-hash", async () => {
  const forged = { evidence: { selectorHash: "d".repeat(64), contractHash: "e".repeat(64) } };
  await expect(verifiedScopedQualification(forged)).rejects.toThrow("SCOPED_QUALIFICATION_BOOTSTRAP_REQUIRED");
  await expect(stageScopedQualification(forged, {})).rejects.toThrow("SCOPED_QUALIFICATION_BOOTSTRAP_REQUIRED");
});
