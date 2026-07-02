import {
  FREE_PLAID_CONNECTION_SWITCH_COOLDOWN_MS,
  PLAID_MANUAL_SYNC_COOLDOWNS,
  getConnections,
  getDisconnectedPlaidItemIds,
  getIgnoredPlaidAccounts,
  getPreferredFreeConnectionId,
  getPreferredFreeConnectionSwitchCooldownRemaining,
  saveConnections,
  setPreferredFreeConnectionId,
  shouldEnforcePreferredFreeConnectionSwitchCooldown,
} from "./connectionState.js";
import {
  disconnectConnectionPortfolioRecords,
  getConnectionPlaidAccountIds,
  materializeManualFallbackForConnections,
  removeDisconnectedPlaidPortfolioRecords,
} from "./connectionPortfolio.js";
import { connectBank, reconnectBank } from "./link.js";
import { describePlaidLinkFailure, mapPlaidLinkFailure } from "./linkRepair.js";
import {
  applyBalanceSync,
  autoMatchAccounts,
  dedupePlaidPortfolioRecords,
  ensureConnectionAccountsPresent,
  reassignStoredPlaidLink,
  saveConnectionLinks,
} from "./matching.js";
import {
  collectConnectionCreditLimits,
  fetchAllBalances,
  fetchAllBalancesAndLiabilities,
  fetchBalances,
  fetchBalancesAndLiabilities,
  fetchLiabilities,
  hydrateConnectionWithCachedCreditLimits,
} from "./syncBalances.js";
import { forceBackendSync, maintainBackendSync } from "./syncBackend.js";
import {
  fetchInvestmentHoldings,
  mergeInvestmentHoldingsIntoPlaidInvestments,
} from "./investments.js";
import {
  filterDisconnectedPlaidServerItems,
  mergeServerPlaidItemInventory,
  reconcileHealthyPlaidPortfolioLinks,
  reconcilePlaidConnectionAccess,
} from "./inventory.js";
import {
  purgeBrokenConnections,
  purgeStoredTransactionsForConnection,
  purgeStoredTransactionsForPlaidAccountIds,
  removeConnection,
} from "./accountLifecycle.js";
import { reviewPlaidDuplicateCandidates } from "../plaidDuplicateResolution.js";

export {
  FREE_PLAID_CONNECTION_SWITCH_COOLDOWN_MS,
  PLAID_MANUAL_SYNC_COOLDOWNS,
  applyBalanceSync,
  autoMatchAccounts,
  collectConnectionCreditLimits,
  connectBank,
  dedupePlaidPortfolioRecords,
  describePlaidLinkFailure,
  disconnectConnectionPortfolioRecords,
  ensureConnectionAccountsPresent,
  fetchAllBalances,
  fetchAllBalancesAndLiabilities,
  fetchBalances,
  fetchBalancesAndLiabilities,
  fetchInvestmentHoldings,
  fetchLiabilities,
  filterDisconnectedPlaidServerItems,
  forceBackendSync,
  getConnectionPlaidAccountIds,
  getConnections,
  getDisconnectedPlaidItemIds,
  getIgnoredPlaidAccounts,
  getPreferredFreeConnectionId,
  getPreferredFreeConnectionSwitchCooldownRemaining,
  hydrateConnectionWithCachedCreditLimits,
  maintainBackendSync,
  mapPlaidLinkFailure,
  materializeManualFallbackForConnections,
  mergeInvestmentHoldingsIntoPlaidInvestments,
  mergeServerPlaidItemInventory,
  purgeBrokenConnections,
  purgeStoredTransactionsForConnection,
  purgeStoredTransactionsForPlaidAccountIds,
  reassignStoredPlaidLink,
  reconcileHealthyPlaidPortfolioLinks,
  reconcilePlaidConnectionAccess,
  reconnectBank,
  removeConnection,
  removeDisconnectedPlaidPortfolioRecords,
  reviewPlaidDuplicateCandidates,
  saveConnectionLinks,
  saveConnections,
  setPreferredFreeConnectionId,
  shouldEnforcePreferredFreeConnectionSwitchCooldown,
};
