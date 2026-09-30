import { describe, expect, it, vi } from "vitest";

vi.mock("../lib/catalogSigningReadiness.js", () => ({
  validateConfiguredCatalogSigningKeyPair: vi.fn(async () => true),
}));

import {
  STATUS_AUTH_VALUE,
  CatalogControlD1,
  callRoute,
  makeHeartbeat,
} from "./catalogControlTestSupport.js";

describe("catalog control A6 status readiness", () => {
  it("keeps disabled A6 optional but fails authenticated status for partial A6 readiness", async () => {
    const db = new CatalogControlD1();
    expect((await callRoute({ db, body: makeHeartbeat() })).response.status).toBe(201);

    const disabled = await callRoute({ db, method: "GET", path: "/api/admin/catalog-control/status" });
    expect(disabled.response.status).toBe(200);
    // G0 (live parity): with A6 disabled the ready status is the signed live-status
    // attestation, whose key set is pinned by its watcher consumer, so it carries
    // no A6 field.
    const disabledPayload = await disabled.response.json();
    expect(disabledPayload).toMatchObject({
      type: "catalog-control-live-status-attestation",
      servingMode: "FULL_CURRENT",
      catalogReady: true,
    });
    expect(disabledPayload.signature).toBeTruthy();
    expect(disabledPayload).not.toHaveProperty("a6AuthorityReadiness");

    const missingSchema = await callRoute({
      db,
      method: "GET",
      path: "/api/admin/catalog-control/status",
      env: { CATALOG_A6_AUTHORITY_TOKEN: "i".repeat(48) },
    });
    expect(missingSchema.response.status).toBe(503);
    await expect(missingSchema.response.json()).resolves.toMatchObject({
      ok: false,
      reason: "a6_authority_not_ready",
      a6AuthorityReadiness: {
        enabled: true,
        ready: false,
        errors: expect.arrayContaining([
          "a6_authority_binding_missing:CATALOG_A6_AUTHORITY_CONTROL_TOKEN",
          "a6_authority_binding_missing:CATALOG_A6_ISSUANCE_POLICY_JSON",
          "a6_authority_storage_schema_invalid:a6_authority_issuances",
          "a6_authority_storage_schema_invalid:a6_authority_controls",
        ]),
      },
    });

    const aliased = await callRoute({
      db,
      method: "GET",
      path: "/api/admin/catalog-control/status",
      env: { CATALOG_A6_AUTHORITY_TOKEN: STATUS_AUTH_VALUE },
    });
    expect(aliased.response.status).toBe(503);
    await expect(aliased.response.json()).resolves.toMatchObject({
      a6AuthorityReadiness: {
        enabled: true,
        ready: false,
        errors: expect.arrayContaining(["a6_authority_issuance_token_not_separated"]),
      },
    });
  });
});
