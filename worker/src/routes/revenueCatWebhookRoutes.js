import { forwardToAmplitude } from "../lib/amplitude.js";

const REVENUECAT_EVENT_LABELS = {
  INITIAL_PURCHASE: "New subscription",
  NON_RENEWING_PURCHASE: "Lifetime purchase",
  RENEWAL: "Subscription renewed",
  PRODUCT_CHANGE: "Subscription changed",
  CANCELLATION: "Subscription canceled",
  EXPIRATION: "Subscription expired",
  BILLING_ISSUE: "Billing issue",
  REFUND: "Refund issued",
  TEST: "RevenueCat webhook test",
  UNCANCELLATION: "Subscription reactivated",
};

const REVENUECAT_ALERT_EVENTS = new Set(Object.keys(REVENUECAT_EVENT_LABELS));
const SUBSCRIBE_EVENTS = new Set(["INITIAL_PURCHASE", "NON_RENEWING_PURCHASE", "RENEWAL", "PRODUCT_CHANGE", "UNCANCELLATION"]);
const CANCEL_EVENTS = new Set(["CANCELLATION", "EXPIRATION", "BILLING_ISSUE", "REFUND"]);
const REVENUECAT_CHURN_TELEMETRY_EVENTS = new Set(["EXPIRATION", "CANCELLATION", "RENEWAL", "BILLING_ISSUE", "UNCANCELLATION"]);
const REFERRAL_PRODUCTS_BY_PLAN = new Map([
  ["com.catalystcash.pro.monthly.v2", "monthly"],
  ["com.catalystcash.pro.annual.v2", "annual"],
]);

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function cleanText(value, fallback = "", maxLength = 160) {
  const text = String(value ?? "")
    .replace(/\s+/g, " ")
    .trim();
  return (text || fallback).slice(0, maxLength);
}

function sanitizeIdPart(value, fallback = "unknown", maxLength = 160) {
  const text = cleanText(value, fallback, maxLength);
  return (text || fallback).replace(/[^a-zA-Z0-9_.:@-]/g, "_").slice(0, maxLength);
}

function getRevenueCatAuthToken(request) {
  const authorization = request.headers.get("Authorization") || "";
  const bearer = authorization.match(/^Bearer\s+(.+)$/i)?.[1];
  return cleanText(bearer || authorization || request.headers.get("X-RevenueCat-Webhook-Token") || "", "", 300);
}

function timingSafeEqual(a, b) {
  const left = new TextEncoder().encode(String(a || ""));
  const right = new TextEncoder().encode(String(b || ""));
  if (left.length !== right.length) return false;
  let diff = 0;
  for (let index = 0; index < left.length; index += 1) {
    diff |= left[index] ^ right[index];
  }
  return diff === 0;
}

function verifyRevenueCatWebhook(request, env) {
  const expected = cleanText(env.REVENUECAT_WEBHOOK_AUTH_TOKEN, "", 300);
  if (!expected) return { ok: false, status: 503, error: "webhook_auth_not_configured" };
  const received = getRevenueCatAuthToken(request);
  if (!received || !timingSafeEqual(received, expected)) {
    return { ok: false, status: 401, error: "unauthorized" };
  }
  return { ok: true };
}

function getRevenueCatEvent(payload) {
  const event = payload?.event && typeof payload.event === "object" ? payload.event : payload;
  return event && typeof event === "object" && !Array.isArray(event) ? event : {};
}

function inferPlan(productId = "", event = {}) {
  const rawPlan = cleanText(event.product_plan_identifier || event.period_type || "", "", 80).toLowerCase();
  const normalizedProduct = cleanText(productId, "", 160).toLowerCase();
  if (/lifetime|non.?renewing|one.?time/.test(`${normalizedProduct} ${rawPlan}`)) return "lifetime";
  if (/annual|yearly|year/.test(`${normalizedProduct} ${rawPlan}`)) return "annual";
  if (/monthly|month/.test(`${normalizedProduct} ${rawPlan}`)) return "monthly";
  return "unknown";
}

