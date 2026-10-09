import { describe, expect, it, vi } from "vitest";

import { handleHouseholdRoute } from "./householdRoutes.js";

const buildHeaders = (base, extra = {}) => ({ ...base, ...extra });

async function route(request, overrides = {}) {
  const workerLog = overrides.workerLog || vi.fn();
  const response = await handleHouseholdRoute({
    request,
    url: new URL(request.url),
    env: overrides.env || { DB: {} },
    cors: {},
    buildHeaders,
    resolveAuthenticatedActor: overrides.resolveAuthenticatedActor || vi.fn(async () => ({ actorId: "actor-1" })),
    sha256Hex: overrides.sha256Hex || vi.fn(async (value) => `hash:${value}`),
    buildHouseholdIntegrityTag: overrides.buildHouseholdIntegrityTag || vi.fn(async () => "integrity"),
    verifyHouseholdIntegrity: overrides.verifyHouseholdIntegrity || vi.fn(async () => true),
    workerLog,
  });
  return { response, workerLog };
}

describe("household routes", () => {
  it("returns 405 for unsupported methods", async () => {
    const request = new Request("https://api.catalystcash.app/api/household/sync", { method: "GET" });
    const { response } = await route(request);

    expect(response.status).toBe(405);
    expect(response.headers.get("Allow")).toBe("POST");
    await expect(response.json()).resolves.toEqual({ error: "method_not_allowed" });
  });

  it("returns a client error for malformed JSON", async () => {
    const request = new Request("https://api.catalystcash.app/api/household/sync", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{not-json",
    });
    const { response } = await route(request);

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({ error: "invalid_json" });
  });

  it("logs internal failures without returning their details to the client", async () => {
    const internalMessage = "D1 query exposed internal_table_name";
    const request = new Request("https://api.catalystcash.app/api/household/sync", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "fetch",
        householdId: "family-1",
        authToken: "derived-token",
      }),
    });
    const workerLog = vi.fn();
    const { response } = await route(request, {
      workerLog,
      env: {
        DB: {
          prepare() {
            throw new Error(internalMessage);
          },
        },
      },
    });

    expect(response.status).toBe(500);
    const payload = await response.json();
    expect(payload).toEqual({ error: "household_sync_unavailable" });
    expect(JSON.stringify(payload)).not.toContain(internalMessage);
    expect(workerLog).toHaveBeenCalledWith(
      expect.anything(),
      "error",
      "household-sync",
      "Household sync request failed",
      expect.objectContaining({ error: expect.any(Error) })
    );
  });
});
