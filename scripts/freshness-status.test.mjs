import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it, vi } from "vitest";

import { buildFreshnessStatus } from "./freshness-status.mjs";
import { renderFreshnessReport } from "./freshness-status-render.mjs";
import {
  inventoryCatalogControlMonitor,
  inventoryCiWorkflows,
  inventoryCodexAutomations,
  inventoryLaunchdJobs,
  inventoryReleasePaths,
  inventoryWorkerCron,
  inspectRetainedRuntime,
  reconcileRetainedSources,
} from "./freshness-status-operations.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const AS_OF = "2026-09-05T00:00:00.000Z";

// A host with no scheduler state at all. Every inventory must still return
// rows, because "the launch agent is gone" is a finding, not an empty list.
const EMPTY_HOST = Object.freeze({
  home: "/nonexistent-home",
  launchAgentsDir: "/nonexistent-home/Library/LaunchAgents",
  codexAutomationsDir: "/nonexistent-home/.codex/automations",
  retainedRuntimeDb: "/nonexistent-home/catalog-control.sqlite",
});

function digestTree(dir) {
  const hash = crypto.createHash("sha256");
  const walk = (current) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true }).sort((a, b) =>
      a.name < b.name ? -1 : a.name > b.name ? 1 : 0)) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      const stat = fs.statSync(full);
      hash.update(full).update(String(stat.size)).update(String(stat.mtimeMs));
    }
  };
  walk(dir);
  return hash.digest("hex");
}

describe("freshness status builder", () => {
  let status;

  beforeAll(async () => {
    status = await buildFreshnessStatus({ root: ROOT, asOf: AS_OF, host: EMPTY_HOST });
  }, 120_000);

  it("emits one row per contract surface and loses none", () => {
    const contract = JSON.parse(fs.readFileSync(path.join(ROOT, "catalog/surface-contract.json"), "utf8"));
    expect(status.surfaces).toHaveLength(contract.surfaces.length);
    expect(status.surfaces.map((row) => row.surfaceId).sort())
      .toEqual(contract.surfaces.map((surface) => surface.id).sort());
  });

  it("gives every surface an executable next action or a named authority", () => {
    for (const row of status.surfaces) {
      expect(row.nextAction.action, row.surfaceId).toBeTruthy();
      if (row.nextAction.blocker) {
        expect(row.nextAction.authority, row.surfaceId).toBeTruthy();
      }
    }
  });

  it("keeps a zero-record active frontier visible with work attached", () => {
    const emptyFrontiers = status.surfaces.filter((row) => row.records?.emptyActiveFrontier);
    expect(emptyFrontiers.length).toBeGreaterThan(0);
    for (const row of emptyFrontiers) {
      expect(row.currentness.current).toBe(false);
      expect(row.currentness.debtReasons).toContain("EMPTY_ACTIVE_FRONTIER");
      expect(row.nextAction.kind).toBe("FRONTIER_DISPOSITION_REQUIRED");
      expect(status.backlog.some((entry) => entry.surfaceId === row.surfaceId)).toBe(true);
    }
  });

  it("never merges structural validity into currentness", () => {
    // The live contradiction this report exists to prevent: policy covers every
    // record while no record is current. Both must remain separately readable.
    expect(status.metrics.structural.recordDenominator)
      .toBe(status.metrics.currentness.recordDenominator);
    expect(status.metrics.serving.policyCoveragePercent).toBe(100);
    expect(status.metrics.currentness.verifiedRecords).toBe(0);
    expect(status.metrics.currentness.fullCurrent).toBe(false);
    expect(Object.keys(status.metrics)).toEqual(["structural", "currentness", "serving", "monetary"]);
  });

  it("does not treat policy coverage as safe serving", () => {
    expect(status.metrics.serving.releaseBound).toBe(false);
    expect(status.metrics.serving.safeServingNumerator).toBe(status.metrics.currentness.verifiedRecords);
  });

  it("ranks the backlog and marks blocked rows with the authority that clears them", () => {
    expect(status.backlog).toHaveLength(status.surfaces.filter((row) => !row.currentness.current).length);
    expect(status.backlog.map((entry) => entry.rank)).toEqual(status.backlog.map((_, index) => index + 1));
    for (let index = 1; index < status.backlog.length; index += 1) {
      expect(status.backlog[index - 1].impactScore).toBeGreaterThanOrEqual(status.backlog[index].impactScore);
    }
    for (const entry of status.backlog) {
      if (!entry.actionable) expect(entry.authority).toBeTruthy();
    }
  });

  it("ranks a money-reaching tight-SLA surface above a slow maintenance surface", () => {
    const rank = (surfaceId) => status.backlog.find((entry) => entry.surfaceId === surfaceId)?.rank;
    expect(rank("REWARDS_CATALOG")).toBeLessThan(rank("CARD_ART"));
    expect(rank("PUBLIC_WELCOME_BONUSES")).toBeLessThan(rank("NEGOTIATION_TEMPLATES"));
  });

  it("carries the private data boundary so it cannot be forgotten", () => {
    expect(status.privateDataBoundary.length).toBeGreaterThan(0);
    for (const entry of status.privateDataBoundary) {
      expect(entry.refreshOwner).toBeTruthy();
      expect(entry.ageSignal).toBeTruthy();
      expect(entry.failureBehavior).toBeTruthy();
    }
  });

  it("renders a report that repeats the artifact numbers", () => {
    const markdown = renderFreshnessReport(status);
    expect(markdown).toContain("# Catalyst Cash freshness status");
    expect(markdown).toContain(`${status.metrics.currentness.verifiedRecords}/${status.metrics.currentness.recordDenominator} records verified`);
    for (const row of status.surfaces) {
      expect(markdown).toContain(row.surfaceId);
    }
  });
});

