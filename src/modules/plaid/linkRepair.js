// Maps a Plaid link/reconnect failure to specific, honest repair guidance.
// Inputs are errors normalized by normalizePlaidLinkExitError (code/type/
// institutionName/knownIssueId/retryable) or thrown by linkToken.js with
// status/serverError/retryAfterMs from worker response bodies. Copy rules:
// state only what we know, promise nothing on the provider's behalf, and
// never fabricate reassurance.

const CANCELLED_MESSAGE = "cancelled";

function bankName(err) {
  return String(err?.institutionName || "").trim() || "Your bank";
}

function formatWaitSeconds(retryAfterMs) {
  const seconds = Math.max(1, Math.ceil(Number(retryAfterMs || 0) / 1000));
  return seconds >= 120 ? `${Math.ceil(seconds / 60)} minutes` : `${seconds} seconds`;
}

export function isPlaidLinkCancellation(err) {
  return String(err?.message || "") === CANCELLED_MESSAGE;
}

/**
 * Returns { kind, title, body, action, retryAfterMs? } or null for silent
 * outcomes (user cancel). `action` is a symbolic id the surface renders as a
 * button when it can: "reconnect" | "retry" | "retry_later" | "wait" |
 * "remove_relink" | "manage_connections".
 */
export function mapPlaidLinkFailure(err, { reconnect = false } = {}) {
  if (!err || isPlaidLinkCancellation(err)) return null;

  const code = String(err.code || "").toUpperCase();
  const type = String(err.type || "").toUpperCase();
  const serverError = String(err.serverError || "").trim();
  const status = Number(err.status) || 0;
  const message = String(err.message || "").trim();
  const retryAfterMs = Number(err.retryAfterMs) || 0;

  if (err.knownIssueId) {
    return {
      kind: "known_issue",
      title: `${bankName(err)} is temporarily unavailable`,
      body: message,
      action: null,
    };
  }

  if (code === "ITEM_LOGIN_REQUIRED" || type === "ITEM_ERROR") {
    return {
      kind: "relink",
      title: `${bankName(err)} needs you to sign in again`,
      body: `${bankName(err)} stopped sharing data until you sign in again. Reconnect to restore syncing.`,
      action: "reconnect",
    };
  }

  if (code === "INSTITUTION_NOT_RESPONDING" || code === "INSTITUTION_DOWN" || type === "INSTITUTION_ERROR") {
    return {
      kind: "institution_down",
      title: `${bankName(err)} isn't responding`,
      body: `${bankName(err)}'s connection service is having trouble right now. This is on the bank's side. Try again later.`,
      action: "retry_later",
    };
  }

  if (serverError === "exchange_in_progress") {
    return {
      kind: "wait",
      title: "Almost done",
      body: `Catalyst is already finishing this bank connection. Check your linked banks in about ${formatWaitSeconds(retryAfterMs || 10_000)}.`,
      action: "wait",
      retryAfterMs: retryAfterMs || 10_000,
    };
  }

  if (serverError === "exchange_failed_recently") {
    return {
      kind: "wait",
      title: "That attempt just failed",
      body: `This bank connection attempt failed moments ago. Wait about ${formatWaitSeconds(retryAfterMs || 10_000)}, then try again.`,
      action: "retry",
      retryAfterMs: retryAfterMs || 10_000,
    };
  }

  if (serverError === "plaid_item_not_found" || status === 404) {
    return {
      kind: "remove_relink",
      title: "This connection is no longer active",
      body: message || "This bank connection is no longer active. Remove it, then link the bank again if you still use it.",
      action: "remove_relink",
    };
  }

  if (serverError === "institution_limit" || status === 403) {
    return {
      kind: "limit",
      title: "Bank connection limit reached",
      body: message || "Your plan's bank connection limit is reached. Remove a connection before linking another bank.",
      action: "manage_connections",
    };
  }

  if (serverError === "cooldown" || status === 429) {
    return {
      kind: "cooldown",
      title: "Give it a moment",
      body: retryAfterMs
        ? `Please wait about ${formatWaitSeconds(retryAfterMs)} before trying to connect this bank again.`
        : message || "Please wait a moment before trying to connect this bank again.",
      action: "retry_later",
      ...(retryAfterMs ? { retryAfterMs } : {}),
    };
  }

  // Our own synthetic incomplete-OAuth messages from link.js.
  if (/did not finish|was not completed/i.test(message)) {
    return {
      kind: "oauth_incomplete",
      title: `The sign-in with ${bankName(err).toLowerCase() === "your bank" ? "your bank" : bankName(err)} didn't finish`,
      body: "Nothing was connected. Start again when your bank is ready.",
      action: "retry",
    };
  }

  if (err.retryable || status >= 500) {
    return {
      kind: "transient",
      title: "Bank linking is temporarily unavailable",
      body: "This looks like a temporary problem. Try again in a few minutes.",
      action: "retry",
    };
  }

  return {
    kind: "unknown",
    title: reconnect ? "Couldn't reconnect this bank" : "Couldn't link this bank",
    body: message || "Something went wrong while talking to the bank connection service. Try again, and if it keeps failing, contact support from Settings.",
    action: "retry",
  };
}

/** Single-string form for toast-only surfaces. */
export function describePlaidLinkFailure(err, options = {}) {
  const mapped = mapPlaidLinkFailure(err, options);
  if (!mapped) return null;
  return mapped.body ? `${mapped.title}. ${mapped.body}` : mapped.title;
}
