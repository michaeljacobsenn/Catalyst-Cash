// Read-only inventory of everything that would have to be running for the
// catalogs to stay fresh: schedulers, publication paths, and the retained
// external watcher runtime.
//
// Nothing in this module writes, fetches, acknowledges, or mutates. Absence is
// always reported as an explicit state with a reason, never omitted, because a
// scheduler that has silently disappeared is exactly the failure this report
// exists to surface.

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// Observation states, weakest to strongest. "configured" means a definition
// exists in source; "installed" means it is present on this host; "enabled"
// means the host would run it; "executed" means this inventory found a
// first-hand record of a run. Nothing here can reach "independently observed" —
// that requires a second system, which this read-only report is not.
export const OPERATION_STATES = Object.freeze([
  "unknown",
  "configured",
  "installed",
  "disabled",
  "paused",
  "enabled",
  "executed",
]);

const DEFAULT_HOST = Object.freeze({
  home: os.homedir(),
  launchAgentsDir: path.join(os.homedir(), "Library", "LaunchAgents"),
  codexAutomationsDir: path.join(os.homedir(), ".codex", "automations"),
  retainedRuntimeDb: path.join(
    os.homedir(),
    ".codex/automations/catalyst-cash-catalog-refresh/trust/catalog/control-v19/catalog-control.sqlite",
  ),
});

export function defaultHostPaths(overrides = {}) {
  return { ...DEFAULT_HOST, ...overrides };
}

function readTextIfPresent(filePath) {
  try {
    return fs.readFileSync(filePath, "utf8");
  } catch {
    return null;
  }
}

