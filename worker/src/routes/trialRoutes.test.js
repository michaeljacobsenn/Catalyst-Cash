import { describe, expect, it, vi } from "vitest";
import { handleTrialRoute } from "./trialRoutes.js";

const ACTOR = {
  actorId: "actor-1",
  revenueCatAppUserId: "rc-user-1",
  activeDeviceKeyFingerprint: "device-key-1",
};

class TrialD1 {
  constructor() {
    this.rows = [];
  }

  prepare(sql) {
    const db = this;
    return {
      bind(...params) {
        return {
          async first() {
            if (!sql.includes("FROM trial_grants")) throw new Error(`Unhandled SELECT: ${sql}`);
            const [actorId, appUserId, fingerprint] = params;
            return db.rows.find((row) =>
              row.actor_id === actorId ||
              row.revenuecat_app_user_id === appUserId ||
              row.device_key_fingerprint === fingerprint
            ) || null;
          },
          async run() {
            if (sql.includes("INSERT OR IGNORE INTO trial_grants")) {
              const [actorId, appUserId, fingerprint, requestedAt, expiresAt] = params;
              if (db.rows.some((row) =>
                row.actor_id === actorId ||
                row.revenuecat_app_user_id === appUserId ||
                row.device_key_fingerprint === fingerprint
              )) return { meta: { changes: 0 } };
              db.rows.push({
                actor_id: actorId,
                revenuecat_app_user_id: appUserId,
                device_key_fingerprint: fingerprint,
                status: "granting",
                requested_at: requestedAt,
                expires_at: expiresAt,
              });
              return { meta: { changes: 1 } };
            }
            if (sql.includes("UPDATE trial_grants")) {
              const [grantedAt, expiresAt, actorId] = params;
              const row = db.rows.find((entry) => entry.actor_id === actorId && entry.status === "granting");
              if (!row) return { meta: { changes: 0 } };
              Object.assign(row, { status: "granted", granted_at: grantedAt, expires_at: expiresAt });
              return { meta: { changes: 1 } };
            }
            if (sql.includes("DELETE FROM trial_grants")) {
              const before = db.rows.length;
              db.rows = db.rows.filter((entry) => !(entry.actor_id === params[0] && entry.status === "granting"));
              return { meta: { changes: before - db.rows.length } };
            }
            throw new Error(`Unhandled write: ${sql}`);
          },
        };
      },
    };
  }
}

function request(action = "start") {
  return new Request("https://api.catalystcash.app/api/trial/start", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action }),
  });
}

function buildHeaders(cors, extra = {}) {
  return { ...cors, ...extra };
}

function route({ db = new TrialD1(), actor = ACTOR, fetchWithTimeout, action = "start", env = {} } = {}) {
  return handleTrialRoute({
    request: request(action),
    url: new URL("https://api.catalystcash.app/api/trial/start"),
    env: { DB: db, RC_API_KEY: "configured", ...env },
    cors: { "Access-Control-Allow-Origin": "*" },
    buildHeaders,
    fetchWithTimeout,
    resolveActor: vi.fn().mockResolvedValue(actor),
    now: () => new Date("2026-07-09T12:00:00.000Z"),
  });
}

function revenueCatFetch({ hadPro = false } = {}) {
  return vi.fn(async (_url, options) => {
    if (options.method === "GET") {
      return new Response(JSON.stringify({
        subscriber: { entitlements: hadPro ? { "Catalyst Cash Pro": { expires_date: "2026-01-01" } } : {} },
      }), { status: 200 });
    }
    return new Response(JSON.stringify({}), { status: 200 });
  });
}

describe("trial route", () => {
  it("grants exactly one weekly promotional entitlement without accepting client identity", async () => {
    const db = new TrialD1();
    const fetchWithTimeout = revenueCatFetch();
    const response = await route({ db, fetchWithTimeout });

    expect(response.status).toBe(201);
    await expect(response.json()).resolves.toMatchObject({
      ok: true,
      started: true,
      trialEndsAt: "2026-07-16T12:00:00.000Z",
    });
    expect(fetchWithTimeout).toHaveBeenLastCalledWith(
      expect.stringContaining("/subscribers/rc-user-1/entitlements/Catalyst%20Cash%20Pro/promotional"),
      expect.objectContaining({ method: "POST", body: JSON.stringify({ duration: "weekly" }) }),
      8_000
    );
    expect(db.rows[0]).toMatchObject({ status: "granted", actor_id: "actor-1" });
  });

  it("refuses a second grant for the same app user or device before calling RevenueCat", async () => {
    const db = new TrialD1();
    db.rows.push({
      actor_id: "other-actor",
      revenuecat_app_user_id: "other-user",
      device_key_fingerprint: ACTOR.activeDeviceKeyFingerprint,
      status: "granted",
      expires_at: "2026-07-16T12:00:00.000Z",
    });
    const fetchWithTimeout = revenueCatFetch();
    const response = await route({ db, fetchWithTimeout });

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({ eligible: false, reason: "already_claimed" });
    expect(fetchWithTimeout).not.toHaveBeenCalled();
  });

  it("reports fresh-user eligibility without creating a grant", async () => {
    const db = new TrialD1();
    const response = await route({ db, action: "status", fetchWithTimeout: revenueCatFetch() });

    await expect(response.json()).resolves.toEqual({ ok: true, eligible: true });
    expect(db.rows).toHaveLength(0);
  });

  it("refuses users with prior Pro entitlement history", async () => {
    const response = await route({ fetchWithTimeout: revenueCatFetch({ hadPro: true }) });

    await expect(response.json()).resolves.toMatchObject({ eligible: false, reason: "existing_pro_history" });
  });

  it("requires a server-verified app user and device-key binding", async () => {
    const response = await route({ actor: null, fetchWithTimeout: revenueCatFetch() });

    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toEqual({ error: "Invalid or missing identity session" });
  });

  it("rate-limits authenticated status lookups before calling RevenueCat", async () => {
    const fetchWithTimeout = revenueCatFetch();
    const limiterStub = { fetch: vi.fn(async () => new Response(JSON.stringify({ count: 30 }))) };
    const response = await route({
      action: "status",
      fetchWithTimeout,
      env: {
        RATE_LIMITER: {
          idFromName: vi.fn((key) => key),
          get: vi.fn(() => limiterStub),
        },
      },
    });

    expect(response.status).toBe(429);
    expect(fetchWithTimeout).not.toHaveBeenCalled();
  });
});