function getRevenueCatAppUserId(event = {}) {
  return cleanText(event.app_user_id || event.appUserId || event.original_app_user_id || "", "", 180);
}

function getRevenueCatProductId(event = {}) {
  return cleanText(event.product_id || event.product_identifier || event.productId || "", "", 180);
}

function getReferralPlan(event = {}) {
  const productId = getRevenueCatProductId(event);
  return REFERRAL_PRODUCTS_BY_PLAN.get(productId) || inferPlan(productId, event);
}

function getReferralOfferCodeFromEvent(event = {}) {
  const candidates = [
    event.offer_code,
    event.offerCode,
    event.offer_identifier,
    event.offerIdentifier,
    event.promotional_offer_id,
    event.promotionalOfferId,
    event.presented_offering_identifier,
  ];
  for (const candidate of candidates) {
    const normalized = cleanText(candidate, "", 180);
    if (normalized) return normalized;
  }
  return "";
}

function formatTimestamp(value) {
  const raw = Number(value);
  if (!Number.isFinite(raw) || raw <= 0) return "";
  const timestamp = raw > 10_000_000_000 ? raw : raw * 1000;
  try {
    return new Date(timestamp).toISOString();
  } catch {
    return "";
  }
}

function normalizeTimestampMs(value) {
  const raw = Number(value);
  if (!Number.isFinite(raw) || raw <= 0) return null;
  return raw > 10_000_000_000 ? raw : raw * 1000;
}

function formatPrice(event = {}) {
  const amount =
    event.price_in_purchased_currency ??
    event.price ??
    event.revenue ??
    event.proceeds;
  const number = Number(amount);
  if (!Number.isFinite(number)) return "";
  const currency = cleanText(event.currency || event.price_currency || "USD", "USD", 8).toUpperCase();
  return `${currency} ${number.toFixed(2)}`;
}

