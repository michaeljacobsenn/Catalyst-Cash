// Fixed child-only historical namespace. This module supplies no grant or operational authority.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import tls from "node:tls";
import dns from "node:dns";
import dnsPromises from "node:dns/promises";
import dgram from "node:dgram";
import childProcess from "node:child_process";
import { syncBuiltinESMExports } from "node:module";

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
const read = fs.readFileSync, open = fs.openSync, exec = childProcess.execFileSync;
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
const denyTransport = () => fail("TRANSPORT_FORBIDDEN");
globalThis.fetch = denyTransport;
for (const object of [http, https]) for (const name of ["request", "get"]) object[name] = denyTransport;
for (const name of ["connect", "createConnection"]) net[name] = denyTransport;
net.Socket.prototype.connect = denyTransport;
tls.connect = denyTransport;
dgram.createSocket = denyTransport;
for (const object of [dns, dnsPromises]) for (const name of Object.keys(object)) {
  if ((name === "lookup" || name === "lookupService" || name.startsWith("resolve")) && typeof object[name] === "function") {
    object[name] = denyTransport;
  }
}
// Frozen reconstruction uses only existing readonly Git commands, never a shell or another executor.
for (const name of ["spawn", "spawnSync", "exec", "execSync", "execFile", "fork"]) {
  childProcess[name] = () => fail("CHILD_PROCESS_FORBIDDEN");
}
const gitEnvironment = { PATH: "/usr/bin:/bin:/usr/sbin:/sbin", HOME: process.env.HOME, TMPDIR: namespace,
  LANG: "en_US.UTF-8", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_ATTR_NOSYSTEM: "1", GIT_OPTIONAL_LOCKS: "0", GIT_PAGER: "cat", GIT_NO_REPLACE_OBJECTS: "1" };
function readonlyGit(args, options) {
  return exec("/usr/bin/git", ["-c", "core.fsmonitor=false", "-c", "core.hooksPath=/dev/null", ...args],
    { ...options, env: gitEnvironment });
}
function authenticatedStatus(options) {
  // Worktree status invokes unsealed filters. Authenticate real cleanliness without conversion or writes.
  if (readonlyGit(["diff", "--cached", "--no-ext-diff", "--no-textconv", "HEAD", "--name-only"], options).length
    || readonlyGit(["ls-files", "--others", "--exclude-standard", "-z"], options).length) fail("CHILD_SOURCE_DIRTY");
  for (const entry of readonlyGit(["ls-tree", "-rz", "--full-tree", "HEAD"], options).toString().split("\0").filter(Boolean)) {
    const [header, name] = entry.split("\t"), [mode, type, object] = header.split(" ");
    if (type !== "blob" || !["100644", "100755"].includes(mode) || !name
      || path.isAbsolute(name) || name.split("/").includes("..")) fail("CHILD_SOURCE_DIRTY");
    const file = path.join(frozenRoot, name), stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.isSymbolicLink() || fs.realpathSync(file) !== file
      || Boolean(stat.mode & 0o100) !== (mode === "100755")) fail("CHILD_SOURCE_DIRTY");
    const bytes = read(file);
    const blob = crypto.createHash("sha1").update("blob " + bytes.length + "\0").update(bytes).digest("hex");
    if (blob !== object) fail("CHILD_SOURCE_DIRTY");
  }
  return Buffer.alloc(0);
}
function allowedGitArguments(args) {
  if (args[0] === "status") return args[1] === "--porcelain"
    && (args.length === 2 || (args.length === 3 && args[2] === "--untracked-files=all"));
  if (args[0] === "show") return args.length === 2
    && /^[a-f0-9]{40}:(catalog\/option-b-pilot-manifest-two-record\.json|public\/data\/catalog\.json)$/.test(args[1]);
  if (args[0] === "rev-parse") return args.length === 2 && (args[1] === "HEAD" || /^[a-f0-9]{40}\^\{tree\}$/.test(args[1]));
  if (args[0] === "merge-base") return args.length === 4 && args[1] === "--is-ancestor"
    && args.slice(2).every(value => /^[a-f0-9]{40}$/.test(value));
  return args.join("\0") === "ls-files\0-z\0scripts\0shared";
}
childProcess.execFileSync = function (executable, args, options) {
  if (executable !== "git" || !Array.isArray(args)
    || args.some(arg => typeof arg !== "string" || /[\0\r\n]/.test(arg)) || !allowedGitArguments(args)
    || options?.cwd !== frozenRoot
    || Object.keys(options).some(key => !["cwd", "maxBuffer"].includes(key))) fail("CHILD_PROCESS_FORBIDDEN");
  return args[0] === "status" ? authenticatedStatus(options) : readonlyGit(args, options);
};
syncBuiltinESMExports();
