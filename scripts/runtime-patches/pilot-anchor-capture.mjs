// G3 (Option A): the isolated pilot root's anchor capture. Applies the pinned `run.mjs` and
// request-admission patch (the `--pilot-anchor-*` FULL flags, the cohort-only manifest for SCOPED
// and the anchor, and a run-gate request limit) and adds the cohort-manifest library, each
// pinned before and after. Plain FULL, the installed FULL watcher and its custody are unchanged.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const PILOT_ANCHOR_CAPTURE_PATCH = path.join(HERE, "pilot-anchor-capture.patch");
export const PILOT_ANCHOR_CAPTURE_PINS = path.join(HERE, "pilot-anchor-capture.pins.json");
export const PILOT_COHORT_MANIFEST_SOURCE = path.join(HERE, "pilot-anchor", "cohort-manifest.mjs");
const sha256 = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");

function requirePins(root, pins, phase) {
  for (const [relative, pin] of Object.entries(pins)) {
    const file = path.join(root, relative);
    if (!fs.existsSync(file) || sha256(fs.readFileSync(file)) !== pin[phase]) {
      throw new Error("pilot anchor capture patch: PIN_MISMATCH:" + phase + ":" + relative);
    }
  }
}

/** Reads the patch, pins and library once, applies those exact bytes, and returns their hashes. */
export function applyPilotAnchorCapturePatch(runtimeRoot) {
  const patchBytes = fs.readFileSync(PILOT_ANCHOR_CAPTURE_PATCH);
  const pinBytes = fs.readFileSync(PILOT_ANCHOR_CAPTURE_PINS);
  const libraryBytes = fs.readFileSync(PILOT_COHORT_MANIFEST_SOURCE);
  const pins = JSON.parse(pinBytes);
  requirePins(runtimeRoot, pins, "before");
  for (const relative of Object.keys(pins)) fs.chmodSync(path.join(runtimeRoot, relative), 0o600);
  execFileSync("git", ["apply", "-p1", "-"], { cwd: runtimeRoot, input: patchBytes, stdio: ["pipe", "pipe", "pipe"] });
  requirePins(runtimeRoot, pins, "after");
  fs.writeFileSync(path.join(runtimeRoot, "lib/pilot-cohort-manifest.mjs"), libraryBytes, { flag: "wx", mode: 0o600 });
  return Object.freeze({ patchHash: sha256(patchBytes), pinsHash: sha256(pinBytes), libraryHash: sha256(libraryBytes) });
}
