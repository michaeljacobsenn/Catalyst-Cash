// backup.js — Export & Import backup logic
// Extracted from SettingsTab.jsx for clarity and testability.
import { APP_VERSION } from "./constants.js";
import {
  clearBackupMetadata,
  LAST_CLOUD_BACKUP_TS_KEY,
  markCloudBackup,
  markPortableBackup,
} from "./backupMetadata.js";
import { normalizeBackupPayloadAuditRecords } from "./auditPersistence.js";
import { normalizeBudgetLines } from "./budgetBuckets.js";
import { normalizeCardsAnnualFeeProvenance } from "./cardAnnualFeeProvenance.js";
import { decrypt, encrypt, isEncrypted } from "./crypto.js";
import { getDisconnectedPlaidItemIds } from "./plaid/connectionState.js";
import {
  ensureConnectionAccountsPresent,
} from "./plaid/matching.js";
import {
  materializeManualFallbackForConnections,
  removeDisconnectedPlaidPortfolioRecords,
} from "./plaid/connectionPortfolio.js";
import {
  filterIgnoredPlaidConnectionAccounts,
  getIgnoredPlaidAccounts,
  saveConnections,
} from "./plaid/connectionState.js";
import { sanitizeManualInvestmentHoldings } from "./investmentHoldings.js";
import { log } from "./logger.js";
import { FULL_PROFILE_QA_ACTIVE_KEY, shouldRecoverFromFullProfileQaSeed } from "./qaSeed.js";
import { relinkRenewalPaymentMethods } from "./renewalPaymentLinking.js";
import { createEmptyRenewalLedgerLinkStore, normalizeRenewalLedgerLinkStore } from "./renewalLedgerLinks/normalize.js";
import { RENEWAL_LEDGER_LINKS_STORAGE_KEY } from "./renewalLedgerLinks/types.js";
import { isSafeImportKey, isSecuritySensitiveKey, sanitizePlaidForBackup } from "./securityKeys.js";
import { pruneSignupBonusReferencesForActiveCards } from "./signupBonusCleanup.js";
import { db } from "./utils.js";

async function loadWorkbookClientModule() {
  return import("./excelWorkbookClient.js");
}

async function loadNativeExportModule() {
  return import("./nativeExport.js");
}

const SUPPORTED_BACKUP_EXTENSIONS = [".enc", ".json"];
const SUPPORTED_BACKUP_MIME_TYPES = new Set([
  "application/json",
  "application/octet-stream",
  "text/plain",
  "",
]);
const MAX_BACKUP_FILE_BYTES = 16 * 1024 * 1024;
const MAX_SPREADSHEET_BACKUP_BASE64_CHARS = Math.ceil((8 * 1024 * 1024) / 3) * 4 + 4;
const DERIVED_BACKUP_KEYS = new Set(["plaid-connections-sanitized"]);

export function isSupportedBackupFile(file) {
  if (!file) return false;
  const name = String(file.name || "").toLowerCase();
  const type = String(file.type || "").toLowerCase();
  return (
    SUPPORTED_BACKUP_EXTENSIONS.some(extension => name.endsWith(extension)) ||
    SUPPORTED_BACKUP_MIME_TYPES.has(type)
  );
}

function isOversizedBackupFile(file) {
  const size = Number(file?.size);
  return Number.isFinite(size) && size > MAX_BACKUP_FILE_BYTES;
}

function assertBackupTextWithinLimit(text) {
  if (String(text || "").length > MAX_BACKUP_FILE_BYTES) {
    throw new Error("Backup file is too large to import.");
  }
}

function parseBackupJson(text) {
  assertBackupTextWithinLimit(text);
  return JSON.parse(text);
}

function decodeSpreadsheetBackupBase64(base64) {
  if (typeof base64 !== "string" || base64.length > MAX_SPREADSHEET_BACKUP_BASE64_CHARS) {
    throw new Error("Spreadsheet backup is too large to import.");
  }
  const binaryString = window.atob(base64);
  if (binaryString.length > 8 * 1024 * 1024) {
    throw new Error("Spreadsheet backup is too large to import.");
  }
  const bytes = new Uint8Array(binaryString.length);
  for (let i = 0; i < binaryString.length; i++) {
    bytes[i] = binaryString.charCodeAt(i);
  }
  return bytes;
}

/**
 * Merge two arrays of objects with unique `id` fields, keeping existing entries.
 */
export function mergeUniqueById(existing = [], incoming = []) {
  if (!incoming.length) return existing;
  const map = new Map(existing.map(item => [item.id, item]));
  for (const item of incoming) {
    if (!map.has(item.id)) map.set(item.id, item);
  }
  return Array.from(map.values());
}

