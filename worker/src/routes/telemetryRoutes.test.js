import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CLIENT_INGEST_FUNNEL_EVENT_NAMES,
  CLIENT_SUPPORT_EVENT_NAMES,
} from "../../../shared/funnelEventContract.js";
vi.mock("../lib/identitySession.js", () => ({
  resolveAuthenticatedActor: async (request) => {
    const actorId = request.headers.get("X-Test-Verified-Actor");
    return actorId ? { actorId } : null;
  },
}));

const { __telemetryRouteInternals, handleTelemetryRoute, loadTelemetrySummary } = await import("./telemetryRoutes.js");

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

function telemetrySummaryDb(rows) {
  return {
    prepare: () => ({
      bind: () => ({ all: async () => ({ results: rows }) }),
    }),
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

async function routeRaw(body, { path = "/api/v1/telemetry/funnel", env = {}, headers = {} } = {}) {
  const request = new Request(`https://api.test${path}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Device-ID": "device-1",
      "CF-Connecting-IP": "203.0.113.10",
      ...headers,
    },
    body,
  });
  const workerLog = vi.fn();
  const response = await handleTelemetryRoute({
    request,
    url: new URL(request.url),
    env: { DB: new TelemetryD1(), ...env },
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
      "trial_offer_deferred",
      "trial_started",
      "trial_value_notification",
      "trial_expired",
      "trial_converted",
    ]) {
      expect(__telemetryRouteInternals.ALLOWED_FUNNEL_EVENTS.has(eventName)).toBe(true);
    }
  });

  it("derives client ingest allowlists exactly from the shared contract", () => {
    expect([...__telemetryRouteInternals.ALLOWED_FUNNEL_EVENTS].sort()).toEqual(
      [...CLIENT_INGEST_FUNNEL_EVENT_NAMES].sort()
    );
    expect([...__telemetryRouteInternals.ALLOWED_SUPPORT_EVENTS].sort()).toEqual(
      [...CLIENT_SUPPORT_EVENT_NAMES].sort()
    );
  });

  it("accepts and persists setup, plan, and trial-offer interaction events", async () => {
    const env = { DB: new TelemetryD1() };
    const expectedEvents = [
      "setup_module_completed",
      "setup_plan_preview_shown",
      "setup_personal_value_shown",
      "setup_plan_committed",
      "plan_card_viewed",
      "plan_card_cta_tapped",
      "trial_offer_seen",
      "trial_offer_deferred",
    ];

    for (const event of expectedEvents) {
      const response = await route({
        event,
        type: "funnel",
        context: {
          source: "onboarding",
          module: "debts",
          action: "run_audit",
          primaryIntent: "escape_debt",
          selectedAction: "escape_debt",
          personalValueReady: true,
        },
      }, env);
      expect(response.status).toBe(204);
    }

    expect(env.DB.telemetryEvents.map((entry) => entry.event_name)).toEqual(expectedEvents);
  });

  it("rejects Worker-only events from the public client-ingest route", async () => {
    for (const event of ["chat_sent", "audit_run", "subscription_renewed", "paywall_view"]) {
      const response = await route({ event, type: "funnel" });
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ error: "invalid_telemetry_event" });
    }
  });

  it("keeps only allowlisted privacy-safe exposure context on the Worker boundary", async () => {
    const env = { DB: new TelemetryD1() };
    const response = await route({
      event: "paywall_viewed",
      type: "funnel",
      context: {
        exposureId: "exp_checkout-1234",
        effectiveLayout: "proof_led",
        requestedVariant: "proof_led",
        experimentArm: "treatment",
        configVersion: "paywall-v3",
        pricingState: "loaded",
        trialEligible: true,
        plan: "yearly",
        selectedAction: "escape_debt",
        personalValueReady: true,
        amountCents: 11999,
        merchantName: "Sensitive Merchant",
        raw: { balance: 9000 },
      },
    }, env);

    expect(response.status).toBe(204);
    const context = JSON.parse(env.DB.telemetryEvents[0].context_json);
    expect(context).toMatchObject({
      exposureId: "exp_checkout-1234",
      effectiveLayout: "proof_led",
      requestedVariant: "proof_led",
      experimentArm: "treatment",
      configVersion: "paywall-v3",
      pricingState: "loaded",
      trialEligible: true,
      plan: "yearly",
      selectedAction: "escape_debt",
      personalValueReady: true,
    });
    expect(context).not.toHaveProperty("amountCents");
    expect(context).not.toHaveProperty("merchantName");
    expect(context).not.toHaveProperty("raw");
  });

  it("returns 400 for malformed JSON and non-object telemetry payloads", async () => {
    const malformed = await routeRaw('{"event":');
    expect(malformed.response.status).toBe(400);
    await expect(malformed.response.json()).resolves.toEqual({ error: "invalid_json" });

    const nonObject = await routeRaw("null");
    expect(nonObject.response.status).toBe(400);
    await expect(nonObject.response.json()).resolves.toEqual({ error: "invalid_telemetry_payload" });

    const malformedError = await routeRaw("[1,2,3]", { path: "/api/v1/telemetry/errors" });
    expect(malformedError.response.status).toBe(400);
    await expect(malformedError.response.json()).resolves.toEqual({ error: "invalid_telemetry_payload" });
    expect(malformedError.workerLog).not.toHaveBeenCalled();
  });

  it("returns 503 when D1 cannot persist a valid event", async () => {
    const failingDb = {
      prepare: () => ({
        bind: () => ({
          run: async () => {
            throw new Error("D1 unavailable");
          },
        }),
      }),
    };

    const response = await route({ event: "setup_started", type: "funnel" }, { DB: failingDb });

    expect(response.status).toBe(503);
    expect(response.headers.get("Retry-After")).toBe("60");
    await expect(response.json()).resolves.toEqual({ error: "telemetry_unavailable" });
  });

  it("returns 503 when telemetry storage is not configured or reports an unsuccessful insert", async () => {
    const missingDb = await route({ event: "setup_started", type: "funnel" }, { DB: null });
    expect(missingDb.status).toBe(503);

    const unsuccessfulDb = {
      prepare: () => ({
        bind: () => ({ run: async () => ({ success: false }) }),
      }),
    };
    const unsuccessful = await route({ event: "setup_started", type: "funnel" }, { DB: unsuccessfulDb });
    expect(unsuccessful.status).toBe(503);
  });

  it("requires value-before-trial events to occur in order", async () => {
    const exposureId = "exp_ordered-path-1";
    const summary = await loadTelemetrySummary(telemetrySummaryDb([
      {
        event_name: "trial_offer_seen",
        event_type: "funnel",
        device_id: "device-1",
        created_at: "2026-07-17T12:00:00.000Z",
        context_json: JSON.stringify({ exposureId }),
      },
      {
        event_name: "setup_personal_value_shown",
        event_type: "funnel",
        device_id: "device-1",
        created_at: "2026-07-17T12:01:00.000Z",
        context_json: JSON.stringify({ exposureId }),
      },
      {
        event_name: "setup_plan_committed",
        event_type: "funnel",
        device_id: "device-1",
        created_at: "2026-07-17T12:01:30.000Z",
        context_json: JSON.stringify({ exposureId }),
      },
      {
        event_name: "trial_started",
        event_type: "funnel",
        device_id: "device-1",
        created_at: "2026-07-17T12:02:00.000Z",
        context_json: JSON.stringify({ exposureId }),
      },
    ]));

    const path = summary.progressionPaths.find((entry) => entry.id === "value_before_trial");
    expect(path.subjectBasis).toBe("exposure_or_legacy_device");
    expect(path.stages[1]).toMatchObject({
      event: "setup_plan_committed",
      previousDevices: 1,
      retainedFromPrevious: 1,
      rateFromPrevious: 1,
      rateFromStart: 1,
    });
    expect(path.stages[2]).toMatchObject({
      event: "trial_offer_seen",
      previousDevices: 1,
      retainedFromPrevious: 0,
      rateFromPrevious: 0,
      rateFromStart: 0,
    });
    expect(path.stages[3]).toMatchObject({
      event: "trial_started",
      retainedFromPrevious: 1,
      rateFromStart: 0,
    });
  });

  it("does not join value-before-trial stages across different exposure IDs", async () => {
    const summary = await loadTelemetrySummary(telemetrySummaryDb([
      {
        event_name: "setup_personal_value_shown",
        event_type: "funnel",
        device_id: "device-1",
        created_at: "2026-07-17T12:00:00.000Z",
        context_json: JSON.stringify({ exposureId: "exp_first-path-1" }),
      },
      {
        event_name: "setup_plan_committed",
        event_type: "funnel",
        device_id: "device-1",
        created_at: "2026-07-17T12:00:30.000Z",
        context_json: JSON.stringify({ exposureId: "exp_first-path-1" }),
      },
      {
        event_name: "trial_offer_seen",
        event_type: "funnel",
        device_id: "device-1",
        created_at: "2026-07-17T12:01:00.000Z",
        context_json: JSON.stringify({ exposureId: "exp_second-path-2" }),
      },
      {
        event_name: "trial_started",
        event_type: "funnel",
        device_id: "device-1",
        created_at: "2026-07-17T12:02:00.000Z",
        context_json: JSON.stringify({ exposureId: "exp_second-path-2" }),
      },
    ]));

    const path = summary.progressionPaths.find((entry) => entry.id === "value_before_trial");
    expect(path.stages[1]).toMatchObject({ retainedFromPrevious: 1, rateFromStart: 1 });
    expect(path.stages[2]).toMatchObject({ retainedFromPrevious: 0, rateFromStart: 0 });
    expect(path.stages[3]).toMatchObject({ retainedFromPrevious: 1, rateFromStart: 0 });
  });

  it("retains ordered same-exposure events and legacy same-device events", async () => {
    const summary = await loadTelemetrySummary(telemetrySummaryDb([
      ...["setup_personal_value_shown", "setup_plan_committed", "trial_offer_seen", "trial_started"].map((event_name, index) => ({
        event_name,
        event_type: "funnel",
        device_id: "device-exposure",
        created_at: `2026-07-17T12:0${index}:00.000Z`,
        context_json: JSON.stringify({ exposureId: "exp_same-path-123" }),
      })),
      ...["setup_personal_value_shown", "setup_plan_committed", "trial_offer_seen", "trial_started"].map((event_name, index) => ({
        event_name,
        event_type: "funnel",
        device_id: "device-legacy",
        created_at: `2026-07-17T13:0${index}:00.000Z`,
        context_json: null,
      })),
    ]));

    const path = summary.progressionPaths.find((entry) => entry.id === "value_before_trial");
    expect(path.stages[1]).toMatchObject({ retainedFromPrevious: 2, rateFromPrevious: 1, rateFromStart: 1 });
    expect(path.stages[2]).toMatchObject({ retainedFromPrevious: 2, rateFromPrevious: 1, rateFromStart: 1 });
    expect(path.stages[3]).toMatchObject({ retainedFromPrevious: 2, rateFromPrevious: 1, rateFromStart: 1 });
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


});
