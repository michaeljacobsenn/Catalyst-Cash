import { describe, expect, it, vi } from "vitest";

import {
  getMissingRequiredWorkerSecrets,
  isAuditIdentityRequired,
  isHouseholdIdentityRequired,
  isPlaidIdentityRequired,
  isReferralIdentityRequired,
  validateRequiredWorkerSecrets,
} from "./runtimeConfig.js";

const REQUIRED_SECRET_NAMES = [
  "IDENTITY_SESSION_SECRET",
  "OPENAI_API_KEY",
  "REVENUECAT_SECRET_KEY",
  "RC_API_KEY",
  "REVENUECAT_WEBHOOK_AUTH_TOKEN",
  "CATALOG_CONTROL_HEARTBEAT_TOKEN",
  "CATALOG_CONTROL_STATUS_TOKEN",
  "DISCORD_CATALOG_CONTROL_WEBHOOK_URL",
  "PLAID_CLIENT_ID",
  "PLAID_SECRET",
];

function configuredEnv() {
  return Object.fromEntries(REQUIRED_SECRET_NAMES.map((name) => [name, `configured-${name}`]));
}

describe("Worker runtime configuration", () => {
  it("reports the exact required credential set", () => {
    expect(getMissingRequiredWorkerSecrets({})).toEqual(REQUIRED_SECRET_NAMES);
    expect(getMissingRequiredWorkerSecrets(configuredEnv())).toEqual([]);
  });

  it("does not degrade health when optional catalog signing secret is absent", () => {
    const env = configuredEnv();
    const log = vi.fn();

    expect(env.CATALOG_SIGNING_SECRET).toBeUndefined();
    expect(getMissingRequiredWorkerSecrets(env)).toEqual([]);
    expect(validateRequiredWorkerSecrets(env, log)).toEqual({
      configured: true,
      missing: [],
    });
    expect(log).not.toHaveBeenCalled();
  });

  it("requires every identity gate by default and only relaxes explicit false-like values", () => {
    const gates = [
      ["REQUIRE_AUDIT_IDENTITY", isAuditIdentityRequired],
      ["REQUIRE_PLAID_IDENTITY", isPlaidIdentityRequired],
      ["REQUIRE_HOUSEHOLD_IDENTITY", isHouseholdIdentityRequired],
      ["REQUIRE_REFERRAL_IDENTITY", isReferralIdentityRequired],
    ];

    for (const [bindingName, isRequired] of gates) {
      expect(isRequired({})).toBe(true);
      expect(isRequired({ [bindingName]: "true" })).toBe(true);
      expect(isRequired({ [bindingName]: "unexpected" })).toBe(true);
      for (const value of ["false", "0", "off", "disabled", "no", " FALSE "]) {
        expect(isRequired({ [bindingName]: value })).toBe(false);
      }
    }
  });

  it("reports and logs a missing required secret once per environment", () => {
    const env = { ...configuredEnv(), IDENTITY_SESSION_SECRET: "" };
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

  it("accepts a fully configured core credential set without logging", () => {
    const env = configuredEnv();
    const log = vi.fn();

    expect(validateRequiredWorkerSecrets(env, log)).toEqual({
      configured: true,
      missing: [],
    });
    expect(log).not.toHaveBeenCalled();
  });
});
