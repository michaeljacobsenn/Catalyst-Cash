// Isolated accounting qualification only. This launcher grants no operational acquisition authority.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import net from "node:net";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { captureExactInputs, verifyExactInputs } from "../freshness-exact-tuple.mjs";
import { sha256Canonical } from "../catalog-maintenance-adapter-contracts.mjs";
import { scanGeneratedContent } from "../scan-generated-content.mjs";
import { buildCurrent884TestData, CURRENT884_TEST_DATA_PINS } from "./current884-test-data.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const CURRENT884_ACCOUNTING_ENTRY = "scripts/current884-accounting-boundary.node-test.mjs";
export const CURRENT884_ACCOUNTING_PRELOAD = "scripts/test-helpers/current884-accounting-preload.mjs";
const hash = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const fail = code => { throw new Error("current884 accounting boundary: " + code); };
const required = [CURRENT884_ACCOUNTING_ENTRY, CURRENT884_ACCOUNTING_PRELOAD,
  "scripts/test-helpers/current884-test-data.mjs", "scripts/test-helpers/current884-accounting-context.mjs"];
const environment = (root, contextPath) => ({ PATH: "/usr/bin:/bin:/usr/sbin:/sbin", HOME: root,
  TMPDIR: path.dirname(root), LANG: "C", LC_ALL: "C", CC_CURRENT884_ACCOUNTING_CONTEXT: contextPath });
