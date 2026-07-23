import { normalizePlaidBalanceSnapshot } from "./balanceSnapshot.js";

function addDerivedPortfolioConnection(map, connectionId, institutionName, account) {
  const id = String(connectionId || "").trim();
  if (!id) return;
  const existing = map.get(id) || {
    id,
    institutionName: institutionName || "Linked bank",
    accounts: [],
  };
  existing.institutionName = existing.institutionName || institutionName || "Linked bank";
  const accountKey = String(account?.plaidAccountId || account?.id || "").trim();
  if (accountKey && !(existing.accounts || []).some(item => String(item?.plaidAccountId || item?.id || "") === accountKey)) {
    existing.accounts = [...(existing.accounts || []), account];
  }
  map.set(id, existing);
}

export function deriveConnectionInventoryFromPortfolio(cards = [], bankAccounts = [], plaidInvestments = []) {
  const map = new Map();
  (Array.isArray(cards) ? cards : []).forEach(card => {
    addDerivedPortfolioConnection(
      map,
      card?._plaidConnectionId,
      card?.institution || card?.issuer || "Card issuer",
      {
        id: card?._plaidAccountId || card?.id,
        plaidAccountId: card?._plaidAccountId || null,
        linkedCardId: card?.id || null,
      }
    );
  });
  (Array.isArray(bankAccounts) ? bankAccounts : []).forEach(account => {
    addDerivedPortfolioConnection(
      map,
      account?._plaidConnectionId,
      account?.bank || "Linked bank",
      {
        id: account?._plaidAccountId || account?.id,
        plaidAccountId: account?._plaidAccountId || null,
        linkedBankAccountId: account?.id || null,
      }
    );
  });
  (Array.isArray(plaidInvestments) ? plaidInvestments : []).forEach(account => {
    addDerivedPortfolioConnection(
      map,
      account?._plaidConnectionId,
      account?.institution || "Investment account",
      {
        id: account?._plaidAccountId || account?.id,
        plaidAccountId: account?._plaidAccountId || null,
        linkedInvestmentId: account?.id || null,
      }
    );
  });
  return Array.from(map.values());
}

function normalizeTrustedPlaidConnectionIds(ids = []) {
  if (ids instanceof Set) {
    return new Set(Array.from(ids).map(id => String(id || "").trim()).filter(Boolean));
  }
  return new Set((Array.isArray(ids) ? ids : []).map(id => String(id || "").trim()).filter(Boolean));
}

function normalizeConnectionAccountId(account) {
  return String(account?.plaidAccountId || account?.id || account?.accountId || "").trim();
}

function shouldRepairPlaidPortfolioLink(connection, trustedConnectionIds) {
  const connectionId = String(connection?.id || "").trim();
  if (!connectionId) return false;
  if (trustedConnectionIds?.size > 0 && !trustedConnectionIds.has(connectionId) && !connection?._serverBacked) return false;
  if (connection?._needsReconnect || connection?._freeTierPaused || connection?._serverItemError) return false;
  if (connection?._serverOnly && (!Array.isArray(connection.accounts) || connection.accounts.length === 0)) return false;
  return true;
}

function getConnectionRepairIds(connection = {}) {
  return Array.from(new Set([
    String(connection?.id || "").trim(),
    ...(Array.isArray(connection?._previousPlaidConnectionIds)
      ? connection._previousPlaidConnectionIds.map(id => String(id || "").trim())
      : []),
  ].filter(Boolean)));
}

function buildRepairableConnectionAccountIndex(connections = [], trustedConnectionIds = new Set()) {
  const accountIndex = new Map();
  (Array.isArray(connections) ? connections : []).forEach((connection, connectionIndex) => {
    if (!shouldRepairPlaidPortfolioLink(connection, trustedConnectionIds)) return;
    const repairConnectionIds = getConnectionRepairIds(connection);
    (Array.isArray(connection.accounts) ? connection.accounts : []).forEach((account, accountIndexInConnection) => {
      const accountId = normalizeConnectionAccountId(account);
      if (!accountId) return;
      for (const repairConnectionId of repairConnectionIds) {
        accountIndex.set(`${repairConnectionId}|${accountId}`, {
          account,
          connection,
          connectionIndex,
          accountIndex: accountIndexInConnection,
        });
      }
    });
  });
  return accountIndex;
}

function cloneConnectionsForRepair(connections = []) {
  return (Array.isArray(connections) ? connections : []).map(connection => ({
    ...connection,
    accounts: Array.isArray(connection?.accounts)
      ? connection.accounts.map(account => ({ ...account }))
      : connection?.accounts,
  }));
}

