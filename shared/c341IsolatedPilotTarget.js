import { PINNED_CATALOG_PUBLIC_KEYS } from "./catalogSigningKeys.js";
import { hashCatalogValueSync } from "./catalogValueHash.js";

// Populated only by an independently approved dated protected candidate.
export const C341_ISOLATED_TARGET = null;

export const C341_ISOLATED_SCHEDULES = Object.freeze(["17 * * * *", "30 13 * * *", "30 14 * * *"]);
export const C341_ISOLATED_WORKER_SIGNING_KEY_ID = "catalystcash-c341-isolated-worker-v1";
const CUSTOMER = Object.freeze({
  accountId: "3dd82966616ac69a088bd19f7f96eb3d",
  workerId: "e7ffd53cb73d46e6800f0d4cb4f622a7",
  workerName: "catalystcash-api",
  databaseId: "624abdaa-25bd-432a-a12b-39e2dbd7530e",
});
const HASH = /^[a-f0-9]{64}$/u;
const ID = /^[a-f0-9]{32}$/u;
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;
const exact = (value, keys) => value && Object.getPrototypeOf(value) === Object.prototype
  && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));

export const C341_ISOLATED_PATHS = Object.freeze({
  "/api/admin/catalog-control/a6-authority": "POST",
  "/api/admin/catalog-control/a6-authority-control": "POST",
  "/api/admin/catalog-control/a6-authority-witness": "GET",
  "/api/admin/catalog-control/a6-compiler-delivery": "POST",
  "/api/admin/catalog-control/capture-liveness": Object.freeze(["GET", "POST"]),
  "/api/admin/catalog-control/scoped-occurrence-report": "POST",
  "/api/admin/catalog-control/scoped-occurrence-status": "GET",
});

export function c341IsolatedTargetDigest(value) {
  if (!exact(value, ["accountId", "workerId", "workerName", "origin", "databaseId", "rateLimiterNamespaceId",
    "migrationSha256", "routesSha256", "schedules", "signingPublicSpkiSha256", "inertBasisSha256", "stopPolicySha256"])
    || value.accountId !== CUSTOMER.accountId || !ID.test(value.workerId) || value.workerId === CUSTOMER.workerId
    || !/^[a-z][a-z0-9-]{1,61}[a-z0-9]$/u.test(value.workerName) || value.workerName === CUSTOMER.workerName
    || !UUID.test(value.databaseId) || value.databaseId === CUSTOMER.databaseId
    || !ID.test(value.rateLimiterNamespaceId)
    || ![value.migrationSha256, value.signingPublicSpkiSha256, value.inertBasisSha256, value.stopPolicySha256].every(v => HASH.test(v))
    || value.routesSha256 !== hashCatalogValueSync(C341_ISOLATED_PATHS)
    || !Array.isArray(value.schedules) || value.schedules.join("|") !== C341_ISOLATED_SCHEDULES.join("|")) return null;
  let url;
  try { url = new URL(value.origin); } catch { return null; }
  if (!url || url.origin !== value.origin || url.protocol !== "https:" || url.port || url.username || url.password
    || !url.hostname.startsWith(value.workerName + ".") || !url.hostname.endsWith(".workers.dev")
    || url.hostname.split(".").length !== 4) return null;
  return hashCatalogValueSync(value);
}

/** Get the one destination whose exact immutable bytes a future reviewed build carries. */
export function compiledC341IsolatedTarget() {
  const entry = C341_ISOLATED_TARGET;
  if (entry === null) return null;
  if (!exact(entry, ["identity", "purposeCoreId", "publicKeySpki"])
    || !HASH.test(entry.purposeCoreId) || typeof entry.publicKeySpki !== "string"
    || !/^[A-Za-z0-9_-]{121}[AQgw]$/u.test(entry.publicKeySpki)
    || Object.values(PINNED_CATALOG_PUBLIC_KEYS).includes(entry.publicKeySpki)) throw new Error("C341_ISOLATED_COMPILED_TARGET_INVALID");
  const targetDigest = c341IsolatedTargetDigest(entry.identity);
  if (!targetDigest) throw new Error("C341_ISOLATED_COMPILED_TARGET_INVALID");
  return Object.freeze({ ...entry.identity, schedules: Object.freeze([...entry.identity.schedules]),
    targetDigest, purposeCoreId: entry.purposeCoreId,
    publicKeySpki: entry.publicKeySpki, signingKeyId: C341_ISOLATED_WORKER_SIGNING_KEY_ID });
}
