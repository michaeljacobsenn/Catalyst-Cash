import { afterEach, describe, expect, it, vi } from "vitest";
import { handleRevenueCatWebhookRoute, revenueCatWebhookTestInternals } from "./revenueCatWebhookRoutes.js";

function webhookRequest(body, headers = {}) {
  return new Request("https://api.catalystcash.app/revenuecat/webhook", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...headers,
    },
    body: JSON.stringify(body),
  });
}

class RevenueCatWebhookD1 {
  constructor() {
    this.webhookEvents = new Map();
    this.telemetryEvents = [];
    this.offerCodes = [];
    this.rewards = [];
  }

  prepare(sql) {
    const db = this;
    return {
      bind(...params) {
        return {
          async first() {
            if (sql.includes("FROM referral_offer_codes")) {
              if (sql.includes("UPPER(code) = UPPER(?)")) {
                const [plan, code, appUserId] = params;
                return db.offerCodes.find((entry) =>
                  entry.status === "issued" &&
                  entry.plan === plan &&
                  entry.code.toUpperCase() === String(code).toUpperCase() &&
                  entry.issued_to_rc_app_user_id === appUserId
                ) || null;
              }
              const [plan, appUserId] = params;
              return db.offerCodes
                .filter((entry) =>
                  entry.status === "issued" &&
                  entry.plan === plan &&
                  entry.issued_to_rc_app_user_id === appUserId
                )
                .sort((a, b) => a.id - b.id)[0] || null;
            }
            throw new Error(`Unhandled RevenueCat webhook test SELECT: ${sql}`);
          },
          async run() {
            if (sql.includes("INSERT OR IGNORE INTO revenuecat_webhook_events")) {
              const [eventId, eventType, telemetryEventName, telemetryEventType] = params;
              if (db.webhookEvents.has(eventId)) return { success: true, meta: { changes: 0 } };
              db.webhookEvents.set(eventId, {
                event_id: eventId,
                event_type: eventType,
                telemetry_event_name: telemetryEventName,
                telemetry_event_type: telemetryEventType,
              });
              return { success: true, meta: { changes: 1 } };
            }
            if (sql.includes("DELETE FROM revenuecat_webhook_events")) {
              db.webhookEvents.delete(params[0]);
              return { success: true, meta: { changes: 1 } };
            }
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
            if (sql.includes("UPDATE referral_offer_codes SET status = 'redeemed'")) {
              const [id] = params;
              const offerCode = db.offerCodes.find((entry) => entry.id === id && entry.status === "issued");
              if (!offerCode) return { success: true, meta: { changes: 0 } };
              offerCode.status = "redeemed";
              offerCode.redeemed_at = new Date().toISOString();
              return { success: true, meta: { changes: 1 } };
            }
            if (sql.includes("UPDATE referral_rewards")) {
              const [redemptionId, appUserId] = params;
              let changes = 0;
              db.rewards = db.rewards.map((entry) => {
                if (
                  entry.redemption_id === redemptionId &&
                  entry.beneficiary_revenuecat_app_user_id === appUserId &&
                  entry.status === "code_issued"
                ) {
                  changes += 1;
                  return { ...entry, status: "granted", granted_at: entry.granted_at || new Date().toISOString() };
                }
                return entry;
              });
              return { success: true, meta: { changes } };
            }
            throw new Error(`Unhandled RevenueCat webhook test SQL: ${sql}`);
          },
        };
      },
    };
  }
}