function readJsonIfPresent(filePath) {
  const text = readTextIfPresent(filePath);
  if (text == null) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

// A launchd job can be present as a plist, loaded, and enabled independently.
// Reporting only "the plist exists" is how a disabled watcher gets mistaken for
// a running one, so each fact is captured separately.
export function inventoryLaunchdJobs(host = defaultHostPaths(), { labelPrefix = "com.catalystcash." } = {}) {
  const jobs = [];
  let plistNames = [];
  try {
    plistNames = fs.readdirSync(host.launchAgentsDir)
      .filter((name) => name.startsWith(labelPrefix) && name.endsWith(".plist"))
      .sort();
  } catch {
    return [{
      id: "launchd",
      kind: "launchd",
      state: "unknown",
      reason: "LAUNCH_AGENTS_DIRECTORY_UNREADABLE",
      detail: { launchAgentsDir: host.launchAgentsDir },
    }];
  }
  let loadedLabels = null;
  try {
    loadedLabels = new Set(
      execFileSync("launchctl", ["list"], { encoding: "utf8", timeout: 10_000 })
        .split("\n")
        .map((line) => line.trim().split(/\s+/).pop())
        .filter(Boolean),
    );
  } catch {
    loadedLabels = null;
  }
  for (const name of plistNames) {
    const label = name.replace(/\.plist$/, "");
    const plistPath = path.join(host.launchAgentsDir, name);
    const body = readTextIfPresent(plistPath) || "";
    const disabledInPlist = /<key>Disabled<\/key>\s*<true\s*\/>/.test(body);
    const loaded = loadedLabels == null ? null : loadedLabels.has(label);
    jobs.push({
      id: label,
      kind: "launchd",
      state: loaded == null ? "unknown" : loaded ? "enabled" : disabledInPlist ? "disabled" : "installed",
      reason: loaded == null
        ? "LAUNCHCTL_UNAVAILABLE"
        : loaded
          ? null
          : disabledInPlist
            ? "PLIST_MARKS_JOB_DISABLED"
            : "PLIST_PRESENT_BUT_NOT_LOADED",
      detail: {
        plistPath,
        disabledInPlist,
        loaded,
        runAtLoad: /<key>RunAtLoad<\/key>\s*<true\s*\/>/.test(body),
        startCalendarInterval: /<key>StartCalendarInterval<\/key>/.test(body),
      },
    });
  }
  if (jobs.length === 0) {
    jobs.push({
      id: "launchd",
      kind: "launchd",
      state: "unknown",
      reason: "NO_MATCHING_LAUNCH_AGENT_PLIST",
      detail: { launchAgentsDir: host.launchAgentsDir, labelPrefix },
    });
  }
  return jobs;
}

function tomlScalar(body, key) {
  const match = new RegExp(`^${key}\\s*=\\s*"([^"]*)"`, "m").exec(body);
  return match ? match[1] : null;
}

function tomlNumber(body, key) {
  const match = new RegExp(`^${key}\\s*=\\s*(\\d+)`, "m").exec(body);
  return match ? Number(match[1]) : null;
}

// The six catalog Codex roles are the only thing that currently performs
// research, judging, and writing. Their paused state is the single largest
// reason nothing is being maintained today, so it is reported per role rather
// than as one aggregate.
export function inventoryCodexAutomations(host = defaultHostPaths(), { automationIds = null } = {}) {
  const wanted = automationIds ? new Set(automationIds) : null;
  let entries = [];
  let directoryReadable = true;
  try {
    entries = fs.readdirSync(host.codexAutomationsDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();
  } catch {
    directoryReadable = false;
  }
  if (!directoryReadable) {
    // A named role must stay visible even when the whole automations tree has
    // vanished. Collapsing to one generic row is exactly how a scheduled writer
    // disappears from a status report without anyone noticing.
    if (!wanted) {
      return [{
        id: "codex-automations",
        kind: "codex-automation",
        state: "unknown",
        reason: "CODEX_AUTOMATIONS_DIRECTORY_UNREADABLE",
        detail: { codexAutomationsDir: host.codexAutomationsDir },
      }];
    }
    return [...wanted].sort().map((id) => ({
      id,
      kind: "codex-automation",
      state: "unknown",
      reason: "CODEX_AUTOMATIONS_DIRECTORY_UNREADABLE",
      detail: { codexAutomationsDir: host.codexAutomationsDir },
    }));
  }
  const rows = [];
  for (const id of entries) {
    if (wanted && !wanted.has(id)) continue;
    const tomlPath = path.join(host.codexAutomationsDir, id, "automation.toml");
    const body = readTextIfPresent(tomlPath);
    if (body == null) {
      if (wanted) {
        rows.push({
          id,
          kind: "codex-automation",
          state: "unknown",
          reason: "AUTOMATION_TOML_MISSING",
          detail: { tomlPath },
        });
      }
      continue;
    }
    const status = tomlScalar(body, "status");
    const updatedAt = tomlNumber(body, "updated_at");
    rows.push({
      id,
      kind: "codex-automation",
      state: status === "PAUSED" ? "paused" : status === "ACTIVE" ? "enabled" : "unknown",
      reason: status === "PAUSED" ? "AUTOMATION_PAUSED" : status ? null : "AUTOMATION_STATUS_ABSENT",
      detail: {
        tomlPath,
        name: tomlScalar(body, "name"),
        status,
        rrule: tomlScalar(body, "rrule"),
        model: tomlScalar(body, "model"),
        executionEnvironment: tomlScalar(body, "execution_environment"),
        configUpdatedAt: updatedAt == null ? null : new Date(updatedAt).toISOString(),
      },
    });
  }
  if (wanted) {
    for (const id of wanted) {
      if (!rows.some((row) => row.id === id)) {
        rows.push({
          id,
          kind: "codex-automation",
          state: "unknown",
          reason: "AUTOMATION_DIRECTORY_ABSENT",
          detail: { codexAutomationsDir: host.codexAutomationsDir },
        });
      }
    }
    rows.sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));
  }
  return rows;
}

// Worker cron is declared in source. Source declaring a trigger says nothing
// about whether the deployed Worker carries it, so this row can never rise
// above "configured" from a local read.
export function inventoryWorkerCron(root) {
  const wranglerPath = path.join(root, "worker", "wrangler.toml");
  const body = readTextIfPresent(wranglerPath);
  if (body == null) {
    return [{
      id: "worker-cron",
      kind: "worker-cron",
      state: "unknown",
      reason: "WRANGLER_CONFIG_UNREADABLE",
      detail: { wranglerPath },
    }];
  }
  const match = /^crons\s*=\s*\[([^\]]*)\]/m.exec(body);
  const crons = match
    ? [...match[1].matchAll(/"([^"]+)"/g)].map((entry) => entry[1])
    : [];
  return [{
    id: "worker-cron",
    kind: "worker-cron",
    state: crons.length > 0 ? "configured" : "unknown",
    reason: crons.length > 0
      ? "DEPLOYED_TRIGGER_STATE_NOT_LOCALLY_OBSERVABLE"
      : "NO_CRON_TRIGGERS_DECLARED",
    detail: { wranglerPath, crons },
  }];
}

