export function getSavingsGoalMode(goal = {}) {
  return goal?.mode === "linked" || goal?.mode === "allocated" ? goal.mode : "manual";
}

export function getSavingsGoalAccountId(goal = {}) {
  return goal?.linkedAccountId ? String(goal.linkedAccountId) : "";
}

export function getVisibleGoalAccountBalance(account = {}) {
  if (!account?._plaidManualFallback && account?._plaidBalance != null) {
    return Number(account._plaidBalance) || 0;
  }
  return Number(account?.balance || 0) || 0;
}

export function findSavingsGoalAccount(goal = {}, bankAccounts = []) {
  const linkedAccountId = getSavingsGoalAccountId(goal);
  if (!linkedAccountId) return null;
  return (bankAccounts || []).find((account) =>
    String(account?.id || "") === linkedAccountId ||
    String(account?._plaidAccountId || "") === linkedAccountId
  ) || null;
}

export function resolveGoalCurrentAmount(goal = {}, bankAccounts = []) {
  const mode = getSavingsGoalMode(goal);
  if (mode === "linked") {
    const account = findSavingsGoalAccount(goal, bankAccounts);
    return account ? getVisibleGoalAccountBalance(account) : 0;
  }
  return Number(goal?.currentAmount || 0) || 0;
}

export function validateAllocations(goals = [], bankAccounts = []) {
  const allocationTotals = new Map();
  for (const goal of goals || []) {
    if (getSavingsGoalMode(goal) !== "allocated") continue;
    const account = findSavingsGoalAccount(goal, bankAccounts);
    if (!account) continue;
    const accountKey = String(account?._plaidAccountId || account?.id || "");
    if (!accountKey) continue;
    allocationTotals.set(accountKey, (allocationTotals.get(accountKey) || 0) + resolveGoalCurrentAmount(goal, bankAccounts));
  }

  const overAllocatedAccountIds = [];
  for (const [accountKey, allocated] of allocationTotals.entries()) {
    const account = (bankAccounts || []).find((candidate) =>
      String(candidate?._plaidAccountId || candidate?.id || "") === accountKey ||
      String(candidate?.id || "") === accountKey ||
      String(candidate?._plaidAccountId || "") === accountKey
    );
    if (!account) continue;
    if (allocated > getVisibleGoalAccountBalance(account) + 0.009) {
      overAllocatedAccountIds.push(accountKey);
    }
  }

  return { overAllocatedAccountIds };
}
