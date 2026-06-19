import { describe, expect, it, vi } from "vitest";

import {
  getMissingRequiredWorkerSecrets,
  isAuditIdentityRequired,
  validateRequiredWorkerSecrets,
} from "./runtimeConfig.js";

describe("Worker runtime configuration", () => {
  it("requires audit identity by default and only relaxes explicit false-like values", () => {
    expect(isAuditIdentityRequired({})).toBe(true);
    expect(isAuditIdentityRequired({ REQUIRE_AUDIT_IDENTITY: "true" })).toBe(true);
    expect(isAuditIdentityRequired({ REQUIRE_AUDIT_IDENTITY: "unexpected" })).toBe(true);

    for (const value of ["false", "0", "off", "disabled", "no", " FALSE "]) {
      expect(isAuditIdentityRequired({ REQUIRE_AUDIT_IDENTITY: value })).toBe(false);
    }
  });

  it("reports and logs a missing identity session secret once per environment", () => {
    const env = { NODE_ENV: "production" };
    const log = vi.fn();

    expect(getMissingRequiredWorkerSecrets(env)).toEqual(["IDENTITY_SESSION_SECRET"]);
    expect(validateRequiredWorkerSecrets(env, log)).toEqual({
      configured: false,
      missing: ["IDENTITY_SESSION_SECRET"],
    });
    expect(validateRequiredWorkerSecrets(env, log)).toEqual({
      configured: false,
      missing: ["IDENTITY_SESSION_SECRET"],
    });

    expect(log).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith(
      env,
      "error",
      "worker-config",
      expect.stringContaining("Missing required Worker secrets: IDENTITY_SESSION_SECRET"),
      { missingBindings: ["IDENTITY_SESSION_SECRET"] }
    );
  });

  it("accepts a configured identity session secret without logging", () => {
    const env = { IDENTITY_SESSION_SECRET: "configured-for-test" };
    const log = vi.fn();

    expect(validateRequiredWorkerSecrets(env, log)).toEqual({
      configured: true,
      missing: [],
    });
    expect(log).not.toHaveBeenCalled();
  });
});