// Catalog-control monitoring is an independent Worker path, not part of the
// Mac execution host. This inventory establishes only that the source,
// persistence migration, scheduled hook and retrying outbox are wired in the
// checkout. It deliberately cannot claim the Worker was deployed, the D1
// migration was applied, or a notification destination accepted a delivery.
export function inventoryCatalogControlMonitor(root) {
  const paths = {
    route: path.join(root, "worker/src/routes/catalogControlRoutes.js"),
    alerts: path.join(root, "worker/src/routes/catalogControlAlerts.js"),
    scheduled: path.join(root, "worker/src/routes/catalogControlScheduled.js"),
    workerEntry: path.join(root, "worker/src/index.js"),
    migrationBase: path.join(root, "worker/migrations/0029_catalog_control_heartbeats.sql"),
    migrationBinding: path.join(root, "worker/migrations/0030_catalog_control_heartbeat_v5.sql"),
    migrationCurrentness: path.join(root, "worker/migrations/0031_catalog_control_currentness.sql"),
  };
  const route = readTextIfPresent(paths.route);
  const alerts = readTextIfPresent(paths.alerts);
  const scheduled = readTextIfPresent(paths.scheduled);
  const workerEntry = readTextIfPresent(paths.workerEntry);
  const migrationBase = readTextIfPresent(paths.migrationBase);
  const migrationBinding = readTextIfPresent(paths.migrationBinding);
  const migrationCurrentness = readTextIfPresent(paths.migrationCurrentness);

  // These are deliberately named source-contract signals. They prove that the
  // expected modules and schema declarations are present and connected in this
  // checkout; only the focused Worker tests execute the behavior. A local
  // inventory still cannot prove a deployed route, migration, trigger or alert.
  const checks = {
    routeModuleSignals: Boolean(
      route?.includes('const HEARTBEAT_PATH = "/api/admin/catalog-control/heartbeat"')
      && route.includes('const STATUS_PATH = "/api/admin/catalog-control/status"')
      && route.includes("export async function handleCatalogControlRoute")
      && route.includes("if (!isAuthorized(request, configuredToken))")
      && route.includes("areCatalogControlTokensSeparated(heartbeatToken, statusToken)"),
    ),
    routeRegistrationSignals: Boolean(
      workerEntry?.includes('from "./routes/catalogControlRoutes.js"')
      && workerEntry.includes("const catalogControlResponse = await handleCatalogControlRoute({")
      && workerEntry.includes("if (catalogControlResponse) return catalogControlResponse"),
    ),
    deadManAndRetrySignals: Boolean(
      alerts?.includes("export async function monitorCatalogControl")
      && alerts.includes("await flushCatalogControlAlerts")
      && alerts.includes("ON CONFLICT(fingerprint)")
      && alerts.includes("alertBackoffMinutes")
      && alerts.includes("requeueExpiredAlertLeases"),
    ),
    scheduledModuleSignals: Boolean(
      scheduled?.includes("export async function runCatalogControlScheduled")
      && scheduled.includes("const monitorJob = Promise.resolve()")
      && scheduled.includes(".then(() => monitor(env))")
      && scheduled.includes("catalog_control_alert_delivery_pending"),
    ),
    scheduledRegistrationSignals: Boolean(
      workerEntry?.includes('from "./routes/catalogControlScheduled.js"')
      && workerEntry.includes("async scheduled(controller, env, ctx)")
      && workerEntry.includes("ctx.waitUntil(runCatalogControlScheduled(controller, env))"),
    ),
    migrationChainSignals: Boolean(
      migrationBase?.includes("CREATE TABLE IF NOT EXISTS catalog_control_runs")
      && migrationBase.includes("CREATE TABLE IF NOT EXISTS catalog_control_monitor")
      && migrationBase.includes("CREATE TABLE IF NOT EXISTS catalog_control_alert_outbox")
      && migrationBase.includes("attempt_count INTEGER NOT NULL DEFAULT 0")
      && migrationBase.includes("next_attempt_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP")
      && migrationBase.includes("lease_until TEXT")
      && migrationBinding?.includes("ADD COLUMN release_binding_receipt_canonical_hash TEXT")
      && migrationBinding.includes("ADD COLUMN adapter_currentness_blocker_count INTEGER")
      && migrationCurrentness?.includes("ADD COLUMN currentness_json TEXT NOT NULL DEFAULT '{}'")
    ),
  };
  const configured = Object.values(checks).every(Boolean);
  return [{
    id: "catalog-control-monitor",
    kind: "independent-monitor",
    state: configured ? "configured" : "unknown",
    reason: configured
      ? "SOURCE_CONTRACT_SIGNALS_PRESENT_DEPLOYMENT_UNOBSERVED"
      : "MONITOR_SOURCE_CONTRACT_INCOMPLETE",
    detail: {
      checks,
      evidenceClass: "SOURCE_CONTRACT_SIGNALS_ONLY",
      paths: Object.fromEntries(Object.entries(paths).map(([key, value]) => [key, path.relative(root, value)])),
      deploymentObserved: false,
      alertDeliveryObserved: false,
    },
  }];
}

