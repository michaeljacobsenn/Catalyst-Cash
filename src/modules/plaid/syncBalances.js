// Plaid cached balance, liability, and credit-limit synchronization.

import { log } from "../logger.js";
import { db } from "../utils.js";
import {
  connectionAccountsOverlap,
  dedupeConnectionAccounts,
  filterIgnoredPlaidConnectionAccounts,
  getConnections,
  getDisconnectedPlaidItemIds,
  saveConnections,
} from "./connectionState.js";
import {
  applyFreshAccountBalanceSnapshots,
  normalizePlaidAccountId,
} from "./accountBalanceFreshness.js";
import { normalizePlaidBalanceSnapshot } from "./balanceSnapshot.js";
import {
  API_BASE,
  DEFAULT_SYNC_STATUS_RETRIES,
  LINK_TOKEN_TIMEOUT_MS,
  SYNC_STATUS_TIMEOUT_MS,
  fetchCachedSyncStatus,
  fetchPlaidBackend,
} from "./syncBackend.js";

const PLAID_CREDIT_LIMIT_CACHE_KEY = "plaid-credit-limit-cache";

export { applyFreshAccountBalanceSnapshots } from "./accountBalanceFreshness.js";

function normalizeSyncFetchArgs(retryCountOrOptions = 0, maybeOptions = {}) {
  if (retryCountOrOptions && typeof retryCountOrOptions === "object") {
    return { retryCount: 0, options: retryCountOrOptions };
  }
  return {
    retryCount: Number.isFinite(retryCountOrOptions) ? retryCountOrOptions : 0,
    options: maybeOptions && typeof maybeOptions === "object" ? maybeOptions : {},
  };
}

function getSyncStatusMaxRetries(options = {}) {
  const maxRetries = Number(options.maxRetries);
  return Number.isFinite(maxRetries) && maxRetries >= 0
    ? Math.floor(maxRetries)
    : DEFAULT_SYNC_STATUS_RETRIES;
}

function markConnectionPendingSync(conn) {
  if (!conn) return;
  conn._pendingSync = true;
  conn._syncStatus = "pending";
  conn._syncPendingSince = conn._syncPendingSince || new Date().toISOString();
}

function clearConnectionPendingSync(conn) {
  if (!conn) return;
  delete conn._pendingSync;
  delete conn._syncStatus;
  delete conn._syncPendingSince;
}

function toFiniteMoney(value) {
  if (value == null || value === "") return null;
  const num = typeof value === "number" ? value : parseFloat(String(value));
  return Number.isFinite(num) ? num : null;
}

function getIgnoredPlaidAccountIds(connection = {}) {
  return new Set(
    Array.from(connection?._ignoredPlaidAccountIds || [])
      .map(normalizePlaidAccountId)
      .filter(Boolean)
  );
}

function filterIgnoredConnectionAccounts(connection = {}, ignoredAccounts = []) {
  const ignored = getIgnoredPlaidAccountIds(connection);
  const locallyFiltered = ignored.size === 0
    ? dedupeConnectionAccounts(connection.accounts || [])
    : dedupeConnectionAccounts(connection.accounts || []).filter(
    account => !ignored.has(normalizePlaidAccountId(account?.plaidAccountId || account?.id))
  );
  return filterIgnoredPlaidConnectionAccounts({ ...connection, accounts: locallyFiltered }, ignoredAccounts);
}

