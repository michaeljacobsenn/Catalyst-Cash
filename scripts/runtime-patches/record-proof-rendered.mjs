// Applies the rendered-locator extension of the accepted record proof (locator version 4, the
// internal review-date locator) to a copy of the runtime. Version 3 locators keep their exact
// meaning. Both touched files are pinned before and after; any other starting point refuses.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const RECORD_PROOF_RENDERED_PATCH = path.join(HERE, "record-proof-rendered.patch");
export const RECORD_PROOF_RENDERED_PINS = path.join(HERE, "record-proof-rendered.pins.json");
const sha256 = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");

function requirePins(root, pins, phase) {
  for (const [relative, pin] of Object.entries(pins)) {
    const file = path.join(root, relative);
    if (!fs.existsSync(file) || sha256(fs.readFileSync(file)) !== pin[phase]) {
      throw new Error("record proof patch: PIN_MISMATCH:" + phase + ":" + relative);
    }
  }
}

/** Reads the patch and pins once, applies those exact bytes, and returns their hashes. */
export function applyRecordProofRenderedPatch(runtimeRoot) {
  const patchBytes = fs.readFileSync(RECORD_PROOF_RENDERED_PATCH);
  const pinBytes = fs.readFileSync(RECORD_PROOF_RENDERED_PINS);
  const pins = JSON.parse(pinBytes);
  requirePins(runtimeRoot, pins, "before");
  for (const relative of Object.keys(pins)) fs.chmodSync(path.join(runtimeRoot, relative), 0o600);
  execFileSync("git", ["apply", "-p1", "-"], { cwd: runtimeRoot, input: patchBytes, stdio: ["pipe", "pipe", "pipe"] });
  requirePins(runtimeRoot, pins, "after");
  return Object.freeze({ patchHash: sha256(patchBytes), pinsHash: sha256(pinBytes) });
}