async function flushTasks(tasks) {
  await Promise.all(tasks);
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("RevenueCat subscription Discord webhook route", () => {
  it("rejects requests without the configured webhook auth token", async () => {
    const response = await handleRevenueCatWebhookRoute({
      request: webhookRequest({ event: { type: "INITIAL_PURCHASE" } }),
      url: new URL("https://api.catalystcash.app/revenuecat/webhook"),
      env: {
        REVENUECAT_WEBHOOK_AUTH_TOKEN: "secret",
        DISCORD_SUBSCRIPTION_WEBHOOK_URL: "https://discord.test/webhook",
      },
    });

    expect(response.status).toBe(401);
  });

  it("ignores non-subscription RevenueCat events", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const response = await handleRevenueCatWebhookRoute({
      request: webhookRequest(
        { event: { type: "TRANSFER", product_id: "com.catalystcash.pro.monthly.v2" } },
        { Authorization: "Bearer secret" }
      ),
      url: new URL("https://api.catalystcash.app/revenuecat/webhook"),
      env: {
        REVENUECAT_WEBHOOK_AUTH_TOKEN: "secret",
        DISCORD_SUBSCRIPTION_WEBHOOK_URL: "https://discord.test/webhook",
      },
    });

    await expect(response.json()).resolves.toEqual({ ok: true, ignored: true, eventType: "TRANSFER" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects invalid JSON payloads before posting alerts", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const response = await handleRevenueCatWebhookRoute({
      request: new Request("https://api.catalystcash.app/revenuecat/webhook", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer secret",
        },
        body: "{not-json",
      }),
      url: new URL("https://api.catalystcash.app/revenuecat/webhook"),
      env: {
        REVENUECAT_WEBHOOK_AUTH_TOKEN: "secret",
        DISCORD_SUBSCRIPTION_WEBHOOK_URL: "https://discord.test/webhook",
      },
    });

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: "invalid_json" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("accepts RevenueCat raw authorization header values", async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, status: 204 }));
    vi.stubGlobal("fetch", fetchMock);

    const response = await handleRevenueCatWebhookRoute({
      request: webhookRequest(
        { event: { type: "INITIAL_PURCHASE", product_id: "com.catalystcash.pro.monthly.v2" } },
        { Authorization: "secret" }
      ),
      url: new URL("https://api.catalystcash.app/revenuecat/webhook"),
      env: {
        REVENUECAT_WEBHOOK_AUTH_TOKEN: "secret",
        DISCORD_SUBSCRIPTION_WEBHOOK_URL: "https://discord.test/webhook",
      },
    });

    expect(response.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("posts sanitized subscription purchase alerts to Discord", async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, status: 204 }));
    vi.stubGlobal("fetch", fetchMock);

    const response = await handleRevenueCatWebhookRoute({
      request: webhookRequest(
        {
          event: {
            type: "INITIAL_PURCHASE",
            product_id: "com.catalystcash.pro.annual.v2",
            app_user_id: "customer_rc_user_123",
            environment: "PRODUCTION",
            store: "APP_STORE",
            price_in_purchased_currency: 119.99,
            currency: "USD",
            purchased_at_ms: 1780000000000,
            expiration_at_ms: 1811536000000,
          },
        },
        { Authorization: "Bearer secret" }
      ),
      url: new URL("https://api.catalystcash.app/revenuecat/webhook"),
      env: {
        REVENUECAT_WEBHOOK_AUTH_TOKEN: "secret",
        DISCORD_SUBSCRIPTION_WEBHOOK_URL: "https://discord.test/webhook",
      },
    });

    await expect(response.json()).resolves.toEqual({ ok: true, eventType: "INITIAL_PURCHASE" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://discord.test/webhook");
    const payload = JSON.parse(init.body);
    expect(payload.username).toBe("Catalyst Cash Revenue");
    expect(payload.embeds[0]).toMatchObject({
      title: "New subscription",
      description: "RevenueCat event: INITIAL_PURCHASE",
      color: 0x2ECC71,
    });
    expect(payload.embeds[0].fields).toEqual(expect.arrayContaining([
      { name: "Plan", value: "annual", inline: true },
      { name: "Product", value: "com.catalystcash.pro.annual.v2", inline: true },
      { name: "Environment", value: "PRODUCTION", inline: true },
      { name: "Store", value: "APP_STORE", inline: true },
      { name: "Price", value: "USD 119.99", inline: true },
    ]));
    expect(JSON.stringify(payload)).not.toContain("customer_rc_user_123");
    expect(JSON.stringify(payload)).toContain("hash:");
  });

  it("accepts repeated RevenueCat event deliveries without mutating entitlement state", async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, status: 204 }));
    vi.stubGlobal("fetch", fetchMock);
    const requestBody = {
      event: {
        type: "RENEWAL",
        id: "event-repeat-1",
        product_id: "com.catalystcash.pro.monthly.v2",
        app_user_id: "customer-repeat",
        environment: "PRODUCTION",
        store: "APP_STORE",
      },
    };

    for (let index = 0; index < 2; index += 1) {
      const response = await handleRevenueCatWebhookRoute({
        request: webhookRequest(requestBody, { Authorization: "Bearer secret" }),
        url: new URL("https://api.catalystcash.app/revenuecat/webhook"),
        env: {
          REVENUECAT_WEBHOOK_AUTH_TOKEN: "secret",
          DISCORD_SUBSCRIPTION_WEBHOOK_URL: "https://discord.test/webhook",
        },
      });
      expect(response.status).toBe(200);
      await expect(response.json()).resolves.toEqual({ ok: true, eventType: "RENEWAL" });
    }

    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("emits churn telemetry for expiration events and forwards once", async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, status: 204 }));
    vi.stubGlobal("fetch", fetchMock);
    const db = new RevenueCatWebhookD1();
    const tasks = [];
    const response = await handleRevenueCatWebhookRoute({
      request: webhookRequest(
        {
          event: {
            type: "EXPIRATION",
            id: "event-expire-1",
            product_id: "com.catalystcash.pro.monthly.v2",
            app_user_id: "customer-expire",
            environment: "PRODUCTION",
            store: "APP_STORE",
            period_type: "TRIAL",
            event_timestamp_ms: 1780000000000,
            expiration_at_ms: 1780000000000,
          },
        },
        { Authorization: "Bearer secret" }
      ),
      url: new URL("https://api.catalystcash.app/revenuecat/webhook"),
      env: {
        DB: db,
        AMPLITUDE_API_KEY: "amplitude-key",
        REVENUECAT_WEBHOOK_AUTH_TOKEN: "secret",
        DISCORD_SUBSCRIPTION_WEBHOOK_URL: "https://discord.test/webhook",
      },
      ctx: { waitUntil: (task) => tasks.push(task) },
    });

    expect(response.status).toBe(200);
    await flushTasks(tasks);
    expect(db.telemetryEvents).toHaveLength(1);
    expect(db.telemetryEvents[0]).toMatchObject({
      event_name: "churned",
      event_type: "funnel",
    });
    expect(JSON.parse(db.telemetryEvents[0].context_json)).toMatchObject({
      revenuecatEventType: "EXPIRATION",
      productPlan: "monthly",
      periodType: "TRIAL",
      expirationState: "now_or_past",
    });
    const amplitudeCalls = fetchMock.mock.calls.filter(([url]) => url === "https://api2.amplitude.com/2/httpapi");
    expect(amplitudeCalls).toHaveLength(1);
    const amplitudeBody = JSON.parse(amplitudeCalls[0][1].body);
    expect(amplitudeBody.events[0]).toMatchObject({
      event_type: "churned",
      insert_id: "revenuecat:event-expire-1:churned",
    });
  });

  it("emits renewal telemetry and dedupes duplicate deliveries with D1", async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, status: 204 }));
    vi.stubGlobal("fetch", fetchMock);
    const db = new RevenueCatWebhookD1();
    const requestBody = {
      event: {
        type: "RENEWAL",
        id: "event-renew-1",
        product_id: "com.catalystcash.pro.annual.v2",
        app_user_id: "customer-renew",
        environment: "PRODUCTION",
        store: "APP_STORE",
        event_timestamp_ms: 1780000000000,
      },
    };

    for (let index = 0; index < 2; index += 1) {
      const tasks = [];
      const response = await handleRevenueCatWebhookRoute({
        request: webhookRequest(requestBody, { Authorization: "Bearer secret" }),
        url: new URL("https://api.catalystcash.app/revenuecat/webhook"),
        env: {
          DB: db,
          AMPLITUDE_API_KEY: "amplitude-key",
          REVENUECAT_WEBHOOK_AUTH_TOKEN: "secret",
          DISCORD_SUBSCRIPTION_WEBHOOK_URL: "https://discord.test/webhook",
        },
        ctx: { waitUntil: (task) => tasks.push(task) },
      });
      expect(response.status).toBe(200);
      await flushTasks(tasks);
    }

    expect(db.telemetryEvents.map((event) => event.event_name)).toEqual(["subscription_renewed"]);
    const amplitudeCalls = fetchMock.mock.calls.filter(([url]) => url === "https://api2.amplitude.com/2/httpapi");
    expect(amplitudeCalls).toHaveLength(1);
    const discordCalls = fetchMock.mock.calls.filter(([url]) => url === "https://discord.test/webhook");
    expect(discordCalls).toHaveLength(1);
  });

  it("uses identical Amplitude insert_id for repeated no-DB deliveries", async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, status: 204 }));
    vi.stubGlobal("fetch", fetchMock);
    const requestBody = {
      event: {
        type: "RENEWAL",
        id: "event-no-db-1",
        product_id: "com.catalystcash.pro.monthly.v2",
        app_user_id: "customer-no-db",
        environment: "PRODUCTION",
        store: "APP_STORE",
        event_timestamp_ms: 1780000000000,
      },
    };

    for (let index = 0; index < 2; index += 1) {
      const tasks = [];
      const response = await handleRevenueCatWebhookRoute({
        request: webhookRequest(requestBody, { Authorization: "Bearer secret" }),
        url: new URL("https://api.catalystcash.app/revenuecat/webhook"),
        env: {
          AMPLITUDE_API_KEY: "amplitude-key",
          REVENUECAT_WEBHOOK_AUTH_TOKEN: "secret",
        },
        ctx: { waitUntil: (task) => tasks.push(task) },
      });
      expect(response.status).toBe(200);
      await flushTasks(tasks);
    }

    const amplitudeInsertIds = fetchMock.mock.calls
      .filter(([url]) => url === "https://api2.amplitude.com/2/httpapi")
      .map(([, init]) => JSON.parse(init.body).events[0].insert_id);
    expect(amplitudeInsertIds).toEqual([
      "revenuecat:event-no-db-1:subscription_renewed",
      "revenuecat:event-no-db-1:subscription_renewed",
    ]);
  });

  it("emits cancel_scheduled support telemetry for future-dated cancellations", async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, status: 204 }));
    vi.stubGlobal("fetch", fetchMock);
    const db = new RevenueCatWebhookD1();
    const tasks = [];
    const response = await handleRevenueCatWebhookRoute({
      request: webhookRequest(
        {
          event: {
            type: "CANCELLATION",
            id: "event-cancel-future",
            product_id: "com.catalystcash.pro.monthly.v2",
            app_user_id: "customer-cancel-future",
            environment: "PRODUCTION",
            store: "APP_STORE",
            cancel_reason: "UNSUBSCRIBE",
            event_timestamp_ms: 1780000000000,
            expiration_at_ms: 1811536000000,
          },
        },
        { Authorization: "Bearer secret" }
      ),
      url: new URL("https://api.catalystcash.app/revenuecat/webhook"),
      env: {
        DB: db,
        AMPLITUDE_API_KEY: "amplitude-key",
        REVENUECAT_WEBHOOK_AUTH_TOKEN: "secret",
        DISCORD_SUBSCRIPTION_WEBHOOK_URL: "https://discord.test/webhook",
      },
      ctx: { waitUntil: (task) => tasks.push(task) },
    });

    expect(response.status).toBe(200);
    await flushTasks(tasks);
    expect(db.telemetryEvents[0]).toMatchObject({
      event_name: "cancel_scheduled",
      event_type: "support",
    });
    expect(JSON.parse(db.telemetryEvents[0].context_json)).toMatchObject({
      cancelReason: "UNSUBSCRIBE",
      expirationState: "future",
    });
  });

  it("emits billing_issue support telemetry", async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, status: 204 }));
    vi.stubGlobal("fetch", fetchMock);
    const db = new RevenueCatWebhookD1();
    const tasks = [];
    const response = await handleRevenueCatWebhookRoute({
      request: webhookRequest(
        {
          event: {
            type: "BILLING_ISSUE",
            id: "event-billing-1",
            product_id: "com.catalystcash.pro.monthly.v2",
            app_user_id: "customer-billing",
            environment: "PRODUCTION",
            store: "APP_STORE",
            event_timestamp_ms: 1780000000000,
          },
        },
        { Authorization: "Bearer secret" }
      ),
      url: new URL("https://api.catalystcash.app/revenuecat/webhook"),
      env: {
        DB: db,
        AMPLITUDE_API_KEY: "amplitude-key",
        REVENUECAT_WEBHOOK_AUTH_TOKEN: "secret",
        DISCORD_SUBSCRIPTION_WEBHOOK_URL: "https://discord.test/webhook",
      },
      ctx: { waitUntil: (task) => tasks.push(task) },
    });

    expect(response.status).toBe(200);
    await flushTasks(tasks);
    expect(db.telemetryEvents[0]).toMatchObject({
      event_name: "billing_issue",
      event_type: "support",
    });
  });

  it("posts cancellation alerts with cancellation reason", async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, status: 204 }));
    vi.stubGlobal("fetch", fetchMock);

    const response = await handleRevenueCatWebhookRoute({
      request: webhookRequest(
        {
          event: {
            type: "CANCELLATION",
            product_id: "com.catalystcash.pro.monthly.v2",
            app_user_id: "customer-cancel",
            environment: "PRODUCTION",
            store: "APP_STORE",
            cancel_reason: "UNSUBSCRIBE",
          },
        },
        { "X-RevenueCat-Webhook-Token": "secret" }
      ),
      url: new URL("https://api.catalystcash.app/revenuecat/webhook"),
      env: {
        REVENUECAT_WEBHOOK_AUTH_TOKEN: "secret",
        DISCORD_SUBSCRIPTION_WEBHOOK_URL: "https://discord.test/webhook",
      },
    });

    expect(response.status).toBe(200);
    const payload = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(payload.embeds[0]).toMatchObject({
      title: "Subscription canceled",
      color: 0xE85C6A,
    });
    expect(payload.embeds[0].fields).toEqual(expect.arrayContaining([
      { name: "Plan", value: "monthly", inline: true },
      { name: "Reason", value: "UNSUBSCRIBE", inline: false },
    ]));
  });

  it("marks the exact issued referral offer code redeemed from the RevenueCat offer identifier", async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, status: 204 }));
    vi.stubGlobal("fetch", fetchMock);
    const db = new RevenueCatWebhookD1();
    db.offerCodes.push({
      id: 1,
      code: "MONTHLY-RC-CODE",
      plan: "monthly",
      status: "issued",
      issued_to_rc_app_user_id: "cc_referrer",
      redemption_id: 11,
    });
    db.rewards.push({
      id: 2,
      redemption_id: 11,
      beneficiary_revenuecat_app_user_id: "cc_referrer",
      status: "code_issued",
    });

    const response = await handleRevenueCatWebhookRoute({
      request: webhookRequest(
        {
          event: {
            type: "INITIAL_PURCHASE",
            product_id: "com.catalystcash.pro.monthly.v2",
            app_user_id: "cc_referrer",
            offer_identifier: "monthly-rc-code",
          },
        },
        { Authorization: "Bearer secret" }
      ),
      url: new URL("https://api.catalystcash.app/revenuecat/webhook"),
      env: {
        DB: db,
        REVENUECAT_WEBHOOK_AUTH_TOKEN: "secret",
        DISCORD_SUBSCRIPTION_WEBHOOK_URL: "https://discord.test/webhook",
      },
    });

    expect(response.status).toBe(200);
    expect(db.offerCodes[0].status).toBe("redeemed");
    expect(db.rewards[0].status).toBe("granted");
  });

  it("falls back to beneficiary and plan when RevenueCat sends no offer identifier", async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, status: 204 }));
    vi.stubGlobal("fetch", fetchMock);
    const db = new RevenueCatWebhookD1();
    db.offerCodes.push({
      id: 1,
      code: "ANNUAL-RC-CODE",
      plan: "annual",
      status: "issued",
      issued_to_rc_app_user_id: "cc_referrer",
      redemption_id: 12,
    });
    db.rewards.push({
      id: 2,
      redemption_id: 12,
      beneficiary_revenuecat_app_user_id: "cc_referrer",
      status: "code_issued",
    });

    const response = await handleRevenueCatWebhookRoute({
      request: webhookRequest(
        {
          event: {
            type: "INITIAL_PURCHASE",
            product_id: "com.catalystcash.pro.annual.v2",
            app_user_id: "cc_referrer",
          },
        },
        { Authorization: "Bearer secret" }
      ),
      url: new URL("https://api.catalystcash.app/revenuecat/webhook"),
      env: {
        DB: db,
        REVENUECAT_WEBHOOK_AUTH_TOKEN: "secret",
        DISCORD_SUBSCRIPTION_WEBHOOK_URL: "https://discord.test/webhook",
      },
    });

    expect(response.status).toBe(200);
    expect(db.offerCodes[0].status).toBe("redeemed");
    expect(db.rewards[0].status).toBe("granted");
  });

  it("does not fall back to beneficiary and plan when RevenueCat sends a different offer identifier", async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, status: 204 }));
    vi.stubGlobal("fetch", fetchMock);
    const db = new RevenueCatWebhookD1();
    db.offerCodes.push({
      id: 1,
      code: "MONTHLY-RC-CODE",
      plan: "monthly",
      status: "issued",
      issued_to_rc_app_user_id: "cc_referrer",
      redemption_id: 13,
    });
    db.rewards.push({
      id: 2,
      redemption_id: 13,
      beneficiary_revenuecat_app_user_id: "cc_referrer",
      status: "code_issued",
    });

    const response = await handleRevenueCatWebhookRoute({
      request: webhookRequest(
        {
          event: {
            type: "INITIAL_PURCHASE",
            product_id: "com.catalystcash.pro.monthly.v2",
            app_user_id: "cc_referrer",
            offer_code: "SOME-OTHER-CODE",
          },
        },
        { Authorization: "Bearer secret" }
      ),
      url: new URL("https://api.catalystcash.app/revenuecat/webhook"),
      env: {
        DB: db,
        REVENUECAT_WEBHOOK_AUTH_TOKEN: "secret",
        DISCORD_SUBSCRIPTION_WEBHOOK_URL: "https://discord.test/webhook",
      },
    });

    expect(response.status).toBe(200);
    expect(db.offerCodes[0].status).toBe("issued");
    expect(db.rewards[0].status).toBe("code_issued");
  });

  it("classifies lifetime product ids", () => {
    expect(revenueCatWebhookTestInternals.inferPlan("com.catalystcash.pro.lifetime.v2")).toBe("lifetime");
    expect(revenueCatWebhookTestInternals.inferPlan("com.catalystcash.pro.monthly.v2")).toBe("monthly");
    expect(revenueCatWebhookTestInternals.inferPlan("com.catalystcash.pro.annual.v2")).toBe("annual");
  });
});