export function current884AccountingNodeArgs() {
  return ["--experimental-test-module-mocks", "--import", path.join(ROOT, CURRENT884_ACCOUNTING_PRELOAD),
    path.join(ROOT, CURRENT884_ACCOUNTING_ENTRY)];
}
export function prepareCurrent884AccountingContext({ root, implementationCommit }) {
  const implementation = captureExactInputs(ROOT, implementationCommit);
  for (const name of required) if (!implementation.files[name]) fail("REQUIRED_SOURCE_OMITTED");
  if (typeof root !== "string" || !root.startsWith(fs.realpathSync(os.tmpdir()) + path.sep)
    || !path.basename(root).startsWith("bounded-offline-current884-")
    || fs.realpathSync(root) !== root || (fs.lstatSync(root).mode & 0o077)
    || fs.lstatSync(root).uid !== process.getuid()) fail("PRIVATE_ROOT_REQUIRED");
  const ledgerBytes = fs.readFileSync(path.join(ROOT, "scripts/test-fixtures/approved-ledger-prefix-884.jsonl"));
  const ledgerPath = path.join(root, "shared-acquisition-ledger.jsonl");
  fs.writeFileSync(ledgerPath, ledgerBytes, { flag: "wx", mode: 0o600 });
  const sources = Object.fromEntries(Object.keys(CURRENT884_TEST_DATA_PINS)
    .map(name => [name, fs.readFileSync(path.join(ROOT, name))]));
  const at = new Date(Date.now() - 1000).toISOString();
  const data = buildCurrent884TestData({ sources, ledgerBytes, root, at });
  const body = { schemaVersion: 1, type: "current884-accounting-test-context", mode: "OFFLINE_QUALIFICATION",
    operationalAuthorization: false, counted: false, authorizedStarts: 0, implementationRoot: ROOT,
    implementation, root, entry: CURRENT884_ACCOUNTING_ENTRY, preload: CURRENT884_ACCOUNTING_PRELOAD, data };
  const context = { ...body, contextDigest: sha256Canonical(body) }, contextPath = path.join(root, "accounting-context.json");
  const text = JSON.stringify(context, null, 2) + "\n"; scanGeneratedContent("accounting-context.json", text);
  fs.writeFileSync(contextPath, text, { flag: "wx", mode: 0o600 });
  verifyExactInputs(ROOT, implementation);
  return { context, contextPath, sourceLedgerSha256: hash(ledgerBytes) };
}
export function current884AccountingSandboxProfile(root) {
  const quote = JSON.stringify;
  return "(version 1)(allow default)(deny network*)"
    + "(deny file-write* (require-not (subpath " + quote(root) + ")))"
    + "(deny file-read* (subpath " + quote("/Users/michaeljacobsen/Desktop/CatalystCash Docs/Testing and QA/real-source-evidence-20260910")
    + ") (subpath " + quote("/Users/michaeljacobsen/.config/catalystcash/catalog-control-v19-identities")
    + "))" + "(deny file-read-data (literal " + quote(root + "-forbidden.txt") + "))";
}
async function proveBoundary(root, env) {
  if (process.platform !== "darwin" || !fs.existsSync("/usr/bin/sandbox-exec")) fail("SANDBOX_UNAVAILABLE");
  const canary = root + "-forbidden.txt"; fs.writeFileSync(canary, "TEST_BOUNDARY_CANARY", { flag: "wx", mode: 0o600 });
  const server = net.createServer(socket => socket.destroy());
  try {
    await new Promise((resolve, reject) => { server.once("error", reject); server.listen({ host: "127.0.0.1", port: 0 }, resolve); });
    const profile = current884AccountingSandboxProfile(root), port = server.address().port;
    const source = [
      'import fs from "node:fs"; import net from "node:net";',
      'const root=' + JSON.stringify(root) + ',canary=' + JSON.stringify(canary) + ';',
      'const denied=run=>{try{run();process.exit(21);}catch(e){if(e.code!=="EPERM")process.exit(22);}};',
      'denied(()=>fs.readFileSync(canary)); denied(()=>fs.openSync(canary,"w"));',
      'const fd=fs.openSync(root+"/preflight-fsync.txt","wx",0o600); fs.writeSync(fd,"TEST"); fs.fsyncSync(fd); fs.closeSync(fd);',
      'const dir=fs.openSync(root,"r"); fs.fsyncSync(dir); fs.closeSync(dir);',
      'const s=net.connect({host:"127.0.0.1",port:' + port + '}); s.once("connect",()=>process.exit(23));',
      's.once("error",e=>{s.destroy();process.exit(["EPERM","EACCES","EAFNOSUPPORT","EHOSTUNREACH","ENETUNREACH"].includes(e.code)?0:24);});',
      'setTimeout(()=>process.exit(25),2000);',
    ].join("\n");
    const result = spawnSync("/usr/bin/sandbox-exec", ["-p", profile, process.execPath, "--input-type=module", "-e", source],
      { cwd: ROOT, env, encoding: "utf8", timeout: 10000 });
    if (result.status !== 0 || fs.readFileSync(canary, "utf8") !== "TEST_BOUNDARY_CANARY") fail("SANDBOX_PREFLIGHT_FAILED");
    return { mechanism: "macOS sandbox-exec", profile, profileSha256: hash(Buffer.from(profile)),
      preflightSourceSha256: hash(Buffer.from(source)), status: 0, realFsync: true,
      externalWrite: "DENIED", protectedReadCanary: "DENIED", localNetwork: "DENIED" };
  } finally {
    server.close();
    fs.rmSync(canary);
  }
}
export async function runCurrent884AccountingQualification({ root, implementationCommit }) {
  const prepared = prepareCurrent884AccountingContext({ root, implementationCommit });
  const env = environment(root, prepared.contextPath), boundary = await proveBoundary(root, env);
  const contextBody = { ...prepared.context, boundary }; delete contextBody.contextDigest;
  prepared.context = { ...contextBody, contextDigest: sha256Canonical(contextBody) };
  const text = JSON.stringify(prepared.context, null, 2) + "\n";
  scanGeneratedContent("accounting-context.json", text); fs.writeFileSync(prepared.contextPath, text);
  // A denied-read canary also proves the outer boundary in the entry before any fixture module executes.
  const canary = root + "-forbidden.txt"; fs.writeFileSync(canary, "TEST_BOUNDARY_CANARY", { flag: "wx", mode: 0o600 });
  let result;
  try { result = spawnSync("/usr/bin/sandbox-exec",
    ["-p", boundary.profile, process.execPath, ...current884AccountingNodeArgs()], { cwd: ROOT, env,
    encoding: "utf8", timeout: 60000, maxBuffer: 4 * 1024 * 1024 });
  } finally { fs.rmSync(canary); }
  verifyExactInputs(ROOT, prepared.context.implementation);
  return { ...result, contextDigest: prepared.context.contextDigest,
    originalLedgerSha256: prepared.sourceLedgerSha256, boundary, operationalAuthorization: false, authorizedStarts: 0, counted: false };
}
