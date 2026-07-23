import { trackPlaidTelemetry } from "../funnelAnalytics.js";
import { getSubscriptionState } from "../subscription.js";

function toFiniteMoney(value) {
  if (value == null || value === "") return null;
  const num = typeof value === "number" ? value : parseFloat(String(value));
  return Number.isFinite(num) ? num : null;
}

function emitManualFallbackTelemetry(context = {}) {
  void (async () => {
    try {
      const subState = await getSubscriptionState().catch(() => null);
      await trackPlaidTelemetry("manual_fallback_used", {
        tier: subState?.tier || "free",
        surface: "portfolio",
        reason: "manual_fallback",
        hasPlaid: true,
        ...context,
      });
    } catch {
      // Manual fallback telemetry is best-effort and must never affect portfolio updates.
    }
  })();
}

function normalizeIdSet(values = []) {
  return new Set(
    Array.from(values || [])
      .map((value) => String(value || "").trim())
      .filter(Boolean)
  );
}

function isDetachedPlaidFallbackRecord(record) {
  const id = String(record?.id || "").trim();
  const detachedReason = String(record?._plaidDetachedReason || "").trim();
  return Boolean(
    record?._plaidManualFallback === true &&
    detachedReason !== "user_keep_manual" &&
    /^plaid_/i.test(id) &&
    !String(record?._plaidConnectionId || "").trim() &&
    !String(record?._plaidAccountId || "").trim()
  );
}

