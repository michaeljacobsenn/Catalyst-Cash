import { applyMoveAssignment, resolveMoveAction } from "./moveSemantics.js";

function toAmount(value) {
  if (value == null || value === "") return 0;
  const number = typeof value === "number" ? value : parseFloat(String(value).replace(/,/g, ""));
  return Number.isFinite(number) ? number : 0;
}

function isManualBank(account) {
  return !account?._plaidAccountId || Boolean(account?._plaidManualFallback);
}

function getSingleManualCheckingAccount(bankAccounts = []) {
  const manualChecking = bankAccounts.filter(
    (account) => isManualBank(account) && String(account.accountType || "").toLowerCase() === "checking"
  );
  return manualChecking.length === 1 ? manualChecking[0] : null;
}

function getSingleManualSavingsAccount(bankAccounts = []) {
  const manualSavings = bankAccounts.filter(
    (account) => isManualBank(account) && String(account.accountType || "").toLowerCase() === "savings"
  );
  return manualSavings.length === 1 ? manualSavings[0] : null;
}

function createInverseRecorder() {
  const inverse = {
    cards: [],
    bankAccounts: [],
    financialConfig: {
      fields: [],
      nonCardDebts: [],
    },
  };
  const seen = {
    cards: new Set(),
    bankAccounts: new Set(),
    financialFields: new Set(),
    debts: new Set(),
  };

  return {
    inverse,
    card(card) {
      const id = String(card?.id || "");
      if (!id || seen.cards.has(id)) return;
      seen.cards.add(id);
      inverse.cards.push({ id, balance: card.balance, balanceObservedAt: card.balanceObservedAt });
    },
    bankAccount(account) {
      const id = String(account?.id || "");
      if (!id || seen.bankAccounts.has(id)) return;
      seen.bankAccounts.add(id);
      inverse.bankAccounts.push({ id, balance: account.balance });
    },
    financialField(key, source) {
      const field = String(key || "");
      if (!field || seen.financialFields.has(field)) return;
      seen.financialFields.add(field);
      inverse.financialConfig.fields.push({
        key: field,
        value: source?.[field],
        existed: Boolean(source && Object.prototype.hasOwnProperty.call(source, field)),
      });
    },
    nonCardDebt(index, debt) {
      const key = String(index);
      if (seen.debts.has(key)) return;
      seen.debts.add(key);
      inverse.financialConfig.nonCardDebts.push({ index, id: debt?.id || null, balance: debt?.balance });
    },
  };
}

function hasInverseChanges(inverse) {
  return Boolean(
    inverse?.cards?.length ||
    inverse?.bankAccounts?.length ||
    inverse?.financialConfig?.fields?.length ||
    inverse?.financialConfig?.nonCardDebts?.length
  );
}

export function isUndoableMoveEffect(effect) {
  return Boolean(effect && typeof effect === "object" && effect.applied === true && hasInverseChanges(effect.inverse));
}

export function restoreManualMoveCompletion({ effect, cards = [], bankAccounts = [], financialConfig = {} } = {}) {
  if (!isUndoableMoveEffect(effect)) {
    return {
      restored: false,
      updatedCards: cards,
      updatedBankAccounts: bankAccounts,
      updatedFinancialConfig: financialConfig,
      summary: null,
    };
  }

  const inverse = effect.inverse;
  const cardBalanceById = new Map((inverse.cards || []).map((item) => [String(item.id), item]));
  const bankBalanceById = new Map((inverse.bankAccounts || []).map((item) => [String(item.id), item.balance]));

  const updatedCards = cardBalanceById.size
    ? cards.map((card) => {
        const snapshot = cardBalanceById.get(String(card.id));
        return snapshot
          ? { ...card, balance: snapshot.balance, balanceObservedAt: snapshot.balanceObservedAt ?? null }
          : card;
      })
    : cards;
  const updatedBankAccounts = bankBalanceById.size
    ? bankAccounts.map((account) => bankBalanceById.has(String(account.id)) ? { ...account, balance: bankBalanceById.get(String(account.id)) } : account)
    : bankAccounts;

  let updatedFinancialConfig = financialConfig;
  const fields = inverse.financialConfig?.fields || [];
  const debts = inverse.financialConfig?.nonCardDebts || [];
  if (fields.length || debts.length) {
    updatedFinancialConfig = { ...financialConfig };
    for (const field of fields) {
      if (field.existed === false) delete updatedFinancialConfig[field.key];
      else updatedFinancialConfig[field.key] = field.value;
    }
    if (debts.length) {
      const nextDebts = [...(financialConfig.nonCardDebts || [])];
      for (const debtSnapshot of debts) {
        const index = Number(debtSnapshot.index);
        if (!Number.isInteger(index) || !nextDebts[index]) continue;
        nextDebts[index] = { ...nextDebts[index], balance: debtSnapshot.balance };
      }
      updatedFinancialConfig.nonCardDebts = nextDebts;
    }
  }

  return {
    restored: true,
    updatedCards,
    updatedBankAccounts,
    updatedFinancialConfig,
    summary: "Balances restored",
  };
}

