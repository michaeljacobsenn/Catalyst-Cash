import { normalizeAppError } from "./appErrors.js";
import { getBackendUrl } from "./backendUrl.js";
import { normalizeCardsAnnualFeeProvenance } from "./cardAnnualFeeProvenance.js";
import { decrypt, encrypt } from "./crypto.js";
import { buildIdentityHeaders } from "./identitySession.js";
import { sanitizeManualInvestmentHoldings } from "./investmentHoldings.js";
import { log } from "./logger.js";
import { getDisconnectedPlaidItemIds } from "./plaid/connectionState.js";
import { removeDisconnectedPlaidPortfolioRecords } from "./plaid/connectionPortfolio.js";
import { RENEWAL_LEDGER_LINKS_STORAGE_KEY } from "./renewalLedgerLinks/types.js";
import { isSecuritySensitiveKey, sanitizePlaidForBackup } from "./securityKeys.js";
import { pruneSignupBonusReferencesForActiveCards } from "./signupBonusCleanup.js";
import { db } from "./utils.js";

const WORKER_URL = () => `${getBackendUrl()}/api/household/sync`;
const HOUSEHOLD_SYNC_VERSION_KEY = "household-sync-version";
const HOUSEHOLD_LAST_SYNC_TS_KEY = "household-last-sync-ts";
const HOUSEHOLD_LAST_MERGE_REPORT_KEY = "household-last-merge-report";
const HOUSEHOLD_LAST_CONFLICT_KEY = "household-last-conflict";
const HOUSEHOLD_SYNC_EXCLUDED_KEYS = new Set([
  "household-id",
  "household-passcode",
  "household-id-protected",
  "household-passcode-protected",
  "plaid-connections-sanitized",
  RENEWAL_LEDGER_LINKS_STORAGE_KEY,
  HOUSEHOLD_SYNC_VERSION_KEY,
  HOUSEHOLD_LAST_SYNC_TS_KEY,
]);

function normalizeDisconnectedIds(values = []) {
  return Array.from(
    new Set(
      Array.from(values || [])
        .map(value => String(value || "").trim())
        .filter(Boolean)
    )
  );
}

async function getDisconnectedPlaidItemIdList() {
  try {
    return normalizeDisconnectedIds(await getDisconnectedPlaidItemIds());
  } catch {
    return [];
  }
}

function filterSanitizedPlaidConnections(connections = [], disconnectedItemIds = []) {
  const disconnected = new Set(normalizeDisconnectedIds(disconnectedItemIds));
  return (Array.isArray(connections) ? connections : []).filter(connection => {
    const connectionId = String(connection?.id || "").trim();
    return !connectionId || !disconnected.has(connectionId);
  });
}

function getPayloadPlaidInvestments(data = {}) {
  const financialConfig = data["financial-config"];
  return Array.isArray(financialConfig?.plaidInvestments) ? financialConfig.plaidInvestments : [];
}

function getPayloadNonCardDebts(data = {}) {
  const financialConfig = data["financial-config"];
  return Array.isArray(financialConfig?.nonCardDebts) ? financialConfig.nonCardDebts : [];
}

function isDemoRecord(record) {
  return String(record?.id || "").startsWith("demo-");
}

function isDemoAudit(audit) {
  return Boolean(audit?.isTest || audit?.isDemoHistory);
}

function sanitizeDemoFinancialConfig(financialConfig) {
  if (!financialConfig || typeof financialConfig !== "object" || !financialConfig.isDemoConfig) return financialConfig;
  const source = financialConfig._preDemoSnapshot && typeof financialConfig._preDemoSnapshot === "object"
    ? financialConfig._preDemoSnapshot
    : null;
  if (!source) return undefined;
  const restored = { ...source };
  delete restored.isDemoConfig;
  delete restored._demoStage;
  delete restored._preDemoSnapshot;
  delete restored._preDemoPortfolioSnapshot;
  return restored;
}

