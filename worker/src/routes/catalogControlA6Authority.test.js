import { describe, expect, it, vi } from "vitest";

vi.mock("../lib/catalogSigningReadiness.js", () => ({
  validateConfiguredCatalogSigningKeyPair: vi.fn(async () => true),
}));
vi.mock("./catalogControlAlerts.js", () => ({
  alertFailedHeartbeat: vi.fn(),
  flushCatalogControlAlerts: vi.fn(),
  loadMonitorStatus: vi.fn(async () => ({})),
  monitorCatalogControl: vi.fn(),
  purgeCatalogControlHistory: vi.fn(),
}));
vi.mock("./catalogControlReadiness.js", () => ({
  evaluateControlStatus: vi.fn(() => ({ catalogReady: true, captureReady: true, releaseBindingCurrent: true })),
  getCatalogControlReadiness: vi.fn(async () => ({ ready: true })),
  isLivenessAcceptedSummary: vi.fn(() => true),
  publicRunSummary: vi.fn(),
}));

import {
  validateA6IssuancePolicy,
  validateUnsignedA6Authority,
} from "../../../shared/a6BoundedPilotAuthority.js";
import {
  verifyCatalogEnvelopeSignature,
} from "../../../shared/catalogEnvelopeSignature.js";
import { ACTIVE_CATALOG_SIGNING_KEY_ID } from "../../../shared/catalogSigningKeys.js";
import { A6_SCOPED_CAPTURE_RELEASE_BINDING, a6ScopedCaptureReleasePin } from "../../../shared/a6ScopedCaptureLiveness.js";
import { getMissingA6AuthorityIssuanceBindings } from "../lib/runtimeConfig.js";
import { validateConfiguredCatalogSigningKeyPair } from "../lib/catalogSigningReadiness.js";
import { evaluateControlStatus, getCatalogControlReadiness } from "./catalogControlReadiness.js";
import {
  A6LifecycleD1,
  AUTH_TOKEN,
  CONTROL_TOKEN,
  callRoute,
  makeAuthority,
  makePolicy,
  makeRoleAuthorization,
  makeStandingPolicy,
  makeTwoCardPolicy,
  realRateLimiterBinding,
  signingMaterial,
} from "./catalogControlA6AuthorityTestSupport.js";

