// Fixed child-only historical namespace. This module supplies no grant or operational authority.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

import { installReadOnlyFrozenCliPolicy } from "./readonly-frozen-cli-policy.mjs";

const LEDGER = "/Users/michaeljacobsen/Desktop/CatalystCash Docs/Testing and QA/real-source-evidence-20260910/acquisition-ledger.jsonl";
const HASH = "05f66c364c09f01a2979220118b5c70ab20e0db82c65b569dbc87fd40f43aecd";
const fail = code => { throw new Error("historical341 replay: " + code); };
const namespace = process.env.CC_HISTORICAL341_NAMESPACE;
const frozenRoot = process.env.CC_HISTORICAL341_FROZEN_ROOT;
const manifest = process.env.CC_HISTORICAL341_MANIFEST;
if (!namespace || !frozenRoot || !manifest
  || fs.realpathSync(namespace) !== namespace || fs.realpathSync(frozenRoot) !== frozenRoot
  || !path.basename(namespace).startsWith("current341-historical-basis-")
  || !fs.statSync(namespace).isDirectory() || fs.statSync(namespace).uid !== process.getuid()
  || (fs.statSync(namespace).mode & 0o077) !== 0
  || !process.permission || process.permission.has("fs.write", namespace) || process.permission.has("fs.write", LEDGER)
  || process.permission.has("fs.write", path.join(frozenRoot, "scripts/option-b-current-inventory-package.mjs"))
  || process.argv.length !== 4 || process.argv[1] !== path.join(frozenRoot, "scripts/option-b-current-inventory-package.mjs")
  || process.argv[2] !== "--check" || process.argv[3] !== "--manifest=" + manifest) fail("CHILD_CONTEXT_REFUSED");
const file = path.join(namespace, "historical-full884.jsonl");
const stat = fs.lstatSync(file);
if (fs.realpathSync(file) !== file || !stat.isFile() || stat.isSymbolicLink()
  || stat.nlink !== 1 || stat.uid !== process.getuid() || (stat.mode & 0o077) !== 0
  || stat.size !== 141259) fail("HISTORICAL_FILE_REFUSED");
const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
let bytes;
try {
  const opened = fs.fstatSync(fd);
  if (opened.dev !== stat.dev || opened.ino !== stat.ino) fail("HISTORICAL_FILE_CHANGED");
  bytes = fs.readFileSync(fd);
  const after = fs.fstatSync(fd);
  if (after.size !== stat.size || after.nlink !== 1 || after.uid !== stat.uid
    || (after.mode & 0o077) !== 0) fail("HISTORICAL_FILE_CHANGED");
} finally { fs.closeSync(fd); }
if (bytes.length !== 141259 || crypto.createHash("sha256").update(bytes).digest("hex") !== HASH
  || bytes.at(-1) !== 10 || bytes.toString().split("\n").length !== 885) fail("HISTORICAL_BYTES_REFUSED");
const read = fs.readFileSync, open = fs.openSync;
const lapse = path.join(namespace, "historical-lapse-witness.jsonl");
// Realpath remains canonical; only these two fixed historical I/O operations are virtualized.
fs.readFileSync = function (input, options) {
  if (input !== LEDGER) return read.call(this, input, options);
  const encoding = typeof options === "string" ? options : options?.encoding;
  return encoding ? bytes.toString(encoding) : Buffer.from(bytes);
};
fs.openSync = function (input, flags, ...args) {
  if (input === LEDGER + ".grant-lapses.jsonl") {
    if (typeof flags !== "number" || (flags & (fs.constants.O_WRONLY | fs.constants.O_RDWR | fs.constants.O_CREAT
      | fs.constants.O_APPEND | fs.constants.O_TRUNC))) fail("HISTORICAL_WRITE_FORBIDDEN");
    return open.call(this, lapse, flags, ...args);
  }
  return open.call(this, input, flags, ...args);
};
installReadOnlyFrozenCliPolicy({ frozenRoot, namespace });
