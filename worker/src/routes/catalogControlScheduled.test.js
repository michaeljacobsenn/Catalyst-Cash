import { describe, expect, it, vi } from "vitest";

import { runCatalogControlScheduled } from "./catalogControlScheduled.js";

function makeDependencies(overrides = {}) {
  return {
    monitorCatalogControl: vi.fn(async () => ({ ok: true, pendingAlertCount: 0 })),
    purgeCatalogControlHistory: vi.fn(async () => ({ ok: true })),
    purgeExpiredAuditLogs: vi.fn(async () => ({ deleted: 0 })),
    resolveAuditLogRetentionDays: vi.fn(() => 30),
    publishLatestPublicCatalog: vi.fn(async () => ({ published: true })),
    fetchWithTimeout: vi.fn(),
    workerLog: vi.fn(),
    ...overrides,
  };
}

describe("catalog-control scheduled orchestration", () => {
  it("runs the dead-man on every cron without running daily maintenance", async () => {
    const dependencies = makeDependencies();
    const env = { DB: {} };

    const result = await runCatalogControlScheduled(
      { cron: "17 * * * *" },
      env,
      dependencies
    );

    expect(result.monitor).toMatchObject({ ok: true });
    expect(result.publication).toBeNull();
    expect(result.maintenance).toEqual([]);
    expect(dependencies.monitorCatalogControl).toHaveBeenCalledWith(env);
    expect(dependencies.publishLatestPublicCatalog).not.toHaveBeenCalled();
    expect(dependencies.purgeExpiredAuditLogs).not.toHaveBeenCalled();
    expect(dependencies.purgeCatalogControlHistory).not.toHaveBeenCalled();
  });

  it("runs bounded daily publication and both retention purges at 04:00 UTC", async () => {
    const dependencies = makeDependencies();
    const env = { DB: { id: "db" } };

    const result = await runCatalogControlScheduled(
      { cron: "0 4 * * *" },
      env,
      dependencies
    );

    expect(result.publication).toEqual({ published: true });
    expect(result.maintenance).toEqual([{ deleted: 0 }, { ok: true }]);
    expect(dependencies.resolveAuditLogRetentionDays).toHaveBeenCalledWith(env);
    expect(dependencies.purgeExpiredAuditLogs).toHaveBeenCalledWith(env.DB, 30);
    expect(dependencies.purgeCatalogControlHistory).toHaveBeenCalledWith(env);
    expect(dependencies.publishLatestPublicCatalog).toHaveBeenCalledWith(env, {
      fetchWithTimeout: dependencies.fetchWithTimeout,
      workerLog: dependencies.workerLog,
    });
  });

  it("keeps retention purges best-effort and records sanitized failures", async () => {
    const dependencies = makeDependencies({
      purgeExpiredAuditLogs: vi.fn(async () => {
        throw new Error("audit storage unavailable");
      }),
      purgeCatalogControlHistory: vi.fn(async () => {
        throw new Error("catalog storage unavailable");
      }),
    });

    const result = await runCatalogControlScheduled(
      { cron: "0 4 * * *" },
      { DB: {} },
      dependencies
    );

    expect(result.maintenance).toEqual([null, null]);
    expect(dependencies.workerLog).toHaveBeenCalledTimes(2);
    expect(dependencies.workerLog).toHaveBeenCalledWith(
      expect.any(Object),
      "warn",
      "maintenance",
      expect.stringContaining("failed"),
      expect.objectContaining({ error: expect.any(Error) })
    );
  });

  it.each([
    [{ ok: false, error: "schema_unavailable" }, "catalog_control_monitor_failed:schema_unavailable"],
    [{ ok: true, pendingAlertCount: 2 }, "catalog_control_alert_delivery_pending:2"],
  ])("fails the cron when control monitoring is not deliverably healthy", async (monitorResult, message) => {
    const dependencies = makeDependencies({
      monitorCatalogControl: vi.fn(async () => monitorResult),
    });

    await expect(
      runCatalogControlScheduled({ cron: "17 * * * *" }, { DB: {} }, dependencies)
    ).rejects.toThrow(message);
    expect(dependencies.workerLog).toHaveBeenCalledWith(
      expect.any(Object),
      "error",
      "catalog-control",
      "Catalog control dead-man failed.",
      expect.objectContaining({ error: expect.any(Error) })
    );
  });

  it("propagates publication failure after best-effort maintenance completes", async () => {
    const dependencies = makeDependencies({
      publishLatestPublicCatalog: vi.fn(async () => {
        throw new Error("publication failed");
      }),
    });

    await expect(
      runCatalogControlScheduled({ cron: "0 4 * * *" }, { DB: {} }, dependencies)
    ).rejects.toThrow("publication failed");
    expect(dependencies.purgeExpiredAuditLogs).toHaveBeenCalledOnce();
    expect(dependencies.purgeCatalogControlHistory).toHaveBeenCalledOnce();
    expect(dependencies.workerLog).toHaveBeenCalledWith(
      expect.any(Object),
      "error",
      "catalog",
      "Scheduled public catalog publication failed.",
      expect.objectContaining({ error: expect.any(Error) })
    );
  });
});
