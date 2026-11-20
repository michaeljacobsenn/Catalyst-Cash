#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { assertK1PermitCurrent, K1_WORKER_RELEASE_HOLD, exactKeys,
  readK1PrivateReleaseFile, readK1WorkerPermit } from "./worker-k1-release-permit.mjs";
import { createK1WorkerProvider, K1_WORKER_RELEASE_ROLE_FILES } from "./worker-k1-release-provider.mjs";
import { runK1WorkerRelease } from "./worker-k1-release.mjs";
import { APPROVED_ACQUISITION_LEDGER } from "./acquisition-approved-extension.mjs";
import { K1_PRE_BOOTSTRAP_READ_SQL, k1PreBootstrapRollbackFacts } from "./worker-k1-release-rollback.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const [operation, ...argv] = process.argv.slice(2);
const option = name => {
  const options = argv.filter(arg => arg.startsWith(name + "="));
  return options.length === 1 ? options[0].slice(name.length + 1) : null;
};

try {
  const permitPath = option("--worker-permit");
  if (!permitPath) throw new Error(K1_WORKER_RELEASE_HOLD);
  const permit = readK1WorkerPermit(permitPath);
  const reconcile = argv.includes("--reconcile");
  const inputsPath = option("--inputs");
  const credentialPath = option("--credential-file");
  if (!inputsPath || !credentialPath || !permit.operations.includes(operation)
    || ![3, 4].includes(argv.length) || (argv.length === 4 && !reconcile)) {
    throw new Error("K1_WORKER_EXACT_ARGUMENTS_REQUIRED");
  }
  if (!reconcile) assertK1PermitCurrent(permit);
  const inputs = JSON.parse(readK1PrivateReleaseFile(inputsPath, 128 * 1024));
  if (!exactKeys(inputs, ["assignment", "recordControl", "nativeRequest", "operating"])) {
    throw new Error("K1_WORKER_EXACT_INPUTS_REQUIRED");
  }
  const verifyProtectedHead = () => {
    const head = execFileSync("git", ["ls-remote", "--exit-code", "origin", "refs/heads/main"],
      { cwd: root, encoding: "utf8", timeout: 15_000, stdio: ["ignore", "pipe", "pipe"] }).trim();
    if (head !== permit.commit + "\trefs/heads/main") throw new Error("K1_WORKER_PROTECTED_HEAD_DRIFT");
  };
  verifyProtectedHead();
  const roleRoot = path.join(os.homedir(), ".config", "catalystcash", "freshness");
  const roleSecrets = permit.nativeHandoff ? {} : Object.fromEntries(Object.entries(K1_WORKER_RELEASE_ROLE_FILES).map(
    ([name, file]) => [name, readK1PrivateReleaseFile(path.join(roleRoot, file), 1024).toString("utf8").trim()],
  ));
  const delta = { assignment: inputs.assignment, recordControl: inputs.recordControl, roleSecrets, operating: inputs.operating };
  const token = readK1PrivateReleaseFile(credentialPath, 2048).toString("utf8").trim();
  const provider = createK1WorkerProvider({ permit, token });
  const verifyMigrationStatus = () => {
    verifyProtectedHead();
    execFileSync(process.execPath, ["scripts/check-remote-migrations.mjs", "--strict"], {
      cwd: root, stdio: "ignore", timeout: 600_000,
      env: { ...process.env, D1_DATABASE: "catalyst-cash-db", WRANGLER_SEND_METRICS: "false", CI: "1" },
    });
  };
  const readRollbackState = async () => {
    verifyProtectedHead();
    const schedules = await provider.readSchedules();
    const response = execFileSync(process.execPath, [
      "node_modules/wrangler/bin/wrangler.js", "d1", "execute", "catalyst-cash-db",
      "--config", "worker/wrangler.release.toml", "--remote", "--json", "--command", K1_PRE_BOOTSTRAP_READ_SQL,
    ], { cwd: root, encoding: "utf8", timeout: 40_000,
      stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, CI: "1", WRANGLER_SEND_METRICS: "false" } });
    return k1PreBootstrapRollbackFacts(JSON.parse(response), schedules, APPROVED_ACQUISITION_LEDGER);
  };
  const result = await runK1WorkerRelease({ root, operation, permit, delta, nativeRequest: inputs.nativeRequest,
    provider, reconcile, verifyMigrationStatus, readRollbackState });
  console.log(JSON.stringify(result));
} catch (error) {
  // The provider module also redacts responses. Keep uncaught errors from
  // printing a credential, provider body, local path or input value.
  const message = typeof error?.message === "string" && /^[A-Z0-9_]{4,85}$/.test(error.message)
    ? error.message : "K1_WORKER_RELEASE_HELD_FOR_RECONCILIATION";
  console.error(message);
  process.exitCode = 1;
}