export function materializeManualFallbackForConnections(
  cards = [],
  bankAccounts = [],
  connectionIds = [],
  options = {}
) {
  const keepLinkMetadata = options.keepLinkMetadata !== false;
  const nonCardDebts = Array.isArray(options.nonCardDebts) ? options.nonCardDebts : [];
  const targetConnectionIds = new Set(
    Array.from(connectionIds || [])
      .map((id) => String(id || "").trim())
      .filter(Boolean)
  );

  if (targetConnectionIds.size === 0) {
    return {
      updatedCards: cards,
      updatedBankAccounts: bankAccounts,
      updatedNonCardDebts: nonCardDebts,
      cardsChanged: false,
      bankAccountsChanged: false,
      nonCardDebtsChanged: false,
      changed: false,
    };
  }

  let cardsChanged = false;
  let bankAccountsChanged = false;
  let nonCardDebtsChanged = false;

  const updatedCards = cards.map((card) => {
    const connectionId = String(card?._plaidConnectionId || "").trim();
    if (!connectionId || !targetConnectionIds.has(connectionId)) return card;

    const linkedBalance = toFiniteMoney(card._plaidBalance);
    const nextBalance = linkedBalance ?? toFiniteMoney(card.balance);
    const balanceObservedAt = nextBalance == null
      ? null
      : linkedBalance != null
        ? card._plaidBalanceObservedAt || card._plaidLastSync || null
        : card.balanceObservedAt || null;
    const nextLimit = toFiniteMoney(card._plaidLimit ?? card.limit ?? card.creditLimit);
    const nextCard = {
      ...card,
      balance: nextBalance ?? card.balance ?? null,
      balanceObservedAt,
      limit: nextLimit ?? card.limit ?? null,
      _plaidBalance: null,
      _plaidAvailable: null,
      _plaidBalanceObservedAt: null,
      _plaidLimit: null,
      _plaidManualFallback: true,
      _plaidLiability: null,
      _plaidLastSync: null,
    };

    if (!keepLinkMetadata) {
      nextCard._plaidAccountId = undefined;
      nextCard._plaidConnectionId = undefined;
    }

    if (
      nextCard.balance !== card.balance ||
      nextCard.balanceObservedAt !== card.balanceObservedAt ||
      nextCard.limit !== card.limit ||
      card._plaidBalance != null ||
      card._plaidAvailable != null ||
      card._plaidLimit != null ||
      card._plaidManualFallback !== true ||
      (!keepLinkMetadata && (card._plaidAccountId || card._plaidConnectionId))
    ) {
      cardsChanged = true;
    }

    return nextCard;
  });

  const updatedBankAccounts = bankAccounts.map((account) => {
    const connectionId = String(account?._plaidConnectionId || "").trim();
    if (!connectionId || !targetConnectionIds.has(connectionId)) return account;

    const nextBalance = toFiniteMoney(account._plaidAvailable ?? account._plaidBalance ?? account.balance);
    const nextAccount = {
      ...account,
      balance: nextBalance ?? account.balance ?? null,
      _plaidBalance: null,
      _plaidAvailable: null,
      _plaidManualFallback: true,
      _plaidLastSync: null,
      _plaidBalanceObservedAt: null,
    };

    if (!keepLinkMetadata) {
      nextAccount._plaidAccountId = undefined;
      nextAccount._plaidConnectionId = undefined;
    }

    if (
      nextAccount.balance !== account.balance ||
      account._plaidBalance != null ||
      account._plaidAvailable != null ||
      account._plaidManualFallback !== true ||
      (!keepLinkMetadata && (account._plaidAccountId || account._plaidConnectionId))
    ) {
      bankAccountsChanged = true;
    }

    return nextAccount;
  });

  const updatedNonCardDebts = nonCardDebts.map((debt) => {
    const connectionId = String(debt?._plaidConnectionId || "").trim();
    if (!connectionId || !targetConnectionIds.has(connectionId)) return debt;

    const nextBalance = toFiniteMoney(debt._plaidBalance ?? debt.balance);
    const nextDebt = {
      ...debt,
      balance: nextBalance ?? debt.balance ?? null,
      _plaidBalance: null,
      _plaidManualFallback: true,
      _plaidLastSync: null,
    };

    if (!keepLinkMetadata) {
      nextDebt._plaidAccountId = undefined;
      nextDebt._plaidConnectionId = undefined;
    }

    if (
      nextDebt.balance !== debt.balance ||
      debt._plaidBalance != null ||
      debt._plaidManualFallback !== true ||
      (!keepLinkMetadata && (debt._plaidAccountId || debt._plaidConnectionId))
    ) {
      nonCardDebtsChanged = true;
    }

    return nextDebt;
  });

  const changed = cardsChanged || bankAccountsChanged || nonCardDebtsChanged;
  if (changed) {
    const fallbackCardCount = updatedCards.filter((card) => card?._plaidManualFallback === true).length;
    const fallbackBankCount = updatedBankAccounts.filter((account) => account?._plaidManualFallback === true).length;
    const fallbackDebtCount = updatedNonCardDebts.filter((debt) => debt?._plaidManualFallback === true).length;
    emitManualFallbackTelemetry({
      reason: keepLinkMetadata ? "plaid_unavailable" : "plaid_bypassed",
      recordType: fallbackCardCount > 0 && (fallbackBankCount > 0 || fallbackDebtCount > 0)
        ? "portfolio_account"
        : fallbackCardCount > 0
          ? "card"
          : fallbackBankCount > 0
            ? "bank_account"
            : "debt",
      count: fallbackCardCount + fallbackBankCount + fallbackDebtCount,
    });
  }

  return {
    updatedCards,
    updatedBankAccounts,
    updatedNonCardDebts,
    cardsChanged,
    bankAccountsChanged,
    nonCardDebtsChanged,
    changed,
  };
}

