// A consumer bound to a pilot manifest digest reads the approved scope manifest that carries it: reviewed-candidate
// custody (by its record's digest) and the installation contract (by its pinned BINDING digest). Any other digest
// falls back to the canonical ten-record manifest, whose digest then refuses the binding exactly as before.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

import { A6_PILOT_SCOPES } from "../shared/a6PilotScopes.js";
import { custodyScopeManifest } from "./native-reviewed-candidate-custody.mjs";
import { BINDING, boundPilotManifestFile } from "./option-b-installation-contract.mjs";

const read = (name) => JSON.parse(fs.readFileSync(new URL("../" + name, import.meta.url)));
const ten = read(A6_PILOT_SCOPES.EXACT_TEN_RECORD_CAPTURE.manifestFile);
const two = read(A6_PILOT_SCOPES.EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY.manifestFile);
const cleanups = [];
afterEach(() => { for (const cleanup of cleanups.splice(0)) cleanup(); });

describe("each approved scope names its committed manifest", () => {
  it("is exactly that scope's records", () => {
    for (const [name, scope] of Object.entries(A6_PILOT_SCOPES)) {
      expect(read(scope.manifestFile).selectedRecords.map((record) => record.recordId).sort(), name).toEqual([...scope.recordIds]);
    }
  });
});

describe("reviewed-candidate custody binds the record's own manifest digest", () => {
  it("selects the two-record manifest for its digest and the ten-record one for its own", () => {
    expect(custodyScopeManifest(two.manifestDigest).manifestDigest).toBe(two.manifestDigest);
    expect(custodyScopeManifest(ten.manifestDigest).manifestDigest).toBe(ten.manifestDigest);
  });
  it("binds an unknown digest to the canonical manifest, so the record's digest cannot match", () => {
    expect(custodyScopeManifest("0".repeat(64)).manifestDigest).toBe(ten.manifestDigest);
  });
});

describe("the installation contract reads the scope manifest carrying its pinned digest", () => {
  const repository = (files) => {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "bound-manifest-")));
    cleanups.push(() => fs.rmSync(root, { recursive: true, force: true }));
    fs.mkdirSync(path.join(root, "catalog"));
    for (const [name, digest] of Object.entries(files)) fs.writeFileSync(path.join(root, name), JSON.stringify({ manifestDigest: digest }), { mode: 0o600 });
    return root;
  };
  it("is the canonical file in this checkout, where it carries the pinned digest", () => {
    expect(BINDING.manifestDigest).toBe(ten.manifestDigest);
    expect(boundPilotManifestFile(path.resolve(fileURLToPath(new URL("..", import.meta.url))))).toBe(A6_PILOT_SCOPES.EXACT_TEN_RECORD_CAPTURE.manifestFile);
  });
  it("is the two-record file when that one carries the pinned digest, and otherwise the canonical file", () => {
    const tenFile = A6_PILOT_SCOPES.EXACT_TEN_RECORD_CAPTURE.manifestFile, twoFile = A6_PILOT_SCOPES.EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY.manifestFile;
    expect(boundPilotManifestFile(repository({ [tenFile]: "1".repeat(64), [twoFile]: BINDING.manifestDigest }))).toBe(twoFile);
    expect(boundPilotManifestFile(repository({ [tenFile]: "1".repeat(64), [twoFile]: "2".repeat(64) }))).toBe(tenFile);
    expect(boundPilotManifestFile(repository({}))).toBe(tenFile);
  });
});
