// Fresh, authenticated, read-only observation of the live Worker, required before any Worker
// reservation. The offline readiness (attester, deploy step one, stage, consume) never touches
// the network; this runs only at reserve, the first step that writes.
//
// The read uses Wrangler's own supported, read-only commands, so authentication stays inside
// Wrangler and this code never handles credential bytes:
//   wrangler deployments list --json, then wrangler versions view <pinned version> --json,
//   then wrangler deployments list --json again,
// each with the pinned worker name, release config and account, a bounded timeout and a
// bounded output size. Reading the deployments before and after the immutable version catches
// a deployment that lands while the observation is in flight. Failures surface only as exact
// codes; Wrangler's raw output is never echoed or returned.
//
// There is no way to hand the CLI an observation: `liveReleaseCheck` always performs its own
// read. `evaluateLiveObservation` is pure, for tests and for the read's own result.
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { WORKER_205_RECOVERY_BASELINE, canonicalJson, loadRecoveryInventory } from "./worker-release-baseline-205.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const LIVE_READ_TIMEOUT_MS = 60_000;
export const LIVE_READ_MAX_OUTPUT_BYTES = 4 * 1024 * 1024;
export const LIVE_OBSERVATION_MAX_AGE_MS = 5 * 60_000;
const CLOCK_SKEW_MS = 60_000;
const AUTH_FAILURE = /not (?:logged in|authenticated)|unauthori[sz]ed|authentication|\b40[13]\b|invalid (?:api )?token|wrangler login|login required/i;

function runWrangler({ root, run, baseline, args }) {
  const result = run(path.join(root, "node_modules", ".bin", "wrangler"),
    [...args, "--name", baseline.worker.name, "--config", path.join(root, "worker", "wrangler.release.toml"), "--json"], {
      cwd: root,
      encoding: "utf8",
      timeout: LIVE_READ_TIMEOUT_MS,
      maxBuffer: LIVE_READ_MAX_OUTPUT_BYTES,
      killSignal: "SIGKILL",
      env: { ...process.env, CLOUDFLARE_ACCOUNT_ID: baseline.worker.accountId, CI: "1", WRANGLER_SEND_METRICS: "false" },
    });
  if (result?.error?.code === "ETIMEDOUT") return { problem: "LIVE_READ_TIMEOUT" };
  if (result?.error?.code === "ENOBUFS") return { problem: "LIVE_READ_OUTPUT_TOO_LARGE" };
  if (result?.error || typeof result?.status !== "number") return { problem: "LIVE_READ_FAILED" };
  if (result.status !== 0) {
    return { problem: AUTH_FAILURE.test(`${result.stderr || ""}\n${result.stdout || ""}`) ? "LIVE_READ_AUTH_FAILED" : "LIVE_READ_FAILED" };
  }
  try { return { value: JSON.parse(String(result.stdout || "")) }; } catch { return { problem: "LIVE_READ_INVALID" }; }
}

/** One fresh observation: deployments, the pinned immutable version, deployments again. */
export function readLiveWorkerObservation({ root = ROOT, run = spawnSync, now = () => new Date(), baseline = WORKER_205_RECOVERY_BASELINE } = {}) {
  if (baseline !== WORKER_205_RECOVERY_BASELINE) return { problems: ["BASELINE_NOT_AUTHENTICATED_PRODUCTION_RECORD"], observation: null };
  const steps = [
    ["deploymentsBefore", ["deployments", "list"]],
    ["version", ["versions", "view", baseline.worker.versionId]],
    ["deploymentsAfter", ["deployments", "list"]],
  ];
  const observation = {};
  for (const [key, args] of steps) {
    const read = runWrangler({ root, run, baseline, args });
    if (read.problem) return { problems: [read.problem], observation: null };
    observation[key] = read.value;
  }
  observation.observedAt = now().toISOString();
  return { problems: [], observation };
}

// Wrangler sorts the list oldest first; the active deployment is the newest.
function activeDeployment(deployments) {
  if (!Array.isArray(deployments) || deployments.length === 0) return null;
  return [...deployments].sort((left, right) => String(left?.created_on).localeCompare(String(right?.created_on))).at(-1);
}

const plainBinding = (binding) => binding?.type === "plain_text";
const secretBinding = (binding) => binding?.type === "secret_text";

/**
 * Every exact difference between a fresh observation and the pinned baseline, against the
 * pinned inventory only (never one a caller supplies).
 */
