import { Capacitor } from "@capacitor/core";
import { trackPlaidTelemetry } from "../funnelAnalytics.js";
import { getSubscriptionState } from "../subscription.js";

export const PLAID_OAUTH_REDIRECT_EVENT = "catalyst-plaid-oauth-redirect";
const PLAID_NATIVE_OAUTH_REDIRECT_URI = "https://catalystcash.app/plaid-oauth";
const PLAID_LEGACY_OAUTH_REDIRECT_URI = "catalystcash://plaid-oauth";
const DISCOVER_INSTITUTION_ID = "ins_33";
const DISCOVER_KNOWN_ISSUE_ID = "KI756737";
const DISCOVER_KNOWN_ISSUE_MESSAGE =
  "Discover is temporarily unavailable through Plaid. Plaid is tracking elevated Discover errors (KI756737). Track this card manually for now and try again after Plaid resolves the issue.";
const DAY_MS = 24 * 60 * 60 * 1000;
let pendingPlaidOAuthRedirectUri = null;

export function getPlaidOAuthRedirectUri() {
  const override =
    typeof window !== "undefined" && typeof window.__PLAID_OAUTH_REDIRECT_URI__ === "string"
      ? window.__PLAID_OAUTH_REDIRECT_URI__.trim()
      : "";
  if (override) return override;
  try {
    return Capacitor.isNativePlatform() ? PLAID_NATIVE_OAUTH_REDIRECT_URI : null;
  } catch {
    return null;
  }
}

export function isPlaidOAuthRedirectUri(url) {
  if (!url || typeof url !== "string") return false;
  try {
    const parsed = new URL(url);
    const protocol = parsed.protocol.toLowerCase();
    const host = parsed.hostname.toLowerCase();
    const path = parsed.pathname.toLowerCase();
    if (!parsed.searchParams.has("oauth_state_id")) return false;

    const nativeCallback = new URL(PLAID_NATIVE_OAUTH_REDIRECT_URI);
    const legacyCallback = new URL(PLAID_LEGACY_OAUTH_REDIRECT_URI);
    const isHttpsCallback =
      protocol === nativeCallback.protocol &&
      parsed.origin === nativeCallback.origin &&
      path.replace(/\/$/, "") === nativeCallback.pathname.replace(/\/$/, "");
    const isLegacyCallback =
      protocol === legacyCallback.protocol &&
      host === legacyCallback.hostname &&
      (path === "" || path === "/");
    return isHttpsCallback || isLegacyCallback;
  } catch {
    return false;
  }
}

export function capturePlaidOAuthRedirect(url) {
  if (!isPlaidOAuthRedirectUri(url)) return false;
  pendingPlaidOAuthRedirectUri = url;
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(PLAID_OAUTH_REDIRECT_EVENT, { detail: { url } }));
  }
  return true;
}

export function getPlaidLinkErrorField(err, metadata, key) {
  return err?.[key] || metadata?.[key] || metadata?.error?.[key] || metadata?.link_session_exit?.[key] || null;
}

function getPlaidInstitution(metadata = {}) {
  return metadata?.institution || metadata?.link_session_exit?.institution || metadata?.metadata?.institution || {};
}

export function getPlaidInstitutionId(metadata = {}) {
  const institution = getPlaidInstitution(metadata);
  return String(institution?.institution_id || metadata?.institution_id || "").trim() || undefined;
}

export function bucketPlaidAccountCount(count) {
  const safeCount = Math.max(0, Number(count) || 0);
  if (safeCount === 0) return "0";
  if (safeCount === 1) return "1";
  if (safeCount <= 3) return "2-3";
  if (safeCount <= 5) return "4-5";
  if (safeCount <= 10) return "6-10";
  return "11+";
}

export function bucketPlaidDuration(durationMs) {
  const safeDuration = Math.max(0, Number(durationMs) || 0);
  if (safeDuration < 5_000) return "<5s";
  if (safeDuration < 30_000) return "5-30s";
  if (safeDuration < 120_000) return "30-120s";
  return "120s+";
}