const INSTITUTION_ALIASES = {
  "american express": "American Express", "american express card": "American Express", amex: "American Express", "bank of america": "Bank of America",
  barclays: "Barclays", "barclays bank": "Barclays", "barclays - cards": "Barclays", "barclays card": "Barclays", "barclays cards": "Barclays", "barclays us": "Barclays", "barclays bank delaware": "Barclays",
  "capital one": "Capital One", "capital one 360": "Capital One", "capital one checking": "Capital One", "capital one savings": "Capital One", "360 checking": "Capital One", "360 savings": "Capital One", "360 performance savings": "Capital One",
  chase: "Chase", "jpmorgan chase": "Chase", "chase bank": "Chase", citibank: "Citi", citi: "Citi", "citi cards": "Citi", "citibank online": "Citi", "citibank na": "Citi", citicards: "Citi", "citi retail services": "Citi",
  discover: "Discover", "discover bank": "Discover", "discover financial": "Discover", fnbo: "FNBO", "first national bank of omaha": "FNBO", "goldman sachs": "Goldman Sachs", "marcus by goldman sachs": "Goldman Sachs", "goldman sachs bank usa": "Goldman Sachs", hsbc: "HSBC", "hsbc bank": "HSBC",
  "navy federal": "Navy Federal", "navy federal credit union": "Navy Federal", penfed: "PenFed", "pentagon federal credit union": "PenFed", "penfed credit union": "PenFed", synchrony: "Synchrony", "synchrony bank": "Synchrony", "synchrony financial": "Synchrony", "td bank": "TD Bank", "td bank na": "TD Bank",
  "us bank": "US Bank", "u.s. bank": "US Bank", "us bank na": "US Bank", usaa: "USAA", "usaa savings bank": "USAA", "usaa federal savings bank": "USAA", "wells fargo": "Wells Fargo", "wells fargo bank": "Wells Fargo", ally: "Ally", "ally bank": "Ally", "ally financial": "Ally",
};

function normalizeInstitution(plaidName) {
  if (!plaidName) return null;
  const lower = plaidName.toLowerCase().trim();

  // Exact match
  if (INSTITUTION_ALIASES[lower]) return INSTITUTION_ALIASES[lower];

  // Fuzzy fallback: strip common Plaid suffixes and try again
  const stripped = lower
    .replace(/\s*-\s*(cards?|online|banking|credit|na|bank)$/i, "")
    .replace(/\s+(credit union|bank|na|financial|card services?|savings bank|online)$/i, "")
    .trim();
  if (stripped !== lower && INSTITUTION_ALIASES[stripped]) return INSTITUTION_ALIASES[stripped];

  // Last resort: check if any alias key is a prefix of the Plaid name
  for (const [alias, canonical] of Object.entries(INSTITUTION_ALIASES)) {
    if (lower.startsWith(alias + " ") || lower.startsWith(alias + "-")) return canonical;
  }

  return plaidName;
}

function normText(v) {
  return String(v || "")
    .toLowerCase()
    .trim();
}

function normDigits(v) {
  return String(v || "").replace(/\D/g, "");
}

function getPlaidCreditLimitCacheKey(institutionName, mask) {
  const normalizedInstitution = normText(normalizeInstitution(institutionName) || institutionName);
  const last4 = normDigits(mask).slice(-4);
  if (!normalizedInstitution || !last4) return null;
  return `${normalizedInstitution}::${last4}`;
}

export function hydrateConnectionWithCachedCreditLimits(connection, cache = {}) {
  if (!connection || !Array.isArray(connection.accounts)) return connection;
  for (const acct of connection.accounts) {
    if (acct?.type !== "credit") continue;
    const key = getPlaidCreditLimitCacheKey(connection.institutionName, acct.mask);
    if (!key) continue;
    const cachedLimit = toFiniteMoney(cache[key]);
    if (cachedLimit == null || cachedLimit <= 0) continue;
    acct.balance = normalizePlaidBalanceSnapshot(acct.balance, { limit: cachedLimit }, { deriveLimit: true });
  }
  return connection;
}

export function collectConnectionCreditLimits(connection, existingCache = {}) {
  const nextCache = { ...(existingCache || {}) };
  if (!connection || !Array.isArray(connection.accounts)) return nextCache;
  for (const acct of connection.accounts) {
    if (acct?.type !== "credit") continue;
    const key = getPlaidCreditLimitCacheKey(connection.institutionName, acct.mask);
    const limit = toFiniteMoney(acct?.balance?.limit);
    if (!key || limit == null || limit <= 0) continue;
    nextCache[key] = limit;
  }
  return nextCache;
}

