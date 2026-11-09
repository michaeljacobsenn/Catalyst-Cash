#!/usr/bin/env node
// One pilot day from the command line: the composed cycle, bound to the production environment.
//
// `freshness-daily-cycle.mjs` owns the order of a day (ledger prefix, anchor renewal,
// registration, scoped run, verdict) and nothing else; its steps were always "the environment's
// own bound steps", and until now no command bound them. This is that command. It reads the
// renewal configuration, loads the pinned environment module from a checkout proven to be the
// configured snapshot (`freshness-pilot-environment-loader.mjs`), binds it — which refuses any
// missing or mismatched input before the day is claimed or anything is captured or signed — and
// runs the day:
//
//   renew    `configuredAnchorRenewal` (K-1 or K-2 by configuration, one anchor per civil day)
//   register the runtime's `tools/sync-record-release.mjs`, after promoting the day's anchor into
//            the one directory the scoped run reads
//   scoped   the protected selector's `--supervised`, the scheduler's own target
//   verdict  `evaluateCountedCycle`
//
// The Worker's report status and the 09:30 monitoring tick are observed after the run, so a day
// judged here without them is provisional and says so (criteria e4/e7); the runbook's acceptance
// command judges it again once they are observed. Production runs only an ACTIVE configuration.
// Nothing here installs, schedules or activates anything.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runDailyPilotCycle } from "./freshness-daily-cycle.mjs";
import { configuredAnchorRenewal, readAnchorRenewalConfiguration } from "./freshness-pilot-anchor-renewal.mjs";
import { loadVerifiedEnvironmentModule } from "./freshness-pilot-environment-loader.mjs";

import { assertPilotTestDayConfinement, inspectPilotTestDayOwnership, readPilotDayState, runRecordedPilotDay, runProductionK1ObservedScopedDayWorkflow } from "./freshness-pilot-day-state.mjs";
import { inspectPilotPreclaimReadiness } from "./freshness-pilot-preclaim-readiness.mjs";

const fail = (code, detail) => {
  throw Object.assign(new TypeError("pilot daily cycle: " + code + (detail ? ": " + detail : "")), { code });
};
const plain = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);

function refused(stoppedAt, detail) {
  return Object.freeze({ schemaVersion: 1, type: "scoped-pilot-daily-cycle-receipt", completedSteps: Object.freeze([]),
    stoppedAt, detail, counted: false, verdict: null, code: 78 });
}

/**
 * Run one day. `qualification` is the disposable seam — `{ captureAttempt | captureLaunch, runScoped,
 * pinnedKeys, allowGenerated }` — used only with an INACTIVE configuration inside the temporary
 * directory (the renewal enforces both); the process entry never passes it.
 */
