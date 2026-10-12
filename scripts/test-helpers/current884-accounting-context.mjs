// Isolated accounting qualification only. This launcher grants no operational acquisition authority.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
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
export function current884AccountingNodeArgs(root) {
  return ["--permission", "--allow-fs-read=" + ROOT, "--allow-fs-read=" + root, "--allow-fs-write=" + root,
    "--allow-worker", "--experimental-test-module-mocks", "--import", path.join(ROOT, CURRENT884_ACCOUNTING_PRELOAD),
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
export function runCurrent884AccountingQualification({ root, implementationCommit }) {
  const prepared = prepareCurrent884AccountingContext({ root, implementationCommit });
  const args = current884AccountingNodeArgs(root);
  const result = spawnSync(process.execPath, args, { cwd: ROOT, env: environment(root, prepared.contextPath),
    encoding: "utf8", timeout: 60000, maxBuffer: 4 * 1024 * 1024 });
  verifyExactInputs(ROOT, prepared.context.implementation);
  return { ...result, contextDigest: prepared.context.contextDigest,
    originalLedgerSha256: prepared.sourceLedgerSha256, operationalAuthorization: false, authorizedStarts: 0, counted: false };
}