async function shortHash(value) {
  const text = cleanText(value, "", 300);
  if (!text) return "";
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .slice(0, 6)
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

async function buildRevenueCatDedupeKey(eventType, event) {
  const explicitId = sanitizeIdPart(event.id || event.event_id || event.eventId || "", "", 180);
  if (explicitId) return explicitId;
  const stableParts = [
    eventType,
    event.app_user_id || event.appUserId || event.original_app_user_id || "",
    event.product_id || event.product_identifier || event.productId || "",
    event.event_timestamp_ms || event.event_timestamp || event.purchased_at_ms || event.expiration_at_ms || "",
  ];
  return `derived:${await shortHash(stableParts.join("|"))}`;
}

function getEventColor(eventType) {
  if (SUBSCRIBE_EVENTS.has(eventType)) return 0x2ECC71;
  if (CANCEL_EVENTS.has(eventType)) return 0xE85C6A;
  return 0x72D7FF;
}

async function buildDiscordSubscriptionPayload(event) {
  const eventType = cleanText(event.type || event.event_type, "UNKNOWN", 80).toUpperCase();
  const productId = cleanText(event.product_id || event.product_identifier || event.productId, "unknown product", 160);
  const plan = inferPlan(productId, event);
  const appUserHash = await shortHash(event.app_user_id || event.appUserId || event.original_app_user_id || "");
  const price = formatPrice(event);
  const purchasedAt = formatTimestamp(event.purchased_at_ms || event.event_timestamp_ms || event.event_timestamp);
  const expirationAt = formatTimestamp(event.expiration_at_ms);
  const cancelReason = cleanText(event.cancel_reason || event.cancellation_reason || "", "", 120);

  const fields = [
    { name: "Plan", value: plan, inline: true },
    { name: "Product", value: productId, inline: true },
    { name: "Environment", value: cleanText(event.environment, "unknown", 40), inline: true },
    { name: "Store", value: cleanText(event.store, "unknown", 40), inline: true },
    ...(price ? [{ name: "Price", value: price, inline: true }] : []),
    ...(appUserHash ? [{ name: "User", value: `hash:${appUserHash}`, inline: true }] : []),
    ...(purchasedAt ? [{ name: "Purchased", value: purchasedAt, inline: false }] : []),
    ...(expirationAt ? [{ name: "Expires", value: expirationAt, inline: false }] : []),
    ...(cancelReason ? [{ name: "Reason", value: cancelReason, inline: false }] : []),
  ];

  return {
    username: "Catalyst Cash Revenue",
    embeds: [
      {
        title: REVENUECAT_EVENT_LABELS[eventType] || "RevenueCat subscription event",
        description: `RevenueCat event: ${eventType}`,
        color: getEventColor(eventType),
        fields,
        timestamp: new Date().toISOString(),
      },
    ],
  };
}

function getExpirationState(event) {
  const expirationMs = normalizeTimestampMs(event.expiration_at_ms);
  if (!expirationMs) return "missing";
  const referenceMs = normalizeTimestampMs(event.event_timestamp_ms || event.event_timestamp) || Date.now();
  return expirationMs > referenceMs ? "future" : "now_or_past";
}

function getRevenueCatTelemetryMapping(eventType, event) {
  if (!REVENUECAT_CHURN_TELEMETRY_EVENTS.has(eventType)) return null;
  if (eventType === "EXPIRATION") return { event: "churned", type: "funnel" };
  if (eventType === "RENEWAL") return { event: "subscription_renewed", type: "funnel" };
  if (eventType === "BILLING_ISSUE") return { event: "billing_issue", type: "support" };
  if (eventType === "UNCANCELLATION") return { event: "subscription_uncancelled", type: "support" };
  if (eventType === "CANCELLATION") {
    return getExpirationState(event) === "future"
      ? { event: "cancel_scheduled", type: "support" }
      : { event: "churned", type: "funnel" };
  }
  return null;
}

// Read a RevenueCat reserved subscriber attribute. RC sends these as
// { "$mediaSource": { value, updated_at_ms }, ... } on the webhook payload.
function readSubscriberAttribute(event, key) {
  const attrs = event?.subscriber_attributes;
  if (!attrs || typeof attrs !== "object") return "";
  const raw = attrs[key];
  const value = raw && typeof raw === "object" ? raw.value : raw;
  return cleanText(value, "", 120);
}

// Normalize RC's media-source string to the loop's `channel` taxonomy
// (apple_search_ads | meta | tiktok | organic). Returns "" if unknown so we
// never invent a channel.
function normalizeChannel(mediaSource) {
  const s = String(mediaSource || "").toLowerCase();
  if (!s) return "";
  if (/apple|asa|search\s*ads/.test(s)) return "apple_search_ads";
  if (/facebook|instagram|\bmeta\b|\bfb\b|\big\b/.test(s)) return "meta";
  if (/tiktok|\btt\b/.test(s)) return "tiktok";
  if (/organic|unattributed|app\s*store|aso/.test(s)) return "organic";
  return "";
}

// Phase 1 attribution passthrough (proposal 2026-06-17-channel-attribution.md).
// Read-through only — surfaces RC's ASA/AdServices attribution onto the
// forwarded telemetry so the ad-optimizer loop can split by channel. No-op
// (returns {}) until RC AdServices attribution is enabled in the dashboard.
function buildAttributionContext(event) {
  const mediaSource = readSubscriberAttribute(event, "$mediaSource");
  const campaign = readSubscriberAttribute(event, "$campaign");
  const adGroup = readSubscriberAttribute(event, "$adGroup");
  const keyword = readSubscriberAttribute(event, "$keyword");
  const out = {};
  if (mediaSource) out.media_source = mediaSource;
  const channel = normalizeChannel(mediaSource);
  if (channel) out.channel = channel;
  if (campaign) out.campaign = campaign;
  if (adGroup) out.ad_group = adGroup;
  if (keyword) out.keyword = keyword;
  return out;
}

function buildRevenueCatTelemetryContext(eventType, event) {
  const context = {
    revenuecatEventType: eventType,
    productPlan: inferPlan(event.product_id || event.product_identifier || event.productId || "", event),
    store: cleanText(event.store, "unknown", 40),
    environment: cleanText(event.environment, "unknown", 40),
    expirationState: getExpirationState(event),
    ...buildAttributionContext(event),
  };
  const periodType = cleanText(event.period_type || event.product_plan_identifier || "", "", 60);
  if (periodType) context.periodType = periodType;
  const cancelReason = cleanText(event.cancel_reason || event.cancellation_reason || "", "", 120);
  if (cancelReason && (eventType === "CANCELLATION" || eventType === "BILLING_ISSUE")) {
    context.cancelReason = cancelReason;
  }
  return context;
}

async function buildRevenueCatTelemetryEntry(eventType, event, dedupeKey) {
  const appUserHash = await shortHash(event.app_user_id || event.appUserId || event.original_app_user_id || "");
  const mapping = getRevenueCatTelemetryMapping(eventType, event);
  if (!mapping) return null;
  return {
    event: mapping.event,
    type: mapping.type,
    deviceId: appUserHash ? `rc:hash:${appUserHash}` : "rc:unknown",
    timestamp: formatTimestamp(event.event_timestamp_ms || event.event_timestamp || event.purchased_at_ms) || new Date().toISOString(),
    context: buildRevenueCatTelemetryContext(eventType, event),
    insertId: `revenuecat:${sanitizeIdPart(dedupeKey, "unknown", 120)}:${mapping.event}`.slice(0, 160),
  };
}

async function reserveRevenueCatWebhookEvent(db, dedupeKey, eventType, telemetryEntry) {
  if (!db) return { reserved: true, noDb: true };
  const result = await db.prepare(
    `INSERT OR IGNORE INTO revenuecat_webhook_events (event_id, event_type, telemetry_event_name, telemetry_event_type)
     VALUES (?, ?, ?, ?)`
  ).bind(
    dedupeKey,
    eventType,
    telemetryEntry?.event || null,
    telemetryEntry?.type || null
  ).run();
  const changes = Number(result?.meta?.changes ?? result?.changes ?? 1);
  return { reserved: changes > 0, noDb: false };
}

async function releaseRevenueCatWebhookEvent(db, dedupeKey) {
  if (!db || !dedupeKey) return;
  await db.prepare("DELETE FROM revenuecat_webhook_events WHERE event_id = ?").bind(dedupeKey).run().catch(() => {});
}

async function persistRevenueCatTelemetry(db, entry) {
  if (!db || !entry) return;
  await db.prepare(
    `INSERT INTO telemetry_events (event_name, event_type, device_id, created_at, context_json)
     VALUES (?, ?, ?, ?, ?)`
  ).bind(
    entry.event,
    entry.type,
    entry.deviceId,
    entry.timestamp,
    entry.context ? JSON.stringify(entry.context) : null
  ).run();
}

async function markIssuedReferralOfferCodeRedeemed(db, row) {
  if (!db || !row?.id) return false;
  const result = await db.prepare(
    "UPDATE referral_offer_codes SET status = 'redeemed', redeemed_at = datetime('now') WHERE id = ? AND status = 'issued'"
  ).bind(row.id).run();
  const changes = Number(result?.meta?.changes ?? result?.changes ?? 1);
  if (changes === 0) return false;

  await db.prepare(
    `UPDATE referral_rewards
        SET status = 'granted',
            granted_at = COALESCE(granted_at, datetime('now'))
      WHERE redemption_id = ?
        AND beneficiary_revenuecat_app_user_id = ?
        AND status = 'code_issued'`
  ).bind(row.redemption_id, row.issued_to_rc_app_user_id).run();
  return true;
}

async function markReferralOfferCodeRedeemed(db, eventType, event) {
  if (!db || !SUBSCRIBE_EVENTS.has(eventType)) return false;
  const appUserId = getRevenueCatAppUserId(event);
  const plan = getReferralPlan(event);
  if (!appUserId || !["monthly", "annual"].includes(plan)) return false;

  const offerCode = getReferralOfferCodeFromEvent(event);
  let row = null;
  if (offerCode) {
    row = await db.prepare(
      `SELECT id, redemption_id, issued_to_rc_app_user_id
        FROM referral_offer_codes
        WHERE status = 'issued'
          AND plan = ?
          AND UPPER(code) = UPPER(?)
          AND issued_to_rc_app_user_id = ?
        LIMIT 1`
    ).bind(plan, offerCode, appUserId).first();
    return markIssuedReferralOfferCodeRedeemed(db, row);
  }

  row = await db.prepare(
    `SELECT id, redemption_id, issued_to_rc_app_user_id
      FROM referral_offer_codes
      WHERE status = 'issued'
        AND plan = ?
        AND issued_to_rc_app_user_id = ?
      ORDER BY issued_at ASC, id ASC
      LIMIT 1`
  ).bind(plan, appUserId).first();

  return markIssuedReferralOfferCodeRedeemed(db, row);
}

async function postSubscriptionDiscordWebhook(env, event) {
  const webhook = cleanText(env.DISCORD_SUBSCRIPTION_WEBHOOK_URL, "", 600);
  if (!webhook) {
    return { ok: false, status: 503, error: "discord_webhook_not_configured" };
  }
  const response = await fetch(webhook, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(await buildDiscordSubscriptionPayload(event)),
  });
  if (!response.ok) {
    return {
      ok: false,
      status: 502,
      error: `discord_webhook_failed_${response.status}`,
    };
  }
  return { ok: true };
}