async function reconcileConnectionCreditLimitCache(connection) {
  const currentCache = ((await db.get(PLAID_CREDIT_LIMIT_CACHE_KEY)) || {});
  hydrateConnectionWithCachedCreditLimits(connection, currentCache);
  const nextCache = collectConnectionCreditLimits(connection, currentCache);
  if (JSON.stringify(nextCache) !== JSON.stringify(currentCache)) {
    await db.set(PLAID_CREDIT_LIMIT_CACHE_KEY, nextCache);
  }
}

/**
 * Fetch fresh balances for a connection from Plaid.
 * Our backend calls Plaid's /accounts/balance/get.
 */
export async function fetchBalances(connectionId, retryCountOrOptions = 0, maybeOptions = {}) {
  const { retryCount, options } = normalizeSyncFetchArgs(retryCountOrOptions, maybeOptions);
  const maxRetries = getSyncStatusMaxRetries(options);
  const disconnectedItemIds = await getDisconnectedPlaidItemIds();
  if (disconnectedItemIds.has(String(connectionId || "").trim())) {
    throw new Error(`Connection ${connectionId} was disconnected`);
  }
  const conns = await getConnections();
  const conn = conns.find(c => c.id === connectionId);
  if (!conn) throw new Error(`Connection ${connectionId} not found`);
  conn.accounts = filterIgnoredConnectionAccounts(conn);

  const data = await fetchCachedSyncStatus();
  if (!data.hasData) {
    if (retryCount < maxRetries) {
      const backoffMs = Math.min(2000 * Math.pow(2, Math.floor(retryCount / 3)), 8000);
      void log.info("plaid", `No pre-fetched sync data available for connection ${connectionId} yet. Retrying in ${backoffMs}ms (attempt ${retryCount + 1}/${maxRetries})...`);
      await new Promise(resolve => setTimeout(resolve, backoffMs));
      const latestDisconnectedItemIds = await getDisconnectedPlaidItemIds();
      if (latestDisconnectedItemIds.has(String(connectionId || "").trim())) {
        throw new Error(`Connection ${connectionId} was disconnected`);
      }
      return fetchBalances(connectionId, retryCount + 1, options);
    }
    void log.info("plaid", `No pre-fetched sync data available for connection ${connectionId} yet. Waiting for Webhook.`);
    markConnectionPendingSync(conn);
    await saveConnections(conns);
    return { ...conn };
  }

  const { accounts } = data.balances || { accounts: [] };
  const balanceFreshness =
    data.sync_freshness?.[connectionId]?.balances ||
    data.last_synced_at ||
    new Date().toISOString();

  // Only accounts present in this payload receive a new balance-observation timestamp.
  // A connection-level refresh must not restamp an omitted account's cached balance.
  conn.accounts = applyFreshAccountBalanceSnapshots(conn.accounts, accounts, balanceFreshness);
  for (const acct of conn.accounts) {
    if (String(acct?.balanceObservedAt || "") === String(balanceFreshness)) {
      void log.info("plaid", 
        `  → ${acct.name}: bal=${acct.balance?.current}, limit=${acct.balance?.limit}, avail=${acct.balance?.available}`
      );
    }
  }
  await reconcileConnectionCreditLimitCache(conn);
  conn.lastSync = balanceFreshness;
  conn._needsReconnect = false;
  clearConnectionPendingSync(conn);
  await saveConnections(conns);

  return conn;
}

/**
 * Fetch balances for ALL connections.
 */
export async function fetchAllBalances() {
  const conns = await getConnections();
  const results = [];
  for (const conn of conns) {
    try {
      results.push(await fetchBalances(conn.id));
    } catch (e) {
      results.push({ ...conn, _error: e.message });
    }
  }
  return results;
}

