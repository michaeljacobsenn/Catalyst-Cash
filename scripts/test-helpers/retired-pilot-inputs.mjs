import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

// The retired acquisition pilot is bound to one exact catalog and one exact set of link
// observations. Its tests read those bytes from the commit that recorded them, so routine catalog
// updates neither break the tests nor widen what the retired tools accept.
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const COMMIT = "3a950e4701ca69c60b3069e433ea48341c6fc1f4";
const SHA256 = Object.freeze({
  "public/data/catalog.json": "b5f5e74896fc2c70eae314f9921fb54cc4140e52f62c90784f9b91f8c097bce4",
  "catalog/evidence/cancellation-link-observations.json": "61985650a9fb846f89858c68da0c388758f3a972deea32705395b570f01644f5",
});

function read(name) {
  const bytes = execFileSync("git", ["show", `${COMMIT}:${name}`], {
    cwd: ROOT, env: { PATH: process.env.PATH, GIT_NO_REPLACE_OBJECTS: "1" }, maxBuffer: 16 * 1024 * 1024,
  });
  if (crypto.createHash("sha256").update(bytes).digest("hex") !== SHA256[name]) {
    throw new Error(`retired pilot input differs: ${name}`);
  }
  return bytes;
}

export const retiredPilotCatalogBytes = () => read("public/data/catalog.json");
export const retiredPilotObservationBytes = () => read("catalog/evidence/cancellation-link-observations.json");
export const writeRetiredPilotCatalog = (target) => fs.writeFileSync(target, retiredPilotCatalogBytes());
