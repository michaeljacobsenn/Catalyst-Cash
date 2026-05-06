import { db } from "./utils.js";

export const DELETED_RENEWAL_KEYS_STORAGE_KEY = "deleted-renewal-keys-v1";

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

export async function recordDeletedRenewal(renewal) {
  const keys = getRenewalTombstoneKeys(renewal);
  if (!keys.length) return new Set();
  const deletedKeys = await getDeletedRenewalKeys();
  keys.forEach((key) => deletedKeys.add(key));
  await db.set(DELETED_RENEWAL_KEYS_STORAGE_KEY, Array.from(deletedKeys));
  return deletedKeys;
}

export async function clearDeletedRenewal(renewal) {
  const keys = getRenewalTombstoneKeys(renewal);
  if (!keys.length) return;
  const deletedKeys = await getDeletedRenewalKeys();
  let changed = false;
  keys.forEach((key) => {
    if (deletedKeys.delete(key)) changed = true;
  });
  if (changed) await db.set(DELETED_RENEWAL_KEYS_STORAGE_KEY, Array.from(deletedKeys));
}
