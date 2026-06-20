import { redactForWorkerLogs } from "./observability.js";

export function parseUnlimitedActorIds(value) {
  return String(value || "")
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
}

export function getUnlimitedActorIds(env = {}, { includeLegacyPlaid = false } = {}) {
  const actorIds = parseUnlimitedActorIds(env?.UNLIMITED_ACTOR_IDS);
  if (includeLegacyPlaid) {
    actorIds.push(...parseUnlimitedActorIds(env?.PLAID_UNLIMITED_EXCHANGE_ACTOR_IDS));
  }
  return [...new Set(actorIds)];
}

export function isUnlimitedActor(env, actorId, options = {}) {
  const normalizedActorId = String(actorId || "").trim();
  if (!normalizedActorId) return false;
  return getUnlimitedActorIds(env, options).includes(normalizedActorId);
}

export function logUnlimitedActorBypass(workerLog, env, { actorId, subsystem, limit, ...details } = {}) {
  const normalizedActorId = String(actorId || "").trim();
  if (!normalizedActorId || typeof workerLog !== "function") return;
  workerLog(env, "warn", "unlimited-actor-bypass", "Allowlisted actor bypassed a rate or quota throttle.", {
    actorId: normalizedActorId,
    subsystem: subsystem || "unknown",
    limit: limit || "unknown",
    ...redactForWorkerLogs(details),
  });
}
