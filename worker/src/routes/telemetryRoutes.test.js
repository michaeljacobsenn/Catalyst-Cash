import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("../lib/identitySession.js", () => ({
  resolveAuthenticatedActor: async (request) => {
    const actorId = request.headers.get("X-Test-Verified-Actor");
    return actorId ? { actorId } : null;
  },
}));

const { __telemetryRouteInternals, handleTelemetryRoute } = await import("./telemetryRoutes.js");

const cors = { "Access-Control-Allow-Origin": "*" };
const buildHeaders = (base, extra = {}) => ({ ...base, ...extra });
const redactForWorkerLogs = (value) => value;

class TelemetryD1 {
  constructor() {
    this.telemetryEvents = [];
  }

  prepare(sql) {
    const db = this;
    return {
      bind(...params) {
        return {
          async run() {
            if (sql.includes("INSERT INTO telemetry_events")) {
              db.telemetryEvents.push({
                event_name: params[0],
                event_type: params[1],
                device_id: params[2],
                created_at: params[3],
                context_json: params[4] ?? null,
              });
              return { success: true };
            }
            throw new Error(`Unhandled telemetry test write: ${sql}`);
          },
        };
      },
    };
  }
}

function makeRateLimiterBinding() {
  const counts = new Map();
  return {
    binding: {
      idFromName(name) {
        return name;
      },
      get(id) {
        return {
          async fetch(input) {
            const request = input instanceof Request ? input : new Request(String(input));
            const url = new URL(request.url);
            const periodKey = url.searchParams.get("periodKey") || "";
            const key = `${id}:${periodKey}`;
            const currentCount = counts.get(key) || 0;
            if (url.searchParams.get("reserve") === "true") {
              const limit = Number(url.searchParams.get("limit"));
              if (!Number.isFinite(limit) || limit < 1 || currentCount >= limit) {
                return Response.json({ count: currentCount, allowed: false, reserved: false });
              }
              counts.set(key, currentCount + 1);
              return Response.json({ count: currentCount + 1, allowed: true, reserved: true });
            }
            if (url.searchParams.get("commit") === "true") {
              counts.set(key, currentCount + 1);
            }
            return Response.json({ count: counts.get(key) || 0 });
          },
        };
      },
    },
  };
}

// Every shipped client since the 2026-06-15 hardening sends build metadata;
// bodies without an explicit `telemetry` key get this realistic default.
const DEFAULT_CLIENT_TELEMETRY = {
  environment: "production",
  app_version: "2.1.0",
  build: "70",
  is_internal: false,
};

function withClientTelemetry(body) {
  if (body && typeof body === "object" && !Array.isArray(body) && !("telemetry" in body)) {
    return { telemetry: DEFAULT_CLIENT_TELEMETRY, ...body };
  }
  return body;
}

async function route(body, env = {}, headers = {}) {
  const request = new Request("https://api.test/api/v1/telemetry/funnel", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Device-ID": "device-1",
      "CF-Connecting-IP": "203.0.113.10",
      ...headers,
    },
    body: JSON.stringify(withClientTelemetry(body)),
  });
  return handleTelemetryRoute({
    request,
    url: new URL(request.url),
    env: {
      DB: new TelemetryD1(),
      ...env,
    },
    cors,
    buildHeaders,
    redactForWorkerLogs,
    workerLog: vi.fn(),
  });
}

async function routeErrorTelemetry(body, env = {}, headers = {}) {
  const request = new Request("https://api.test/api/v1/telemetry/errors", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Device-ID": "device-1",
      "CF-Connecting-IP": "203.0.113.10",
      ...headers,
    },
    body: JSON.stringify(body),
  });
  const workerLog = vi.fn();
  const response = await handleTelemetryRoute({
    request,
    url: new URL(request.url),
    env: {
      DB: new TelemetryD1(),
      ...env,
    },
    cors,
    buildHeaders,
    redactForWorkerLogs,
    workerLog,
  });
  return { response, workerLog };
}

