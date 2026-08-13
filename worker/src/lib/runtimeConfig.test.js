import { describe, expect, it, vi } from "vitest";

import {
  getMissingCatalogReadinessWorkerBindings,
  getMissingCoreLivenessWorkerSecrets,
  getMissingRequiredWorkerSecrets,
  isAuditIdentityRequired,
  isHouseholdIdentityRequired,
  isPlaidIdentityRequired,
  isReferralIdentityRequired,
  validateRequiredWorkerSecrets,
} from "./runtimeConfig.js";

const CORE_LIVENESS_SECRET_NAMES = [
  "IDENTITY_SESSION_SECRET",
  "OPENAI_API_KEY",
  "REVENUECAT_SECRET_KEY",
  "RC_API_KEY",
  "REVENUECAT_WEBHOOK_AUTH_TOKEN",
  "PLAID_CLIENT_ID",
  "PLAID_SECRET",
];

const CATALOG_READINESS_BINDING_NAMES = [
  "CATALOG_CONTROL_HEARTBEAT_TOKEN",
  "CATALOG_SIGNING_P256_PRIVATE_KEY_PKCS8_B64URL",
  "CATALOG_PUBLIC_SOURCE_CANONICAL_HASH",
  "CATALOG_SIGNING_KEY_ID",
  "CATALOG_CONTROL_STATUS_TOKEN",
  "DISCORD_CATALOG_CONTROL_WEBHOOK_URL",
];

const REQUIRED_SECRET_NAMES = [
  ...CORE_LIVENESS_SECRET_NAMES,
  ...CATALOG_READINESS_BINDING_NAMES,
];

function configuredEnv() {
  return {
    ...Object.fromEntries(REQUIRED_SECRET_NAMES.map((name) => [name, `configured-${name}`])),
    CATALOG_PUBLIC_SOURCE_CANONICAL_HASH: "a".repeat(64),
    CATALOG_SIGNING_KEY_ID: "catalog-p256-2026-07",
  };
}

describe("Worker runtime configuration", () => {
  it("partitions core liveness from fail-closed catalog readiness bindings", () => {
    const coreOnly = configuredEnv();
    for (const name of CATALOG_READINESS_BINDING_NAMES) delete coreOnly[name];

    expect(getMissingCoreLivenessWorkerSecrets(coreOnly)).toEqual([]);
    expect(getMissingCatalogReadinessWorkerBindings(coreOnly)).toEqual(CATALOG_READINESS_BINDING_NAMES);
    expect(getMissingRequiredWorkerSecrets({})).toEqual(REQUIRED_SECRET_NAMES);
    expect(getMissingRequiredWorkerSecrets(configuredEnv())).toEqual([]);
  });

  it("keeps catalog readiness fail-closed when signing bindings are missing or invalid", () => {
    const env = configuredEnv();
    delete env.CATALOG_SIGNING_P256_PRIVATE_KEY_PKCS8_B64URL;
    env.CATALOG_PUBLIC_SOURCE_CANONICAL_HASH = "UNSET";
    env.CATALOG_SIGNING_KEY_ID = "catalog-hmac-v1";
    const expectedMissing = [
      "CATALOG_SIGNING_P256_PRIVATE_KEY_PKCS8_B64URL",
      "CATALOG_PUBLIC_SOURCE_CANONICAL_HASH",
      "CATALOG_SIGNING_KEY_ID",
    ];

    expect(getMissingCoreLivenessWorkerSecrets(env)).toEqual([]);
    expect(getMissingCatalogReadinessWorkerBindings(env)).toEqual(expectedMissing);
    expect(getMissingRequiredWorkerSecrets(env)).toEqual(expectedMissing);
    expect(validateRequiredWorkerSecrets(env)).toEqual({
      configured: false,
      missing: expectedMissing,
    });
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
      expect.stringContaining("Missing or invalid required Worker bindings: IDENTITY_SESSION_SECRET"),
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
