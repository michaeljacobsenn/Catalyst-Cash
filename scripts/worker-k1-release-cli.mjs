#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { assertK1PermitCurrent, K1_WORKER_RELEASE_HOLD, exactKeys, releaseCanonical,
  readC341WorkerRollbackPermit, readK1PrivateReleaseFile, readK1WorkerPermit } from "./worker-k1-release-permit.mjs";
import { createK1WorkerProvider, loadK1WorkerRoleSecrets } from "./worker-k1-release-provider.mjs";
import { runC341PostBootstrapRollback, runK1WorkerRelease } from "./worker-k1-release.mjs";
import { APPROVED_ACQUISITION_LEDGER } from "./acquisition-approved-extension.mjs";
import { K1_PRE_BOOTSTRAP_READ_SQL, c341PostBootstrapReadSql, c341PostBootstrapRollbackFacts,
  k1PreBootstrapRollbackFacts } from "./worker-k1-release-rollback.mjs";
import { readC341ProtectedReleasePurpose } from "./freshness-k1-pilot-purpose.mjs";
import { validateA6IssuancePolicy } from "../shared/a6BoundedPilotAuthority.js";
import { c341GenesisAssignmentMatchesPolicy, c341GenesisInventoryBinding, C341_WORKER_PURPOSE_CORE_ID, validateC341WorkerBinding } from "../worker/src/routes/catalogControlK1PilotPurpose.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const [operation, ...argv] = process.argv.slice(2);
const option = name => {
  const options = argv.filter(arg => arg.startsWith(name + "="));
  return options.length === 1 ? options[0].slice(name.length + 1) : null;
};

