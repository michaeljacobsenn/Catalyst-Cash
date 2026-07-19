export function isPlaidOAuthRedirectUri(url) {
  if (!url || typeof url !== "string") return false;
  try {
    const parsed = new URL(url);
    const protocol = parsed.protocol.toLowerCase();
    const host = parsed.hostname.toLowerCase();
    const path = parsed.pathname.replace(/\/+$/, "").toLowerCase() || "/";
    const oauthStateId = String(parsed.searchParams.get("oauth_state_id") || "").trim();
    if (!oauthStateId) return false;

    const isUniversalLink =
      protocol === "https:" &&
      host === "catalystcash.app" &&
      path === "/plaid-oauth";
    const isLegacyCustomScheme =
      protocol === "catalystcash:" &&
      ((host === "plaid-oauth" && path === "/") || (!host && path === "/plaid-oauth"));
    return isUniversalLink || isLegacyCustomScheme;
  } catch {
    return false;
  }
}