describe("A6 bounded-pilot authority", () => {
  it("validates the exact policy and independent role signatures", async () => {
    const material = await signingMaterial();
    const policy = await makePolicy(material);
    const now = new Date();
    const authority = await makeAuthority(material, policy, now);

    expect(validateA6IssuancePolicy(policy)).toBe(policy);
    expect(getMissingA6AuthorityIssuanceBindings({
      CATALOG_A6_AUTHORITY_TOKEN: AUTH_TOKEN,
      CATALOG_A6_AUTHORITY_CONTROL_TOKEN: CONTROL_TOKEN,
      CATALOG_A6_ISSUANCE_POLICY_JSON: JSON.stringify(policy),
    })).toEqual([]);
    await expect(validateUnsignedA6Authority(authority, policy, { now })).resolves.toBe(authority);

    const policyTampered = structuredClone(authority);
    policyTampered.policyHash = "9".repeat(64);
    await expect(validateUnsignedA6Authority(policyTampered, policy, { now }))
      .rejects.toThrow("a6_authority_request_invalid");

    const tampered = structuredClone(authority);
    tampered.roleAuthorizations.judge.selectionHash = "9".repeat(64);
    await expect(validateUnsignedA6Authority(tampered, policy, { now }))
      .rejects.toThrow("a6_authority_role_binding_invalid");

    const overlongKey = structuredClone(policy);
    overlongKey.roleKeys.reviewer.validUntil = new Date(
      Date.parse(overlongKey.roleKeys.reviewer.validFrom) + (5 * 366 * 24 * 60 * 60_000) + 1,
    ).toISOString();
    expect(() => validateA6IssuancePolicy(overlongKey))
      .toThrow("a6_authority_policy_role_key_invalid");

    const future = structuredClone(authority);
    future.validFrom = new Date(now.getTime() + 1).toISOString();
    await expect(validateUnsignedA6Authority(future, policy, { now }))
      .rejects.toThrow("a6_authority_authority_time_invalid");
  });

  it("rejects invalid legacy budgets through validation and the Worker before signing or persistence", async () => {
    const material = await signingMaterial();
    const legacyPolicy = await makePolicy(material);
    const authority = await makeAuthority(material, legacyPolicy);
    for (const mutate of [
      (budget) => { budget.globalCeiling = 601; },
      (budget) => { budget.reserveStarts = -1; },
    ]) {
      const invalid = structuredClone(legacyPolicy);
      mutate(invalid.budget);
      expect(() => validateA6IssuancePolicy(invalid)).toThrow("a6_authority_policy_budget_invalid");
      const db = new A6LifecycleD1();
      vi.mocked(validateConfiguredCatalogSigningKeyPair).mockClear();
      const response = await callRoute({ material, policy: invalid, authority, env: { DB: db } });
      expect(response.status).toBe(503);
      await expect(response.json()).resolves.toEqual({ error: "a6_authority_policy_not_configured" });
      expect(validateConfiguredCatalogSigningKeyPair).not.toHaveBeenCalled();
      expect(db.issuances.size).toBe(0);
    }
  });

  it("restores the allocation-free schema-2 predecessor shape and refuses a standing-policy downgrade bypass", async () => {
    const material = await signingMaterial();
    const legacyPolicy = await makePolicy(material);
    const legacyAuthority = await makeAuthority(material, legacyPolicy);
    expect(legacyPolicy).not.toHaveProperty("allocation");
    expect(legacyAuthority).not.toHaveProperty("allocation");
    await expect(validateUnsignedA6Authority(legacyAuthority, legacyPolicy)).resolves.toBe(legacyAuthority);
    await expect(validateUnsignedA6Authority({ ...legacyAuthority, schemaVersion: 3 }, legacyPolicy))
      .rejects.toThrow("a6_authority_request_invalid");
  });

  it("requires a live dual-signed standing policy in the schema-3 Worker issuance path", async () => {
    const material = await signingMaterial();
    const now = new Date();
    const standingPolicy = await makeStandingPolicy(material, { now, windowAfterMs: 13 * 60_000 });
    const policy = await makePolicy(material, { standingPolicy });
    const authority = await makeAuthority(material, policy, now, { validForMs: 10 * 60_000 });

    expect(authority.schemaVersion).toBe(3);
    await expect(validateUnsignedA6Authority(authority, policy, { now })).resolves.toBe(authority);
    const response = await callRoute({ material, policy, authority, env: { RATE_LIMITER: realRateLimiterBinding() } });
    expect(response.status).toBe(201);

    const expired = structuredClone(authority);
    expired.standingPolicy.judgeAuthorization.expiresAt = new Date(now.getTime() - 1).toISOString();
    await expect(validateUnsignedA6Authority(expired, policy, { now }))
      .rejects.toThrow("a6_authority_standing_policy_invalid");

    const outOfWindow = structuredClone(authority);
    outOfWindow.validUntil = new Date(now.getTime() + 14 * 60_000).toISOString();
    await expect(validateUnsignedA6Authority(outOfWindow, policy, { now }))
      .rejects.toThrow("a6_authority_standing_policy_window_invalid");
  });

  it("issues one exact Worker-signed authority through the existing control router", async () => {
    const material = await signingMaterial();
    const policy = await makePolicy(material);
    const authority = await makeAuthority(material, policy);
    const response = await callRoute({
      material,
      policy,
      authority,
      env: { RATE_LIMITER: realRateLimiterBinding() },
    });

    expect(response.status).toBe(201);
    const payload = await response.json();
    expect(payload.authority).toMatchObject({
      ...authority,
      signature: {
        algorithm: "ECDSA-P256-SHA256",
        keyId: ACTIVE_CATALOG_SIGNING_KEY_ID,
      },
    });
    await expect(verifyCatalogEnvelopeSignature(payload.authority, {
      pinnedKeys: { [ACTIVE_CATALOG_SIGNING_KEY_ID]: material.appPublicKeySpki },
    })).resolves.toMatchObject({ valid: true });
  });

  it("permits capture bootstrap with an exact binding despite publication-only status", async () => {
    const material = await signingMaterial();
    const policy = await makePolicy(material);
    const authority = await makeAuthority(material, policy);
    vi.mocked(getCatalogControlReadiness).mockResolvedValueOnce({ ready: true });
    const response = await callRoute({ material, policy, authority, env: {
      CATALOG_CONTROL_ADAPTER_CURRENT: "false", CATALOG_CONTROL_ADAPTER_STATUS: "BLOCKED",
    } });
    expect(response.status).toBe(201);
  });

  it("refuses capture when the exact binding is not healthy even when publication is mocked ready", async () => {
    const material = await signingMaterial();
    const policy = await makePolicy(material);
    const authority = await makeAuthority(material, policy);
    vi.mocked(getCatalogControlReadiness).mockResolvedValueOnce({ ready: true });
    vi.mocked(evaluateControlStatus)
      .mockReturnValueOnce({ catalogReady: true, captureReady: false, releaseBindingCurrent: true });
    const response = await callRoute({ material, policy, authority });
    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toEqual({ error: "a6_authority_release_not_current" });
  });

  it("requires scoped capture evidence for the guarded K1 binding even with a ready legacy heartbeat", async () => {
    const material = await signingMaterial();
    const policy = await makeTwoCardPolicy(material);
    const authority = await makeAuthority(material, policy);
    const env = { [A6_SCOPED_CAPTURE_RELEASE_BINDING]: a6ScopedCaptureReleasePin(policy),
      CATALOG_CONTROL_APP_SNAPSHOT_COMMIT: "b".repeat(40) };
    const response = await callRoute({ material, policy, authority, env });
    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toEqual({ error: "a6_authority_release_not_current" });
  });

  it("recovers an exact committed issuance after expiry and degraded release gates", async () => {
    vi.useFakeTimers();
    try {
      const now = new Date("2026-09-15T12:00:00.000Z");
      vi.setSystemTime(now);
      const material = await signingMaterial();
      const policy = await makePolicy(material);
      const authority = await makeAuthority(material, policy, now);
      const db = new (await import("./catalogControlA6AuthorityTestSupport.js")).A6LifecycleD1();
      const first = await callRoute({ material, policy, authority, env: { DB: db } });
      expect(first.status).toBe(201);
      const signed = (await first.json()).authority;

      vi.setSystemTime(new Date(Date.parse(authority.validUntil) + 60_000));
      const retry = await callRoute({ material, policy, authority, env: {
        DB: db,
        CATALOG_CONTROL_APP_SNAPSHOT_COMMIT: "b".repeat(40),
        CATALOG_SIGNING_P256_PRIVATE_KEY_PKCS8_B64URL: "",
      } });
      expect(retry.status).toBe(201);
      expect((await retry.json()).authority).toEqual(signed);
    } finally {
      vi.useRealTimers();
    }
  });

  it("fails closed for stale release bindings, shared credentials, and tampered role decisions", async () => {
    const material = await signingMaterial();
    const policy = await makePolicy(material);
    const authority = await makeAuthority(material, policy);

    const stale = await callRoute({
      material,
      policy,
      authority,
      env: { CATALOG_CONTROL_APP_SNAPSHOT_COMMIT: "b".repeat(40) },
    });
    expect(stale.status).toBe(503);
    await expect(stale.json()).resolves.toEqual({ error: "a6_authority_release_not_current" });

    vi.mocked(getCatalogControlReadiness).mockResolvedValueOnce({ ready: false });
    const unhealthy = await callRoute({ material, policy, authority });
    expect(unhealthy.status).toBe(503);
    await expect(unhealthy.json()).resolves.toEqual({ error: "a6_authority_release_not_current" });

    const malformedLimiter = await callRoute({
      material,
      policy,
      authority,
      env: {
        RATE_LIMITER: {
          idFromName: vi.fn(() => "a6-rate-limit-id"),
          get: vi.fn(() => ({
            fetch: vi.fn(async () => new Response(JSON.stringify({}))),
          })),
        },
      },
    });
    expect(malformedLimiter.status).toBe(503);
    await expect(malformedLimiter.json()).resolves.toEqual({
      error: "a6_authority_rate_limit_unavailable",
    });

    const shared = await callRoute({
      material,
      policy,
      authority,
      env: { CATALOG_CONTROL_HEARTBEAT_TOKEN: AUTH_TOKEN },
    });
    expect(shared.status).toBe(503);
    await expect(shared.json()).resolves.toEqual({ error: "a6_authority_tokens_not_separated" });

    for (const binding of [
      "ADMIN_TOKEN",
      "CATALYST_TESTING_BYPASS_SECRET",
      "CATALOG_ADMIN_TOKEN",
      "DISCORD_BOT_TOKEN",
      "IDENTITY_SESSION_SECRET",
      "INTERNAL_PROMPT_BYPASS_SECRET",
      "LOGO_DEV_TOKEN",
      "RC_API_KEY",
      "REVENUECAT_SECRET_KEY",
      "REVENUECAT_WEBHOOK_AUTH_TOKEN",
      "VITE_LOGO_DEV_TOKEN",
    ]) {
      const sharedIngress = await callRoute({
        material,
        policy,
        authority,
        env: { [binding]: AUTH_TOKEN },
      });
      expect(sharedIngress.status, binding).toBe(503);
      await expect(sharedIngress.json()).resolves.toEqual({
        error: "a6_authority_tokens_not_separated",
      });
    }

    const tampered = structuredClone(authority);
    tampered.roleAuthorizations.reviewer.decision = "DENY";
    const invalid = await callRoute({ material, policy, authority: tampered });
    expect(invalid.status).toBe(400);
    await expect(invalid.json()).resolves.toEqual({ error: "a6_authority_request_invalid" });

    const swappedReviewer = structuredClone(authority);
    swappedReviewer.roleAuthorizations.reviewer = await makeRoleAuthorization({
      authority,
      policy,
      material,
      role: "reviewer",
      issuedAt: authority.validFrom,
      expiresAt: authority.validUntil,
      nonce: "different-reviewer-nonce-0001",
    });
    const unboundJudge = await callRoute({ material, policy, authority: swappedReviewer });
    expect(unboundJudge.status).toBe(400);
    await expect(unboundJudge.json()).resolves.toEqual({ error: "a6_authority_request_invalid" });
  });

  it("fails closed for auth, method, policy, limiter, and signer readiness", async () => {
    const material = await signingMaterial();
    const policy = await makePolicy(material);
    const authority = await makeAuthority(material, policy);

    expect((await callRoute({ material, policy, authority, token: "wrong" })).status).toBe(401);
    expect((await callRoute({ material, policy, authority, method: "GET" })).status).toBe(405);

    const badPolicy = await callRoute({
      material,
      policy,
      authority,
      env: { CATALOG_A6_ISSUANCE_POLICY_JSON: "{}" },
    });
    expect(badPolicy.status).toBe(503);
    await expect(badPolicy.json()).resolves.toEqual({ error: "a6_authority_policy_not_configured" });

    const invalidJson = await callRoute({ material, policy, authority, rawBody: "{" });
    expect(invalidJson.status).toBe(400);
    await expect(invalidJson.json()).resolves.toEqual({
      error: "a6_authority_request_invalid_json",
    });

    const oversized = await callRoute({
      material,
      policy,
      authority,
      rawBody: "x".repeat(33 * 1024),
    });
    expect(oversized.status).toBe(413);
    await expect(oversized.json()).resolves.toEqual({
      error: "a6_authority_request_too_large",
    });

    const denied = await callRoute({
      material,
      policy,
      authority,
      env: {
        RATE_LIMITER: {
          idFromName: () => "a6-rate-limit-id",
          get: () => ({ fetch: async () => new Response(JSON.stringify({ allowed: false })) }),
        },
      },
    });
    expect(denied.status).toBe(429);
    await expect(denied.json()).resolves.toEqual({ error: "a6_authority_rate_limited" });

    vi.mocked(validateConfiguredCatalogSigningKeyPair).mockResolvedValueOnce(false);
    const signerUnavailable = await callRoute({ material, policy, authority });
    expect(signerUnavailable.status).toBe(503);
    await expect(signerUnavailable.json()).resolves.toEqual({ error: "a6_authority_signer_not_ready" });
  });
});