export function removeDisconnectedPlaidPortfolioRecords(
  cards = [],
  bankAccounts = [],
  plaidInvestments = [],
  connectionIds = [],
  options = {}
) {
  const targetConnectionIds = normalizeIdSet(connectionIds);
  const removeDetachedManualFallbacks = options.removeDetachedManualFallbacks === true;
  const nonCardDebts = Array.isArray(options.nonCardDebts) ? options.nonCardDebts : [];

  if (targetConnectionIds.size === 0 && !removeDetachedManualFallbacks) {
    return {
      updatedCards: cards,
      updatedBankAccounts: bankAccounts,
      updatedPlaidInvestments: plaidInvestments,
      updatedNonCardDebts: nonCardDebts,
      cardsChanged: false,
      bankAccountsChanged: false,
      plaidInvestmentsChanged: false,
      nonCardDebtsChanged: false,
      removedCards: 0,
      removedBankAccounts: 0,
      removedPlaidInvestments: 0,
      removedNonCardDebts: 0,
    };
  }

  let cardsChanged = false;
  let bankAccountsChanged = false;
  let plaidInvestmentsChanged = false;
  let nonCardDebtsChanged = false;
  let removedCards = 0;
  let removedBankAccounts = 0;
  let removedPlaidInvestments = 0;
  let removedNonCardDebts = 0;

  const shouldRemoveRecord = (record) => {
    const connectionId = String(record?._plaidConnectionId || "").trim();
    if (connectionId && targetConnectionIds.has(connectionId)) return true;
    return removeDetachedManualFallbacks && isDetachedPlaidFallbackRecord(record);
  };

  const updatedCards = cards.filter((card) => {
    const shouldRemove = shouldRemoveRecord(card);
    if (shouldRemove) {
      cardsChanged = true;
      removedCards += 1;
    }
    return !shouldRemove;
  });

  const updatedBankAccounts = bankAccounts.filter((account) => {
    const shouldRemove = shouldRemoveRecord(account);
    if (shouldRemove) {
      bankAccountsChanged = true;
      removedBankAccounts += 1;
    }
    return !shouldRemove;
  });

  const updatedPlaidInvestments = plaidInvestments.filter((investment) => {
    const shouldRemove = shouldRemoveRecord(investment);
    if (shouldRemove) {
      plaidInvestmentsChanged = true;
      removedPlaidInvestments += 1;
    }
    return !shouldRemove;
  });

  const updatedNonCardDebts = nonCardDebts.filter((debt) => {
    const shouldRemove = shouldRemoveRecord(debt);
    if (shouldRemove) {
      nonCardDebtsChanged = true;
      removedNonCardDebts += 1;
    }
    return !shouldRemove;
  });

  return {
    updatedCards,
    updatedBankAccounts,
    updatedPlaidInvestments,
    updatedNonCardDebts,
    cardsChanged,
    bankAccountsChanged,
    plaidInvestmentsChanged,
    nonCardDebtsChanged,
    removedCards,
    removedBankAccounts,
    removedPlaidInvestments,
    removedNonCardDebts,
  };
}

export function getConnectionPlaidAccountIds(connection = {}) {
  return new Set(
    Array.from(connection?.accounts || [])
      .map((account) => String(account?.plaidAccountId || "").trim())
      .filter(Boolean)
  );
}

function recordBelongsToConnection(record, connectionId, plaidAccountIds) {
  const recordConnectionId = String(record?._plaidConnectionId || "").trim();
  const recordPlaidAccountId = String(record?._plaidAccountId || "").trim();
  if (connectionId && recordConnectionId === connectionId) return true;
  if (recordPlaidAccountId && plaidAccountIds.has(recordPlaidAccountId)) return true;
  return false;
}

