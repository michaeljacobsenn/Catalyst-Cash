import { PLAID_ENV } from "../lib/plaidConfig.js";
import { buildPlaidProxyErrorResponse } from "../lib/plaidLink.js";
import { handlePlaidConnectionRoute } from "./plaidConnectionRoutes.js";
import { handlePlaidDataRoute } from "./plaidDataRoutes.js";
import { handlePlaidSyncRoute } from "./plaidSyncRoutes.js";
import { handlePlaidWebhookRoute } from "./plaidWebhookRoutes.js";

export async function handlePlaidRoute({
  request,
  url,
  env,
  ctx,
  cors,
  buildHeaders,
  fetchWithTimeout,
  resolveAuthenticatedActor,
  workerLog,
  getPlaidCostTierId,
  getPlaidCooldownMs,
  isPlaidCostTierEnforced,
}) {
  if (!url.pathname.startsWith("/plaid/") && !url.pathname.startsWith("/api/sync/")) return null;

  if (request.method !== "POST") {
    return new Response(JSON.stringify({ error: "Method not allowed" }), {
      status: 405,
      headers: buildHeaders(cors, { "Content-Type": "application/json" }),
    });
  }

  if (!env.PLAID_CLIENT_ID || !env.PLAID_SECRET) {
    return new Response(JSON.stringify({ error: "Plaid credentials not configured on backend" }), {
      status: 503,
      headers: buildHeaders(cors, { "Content-Type": "application/json" }),
    });
  }

  const isWebhook = url.pathname === "/plaid/webhook";
  const authenticatedActor = isWebhook
    ? null
    : await resolveAuthenticatedActor(request, env.DB, env).catch(() => null);
  const plaidActor = authenticatedActor;
  if (!isWebhook && !plaidActor) {
    return new Response(JSON.stringify({ error: "Invalid or missing identity session" }), {
      status: 401,
      headers: buildHeaders(cors, { "Content-Type": "application/json" }),
    });
  }

  const plaidDomain = `https://${PLAID_ENV}.plaid.com`;

  try {
    const rawBody = await request.text();
    const reqBody = JSON.parse(rawBody);
    const context = {
      request,
      url,
      env,
      ctx,
      cors,
      buildHeaders,
      fetchWithTimeout,
      plaidActor,
      plaidDomain,
      reqBody,
      rawBody,
      workerLog,
      getPlaidCostTierId,
      getPlaidCooldownMs,
      isPlaidCostTierEnforced,
    };

    for (const handler of [handlePlaidConnectionRoute, handlePlaidDataRoute, handlePlaidWebhookRoute, handlePlaidSyncRoute]) {
      const response = await handler(context);
      if (response) return response;
    }

    return new Response(JSON.stringify({ error: "Unknown Plaid endpoint" }), {
      status: 404,
      headers: buildHeaders(cors, { "Content-Type": "application/json" }),
    });
  } catch (err) {
    workerLog(env, "error", "plaid-proxy", "Plaid proxy error", { error: err, path: url.pathname });
    return buildPlaidProxyErrorResponse(err, url, cors, buildHeaders);
  }
}