async function run() {
  const permitPath = option("--worker-permit");
  if (!permitPath) throw new Error(K1_WORKER_RELEASE_HOLD);
  const rollback = operation === "rollback-c341";
  const permit = rollback ? readC341WorkerRollbackPermit(permitPath) : readK1WorkerPermit(permitPath);
  const reconcile = argv.includes("--reconcile");
  const inputsPath = option("--inputs");
  const credentialPath = option("--credential-file");
  if (!inputsPath || !credentialPath || (!rollback && !permit.operations.includes(operation))
    || ![3, 4].includes(argv.length) || (argv.length === 4 && !reconcile)) {
    throw new Error("K1_WORKER_EXACT_ARGUMENTS_REQUIRED");
  }
  if (!reconcile) assertK1PermitCurrent(permit);
  const inputs = JSON.parse(readK1PrivateReleaseFile(inputsPath, 128 * 1024));
  if (!exactKeys(inputs, rollback ? ["pauseReceipt"]
    : ["assignment", "recordControl", "nativeRequest", "operating", ...(permit.c341 ? ["c341"] : [])])) {
    throw new Error("K1_WORKER_EXACT_INPUTS_REQUIRED");
  }
  const verifyProtectedHead = () => {
    const head = execFileSync("git", ["ls-remote", "--exit-code", "origin", "refs/heads/main"],
      { cwd: root, encoding: "utf8", timeout: 15_000, stdio: ["ignore", "pipe", "pipe"] }).trim();
    if (head !== permit.commit + "\trefs/heads/main") throw new Error("K1_WORKER_PROTECTED_HEAD_DRIFT");
  };
  verifyProtectedHead();
  const verifyMigrationStatus = () => {
    verifyProtectedHead();
    execFileSync(process.execPath, ["scripts/check-remote-migrations.mjs", "--strict"], {
      cwd: root, stdio: "ignore", timeout: 600_000,
      env: { ...process.env, D1_DATABASE: "catalyst-cash-db", WRANGLER_SEND_METRICS: "false", CI: "1" },
    });
  };
  const readDatabase = (sql) => {
    verifyProtectedHead();
    const response = execFileSync(process.execPath, [
      "node_modules/wrangler/bin/wrangler.js", "d1", "execute", "catalyst-cash-db",
      "--config", "worker/wrangler.release.toml", "--remote", "--json", "--command", sql,
    ], { cwd: root, encoding: "utf8", timeout: 40_000, maxBuffer: 4 * 1024 * 1024,
      stdio: ["ignore", "pipe", "ignore"], env: { ...process.env, CI: "1", WRANGLER_SEND_METRICS: "false" } });
    return JSON.parse(response);
  };
  if (rollback) {
    if (permit.purposeCoreId !== C341_WORKER_PURPOSE_CORE_ID) throw new Error("K1_WORKER_C341_ROLLBACK_HELD");
    const token = readK1PrivateReleaseFile(credentialPath, 2048).toString("utf8").trim();
    const provider = createK1WorkerProvider({ permit, token });
    const readRollbackState = async () => {
      const schedules = await provider.readSchedules();
      const snapshot = readDatabase(c341PostBootstrapReadSql(permit));
      return c341PostBootstrapRollbackFacts(snapshot, schedules, APPROVED_ACQUISITION_LEDGER, inputs.pauseReceipt, permit);
    };
    return runC341PostBootstrapRollback({ root, permit, provider, reconcile, verifyMigrationStatus, readRollbackState });
  }
  if ((C341_WORKER_PURPOSE_CORE_ID !== null) !== Boolean(permit.c341)) throw new Error("K1_WORKER_C341_RELEASE_HELD");
  if (permit.c341) {
    const { descriptor, descriptorSha256 } = readC341ProtectedReleasePurpose(permit.commit);
    const purpose = validateC341WorkerBinding(releaseCanonical(inputs.c341), C341_WORKER_PURPOSE_CORE_ID);
    const [bootstrap, ...days] = descriptor.core.windows;
    if (!purpose || descriptorSha256 !== permit.c341.descriptorSha256 || descriptorSha256 !== purpose.descriptorSha256
      || descriptor.purposeCoreId !== C341_WORKER_PURPOSE_CORE_ID || descriptor.purposeCoreId !== permit.c341.purposeCoreId
      || purpose.assignmentIdentity !== inputs.assignment?.assignmentIdentity || purpose.mode !== permit.c341.mode
      || !c341GenesisInventoryBinding(inputs.assignment, purpose)
      || inputs.assignment.inventoryBinding.programmeRootSha256 !== descriptor.programmeRootSha256
      || (!permit.nativeHandoff && !await c341GenesisAssignmentMatchesPolicy(inputs.assignment, purpose,
        validateA6IssuancePolicy(inputs.operating?.issuancePolicy)))
      || purpose.bootstrapFrom !== bootstrap.effectiveFrom || purpose.bootstrapUntil !== bootstrap.expiresAt
      || purpose.recoveryUntil !== descriptor.core.recoveryUntil
      || days.some((day, index) => purpose.days[index].date !== day.civilDate
        || purpose.days[index].from !== day.effectiveFrom || purpose.days[index].until !== day.expiresAt)) {
      throw new Error("K1_WORKER_C341_RELEASE_BINDING_CHANGED");
    }
  }
  const roleRoot = path.join(os.homedir(), ".config", "catalystcash", "freshness");
  const roleSecrets = loadK1WorkerRoleSecrets(permit, inputs,
    file => readK1PrivateReleaseFile(path.join(roleRoot, file), 1024).toString("utf8").trim());
  const delta = { assignment: inputs.assignment, recordControl: inputs.recordControl, roleSecrets, operating: inputs.operating,
    ...(permit.c341 ? { c341: inputs.c341 } : {}) };
  const token = readK1PrivateReleaseFile(credentialPath, 2048).toString("utf8").trim();
  const provider = createK1WorkerProvider({ permit, token });
  const readRollbackState = async () => {
    verifyProtectedHead();
    const schedules = await provider.readSchedules();
    return k1PreBootstrapRollbackFacts(readDatabase(K1_PRE_BOOTSTRAP_READ_SQL), schedules, APPROVED_ACQUISITION_LEDGER);
  };
  return runK1WorkerRelease({ root, operation, permit, delta, nativeRequest: inputs.nativeRequest,
    provider, reconcile, verifyMigrationStatus, readRollbackState });
}

try {
  console.log(JSON.stringify(await run()));
} catch (error) {
  // The provider module also redacts responses. Keep uncaught errors from
  // printing a credential, provider body, local path or input value.
  const message = typeof error?.message === "string" && /^[A-Z0-9_]{4,85}$/.test(error.message)
    ? error.message : "K1_WORKER_RELEASE_HELD_FOR_RECONCILIATION";
  console.error(message);
  process.exitCode = 1;
}