export function applyManualMoveCompletion({
  moveText,
  move = null,
  assignment = null,
  cards = [],
  bankAccounts = [],
  financialConfig = {},
} = {}) {
  const moveItem = move || (moveText ? { text: moveText } : null);
  const classification = applyMoveAssignment(resolveMoveAction({
    move: moveItem,
    cards,
    bankAccounts,
    financialConfig,
    manualOnly: true,
  }), assignment, bankAccounts);

  if (!classification || classification.transactional === false) {
    return {
      applied: false,
      updatedCards: cards,
      updatedBankAccounts: bankAccounts,
      updatedFinancialConfig: financialConfig,
      summary: null,
      effect: null,
    };
  }

  let changed = false;
  let sourceAdjusted = false;
  let updatedCards = cards;
  let updatedBankAccounts = bankAccounts;
  let updatedFinancialConfig = financialConfig;
  const recorder = createInverseRecorder();

  const amount = classification.amount;
  const effectiveMoveText = classification.text || String(moveItem?.text || moveText || "").trim();

  if (!Number.isFinite(amount) || amount <= 0) {
    return {
      applied: false,
      updatedCards: cards,
      updatedBankAccounts: bankAccounts,
      updatedFinancialConfig: financialConfig,
      summary: null,
      effect: null,
    };
  }
  const appliedAt = new Date().toISOString();

  if (classification.kind === "card-payment") {
    updatedCards = cards.map((card) => {
      if (card.id !== classification.targetId) return card;
      changed = true;
      recorder.card(card);
      // A completed payment changes the modeled balance but is not an issuer
      // balance observation. Clear freshness until the user confirms the new
      // total in the card editor.
      return {
        ...card,
        balance: Math.max(0, toAmount(card.balance) - amount),
        balanceObservedAt: null,
      };
    });
  } else if (classification.kind === "debt-payment") {
    const nextDebts = [...(financialConfig.nonCardDebts || [])];
    const targetDebt = nextDebts[classification.targetIndex];
    if (targetDebt) {
      changed = true;
      recorder.nonCardDebt(classification.targetIndex, targetDebt);
      nextDebts[classification.targetIndex] = {
        ...targetDebt,
        balance: Math.max(0, toAmount(targetDebt.balance) - amount),
      };
      updatedFinancialConfig = { ...financialConfig, nonCardDebts: nextDebts };
    }
  } else if (classification.kind === "bank-savings-increase") {
    updatedBankAccounts = bankAccounts.map((account) => {
      if (account.id !== classification.targetId) return account;
      changed = true;
      recorder.bankAccount(account);
      return { ...account, balance: toAmount(account.balance) + amount };
    });
  } else if (classification.kind === "bank-checking-increase") {
    const targetCheckingId = classification.targetId || getSingleManualCheckingAccount(bankAccounts)?.id || null;
    const sourceSavingsId = classification.sourceId || getSingleManualSavingsAccount(bankAccounts)?.id || null;
    updatedBankAccounts = bankAccounts.map((account) => {
      let nextAccount = account;
      if (account.id === targetCheckingId) {
        changed = true;
        recorder.bankAccount(account);
        nextAccount = { ...nextAccount, balance: toAmount(nextAccount.balance) + amount };
      }
      if (account.id === sourceSavingsId) {
        sourceAdjusted = true;
        recorder.bankAccount(account);
        nextAccount = { ...nextAccount, balance: Math.max(0, toAmount(nextAccount.balance) - amount) };
      }
      return nextAccount;
    });
  } else if (classification.kind === "bank-checking-decrease") {
    updatedBankAccounts = bankAccounts.map((account) => {
      if (account.id !== classification.targetId) return account;
      changed = true;
      recorder.bankAccount(account);
      return { ...account, balance: toAmount(account.balance) - amount };
    });
  } else if (classification.kind === "investment-contribution") {
    changed = true;
    recorder.financialField(classification.targetKey, financialConfig);
    if (classification.contributionKey) {
      recorder.financialField(classification.contributionKey, financialConfig);
    }
    updatedFinancialConfig = {
      ...financialConfig,
      [classification.targetKey]: toAmount(financialConfig[classification.targetKey]) + amount,
      ...(classification.contributionKey
        ? {
            [classification.contributionKey]: toAmount(financialConfig[classification.contributionKey]) + amount,
          }
        : {}),
    };
  }

  if (!changed) {
    return {
      applied: false,
      updatedCards: cards,
      updatedBankAccounts: bankAccounts,
      updatedFinancialConfig: financialConfig,
      summary: null,
      effect: null,
    };
  }

  if (classification.impliedCheckingSource) {
    const checkingSource =
      updatedBankAccounts.find((account) => account.id === classification.fundingSourceId) ||
      getSingleManualCheckingAccount(updatedBankAccounts);
    if (checkingSource) {
      updatedBankAccounts = updatedBankAccounts.map((account) => {
        if (account.id !== checkingSource.id) return account;
        sourceAdjusted = true;
        recorder.bankAccount(account);
        return { ...account, balance: toAmount(account.balance) - amount };
      });
    }
  }

  const sourceSuffix =
    classification.kind === "bank-checking-increase"
      ? sourceAdjusted
        ? " Savings reduced too."
        : ""
      : sourceAdjusted
        ? " Checking adjusted too."
        : "";

  return {
    applied: true,
    updatedCards,
    updatedBankAccounts,
    updatedFinancialConfig,
    summary: `Applied ${effectiveMoveText} to manual tracking.${sourceSuffix}`,
    effect: {
      applied: true,
      appliedAt,
      inverse: recorder.inverse,
    },
  };
}