// ─── Liabilities Fetching (Credit Card Metadata) ─────────────

/**
 * Fetch credit card liabilities for a connection from Plaid.
 * Returns enriched metadata: APR, statement close date, payment due date,
 * minimum payment, last payment amount/date.
 *
 * Plaid's /liabilities/get response shape for credit cards:
 *   liabilities.credit[]: { account_id, aprs[], last_payment_amount,
 *     last_payment_date, last_statement_balance, last_statement_issue_date,
 *     minimum_payment_amount, next_payment_due_date }
 */
export async function fetchLiabilities(connectionId, retryCountOrOptions = 0, maybeOptions = {}) {
  const { retryCount, options } = normalizeSyncFetchArgs(retryCountOrOptions, maybeOptions);
  const maxRetries = getSyncStatusMaxRetries(options);
  const disconnectedItemIds = await getDisconnectedPlaidItemIds();
  if (disconnectedItemIds.has(String(connectionId || "").trim())) {
    throw new Error(`Connection ${connectionId} was disconnected`);
  }
  const conns = await getConnections();
  const conn = conns.find(c => c.id === connectionId);
  if (!conn) throw new Error("Connection not found");
  conn.accounts = filterIgnoredConnectionAccounts(conn);

  const res = await fetchPlaidBackend(`${API_BASE}/api/sync/status`, {
    method: "POST",
    body: JSON.stringify({}),
  }, {
    timeoutMs: SYNC_STATUS_TIMEOUT_MS,
    authBootstrapTimeoutMs: LINK_TOKEN_TIMEOUT_MS,
  });
  if (!res.ok) throw new Error(`Liabilities fetch failed: ${res.status}`);
  const data = await res.json();
  if (!data.hasData) {
    if (retryCount < maxRetries) {
      const backoffMs = Math.min(2000 * Math.pow(2, Math.floor(retryCount / 3)), 8000);
      void log.info("plaid", `No liability sync data for ${connectionId} yet. Retrying in ${backoffMs}ms (attempt ${retryCount + 1}/${maxRetries})...`);
      await new Promise(resolve => setTimeout(resolve, backoffMs));
      const latestDisconnectedItemIds = await getDisconnectedPlaidItemIds();
      if (latestDisconnectedItemIds.has(String(connectionId || "").trim())) {
        throw new Error(`Connection ${connectionId} was disconnected`);
      }
      return fetchLiabilities(connectionId, retryCount + 1, options);
    }
    markConnectionPendingSync(conn);
    await saveConnections(conns);
    return { ...conn };
  }

  // Plaid returns { liabilities: { credit: [...], student: [...], mortgage: [...] }, accounts: [...] }
  const creditLiabilities = data.liabilities?.liabilities?.credit || [];
  const studentLiabilities = data.liabilities?.liabilities?.student || [];
  const mortgageLiabilities = data.liabilities?.liabilities?.mortgage || [];
  const liabilityAccounts = data.liabilities?.accounts || [];

  // Store liabilities data on matching connection accounts
  for (const acct of conn.accounts) {
    if (acct.type !== "credit") continue;
    const liabilityAccount = liabilityAccounts.find(a => a.account_id === acct.plaidAccountId);
    if (liabilityAccount?.balances) {
      acct.balance = normalizePlaidBalanceSnapshot(liabilityAccount.balances, acct.balance, { deriveLimit: true });
      void log.info("plaid",
        `  → liability account ${acct.name}: bal=${acct.balance?.current}, limit=${acct.balance?.limit}, avail=${acct.balance?.available}`
      );
    }
    const liability = creditLiabilities.find(l => l.account_id === acct.plaidAccountId);
    if (liability) {
      acct.liability = {
        // APR: Plaid returns an array of APR breakdowns (purchase, balance_transfer, cash_advance)
        aprs: (liability.aprs || []).map(a => ({
          type: a.apr_type, // "purchase_apr" | "balance_transfer_apr" | "cash_advance_apr"
          percentage: a.apr_percentage,
          balanceSubject: a.balance_subject_to_apr,
        })),
        purchaseApr: (liability.aprs || []).find(a => a.apr_type === "purchase_apr")?.apr_percentage ?? null,
        lastPaymentAmount: liability.last_payment_amount,
        lastPaymentDate: liability.last_payment_date,
        lastStatementBalance: liability.last_statement_balance,
        lastStatementDate: liability.last_statement_issue_date,
        minimumPayment: liability.minimum_payment_amount,
        nextPaymentDueDate: liability.next_payment_due_date,
      };
    }
  }

  // Loan accounts (student / auto / personal / business / mortgage).
  // Balance always comes from the /accounts half of the payload (Phase 1).
  // Phase 2: also map rich terms (APR / minimum / due date) for student & mortgage loans where
  // Plaid provides them. Personal/auto/business loans are usually in NEITHER liability array →
  // they stay balance-only. Every field is nullable; we never invent values.
  for (const acct of conn.accounts) {
    if (acct.type !== "loan") continue;
    const liabilityAccount = liabilityAccounts.find(a => a.account_id === acct.plaidAccountId);
    if (liabilityAccount?.balances) {
      acct.balance = normalizePlaidBalanceSnapshot(liabilityAccount.balances, acct.balance, { deriveLimit: false });
      void log.info("plaid",
        `  → loan account ${acct.name}: bal=${acct.balance?.current}`
      );
    }

    const studentLiability = studentLiabilities.find(l => l.account_id === acct.plaidAccountId);
    if (studentLiability) {
      acct.liability = {
        kind: "student",
        apr: studentLiability.interest_rate_percentage ?? null,
        minimumPayment: studentLiability.minimum_payment_amount ?? null,
        nextPaymentDueDate: studentLiability.next_payment_due_date ?? null,
        repaymentPlan: studentLiability.repayment_plan?.type ?? null,
        loanStatus: studentLiability.loan_status?.type ?? null,
        expectedPayoffDate: studentLiability.expected_payoff_date ?? null,
        outstandingInterest: studentLiability.outstanding_interest_amount ?? null,
      };
      void log.info("plaid",
        `  → student loan ${acct.name}: apr=${acct.liability.apr}, min=${acct.liability.minimumPayment}`
      );
      continue;
    }

    const mortgageLiability = mortgageLiabilities.find(l => l.account_id === acct.plaidAccountId);
    if (mortgageLiability) {
      acct.liability = {
        kind: "mortgage",
        apr: mortgageLiability.interest_rate?.percentage ?? null,
        interestRateType: mortgageLiability.interest_rate?.type ?? null,
        minimumPayment: mortgageLiability.next_monthly_payment ?? null,
        nextPaymentDueDate: mortgageLiability.next_payment_due_date ?? null,
        escrowBalance: mortgageLiability.escrow_balance ?? null,
        maturityDate: mortgageLiability.maturity_date ?? null,
        ytdPrincipalPaid: mortgageLiability.ytd_principal_paid ?? null,
      };
      void log.info("plaid",
        `  → mortgage ${acct.name}: apr=${acct.liability.apr}, payment=${acct.liability.minimumPayment}`
      );
    }
  }
  await reconcileConnectionCreditLimitCache(conn);

  const liabilityFreshness = data.sync_freshness?.[connectionId]?.liabilities || null;
  conn.lastLiabilitySync = liabilityFreshness || conn.lastLiabilitySync || data.last_synced_at || new Date().toISOString();
  conn._needsReconnect = false;
  clearConnectionPendingSync(conn);
  await saveConnections(conns);
  return conn;
}

