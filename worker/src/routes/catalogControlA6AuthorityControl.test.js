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
  buildA6AuthorityControlRequest,
} from "../../../scripts/a6-authority-issuance.mjs";
import { a6AuthorityControlHash, a6UnsignedAuthorityHash } from "../../../shared/a6AuthorityRevocation.js";
import {
  A6LifecycleD1,
  AUTH_TOKEN,
  CONTROL_TOKEN,
  callRoute,
  makeAuthority,
  makePolicy,
  signingMaterial,
} from "./catalogControlA6AuthorityTestSupport.js";

async function fixture() {
  const material = await signingMaterial();
  const policy = await makePolicy(material);
  const db = new A6LifecycleD1();
  const authority = await makeAuthority(material, policy);
  const issuedResponse = await callRoute({ material, policy, authority, env: { DB: db } });
  const issued = (await issuedResponse.json()).authority;
  const pinnedKeys = { "catalog-p256-2026-07": material.appPublicKeySpki };
  return { material, policy, db, authority, issued, pinnedKeys };
}

async function controlFor(value, action = "REVOKE", successorAuthority = null) {
  const unsignedAuthorityHash = await a6UnsignedAuthorityHash(value.issued);
  return buildA6AuthorityControlRequest({
    ...value,
    authority: value.issued,
    floor: { sequence: 0, controlHash: null, active: { authorityId: value.issued.authorityId,
      authorityEpoch: value.issued.authorityEpoch, unsignedAuthorityHash } },
    action,
    successorAuthority,
  });
}

async function callControl(value, control, overrides = {}) {
  return callRoute({
    ...value,
    authority: control,
    token: CONTROL_TOKEN,
    routePath: "/api/admin/catalog-control/a6-authority-control",
    rawBody: JSON.stringify({ control, successorAuthority: overrides.successorAuthority ?? null }),
    env: { DB: value.db, ...overrides.env },
    ...overrides.request,
  });
}