export function inventoryCiWorkflows(root) {
  const dir = path.join(root, ".github", "workflows");
  let names = [];
  try {
    names = fs.readdirSync(dir).filter((name) => name.endsWith(".yml") || name.endsWith(".yaml")).sort();
  } catch {
    return [{
      id: "ci-workflows",
      kind: "ci-workflow",
      state: "unknown",
      reason: "WORKFLOW_DIRECTORY_UNREADABLE",
      detail: { dir },
    }];
  }
  return names.map((name) => {
    const body = readTextIfPresent(path.join(dir, name)) || "";
    const schedules = [...body.matchAll(/cron:\s*["']([^"']+)["']/g)].map((entry) => entry[1]);
    return {
      id: name,
      kind: "ci-workflow",
      state: "configured",
      reason: "REMOTE_RUN_HISTORY_NOT_LOCALLY_OBSERVABLE",
      detail: {
        path: path.join(".github", "workflows", name),
        name: /^name:\s*(.+)$/m.exec(body)?.[1]?.trim() || null,
        schedules,
        triggersOnPullRequest: /^\s*pull_request:/m.test(body),
        triggersOnPushMain: /branches:\s*\n\s*-\s*main/.test(body),
        triggersOnWorkflowDispatch: /^\s*workflow_dispatch:/m.test(body),
      },
    };
  });
}

