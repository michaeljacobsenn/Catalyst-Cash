// Disposable key and exact temporary-ledger alias for the kernel-denied C289 TEST graph.
// This loader never records a production adoption and runs before authority modules cache keys.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { registerHooks } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import {installExplicitFixtureClock} from "./c291-explicit-fixture-clock.mjs";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const fixture = JSON.parse(fs.readFileSync(process.env.C289_FINITE_FIXTURE));
const c = fixture.context;
assert.equal(c.operationalAuthorization, false);
assert.equal(c.counted, false);
assert.equal(fs.realpathSync(process.env.HOME), c.root);
assert.ok(c.root.split(path.sep).some(name => name.startsWith("bounded-offline-")));
installExplicitFixtureClock(fixture.testClockOffsetMs);
const keys = pathToFileURL(path.join(root, "shared/catalogSigningKeys.js")).href;
const allocation = pathToFileURL(path.join(root, "shared/a6PilotAllocation.js")).href;
const pin = c.currentFinite.publicPin;
const hash = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const overlays = new Map();
for (const url of [keys, allocation]) {
  const original = fs.readFileSync(fileURLToPath(url), "utf8");
  let replacement;
  if (url === keys) replacement = 'export const ACTIVE_CATALOG_SIGNING_KEY_ID="catalog-p256-2026-07-30";\n'
    + 'export const PINNED_CATALOG_PUBLIC_KEYS=Object.freeze({[ACTIVE_CATALOG_SIGNING_KEY_ID]:' + JSON.stringify(pin) + '});\n';
  else {
    const before = "allocation.ledgerPath !== binding.ledgerPath";
    assert.equal(original.split(before).length, 2);
    replacement = original.replace(before, "allocation.ledgerPath !== (binding.ledgerPath === "
      + JSON.stringify(c.anchor.ledgerPath) + " ? allocation.capacity.ledgerPath : binding.ledgerPath)");
  }
  overlays.set(url, { original, replacement });
}
registerHooks({ load(url, context, next) {
  const loaded = next(url, context), overlay = overlays.get(url);
  if (!overlay) return loaded;
  assert.equal(hash(Buffer.from(loaded.source)), hash(overlay.original));
  return { ...loaded, source: overlay.replacement, shortCircuit: true };
} });