describe("A6 authority-control Worker route", () => {
  it("uses separate auth and rate-limit identity and refuses credential aliases", async () => {
    const value = await fixture();
    const control = await controlFor(value);
    const ids = [];
    const limiter = {
      idFromName: (id) => { ids.push(id); return id; },
      get: () => ({ fetch: async () => new Response(JSON.stringify({ allowed: true })) }),
    };
    expect((await callControl(value, control, { env: { RATE_LIMITER: limiter } })).status).toBe(201);
    expect(ids).toEqual(["catalog-a6-authority-control"]);

    expect((await callControl(value, control, { request: { token: AUTH_TOKEN } })).status).toBe(401);
    const alias = await callControl(value, control, {
      env: { CATALOG_A6_AUTHORITY_TOKEN: CONTROL_TOKEN },
    });
    expect(alias.status).toBe(503);
    await expect(alias.json()).resolves.toEqual({ error: "a6_authority_control_tokens_not_separated" });
  });

  it("keeps emergency revoke available when the governed release is not current", async () => {
    const value = await fixture();
    const control = await controlFor(value);
    const response = await callControl(value, control, { env: {
      CATALOG_CONTROL_APP_SNAPSHOT_COMMIT: "b".repeat(40),
      CATALOG_CONTROL_ADAPTER_CURRENT: "false",
    } });
    expect(response.status).toBe(201);
    expect(await response.json()).toHaveProperty("control.action", "REVOKE");
    expect(value.db.controls.size).toBe(1);
  });

  it("persists before return, returns byte-identical retries, and rejects forks, gaps, and D1 faults", async () => {
    const value = await fixture();
    const control = await controlFor(value);
    const firstResponse = await callControl(value, control);
    expect(firstResponse.status).toBe(201);
    const first = (await firstResponse.json()).control;
    expect(value.db.controls.size).toBe(1);

    const retry = await callControl(value, control);
    expect(retry.status).toBe(201);
    expect((await retry.json()).control).toEqual(first);

    const fork = { ...control, issuedAt: new Date(Date.parse(control.issuedAt) + 1).toISOString() };
    expect((await callControl(value, fork)).status).toBe(409);
    const gap = { ...control, sequence: 3, controlId: control.lifecycleId + "-control-3",
      previousControlHash: "9".repeat(64) };
    expect((await callControl(value, gap)).status).toBe(409);
    expect(value.db.controls.size).toBe(1);

    const failed = await fixture();
    failed.db.failWrites = true;
    const unavailable = await callControl(failed, await controlFor(failed));
    expect(unavailable.status).toBe(503);
    expect(failed.db.controls.size).toBe(0);
  });

  it("refuses every append after terminal revoke and stale retargeting after supersession", async () => {
    const revoked = await fixture();
    const revoke = await controlFor(revoked);
    const signedRevoke = (await (await callControl(revoked, revoke)).json()).control;
    const afterTerminal = { ...revoke, sequence: 2, controlId: revoke.lifecycleId + "-control-2",
      previousControlHash: await a6AuthorityControlHash(signedRevoke), issuedAt: new Date().toISOString() };
    expect((await callControl(revoked, afterTerminal)).status).toBe(409);
    expect(revoked.db.controls.size).toBe(1);

    const superseded = await fixture();
    const predecessorHash = await a6UnsignedAuthorityHash(superseded.issued);
    const successor = await makeAuthority(superseded.material, superseded.policy, new Date(), {
      authorityEpoch: 2,
      supersedes: { authorityId: superseded.issued.authorityId, authorityEpoch: 1,
        unsignedAuthorityHash: predecessorHash },
    });
    const supersede = await controlFor(superseded, "SUPERSEDE", successor);
    const signedSupersede = (await (await callControl(superseded, supersede, {
      successorAuthority: successor,
    })).json()).control;
    const staleTarget = { ...supersede, action: "REVOKE", reason: "ROOT_REVOKE", successor: null,
      sequence: 2, controlId: supersede.lifecycleId + "-control-2",
      previousControlHash: await a6AuthorityControlHash(signedSupersede), issuedAt: new Date().toISOString() };
    expect((await callControl(superseded, staleTarget)).status).toBe(409);
    expect(superseded.db.controls.size).toBe(1);
  });

  it("requires exact predecessor/control binding before issuing an epoch-2 successor", async () => {
    const value = await fixture();
    const predecessorHash = await a6UnsignedAuthorityHash(value.issued);
    const successor = await makeAuthority(value.material, value.policy, new Date(), {
      authorityEpoch: 2,
      supersedes: { authorityId: value.issued.authorityId, authorityEpoch: 1,
        unsignedAuthorityHash: predecessorHash },
    });
    const control = await controlFor(value, "SUPERSEDE", successor);
    const accepted = await callControl(value, control, { successorAuthority: successor });
    expect(accepted.status).toBe(201);
    const acceptedBody = await accepted.json();
    expect(acceptedBody.successorAuthority.authorityEpoch).toBe(2);
    expect(value.db.controls.size).toBe(1);
    expect(value.db.issuances.size).toBe(1);

    const issuedSuccessor = await callRoute({
      ...value,
      authority: successor,
      env: { DB: value.db },
    });
    expect(issuedSuccessor.status).toBe(409);

    const skipped = await makeAuthority(value.material, value.policy, new Date(), {
      authorityEpoch: 3,
      supersedes: { authorityId: successor.authorityId, authorityEpoch: 2,
        unsignedAuthorityHash: await a6UnsignedAuthorityHash(successor) },
    });
    expect((await callRoute({ ...value, authority: skipped, env: { DB: value.db } })).status).toBe(409);
  });

  it("recovers the exact atomic successor pair after expiry and degraded readiness", async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-09-15T12:00:00.000Z"));
      const value = await fixture();
      const predecessorHash = await a6UnsignedAuthorityHash(value.issued);
      const successor = await makeAuthority(value.material, value.policy, new Date(), {
        authorityEpoch: 2,
        supersedes: { authorityId: value.issued.authorityId, authorityEpoch: 1,
          unsignedAuthorityHash: predecessorHash },
      });
      const control = await controlFor(value, "SUPERSEDE", successor);
      const first = await callControl(value, control, { successorAuthority: successor });
      expect(first.status).toBe(201);
      const committed = await first.json();

      vi.setSystemTime(new Date(Date.parse(successor.validUntil) + 60_000));
      const retry = await callControl(value, control, {
        successorAuthority: successor,
        env: {
          CATALOG_CONTROL_APP_SNAPSHOT_COMMIT: "b".repeat(40),
          CATALOG_SIGNING_P256_PRIVATE_KEY_PKCS8_B64URL: "",
        },
      });
      expect(retry.status).toBe(201);
      expect(await retry.json()).toEqual(committed);
    } finally {
      vi.useRealTimers();
    }
  });

  it("rejects stale, tampered, cross-release, and invalid-successor controls without a row", async () => {
    const value = await fixture();
    const control = await controlFor(value);
    const stale = { ...control, issuedAt: new Date(Date.now() - 10 * 60_000).toISOString() };
    expect((await callControl(value, stale)).status).toBe(400);
    const tampered = { ...control, unsignedAuthorityHash: "0".repeat(64) };
    expect((await callControl(value, tampered)).status).toBe(409);
    const crossRelease = { ...control, releaseBindingHash: "9".repeat(64) };
    expect((await callControl(value, crossRelease)).status).toBe(400);
    const invalidSuccessor = { ...control, action: "SUPERSEDE", reason: "ROOT_SUPERSEDE",
      successor: { authorityId: control.lifecycleId + "-e2", authorityEpoch: 2,
        unsignedAuthorityHash: "8".repeat(64) } };
    expect((await callControl(value, invalidSuccessor)).status).toBe(400);
    expect(value.db.controls.size).toBe(0);
  });
});