function cleanupDemoPayloadData(data = {}) {
  if (!data || typeof data !== "object") return;
  for (const key of ["card-portfolio", "bank-accounts", "renewals"]) {
    if (Array.isArray(data[key])) data[key] = data[key].filter((record) => !isDemoRecord(record));
  }
  if (Array.isArray(data["card-portfolio"])) {
    data["card-portfolio"] = normalizeCardsAnnualFeeProvenance(data["card-portfolio"]);
  }
  if (Array.isArray(data["audit-history"])) {
    data["audit-history"] = data["audit-history"].filter((audit) => !isDemoAudit(audit));
  }
  if (isDemoAudit(data["current-audit"])) {
    const latestRealAudit = Array.isArray(data["audit-history"]) ? data["audit-history"][0] : null;
    if (latestRealAudit) data["current-audit"] = latestRealAudit;
    else delete data["current-audit"];
  }
  if ("financial-config" in data) {
    const sanitizedFinancialConfig = sanitizeDemoFinancialConfig(data["financial-config"]);
    if (sanitizedFinancialConfig) data["financial-config"] = sanitizedFinancialConfig;
    else delete data["financial-config"];
  }
}

function cleanupDisconnectedPlaidPayloadData(data = {}, disconnectedItemIds = []) {
  const ids = normalizeDisconnectedIds(disconnectedItemIds);
  if (!data || typeof data !== "object" || ids.length === 0) return;

  const cleanup = removeDisconnectedPlaidPortfolioRecords(
    Array.isArray(data["card-portfolio"]) ? data["card-portfolio"] : [],
    Array.isArray(data["bank-accounts"]) ? data["bank-accounts"] : [],
    getPayloadPlaidInvestments(data),
    ids,
    { removeDetachedManualFallbacks: true, nonCardDebts: getPayloadNonCardDebts(data) }
  );

  if (cleanup.cardsChanged && "card-portfolio" in data) data["card-portfolio"] = cleanup.updatedCards;
  if (cleanup.bankAccountsChanged && "bank-accounts" in data) data["bank-accounts"] = cleanup.updatedBankAccounts;
  if ((cleanup.plaidInvestmentsChanged || cleanup.nonCardDebtsChanged) && data["financial-config"] && typeof data["financial-config"] === "object") {
    data["financial-config"] = sanitizeManualInvestmentHoldings({
      ...data["financial-config"],
      ...(cleanup.plaidInvestmentsChanged ? { plaidInvestments: cleanup.updatedPlaidInvestments } : {}),
      ...(cleanup.nonCardDebtsChanged ? { nonCardDebts: cleanup.updatedNonCardDebts || [] } : {}),
    });
  }
  pruneSignupBonusReferencesForActiveCards(
    data,
    Array.isArray(data["card-portfolio"]) ? data["card-portfolio"] : cleanup.updatedCards
  );
}

function toHex(buffer) {
  return Array.from(new Uint8Array(buffer))
    .map(byte => byte.toString(16).padStart(2, "0"))
    .join("");
}

function fromHex(hex) {
  if (typeof hex !== "string" || hex.length === 0 || hex.length % 2 !== 0) return new Uint8Array();
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < hex.length; i += 2) {
    bytes[i / 2] = Number.parseInt(hex.slice(i, i + 2), 16);
  }
  return bytes;
}

async function sha256Hex(value) {
  const encoded = new TextEncoder().encode(String(value || ""));
  return toHex(await crypto.subtle.digest("SHA-256", encoded));
}

async function derivePbkdf2Hex({ secret, salt, iterations }) {
  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(String(secret || "")),
    "PBKDF2",
    false,
    ["deriveBits"]
  );
  const derivedBits = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      hash: "SHA-256",
      salt: new TextEncoder().encode(String(salt || "")),
      iterations,
    },
    keyMaterial,
    256
  );
  return toHex(derivedBits);
}