export async function runPilotDailyCycleCommand({ root, supervisor = null, workerStatus = null, tick = null, qualification = null, dayOwnership = null }) {
  const config = readAnchorRenewalConfiguration(root);
  if (!qualification && config.activation !== "ACTIVE") {
    return refused("RENEWAL_CONFIGURATION_INACTIVE", "the configuration is staged, not activated; activation is Michael's decision");
  }
  if (!qualification) {
    if (supervisor !== null || workerStatus !== null || tick !== null || dayOwnership !== null)
      return refused("PILOT_PRODUCTION_ROOT_ONLY", "Use the protected root only; original presence, ownership and observations cannot be supplied by the caller.");
    const preclaim = inspectPilotPreclaimReadiness(config);
    if (config.signingPath !== "K1_SUPERVISED")
      return Object.freeze({ ...refused("PILOT_K2_PRODUCTION_CONNECTION_UNQUALIFIED", "Keep delegated operation held until its production owner, role keys, custody and recurring authority are qualified."), preclaim });
    if (preclaim.stoppedAt !== "PILOT_K1_PRESENCE_UNAVAILABLE")
      return Object.freeze({ ...refused(preclaim.stoppedAt, preclaim.action), preclaim });
    // Read-only diagnostics never grant presence. The fixed original workflow must independently
    // recollect every actual grant/availability/identity/selected-authority fact before it can claim.
    const boundary = await runProductionK1ObservedScopedDayWorkflow(root);
    return boundary.dayOutcome
      ? Object.freeze({ ...boundary.dayOutcome, preclaim })
      : Object.freeze({ ...refused(boundary.stoppedAt, "Resolve the original protected production boundary; no caller presence or retry can replace it."), preclaim, boundary });
  }
  assertPilotTestDayConfinement(config, qualification);
  if (config.environmentModule === null) return refused("RENEWAL_ENVIRONMENT_MODULE_UNPINNED", "no environment module is configured");
  if (dayOwnership !== null) inspectPilotTestDayOwnership({ handle: dayOwnership, config, qualification, route: "DAILY" });
  const dayState = readPilotDayState(config);
  if (!dayState.newDayAllowed && dayOwnership === null) return Object.freeze({ ...refused("PILOT_DAY_" + dayState.state, dayState.action), dayState });
  const { module, checkout } = await loadVerifiedEnvironmentModule(config, { allowGenerated: qualification?.allowGenerated === true });
  if (typeof module.bindAnchorRenewalEnvironment !== "function" || typeof module.bindDailyCycleEnvironment !== "function") {
    fail("PILOT_ENVIRONMENT_MODULE_INVALID", "the environment module binds neither the renewal nor the day");
  }
  const cycle = module.bindDailyCycleEnvironment({ config, root,
    qualification: qualification ? { runScoped: qualification.runScoped } : null });
  const environment = await module.bindAnchorRenewalEnvironment({ config, root,
    qualification: qualification ? { captureAttempt: qualification.captureAttempt, captureLaunch: qualification.captureLaunch } : null });
  try {
    const receipt = await runRecordedPilotDay({ config, qualification, dayOwnership, execute: ({ recordProgress, civilDate, dayOwnership }) => runDailyPilotCycle({
      ledgerPath: config.ledgerPath, allocation: cycle.allocation,
      renewAnchor: configuredAnchorRenewal({ root, environment, supervisor, expectedConfigSha256: config.configSha256, dayOwnership,
        qualification: qualification ? { pinnedKeys: qualification.pinnedKeys } : null }),
      registerAnchor: cycle.registerAnchor, runScoped: cycle.runScoped,
      workerStatus, tick, civilDate, recordProgress,
    }) });
    return Object.freeze({ ...receipt, environment: Object.freeze({ checkoutCommit: checkout.commit, checkoutDigest: checkout.digest,
      descriptorSha256: cycle.descriptorSha256, configSha256: config.configSha256 }) });
  } finally {
    environment.close?.();
  }
}

function readObservation(file, label) {
  if (typeof file !== "string" || !path.isAbsolute(file)) fail("USAGE", `${label} must be an absolute path`);
  let value;
  try { value = JSON.parse(fs.readFileSync(file, "utf8")); } catch { fail("OBSERVATION_UNREADABLE", label); }
  if (!plain(value)) fail("OBSERVATION_UNREADABLE", label);
  return value;
}

async function main(argv) {
  const flags = new Map();
  for (let index = 0; index < argv.length; index += 2) {
    const flag = argv[index];
    if (!["--root", "--supervised-by", "--worker-status", "--tick"].includes(flag) || flags.has(flag) || argv[index + 1] === undefined) {
      fail("USAGE", "--root <protected root> [--supervised-by <principal>] [--worker-status <file>] [--tick <file>]");
    }
    flags.set(flag, argv[index + 1]);
  }
  if (!flags.get("--root")) fail("USAGE", "--root is required");
  return runPilotDailyCycleCommand({ root: flags.get("--root"), supervisor: flags.get("--supervised-by") ?? null,
    workerStatus: flags.has("--worker-status") ? readObservation(flags.get("--worker-status"), "--worker-status") : null,
    tick: flags.has("--tick") ? readObservation(flags.get("--tick"), "--tick") : null });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then((receipt) => {
    process.stdout.write(JSON.stringify(receipt, null, 2) + "\n");
    process.exitCode = receipt.code;
  }, (error) => {
    process.stderr.write(JSON.stringify({ refused: typeof error?.code === "string" ? error.code : "UNEXPECTED_FAILURE",
      detail: String(error?.message || error).slice(0, 600) }) + "\n");
    process.exitCode = 78;
  });
}
