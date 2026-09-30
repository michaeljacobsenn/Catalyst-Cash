import { describe, expect, it, vi } from "vitest";

import {
  A6_AUTHORITY_ISSUANCE_BINDING_NAMES,
  CATALOG_READINESS_WORKER_BINDING_NAMES,
  CORE_LIVENESS_WORKER_SECRET_NAMES,
  REQUIRED_WORKER_SECRETS,
  getMissingA6AuthorityIssuanceBindings,
  getMissingCatalogReadinessWorkerBindings,
  getMissingCoreLivenessWorkerSecrets,
  getMissingRequiredWorkerSecrets,
  isAuditIdentityRequired,
  isHouseholdIdentityRequired,
  isPlaidIdentityRequired,
  isReferralIdentityRequired,
  validateRequiredWorkerSecrets,
} from "./runtimeConfig.js";
import { ACTIVE_CATALOG_SIGNING_KEY_ID } from "../../../shared/catalogSigningKeys.js";

const EXPECTED_A6_AUTHORITY_ISSUANCE_BINDING_NAMES = [
  "CATALOG_A6_AUTHORITY_CONTROL_TOKEN",
  "CATALOG_A6_AUTHORITY_TOKEN",
  "CATALOG_A6_ISSUANCE_POLICY_JSON",
];

const EXPECTED_CORE_LIVENESS_SECRET_NAMES = [
  "IDENTITY_SESSION_SECRET",
  "OPENAI_API_KEY",
  "REVENUECAT_SECRET_KEY",
  "RC_API_KEY",
  "REVENUECAT_WEBHOOK_AUTH_TOKEN",
  "PLAID_CLIENT_ID",
  "PLAID_SECRET",
];

const EXPECTED_CATALOG_READINESS_BINDING_NAMES = [
  "CATALOG_CONTROL_HEARTBEAT_TOKEN",
  "CATALOG_SIGNING_P256_PRIVATE_KEY_PKCS8_B64URL",
  "CATALOG_PUBLIC_SOURCE_CANONICAL_HASH",
  "CATALOG_SIGNING_KEY_ID",
  "CATALOG_CONTROL_STATUS_TOKEN",
  "DISCORD_CATALOG_CONTROL_WEBHOOK_URL",
];

const EXPECTED_REQUIRED_SECRET_NAMES = [
  ...EXPECTED_CORE_LIVENESS_SECRET_NAMES,
  ...EXPECTED_CATALOG_READINESS_BINDING_NAMES,
];

const SAFE_PRIVATE_KEY_PLACEHOLDER = "test-" + "x".repeat(120);
const SAFE_HASH_PLACEHOLDER = "a".repeat(64);
const PINNED_KEY_ID = ACTIVE_CATALOG_SIGNING_KEY_ID;

function configuredEnv() {
  return {
    ...Object.fromEntries(EXPECTED_REQUIRED_SECRET_NAMES.map((name) => [name, `configured-${name}`])),
    CATALOG_SIGNING_P256_PRIVATE_KEY_PKCS8_B64URL: SAFE_PRIVATE_KEY_PLACEHOLDER,
    CATALOG_PUBLIC_SOURCE_CANONICAL_HASH: SAFE_HASH_PLACEHOLDER,
    CATALOG_SIGNING_KEY_ID: PINNED_KEY_ID,
    RATE_LIMITER: {
      idFromName: () => "test-rate-limiter",
      get: () => ({ fetch: async () => new Response("{}") }),
    },
  };
}