export function evaluateLiveObservation(observation, { now = new Date(), baseline = WORKER_205_RECOVERY_BASELINE } = {}) {
  if (baseline !== WORKER_205_RECOVERY_BASELINE) return ["BASELINE_NOT_AUTHENTICATED_PRODUCTION_RECORD"];
  const loaded = loadRecoveryInventory();
  if (!loaded.inventory) return loaded.problems;
  const { inventory } = loaded;
  const pinned = baseline.worker;
  const bindings = observation?.version?.resources?.bindings;
  const record = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
  if (!record(observation) || !Array.isArray(observation.deploymentsBefore) || !Array.isArray(observation.deploymentsAfter)
    || !record(observation.version) || !Array.isArray(bindings) || typeof observation.observedAt !== "string"
    || ![...observation.deploymentsBefore, ...observation.deploymentsAfter].every(record)
    || !bindings.every((entry) => record(entry) && typeof entry.name === "string" && typeof entry.type === "string")) {
    return ["LIVE_OBSERVATION_INVALID"];
  }
  const problems = [];
  const observedAt = Date.parse(observation.observedAt);
  if (!Number.isFinite(observedAt) || observedAt > now.getTime() + CLOCK_SKEW_MS
    || now.getTime() - observedAt > LIVE_OBSERVATION_MAX_AGE_MS) problems.push("LIVE_OBSERVATION_STALE");
  const before = activeDeployment(observation.deploymentsBefore);
  const after = activeDeployment(observation.deploymentsAfter);
  if (canonicalJson(before) !== canonicalJson(after)) problems.push("LIVE_CONCURRENT_DEPLOYMENT_DRIFT");
  if (before?.id !== pinned.activeDeploymentId) problems.push("LIVE_DEPLOYMENT_DRIFT");
  const versions = Array.isArray(before?.versions) ? before.versions : [];
  if (versions.length !== 1 || versions[0]?.percentage !== 100) problems.push("LIVE_COVERAGE_DRIFT");
  if (versions.some((entry) => entry?.version_id !== pinned.versionId)
    || observation.version.id !== pinned.versionId || observation.version.number !== pinned.versionNumber) problems.push("LIVE_VERSION_DRIFT");
  if (!observation.deploymentsBefore.some((deployment) => deployment?.id === pinned.originalDeploymentId)) {
    problems.push("LIVE_ORIGINAL_DEPLOYMENT_MISSING");
  }
  if (observation.version.resources?.script?.etag !== pinned.etagObservation) problems.push("LIVE_ETAG_DRIFT");
  // Wrangler's version schema: resources.script.handlers and resources.script_runtime.compatibility_date.
  const handlers = observation.version.resources?.script?.handlers;
  if (!Array.isArray(handlers) || canonicalJson([...handlers].sort()) !== canonicalJson([...pinned.handlers].sort())
    || observation.version.resources?.script_runtime?.compatibility_date !== pinned.compatibilityDate) problems.push("LIVE_SCRIPT_RUNTIME_DRIFT");
  const expected = inventory.bindingInventory;
  const names = (filter) => bindings.filter(filter).map((binding) => binding.name).sort();
  const resources = bindings.filter((binding) => !plainBinding(binding) && !secretBinding(binding))
    .sort((left, right) => String(left.name).localeCompare(String(right.name)));
  const namesMatch = canonicalJson(names(plainBinding)) === canonicalJson(expected.plainTextNames)
    && canonicalJson(names(secretBinding)) === canonicalJson(expected.secretNames)
    && canonicalJson(resources.map(({ name, type }) => ({ name, type })))
      === canonicalJson(expected.resources.map(({ name, type }) => ({ name, type })));
  if (!namesMatch) problems.push("LIVE_BINDING_NAME_DRIFT");
  else if (canonicalJson(resources) !== canonicalJson(expected.resources)) problems.push("LIVE_RESOURCE_DRIFT");
  if (namesMatch) {
    const values = Object.fromEntries(bindings.filter(plainBinding).map((binding) => [binding.name, binding.text]));
    if (canonicalJson(values) !== canonicalJson(inventory.plainValues)) problems.push("LIVE_PLAIN_VALUE_DRIFT");
  }
  return problems;
}

/** The fresh live check a Worker reservation must pass first. Always performs its own read. */
export function liveReleaseCheck({ root = ROOT, run = spawnSync, now = () => new Date(), baseline = WORKER_205_RECOVERY_BASELINE } = {}) {
  if (baseline !== WORKER_205_RECOVERY_BASELINE) return { ok: false, problems: ["BASELINE_NOT_AUTHENTICATED_PRODUCTION_RECORD"] };
  const loaded = loadRecoveryInventory();
  if (!loaded.inventory) return { ok: false, problems: loaded.problems };
  const read = readLiveWorkerObservation({ root, run, now });
  if (read.problems.length) return { ok: false, problems: read.problems };
  const problems = evaluateLiveObservation(read.observation, { now: now() });
  return { ok: problems.length === 0, problems };
}
