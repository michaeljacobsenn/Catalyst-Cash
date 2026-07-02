import { afterEach, describe, expect, it, vi } from "vitest";
import { buildRotatingCategoriesConfig } from "../lib/rotatingCategoriesConfig.js";
import { handleSystemRoute } from "./systemRoutes.js";

function buildHeaders(_cors, headers = {}) {
  return { "Access-Control-Allow-Origin": "*", ...headers };
}

function makeRouteOptions(request) {
  const url = new URL(request.url);
  return {
    request,
    url,
    env: { GATING_MODE: "live", MIN_VERSION: "2.0.0" },
    cors: {},
    buildHeaders,
    DEFAULTS: { openai: "gpt-5-nano" },
    getWorkerGatingMode: () => "live",
    resolveAuthenticatedActor: async () => null,
    resolveVerifiedRevenueCatAppUserId: async () => null,
    createIdentityChallenge: async () => null,
    completeIdentityChallenge: async () => null,
    rotateIdentityDeviceKey: async () => null,
    updateAuditLogRow: async () => null,
    loadPlaidRoiSummary: async () => null,
    loadAiUsageRoiSummary: async () => null,
    loadTelemetrySummary: async () => null,
    workerLog: { warn() {}, error() {}, info() {} },
  };
}

describe("system routes", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("derives /config rotating categories from the bundled current-quarter catalog", async () => {
    const referenceDate = new Date("2026-07-02T12:00:00Z");
    vi.useFakeTimers();
    vi.setSystemTime(referenceDate);

    const request = new Request("https://api.catalystcash.app/config", { method: "GET" });
    const response = await handleSystemRoute(makeRouteOptions(request));
    const payload = await response.json();

    expect(payload.rotatingCategories).toEqual(buildRotatingCategoriesConfig(referenceDate));
    expect(payload.rotatingCategories).toMatchObject({
      "Chase Freedom Flex": ["gas", "transit", "entertainment"],
      "Discover it Cash Back": ["gas", "travel", "transit", "drugstores"],
    });
    expect(payload.rotatingCategories["Chase Freedom Flex"]).not.toContain("online_shopping");
  });
});