function bucketPlaidSnapshotAge(value, now = Date.now()) {
  const timestamp = (() => {
    if (!value) return 0;
    if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.getTime() : 0;
    if (typeof value === "number") return Number.isFinite(value) && value > 0 ? value : 0;
    const raw = String(value).trim();
    if (!raw) return 0;
    const normalized = /(?:Z|[+-]\d{2}:\d{2})$/i.test(raw) ? raw : `${raw.replace(" ", "T")}Z`;
    const parsed = new Date(normalized).getTime();
    if (Number.isFinite(parsed)) return parsed;
    const fallback = new Date(raw).getTime();
    return Number.isFinite(fallback) ? fallback : 0;
  })();
  if (!timestamp) return undefined;
  const ageMs = Math.max(0, now - timestamp);
  if (ageMs < DAY_MS) return "<1d";
  if (ageMs < 3 * DAY_MS) return "1-3d";
  if (ageMs < 7 * DAY_MS) return "3-7d";
  return "7d+";
}

export function isKnownPlaidLinkIssue(error = {}) {
  return Boolean(error?.knownIssueId);
}

export function emitPlaidTelemetry(eventName, context = {}) {
  try {
    void trackPlaidTelemetry(eventName, context).catch(() => {});
  } catch {
    // Telemetry is best-effort and must never affect Plaid Link.
  }
}

function getConnectionInstitutionId(connection = {}) {
  return String(connection?.institutionId || connection?.institution_id || "").trim() || undefined;
}

export function getConnectionAccountCount(connection = {}) {
  return Array.isArray(connection?.accounts) ? connection.accounts.length : 0;
}

export function getReconnectErrorCode(err = {}) {
  return String(err?.code || err?.error_code || err?.status || "").trim() || undefined;
}

export function getReconnectErrorType(err = {}) {
  return String(err?.type || err?.error_type || "").trim() || undefined;
}

export async function emitPlaidReconnectTelemetry(eventName, connection = {}, context = {}) {
  try {
    const subState = await getSubscriptionState().catch(() => null);
    const institutionId = context.institutionId || getConnectionInstitutionId(connection);
    emitPlaidTelemetry(eventName, {
      tier: subState?.tier || "free",
      surface: "settings",
      ageBucket: bucketPlaidSnapshotAge(connection?.lastSync || connection?._plaidLastSync || connection?._syncPendingSince),
      institutionIdKnown: Boolean(institutionId),
      ...(institutionId ? { institutionId } : {}),
      accountCountBucket: bucketPlaidAccountCount(
        context.accountCount ?? getConnectionAccountCount(connection)
      ),
      ...context,
    });
  } catch {
    // Reconnect telemetry is best-effort and must never affect repair flow.
  }
}

export function normalizePlaidLinkExitError(err, metadata = {}) {
  const institution = getPlaidInstitution(metadata);
  const institutionId = String(institution?.institution_id || metadata?.institution_id || "").trim();
  const institutionName = String(institution?.name || metadata?.institution_name || "").trim();
  const errorCode = getPlaidLinkErrorField(err, metadata, "error_code");
  const errorType = getPlaidLinkErrorField(err, metadata, "error_type");
  const defaultMessage =
    getPlaidLinkErrorField(err, metadata, "display_message") ||
    getPlaidLinkErrorField(err, metadata, "error_message") ||
    "Plaid Link exited";
  const isDiscover =
    institutionId === DISCOVER_INSTITUTION_ID || institutionName.toLowerCase().includes("discover");
  const isInstitutionOutage =
    errorCode === "INSTITUTION_NOT_RESPONDING" || errorType === "INSTITUTION_ERROR";
  const normalized = new Error(isDiscover && isInstitutionOutage ? DISCOVER_KNOWN_ISSUE_MESSAGE : defaultMessage);

  if (errorCode) normalized.code = errorCode;
  if (errorType) normalized.type = errorType;
  if (institutionId) normalized.institutionId = institutionId;
  if (institutionName || isDiscover) normalized.institutionName = institutionName || "Discover";
  if (isDiscover && isInstitutionOutage) {
    normalized.knownIssueId = DISCOVER_KNOWN_ISSUE_ID;
    normalized.retryable = false;
  }

  return normalized;
}

export function consumePlaidOAuthRedirectUri() {
  const value = pendingPlaidOAuthRedirectUri;
  pendingPlaidOAuthRedirectUri = null;
  return value;
}

export function peekPlaidOAuthRedirectUri() {
  return pendingPlaidOAuthRedirectUri;
}


export function clearPendingPlaidOAuthRedirectUriIfMatches(url) {
  if (url && pendingPlaidOAuthRedirectUri === url) {
    pendingPlaidOAuthRedirectUri = null;
  }
}