// Every way approved bytes can reach a user. F1 only enumerates them and states
// what is known; binding each to a verified release is F2's job. A path whose
// enforcement is unknown is listed as unknown, never as safe.
export function inventoryReleasePaths(root) {
  const packageJson = readJsonIfPresent(path.join(root, "package.json")) || {};
  const scripts = packageJson.scripts || {};
  const workerDeploy = scripts["deploy:worker"] || "";
  const siteDeploy = scripts["deploy:site"] || "";
  const commandSteps = (script) => script.split(/\s+&&\s+/).map((step) => step.trim());
  const ordered = (steps, patterns) => {
    let cursor = -1;
    return patterns.every((pattern) => {
      const index = steps.findIndex((step, candidate) => candidate > cursor && pattern.test(step));
      if (index < 0) return false;
      cursor = index;
      return true;
    });
  };
  const workerGuarded = ordered(commandSteps(workerDeploy), [
    /^RELEASE_ATTEMPT_ID=\$\(node scripts\/release-preflight\.mjs reserve worker\)$/,
    /^node scripts\/release-artifact\.mjs stage worker --attempt="\$RELEASE_ATTEMPT_ID"$/,
    /^npm run db:migration:status -- --strict$/,
    /^node scripts\/release-artifact\.mjs consume worker --attempt="\$RELEASE_ATTEMPT_ID" --publish$/,
    /^RELEASE_ATTEMPT_ID="\$RELEASE_ATTEMPT_ID" node scripts\/release-preflight\.mjs confirm worker$/,
  ]);
  const siteGuarded = ordered(commandSteps(siteDeploy), [
    /^RELEASE_ATTEMPT_ID=\$\(node scripts\/release-preflight\.mjs reserve site\)$/,
    /^npx wrangler pages deploy site --project-name=catalystcash$/,
    /^RELEASE_ATTEMPT_ID="\$RELEASE_ATTEMPT_ID" node scripts\/release-preflight\.mjs confirm site$/,
  ]);
  const paths = [
    {
      id: "github-pages-workflow",
      kind: "static-site",
      mechanism: ".github/workflows/deploy.yml (gh-pages)",
      credential: "GITHUB_TOKEN (workflow-scoped)",
      present: fs.existsSync(path.join(root, ".github", "workflows", "deploy.yml")),
      verifiedReleaseConsumption: "declared-in-workflow",
      note: "G1 gates this path on the verified SHA. It constrains only this path.",
    },
    {
      id: "wrangler-worker-deploy",
      kind: "worker",
      mechanism: `npm run deploy:worker (${workerDeploy || "absent"})`,
      credential: "local Wrangler/Cloudflare credentials",
      present: Boolean(workerDeploy),
      verifiedReleaseConsumption: workerGuarded ? "local-guardrail-configured" : "unknown",
      note: workerGuarded
        ? "The repository command reserves, stages, consumes and confirms one attempt. Deployment and destination observation are still external."
        : "The local CLI path is not fully bound to the repository release guardrail.",
    },
    {
      id: "wrangler-pages-deploy",
      kind: "static-site",
      mechanism: `npm run deploy:site (${siteDeploy || "absent"})`,
      credential: "local Wrangler/Cloudflare credentials",
      present: Boolean(siteDeploy),
      verifiedReleaseConsumption: siteGuarded ? "local-guardrail-configured" : "unknown",
      note: siteGuarded
        ? "The repository command carries one reservation identifier through confirmation. Deployment and destination observation are still external."
        : "The local CLI path is not fully bound to the repository release guardrail.",
    },
    {
      id: "controller-release-writer",
      kind: "catalog-release",
      mechanism: "Codex automation catalyst-cash-catalog-refresh (Catalog Verified Release Writer)",
      credential: "automation host credentials",
      present: true,
      verifiedReleaseConsumption: "unknown",
      note: "Currently paused; its publication path is not exercised by repository CI.",
    },
    {
      id: "native-app-store",
      kind: "native",
      mechanism: "Xcode archive plus App Store Connect submission",
      credential: "Apple developer credentials",
      present: fs.existsSync(path.join(root, "ios")),
      verifiedReleaseConsumption: "unknown",
      note: "Native submissions carry their own bundled catalog snapshot.",
    },
    {
      id: "cloudflare-dashboard",
      kind: "manual",
      mechanism: "Cloudflare dashboard deploy or build integration",
      credential: "Cloudflare account access",
      present: null,
      verifiedReleaseConsumption: "unknown",
      note: "Existence cannot be determined locally; must be confirmed in the account.",
    },
  ];
  return paths.map((entry) => ({
    ...entry,
    state: entry.present === true ? "configured" : entry.present === false ? "unknown" : "unknown",
    reason: entry.present === true
      ? "ENFORCEMENT_BINDING_NOT_ESTABLISHED"
      : entry.present === false
        ? "PATH_NOT_PRESENT_IN_THIS_CHECKOUT"
        : "PATH_EXISTENCE_NOT_LOCALLY_OBSERVABLE",
  }));
}

function sqliteQuery(dbPath, sql) {
  // immutable=1 plus mode=ro guarantees the retained ledger cannot be written,
  // journalled, or checkpointed by this inspection.
  const uri = `file:${dbPath}?mode=ro&immutable=1`;
  const out = execFileSync("sqlite3", ["-json", uri, sql], { encoding: "utf8", timeout: 30_000 });
  return out.trim() ? JSON.parse(out) : [];
}