export function reconcileHealthyPlaidPortfolioLinks(connections = [], cards = [], bankAccounts = [], plaidInvestments = [], options = {}) {
  const trustedConnectionIds = normalizeTrustedPlaidConnectionIds(options.trustedConnectionIds);
  const updatedConnections = cloneConnectionsForRepair(connections);
  const accountIndex = buildRepairableConnectionAccountIndex(updatedConnections, trustedConnectionIds);
  const repairedKeys = new Set();
  let connectionsChanged = false;

  const updatedCards = (Array.isArray(cards) ? cards : []).map(card => {
    const connectionId = String(card?._plaidConnectionId || "").trim();
    const accountId = String(card?._plaidAccountId || "").trim();
    if (!card?._plaidManualFallback || !connectionId || !accountId) return card;
    const match = accountIndex.get(`${connectionId}|${accountId}`);
    if (!match) return card;

    const plaidBalance = normalizePlaidBalanceSnapshot(match.account?.balance, {
      current: card._plaidBalance ?? card.balance,
      available: card._plaidAvailable,
      limit: card._plaidLimit ?? card.limit ?? card.creditLimit,
    }, { deriveLimit: true });
    const nextCard = {
      ...card,
      _plaidManualFallback: false,
      _plaidAccountId: accountId,
      _plaidConnectionId: match.connection.id || connectionId,
      _plaidLastSync: match.connection.lastSync || match.connection.lastLiabilitySync || card._plaidLastSync,
    };
    if (plaidBalance.current !== null && plaidBalance.current !== undefined) nextCard._plaidBalance = plaidBalance.current;
    if (plaidBalance.available !== null && plaidBalance.available !== undefined) nextCard._plaidAvailable = plaidBalance.available;
    if (plaidBalance.limit !== null && plaidBalance.limit !== undefined) nextCard._plaidLimit = plaidBalance.limit;

    const linkedAccount = updatedConnections[match.connectionIndex]?.accounts?.[match.accountIndex];
    if (linkedAccount && linkedAccount.linkedCardId !== card.id) {
      linkedAccount.linkedCardId = card.id;
      connectionsChanged = true;
    }
    repairedKeys.add(`card:${card.id}`);
    return nextCard;
  });

  const updatedBankAccounts = (Array.isArray(bankAccounts) ? bankAccounts : []).map(account => {
    const connectionId = String(account?._plaidConnectionId || "").trim();
    const accountId = String(account?._plaidAccountId || "").trim();
    if (!account?._plaidManualFallback || !connectionId || !accountId) return account;
    const match = accountIndex.get(`${connectionId}|${accountId}`);
    if (!match) return account;

    const nextAccount = {
      ...account,
      _plaidManualFallback: false,
      _plaidAccountId: accountId,
      _plaidConnectionId: match.connection.id || connectionId,
      _plaidLastSync: match.connection.lastSync || account._plaidLastSync,
      _plaidBalanceObservedAt:
        match.account?.balanceObservedAt ?? account._plaidBalanceObservedAt ?? null,
    };
    if (match.account?.balance?.current !== null && match.account?.balance?.current !== undefined) {
      nextAccount._plaidBalance = match.account.balance.current;
    }
    if (match.account?.balance?.available !== null && match.account?.balance?.available !== undefined) {
      nextAccount._plaidAvailable = match.account.balance.available;
    }

    const linkedAccount = updatedConnections[match.connectionIndex]?.accounts?.[match.accountIndex];
    if (linkedAccount && linkedAccount.linkedBankAccountId !== account.id) {
      linkedAccount.linkedBankAccountId = account.id;
      connectionsChanged = true;
    }
    repairedKeys.add(`bank:${account.id}`);
    return nextAccount;
  });

  const updatedPlaidInvestments = (Array.isArray(plaidInvestments) ? plaidInvestments : []).map(investment => {
    const connectionId = String(investment?._plaidConnectionId || "").trim();
    const accountId = String(investment?._plaidAccountId || "").trim();
    if (!investment?._plaidManualFallback || !connectionId || !accountId) return investment;
    const match = accountIndex.get(`${connectionId}|${accountId}`);
    if (!match) return investment;

    const nextInvestment = {
      ...investment,
      _plaidManualFallback: false,
      _plaidAccountId: accountId,
      _plaidConnectionId: match.connection.id || connectionId,
      _plaidLastSync: match.connection.lastSync || investment._plaidLastSync,
    };
    if (match.account?.balance?.current !== null && match.account?.balance?.current !== undefined) {
      nextInvestment._plaidBalance = match.account.balance.current;
    }

    const linkedAccount = updatedConnections[match.connectionIndex]?.accounts?.[match.accountIndex];
    if (linkedAccount && linkedAccount.linkedInvestmentId !== investment.id) {
      linkedAccount.linkedInvestmentId = investment.id;
      connectionsChanged = true;
    }
    repairedKeys.add(`investment:${investment.id}`);
    return nextInvestment;
  });

  const cardsChanged = updatedCards.some((card, index) => card !== cards[index]);
  const bankAccountsChanged = updatedBankAccounts.some((account, index) => account !== bankAccounts[index]);
  const plaidInvestmentsChanged = updatedPlaidInvestments.some((account, index) => account !== plaidInvestments[index]);

  return {
    updatedCards,
    updatedBankAccounts,
    updatedPlaidInvestments,
    updatedConnections,
    cardsChanged,
    bankAccountsChanged,
    plaidInvestmentsChanged,
    connectionsChanged,
    repairedCount: repairedKeys.size,
  };
}
