import { describe, expect, it, vi } from "vitest";
import { exchangeToken } from "./plaid.js";
import { fetchWithRetry } from "./fetchWithRetry.js";

vi.mock("./backendUrl.js", () => ({
  getBackendUrl: () => "https://api.catalystcash.test",
}));

vi.mock("./fetchWithRetry.js", () => ({
  fetchWithRetry: vi.fn(async () => new Response(JSON.stringify({ item_id: "item-test" }), { status: 200 })),
}));

vi.mock("./identitySession.js", () => ({
  buildIdentityHeaders: vi.fn(async headers => ({
    Authorization: "Bearer test-session",
    ...headers,
  })),
  clearIdentitySession: vi.fn(async () => false),
}));

describe("Plaid backend headers", () => {
  it("sends the migration testing bypass as Pro when gating is disabled", async () => {
    await exchangeToken("public-token");

    expect(fetchWithRetry).toHaveBeenCalledWith(
      "https://api.catalystcash.test/plaid/exchange",
      expect.objectContaining({
        headers: expect.objectContaining({
          Authorization: "Bearer test-session",
          "Content-Type": "application/json",
          "X-Catalyst-Testing": "1",
          "X-Subscription-Tier": "pro",
        }),
      }),
      expect.any(Object)
    );
  });
});