// The retained runtime is a different snapshot from the current watch plan. It
// is reconciled, never counted as coverage: its sources and its pending events
// are reported as things to resolve, not as work already done.
export function inspectRetainedRuntime(host = defaultHostPaths()) {
  const dbPath = host.retainedRuntimeDb;
  if (!dbPath || !fs.existsSync(dbPath)) {
    return {
      available: false,
      reason: "RETAINED_RUNTIME_DATABASE_ABSENT",
      dbPath: dbPath || null,
    };
  }
  try {
    const [counts] = sqliteQuery(dbPath, `
      select
        (select count(*) from surfaces) as surfaceCount,
        (select count(*) from surfaces where active=1) as activeSurfaceCount,
        (select count(*) from sources) as sourceCount,
        (select count(*) from sources where active=1) as activeSourceCount,
        (select count(*) from source_urls) as sourceUrlCount,
        (select count(*) from source_facts) as legacySourceFactCount,
        (select count(*) from events where status='PENDING') as pendingEventCount,
        (select count(distinct fingerprint) from events where status='PENDING') as pendingEventFingerprintCount,
        (select count(*) from events where status='ACKNOWLEDGED') as acknowledgedEventCount,
        (select count(*) from observations) as observationCount,
        (select count(*) from capture_objects) as captureObjectCount,
        (select count(*) from verified_packets) as verifiedPacketCount
    `);
    const attempts = sqliteQuery(dbPath, `
      select attempt_id as attemptId, run_kind as runKind, state, started_at as startedAt,
             completed_at as completedAt, registry_source_count as registrySourceCount,
             error_code as errorCode
      from attempts order by started_at desc limit 5
    `);
    const pendingByCategory = sqliteQuery(dbPath, `
      select category, severity, count(*) as count,
             count(distinct fingerprint) as distinctFingerprints,
             count(distinct source_id) as distinctSources,
             min(created_at) as firstSeenAt, max(created_at) as lastSeenAt
      from events where status='PENDING'
      group by category, severity order by count desc
    `);
    const deliveries = sqliteQuery(dbPath, `
      select status, count(*) as count, max(updated_at) as lastUpdatedAt
      from remote_deliveries group by status order by count desc
    `);
    const sourceUrls = sqliteQuery(dbPath, "select url from source_urls").map((row) => row.url);
    const lastCommittedFull = attempts.find((row) => row.runKind === "FULL" && row.state === "COMMITTED") || null;
    return {
      available: true,
      dbPath,
      counts,
      attempts,
      pendingByCategory,
      deliveries,
      sourceUrls,
      lastCommittedFullAttemptAt: lastCommittedFull?.completedAt || null,
      // An empty legacy table is not proof that record coverage was never
      // produced; the v19.1 runtime exports records outside source_facts.
      legacySourceFactInterpretation: counts.legacySourceFactCount === 0
        ? "EMPTY_LEGACY_TABLE_IS_NOT_EVIDENCE_OF_ABSENT_RECORD_COVERAGE"
        : "LEGACY_TABLE_POPULATED",
    };
  } catch (error) {
    return {
      available: false,
      reason: "RETAINED_RUNTIME_READ_FAILED",
      dbPath,
      detail: String(error?.message || error).slice(0, 400),
    };
  }
}

// The retained runtime's source set and the current plan's candidate URLs were
// produced by different snapshots. Overlap is the only part that can be reused;
// the two remainders are separate pieces of work and are reported as such.
export function reconcileRetainedSources(retained, currentSourceUrls) {
  const current = new Set(currentSourceUrls);
  if (!retained?.available) {
    return {
      reconciled: false,
      reason: retained?.reason || "RETAINED_RUNTIME_UNAVAILABLE",
      currentUniqueUrlCount: current.size,
    };
  }
  const normalize = (url) => {
    try {
      const parsed = new URL(url);
      parsed.hash = "";
      return parsed.toString();
    } catch {
      return url;
    }
  };
  const retainedSet = new Set(retained.sourceUrls.map(normalize));
  const currentSet = new Set([...current].map(normalize));
  const shared = [...currentSet].filter((url) => retainedSet.has(url));
  return {
    reconciled: true,
    retainedUniqueUrlCount: retainedSet.size,
    currentUniqueUrlCount: currentSet.size,
    sharedUrlCount: shared.length,
    retainedOnlyUrlCount: retainedSet.size - shared.length,
    currentOnlyUrlCount: currentSet.size - shared.length,
    interpretation: "Retained-only URLs are unbound legacy registrations awaiting"
      + " identity reconciliation. Current-only URLs have never been fetched by"
      + " this runtime. Shared URLs prove nothing beyond registration overlap.",
  };
}

export function buildOperationsInventory({ root, host = defaultHostPaths(), includeRetainedRuntime = true } = {}) {
  const retained = includeRetainedRuntime
    ? inspectRetainedRuntime(host)
    : { available: false, reason: "RETAINED_RUNTIME_INSPECTION_DISABLED", dbPath: host.retainedRuntimeDb };
  return {
    monitors: inventoryCatalogControlMonitor(root),
    schedulers: [
      ...inventoryLaunchdJobs(host),
      ...inventoryCodexAutomations(host, {
        automationIds: [
          "app-code-audit-fe",
          "catalog-control-safety-net",
          "catalog-daily-research",
          "catalog-maintenance-judge",
          "catalog-weekly-expansion",
          "catalyst-cash-catalog-refresh",
        ],
      }),
      ...inventoryWorkerCron(root),
      ...inventoryCiWorkflows(root),
    ],
    releasePaths: inventoryReleasePaths(root),
    retainedRuntime: retained,
  };
}
