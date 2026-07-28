import {
  CURRENTNESS_KEYS,
  HASH_PATTERN,
} from "./catalogControlContract.js";

export function isValidDiscordWebhookUrl(value) {
  try {
    const parsed = new URL(String(value || "").trim());
    const allowedHost = parsed.hostname === "discord.com" || parsed.hostname === "discordapp.com";
    return (
      parsed.protocol === "https:" &&
      allowedHost &&
      parsed.port === "" &&
      parsed.username === "" &&
      parsed.password === "" &&
      parsed.search === "" &&
      parsed.hash === "" &&
      /^\/api\/webhooks\/\d+\/[A-Za-z0-9._-]+$/.test(parsed.pathname)
    );
  } catch {
    return false;
  }
}

function timingSafeEqual(leftValue, rightValue) {
  const left = new TextEncoder().encode(String(leftValue || ""));
  const right = new TextEncoder().encode(String(rightValue || ""));
  let difference = left.length ^ right.length;
  for (let index = 0; index < 2048; index += 1) {
    difference |= (left[index] || 0) ^ (right[index] || 0);
  }
  return difference === 0;
}

function canonicalJson(value) {
  if (Array.isArray(value)) {
    return "[" + value.map(canonicalJson).join(",") + "]";
  }
  if (value && typeof value === "object") {
    return "{" + Object.keys(value)
      .sort()
      .map((key) => JSON.stringify(key) + ":" + canonicalJson(value[key]))
      .join(",") + "}";
  }
  return JSON.stringify(value);
}

async function sha256CanonicalJson(value) {
  const encoded = new TextEncoder().encode(canonicalJson(value));
  const digest = await crypto.subtle.digest("SHA-256", encoded);
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

export function currentnessHashPayload(heartbeat) {
  const currentnessCore = Object.fromEntries(
    CURRENTNESS_KEYS
      .filter((key) => key !== "currentnessHash")
      .map((key) => [key, heartbeat.currentness[key]])
  );
  return {
    schemaVersion: heartbeat.schemaVersion,
    contractVersion: heartbeat.contractVersion,
    producer: heartbeat.producer,
    attemptId: heartbeat.attemptId,
    epoch: heartbeat.epoch,
    fullRun: heartbeat.fullRun,
    scoped: heartbeat.scoped,
    status: heartbeat.status,
    startedAt: heartbeat.startedAt,
    completedAt: heartbeat.completedAt,
    release: heartbeat.release,
    hashes: heartbeat.hashes,
    counts: heartbeat.counts,
    adapterResolution: heartbeat.adapterResolution,
    currentness: currentnessCore,
  };
}

export async function computeCurrentnessHash(heartbeat) {
  return sha256CanonicalJson(currentnessHashPayload(heartbeat));
}

export async function verifyHeartbeatCurrentnessHash(heartbeat) {
  const expected = String(heartbeat?.currentness?.currentnessHash || "");
  if (!HASH_PATTERN.test(expected)) return false;
  const computed = await computeCurrentnessHash(heartbeat);
  return timingSafeEqual(computed, expected);
}

export async function withComputedCurrentnessHash(heartbeat) {
  const currentness = {
    ...heartbeat.currentness,
    currentnessHash: await computeCurrentnessHash(heartbeat),
  };
  return { ...heartbeat, currentness };
}

export function areCatalogControlTokensSeparated(heartbeatToken, statusToken) {
  const heartbeat = String(heartbeatToken || "").trim();
  const status = String(statusToken || "").trim();
  return Boolean(heartbeat && status && !timingSafeEqual(heartbeat, status));
}

function readBearerToken(request) {
  const authorization = request.headers.get("Authorization") || "";
  const match = authorization.match(/^Bearer ([^\s]+)$/i);
  return match?.[1] || "";
}

export function isAuthorized(request, expectedToken) {
  const expected = String(expectedToken || "").trim();
  const received = readBearerToken(request);
  return Boolean(
    expected &&
    received &&
    expected.length <= 512 &&
    received.length <= 512 &&
    timingSafeEqual(received, expected)
  );
}