function serializeSignedEnvelope({ householdId, encryptedBlob, version, requestId }) {
  return JSON.stringify({
    householdId,
    version,
    requestId,
    encryptedBlob,
  });
}

async function deriveHouseholdAuthToken(householdId, passcode) {
  return derivePbkdf2Hex({
    secret: String(passcode || "").trim(),
    salt: `household-auth-v2:${String(householdId || "").trim()}`,
    iterations: 200000,
  });
}

async function deriveLegacyHouseholdAuthToken(householdId, passcode) {
  return sha256Hex(`household-auth-v1:${String(householdId || "").trim()}:${String(passcode || "").trim()}`);
}

async function buildIntegrityTag(authToken, envelope) {
  const keyBytes = fromHex(authToken);
  const key = await crypto.subtle.importKey("raw", keyBytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(serializeSignedEnvelope(envelope))
  );
  return toHex(signature);
}

async function getNextHouseholdVersion() {
  const currentVersion = Number((await db.get(HOUSEHOLD_SYNC_VERSION_KEY)) || 0);
  return Number.isFinite(currentVersion) ? currentVersion + 1 : 1;
}

function buildSyncPayload() {
  return { data: {}, timestamp: Date.now() };
}

async function collectSyncPayload() {
  const payload = buildSyncPayload();
  const keys = await db.keys();

  for (const key of keys) {
    if (isSecuritySensitiveKey(key) || HOUSEHOLD_SYNC_EXCLUDED_KEYS.has(key)) continue;
    const val = await db.get(key);
    if (val !== null) payload.data[key] = val;
  }

  const disconnectedItemIds = await getDisconnectedPlaidItemIdList();
  cleanupDemoPayloadData(payload.data);
  cleanupDisconnectedPlaidPayloadData(payload.data, disconnectedItemIds);

  const plaidConns = await db.get("plaid-connections");
  if (Array.isArray(plaidConns) && plaidConns.length > 0) {
    const sanitizedPlaid = filterSanitizedPlaidConnections(sanitizePlaidForBackup(plaidConns), disconnectedItemIds);
    if (sanitizedPlaid.length > 0) payload.data["plaid-connections-sanitized"] = sanitizedPlaid;
  }

  return payload;
}

async function postHouseholdRequest(body) {
  const response = await fetch(WORKER_URL(), {
    method: "POST",
    headers: await buildIdentityHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify(body),
  }).catch(() => null);

  if (!response) {
    return {
      ok: false,
      status: 0,
      error: "network_error",
      message: "Household sync is unavailable right now.",
    };
  }

  let payload = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }

  if (!response.ok) {
    return {
      ok: false,
      status: response.status,
      error: payload?.error || "sync_failed",
      message: payload?.message || "Household sync failed.",
      details: payload || null,
    };
  }

  return {
    ok: true,
    status: response.status,
    data: payload || {},
  };
}