export function disconnectConnectionPortfolioRecords(
  connection,
  cards = [],
  bankAccounts = [],
  plaidInvestments = [],
  options = {}
) {
  const connectionId = String(connection?.id || "").trim();
  const plaidAccountIds = getConnectionPlaidAccountIds(connection);
  const removeLinkedRecords = options.removeLinkedRecords === true;
  const nonCardDebts = Array.isArray(options.nonCardDebts) ? options.nonCardDebts : [];

  let cardsChanged = false;
  let bankAccountsChanged = false;
  let plaidInvestmentsChanged = false;
  let nonCardDebtsChanged = false;
  let removedCards = 0;
  let removedBankAccounts = 0;
  let removedPlaidInvestments = 0;
  let removedNonCardDebts = 0;

  const updatedCards = removeLinkedRecords
    ? cards.filter((card) => {
        const shouldRemove = recordBelongsToConnection(card, connectionId, plaidAccountIds);
        if (shouldRemove) {
          removedCards += 1;
          cardsChanged = true;
        }
        return !shouldRemove;
      })
    : cards.map((card) => {
        if (!recordBelongsToConnection(card, connectionId, plaidAccountIds)) return card;
        cardsChanged = true;
        const linkedBalance = toFiniteMoney(card._plaidBalance);
        const nextBalance = linkedBalance ?? toFiniteMoney(card.balance);
        const balanceObservedAt = nextBalance == null
          ? null
          : linkedBalance != null
            ? card._plaidBalanceObservedAt || card._plaidLastSync || null
            : card.balanceObservedAt || null;
        return {
          ...card,
          balance: nextBalance ?? card.balance ?? null,
          balanceObservedAt,
          limit: toFiniteMoney(card._plaidLimit ?? card.limit ?? card.creditLimit) ?? card.limit ?? null,
          _plaidBalance: null,
          _plaidAvailable: null,
          _plaidBalanceObservedAt: null,
          _plaidLimit: null,
          _plaidManualFallback: true,
          _plaidDetachedReason: "user_keep_manual",
          _plaidDetachedAt: new Date().toISOString(),
          _plaidLiability: null,
          _plaidLastSync: null,
          _plaidAccountId: undefined,
          _plaidConnectionId: undefined,
        };
      });

  const updatedBankAccounts = removeLinkedRecords
    ? bankAccounts.filter((account) => {
        const shouldRemove = recordBelongsToConnection(account, connectionId, plaidAccountIds);
        if (shouldRemove) {
          removedBankAccounts += 1;
          bankAccountsChanged = true;
        }
        return !shouldRemove;
      })
    : bankAccounts.map((account) => {
        if (!recordBelongsToConnection(account, connectionId, plaidAccountIds)) return account;
        bankAccountsChanged = true;
        return {
          ...account,
          balance: toFiniteMoney(account._plaidAvailable ?? account._plaidBalance ?? account.balance) ?? account.balance ?? null,
          _plaidBalance: null,
          _plaidAvailable: null,
          _plaidManualFallback: true,
          _plaidDetachedReason: "user_keep_manual",
          _plaidDetachedAt: new Date().toISOString(),
          _plaidLastSync: null,
          _plaidBalanceObservedAt: null,
          _plaidAccountId: undefined,
          _plaidConnectionId: undefined,
        };
      });

  const updatedPlaidInvestments = plaidInvestments.filter((investment) => {
    const shouldRemove = recordBelongsToConnection(investment, connectionId, plaidAccountIds);
    if (shouldRemove) {
      removedPlaidInvestments += 1;
      plaidInvestmentsChanged = true;
    }
    return !shouldRemove;
  });

  const updatedNonCardDebts = removeLinkedRecords
    ? nonCardDebts.filter((debt) => {
        const shouldRemove = recordBelongsToConnection(debt, connectionId, plaidAccountIds);
        if (shouldRemove) {
          removedNonCardDebts += 1;
          nonCardDebtsChanged = true;
        }
        return !shouldRemove;
      })
    : nonCardDebts.map((debt) => {
        if (!recordBelongsToConnection(debt, connectionId, plaidAccountIds)) return debt;
        nonCardDebtsChanged = true;
        return {
          ...debt,
          balance: toFiniteMoney(debt._plaidBalance ?? debt.balance) ?? debt.balance ?? null,
          _plaidBalance: null,
          _plaidManualFallback: true,
          _plaidDetachedReason: "user_keep_manual",
          _plaidDetachedAt: new Date().toISOString(),
          _plaidLastSync: null,
          _plaidAccountId: undefined,
          _plaidConnectionId: undefined,
        };
      });

  if (!removeLinkedRecords && (cardsChanged || bankAccountsChanged || nonCardDebtsChanged)) {
    const keptCount =
      updatedCards.filter((card) => card?._plaidManualFallback === true && card?._plaidDetachedReason === "user_keep_manual").length +
      updatedBankAccounts.filter((account) => account?._plaidManualFallback === true && account?._plaidDetachedReason === "user_keep_manual").length +
      updatedNonCardDebts.filter((debt) => debt?._plaidManualFallback === true && debt?._plaidDetachedReason === "user_keep_manual").length;
    if (keptCount > 0) {
      emitManualFallbackTelemetry({
        reason: "disconnected_keep_manual",
        recordType: "portfolio_account",
        count: keptCount,
      });
    }
  }

  return {
    updatedCards,
    updatedBankAccounts,
    updatedPlaidInvestments,
    updatedNonCardDebts,
    cardsChanged,
    bankAccountsChanged,
    plaidInvestmentsChanged,
    nonCardDebtsChanged,
    removedCards,
    removedBankAccounts,
    removedPlaidInvestments,
    removedNonCardDebts,
  };
}
