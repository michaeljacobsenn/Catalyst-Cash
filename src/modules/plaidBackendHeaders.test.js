import { beforeEach, describe, expect, it, vi } from "vitest";
import { exchangeToken } from "./plaid/linkToken.js";
import { fetchWithRetry } from "./fetchWithRetry.js";

const subscriptionMockState = vi.hoisted(() => ({
  gatingEnforced: false,
  tier: "free",
}));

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

vi.mock("./subscription.js", () => ({
  getSubscriptionState: vi.fn(async () => ({ tier: subscriptionMockState.tier })),
  INSTITUTION_LIMITS: { free: 1, pro: 8 },
  IAP_PRODUCTS: {
    monthly: "com.catalystcash.pro.monthly.v2",
    yearly: "com.catalystcash.pro.annual.v2",
    lifetime: "com.catalystcash.pro.lifetime.v2",
  },
  isGatingEnforced: vi.fn(() => subscriptionMockState.gatingEnforced),
}));

describe("Plaid backend headers", () => {
  beforeEach(() => {
    fetchWithRetry.mockClear();
    subscriptionMockState.gatingEnforced = false;
    subscriptionMockState.tier = "free";
  });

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

  it("sends Free without testing bypass when live gating is enforced", async () => {
    subscriptionMockState.gatingEnforced = true;
    subscriptionMockState.tier = "free";

    await exchangeToken("public-token");

    expect(fetchWithRetry).toHaveBeenCalledWith(
      "https://api.catalystcash.test/plaid/exchange",
      expect.objectContaining({
        headers: expect.not.objectContaining({
          "X-Catalyst-Testing": "1",
        }),
      }),
      expect.any(Object)
    );
    expect(fetchWithRetry.mock.calls[0][1].headers["X-Subscription-Tier"]).toBe("free");
  });

  it("sends Pro without testing bypass when live gating has a Pro entitlement", async () => {
    subscriptionMockState.gatingEnforced = true;
    subscriptionMockState.tier = "pro";

    await exchangeToken("public-token");

    expect(fetchWithRetry).toHaveBeenCalledWith(
      "https://api.catalystcash.test/plaid/exchange",
      expect.objectContaining({
        headers: expect.not.objectContaining({
          "X-Catalyst-Testing": "1",
        }),
      }),
      expect.any(Object)
    );
    expect(fetchWithRetry.mock.calls[0][1].headers["X-Subscription-Tier"]).toBe("pro");
  });

  it("never sends a replacement Item to the exchange endpoint", async () => {
    await exchangeToken("public-token", { replaceItemId: "item-existing" });

    const request = fetchWithRetry.mock.calls[0][1];
    expect(JSON.parse(request.body)).toEqual({ publicToken: "public-token" });
  });
});