export async function pushHouseholdSync(householdId, passcode) {
  const normalizedId = String(householdId || "").trim();
  const normalizedPasscode = String(passcode || "").trim();
  if (!normalizedId || !normalizedPasscode) {
    return { ok: false, error: "missing_credentials", message: "Household sync credentials are missing." };
  }

  try {
    const version = await getNextHouseholdVersion();
    const payload = await collectSyncPayload();
    payload.version = version;

    const encryptedBlob = await encrypt(JSON.stringify(payload), normalizedPasscode);
    const requestId = crypto.randomUUID();
    const [authToken, legacyAuthToken] = await Promise.all([
      deriveHouseholdAuthToken(normalizedId, normalizedPasscode),
      deriveLegacyHouseholdAuthToken(normalizedId, normalizedPasscode),
    ]);
    const integrityTag = await buildIntegrityTag(authToken, {
      householdId: normalizedId,
      encryptedBlob,
      version,
      requestId,
    });

    const result = await postHouseholdRequest({
      action: "push",
      householdId: normalizedId,
      authToken,
      legacyAuthToken,
      encryptedBlob,
      integrityTag,
      version,
      requestId,
    });

    if (!result.ok) {
      if (result.error === "stale_version" && Number.isFinite(result.details?.currentVersion)) {
        await db.set(HOUSEHOLD_SYNC_VERSION_KEY, Number(result.details.currentVersion));
      }
      return result;
    }

    await Promise.all([
      db.set(HOUSEHOLD_LAST_SYNC_TS_KEY, payload.timestamp),
      db.set(HOUSEHOLD_SYNC_VERSION_KEY, version),
    ]);

    return {
      ok: true,
      version,
      timestamp: payload.timestamp,
    };
  } catch (err) {
    const failure = normalizeAppError(err, { context: "sync" });
    log.error("household-sync", "pushHouseholdSync failed", { error: failure.rawMessage, kind: failure.kind });
    return {
      ok: false,
      error: "sync_failed",
      message: failure.userMessage || "Household sync failed.",
    };
  }
}

export async function pullHouseholdSync(householdId, passcode) {
  const normalizedId = String(householdId || "").trim();
  const normalizedPasscode = String(passcode || "").trim();
  if (!normalizedId || !normalizedPasscode) {
    return { ok: false, error: "missing_credentials", message: "Household sync credentials are missing." };
  }

  try {
    const [authToken, legacyAuthToken] = await Promise.all([
      deriveHouseholdAuthToken(normalizedId, normalizedPasscode),
      deriveLegacyHouseholdAuthToken(normalizedId, normalizedPasscode),
    ]);
    const result = await postHouseholdRequest({
      action: "fetch",
      householdId: normalizedId,
      authToken,
      legacyAuthToken,
    });

    if (!result.ok) return result;
    if (!result.data?.hasData || !result.data?.encryptedBlob) {
      return { ok: true, hasData: false };
    }

    const version = Number(result.data.version || 0);
    const integrityTag = await buildIntegrityTag(authToken, {
      householdId: normalizedId,
      encryptedBlob: result.data.encryptedBlob,
      version,
      requestId: result.data.requestId || "",
    });

    if (integrityTag !== result.data.integrityTag) {
      return {
        ok: false,
        error: "integrity_check_failed",
        message: "Household data failed integrity verification.",
      };
    }

    const decryptedStr = await decrypt(result.data.encryptedBlob, normalizedPasscode);
    return {
      ok: true,
      hasData: true,
      payload: JSON.parse(decryptedStr),
      version,
      lastUpdatedAt: result.data.lastUpdatedAt || null,
    };
  } catch (err) {
    const failure = normalizeAppError(err, { context: "sync" });
    log.error("household-sync", "pullHouseholdSync failed", { error: failure.rawMessage, kind: failure.kind });
    return {
      ok: false,
      error: "sync_failed",
      message: failure.userMessage || "Household sync failed.",
    };
  }
}

