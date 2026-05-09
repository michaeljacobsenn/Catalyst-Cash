export function getRevenueCatAppUserId(request) {
  const value = request.headers.get("X-RC-App-User-ID");
  return value ? value.trim() : "";
}

export function getRequestedTier(request) {
  return request.headers.get("X-Subscription-Tier") === "pro" ? "pro" : "free";
}

export function isTestingBypassRequested(request, env = {}) {
  if (request.headers.get("X-Catalyst-Testing") !== "1") return false;
  if (String(env?.NODE_ENV || "").toLowerCase() === "test") return true;

  const expectedSecret = String(env?.CATALYST_TESTING_BYPASS_SECRET || "").trim();
  if (!expectedSecret) return false;
  return request.headers.get("X-Catalyst-Testing-Secret") === expectedSecret;
}