function toLocalDayKey(timestamp) {
  const date = new Date(Number(timestamp) || 0);
  if (!Number.isFinite(date.getTime())) return "";
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function shouldRunAutoBackup(interval, lastBackupTs, now = Date.now()) {
  if (!interval || interval === "off") return false;
  const lastTs = Number(lastBackupTs) || 0;
  if (!lastTs) return true;

  if (interval === "daily") {
    return toLocalDayKey(lastTs) !== toLocalDayKey(now);
  }

  const dayMs = 24 * 60 * 60 * 1000;
  const requiredDeltaMs =
    interval === "weekly" ? dayMs * 7
      : interval === "monthly" ? dayMs * 30
        : dayMs;

  return now - lastTs >= requiredDeltaMs;
}

function isDemoCard(card) {
  return String(card?.id || "").startsWith("demo-");
}

function isDemoBankAccount(account) {
  return String(account?.id || "").startsWith("demo-");
}

function isDemoRenewal(renewal) {
  return String(renewal?.id || "").startsWith("demo-");
}

function isDemoAudit(audit) {
  return Boolean(audit?.isTest || audit?.isDemoHistory);
}

function sanitizeDemoFinancialConfig(financialConfig) {
  if (!financialConfig || typeof financialConfig !== "object" || !financialConfig.isDemoConfig) {
    return financialConfig;
  }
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

export function sanitizeBackupPortfolioData({
  cards = [],
  bankAccounts = [],
  renewals = [],
} = {}) {
  const sanitizedCards = normalizeCardsAnnualFeeProvenance(
    Array.isArray(cards) ? cards.filter(card => !isDemoCard(card)) : []
  );
  const sanitizedBankAccounts = Array.isArray(bankAccounts) ? bankAccounts.filter(account => !isDemoBankAccount(account)) : [];
  const sanitizedRenewals = Array.isArray(renewals) ? renewals.filter(renewal => !isDemoRenewal(renewal)) : [];
  const relinkedRenewals = relinkRenewalPaymentMethods(sanitizedRenewals, sanitizedCards, sanitizedBankAccounts).renewals;

  return {
    cards: sanitizedCards,
    bankAccounts: sanitizedBankAccounts,
    renewals: relinkedRenewals,
  };
}

async function getDisconnectedPlaidItemIdList() {
  try {
    return Array.from(await getDisconnectedPlaidItemIds());
  } catch {
    return [];
  }
}

function getBackupPlaidInvestments(data = {}) {
  const financialConfig = data["financial-config"];
  return Array.isArray(financialConfig?.plaidInvestments) ? financialConfig.plaidInvestments : [];
}

function getBackupNonCardDebts(data = {}) {
  const financialConfig = data["financial-config"];
  return Array.isArray(financialConfig?.nonCardDebts) ? financialConfig.nonCardDebts : [];
}

function applyDisconnectedPlaidCleanup(data = {}, disconnectedItemIds = []) {
  if (!data || typeof data !== "object" || disconnectedItemIds.length === 0) {
    return { changed: false };
  }

  const cleanup = removeDisconnectedPlaidPortfolioRecords(
    Array.isArray(data["card-portfolio"]) ? data["card-portfolio"] : [],
    Array.isArray(data["bank-accounts"]) ? data["bank-accounts"] : [],
    getBackupPlaidInvestments(data),
    disconnectedItemIds,
    { removeDetachedManualFallbacks: true, nonCardDebts: getBackupNonCardDebts(data) }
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
  const bonusCleanup = pruneSignupBonusReferencesForActiveCards(
    data,
    Array.isArray(data["card-portfolio"]) ? data["card-portfolio"] : cleanup.updatedCards
  );

  return {
    changed: cleanup.cardsChanged || cleanup.bankAccountsChanged || cleanup.plaidInvestmentsChanged || cleanup.nonCardDebtsChanged || bonusCleanup.changed,
    removedCards: cleanup.removedCards,
    removedBankAccounts: cleanup.removedBankAccounts,
    removedPlaidInvestments: cleanup.removedPlaidInvestments,
    removedNonCardDebts: cleanup.removedNonCardDebts || 0,
    removedSignupBonuses: bonusCleanup.removedBonusCount,
  };
}

export async function restoreSanitizedPlaidConnections(sanitizedPlaid = []) {
  if (!Array.isArray(sanitizedPlaid) || sanitizedPlaid.length === 0) {
    return {
      reconnectCount: 0,
      placeholderCardCount: 0,
      placeholderBankAccountCount: 0,
      placeholderInvestmentCount: 0,
      relinkedRenewalCount: 0,
    };
  }

  const disconnectedItemIds = await getDisconnectedPlaidItemIds();
  const ignoredPlaidAccounts = await getIgnoredPlaidAccounts();
  const existingConnections = ((await db.get("plaid-connections")) || [])
    .filter((connection) => {
      const connectionId = String(connection?.id || "").trim();
      return !connectionId || !disconnectedItemIds.has(connectionId);
    })
    .map(connection => ({
      ...connection,
      accounts: filterIgnoredPlaidConnectionAccounts(connection, ignoredPlaidAccounts),
    }));
  const existingIds = new Set(existingConnections.map((connection) => String(connection?.id || "").trim()).filter(Boolean));
  const mergedConnections = [...existingConnections];
  let reconnectCount = 0;

  for (const connection of sanitizedPlaid) {
    const connectionId = String(connection?.id || "").trim();
    if (
      typeof connection === "object" &&
      connection !== null &&
      "id" in connection &&
      typeof connection.id === "string" &&
      connectionId &&
      !disconnectedItemIds.has(connectionId) &&
      !existingIds.has(connectionId)
    ) {
      mergedConnections.push({
        ...connection,
        accounts: filterIgnoredPlaidConnectionAccounts(connection, ignoredPlaidAccounts),
        _needsReconnect: true,
      });
      existingIds.add(connectionId);
      reconnectCount++;
    }
  }

  await saveConnections(mergedConnections);

  const reconnectConnections = mergedConnections.filter(
    (connection) => connection?._needsReconnect && Array.isArray(connection.accounts) && connection.accounts.length > 0
  );
  if (reconnectConnections.length === 0) {
    return {
      reconnectCount,
      placeholderCardCount: 0,
      placeholderBankAccountCount: 0,
      placeholderInvestmentCount: 0,
      relinkedRenewalCount: 0,
    };
  }

  let cards = (await db.get("card-portfolio")) || [];
  let bankAccounts = (await db.get("bank-accounts")) || [];
  const financialConfig = ((await db.get("financial-config")) || {});
  let plaidInvestments = Array.isArray(financialConfig.plaidInvestments) ? financialConfig.plaidInvestments : [];
  let nonCardDebts = Array.isArray(financialConfig.nonCardDebts) ? financialConfig.nonCardDebts : [];
  let placeholderCardCount = 0;
  let placeholderBankAccountCount = 0;
  let placeholderInvestmentCount = 0;
  let placeholderDebtCount = 0;

  for (const connection of reconnectConnections) {
    const hydrated = ensureConnectionAccountsPresent(
      connection,
      cards,
      bankAccounts,
      null,
      plaidInvestments,
      { allowLikelyDuplicates: false, nonCardDebts }
    );
    cards = hydrated.updatedCards;
    bankAccounts = hydrated.updatedBankAccounts;
    plaidInvestments = hydrated.updatedPlaidInvestments;
    nonCardDebts = hydrated.updatedNonCardDebts || nonCardDebts;
    placeholderCardCount += hydrated.importedCards;
    placeholderBankAccountCount += hydrated.importedBankAccounts;
    placeholderInvestmentCount += hydrated.importedPlaidInvestments;
    placeholderDebtCount += hydrated.importedNonCardDebts || 0;
  }

  const reconnectIds = reconnectConnections
    .map((connection) => String(connection?.id || "").trim())
    .filter(Boolean);

  const fallbackState = materializeManualFallbackForConnections(cards, bankAccounts, reconnectIds, {
    keepLinkMetadata: true,
    nonCardDebts,
  });
  if (fallbackState.changed) {
    cards = fallbackState.updatedCards;
    bankAccounts = fallbackState.updatedBankAccounts;
    nonCardDebts = fallbackState.updatedNonCardDebts || nonCardDebts;
  }

  await db.set("card-portfolio", cards);
  await db.set("bank-accounts", bankAccounts);
  if (placeholderInvestmentCount > 0 || placeholderDebtCount > 0 || fallbackState.nonCardDebtsChanged || Array.isArray(financialConfig.plaidInvestments) || Array.isArray(financialConfig.nonCardDebts)) {
    const latestFinancialConfig = ((await db.get("financial-config")) || financialConfig || {});
    await db.set("financial-config", sanitizeManualInvestmentHoldings({ ...latestFinancialConfig, plaidInvestments, nonCardDebts }));
  }

  const renewals = (await db.get("renewals")) || [];
  const relinked = relinkRenewalPaymentMethods(renewals, cards, bankAccounts);
  if (relinked.changed) {
    await db.set("renewals", relinked.renewals);
  }

  const relinkedRenewalCount = relinked.changed
    ? relinked.renewals.filter((renewal, index) => JSON.stringify(renewal) !== JSON.stringify(renewals[index])).length
    : 0;

  return {
    reconnectCount,
    placeholderCardCount,
    placeholderBankAccountCount,
    placeholderInvestmentCount,
    relinkedRenewalCount,
  };
}

export async function buildBackupPayload({ personalRules = "", exportedAt = new Date().toISOString() } = {}) {
  const backup = { app: "Catalyst Cash", version: APP_VERSION, exportedAt, data: {} };

  const keys = await db.keys();
  for (const key of keys) {
    if (DERIVED_BACKUP_KEYS.has(key)) continue;
    if (isSecuritySensitiveKey(key)) continue;
    const val = await db.get(key);
    if (val !== null) {
      backup.data[key] = key === "budget-lines-v2" ? normalizeBudgetLines(val).lines : val;
    }
  }

  if (!("personal-rules" in backup.data)) {
    backup.data["personal-rules"] = personalRules ?? "";
  }

  const sanitizedPortfolio = sanitizeBackupPortfolioData({
    cards: backup.data["card-portfolio"],
    bankAccounts: backup.data["bank-accounts"],
    renewals: backup.data["renewals"],
  });
  if ("card-portfolio" in backup.data) backup.data["card-portfolio"] = sanitizedPortfolio.cards;
  if ("bank-accounts" in backup.data) backup.data["bank-accounts"] = sanitizedPortfolio.bankAccounts;
  if ("renewals" in backup.data) backup.data["renewals"] = sanitizedPortfolio.renewals;
  if (Array.isArray(backup.data["audit-history"])) {
    backup.data["audit-history"] = backup.data["audit-history"].filter((audit) => !isDemoAudit(audit));
  }
  if (isDemoAudit(backup.data["current-audit"])) {
    const latestRealAudit = Array.isArray(backup.data["audit-history"]) ? backup.data["audit-history"][0] : null;
    if (latestRealAudit) backup.data["current-audit"] = latestRealAudit;
    else delete backup.data["current-audit"];
  }
  if ("financial-config" in backup.data) {
    const sanitizedFinancialConfig = sanitizeDemoFinancialConfig(backup.data["financial-config"]);
    if (sanitizedFinancialConfig) backup.data["financial-config"] = sanitizedFinancialConfig;
    else delete backup.data["financial-config"];
  }

  applyDisconnectedPlaidCleanup(backup.data, await getDisconnectedPlaidItemIdList());

  const plaidConns = await db.get("plaid-connections");
  if (Array.isArray(plaidConns) && plaidConns.length > 0) {
    const disconnectedItemIds = await getDisconnectedPlaidItemIds();
    const sanitizedPlaid = sanitizePlaidForBackup(plaidConns).filter((connection) => {
      const connectionId = String(connection?.id || "").trim();
      return !connectionId || !disconnectedItemIds.has(connectionId);
    });
    if (sanitizedPlaid.length > 0) backup.data["plaid-connections-sanitized"] = sanitizedPlaid;
  }

  return normalizeBackupPayloadAuditRecords(backup);
}

export function inspectBackupReadinessPayload(backup, { now = Date.now() } = {}) {
  if (!backup || typeof backup !== "object" || (backup.app !== "Catalyst Cash" && backup.app !== "FinAudit Pro")) {
    return { ready: false, reason: "invalid-backup", message: "The iCloud file is not a Catalyst Cash backup." };
  }

  if (!backup.data || typeof backup.data !== "object" || Array.isArray(backup.data)) {
    return { ready: false, reason: "missing-data", message: "The iCloud backup does not contain restorable data." };
  }

  const exportedAt = typeof backup.exportedAt === "string" ? backup.exportedAt : "";
  const exportedAtTs = Date.parse(exportedAt);
  if (!Number.isFinite(exportedAtTs)) {
    return { ready: false, reason: "missing-timestamp", message: "The iCloud backup is readable, but its backup date is missing." };
  }

  const keys = Object.keys(backup.data);
  const unsafeKeys = keys.filter((key) => !isSafeImportKey(key));
  if (unsafeKeys.length > 0) {
    return {
      ready: false,
      reason: "unsafe-keys",
      message: "The iCloud backup contains data keys Catalyst will not restore automatically.",
      unsafeKeys,
      exportedAt,
      exportedAtTs,
      ageMs: Math.max(0, Number(now) - exportedAtTs),
    };
  }

  if (keys.length === 0) {
    return {
      ready: false,
      reason: "empty-backup",
      message: "The iCloud backup is readable, but it does not contain restorable sections.",
      exportedAt,
      exportedAtTs,
      ageMs: Math.max(0, Number(now) - exportedAtTs),
    };
  }

  const sanitizedPlaid = backup.data["plaid-connections-sanitized"];
  return {
    ready: true,
    reason: null,
    message: "The latest iCloud backup can be decrypted and read.",
    exportedAt,
    exportedAtTs,
    ageMs: Math.max(0, Number(now) - exportedAtTs),
    keyCount: keys.length,
    plaidReconnectCount: Array.isArray(sanitizedPlaid) ? sanitizedPlaid.length : 0,
  };
}

export async function getCloudBackupBlockReason() {
  const [cards, bankAccounts, renewals, plaidConnections, qaSeedActive] = await Promise.all([
    db.get("card-portfolio"),
    db.get("bank-accounts"),
    db.get("renewals"),
    db.get("plaid-connections"),
    db.get(FULL_PROFILE_QA_ACTIVE_KEY),
  ]);

  const shouldBlock = shouldRecoverFromFullProfileQaSeed({
    qaSeedActive: Boolean(qaSeedActive),
    cards: Array.isArray(cards) ? cards : [],
    bankAccounts: Array.isArray(bankAccounts) ? bankAccounts : [],
    renewals: Array.isArray(renewals) ? renewals : [],
    plaidConnections: Array.isArray(plaidConnections) ? plaidConnections : [],
  });

  if (!shouldBlock) return null;
  return "Cloud backup skipped because seeded QA data was detected while linked bank connections still exist.";
}

const BACKUP_PLANNING_NUMBER_FIELDS = [
  "paycheckStandard",
  "paycheckFirstOfMonth",
  "weeklySpendAllowance",
  "emergencyFloor",
  "checkingBuffer",
  "greenStatusTarget",
  "emergencyReserveTarget",
];
const BACKUP_PLANNING_ARRAY_FIELDS = [
  "budgetCategories",
  "savingsGoals",
  "incomeSources",
  "nonCardDebts",
  "otherAssets",
  "insuranceDeductibles",
  "bigTicketItems",
];

function countActiveBackupRenewals(backup) {
  const renewals = backup?.data?.renewals;
  if (!Array.isArray(renewals)) return 0;
  return renewals.filter((renewal) => !(
    renewal?.active === false ||
    renewal?.isCancelled === true ||
    renewal?.status === "cancelled"
  )).length;
}

function countConfiguredPlanningSignals(backup) {
  const config = backup?.data?.["financial-config"];
  if (!config || typeof config !== "object" || Array.isArray(config)) return 0;
  const numericSignals = BACKUP_PLANNING_NUMBER_FIELDS
    .filter((field) => Number.isFinite(Number(config[field])) && Number(config[field]) !== 0)
    .length;
  const collectionSignals = BACKUP_PLANNING_ARRAY_FIELDS
    .filter((field) => Array.isArray(config[field]) && config[field].length > 0)
    .length;
  return numericSignals + collectionSignals;
}

function countBackupRows(backup, key) {
  const value = backup?.data?.[key];
  return Array.isArray(value) ? value.length : 0;
}

export function detectDestructiveBackupRegression(previousBackup, nextBackup) {
  if (!previousBackup?.data || !nextBackup?.data) {
    return { suspicious: false, collapsedSections: [] };
  }

  const collapsedSections = [];
  const previousActiveRenewals = countActiveBackupRenewals(previousBackup);
  const nextActiveRenewals = countActiveBackupRenewals(nextBackup);
  if (previousActiveRenewals >= 2 && nextActiveRenewals === 0) collapsedSections.push("active expenses");

  const previousPlanningSignals = countConfiguredPlanningSignals(previousBackup);
  const nextPlanningSignals = countConfiguredPlanningSignals(nextBackup);
  if (previousPlanningSignals >= 2 && nextPlanningSignals === 0) collapsedSections.push("financial settings");

  const previousAuditCount = countBackupRows(previousBackup, "audit-history");
  const nextAuditCount = countBackupRows(nextBackup, "audit-history");
  if (previousAuditCount >= 2 && nextAuditCount === 0) collapsedSections.push("audit history");

  const previousBudgetCount = countBackupRows(previousBackup, "budget-lines-v2");
  const nextBudgetCount = countBackupRows(nextBackup, "budget-lines-v2");
  if (previousBudgetCount >= 2 && nextBudgetCount === 0) collapsedSections.push("budget lines");

  return {
    suspicious: collapsedSections.length >= 2,
    collapsedSections,
  };
}

let activeCloudBackupPromise = null;

/**
 * @param {{
 *   upload: (payload: unknown, passphrase?: string | null) => Promise<boolean>;
 *   passphrase?: string | null;
 *   personalRules?: string;
 *   interval?: "off" | "daily" | "weekly" | "monthly" | null;
 *   force?: boolean;
 * }} [options]
 */
export async function performCloudBackup({
  upload,
  passphrase = null,
  personalRules = "",
  interval = null,
  force = false,
} = {}) {
  if (typeof upload !== "function") {
    throw new Error("Cloud backup upload handler is required");
  }

  if (activeCloudBackupPromise) {
    if (!force) return activeCloudBackupPromise;
    const pendingBackup = activeCloudBackupPromise.catch(() => null);
    return pendingBackup.then(() =>
      performCloudBackup({
        upload,
        passphrase,
        personalRules,
        interval,
        force: true,
      })
    );
  }

  activeCloudBackupPromise = (async () => {
    if (!passphrase) {
      return { success: false, skipped: true, reason: "Encrypted iCloud backups require an App Passcode." };
    }

    const now = Date.now();
    const lastBackupTs = await db.get(LAST_CLOUD_BACKUP_TS_KEY);
    if (!force && interval && !shouldRunAutoBackup(interval, lastBackupTs, now)) {
      return { success: false, skipped: true, reason: "not-due" };
    }

    const blockReason = await getCloudBackupBlockReason();
    if (blockReason) {
      return { success: false, skipped: true, reason: blockReason };
    }

    const backup = await buildBackupPayload({ personalRules });
    const previousSnapshot = await getBackupSnapshotPayload(0).catch(() => null);
    const regression = detectDestructiveBackupRegression(previousSnapshot, backup);
    if (regression.suspicious) {
      const reason = `Automatic backup stopped because ${regression.collapsedSections.join(" and ")} disappeared together.`;
      void log.error("backup", "Blocked destructive automatic backup regression", {
        collapsedSections: regression.collapsedSections,
      });
      return { success: false, skipped: true, reason };
    }

    // Save a local snapshot before uploading for rollback capability
    await saveBackupSnapshot(backup).catch(() => {});

    const success = await upload(backup, passphrase);
    if (!success) {
      return { success: false, skipped: false, reason: "upload-failed" };
    }

    await markCloudBackup(now);
    return { success: true, skipped: false, reason: null, timestamp: now };
  })().finally(() => {
    activeCloudBackupPromise = null;
  });

  return activeCloudBackupPromise;
}

// LOCAL BACKUP SNAPSHOT HISTORY
// Keeps a rolling ring of the last 3 backup payloads in local
// storage. Allows users to roll back if a restore goes wrong.

const BACKUP_HISTORY_KEY = "backup-snapshot-history";
const MAX_BACKUP_SNAPSHOTS = 3;

async function saveBackupSnapshot(payload) {
  try {
    const history = (await db.get(BACKUP_HISTORY_KEY)) || [];
    const snapshot = {
      savedAt: new Date().toISOString(),
      version: payload?.version || APP_VERSION,
      keyCount: payload?.data ? Object.keys(payload.data).length : 0,
      payload,
    };
    history.unshift(snapshot);
    // Keep only the most recent N snapshots
    while (history.length > MAX_BACKUP_SNAPSHOTS) history.pop();
    await db.set(BACKUP_HISTORY_KEY, history);
  } catch {
    // Snapshot save is best-effort — never block the actual backup
  }
}

/**
 * Get the local backup snapshot history (most recent first).
 * @returns {Promise<Array<{ savedAt: string, version: string, keyCount: number }>>}
 */
export async function getBackupHistory() {
  const history = (await db.get(BACKUP_HISTORY_KEY)) || [];
  // Return metadata only (not full payloads) for UI display
  return history.map((s, i) => ({
    index: i,
    savedAt: s.savedAt,
    version: s.version,
    keyCount: s.keyCount,
  }));
}

/**
 * Restore from a specific backup snapshot by index (0 = most recent).
 * @param {number} index - Snapshot index from getBackupHistory()
 * @returns {Promise<object|null>} The backup payload, or null if not found
 */
export async function getBackupSnapshotPayload(index) {
  const history = (await db.get(BACKUP_HISTORY_KEY)) || [];
  return normalizeBackupPayloadAuditRecords(history[index]?.payload || null);
}

/**
 * Export a full encrypted backup of all non-sensitive db keys.
 * @param {string} passphrase - Passphrase used to encrypt the backup
 * @returns {{count: number, exportedAt: string, filename: string, plaidConnectionCount: number}} Backup metadata
 */
export async function exportBackup(passphrase) {
  const exportedAt = new Date().toISOString();
  const pr = await db.get("personal-rules");
  const backup = await buildBackupPayload({ personalRules: pr ?? "", exportedAt });
  const plaidConnectionCount = Array.isArray(backup.data["plaid-connections-sanitized"])
    ? backup.data["plaid-connections-sanitized"].length
    : 0;

  if (!passphrase) throw new Error("Backup cancelled. Passphrase required.");
  const envelope = await encrypt(JSON.stringify(backup), passphrase);
  const dateStr = exportedAt.split("T")[0];
  const filename = `CatalystCash_Backup_${dateStr}.enc`;
  const { nativeExport } = await loadNativeExportModule();
  await nativeExport(filename, JSON.stringify(envelope), "application/octet-stream");
  await markPortableBackup("encrypted-export", Date.parse(exportedAt) || Date.now());
  return { count: Object.keys(backup.data).length, exportedAt, filename, plaidConnectionCount };
}

export async function restoreBackupPayload(backup) {
  if (!backup?.data || (backup.app !== "Catalyst Cash" && backup.app !== "FinAudit Pro")) {
    throw new Error("Invalid Catalyst Cash backup file");
  }
  backup = normalizeBackupPayloadAuditRecords(backup);
  const existingAutoBackupInterval = await db.get("auto-backup-interval");

  const sanitizedPortfolio = sanitizeBackupPortfolioData({
    cards: backup.data["card-portfolio"],
    bankAccounts: backup.data["bank-accounts"],
    renewals: backup.data["renewals"],
  });
  if ("card-portfolio" in backup.data) backup.data["card-portfolio"] = sanitizedPortfolio.cards;
  if ("bank-accounts" in backup.data) backup.data["bank-accounts"] = sanitizedPortfolio.bankAccounts;
  if ("renewals" in backup.data) backup.data["renewals"] = sanitizedPortfolio.renewals;
  applyDisconnectedPlaidCleanup(backup.data, Array.isArray(backup.data["plaid-disconnected-item-ids"]) ? backup.data["plaid-disconnected-item-ids"] : []);

  if (
    "renewals" in backup.data &&
    !(RENEWAL_LEDGER_LINKS_STORAGE_KEY in backup.data)
  ) {
    const cleared = await db.set(RENEWAL_LEDGER_LINKS_STORAGE_KEY, createEmptyRenewalLedgerLinkStore());
    if (cleared === false) throw new Error("Could not clear stale renewal Ledger relationships during restore");
  }

  let count = 0;
  for (const [key, val] of Object.entries(backup.data)) {
    if (!isSafeImportKey(key)) continue;
    if (DERIVED_BACKUP_KEYS.has(key)) continue;
    if (key === "auto-backup-interval" || key === LAST_CLOUD_BACKUP_TS_KEY) continue;
    let normalizedValue =
      key === "budget-lines-v2"
        ? normalizeBudgetLines(val).lines
        : key === "financial-config"
          ? sanitizeManualInvestmentHoldings(val)
        : val;
    if (
      key === RENEWAL_LEDGER_LINKS_STORAGE_KEY &&
      Number(val?.schemaVersion) === 1 &&
      Number(val?.matcherVersion) === 1
    ) {
      normalizedValue = normalizeRenewalLedgerLinkStore(val).store;
    }
    const saved = await db.set(key, normalizedValue);
    if (key === RENEWAL_LEDGER_LINKS_STORAGE_KEY && saved === false) {
      throw new Error("Could not restore renewal Ledger relationships");
    }
    count++;
  }
  await db.set(
    "auto-backup-interval",
    existingAutoBackupInterval && existingAutoBackupInterval !== "off"
      ? existingAutoBackupInterval
      : "off"
  );
  await clearBackupMetadata();

  const sanitizedPlaid = backup.data["plaid-connections-sanitized"];
  let plaidReconnectCount = 0;
  if (Array.isArray(sanitizedPlaid) && sanitizedPlaid.length > 0) {
    const restoredPlaid = await restoreSanitizedPlaidConnections(sanitizedPlaid);
    plaidReconnectCount = restoredPlaid.reconnectCount;
    count++;
  }

  if (Array.isArray(backup.data["renewals"])) {
    const { clearDeletedRenewal } = await import("./renewalTombstones.js");
    await Promise.all(backup.data["renewals"].map((renewal) => clearDeletedRenewal(renewal).catch(() => undefined)));
  }

  const disconnectedIds = await getDisconnectedPlaidItemIdList();
  if (disconnectedIds.length > 0) {
    const financialConfig = ((await db.get("financial-config")) || {});
    const cleanup = removeDisconnectedPlaidPortfolioRecords(
      (await db.get("card-portfolio")) || [],
      (await db.get("bank-accounts")) || [],
      Array.isArray(financialConfig.plaidInvestments) ? financialConfig.plaidInvestments : [],
      disconnectedIds,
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

  return { count, exportedAt: backup.exportedAt, plaidReconnectCount };
}

/**
 * Import a backup file (Catalyst Cash .enc or .json format).
 * @param {File} file - The file to import
 * @param {Function} getPassphrase - Async function that returns the passphrase
 * @returns {Promise<{count: number, exportedAt: string, plaidReconnectCount: number}>}
 */
export async function importBackup(file, getPassphrase) {
  return new Promise((resolve, reject) => {
    if (!isSupportedBackupFile(file)) {
      reject(new Error("Unsupported backup file. Choose a Catalyst Cash .enc or .json backup."));
      return;
    }
    if (isOversizedBackupFile(file)) {
      reject(new Error("Backup file is too large to import."));
      return;
    }
    const reader = new FileReader();
    reader.onload = async e => {
      try {
        const rawText = typeof e.target.result === "string" ? e.target.result : "";
        assertBackupTextWithinLimit(rawText);
        let parsed;
        try {
          parsed = parseBackupJson(rawText);
        } catch {
          reject(new Error("Invalid backup file"));
          return;
        }

        let backup;
        if (isEncrypted(parsed)) {
          const passphrase = getPassphrase ? await getPassphrase() : null;
          if (!passphrase) {
            reject(new Error("Import cancelled. Passphrase required."));
            return;
          }
          try {
            const plaintext = await decrypt(parsed, passphrase);
            backup = parseBackupJson(plaintext);
          } catch (decErr) {
            reject(new Error(decErr.message || "Decryption failed. Wrong passphrase?"));
            return;
          }
        } else {
          backup = parsed;
        }

        if (backup && backup.type === "spreadsheet-backup") {
          const { loadWorkbookRows } = await loadWorkbookClientModule();
          const bytes = decodeSpreadsheetBackupBase64(backup.base64);
          const workbook = await loadWorkbookRows(bytes.buffer);
          const config = {};

          // Helper to get sheet data
          const getSheetRows = sheetName => {
            return workbook.getSheetRows(sheetName);
          };

          // 1. Parse Setup Data (Key/Value list)
          const setupRows =
            getSheetRows("Setup Data") ||
            (workbook.sheetNames[0] ? getSheetRows(workbook.sheetNames[0]) : null);
          if (setupRows) {
            for (const row of setupRows) {
              const key = String(row[0] || "").trim();
              const rawVal = String(row[2] ?? "").trim();
              if (!key || !rawVal || key === "field_key" || key.includes("DO NOT EDIT")) continue;
              const num = parseFloat(rawVal);
              config[key] = isNaN(num) ? (rawVal === "true" ? true : rawVal === "false" ? false : rawVal) : num;
            }
          }

          // Helper to parse array sheets
          const parseArraySheet = (sheetName, mapFn) => {
            const rows = getSheetRows(sheetName);
            if (!rows || rows.length <= 1) return undefined;
            const items = [];
            // Skip header row (index 0)
            for (let i = 1; i < rows.length; i++) {
              const row = rows[i];
              if (!row.some(cell => String(cell).trim() !== "")) continue;
              const item = mapFn(row);
              if (item) items.push(item);
            }
            return items.length > 0 ? items : undefined;
          };

          // 2. Parse Arrays
          config.incomeSources =
            parseArraySheet("Income Sources", r => ({
              id: String(r[0] || Date.now() + Math.random()).trim(),
              name: String(r[1] || "Unnamed Source").trim(),
              amount: parseFloat(r[2]) || 0,
              frequency: String(r[3] || "monthly").trim(),
              type: String(r[4] || "active").trim(),
              nextDate: String(r[5] || "").trim(),
            })) || config.incomeSources;

          config.budgetCategories =
            parseArraySheet("Budget Categories", r => ({
              id: String(r[0] || Date.now() + Math.random()).trim(),
              name: String(r[1] || "Unnamed Category").trim(),
              allocated: parseFloat(r[2]) || 0,
              group: String(r[3] || "Expenses").trim(),
            })) || config.budgetCategories;

          config.savingsGoals =
            parseArraySheet("Savings Goals", r => ({
              id: String(r[0] || Date.now() + Math.random()).trim(),
              name: String(r[1] || "Unnamed Goal").trim(),
              target: parseFloat(r[2]) || 0,
              saved: parseFloat(r[3]) || 0,
            })) || config.savingsGoals;

          config.nonCardDebts =
            parseArraySheet("Non-Card Debts", r => ({
              id: String(r[0] || Date.now() + Math.random()).trim(),
              name: String(r[1] || "Unnamed Debt").trim(),
              balance: parseFloat(r[2]) || 0,
              minPayment: parseFloat(r[3]) || 0,
              apr: parseFloat(r[4]) || 0,
            })) || config.nonCardDebts;

          config.otherAssets =
            parseArraySheet("Other Assets", r => ({
              id: String(r[0] || Date.now() + Math.random()).trim(),
              name: String(r[1] || "Unnamed Asset").trim(),
              value: parseFloat(r[2]) || 0,
            })) || config.otherAssets;

          const existing = (await db.get("financial-config")) || {};
          await db.set("financial-config", sanitizeManualInvestmentHoldings({ ...existing, ...config, _fromSetupWizard: true }));
          resolve({ count: Object.keys(config).length, exportedAt: new Date().toISOString(), plaidReconnectCount: 0 });
          return;
        }

        resolve(await restoreBackupPayload(backup));
      } catch (err) {
        reject(err);
      }
    };
    reader.onerror = () => reject(new Error("Failed to read file"));
    reader.readAsText(file);
  });
}