export async function mergeHouseholdState(remotePayload, remoteVersion = 0) {
  if (!remotePayload || !remotePayload.data) {
    return { merged: false, conflict: false, overwrittenKeys: [] };
  }

  const remoteData = { ...remotePayload.data };
  const remoteTs = remotePayload.timestamp || 0;

  const [localTsStr, localVersionStr] = await Promise.all([
    db.get(HOUSEHOLD_LAST_SYNC_TS_KEY),
    db.get(HOUSEHOLD_SYNC_VERSION_KEY),
  ]);
  const localTs = localTsStr ? Number(localTsStr) : 0;
  const localVersion = localVersionStr ? Number(localVersionStr) : 0;

  if (remoteVersion && localVersion && remoteVersion < localVersion) {
    return { merged: false, conflict: false, overwrittenKeys: [] };
  }
  if (remoteTs <= localTs && (!remoteVersion || remoteVersion <= localVersion)) {
    return { merged: false, conflict: false, overwrittenKeys: [] };
  }

  const disconnectedItemIds = normalizeDisconnectedIds([
    ...(await getDisconnectedPlaidItemIdList()),
    ...(Array.isArray(remoteData["plaid-disconnected-item-ids"]) ? remoteData["plaid-disconnected-item-ids"] : []),
  ]);
  cleanupDisconnectedPlaidPayloadData(remoteData, disconnectedItemIds);
  cleanupDemoPayloadData(remoteData);
  if (Array.isArray(remoteData["plaid-connections-sanitized"])) {
    remoteData["plaid-connections-sanitized"] = filterSanitizedPlaidConnections(
      remoteData["plaid-connections-sanitized"],
      disconnectedItemIds
    );
    if (remoteData["plaid-connections-sanitized"].length === 0) {
      delete remoteData["plaid-connections-sanitized"];
    }
  }

  const syncEntries = Object.entries(remoteData).filter(
    ([key]) => !isSecuritySensitiveKey(key) && !HOUSEHOLD_SYNC_EXCLUDED_KEYS.has(key)
  );
  const overwrittenKeys = [];
  for (const [key, remoteVal] of syncEntries) {
    const localVal = await db.get(key);
    if (JSON.stringify(localVal) !== JSON.stringify(remoteVal)) {
      overwrittenKeys.push(key);
    }
  }

  const conflict = overwrittenKeys.length > 0 && remoteTs > localTs && remoteVersion > localVersion;

  for (const [key, remoteVal] of syncEntries) {
    await db.set(key, remoteVal);
  }

  if (disconnectedItemIds.length > 0) {
    const financialConfig = ((await db.get("financial-config")) || {});
    const cleanup = removeDisconnectedPlaidPortfolioRecords(
      (await db.get("card-portfolio")) || [],
      (await db.get("bank-accounts")) || [],
      Array.isArray(financialConfig.plaidInvestments) ? financialConfig.plaidInvestments : [],
      disconnectedItemIds,
      {
        removeDetachedManualFallbacks: true,
        nonCardDebts: Array.isArray(financialConfig.nonCardDebts) ? financialConfig.nonCardDebts : [],
      }
    );
    if (cleanup.cardsChanged) await db.set("card-portfolio", cleanup.updatedCards);
    if (cleanup.bankAccountsChanged) await db.set("bank-accounts", cleanup.updatedBankAccounts);
    if (cleanup.plaidInvestmentsChanged || cleanup.nonCardDebtsChanged) {
      await db.set(
        "financial-config",
        sanitizeManualInvestmentHoldings({
          ...financialConfig,
          ...(cleanup.plaidInvestmentsChanged ? { plaidInvestments: cleanup.updatedPlaidInvestments } : {}),
          ...(cleanup.nonCardDebtsChanged ? { nonCardDebts: cleanup.updatedNonCardDebts || [] } : {}),
        })
      );
    }
  }
  await db.del("plaid-connections-sanitized");

  await Promise.all([
    db.set(HOUSEHOLD_LAST_SYNC_TS_KEY, remoteTs),
    db.set(HOUSEHOLD_SYNC_VERSION_KEY, remoteVersion || localVersion),
    db.set(HOUSEHOLD_LAST_MERGE_REPORT_KEY, {
      remoteTs,
      localTs,
      remoteVersion,
      localVersion,
      overwrittenKeys,
      conflict,
      mergedAt: Date.now(),
    }),
    ...(conflict
      ? [db.set(HOUSEHOLD_LAST_CONFLICT_KEY, {
          remoteTs,
          localTs,
          remoteVersion,
          localVersion,
          overwrittenKeys,
          recordedAt: Date.now(),
        })]
      : [db.del(HOUSEHOLD_LAST_CONFLICT_KEY)]),
  ]);
  return { merged: true, conflict, overwrittenKeys };
}
