import { db } from "./utils.js";

export const DELETED_RENEWAL_KEYS_STORAGE_KEY = "deleted-renewal-keys-v1";
export const DELETED_RENEWAL_INTENTS_STORAGE_KEY = "deleted-renewal-intents-v1";

const VALID_DELETED_RENEWAL_INTENTS = new Set(["deleted", "cancelled"]);

function normalizeText(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[*#]/g, " ")
    .replace(/\d{2,}/g, "")
    .replace(/\b(inc|llc|ltd|corp|co)\b\.?/g, "")
    .replace(/\.com/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function amountKey(value) {
  return Math.round(Math.abs(Number(value) || 0) * 100);
}

function dueDayKey(value) {
  const parsed = new Date(`${String(value || "").split("T")[0]}T12:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return "unknown";
  return String(parsed.getUTCDate()).padStart(2, "0");
}

function normalizeIntent(value) {
  const intent = String(value || "").trim().toLowerCase();
  return VALID_DELETED_RENEWAL_INTENTS.has(intent) ? intent : "";
}

export function getRenewalTombstoneKeys(renewal = {}) {
  const name = normalizeText(renewal.name);
  const amount = amountKey(renewal.amount);
  if (!name || amount <= 0) return [];

  const keys = new Set([`merchant:${name}|amount:${amount}`]);
  const interval = Number(renewal.interval) || 1;
  const unit = String(renewal.intervalUnit || "months").toLowerCase();
  keys.add(`merchant:${name}|amount:${amount}|cadence:${interval}:${unit}`);

  const day = dueDayKey(renewal.nextDue);
  if (day !== "unknown") keys.add(`merchant:${name}|amount:${amount}|day:${day}`);

  const chargedTo = normalizeText(renewal.chargedTo || renewal.chargedToId);
  if (chargedTo) keys.add(`merchant:${name}|amount:${amount}|pay:${chargedTo}`);

  if (renewal.id) keys.add(`id:${String(renewal.id)}`);
  return Array.from(keys);
}

export function isRenewalDeleted(renewal, deletedKeys = new Set()) {
  if (!renewal || !deletedKeys?.size) return false;
  return getRenewalTombstoneKeys(renewal).some((key) => deletedKeys.has(key));
}

export function filterDeletedRenewals(renewals = [], deletedKeys = new Set()) {
  if (!Array.isArray(renewals) || !deletedKeys?.size) return Array.isArray(renewals) ? renewals : [];
  return renewals.filter((renewal) => !isRenewalDeleted(renewal, deletedKeys));
}

export async function getDeletedRenewalKeys() {
  const stored = await db.get(DELETED_RENEWAL_KEYS_STORAGE_KEY).catch(() => []);
  return new Set(Array.isArray(stored) ? stored.filter(Boolean).map(String) : []);
}

export async function getDeletedRenewalIntents() {
  const stored = await db.get(DELETED_RENEWAL_INTENTS_STORAGE_KEY).catch(() => ({}));
  const entries = stored && typeof stored === "object" && !Array.isArray(stored) ? Object.entries(stored) : [];
  return new Map(
    entries
      .map(([key, value]) => [String(key), normalizeIntent(value)])
      .filter(([, intent]) => Boolean(intent))
  );
}

export async function recordDeletedRenewal(renewal, options = {}) {
  const keys = getRenewalTombstoneKeys(renewal);
  if (!keys.length) return new Set();
  const deletedKeys = await getDeletedRenewalKeys();
  keys.forEach((key) => deletedKeys.add(key));
  await db.set(DELETED_RENEWAL_KEYS_STORAGE_KEY, Array.from(deletedKeys));
  const intent = normalizeIntent(options.intent);
  if (intent) {
    const intents = await getDeletedRenewalIntents();
    keys.forEach((key) => intents.set(key, intent));
    await db.set(DELETED_RENEWAL_INTENTS_STORAGE_KEY, Object.fromEntries(intents));
  }
  return deletedKeys;
}

export function recordRemovedRenewal(renewal) {
  return recordDeletedRenewal(renewal, { intent: "deleted" });
}

export function recordCancelledRenewal(renewal) {
  return recordDeletedRenewal(renewal, { intent: "cancelled" });
}

export async function clearDeletedRenewal(renewal) {
  const keys = getRenewalTombstoneKeys(renewal);
  if (!keys.length) return;
  const exactKeys = new Set(keys);
  const familyPrefixes = keys.filter((key) => /^merchant:[^|]+\|amount:\d+$/.test(key));
  const matchesRenewalFamily = (key) =>
    exactKeys.has(key) || familyPrefixes.some((prefix) => key === prefix || key.startsWith(`${prefix}|`));
  const deletedKeys = await getDeletedRenewalKeys();
  const intents = await getDeletedRenewalIntents();
  let changed = false;
  let intentsChanged = false;
  for (const key of [...deletedKeys]) {
    if (matchesRenewalFamily(key) && deletedKeys.delete(key)) changed = true;
  }
  for (const key of [...intents.keys()]) {
    if (matchesRenewalFamily(key) && intents.delete(key)) intentsChanged = true;
  }
  if (changed) await db.set(DELETED_RENEWAL_KEYS_STORAGE_KEY, Array.from(deletedKeys));
  if (intentsChanged) await db.set(DELETED_RENEWAL_INTENTS_STORAGE_KEY, Object.fromEntries(intents));
}
