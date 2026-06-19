import { describe, expect, it } from "vitest";
import { normalizeAppError } from "./appErrors.js";

describe("normalizeAppError", () => {
  it("maps network failures to recoverable user-safe copy", () => {
    const failure = normalizeAppError(new Error("Failed to fetch"), { context: "sync" });
    expect(failure.kind).toBe("network");
    expect(failure.recoverable).toBe(true);
    expect(failure.userMessage).toContain("live sync");
  });

  it("maps raw Plaid server failures to bank-linking copy", () => {
    const failure = normalizeAppError(new Error("HTTP 500"), { context: "plaid" });
    expect(failure.kind).toBe("network");
    expect(failure.recoverable).toBe(true);
    expect(failure.userMessage).toContain("bank linking");
    expect(failure.userMessage).not.toContain("HTTP 500");
  });

  it("maps Plaid provider throttles to recoverable bank-linking copy", () => {
    const failure = normalizeAppError(new Error("HTTP 429 too many requests"), { context: "plaid" });
    expect(failure.kind).toBe("network");
    expect(failure.recoverable).toBe(true);
    expect(failure.userMessage).toContain("Try again");
  });

  it("maps secure storage failures to security-safe copy", () => {
    const failure = normalizeAppError(new Error("Secure storage is unavailable on this device"), { context: "security" });
    expect(failure.kind).toBe("auth");
    expect(failure.userMessage).toContain("Secure device storage is unavailable");
  });

  it("maps invalid restore inputs to restore-specific copy", () => {
    const failure = normalizeAppError(new Error("Invalid Catalyst Cash backup file"), { context: "restore" });
    expect(failure.kind).toBe("validation");
    expect(failure.userMessage).toContain("backup file");
  });

  it("still treats backend 5xx as a recoverable network error, not a rejection", () => {
    const error = new Error("Backend error: HTTP 503");
    error.backendStatus = 503;
    const failure = normalizeAppError(error, { context: "audit" });
    expect(failure.kind).toBe("network");
  });

  it("maps a 401 identity_session_required audit failure to auth, not a stale-client or generic rejection", () => {
    const error = new Error("identity_session_required");
    error.backendStatus = 401;
    const failure = normalizeAppError(error, { context: "audit" });
    expect(failure.kind).toBe("auth");
    expect(failure.recoverable).toBe(true);
    expect(failure.userMessage).toContain("secure session");
    expect(failure.userMessage).not.toContain("Update Catalyst Cash");
    expect(failure.userMessage).not.toContain("Updating the app");
  });

  it("treats a bare 401 status as auth even when the message has no auth keyword", () => {
    const error = new Error("Backend error: HTTP 401");
    error.backendStatus = 401;
    const failure = normalizeAppError(error, { context: "chat" });
    expect(failure.kind).toBe("auth");
  });

  it("treats a 403 status as auth", () => {
    const error = new Error("Backend error: HTTP 403");
    error.backendStatus = 403;
    const failure = normalizeAppError(error, { context: "audit" });
    expect(failure.kind).toBe("auth");
  });
});
