// The real Worker route is invoked only through an injected local fake intake.
import { describe, expect, it } from "vitest";
import { preflightSyntheticCatalogControlHeartbeat } from "./freshness-heartbeat-preflight.mjs";
import { AUTH_VALUE, BINDING_ENV, CatalogControlD1, callRoute, makeHeartbeat } from "../worker/src/routes/catalogControlTestSupport.js";

function workerIntake(db, overrides = {}) {
  return {
    mode: "SYNTHETIC",
    submit: async (body) => (await callRoute({ db, body, token: AUTH_VALUE, env: { ...BINDING_ENV, ...overrides } })).response,
  };
}

describe("synthetic heartbeat compatibility preflight", () => {
  it("uses the existing Worker intake but labels an accepted fake only scoped compatibility", async () => {
    const result = await preflightSyntheticCatalogControlHeartbeat({ heartbeat: makeHeartbeat(), intake: workerIntake(new CatalogControlD1()) });
    expect(result).toEqual({ status: "SCOPED_COMPATIBLE", scope: "LOCAL_SYNTHETIC_PREP", reason: "FAKE_INTAKE_ACCEPTED", operationalReady: false, deliveryProof: "NONE" });
  });

  it.each([
    ["missing configured binding", { CATALOG_CONTROL_RELEASE_ID: "" }, "FAKE_INTAKE_REJECTED_503"],
    ["invalid heartbeat", BINDING_ENV, "FAKE_INTAKE_REJECTED_400", { epoch: "bad" }],
  ])("refuses %s without relabeling it FULL", async (_name, env, reason, heartbeat = makeHeartbeat()) => {
    const result = await preflightSyntheticCatalogControlHeartbeat({ heartbeat, intake: workerIntake(new CatalogControlD1(), env) });
    expect(result).toMatchObject({ status: "REFUSED", scope: "LOCAL_SYNTHETIC_PREP", reason, operationalReady: false, deliveryProof: "NONE" });
  });

  it("refuses a non-synthetic intake before it can submit", async () => {
    await expect(preflightSyntheticCatalogControlHeartbeat({ heartbeat: makeHeartbeat(), intake: { mode: "LIVE", submit: async () => new Response() } })).rejects.toThrow("LIVE_TRANSPORT_PROHIBITED");
  });
});

for (const [label, flags] of [
  ["SCOPED", { scoped: true, fullRun: false }],
  ["non-FULL", { fullRun: false }],
]) {
  it(`actual Worker intake rejects ${label} heartbeat identity`, async () => {
    const { response } = await callRoute({ db: new CatalogControlD1(), body: makeHeartbeat(flags), token: AUTH_VALUE, env: BINDING_ENV });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: "invalid_heartbeat_identity" });
  });
  it(`preflight retains ${label} Worker refusal without readiness`, async () => {
    const result = await preflightSyntheticCatalogControlHeartbeat({ heartbeat: makeHeartbeat(flags), intake: workerIntake(new CatalogControlD1()) });
    expect(result).toEqual({ status: "REFUSED", scope: "LOCAL_SYNTHETIC_PREP", reason: "FAKE_INTAKE_REJECTED_400", operationalReady: false, deliveryProof: "NONE" });
  });
}