async function routeWithCtx(body, env, ctx, headers = {}) {
  const request = new Request("https://api.test/api/v1/telemetry/funnel", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Device-ID": "device-1",
      "CF-Connecting-IP": "203.0.113.10",
      ...headers,
    },
    body: JSON.stringify(withClientTelemetry(body)),
  });
  return handleTelemetryRoute({
    request,
    url: new URL(request.url),
    env: { DB: new TelemetryD1(), ...env },
    ctx,
    cors,
    buildHeaders,
    redactForWorkerLogs,
    workerLog: vi.fn(),
  });
}

describe("telemetry routes", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("accepts the full no-commitment trial lifecycle", () => {
    for (const eventName of [
      "trial_offer_seen",
      "trial_started",
      "trial_value_notification",
      "trial_expired",
      "trial_converted",
    ]) {
      expect(__telemetryRouteInternals.ALLOWED_FUNNEL_EVENTS.has(eventName)).toBe(true);
    }
  });

  it("forwards a valid funnel event to Amplitude when AMPLITUDE_API_KEY is set", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status: 200 }));
    const tasks = [];
    const ctx = { waitUntil: (p) => tasks.push(p) };
    const response = await routeWithCtx({
      event: "trial_started",
      type: "funnel",
      telemetry: { environment: "production", app_version: "9.9.9-test", build: "999", is_internal: false },
    }, { AMPLITUDE_API_KEY: "k" }, ctx);
    expect(response.status).toBe(204);
    await Promise.all(tasks);
    expect(fetchSpy).toHaveBeenCalledWith("https://api2.amplitude.com/2/httpapi", expect.anything());
  });

  it("does not forward and still returns 204 when AMPLITUDE_API_KEY is unset", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const ctx = { waitUntil: vi.fn() };
    const response = await routeWithCtx({ event: "trial_started", type: "funnel" }, {}, ctx);
    expect(response.status).toBe(204);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("still returns 204 when the Amplitude forward fails", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("amplitude down"));
    const tasks = [];
    const ctx = { waitUntil: (p) => tasks.push(p) };
    const response = await routeWithCtx({
      event: "converted",
      type: "funnel",
      telemetry: { environment: "production", app_version: "9.9.9-test", build: "999", is_internal: false },
    }, { AMPLITUDE_API_KEY: "k" }, ctx);
    expect(response.status).toBe(204);
    await expect(Promise.all(tasks)).resolves.toBeDefined();
  });

  it("persists build metadata but does not forward internal or TestFlight events to prod Amplitude", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status: 200 }));
    const env = { DB: new TelemetryD1(), AMPLITUDE_API_KEY: "k" };
    const ctx = { waitUntil: vi.fn() };

    const response = await routeWithCtx({
      event: "app_opened",
      type: "funnel",
      telemetry: { environment: "testflight", app_version: "9.9.9-test", build: "999", is_internal: false },
    }, env, ctx);

    expect(response.status).toBe(204);
    expect(ctx.waitUntil).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(JSON.parse(env.DB.telemetryEvents[0].context_json)).toMatchObject({
      environment: "testflight",
      app_version: "9.9.9-test",
      build: "999",
      is_internal: true,
    });
  });

  it("persists only allowlisted telemetry event names", async () => {
    const env = { DB: new TelemetryD1() };

    const accepted = await route({
      event: "goals_updated",
      type: "funnel",
      context: { primaryIntent: "build_savings", intentCount: 1, coverage: "focused", source: "settings_direct" },
    }, env);
    expect(accepted.status).toBe(204);
    expect(env.DB.telemetryEvents).toHaveLength(1);
    expect(env.DB.telemetryEvents[0]).toMatchObject({
      event_name: "goals_updated",
      event_type: "funnel",
    });

    const interaction = await route({
      event: "notification_tapped",
      type: "funnel",
      context: { ruleId: "payday-ready" },
    }, env);
    expect(interaction.status).toBe(204);
    expect(env.DB.telemetryEvents).toHaveLength(2);
    expect(env.DB.telemetryEvents[1]).toMatchObject({
      event_name: "notification_tapped",
      event_type: "funnel",
    });
    expect(JSON.parse(env.DB.telemetryEvents[1].context_json)).toMatchObject({
      ruleId: "payday-ready",
      environment: "production",
      app_version: "2.1.0",
      build: "70",
      is_internal: false,
    });

    const potential = await route({
      event: "potential_opportunities_viewed",
      type: "funnel",
      context: {
        surface: "dashboard",
        sourceCountBucket: "2-3",
        sourceTypes: ["missed_rewards", "detected_subscription"],
        hasRealizedProof: false,
        tier: "free",
      },
    }, env);
    expect(potential.status).toBe(204);
    expect(env.DB.telemetryEvents).toHaveLength(3);
    expect(env.DB.telemetryEvents[2]).toMatchObject({
      event_name: "potential_opportunities_viewed",
      event_type: "funnel",
    });
    expect(JSON.parse(env.DB.telemetryEvents[2].context_json)).toMatchObject({
      sourceCountBucket: "2-3",
      sourceTypes: ["missed_rewards", "detected_subscription"],
      hasRealizedProof: false,
      tier: "free",
    });

    const rejected = await route({ event: "arbitrary_admin_event", type: "funnel" }, env);
    expect(rejected.status).toBe(400);
    expect(await rejected.json()).toEqual({ error: "invalid_telemetry_event" });
    expect(env.DB.telemetryEvents).toHaveLength(3);
  });

  it("rate limits repeated funnel telemetry from one device", async () => {
    const limiter = makeRateLimiterBinding();
    const env = {
      DB: new TelemetryD1(),
      RATE_LIMITER: limiter.binding,
      TELEMETRY_FUNNEL_DEVICE_LIMIT: "2",
      TELEMETRY_FUNNEL_IP_LIMIT: "20",
    };

    expect((await route({ event: "setup_started", type: "funnel" }, env)).status).toBe(204);
    expect((await route({ event: "setup_completed", type: "funnel" }, env)).status).toBe(204);
    const blocked = await route({ event: "paywall_view", type: "funnel" }, env);

    expect(blocked.status).toBe(429);
    expect(await blocked.json()).toEqual({ error: "rate_limited" });
    expect(env.DB.telemetryEvents.map((event) => event.event_name)).toEqual(["setup_started", "setup_completed"]);
  });

  it("rate limits funnel telemetry by IP when callers rotate device IDs", async () => {
    const limiter = makeRateLimiterBinding();
    const env = {
      DB: new TelemetryD1(),
      RATE_LIMITER: limiter.binding,
      TELEMETRY_FUNNEL_DEVICE_LIMIT: "20",
      TELEMETRY_FUNNEL_IP_LIMIT: "2",
    };

    expect((await route({ event: "setup_started", type: "funnel" }, env, { "X-Device-ID": "device-a" })).status).toBe(204);
    expect((await route({ event: "setup_completed", type: "funnel" }, env, { "X-Device-ID": "device-b" })).status).toBe(204);
    const blocked = await route({ event: "paywall_view", type: "funnel" }, env, { "X-Device-ID": "device-c" });

    expect(blocked.status).toBe(429);
    expect(env.DB.telemetryEvents).toHaveLength(2);
  });

  it("rate limits repeated client error telemetry before logging", async () => {
    const limiter = makeRateLimiterBinding();
    const env = {
      RATE_LIMITER: limiter.binding,
      TELEMETRY_FUNNEL_DEVICE_LIMIT: "1",
      TELEMETRY_FUNNEL_IP_LIMIT: "20",
    };

    const first = await routeErrorTelemetry({ component: "Ledger", message: "boom" }, env);
    const blocked = await routeErrorTelemetry({ component: "Ledger", message: "boom again" }, env);

    expect(first.response.status).toBe(204);
    expect(first.workerLog).toHaveBeenCalledTimes(1);
    expect(blocked.response.status).toBe(429);
    expect(await blocked.response.json()).toEqual({ error: "rate_limited" });
    expect(blocked.workerLog).not.toHaveBeenCalled();
  });

  it("drops gate-hit telemetry for the exact verified unlimited actor", async () => {
    const env = { DB: new TelemetryD1(), UNLIMITED_ACTOR_IDS: "actor_founder" };

    const response = await route({
      event: "free_gate_hit",
      type: "funnel",
      context: {
        gate: "history",
        tier: "free",
        priorRealAuditCountBucket: "4-7",
        qualifyingValueProof: false,
      },
    }, env, { "X-Test-Verified-Actor": "actor_founder" });

    expect(response.status).toBe(204);
    expect(env.DB.telemetryEvents).toHaveLength(0);
  });

  it("drops unlabeled ingest (no build metadata) with 204 and never persists it", async () => {
    const env = { DB: new TelemetryD1() };

    for (const telemetry of [undefined, null, {}, { environment: "", app_version: "  " }, "not-an-object"]) {
      const response = await route({ event: "app_opened", type: "funnel", telemetry }, env);
      expect(response.status).toBe(204);
    }

    expect(env.DB.telemetryEvents).toHaveLength(0);
  });

  it("keeps labeled ingest flowing when either environment or app_version is present", async () => {
    const env = { DB: new TelemetryD1() };

    const environmentOnly = await route(
      { event: "app_opened", type: "funnel", telemetry: { environment: "production" } },
      env
    );
    const versionOnly = await route(
      { event: "setup_started", type: "funnel", telemetry: { app_version: "2.0.8" } },
      env
    );

    expect(environmentOnly.status).toBe(204);
    expect(versionOnly.status).toBe(204);
    expect(env.DB.telemetryEvents).toHaveLength(2);
  });

  it("accepts the win-back coverage milestone and keeps its permission boolean", async () => {
    const env = { DB: new TelemetryD1() };

    const response = await route({
      event: "winback_scheduled",
      type: "funnel",
      context: { permissionGranted: false },
    }, env);

    expect(response.status).toBe(204);
    expect(env.DB.telemetryEvents).toHaveLength(1);
    expect(env.DB.telemetryEvents[0].event_name).toBe("winback_scheduled");
    expect(JSON.parse(env.DB.telemetryEvents[0].context_json).permissionGranted).toBe(false);
  });

  it("accepts the first qualifying proof milestone and keeps its coarse timing bucket", async () => {
    const env = { DB: new TelemetryD1() };

    const response = await route({
      event: "first_qualifying_proof",
      type: "funnel",
      context: { daysSinceFirstOpenBucket: "4-7" },
    }, env);

    expect(response.status).toBe(204);
    expect(env.DB.telemetryEvents).toHaveLength(1);
    expect(env.DB.telemetryEvents[0].event_name).toBe("first_qualifying_proof");
    const context = JSON.parse(env.DB.telemetryEvents[0].context_json);
    expect(context.daysSinceFirstOpenBucket).toBe("4-7");
  });

  it("drops the first reward-offer milestone for the exact verified unlimited actor", async () => {
    const env = { DB: new TelemetryD1(), UNLIMITED_ACTOR_IDS: "actor_founder" };

    const response = await route({
      event: "first_reward_offer_created",
      type: "funnel",
      context: {
        source: "manual",
        cohort: "stage2_treatment",
        experimentArm: "treatment",
      },
    }, env, { "X-Test-Verified-Actor": "actor_founder" });

    expect(response.status).toBe(204);
    expect(env.DB.telemetryEvents).toHaveLength(0);
  });

  it("keeps gate telemetry for non-listed, partial-match, unauthenticated, and blank-list actors", async () => {
    const cases = [
      { allowlist: "actor_founder", actorId: "actor_other" },
      { allowlist: "actor_founder", actorId: "actor_founder_suffix" },
      { allowlist: "actor_founder", actorId: null },
      { allowlist: "", actorId: "actor_founder" },
      { allowlist: ",,,", actorId: "actor_founder" },
    ];

    for (const testCase of cases) {
      const env = { DB: new TelemetryD1(), UNLIMITED_ACTOR_IDS: testCase.allowlist };
      const headers = testCase.actorId ? { "X-Test-Verified-Actor": testCase.actorId } : {};

      const response = await route({
        event: "free_gate_hit",
        type: "funnel",
        context: {
          gate: "history",
          tier: "free",
          priorRealAuditCountBucket: "4-7",
          qualifyingValueProof: false,
        },
      }, env, headers);

      expect(response.status).toBe(204);
      expect(env.DB.telemetryEvents).toHaveLength(1);
      expect(env.DB.telemetryEvents[0].event_name).toBe("free_gate_hit");
    }
  });

});
