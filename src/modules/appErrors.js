import { getSafeErrorMessage } from "./logger.js";

function getMessage(error) {
  return getSafeErrorMessage(error);
}

function isAbort(error) {
  const message = getMessage(error).toLowerCase();
  return error?.name === "AbortError" || message.includes("abort") || message.includes("cancelled");
}

function isNetwork(error) {
  const message = getMessage(error).toLowerCase();
  return (
    message.includes("failed to fetch") ||
    message.includes("http 429") ||
    message.includes("http 5") ||
    message.includes("network") ||
    message.includes("load failed") ||
    message.includes("cors") ||
    message.includes("not responding") ||
    message.includes("rate limit") ||
    message.includes("server error") ||
    message.includes("service unavailable") ||
    message.includes("temporarily unavailable") ||
    message.includes("too many requests") ||
    message.includes("timed out") ||
    message.includes("unavailable right now")
  );
}

function isAuth(error) {
  const message = getMessage(error).toLowerCase();
  return (
    message.includes("unauthorized") ||
    message.includes("forbidden") ||
    message.includes("wrong passphrase") ||
    message.includes("missing credentials") ||
    message.includes("missing passphrase") ||
    message.includes("secure storage is unavailable") ||
    // The audit/chat worker rejects requests with no verifiable identity
    // session using this code (see worker resolveAuthenticatedActor → 401).
    message.includes("identity_session_required") ||
    message.includes("identity session")
  );
}

function isValidation(error) {
  const message = getMessage(error).toLowerCase();
  return (
    message.includes("invalid") ||
    message.includes("malformed") ||
    message.includes("empty") ||
    message.includes("not found") ||
    message.includes("unsupported")
  );
}

function getBackendStatus(error) {
  const status = Number(error?.backendStatus);
  return Number.isFinite(status) ? status : null;
}

export function normalizeAppError(error, options = {}) {
  const { context = "generic" } = options;
  const rawMessage = getMessage(error);
  const backendStatus = getBackendStatus(error);

  if (isAbort(error)) {
    return {
      kind: "abort",
      recoverable: true,
      rawMessage,
      userMessage:
        context === "chat"
          ? "Ask AI was interrupted before it finished."
          : context === "audit"
            ? "The audit was interrupted before it finished."
            : "This action was interrupted before it finished.",
    };
  }

  if (isNetwork(error)) {
    const subject =
      context === "chat" ? "Ask AI" :
      context === "audit" ? "the audit service" :
      context === "sync" ? "live sync" :
      context === "plaid" ? "bank linking" :
      context === "restore" ? "restore services" :
      "the service";
    return {
      kind: "network",
      recoverable: true,
      rawMessage,
      userMessage: `Catalyst couldn't reach ${subject}. Your data is still here. Try again in a moment.`,
    };
  }

  // A 401/403 from the backend is an authentication failure, not a generic
  // request rejection — surface it as auth so the user isn't told to "update
  // the app" when the real issue is a missing/expired identity session.
  if (isAuth(error) || backendStatus === 401 || backendStatus === 403) {
    const userMessage =
      context === "security"
        ? "Secure device storage is unavailable, so this security action couldn't be completed."
        : context === "restore"
          ? "Catalyst couldn't verify that backup or shared data. Check your passphrase and try again."
          : context === "audit"
            ? "Catalyst couldn't verify a secure session for this device, so the audit couldn't run. Reopen the app to sign back in, then try again."
            : context === "chat"
              ? "Catalyst couldn't verify a secure session for this device, so Ask AI couldn't run. Reopen the app to sign back in, then try again."
              : "Catalyst couldn't verify this request. Please try again.";
    return {
      kind: "auth",
      recoverable: true,
      rawMessage,
      userMessage,
    };
  }

  if (isValidation(error)) {
    const userMessage =
      context === "restore"
        ? "That backup file couldn't be imported. Make sure it's a valid Catalyst Cash backup."
        : context === "plaid"
          ? "Bank linking couldn't finish because the provider returned incomplete or invalid data. Try again in a moment."
        : context === "sync"
          ? "Sync couldn't finish because the returned data was incomplete or invalid."
          : rawMessage || "The request data was invalid.";
    return {
      kind: "validation",
      recoverable: true,
      rawMessage,
      userMessage,
    };
  }

  const fallbackMessage =
    context === "chat" ? "Ask AI hit an unexpected problem." :
    context === "audit" ? "The audit hit an unexpected problem." :
    context === "sync" ? "Sync hit an unexpected problem." :
    context === "plaid" ? "Bank linking hit an unexpected problem. Try again in a moment." :
    context === "restore" ? "Restore hit an unexpected problem." :
    context === "security" ? "This security change couldn't be completed." :
    "Something went wrong.";

  return {
    kind: "unknown",
    recoverable: false,
    rawMessage,
    userMessage: fallbackMessage,
  };
}
