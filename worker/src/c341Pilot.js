import { C341_ISOLATED_PATHS, C341_ISOLATED_SCHEDULES, compiledC341IsolatedTarget } from "../../shared/c341IsolatedPilotTarget.js";
import { openC341IsolatedWorkerEnv } from "./routes/catalogControlC341PilotContext.js";
import { handleCatalogControlA6AuthorityRoute } from "./routes/catalogControlA6Authority.js";
import { handleCatalogControlA6AuthorityControlRoute } from "./routes/catalogControlA6AuthorityControl.js";
import { handleCatalogControlA6AuthorityWitness } from "./routes/catalogControlA6AuthorityWitness.js";
import { handleCatalogControlCaptureLivenessRoute } from "./routes/catalogControlCaptureLiveness.js";
import { handleCatalogControlCompilerDeliveryRoute } from "./routes/catalogControlCompilerDelivery.js";
import { handleCatalogControlScopedOccurrenceRoute } from "./routes/catalogControlScopedOccurrence.js";
import { runCatalogControlScheduled } from "./routes/catalogControlScheduled.js";
import { c341WorkerPurpose } from "./routes/catalogControlK1PilotPurpose.js";

export { RateLimiter } from "./lib/aiQuota.js";

const routes = Object.freeze({
  "/api/admin/catalog-control/a6-authority": handleCatalogControlA6AuthorityRoute,
  "/api/admin/catalog-control/a6-authority-control": handleCatalogControlA6AuthorityControlRoute,
  "/api/admin/catalog-control/a6-authority-witness": handleCatalogControlA6AuthorityWitness,
  "/api/admin/catalog-control/a6-compiler-delivery": handleCatalogControlCompilerDeliveryRoute,
  "/api/admin/catalog-control/capture-liveness": handleCatalogControlCaptureLivenessRoute,
  "/api/admin/catalog-control/scoped-occurrence-report": handleCatalogControlScopedOccurrenceRoute,
  "/api/admin/catalog-control/scoped-occurrence-status": handleCatalogControlScopedOccurrenceRoute,
});
const held = status => new Response(null, { status, headers: { "Cache-Control": "no-store" } });

export default {
  async fetch(request, env) {
    const target = compiledC341IsolatedTarget();
    if (!target) return held(503);
    const url = new URL(request.url);
    if (url.origin !== target.origin || !Object.hasOwn(routes, url.pathname)) return held(404);
    const method = C341_ISOLATED_PATHS[url.pathname];
    if (Array.isArray(method) ? !method.includes(request.method) : method !== request.method) return held(405);
    try {
      const scoped = await openC341IsolatedWorkerEnv(env);
      if (!scoped || !c341WorkerPurpose(scoped)) return held(503);
      return await routes[url.pathname]({ request, url, env: scoped }) ?? held(404);
    } catch { return held(503); }
  },
  async scheduled(controller, env) {
    if (!compiledC341IsolatedTarget() || !C341_ISOLATED_SCHEDULES.includes(controller?.cron)
      || !Number.isFinite(controller?.scheduledTime)) return;
    const scoped = await openC341IsolatedWorkerEnv(env);
    if (scoped && c341WorkerPurpose(scoped)?.mode === "ACTIVE") {
      await runCatalogControlScheduled(controller, scoped);
    }
  },
};
