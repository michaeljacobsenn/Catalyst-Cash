import { workerLog } from "./observability.js";
import { fetchPlaidJson } from "./plaidSync.js";

export function isPlaidProductConsentRejection(err) {
  const status = Number(err?.status || 0);
  if (status < 400 || status >= 500) return false;
  const plaidError = err?.plaidError || {};
  const code = String(plaidError.error_code || err?.plaidErrorCode || "").toUpperCase();
  const detail = [
    plaidError.error_code,
    plaidError.error_type,
    plaidError.error_message,
    err?.message,
  ].filter(Boolean).join(" ").toLowerCase();
  if (code === "INVALID_FIELD") return true;
  return /additional_consented_products|liabilities|investments|product|not enabled|not authorized|invalid product/.test(detail);
}





export async function createPlaidLinkTokenWithFallback(plaidDomain, env, plaidEndpoint, plaidBody) {
  try {
    return await fetchPlaidJson(plaidDomain, plaidEndpoint, env, plaidBody);
  } catch (err) {
    if (plaidBody.access_token || !isPlaidProductConsentRejection(err)) {
      throw err;
    }
    const fallbackBodies = [];
    if (plaidBody?.additional_consented_products?.length) {
      const consentFallback = { ...plaidBody };
      delete consentFallback.additional_consented_products;
      fallbackBodies.push(consentFallback);
    }
    if (plaidBody?.redirect_uri) {
      const redirectFallback = { ...plaidBody };
      delete redirectFallback.redirect_uri;
      fallbackBodies.push(redirectFallback);
    }
    if (plaidBody?.additional_consented_products?.length && plaidBody?.redirect_uri) {
      const minimalFallback = { ...plaidBody };
      delete minimalFallback.additional_consented_products;
      delete minimalFallback.redirect_uri;
      fallbackBodies.push(minimalFallback);
    }

    let lastError = err;
    const seen = new Set();
    for (const fallbackBody of fallbackBodies) {
      const signature = JSON.stringify({
        additional_consented_products: fallbackBody.additional_consented_products || null,
        redirect_uri: fallbackBody.redirect_uri || null,
      });
      if (seen.has(signature)) continue;
      seen.add(signature);
      try {
        return await fetchPlaidJson(plaidDomain, plaidEndpoint, env, fallbackBody);
      } catch (fallbackErr) {
        lastError = fallbackErr;
      }
    }
    throw lastError;
  }
}





export function buildPlaidProxyErrorResponse(err, url, cors, buildHeaders) {
  const status = Number(err?.status || 0);
  const isPlaidUpstreamError = status >= 400 && status <= 599;
  const publicStatus = isPlaidUpstreamError ? (status >= 500 ? 502 : 400) : 500;
  const message = url.pathname === "/plaid/link-token"
    ? "Bank linking is temporarily unavailable. Please try again in a few minutes."
    : "Catalyst couldn't complete the Plaid request right now.";
  const body = {
    error: isPlaidUpstreamError ? "plaid_upstream_error" : "Plaid proxy error",
    message,
  };
  if (err?.plaidErrorCode) body.plaidErrorCode = err.plaidErrorCode;
  if (err?.plaidRequestId) body.plaidRequestId = err.plaidRequestId;
  return new Response(JSON.stringify(body), {
    status: publicStatus,
    headers: buildHeaders(cors, { "Content-Type": "application/json" }),
  });
}





export async function describePlaidItemForClient(plaidDomain, env, row) {
  const itemId = String(row?.item_id || "").trim();
  const base = {
    itemId,
    institutionId: null,
    institutionName: null,
    healthy: false,
    error: null,
  };
  if (!itemId || !row?.access_token) return base;

  try {
    const itemData = await fetchPlaidJson(plaidDomain, "/item/get", env, {
      access_token: row.access_token,
    });
    const item = itemData?.item || {};
    base.institutionId = item.institution_id || null;
    base.healthy = !item.error;
    base.error = item.error?.error_code || item.error?.error_message || null;

    if (base.institutionId) {
      try {
        const institutionData = await fetchPlaidJson(plaidDomain, "/institutions/get_by_id", env, {
          institution_id: base.institutionId,
          country_codes: ["US"],
          options: { include_optional_metadata: true },
        });
        base.institutionName = institutionData?.institution?.name || null;
      } catch (institutionErr) {
        workerLog(env, "warn", "plaid-proxy", "Failed to resolve Plaid institution name", {
          itemId,
          institutionId: base.institutionId,
          error: institutionErr,
        });
      }
    }
  } catch (err) {
    base.error = err?.message || "item_lookup_failed";
    workerLog(env, "warn", "plaid-proxy", "Failed to inspect Plaid item", {
      itemId,
      error: err,
    });
  }

  return base;
}