export async function handleRevenueCatWebhookRoute({ request, url, env, ctx, workerLog }) {
  if (url.pathname !== "/revenuecat/webhook") return null;
  if (request.method !== "POST") return jsonResponse({ error: "Method not allowed" }, 405);

  const auth = verifyRevenueCatWebhook(request, env);
  if (!auth.ok) return jsonResponse({ error: auth.error }, auth.status);

  let payload;
  try {
    payload = await request.json();
  } catch {
    return jsonResponse({ error: "invalid_json" }, 400);
  }

  const event = getRevenueCatEvent(payload);
  const eventType = cleanText(event.type || event.event_type, "", 80).toUpperCase();
  if (!REVENUECAT_ALERT_EVENTS.has(eventType)) {
    return jsonResponse({ ok: true, ignored: true, eventType: eventType || "unknown" });
  }

  const dedupeKey = await buildRevenueCatDedupeKey(eventType, event);
  const telemetryEntry = await buildRevenueCatTelemetryEntry(eventType, event, dedupeKey);
  let telemetryScheduled = false;

  if (telemetryEntry) {
    let reservation;
    try {
      reservation = await reserveRevenueCatWebhookEvent(env.DB, dedupeKey, eventType, telemetryEntry);
      if (!reservation.reserved) {
        return jsonResponse({ ok: true, duplicate: true, eventType });
      }
      await persistRevenueCatTelemetry(env.DB, telemetryEntry);
      telemetryScheduled = forwardToAmplitude(env, ctx, telemetryEntry, workerLog);
    } catch (error) {
      await releaseRevenueCatWebhookEvent(env.DB, dedupeKey);
      workerLog?.(env, "warn", "revenuecat-webhook", "Lifecycle telemetry persistence failed.", {
        eventType,
        error: String(error?.message || error),
      });
      return jsonResponse({ error: "telemetry_persist_failed" }, 500);
    }
  }

  try {
    await markReferralOfferCodeRedeemed(env.DB, eventType, event);
  } catch (error) {
    workerLog?.(env, "warn", "revenuecat-webhook", "Referral offer-code redemption update failed.", {
      eventType,
      error: String(error?.message || error),
    });
  }

  const result = await postSubscriptionDiscordWebhook(env, event);
  if (!result.ok) {
    workerLog?.(env, "warn", "revenuecat-webhook", "Subscription Discord alert failed.", {
      eventType,
      error: result.error,
    });
    if (telemetryEntry) {
      return jsonResponse({ ok: true, eventType, telemetry: telemetryScheduled ? "forwarded" : "recorded" });
    }
    return jsonResponse({ error: result.error }, result.status);
  }

  return jsonResponse({ ok: true, eventType });
}

export const revenueCatWebhookTestInternals = {
  buildRevenueCatDedupeKey,
  buildDiscordSubscriptionPayload,
  buildRevenueCatTelemetryEntry,
  inferPlan,
};