describe("freshness status side effects", () => {
  it("writes nothing to the catalog tree while building", async () => {
    const before = digestTree(path.join(ROOT, "catalog"));
    await buildFreshnessStatus({ root: ROOT, asOf: AS_OF, host: EMPTY_HOST });
    expect(digestTree(path.join(ROOT, "catalog"))).toBe(before);
  }, 120_000);

  it("performs no network access", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(() => {
      throw new Error("freshness status must not fetch");
    });
    try {
      await buildFreshnessStatus({ root: ROOT, asOf: AS_OF, host: EMPTY_HOST });
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      fetchSpy.mockRestore();
    }
  }, 120_000);
});

describe("operations inventory", () => {
  it("reports absent scheduler state as an explicit unknown rather than an empty list", () => {
    const launchd = inventoryLaunchdJobs(EMPTY_HOST);
    expect(launchd).toHaveLength(1);
    expect(launchd[0].state).toBe("unknown");
    expect(launchd[0].reason).toBeTruthy();
  });

  it("keeps a named automation visible even when its directory is gone", () => {
    const rows = inventoryCodexAutomations(EMPTY_HOST, { automationIds: ["catalog-daily-research"] });
    expect(rows).toHaveLength(1);
    expect(rows[0].id).toBe("catalog-daily-research");
    expect(rows[0].state).toBe("unknown");
    expect(rows[0].reason).toBe("CODEX_AUTOMATIONS_DIRECTORY_UNREADABLE");
  });

  it("reads the declared Worker cron triggers without claiming they are deployed", () => {
    const [row] = inventoryWorkerCron(ROOT);
    expect(row.detail.crons.length).toBeGreaterThan(0);
    expect(row.state).toBe("configured");
    expect(row.reason).toBe("DEPLOYED_TRIGGER_STATE_NOT_LOCALLY_OBSERVABLE");
  });

  it("reports the independent monitor and retrying outbox as configured, not deployed", () => {
    const [row] = inventoryCatalogControlMonitor(ROOT);
    expect(row).toMatchObject({
      id: "catalog-control-monitor",
      kind: "independent-monitor",
      state: "configured",
      reason: "DEPLOYED_MONITOR_AND_ALERT_DELIVERY_NOT_LOCALLY_OBSERVABLE",
      detail: {
        deploymentObserved: false,
        alertDeliveryObserved: false,
      },
    });
    expect(Object.values(row.detail.checks).every(Boolean)).toBe(true);
  });

  it("enumerates CI workflows without claiming remote run history", () => {
    const rows = inventoryCiWorkflows(ROOT);
    expect(rows.some((row) => row.id === "verify.yml")).toBe(true);
    for (const row of rows) expect(row.state).toBe("configured");
  });

  it("lists every release path and distinguishes local guardrails from deployed enforcement", () => {
    const rows = inventoryReleasePaths(ROOT);
    const ids = rows.map((row) => row.id);
    for (const id of [
      "github-pages-workflow",
      "wrangler-worker-deploy",
      "wrangler-pages-deploy",
      "controller-release-writer",
      "native-app-store",
      "cloudflare-dashboard",
    ]) {
      expect(ids).toContain(id);
    }
    expect(rows.find((row) => row.id === "wrangler-worker-deploy")?.verifiedReleaseConsumption)
      .toBe("local-guardrail-configured");
    expect(rows.find((row) => row.id === "wrangler-pages-deploy")?.verifiedReleaseConsumption)
      .toBe("local-guardrail-configured");
    for (const row of rows) expect(row.verifiedReleaseConsumption).not.toBe("enforced");
  });

  it("reports an absent retained runtime instead of guessing", () => {
    const retained = inspectRetainedRuntime(EMPTY_HOST);
    expect(retained.available).toBe(false);
    expect(retained.reason).toBe("RETAINED_RUNTIME_DATABASE_ABSENT");
  });

  it("reconciles retained and current source sets without merging them into coverage", () => {
    const retained = {
      available: true,
      sourceUrls: ["https://a.example/x", "https://b.example/y"],
    };
    const result = reconcileRetainedSources(retained, ["https://b.example/y", "https://c.example/z"]);
    expect(result).toMatchObject({
      reconciled: true,
      retainedUniqueUrlCount: 2,
      currentUniqueUrlCount: 2,
      sharedUrlCount: 1,
      retainedOnlyUrlCount: 1,
      currentOnlyUrlCount: 1,
    });
  });

  it("does not reconcile when the retained runtime is unavailable", () => {
    const result = reconcileRetainedSources({ available: false, reason: "GONE" }, ["https://a.example/x"]);
    expect(result.reconciled).toBe(false);
    expect(result.reason).toBe("GONE");
    expect(result.currentUniqueUrlCount).toBe(1);
  });
});