/**
 * Fetch balances AND liabilities for a connection in parallel.
 * This is the preferred method — one call gets everything.
 */
export async function fetchBalancesAndLiabilities(connectionId, options = {}) {
  // Run sequentially to avoid concurrent read→modify→save race condition.
  // Both functions read connections, modify, and saveConnections();
  // running them in parallel causes the last writer to overwrite the other's changes.
  const balanceResult = await fetchBalances(connectionId, options);
  let pendingSync = Boolean(balanceResult?._pendingSync);
  try {
    const liabilityResult = await fetchLiabilities(connectionId, options);
    pendingSync = pendingSync || Boolean(liabilityResult?._pendingSync);
  } catch (e) {
    void log.warn("plaid", `liabilities skipped for ${connectionId}: ${e.message}`);
  }
  const conns = await getConnections();
  const fresh = conns.find(c => c.id === connectionId);
  if (pendingSync && fresh) {
    markConnectionPendingSync(fresh);
    await saveConnections(conns);
    return { ...fresh };
  }
  return fresh;
}

/**
 * Fetch balances + liabilities for ALL connections in parallel.
 */
export async function fetchAllBalancesAndLiabilities(options = {}) {
  const allowedConnectionIds = new Set(
    Array.from(options.connectionIds || []).map(id => String(id || "").trim()).filter(Boolean)
  );
  const onProgress = typeof options.onProgress === "function" ? options.onProgress : null;
  let conns = await getConnections();
  if (allowedConnectionIds.size > 0) {
    conns = conns.filter(conn => allowedConnectionIds.has(String(conn?.id || "").trim()));
  }

  // Deduplicate only true duplicate items. Separate same-bank logins can legitimately share
  // an institutionId, so same-institution rows must also share at least one account identity.
  const dedupedConnections = [];
  for (const conn of conns) {
    const existingIndex = dedupedConnections.findIndex(existing => {
      if (existing?.id && conn?.id && existing.id === conn.id) return true;
      if (!existing?.institutionId || !conn?.institutionId) return false;
      if (existing.institutionId !== conn.institutionId) return false;
      return connectionAccountsOverlap(existing.accounts || [], conn.accounts || []);
    });
    if (existingIndex < 0) {
      dedupedConnections.push(conn);
      continue;
    }

    const previous = dedupedConnections[existingIndex];
    dedupedConnections[existingIndex] = {
      ...previous,
      ...conn,
      institutionName: conn.institutionName || previous.institutionName,
      institutionId: conn.institutionId || previous.institutionId,
      institutionLogo: conn.institutionLogo || previous.institutionLogo || null,
      accounts: dedupeConnectionAccounts([...(previous.accounts || []), ...(conn.accounts || [])]),
      _needsReconnect: Boolean(previous._needsReconnect || conn._needsReconnect),
      _freeTierPaused: Boolean(previous._freeTierPaused || conn._freeTierPaused),
    };
  }
  if (dedupedConnections.length < conns.length) {
    const removed = conns.length - dedupedConnections.length;
    conns = dedupedConnections;
    await saveConnections(conns);
    void log.warn("plaid", `Deduped overlapping Plaid connections: removed ${removed} duplicate(s), ${conns.length} remaining`);
  }

  const results = [];
  for (let i = 0; i < conns.length; i++) {
    const conn = conns[i];
    onProgress?.({
      phase: "syncing",
      current: i + 1,
      completed: i,
      total: conns.length,
      institutionName: conn.institutionName || "Bank",
    });
    try {
      const result = await fetchBalancesAndLiabilities(conn.id, options);
      results.push(result);
      onProgress?.({
        phase: "syncing",
        current: i + 1,
        completed: i + 1,
        total: conns.length,
        institutionName: conn.institutionName || "Bank",
        result,
      });
    } catch (e) {
      void log.warn("plaid", `sync failed for ${conn.institutionName}: ${e.message}`);
      const result = { ...conn, _error: e.message };
      results.push(result);
      onProgress?.({
        phase: "syncing",
        current: i + 1,
        completed: i + 1,
        total: conns.length,
        institutionName: conn.institutionName || "Bank",
        result,
      });
    }
  }
  return results;
}