describe("Worker runtime configuration", () => {
  it("freezes exact disjoint leaf cohorts and preserves all 13 predecessor identities", () => {
    expect(CORE_LIVENESS_WORKER_SECRET_NAMES).toEqual(EXPECTED_CORE_LIVENESS_SECRET_NAMES);
    expect(CATALOG_READINESS_WORKER_BINDING_NAMES).toEqual(EXPECTED_CATALOG_READINESS_BINDING_NAMES);
    expect(REQUIRED_WORKER_SECRETS).toEqual(EXPECTED_REQUIRED_SECRET_NAMES);
    expect(A6_AUTHORITY_ISSUANCE_BINDING_NAMES).toEqual(EXPECTED_A6_AUTHORITY_ISSUANCE_BINDING_NAMES);
    expect(Object.isFrozen(CORE_LIVENESS_WORKER_SECRET_NAMES)).toBe(true);
    expect(Object.isFrozen(CATALOG_READINESS_WORKER_BINDING_NAMES)).toBe(true);
    expect(Object.isFrozen(REQUIRED_WORKER_SECRETS)).toBe(true);
    expect(Object.isFrozen(A6_AUTHORITY_ISSUANCE_BINDING_NAMES)).toBe(true);
    expect(new Set(REQUIRED_WORKER_SECRETS).size).toBe(13);
    expect(
      CORE_LIVENESS_WORKER_SECRET_NAMES.filter((name) =>
        CATALOG_READINESS_WORKER_BINDING_NAMES.includes(name)
      )
    ).toEqual([]);
  });

  it("keeps optional A6 issuance bindings outside general Worker readiness", () => {
    expect(getMissingA6AuthorityIssuanceBindings({}))
      .toEqual(EXPECTED_A6_AUTHORITY_ISSUANCE_BINDING_NAMES);
    expect(getMissingA6AuthorityIssuanceBindings({
      CATALOG_A6_AUTHORITY_TOKEN: "configured-a6-token",
      CATALOG_A6_AUTHORITY_CONTROL_TOKEN: "configured-a6-control-token",
      CATALOG_A6_ISSUANCE_POLICY_JSON: "configured-a6-policy",
    })).toEqual(EXPECTED_A6_AUTHORITY_ISSUANCE_BINDING_NAMES);
    expect(REQUIRED_WORKER_SECRETS).not.toEqual(expect.arrayContaining(
      EXPECTED_A6_AUTHORITY_ISSUANCE_BINDING_NAMES,
    ));
  });

  it("partitions core liveness from fail-closed catalog readiness bindings", () => {
    const coreOnly = configuredEnv();
    for (const name of EXPECTED_CATALOG_READINESS_BINDING_NAMES) delete coreOnly[name];

    expect(getMissingCoreLivenessWorkerSecrets(coreOnly)).toEqual([]);
    expect(getMissingCatalogReadinessWorkerBindings(coreOnly))
      .toEqual(EXPECTED_CATALOG_READINESS_BINDING_NAMES);
    expect(getMissingRequiredWorkerSecrets({})).toEqual([...EXPECTED_REQUIRED_SECRET_NAMES, "RATE_LIMITER"]);
    expect(getMissingRequiredWorkerSecrets(configuredEnv())).toEqual([]);
  });

  it.each(EXPECTED_CATALOG_READINESS_BINDING_NAMES)(
    "fails catalog readiness closed when %s is missing",
    (name) => {
      const env = configuredEnv();
      delete env[name];

      expect(getMissingCoreLivenessWorkerSecrets(env)).toEqual([]);
      expect(getMissingCatalogReadinessWorkerBindings(env)).toEqual([name]);
      expect(getMissingRequiredWorkerSecrets(env)).toEqual([name]);
    }
  );

  it.each([
    ["missing", undefined],
    ["empty object", {}],
    ["non-callable namespace", { idFromName: "invalid", get: null }],
  ])("degrades health for a %s RATE_LIMITER binding (live parity)", (_label, binding) => {
    const env = configuredEnv();
    env.RATE_LIMITER = binding;

    expect(getMissingCoreLivenessWorkerSecrets(env)).toEqual([]);
    expect(getMissingCatalogReadinessWorkerBindings(env)).toEqual([]);
    expect(getMissingRequiredWorkerSecrets(env)).toEqual(["RATE_LIMITER"]);
    expect(validateRequiredWorkerSecrets(env)).toEqual({
      configured: false,
      missing: ["RATE_LIMITER"],
    });
  });

  it("rejects invalid and pairwise-swapped signing binding roles", () => {
    const swapped = configuredEnv();
    swapped.CATALOG_SIGNING_P256_PRIVATE_KEY_PKCS8_B64URL = SAFE_HASH_PLACEHOLDER;
    swapped.CATALOG_PUBLIC_SOURCE_CANONICAL_HASH = PINNED_KEY_ID;
    swapped.CATALOG_SIGNING_KEY_ID = SAFE_PRIVATE_KEY_PLACEHOLDER;

    expect(getMissingCatalogReadinessWorkerBindings(swapped)).toEqual([
      "CATALOG_SIGNING_P256_PRIVATE_KEY_PKCS8_B64URL",
      "CATALOG_PUBLIC_SOURCE_CANONICAL_HASH",
      "CATALOG_SIGNING_KEY_ID",
    ]);

    const invalid = configuredEnv();
    invalid.CATALOG_SIGNING_P256_PRIVATE_KEY_PKCS8_B64URL = "too-short";
    invalid.CATALOG_PUBLIC_SOURCE_CANONICAL_HASH = "A".repeat(64);
    invalid.CATALOG_SIGNING_KEY_ID = "catalog-hmac-v1";
    expect(getMissingCatalogReadinessWorkerBindings(invalid)).toEqual([
      "CATALOG_SIGNING_P256_PRIVATE_KEY_PKCS8_B64URL",
      "CATALOG_PUBLIC_SOURCE_CANONICAL_HASH",
      "CATALOG_SIGNING_KEY_ID",
    ]);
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

  it("logs only a generic count once per environment", () => {
    const env = { ...configuredEnv(), IDENTITY_SESSION_SECRET: "" };
    const log = vi.fn();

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
      "One or more required Worker bindings are missing or invalid.",
      { missingBindingCount: 1 }
    );
    const serializedLogOutput = JSON.stringify(log.mock.calls.map((call) => call.slice(1)));
    expect(serializedLogOutput).not.toContain("IDENTITY_SESSION_SECRET");
    expect(serializedLogOutput).not.toContain("configured-");
  });

  it("accepts a fully configured credential set without logging", () => {
    const env = configuredEnv();
    const log = vi.fn();

    expect(validateRequiredWorkerSecrets(env, log)).toEqual({
      configured: true,
      missing: [],
    });
    expect(log).not.toHaveBeenCalled();
  });
});
